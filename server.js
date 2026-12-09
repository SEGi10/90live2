// 90Live backend (Node.js + Express + MongoDB)
// It does 5 jobs:
//   1. Serves the website files from the "public" folder
//   2. Fetches live scores and standings from the free football-data.org API
//   3. Serves your highlights and streams lists (data/*.json)
//   4. Handles accounts: sign up, log in, log out
//   5. Saves the teams each user follows (in MongoDB)

const express = require("express");
const fs = require("fs");
const path = require("path");

// ---------- Load the optional .env file (holds your secret keys) ----------
function loadEnv() {
  const file = path.join(__dirname, ".env");
  if (!fs.existsSync(file)) return;
  const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const text = line.trim();
    if (!text || text.startsWith("#")) continue;
    const index = text.indexOf("=");
    if (index === -1) continue;
    const key = text.slice(0, index).trim();
    const value = text.slice(index + 1).trim().replace(/^["']|["']$/g, "");
    if (!(key in process.env)) process.env[key] = value;
  }
}
loadEnv();

const http = require("http");
const crypto = require("crypto");
const mailer = require("./mailer");
const db = require("./db");
const attachChat = require("./chat");

const PORT = process.env.PORT || 3000;
const API_KEY = process.env.FOOTBALL_API_KEY || "";
const MONGODB_URI = process.env.MONGODB_URI || "";
const API_BASE = "https://api.football-data.org/v4";

// Competition codes the free plan supports
const COMPETITIONS = {
  PL: "Premier League",
  PD: "La Liga",
  SA: "Serie A",
  BL1: "Bundesliga",
  FL1: "Ligue 1",
  CL: "Champions League"
};

const DATA_DIR = path.join(__dirname, "data");

// ---------- Small helper for reading JSON files ----------
function readJson(fileName, fallback) {
  try {
    const text = fs.readFileSync(path.join(DATA_DIR, fileName), "utf8");
    return JSON.parse(text);
  } catch (error) {
    return fallback;
  }
}

// ---------- Football API with a 60 second cache ----------
// The free plan allows only 10 requests per minute, so we remember answers.
const cache = new Map();
const CACHE_MS = 60 * 1000;

async function fetchFootball(endpoint) {
  const hit = cache.get(endpoint);
  if (hit && Date.now() - hit.time < CACHE_MS) return hit.data;

  const response = await fetch(API_BASE + endpoint, {
    headers: { "X-Auth-Token": API_KEY }
  });
  if (!response.ok) {
    throw new Error("Football API returned status " + response.status);
  }
  const data = await response.json();
  cache.set(endpoint, { time: Date.now(), data });
  return data;
}

function dateString(daysFromToday) {
  const date = new Date();
  date.setDate(date.getDate() + daysFromToday);
  return date.toISOString().slice(0, 10);
}

function getCompetition(request, response) {
  const code = String(request.query.competition || "PL").toUpperCase();
  if (!COMPETITIONS[code]) {
    response.status(400).json({ error: "Unknown competition: " + code });
    return null;
  }
  return code;
}

// ---------- Cookies (this is how the browser stays logged in) ----------
const COOKIE_NAME = "session";

function readCookie(request, name) {
  const header = request.headers.cookie || "";
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index === -1) continue;
    if (part.slice(0, index).trim() === name) {
      try {
        return decodeURIComponent(part.slice(index + 1).trim());
      } catch (error) {
        return null;
      }
    }
  }
  return null;
}

function setSessionCookie(response, token, maxAgeSeconds) {
  let cookie =
    COOKIE_NAME + "=" + token + "; HttpOnly; SameSite=Lax; Path=/; Max-Age=" + maxAgeSeconds;
  if (process.env.NODE_ENV === "production") cookie += "; Secure";
  response.setHeader("Set-Cookie", cookie);
}

function clearSessionCookie(response) {
  response.setHeader(
    "Set-Cookie",
    COOKIE_NAME + "=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0"
  );
}

// ---------- Login safety: limit guesses ----------
const attempts = new Map();
const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 10;

function recentAttempts(key) {
  const now = Date.now();
  const list = (attempts.get(key) || []).filter((time) => now - time < WINDOW_MS);
  attempts.set(key, list);
  return list;
}

function tooManyAttempts(key) {
  return recentAttempts(key).length >= MAX_ATTEMPTS;
}

function recordAttempt(key) {
  recentAttempts(key).push(Date.now());
}

// ---------- Input checks ----------
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function cleanEmail(value) {
  return String(value || "").trim().toLowerCase();
}

function readCredentials(request, response) {
  const email = cleanEmail(request.body && request.body.email);
  const password = String((request.body && request.body.password) || "");

  if (!EMAIL_PATTERN.test(email) || email.length > 200) {
    response.status(400).json({ error: "Please enter a valid email." });
    return null;
  }
  if (password.length < 8 || password.length > 100) {
    response.status(400).json({ error: "Password must be 8 to 100 characters." });
    return null;
  }
  return { email, password };
}

// Express 4 does not catch errors inside async routes, so we wrap them.
function wrap(handler) {
  return (request, response, next) => {
    Promise.resolve(handler(request, response, next)).catch(next);
  };
}

function requireLogin(request, response, next) {
  if (!request.user) {
    return response.status(401).json({ error: "Please log in first." });
  }
  next();
}

// ---------- Admin (the person who may post news) ----------
// Set ADMIN_EMAIL in your .env file. Sign up on the site with that email.
const ADMIN_EMAILS = String(process.env.ADMIN_EMAIL || "")
  .split(",")
  .map((email) => email.trim().toLowerCase())
  .filter(Boolean);

function isAdmin(user) {
  return Boolean(user) && ADMIN_EMAILS.includes(user.email);
}

function publicUser(user) {
  return { email: user.email, nickname: user.nickname || null, isAdmin: isAdmin(user) };
}

function requireAdmin(request, response, next) {
  if (!request.user) {
    return response.status(401).json({ error: "Please log in first." });
  }
  if (!isAdmin(request.user)) {
    return response.status(403).json({ error: "Only the site admin can do this." });
  }
  next();
}

// Looks at the first bytes of a file to check it really is an image.
// SVG is not allowed on purpose, because it can carry harmful code.
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];

function detectImageType(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "image/jpeg";
  const pngStart = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (buffer.subarray(0, 8).equals(pngStart)) return "image/png";
  const head = buffer.toString("ascii", 0, 12);
  if (head.startsWith("GIF87a") || head.startsWith("GIF89a")) return "image/gif";
  if (head.startsWith("RIFF") && head.slice(8, 12) === "WEBP") return "image/webp";
  return null;
}

// ---------- The app ----------
const app = express();
app.set("trust proxy", 1);
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

// Work out who is logged in (if anyone) on every request
app.use(
  wrap(async (request, response, next) => {
    const token = readCookie(request, COOKIE_NAME);
    request.user = token ? await db.getUserBySession(token) : null;
    next();
  })
);

// Test route: proves the backend is alive
app.get("/api/health", (request, response) => {
  response.json({
    status: "ok",
    site: "90Live",
    footballApiKey: API_KEY ? "set" : "missing (showing sample data)",
    time: new Date().toISOString()
  });
});

// ----- Accounts -----

  
  function makeCode() {
  return String(crypto.randomInt(0, 1000000)).padStart(6, "0");
}

async function sendCodeEmail(email, code) {
  if (!mailer.configured()) {
    console.log("EMAIL NOT SET UP. Verification code for " + email + " is: " + code);
    return true;
  }
  try {
    await mailer.sendVerificationCode(email, code);
    return true;
  } catch (error) {
    console.error("Could not send email:", error.message);
    return false;
  }
}

app.post(
  "/api/register",
  wrap(async (request, response) => {
    if (tooManyAttempts(request.ip)) {
      return response.status(429).json({ error: "Too many tries. Please wait 15 minutes." });
    }
    recordAttempt(request.ip);

    const credentials = readCredentials(request, response);
    if (!credentials) return;

    if (!mailer.configured() && process.env.NODE_ENV === "production") {
      return response
        .status(503)
        .json({ error: "Email sending is not set up on this site yet. Please try again later." });
    }

    const code = makeCode();
    const started = await db.startSignup(credentials.email, credentials.password, code);
    if (started.status === "exists") {
      return response.status(409).json({ error: "That email is already registered." });
    }
    if (started.status === "wait") {
      return response.status(429).json({
        error: "A code was just sent. Please wait " + started.seconds + " seconds and try again."
      });
    }

    if (!(await sendCodeEmail(credentials.email, code))) {
      await db.cancelSignup(credentials.email);
      return response
        .status(502)
        .json({ error: "We could not send the email. Check the address and try again." });
    }
    response.json({ verify: true, email: credentials.email });
  })
);

app.post(
  "/api/verify",
  wrap(async (request, response) => {
    if (tooManyAttempts(request.ip)) {
      return response.status(429).json({ error: "Too many tries. Please wait 15 minutes." });
    }
    recordAttempt(request.ip);

    const email = cleanEmail(request.body && request.body.email);
    const code = String((request.body && request.body.code) || "").trim();
    if (!EMAIL_PATTERN.test(email) || !/^\d{6}$/.test(code)) {
      return response.status(400).json({ error: "Please enter the 6 digit code." });
    }

    const result = await db.verifySignup(email, code);
    if (result.status === "wrong") {
      return response.status(400).json({ error: "Wrong code. " + result.left + " tries left." });
    }
    if (result.status === "locked") {
      return response.status(429).json({ error: "Too many wrong codes. Please sign up again." });
    }
    if (result.status === "exists") {
      return response.status(409).json({ error: "That email is already registered. Please log in." });
    }
    if (result.status !== "ok") {
      return response.status(400).json({ error: "That code has expired. Please sign up again." });
    }

    const session = await db.createSession(result.user.id);
    setSessionCookie(response, session.token, session.maxAgeSeconds);
    response.json({ user: publicUser(result.user) });
  })
);

app.post(
  "/api/resend",
  wrap(async (request, response) => {
    if (tooManyAttempts(request.ip)) {
      return response.status(429).json({ error: "Too many tries. Please wait 15 minutes." });
    }
    recordAttempt(request.ip);

    const email = cleanEmail(request.body && request.body.email);
    if (!EMAIL_PATTERN.test(email)) {
      return response.status(400).json({ error: "Please enter a valid email." });
    }

    const code = makeCode();
    const result = await db.resendSignup(email, code);
    if (result.status === "wait") {
      return response
        .status(429)
        .json({ error: "Please wait " + result.seconds + " seconds before asking again." });
    }
    if (result.status === "limit") {
      return response
        .status(429)
        .json({ error: "Too many codes were sent. Please sign up again later." });
    }
    if (result.status !== "ok") {
      return response.status(400).json({ error: "That signup has expired. Please sign up again." });
    }

    if (!(await sendCodeEmail(email, code))) {
      return response
        .status(502)
        .json({ error: "We could not send the email. Please try again in a minute." });
    }
    response.json({ ok: true });
  })
);

app.post(
  "/api/login",
  wrap(async (request, response) => {
    if (tooManyAttempts(request.ip)) {
      return response.status(429).json({ error: "Too many tries. Please wait 15 minutes." });
    }
    recordAttempt(request.ip);

    const credentials = readCredentials(request, response);
    if (!credentials) return;

    const user = await db.verifyUser(credentials.email, credentials.password);
    if (!user) {
      return response.status(401).json({ error: "Wrong email or password." });
    }

    const session = await db.createSession(user.id);
    setSessionCookie(response, session.token, session.maxAgeSeconds);
    response.json({ user: publicUser(user) });
  })
);

app.post(
  "/api/logout",
  wrap(async (request, response) => {
    const token = readCookie(request, COOKIE_NAME);
    if (token) await db.deleteSession(token);
    clearSessionCookie(response);
    response.json({ ok: true });
  })
);

// Choose (or change) your chat nickname. It must be unique.
app.post(
  "/api/nickname",
  requireLogin,
  wrap(async (request, response) => {
    const nickname = attachChat.cleanNickname(request.body && request.body.nickname);
    if (!nickname) {
      return response.status(400).json({
        error: "Nickname must be 2 to 20 letters or numbers (spaces, - and _ are fine)."
      });
    }
    if (attachChat.isReservedNickname(nickname) && !isAdmin(request.user)) {
      return response.status(400).json({ error: "That nickname is not allowed. Pick another." });
    }

    const saved = await db.setNickname(request.user.id, nickname);
    if (!saved) {
      return response.status(409).json({ error: "That nickname is taken. Pick another." });
    }
    response.json({ user: publicUser({ ...request.user, nickname }) });
  })
);

// Who am I? The frontend asks this when the page opens.
app.get("/api/me", (request, response) => {
  response.json({ user: request.user ? publicUser(request.user) : null });
});

// ----- Football data -----
app.get("/api/competitions", (request, response) => {
  const list = Object.entries(COMPETITIONS).map(([code, name]) => ({ code, name }));
  response.json(list);
});

app.get("/api/matches", async (request, response) => {
  const code = getCompetition(request, response);
  if (!code) return;

  const sample = readJson("sample.json", { matches: [] }).matches;

  if (!API_KEY) {
    return response.json({ source: "sample", note: "No API key set yet.", matches: sample });
  }

  try {
    const endpoint =
      "/competitions/" + code + "/matches?dateFrom=" + dateString(-3) + "&dateTo=" + dateString(7);
    const data = await fetchFootball(endpoint);
    const matches = (data.matches || []).map((m) => ({
      id: m.id,
      home: m.homeTeam.shortName || m.homeTeam.name,
      away: m.awayTeam.shortName || m.awayTeam.name,
      homeScore: m.score.fullTime.home,
      awayScore: m.score.fullTime.away,
      status: m.status,
      date: m.utcDate
    }));
    response.json({ source: "live", matches });
  } catch (error) {
    console.error(error.message);
    response.json({ source: "sample", note: "Live data failed: " + error.message, matches: sample });
  }
});

app.get("/api/standings", async (request, response) => {
  const code = getCompetition(request, response);
  if (!code) return;

  const sample = readJson("sample.json", { standings: [] }).standings;

  if (!API_KEY) {
    return response.json({ source: "sample", note: "No API key set yet.", table: sample });
  }

  try {
    const data = await fetchFootball("/competitions/" + code + "/standings");
    const first = (data.standings || [])[0];
    const rows = first ? first.table : [];
    const table = rows.map((r) => ({
      position: r.position,
      team: r.team.shortName || r.team.name,
      played: r.playedGames,
      won: r.won,
      drawn: r.draw,
      lost: r.lost,
      goalDifference: r.goalDifference,
      points: r.points
    }));
    response.json({ source: "live", table });
  } catch (error) {
    console.error(error.message);
    response.json({ source: "sample", note: "Live data failed: " + error.message, table: sample });
  }
});

// Highlights: you edit data/highlights.json
app.get("/api/highlights", (request, response) => {
  response.json(readJson("highlights.json", []));
});

// Background video and music: you edit data/media.json
// A link is allowed only if it is a file in public/media (like /media/loop.mp4)
// or a secure https:// link.
function safeMediaUrl(value) {
  const text = String(value || "").trim();
  if (/^\/media\/[\w\-.]+$/.test(text) && !text.includes("..")) return text;
  try {
    const url = new URL(text);
    if (url.protocol === "https:") return url.href;
  } catch (error) {
    // not a valid link
  }
  return null;
}

app.get("/api/media", (request, response) => {
  const media = readJson("media.json", {});

  const video = media.backgroundVideo || {};
  const videoUrl = safeMediaUrl(video.url);

  const list = Array.isArray(media.music) ? media.music : [];
  const music = list
    .map((track) => ({
      title: String((track && track.title) || "Track").slice(0, 80),
      url: safeMediaUrl(track && track.url)
    }))
    .filter((track) => track.url);

  response.json({
    backgroundVideo: videoUrl
      ? { url: videoUrl, title: String(video.title || "").slice(0, 80) }
      : null,
    music
  });
});

// Shorts (celebration videos): you edit data/shorts.json
// Each item is either { "title": "...", "videoId": "11 character YouTube ID" }
// or { "title": "...", "url": "/media/goal.mp4" } for your own video file.
app.get("/api/shorts", (request, response) => {
  const list = readJson("shorts.json", []);
  const shorts = (Array.isArray(list) ? list : [])
    .slice(0, 30)
    .map((item) => {
      const title = String((item && item.title) || "Celebration").slice(0, 80);
      if (item && /^[\w-]{11}$/.test(String(item.videoId || ""))) {
        return { title, videoId: String(item.videoId) };
      }
      const url = safeMediaUrl(item && item.url);
      return url ? { title, url } : null;
    })
    .filter(Boolean);
  response.json(shorts);
});

// Live streams: ONLY for logged-in (signed-up) users.
// The server checks this, so nobody can get the stream links without an account.
// You edit data/streams.json
app.get("/api/streams", requireLogin, (request, response) => {
  response.json(readJson("streams.json", []));
});

// ----- Followed teams (you must be logged in to change them) -----
app.get(
  "/api/favorites",
  wrap(async (request, response) => {
    if (!request.user) return response.json([]);
    response.json(await db.listFavorites(request.user.id));
  })
);

app.post(
  "/api/favorites",
  requireLogin,
  wrap(async (request, response) => {
    const team = String((request.body && request.body.team) || "").trim();
    if (!team || team.length > 60) {
      return response.status(400).json({ error: "A team name (max 60 letters) is required." });
    }

    const current = await db.listFavorites(request.user.id);
    if (!current.includes(team)) {
      if (current.length >= 50) {
        return response.status(400).json({ error: "You can follow up to 50 teams." });
      }
      await db.addFavorite(request.user.id, team);
    }
    response.json(await db.listFavorites(request.user.id));
  })
);

app.delete(
  "/api/favorites/:team",
  requireLogin,
  wrap(async (request, response) => {
    await db.removeFavorite(request.user.id, request.params.team);
    response.json(await db.listFavorites(request.user.id));
  })
);

// ----- Today's vibe playlist (everyone can listen, only the admin can change it) -----
const AUDIO_TYPES = [
  "audio/mpeg",
  "audio/mp3",
  "audio/mp4",
  "audio/x-m4a",
  "audio/ogg",
  "audio/wav",
  "audio/x-wav",
  "audio/wave"
];
const MAX_VIBE_TRACKS = 30;

// Looks at the first bytes of the file to check it really is a song
function detectAudioType(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;
  const head = buffer.toString("ascii", 0, 4);
  if (head.startsWith("ID3")) return "audio/mpeg";
  if (buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0) return "audio/mpeg";
  if (buffer.toString("ascii", 4, 8) === "ftyp") return "audio/mp4";
  if (head === "OggS") return "audio/ogg";
  if (head === "RIFF" && buffer.toString("ascii", 8, 12) === "WAVE") return "audio/wav";
  return null;
}

app.get(
  "/api/vibe",
  wrap(async (request, response) => {
    response.json(await db.listVibe());
  })
);

// Songs are sent in pieces ("Range" requests) so browsers, including Safari, can play them
app.get(
  "/api/vibe/audio/:id",
  wrap(async (request, response) => {
    const audio = await db.getAudio(request.params.id);
    if (!audio) return response.status(404).end();

    const total = audio.data.length;
    response.setHeader("Content-Type", audio.contentType);
    response.setHeader("Accept-Ranges", "bytes");
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Cache-Control", "public, max-age=86400");

    const header = request.headers.range;
    if (!header) {
      response.setHeader("Content-Length", total);
      return response.end(audio.data);
    }

    const match = /^bytes=(\d*)-(\d*)$/.exec(header);
    let start = 0;
    let end = total - 1;
    if (match && (match[1] !== "" || match[2] !== "")) {
      if (match[1] === "") {
        start = Math.max(total - Number(match[2]), 0); // "the last N bytes"
      } else {
        start = Number(match[1]);
        if (match[2] !== "") end = Math.min(Number(match[2]), total - 1);
      }
    } else {
      start = total; // not understood, treated as out of range
    }

    if (start >= total || start > end) {
      response.status(416).setHeader("Content-Range", "bytes */" + total);
      return response.end();
    }

    response.status(206);
    response.setHeader("Content-Range", "bytes " + start + "-" + end + "/" + total);
    response.setHeader("Content-Length", end - start + 1);
    response.end(audio.data.subarray(start, end + 1));
  })
);

// Step 1: upload the song file (max 10 MB)
app.post(
  "/api/admin/audio",
  requireAdmin,
  express.raw({ type: AUDIO_TYPES, limit: "10mb" }),
  wrap(async (request, response) => {
    const type = detectAudioType(request.body);
    if (!type) {
      return response
        .status(400)
        .json({ error: "Please choose an MP3, M4A, OGG or WAV song (max 10 MB)." });
    }
    const audioId = await db.saveAudio(request.body, type);
    response.json({ audioId });
  })
);

// Step 2: add the song to the playlist (the poster is optional and uses /api/admin/image)
app.post(
  "/api/admin/vibe",
  requireAdmin,
  wrap(async (request, response) => {
    const input = request.body || {};
    const title = String(input.title || "").trim();
    const artist = String(input.artist || "").trim();
    const audioId = String(input.audioId || "");
    const posterId = input.posterId ? String(input.posterId) : null;

    if (!title || title.length > 80) {
      return response.status(400).json({ error: "A song title (max 80 letters) is required." });
    }
    if (artist.length > 80) {
      return response.status(400).json({ error: "The artist name is too long (max 80 letters)." });
    }
    if (!(await db.audioExists(audioId))) {
      return response.status(400).json({ error: "The song file was not found. Upload it again." });
    }
    if (posterId && !(await db.imageExists(posterId))) {
      return response.status(400).json({ error: "The poster was not found. Upload it again." });
    }
    if ((await db.listVibe()).length >= MAX_VIBE_TRACKS) {
      return response
        .status(400)
        .json({ error: "The playlist is full (" + MAX_VIBE_TRACKS + " songs). Remove some first." });
    }

    response.json(await db.addVibe({ title, artist, audioId, posterId }));
  })
);

app.delete(
  "/api/admin/vibe/:id",
  requireAdmin,
  wrap(async (request, response) => {
    const removed = await db.deleteVibe(request.params.id);
    if (!removed) return response.status(404).json({ error: "Song not found." });
    response.json({ ok: true });
  })
);

// Remove every song (start a new day)
app.delete(
  "/api/admin/vibe",
  requireAdmin,
  wrap(async (request, response) => {
    await db.clearVibe();
    response.json({ ok: true });
  })
);

// ----- Match reminders (you must be logged in) -----
app.get(
  "/api/reminders",
  requireLogin,
  wrap(async (request, response) => {
    response.json(await db.listReminders(request.user.id));
  })
);

app.post(
  "/api/reminders",
  requireLogin,
  wrap(async (request, response) => {
    const input = request.body || {};
    const matchId = Number(input.matchId);
    const home = String(input.home || "").trim().slice(0, 60);
    const away = String(input.away || "").trim().slice(0, 60);
    const startsAt = new Date(input.date);

    if (!Number.isInteger(matchId) || matchId <= 0 || !home || !away) {
      return response.status(400).json({ error: "That match could not be saved." });
    }
    if (Number.isNaN(startsAt.getTime())) {
      return response.status(400).json({ error: "That match has no valid start time." });
    }
    if (startsAt.getTime() < Date.now() - 60 * 60 * 1000) {
      return response.status(400).json({ error: "That match has already started." });
    }

    const current = await db.listReminders(request.user.id);
    const already = current.some((item) => item.matchId === matchId);
    if (!already && current.length >= 50) {
      return response.status(400).json({ error: "You can save up to 50 reminders." });
    }

    await db.addReminder(request.user.id, { matchId, home, away, startsAt });
    response.json(await db.listReminders(request.user.id));
  })
);

app.delete(
  "/api/reminders/:matchId",
  requireLogin,
  wrap(async (request, response) => {
    const matchId = Number(request.params.matchId);
    if (Number.isInteger(matchId)) {
      await db.removeReminder(request.user.id, matchId);
    }
    response.json(await db.listReminders(request.user.id));
  })
);

// ----- News (everyone can read, only the admin can post or delete) -----
app.get(
  "/api/news",
  wrap(async (request, response) => {
    response.json(await db.listNews(20));
  })
);

// Poster images are served from MongoDB
app.get(
  "/api/news/image/:id",
  wrap(async (request, response) => {
    const image = await db.getImage(request.params.id);
    if (!image) return response.status(404).end();
    response.setHeader("Content-Type", image.contentType);
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    response.send(image.data);
  })
);

// Step 1 of posting: upload the poster image (max 3 MB)
app.post(
  "/api/admin/image",
  requireAdmin,
  express.raw({ type: IMAGE_TYPES, limit: "3mb" }),
  wrap(async (request, response) => {
    const type = detectImageType(request.body);
    if (!type) {
      return response
        .status(400)
        .json({ error: "Please choose a JPG, PNG, WebP or GIF image (max 3 MB)." });
    }
    const imageId = await db.saveImage(request.body, type);
    response.json({ imageId });
  })
);

// Step 2 of posting: save the news item
app.post(
  "/api/admin/news",
  requireAdmin,
  wrap(async (request, response) => {
    const input = request.body || {};
    const title = String(input.title || "").trim();
    const body = String(input.body || "").trim();
    const imageId = input.imageId ? String(input.imageId) : null;

    if (!title || title.length > 120) {
      return response.status(400).json({ error: "A title (max 120 letters) is required." });
    }
    if (body.length > 5000) {
      return response.status(400).json({ error: "The text is too long (max 5000 letters)." });
    }
    if (!body && !imageId) {
      return response.status(400).json({ error: "Add some text or a poster image." });
    }
    if (imageId && !(await db.imageExists(imageId))) {
      return response.status(400).json({ error: "That image was not found. Upload it again." });
    }

    const item = await db.createNews({ title, body, imageId, author: request.user.email });
    response.json(item);
  })
);

app.delete(
  "/api/admin/news/:id",
  requireAdmin,
  wrap(async (request, response) => {
    const removed = await db.deleteNews(request.params.id);
    if (!removed) return response.status(404).json({ error: "News item not found." });
    response.json({ ok: true });
  })
);

// If anything crashes inside a route, send a clean error instead of hanging
app.use((error, request, response, next) => {
  if (error && error.type === "entity.too.large") {
    const megabytes = error.limit ? Math.round(error.limit / (1024 * 1024)) : 3;
    return response
      .status(413)
      .json({ error: "That file is too big. The limit is " + megabytes + " MB." });
  }
  console.error(error);
  response.status(500).json({ error: "Something went wrong on the server." });
});

// ---------- Start: connect to MongoDB first, then listen ----------
async function start() {
  if (!MONGODB_URI) {
    console.error("MONGODB_URI is missing. Open .env and paste your MongoDB connection string.");
    console.error("See README.md, step: Connect MongoDB.");
    process.exit(1);
  }

  try {
    await db.connect(MONGODB_URI);
    console.log("Connected to MongoDB.");
  } catch (error) {
    console.error("Could not connect to MongoDB:", error.message);
    console.error("Check your MONGODB_URI in .env and (for Atlas) the Network Access list.");
    process.exit(1);
  }

  // The chat needs a plain HTTP server underneath Express so it can add WebSockets
  const server = http.createServer(app);
  attachChat(server, db, { isAdmin });

  server.listen(PORT, () => {
    console.log("90Live is running at http://localhost:" + PORT);
    if (!API_KEY) {
      console.log("No FOOTBALL_API_KEY found, so sample data will be shown. See README.md.");
    }
    if (!ADMIN_EMAILS.length) {
      console.log("No ADMIN_EMAIL found in .env, so nobody can post news yet. See README.md.");
    }
  });
}

start();
