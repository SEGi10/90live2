// 90Live database layer (MongoDB).
// MongoDB stores data as "documents" inside "collections".
// We use three collections:
//   users     - one document per account (email + scrambled password)
//   sessions  - one document per logged-in browser
//   favorites - one document per (user, followed team)

const { MongoClient, ObjectId, Binary } = require("mongodb");
const crypto = require("crypto");
let pendingSignups;
let users;
let sessions;
let favorites;
let news;
let images;
let reminders;
let chatMessages;
let audioFiles;
let vibeTracks;

// Called once when the server starts
async function connect(uri) {
  const client = new MongoClient(uri);
  await client.connect();
  const database = client.db("90live");

  users = database.collection("users");
  sessions = database.collection("sessions");
  favorites = database.collection("favorites");
  news = database.collection("news");
  images = database.collection("images");
  reminders = database.collection("reminders");
  chatMessages = database.collection("chat_messages");
  audioFiles = database.collection("audio");
  vibeTracks = database.collection("vibe_tracks");

    pendingSignups = database.collection("pending_signups");

  // Indexes: they make searches fast and stop duplicates
  await users.createIndex({ email: 1 }, { unique: true });
  await sessions.createIndex({ tokenHash: 1 }, { unique: true });
  // MongoDB deletes expired sessions by itself
  await sessions.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
  await favorites.createIndex({ userId: 1, team: 1 }, { unique: true });
  await news.createIndex({ createdAt: -1 });
  await reminders.createIndex({ userId: 1, matchId: 1 }, { unique: true });

  // Nicknames must be unique (ignoring capital letters). Old accounts have none yet.
  await users.createIndex({ nicknameLower: 1 }, { unique: true, sparse: true });

  // Chat: fast room history, and MongoDB deletes messages after 7 days by itself
  await chatMessages.createIndex({ room: 1, createdAt: -1 });
  await chatMessages.createIndex({ createdAt: 1 }, { expireAfterSeconds: 7 * 24 * 60 * 60 });

  await vibeTracks.createIndex({ createdAt: 1 });

    // Signups waiting for their email code. MongoDB removes them after they expire.
  await pendingSignups.createIndex({ email: 1 }, { unique: true });
  await pendingSignups.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
}

// Turns text into a MongoDB id, or null if the text is not a valid id
function toId(text) {
  const value = String(text || "");
  return /^[a-f0-9]{24}$/i.test(value) ? new ObjectId(value) : null;
}

// ---------- Passwords ----------
// We never store the real password. We store a scrambled version (a "hash").
// scrypt is a slow, safe scrambler that is built into Node.
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return salt + ":" + hash;
}

function checkPassword(password, stored) {
  const parts = stored.split(":");
  const salt = parts[0];
  const real = Buffer.from(parts[1], "hex");
  const test = crypto.scryptSync(password, salt, 64);
  return real.length === test.length && crypto.timingSafeEqual(real, test);
}

function sha256(text) {
  return crypto.createHash("sha256").update(text).digest("hex");
}

// Used so a wrong email takes the same time as a wrong password
const DUMMY_HASH = hashPassword("not-a-real-password");

// ---------- Users ----------
async function createUser(email, password) {
  try {
    const result = await users.insertOne({
      email,
      passwordHash: hashPassword(password),
      createdAt: new Date()
    });
    return { id: result.insertedId, email, nickname: null };
  } catch (error) {
    if (error && error.code === 11000) return null; // email already used
    throw error;
  }
}

async function verifyUser(email, password) {
  const user = await users.findOne({ email });
  if (!user) {
    checkPassword(password, DUMMY_HASH);
    return null;
  }
  if (!checkPassword(password, user.passwordHash)) return null;
  return { id: user._id, email: user.email, nickname: user.nickname || null };
}

// ---------- Email verification ----------
const CODE_MINUTES = 10;
const RESEND_SECONDS = 60;
const MAX_CODE_TRIES = 5;
const MAX_SENDS = 5;

function makeCodeRecord(code) {
  const salt = crypto.randomBytes(16).toString("hex");
  return { codeSalt: salt, codeHash: sha256(salt + code) };
}

function codeMatches(code, record) {
  const test = Buffer.from(sha256(record.codeSalt + code), "hex");
  const real = Buffer.from(record.codeHash, "hex");
  return test.length === real.length && crypto.timingSafeEqual(test, real);
}

function secondsLeft(lastSentAt, now) {
  return Math.ceil((RESEND_SECONDS * 1000 - (now - lastSentAt)) / 1000);
}

async function startSignup(email, password, code) {
  if (await users.findOne({ email })) return { status: "exists" };

  const now = Date.now();
  const existing = await pendingSignups.findOne({ email });
  if (existing && now - existing.lastSentAt < RESEND_SECONDS * 1000) {
    return { status: "wait", seconds: secondsLeft(existing.lastSentAt, now) };
  }

  await pendingSignups.updateOne(
    { email },
    {
      $set: {
        email,
        passwordHash: hashPassword(password),
        ...makeCodeRecord(code),
        attempts: 0,
        sends: 1,
        lastSentAt: now,
        expiresAt: new Date(now + CODE_MINUTES * 60 * 1000),
        createdAt: new Date(now)
      }
    },
    { upsert: true }
  );
  return { status: "ok" };
}

async function resendSignup(email, code) {
  const now = Date.now();
  const pending = await pendingSignups.findOne({ email });
  if (!pending || pending.expiresAt.getTime() < now) return { status: "expired" };
  if (now - pending.lastSentAt < RESEND_SECONDS * 1000) {
    return { status: "wait", seconds: secondsLeft(pending.lastSentAt, now) };
  }
  if (pending.sends >= MAX_SENDS) return { status: "limit" };

  await pendingSignups.updateOne(
    { email },
    {
      $set: {
        ...makeCodeRecord(code),
        attempts: 0,
        lastSentAt: now,
        expiresAt: new Date(now + CODE_MINUTES * 60 * 1000)
      },
      $inc: { sends: 1 }
    }
  );
  return { status: "ok" };
}

async function verifySignup(email, code) {
  const pending = await pendingSignups.findOne({ email });
  if (!pending || pending.expiresAt.getTime() < Date.now()) return { status: "expired" };

  if (pending.attempts >= MAX_CODE_TRIES) {
    await pendingSignups.deleteOne({ email });
    return { status: "locked" };
  }

  if (!codeMatches(code, pending)) {
    const attempts = pending.attempts + 1;
    if (attempts >= MAX_CODE_TRIES) {
      await pendingSignups.deleteOne({ email });
      return { status: "locked" };
    }
    await pendingSignups.updateOne({ email }, { $set: { attempts } });
    return { status: "wrong", left: MAX_CODE_TRIES - attempts };
  }

  try {
    const result = await users.insertOne({
      email,
      passwordHash: pending.passwordHash,
      emailVerified: true,
      createdAt: new Date()
    });
    await pendingSignups.deleteOne({ email });
    return { status: "ok", user: { id: result.insertedId, email, nickname: null } };
  } catch (error) {
    if (error && error.code === 11000) {
      await pendingSignups.deleteOne({ email });
      return { status: "exists" };
    }
    throw error;
  }
}

async function cancelSignup(email) {
  await pendingSignups.deleteOne({ email });
}

// Saves the user's chat nickname. Returns false if someone already uses it.
async function setNickname(userId, nickname) {
  try {
    await users.updateOne(
      { _id: userId },
      { $set: { nickname, nicknameLower: nickname.toLowerCase() } }
    );
    return true;
  } catch (error) {
    if (error && error.code === 11000) return false;
    throw error;
  }
}

// ---------- Sessions (this is what keeps you logged in) ----------
const SESSION_SECONDS = 30 * 24 * 60 * 60; // 30 days

async function createSession(userId) {
  const token = crypto.randomBytes(32).toString("hex");
  await sessions.insertOne({
    tokenHash: sha256(token),
    userId,
    expiresAt: new Date(Date.now() + SESSION_SECONDS * 1000)
  });
  return { token, maxAgeSeconds: SESSION_SECONDS };
}

async function getUserBySession(token) {
  const session = await sessions.findOne({
    tokenHash: sha256(token),
    expiresAt: { $gt: new Date() }
  });
  if (!session) return null;
  const user = await users.findOne({ _id: session.userId });
  if (!user) return null;
  return { id: user._id, email: user.email, nickname: user.nickname || null };
}

async function deleteSession(token) {
  await sessions.deleteOne({ tokenHash: sha256(token) });
}

// ---------- Followed teams ----------
async function listFavorites(userId) {
  const rows = await favorites.find({ userId }).sort({ team: 1 }).toArray();
  return rows.map((row) => row.team);
}

async function addFavorite(userId, team) {
  await favorites.updateOne(
    { userId, team },
    { $setOnInsert: { createdAt: new Date() } },
    { upsert: true }
  );
}

async function removeFavorite(userId, team) {
  await favorites.deleteOne({ userId, team });
}

// ---------- News and poster images ----------
// Images are stored inside MongoDB (not on disk), so they are never lost
// when the website is moved or redeployed.
async function saveImage(buffer, contentType) {
  const result = await images.insertOne({
    contentType,
    data: new Binary(buffer),
    createdAt: new Date()
  });
  return String(result.insertedId);
}

async function getImage(id) {
  const _id = toId(id);
  if (!_id) return null;
  const doc = await images.findOne({ _id });
  if (!doc) return null;
  const raw = doc.data.buffer;
  return { contentType: doc.contentType, data: Buffer.from(raw.subarray(0, doc.data.position)) };
}

async function imageExists(id) {
  const _id = toId(id);
  if (!_id) return false;
  return (await images.countDocuments({ _id }, { limit: 1 })) === 1;
}

function newsToJson(doc) {
  return {
    id: String(doc._id),
    title: doc.title,
    body: doc.body,
    imageUrl: doc.imageId ? "/api/news/image/" + doc.imageId : null,
    createdAt: doc.createdAt.toISOString()
  };
}

async function listNews(limit) {
  const docs = await news.find({}).sort({ createdAt: -1 }).limit(limit).toArray();
  return docs.map(newsToJson);
}

async function createNews(item) {
  const doc = {
    title: item.title,
    body: item.body,
    imageId: item.imageId || null,
    author: item.author,
    createdAt: new Date()
  };
  const result = await news.insertOne(doc);
  doc._id = result.insertedId;
  return newsToJson(doc);
}

async function deleteNews(id) {
  const _id = toId(id);
  if (!_id) return false;
  const doc = await news.findOneAndDelete({ _id });
  const removed = doc && doc.value !== undefined ? doc.value : doc;
  if (!removed) return false;
  const imageId = toId(removed.imageId);
  if (imageId) await images.deleteOne({ _id: imageId });
  return true;
}

// ---------- Match reminders ----------
const DAY_MS = 24 * 60 * 60 * 1000;

async function listReminders(userId) {
  // Remove reminders for matches that finished more than a day ago
  await reminders.deleteMany({ userId, startsAt: { $lt: new Date(Date.now() - DAY_MS) } });
  const rows = await reminders.find({ userId }).sort({ startsAt: 1 }).toArray();
  return rows.map((row) => ({
    matchId: row.matchId,
    home: row.home,
    away: row.away,
    date: row.startsAt.toISOString()
  }));
}

async function addReminder(userId, reminder) {
  await reminders.updateOne(
    { userId, matchId: reminder.matchId },
    {
      $set: { home: reminder.home, away: reminder.away, startsAt: reminder.startsAt },
      $setOnInsert: { createdAt: new Date() }
    },
    { upsert: true }
  );
}

async function removeReminder(userId, matchId) {
  await reminders.deleteOne({ userId, matchId });
}

// ---------- Fan chat messages ----------
function chatToJson(doc) {
  return {
    id: String(doc._id),
    room: doc.room,
    name: doc.name,
    text: doc.text,
    role: doc.role,
    createdAt: doc.createdAt.toISOString()
  };
}

async function addChatMessage(message) {
  const doc = {
    room: message.room,
    name: message.name,
    text: message.text,
    role: message.role,
    createdAt: new Date()
  };
  const result = await chatMessages.insertOne(doc);
  doc._id = result.insertedId;
  return chatToJson(doc);
}

// Newest messages of a room, oldest first
async function listChatMessages(room, limit) {
  const docs = await chatMessages.find({ room }).sort({ createdAt: -1 }).limit(limit).toArray();
  return docs.reverse().map(chatToJson);
}

// Deletes one message and returns the room it was in (or null)
async function deleteChatMessage(id) {
  const _id = toId(id);
  if (!_id) return null;
  const result = await chatMessages.findOneAndDelete({ _id });
  const removed = result && result.value !== undefined ? result.value : result;
  return removed ? removed.room : null;
}

// ---------- "Today's vibe" playlist ----------
// Songs and posters are stored inside MongoDB, so you can change the playlist
// every day from the website, with no files to copy and no redeploy.
async function saveAudio(buffer, contentType) {
  const result = await audioFiles.insertOne({
    contentType,
    data: new Binary(buffer),
    createdAt: new Date()
  });
  return String(result.insertedId);
}

async function getAudio(id) {
  const _id = toId(id);
  if (!_id) return null;
  const doc = await audioFiles.findOne({ _id });
  if (!doc) return null;
  const raw = doc.data.buffer;
  return { contentType: doc.contentType, data: Buffer.from(raw.subarray(0, doc.data.position)) };
}

async function audioExists(id) {
  const _id = toId(id);
  if (!_id) return false;
  return (await audioFiles.countDocuments({ _id }, { limit: 1 })) === 1;
}

function vibeToJson(doc) {
  return {
    id: String(doc._id),
    title: doc.title,
    artist: doc.artist || "",
    audioUrl: "/api/vibe/audio/" + doc.audioId,
    posterUrl: doc.posterId ? "/api/news/image/" + doc.posterId : null
  };
}

// The playlist in the order the songs were added
async function listVibe() {
  const docs = await vibeTracks.find({}).sort({ createdAt: 1 }).toArray();
  return docs.map(vibeToJson);
}

async function addVibe(track) {
  const doc = {
    title: track.title,
    artist: track.artist,
    audioId: track.audioId,
    posterId: track.posterId || null,
    createdAt: new Date()
  };
  const result = await vibeTracks.insertOne(doc);
  doc._id = result.insertedId;
  return vibeToJson(doc);
}

// Deletes the files that belonged to a song
async function deleteVibeFiles(doc) {
  const audioId = toId(doc.audioId);
  if (audioId) await audioFiles.deleteOne({ _id: audioId });
  const posterId = toId(doc.posterId);
  if (posterId) await images.deleteOne({ _id: posterId });
}

async function deleteVibe(id) {
  const _id = toId(id);
  if (!_id) return false;
  const result = await vibeTracks.findOneAndDelete({ _id });
  const removed = result && result.value !== undefined ? result.value : result;
  if (!removed) return false;
  await deleteVibeFiles(removed);
  return true;
}

// Empties the whole playlist (for starting a fresh day)
async function clearVibe() {
  const docs = await vibeTracks.find({}).toArray();
  for (const doc of docs) await deleteVibeFiles(doc);
  await vibeTracks.deleteMany({});
}

module.exports = {
  connect,
    startSignup,
  resendSignup,
  verifySignup,
  cancelSignup,
  saveAudio,
  getAudio,
  audioExists,
  listVibe,
  addVibe,
  deleteVibe,
  clearVibe,
  setNickname,
  addChatMessage,
  listChatMessages,
  deleteChatMessage,
  listReminders,
  addReminder,
  removeReminder,
  saveImage,
  getImage,
  imageExists,
  listNews,
  createNews,
  deleteNews,
  createUser,
  verifyUser,
  createSession,
  getUserBySession,
  deleteSession,
  listFavorites,
  addFavorite,
  removeFavorite
};
