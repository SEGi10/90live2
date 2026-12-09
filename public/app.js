// 90Live frontend: talks to the backend and draws the page.

const competitionSelect = document.getElementById("competition");
const notice = document.getElementById("notice");
const matchesBox = document.getElementById("matches");
const tableBox = document.getElementById("table");
const highlightBox = document.getElementById("highlight-list");
const streamBox = document.getElementById("stream-list");
const player = document.getElementById("player");

const openAuthButton = document.getElementById("open-auth");
const logoutButton = document.getElementById("logout");
const userEmailText = document.getElementById("user-email");
const authDialog = document.getElementById("auth-dialog");
const authForm = document.getElementById("auth-form");
const authEmail = document.getElementById("auth-email");
const authPassword = document.getElementById("auth-password");
const authError = document.getElementById("auth-error");
const signupButton = document.getElementById("signup-button");
const authCancel = document.getElementById("auth-cancel");
const heroSignup = document.getElementById("hero-signup");
const verifyDialog = document.getElementById("verify-dialog");
const verifyForm = document.getElementById("verify-form");
const verifyEmailText = document.getElementById("verify-email");
const verifyCode = document.getElementById("verify-code");
const verifyError = document.getElementById("verify-error");
const verifySubmit = document.getElementById("verify-submit");
const verifyResend = document.getElementById("verify-resend");
const verifyCancel = document.getElementById("verify-cancel");

const newsBox = document.getElementById("news-list");
const postNewsButton = document.getElementById("post-news");
const newsDialog = document.getElementById("news-dialog");
const newsForm = document.getElementById("news-form");
const newsTitle = document.getElementById("news-title");
const newsText = document.getElementById("news-text");
const newsImage = document.getElementById("news-image");
const newsPreview = document.getElementById("news-preview");
const newsError = document.getElementById("news-error");
const newsSubmit = document.getElementById("news-submit");
const newsCancel = document.getElementById("news-cancel");
const lightbox = document.getElementById("lightbox");
const lightboxImage = document.getElementById("lightbox-image");

const latestBox = document.getElementById("latest-list");
const shortFrame = document.getElementById("short-frame");
const shortTitle = document.getElementById("short-title");
const shortControls = document.getElementById("short-controls");
const shortPrev = document.getElementById("short-prev");
const shortNext = document.getElementById("short-next");
const shortCount = document.getElementById("short-count");

const vibeCard = document.getElementById("vibe-card");
const vibeArtA = document.getElementById("vibe-art-a");
const vibeArtB = document.getElementById("vibe-art-b");
const vibeTrackText = document.getElementById("vibe-track");
const vibeArtistText = document.getElementById("vibe-artist");
const vibeHint = document.getElementById("vibe-hint");
const vibeEdit = document.getElementById("vibe-edit");
const vibeDialog = document.getElementById("vibe-dialog");
const vibeForm = document.getElementById("vibe-form");
const vibeAdminList = document.getElementById("vibe-admin-list");
const vibeTitleInput = document.getElementById("vibe-title");
const vibeArtistInput = document.getElementById("vibe-artist-input");
const vibeAudioInput = document.getElementById("vibe-audio");
const vibePosterInput = document.getElementById("vibe-poster");
const vibeError = document.getElementById("vibe-error");
const vibeAdd = document.getElementById("vibe-add");
const vibeClear = document.getElementById("vibe-clear");
const vibeClose = document.getElementById("vibe-close");

const chatSection = document.getElementById("chat");
const chatTeamSelect = document.getElementById("chat-team");
const chatStatus = document.getElementById("chat-status");
const chatOnline = document.getElementById("chat-online");
const chatMessagesBox = document.getElementById("chat-messages");
const chatLogin = document.getElementById("chat-login");
const chatLoginButton = document.getElementById("chat-login-button");
const chatNickForm = document.getElementById("chat-nick-form");
const chatNick = document.getElementById("chat-nick");
const chatForm = document.getElementById("chat-form");
const chatMe = document.getElementById("chat-me");
const chatText = document.getElementById("chat-text");

const remindersBox = document.getElementById("reminders-box");
const remindersList = document.getElementById("reminders-list");
const alertsButton = document.getElementById("alerts-button");

let currentUser = null; // { email } when logged in, otherwise null
let favorites = [];
let hlsPlayer = null;
let reminders = []; // matches this user wants to be reminded about
let lastMatches = []; // the matches currently shown on the page

// ---------- Small helpers ----------
async function getJson(url, options) {
  const response = await fetch(url, options);
  let data = null;
  try {
    data = await response.json();
  } catch (error) {
    data = null;
  }
  if (!response.ok) {
    const message = (data && data.error) || "Request failed: " + response.status;
    const problem = new Error(message);
    problem.status = response.status;
    throw problem;
  }
  return data;
}

function postJson(url, body) {
  return getJson(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
}

// Builds an element. Using textContent keeps the page safe from injected code.
function make(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function showMessage(box, text) {
  box.replaceChildren(make("p", "muted", text));
}

function formatDate(isoText) {
  return new Date(isoText).toLocaleString([], {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit"
  });
}

function isSafeUrl(text) {
  try {
    const url = new URL(text);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch (error) {
    return false;
  }
}

// ---------- Account ----------
function updateAccountArea() {
  heroSignup.hidden = Boolean(currentUser);
  postNewsButton.hidden = !(currentUser && currentUser.isAdmin);
  vibeEdit.hidden = !(currentUser && currentUser.isAdmin);
  updateChatComposer();
  if (currentUser) {
    userEmailText.textContent = currentUser.email;
    userEmailText.hidden = false;
    logoutButton.hidden = false;
    openAuthButton.hidden = true;
  } else {
    userEmailText.hidden = true;
    logoutButton.hidden = true;
    openAuthButton.hidden = false;
  }
}

function openAuthDialog() {
  authError.hidden = true;
  authForm.reset();
  authDialog.showModal();
  authEmail.focus();
}

async function submitAuth(kind) {
  authError.hidden = true;
  if (!authForm.reportValidity()) return;

  try {
    const result = await postJson("/api/" + kind, {
      email: authEmail.value,
      password: authPassword.value
    });

    if (result.verify) {
      authDialog.close();
      openVerifyDialog(result.email);
      return;
    }

    authDialog.close();
    await finishLogin(result.user);
  } catch (error) {
    authError.textContent = error.message;
    authError.hidden = false;
  }
}

async function finishLogin(user) {
  currentUser = user;
  updateAccountArea();
  reconnectChat();
  favorites = await getJson("/api/favorites");
  await loadReminders();
  loadLeague();
  loadStreams();
  loadNews();
}

let verifyEmail = "";
let resendTimer = null;

function showVerifyError(text) {
  verifyError.textContent = text;
  verifyError.hidden = false;
}

function startResendCountdown(seconds) {
  clearInterval(resendTimer);
  let left = seconds;
  verifyResend.disabled = true;
  verifyResend.textContent = "Send a new code (" + left + ")";
  resendTimer = setInterval(() => {
    left -= 1;
    if (left <= 0) {
      clearInterval(resendTimer);
      verifyResend.disabled = false;
      verifyResend.textContent = "Send a new code";
    } else {
      verifyResend.textContent = "Send a new code (" + left + ")";
    }
  }, 1000);
}

function openVerifyDialog(email) {
  verifyEmail = email;
  verifyEmailText.textContent = email;
  verifyError.hidden = true;
  verifyForm.reset();
  startResendCountdown(60);
  verifyDialog.showModal();
  verifyCode.focus();
}


verifyForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  verifyError.hidden = true;
  verifySubmit.disabled = true;

  try {
    const result = await postJson("/api/verify", { email: verifyEmail, code: verifyCode.value });
    verifyDialog.close();
    clearInterval(resendTimer);
    await finishLogin(result.user);
  } catch (error) {
    showVerifyError(error.message);
  } finally {
    verifySubmit.disabled = false;
  }
});

verifyResend.addEventListener("click", async () => {
  verifyError.hidden = true;
  try {
    await postJson("/api/resend", { email: verifyEmail });
    startResendCountdown(60);
  } catch (error) {
    showVerifyError(error.message);
  }
});

verifyCancel.addEventListener("click", () => {
  clearInterval(resendTimer);
  verifyDialog.close();
});

async function logout() {
  try {
    await postJson("/api/logout", {});
  } catch (error) {
    // even if this fails, show the logged-out screen
  }
  currentUser = null;
  favorites = [];
  updateAccountArea();
  reconnectChat();
  reminders = [];
  renderReminders();
  loadLeague();
  loadStreams();
  loadNews();
}

openAuthButton.addEventListener("click", openAuthDialog);
heroSignup.addEventListener("click", openAuthDialog);
logoutButton.addEventListener("click", logout);
authCancel.addEventListener("click", () => authDialog.close());
authForm.addEventListener("submit", (event) => {
  event.preventDefault();
  submitAuth("login");
});
signupButton.addEventListener("click", () => submitAuth("register"));

// ---------- Scores ----------
function renderMatches(matches) {
  if (!matches.length) {
    showMessage(matchesBox, "No matches in the next few days.");
    return;
  }

  const rows = matches.map((match) => {
    const row = make("div", "match");
    row.appendChild(make("span", "home", match.home));

    const hasScore = match.homeScore !== null && match.awayScore !== null;
    const scoreText = hasScore ? match.homeScore + " - " + match.awayScore : "vs";
    row.appendChild(make("span", "score", scoreText));

    row.appendChild(make("span", "away", match.away));

    let whenText = formatDate(match.date);
    if (match.status === "IN_PLAY" || match.status === "PAUSED") {
      whenText = "Live now";
      row.classList.add("is-live");
    }
    row.appendChild(make("span", "when", whenText));

    // Upcoming matches get a "Remind me" button
    if (match.status === "TIMED" || match.status === "SCHEDULED") {
      const isSet = reminders.some((item) => item.matchId === match.id);
      const button = make(
        "button",
        isSet ? "remind is-set" : "remind",
        isSet ? "Reminder set" : "Remind me"
      );
      button.addEventListener("click", () => toggleReminder(match));
      row.appendChild(button);
    }
    return row;
  });

  matchesBox.replaceChildren(...rows);
}

// ---------- Table ----------
function renderTable(rows) {
  if (!rows.length) {
    showMessage(tableBox, "No table available for this league.");
    return;
  }

  const table = make("table");
  const head = make("tr");
  ["#", "Team", "P", "W", "D", "L", "GD", "Pts"].forEach((label) => {
    head.appendChild(make("th", "", label));
  });
  table.appendChild(head);

  rows.forEach((row) => {
    const tr = make("tr");
    if (row.position <= 4) tr.className = "top";
    tr.appendChild(make("td", "", String(row.position)));

    const teamCell = make("td", "team");
    if (favorites.includes(row.team)) teamCell.appendChild(make("span", "dot", "●"));
    teamCell.appendChild(document.createTextNode(row.team));
    teamCell.title = "Tap to follow or unfollow";
    teamCell.addEventListener("click", () => toggleFavorite(row.team));
    tr.appendChild(teamCell);

    tr.appendChild(make("td", "", String(row.played)));
    tr.appendChild(make("td", "", String(row.won)));
    tr.appendChild(make("td", "", String(row.drawn)));
    tr.appendChild(make("td", "", String(row.lost)));
    tr.appendChild(make("td", "", String(row.goalDifference)));
    tr.appendChild(make("td", "points", String(row.points)));
    table.appendChild(tr);
  });

  tableBox.replaceChildren(table);
  updateChatTeams(rows.map((row) => row.team));
}

async function toggleFavorite(team) {
  if (!currentUser) {
    openAuthDialog();
    return;
  }

  try {
    if (favorites.includes(team)) {
      favorites = await getJson("/api/favorites/" + encodeURIComponent(team), {
        method: "DELETE"
      });
    } else {
      favorites = await postJson("/api/favorites", { team });
    }
    loadLeague();
  } catch (error) {
    if (error.status === 401) {
      currentUser = null;
      favorites = [];
      updateAccountArea();
      openAuthDialog();
      return;
    }
    notice.textContent = "Could not save your followed teams.";
    notice.hidden = false;
  }
}

async function loadLeague() {
  const code = competitionSelect.value;
  try {
    const [matchData, tableData] = await Promise.all([
      getJson("/api/matches?competition=" + code),
      getJson("/api/standings?competition=" + code)
    ]);

    lastMatches = matchData.matches;
    renderMatches(lastMatches);
    renderTable(tableData.table);

    if (matchData.source === "sample" || tableData.source === "sample") {
      notice.textContent =
        "Showing sample data. " + (matchData.note || tableData.note || "") +
        " Add your free API key to see real scores (see README.md).";
      notice.hidden = false;
    } else {
      notice.hidden = true;
    }
  } catch (error) {
    showMessage(matchesBox, "Could not load scores. Is the server running?");
    showMessage(tableBox, "Could not load the table.");
  }
}

// ---------- Highlights ----------
function renderHighlights(list) {
  if (!list.length) {
    showMessage(
      highlightBox,
      "No highlights yet. Add official YouTube video IDs to data/highlights.json."
    );
    return;
  }

  const cards = [];
  list.forEach((item) => {
    if (!/^[\w-]{11}$/.test(item.videoId || "")) return;
    const card = make("div", "card");
    const wrap = make("div", "video-wrap");
    const frame = document.createElement("iframe");
    frame.src = "https://www.youtube-nocookie.com/embed/" + item.videoId;
    frame.title = item.title || "Highlights";
    frame.allow = "encrypted-media; picture-in-picture";
    frame.allowFullscreen = true;
    frame.loading = "lazy";
    wrap.appendChild(frame);
    card.appendChild(wrap);
    card.appendChild(make("h3", "", item.title || "Highlights"));
    cards.push(card);
  });

  if (!cards.length) {
    showMessage(highlightBox, "Highlights file has no valid video IDs.");
    return;
  }
  highlightBox.replaceChildren(...cards);
}

// ---------- Live streams (only ones you have permission for) ----------
function playStream(stream) {
  if (!isSafeUrl(stream.url)) return;

  if (hlsPlayer) {
    hlsPlayer.destroy();
    hlsPlayer = null;
  }

  player.hidden = false;

  const isHls = stream.url.toLowerCase().includes(".m3u8");
  if (isHls && window.Hls && Hls.isSupported()) {
    hlsPlayer = new Hls();
    hlsPlayer.loadSource(stream.url);
    hlsPlayer.attachMedia(player);
  } else {
    player.src = stream.url;
  }
  player.play().catch(() => {});
  player.scrollIntoView({ behavior: "smooth", block: "center" });
}

function renderStreams(list) {
  if (!list.length) {
    showMessage(
      streamBox,
      "No live streams right now. Add streams you have permission to show in data/streams.json."
    );
    return;
  }

  const rows = list
    .filter((stream) => isSafeUrl(stream.url))
    .map((stream) => {
      const row = make("div", "stream");
      const info = make("div");
      info.appendChild(make("span", "", stream.title || "Stream"));
      if (stream.note) info.appendChild(make("small", "", stream.note));
      row.appendChild(info);

      const button = make("button", "", "Watch");
      button.addEventListener("click", () => playStream(stream));
      row.appendChild(button);
      return row;
    });

  if (!rows.length) {
    showMessage(streamBox, "Streams file has no valid links.");
    return;
  }
  streamBox.replaceChildren(...rows);
}

// Stops and hides the video player (used when someone logs out)
function stopPlayer() {
  if (hlsPlayer) {
    hlsPlayer.destroy();
    hlsPlayer = null;
  }
  player.pause();
  player.removeAttribute("src");
  player.load();
  player.hidden = true;
}

// Live streams are for signed-up users only. The server also checks this.
async function loadStreams() {
  if (!currentUser) {
    stopPlayer();
    const box = make("div", "locked");
    box.appendChild(make("p", "muted", "Live streams are for members only. It is free."));
    const button = make("button", "", "Sign up to watch");
    button.addEventListener("click", openAuthDialog);
    box.appendChild(button);
    streamBox.replaceChildren(box);
    return;
  }

  try {
    renderStreams(await getJson("/api/streams"));
  } catch (error) {
    if (error.status === 401) {
      currentUser = null;
      updateAccountArea();
      loadStreams();
      return;
    }
    showMessage(streamBox, "Could not load streams.");
  }
}

// ---------- Background video and music ----------
const hero = document.getElementById("hero");
const heroVideo = document.getElementById("hero-video");
const heroTitle = document.getElementById("hero-title");
const musicBar = document.getElementById("music-bar");
const musicToggle = document.getElementById("music-toggle");
const musicNext = document.getElementById("music-next");
const musicTitle = document.getElementById("music-title");
const musicVolume = document.getElementById("music-volume");

const audio = new Audio();
audio.volume = Number(musicVolume.value);
let tracks = [];
let trackIndex = 0;
let musicPausedByUser = false;

try {
  musicPausedByUser = localStorage.getItem("musicPaused") === "1";
} catch (error) {
  musicPausedByUser = false;
}

function rememberMusicPaused(value) {
  musicPausedByUser = value;
  try {
    localStorage.setItem("musicPaused", value ? "1" : "0");
  } catch (error) {
    // storage not available, that is fine
  }
}

function updateMusicButton() {
  musicToggle.textContent = audio.paused ? "Play" : "Pause";
}

function loadTrack(index) {
  trackIndex = (index + tracks.length) % tracks.length;
  audio.src = tracks[trackIndex].url;
  musicTitle.textContent = tracks[trackIndex].title;
}

function playMusic() {
  return audio.play().then(updateMusicButton).catch(updateMusicButton);
}

// Browsers block sound until the visitor clicks or taps something.
// So the music starts on the first click or key press on the page.
function startOnFirstInteraction(event) {
  if (musicBar.contains(event.target)) return;
  document.removeEventListener("pointerdown", startOnFirstInteraction);
  document.removeEventListener("keydown", startOnFirstInteraction);
  if (!musicPausedByUser && audio.paused) playMusic();
}

function setupMusic(list) {
  if (!list.length) return;
  tracks = list;
  loadTrack(0);
  musicBar.hidden = false;
  updateMusicButton();

  musicToggle.addEventListener("click", () => {
    if (audio.paused) {
      rememberMusicPaused(false);
      playMusic();
    } else {
      rememberMusicPaused(true);
      audio.pause();
      updateMusicButton();
    }
  });

  musicNext.addEventListener("click", () => {
    loadTrack(trackIndex + 1);
    rememberMusicPaused(false);
    playMusic();
  });

  musicVolume.addEventListener("input", () => {
    audio.volume = Number(musicVolume.value);
  });

  audio.addEventListener("ended", () => {
    loadTrack(trackIndex + 1);
    playMusic();
  });

  document.addEventListener("pointerdown", startOnFirstInteraction);
  document.addEventListener("keydown", startOnFirstInteraction);
}

function setupVideo(video) {
  if (!video) return;
  heroVideo.src = video.url;
  heroTitle.textContent = video.title || "";
  heroVideo.hidden = false;
  heroVideo.play().catch(() => {});
}

async function loadMedia() {
  try {
    const media = await getJson("/api/media");
    setupVideo(media.backgroundVideo);
    setupMusic(media.music || []);
  } catch (error) {
    // no background media, the site still works
  }
}

// ---------- News ----------
function formatNewsDate(isoText) {
  return new Date(isoText).toLocaleDateString([], {
    day: "numeric",
    month: "short",
    year: "numeric"
  });
}

function openLightbox(url, title) {
  lightboxImage.src = url;
  lightboxImage.alt = title;
  lightbox.showModal();
}

lightbox.addEventListener("click", () => lightbox.close());

async function deleteNews(item) {
  if (!confirm('Delete "' + item.title + '"? This cannot be undone.')) return;
  try {
    await getJson("/api/admin/news/" + encodeURIComponent(item.id), { method: "DELETE" });
    loadNews();
  } catch (error) {
    alert(error.message);
  }
}

function renderNews(list) {
  if (!list.length) {
    const isAdmin = currentUser && currentUser.isAdmin;
    showMessage(
      newsBox,
      isAdmin ? "No news yet. Click Post news to add your first story." : "No news yet. Check back soon."
    );
    return;
  }

  const cards = list.map((item) => {
    const card = make("article", "news-card");

    if (item.imageUrl) {
      const image = document.createElement("img");
      image.className = "news-image";
      image.src = item.imageUrl;
      image.alt = item.title;
      image.loading = "lazy";
      image.title = "Click to see the full poster";
      image.addEventListener("click", () => openLightbox(item.imageUrl, item.title));
      card.appendChild(image);
    }

    const body = make("div", "news-body");
    body.appendChild(make("span", "news-date", formatNewsDate(item.createdAt)));
    body.appendChild(make("h3", "", item.title));
    if (item.body) body.appendChild(make("p", "news-text", item.body));

    if (currentUser && currentUser.isAdmin) {
      const remove = make("button", "news-delete", "Delete");
      remove.addEventListener("click", () => deleteNews(item));
      body.appendChild(remove);
    }

    card.appendChild(body);
    return card;
  });

  newsBox.replaceChildren(...cards);
}

async function loadNews() {
  try {
    const list = await getJson("/api/news");
    renderNews(list);
    renderLatest(list);
  } catch (error) {
    showMessage(newsBox, "Could not load news.");
    showMessage(latestBox, "Could not load news.");
  }
}

// The small "Latest news and posts" box on the front page (newest 5)
function renderLatest(list) {
  if (!list.length) {
    showMessage(latestBox, "No news yet. Check back soon.");
    return;
  }

  const items = list.slice(0, 5).map((item) => {
    const row = make("div", item.imageUrl ? "latest-item" : "latest-item no-image");

    if (item.imageUrl) {
      const thumb = document.createElement("img");
      thumb.className = "latest-thumb";
      thumb.src = item.imageUrl;
      thumb.alt = "";
      thumb.loading = "lazy";
      row.appendChild(thumb);
    }

    const text = make("div");
    text.appendChild(make("p", "", formatNewsDate(item.createdAt)));
    text.appendChild(make("h3", "", item.title));
    if (item.body) text.appendChild(make("p", "latest-snippet", item.body));
    row.appendChild(text);

    // Poster: open it full size. Text-only story: jump to the News section.
    row.addEventListener("click", () => {
      if (item.imageUrl) {
        openLightbox(item.imageUrl, item.title);
      } else {
        document.getElementById("news").scrollIntoView({ behavior: "smooth" });
      }
    });
    return row;
  });

  latestBox.replaceChildren(...items);
}

// ---------- Shorts (celebration videos) ----------
let shorts = [];
let shortIndex = 0;

function showShort(index) {
  if (!shorts.length) {
    showMessage(shortFrame, "No shorts yet. Add celebration videos to data/shorts.json.");
    shortTitle.textContent = "";
    shortControls.hidden = true;
    return;
  }

  shortIndex = (index + shorts.length) % shorts.length;
  const item = shorts[shortIndex];

  let media;
  if (item.videoId) {
    media = document.createElement("iframe");
    media.src = "https://www.youtube-nocookie.com/embed/" + item.videoId + "?rel=0&playsinline=1";
    media.allow = "encrypted-media; picture-in-picture; fullscreen";
    media.allowFullscreen = true;
    media.title = item.title;
  } else {
    media = document.createElement("video");
    media.src = item.url;
    media.controls = true;
    media.loop = true;
    media.playsInline = true;
    media.preload = "metadata";
    media.addEventListener("play", pauseVibeForVideo); // stop the music while a short plays
  }

  shortFrame.replaceChildren(media);
  shortTitle.textContent = item.title;
  shortCount.textContent = shortIndex + 1 + " / " + shorts.length;
  shortControls.hidden = shorts.length < 2;
}

async function loadShorts() {
  try {
    shorts = await getJson("/api/shorts");
  } catch (error) {
    shorts = [];
  }
  showShort(0);
}

shortPrev.addEventListener("click", () => showShort(shortIndex - 1));
shortNext.addEventListener("click", () => showShort(shortIndex + 1));

// ----- Posting news (admin only) -----
const MAX_IMAGE_BYTES = 3 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];

function showNewsError(text) {
  newsError.textContent = text;
  newsError.hidden = false;
}

function openNewsDialog() {
  newsForm.reset();
  newsPreview.hidden = true;
  newsError.hidden = true;
  newsDialog.showModal();
  newsTitle.focus();
}

newsImage.addEventListener("change", () => {
  const file = newsImage.files[0];
  newsError.hidden = true;
  if (!file) {
    newsPreview.hidden = true;
    return;
  }
  if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {
    showNewsError("Please choose a JPG, PNG, WebP or GIF image.");
    newsImage.value = "";
    newsPreview.hidden = true;
    return;
  }
  if (file.size > MAX_IMAGE_BYTES) {
    showNewsError("That image is too big. The limit is 3 MB.");
    newsImage.value = "";
    newsPreview.hidden = true;
    return;
  }
  newsPreview.src = URL.createObjectURL(file);
  newsPreview.hidden = false;
});

async function uploadImage(file) {
  const response = await fetch("/api/admin/image", {
    method: "POST",
    headers: { "Content-Type": file.type },
    body: file
  });
  let data = null;
  try {
    data = await response.json();
  } catch (error) {
    data = null;
  }
  if (!response.ok) throw new Error((data && data.error) || "Image upload failed.");
  return data.imageId;
}

newsForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  newsError.hidden = true;
  newsSubmit.disabled = true;
  newsSubmit.textContent = "Posting...";

  try {
    const file = newsImage.files[0];
    const imageId = file ? await uploadImage(file) : null;
    await postJson("/api/admin/news", {
      title: newsTitle.value,
      body: newsText.value,
      imageId
    });
    newsDialog.close();
    loadNews();
  } catch (error) {
    showNewsError(error.message);
  } finally {
    newsSubmit.disabled = false;
    newsSubmit.textContent = "Post";
  }
});

postNewsButton.addEventListener("click", openNewsDialog);
newsCancel.addEventListener("click", () => newsDialog.close());

// ---------- Match reminders ----------
function alertsSupported() {
  return "Notification" in window;
}

function updateAlertsButton() {
  // Show the button only while the browser still needs to ask for permission
  alertsButton.hidden = !(alertsSupported() && Notification.permission === "default");
}

function renderReminders() {
  if (!currentUser) {
    remindersBox.hidden = true;
    return;
  }

  remindersBox.hidden = false;
  updateAlertsButton();

  if (!reminders.length) {
    remindersList.replaceChildren(
      make("p", "muted", "Tap Remind me on an upcoming match to save it here.")
    );
    return;
  }

  const rows = reminders.map((item) => {
    const row = make("div", "reminder-item");
    row.appendChild(make("span", "", item.home + " vs " + item.away));
    row.appendChild(make("small", "", formatDate(item.date)));
    const remove = make("button", "quiet small", "Remove");
    remove.addEventListener("click", () => removeReminderFor(item.matchId));
    row.appendChild(remove);
    return row;
  });
  remindersList.replaceChildren(...rows);
}

async function loadReminders() {
  if (!currentUser) {
    reminders = [];
  } else {
    try {
      reminders = await getJson("/api/reminders");
    } catch (error) {
      reminders = [];
    }
  }
  renderReminders();
}

function showReminderProblem(error) {
  if (error.status === 401) {
    currentUser = null;
    reminders = [];
    updateAccountArea();
    renderReminders();
    openAuthDialog();
    return;
  }
  notice.textContent = error.message;
  notice.hidden = false;
}

async function toggleReminder(match) {
  if (!currentUser) {
    openAuthDialog();
    return;
  }

  try {
    if (reminders.some((item) => item.matchId === match.id)) {
      reminders = await getJson("/api/reminders/" + encodeURIComponent(match.id), {
        method: "DELETE"
      });
    } else {
      reminders = await postJson("/api/reminders", {
        matchId: match.id,
        home: match.home,
        away: match.away,
        date: match.date
      });
    }
    renderReminders();
    renderMatches(lastMatches);
  } catch (error) {
    showReminderProblem(error);
  }
}

async function removeReminderFor(matchId) {
  try {
    reminders = await getJson("/api/reminders/" + encodeURIComponent(matchId), {
      method: "DELETE"
    });
    renderReminders();
    renderMatches(lastMatches);
  } catch (error) {
    showReminderProblem(error);
  }
}

// Browser alerts: a pop-up 15 minutes before kick-off.
// They work only while the site is open in a browser tab.
const notifiedMatches = new Set();

alertsButton.addEventListener("click", async () => {
  try {
    await Notification.requestPermission();
  } catch (error) {
    // ignore, the button just stays as it is
  }
  updateAlertsButton();
});

function checkReminders() {
  if (!alertsSupported() || Notification.permission !== "granted") return;
  const now = Date.now();

  reminders.forEach((item) => {
    const minutes = (new Date(item.date).getTime() - now) / 60000;
    if (minutes > 0 && minutes <= 15 && !notifiedMatches.has(item.matchId)) {
      notifiedMatches.add(item.matchId);
      try {
        new Notification("Kick-off soon", {
          body: item.home + " vs " + item.away + " starts in " + Math.ceil(minutes) + " min"
        });
      } catch (error) {
        // some browsers block pop-ups, that is fine
      }
    }
  });
}

setInterval(checkReminders, 60 * 1000);

// ---------- Fan chat ----------
// One room per team. Messages arrive instantly through a WebSocket.
let chatSocket = null;
let chatActive = false; // becomes true when the chat section first scrolls into view
let chatWantedRoom = null;
let chatRetry = 0;
let chatTimer = null;
let chatStatusTimer = null;
let chatIsAdmin = false;

function slugify(name) {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  if (slug) return slug;
  // names without English letters get a code made from the name
  let hash = 0;
  for (const letter of name) hash = (hash * 31 + letter.charCodeAt(0)) >>> 0;
  return "t" + hash.toString(36);
}

function chatIsOpen() {
  return chatSocket && chatSocket.readyState === WebSocket.OPEN;
}

function setChatStatus(text, problem) {
  chatStatus.textContent = text;
  chatStatus.classList.toggle("problem", Boolean(problem));
  clearTimeout(chatStatusTimer);
  if (problem) {
    chatStatusTimer = setTimeout(() => {
      setChatStatus(chatIsOpen() ? "Connected" : "Reconnecting...");
    }, 5000);
  }
}

function updateChatComposer() {
  const loggedIn = Boolean(currentUser);
  const hasNickname = loggedIn && Boolean(currentUser.nickname);
  chatLogin.hidden = loggedIn;
  chatNickForm.hidden = !(loggedIn && !hasNickname);
  chatForm.hidden = !hasNickname;
  if (hasNickname) chatMe.textContent = currentUser.nickname + ":";
}

function chatPlaceholder(text) {
  chatMessagesBox.replaceChildren(make("p", "muted chat-empty", text));
}

function chatMessageNode(message) {
  const row = make("div", "chat-msg");
  row.dataset.id = message.id;

  const head = make("div", "chat-head");
  head.appendChild(make("strong", "chat-name", message.name));
  if (message.role === "admin") head.appendChild(make("span", "chat-badge admin", "Admin"));
  else if (message.role === "member") head.appendChild(make("span", "chat-badge", "Member"));
  head.appendChild(
    make(
      "time",
      "",
      new Date(message.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    )
  );

  if (chatIsAdmin) {
    const remove = make("button", "chat-delete quiet small", "Delete");
    remove.addEventListener("click", () => {
      if (chatIsOpen()) chatSocket.send(JSON.stringify({ type: "delete", id: message.id }));
    });
    head.appendChild(remove);
  }

  row.appendChild(head);
  row.appendChild(make("p", "chat-text", message.text));
  return row;
}

function showChatHistory(messages) {
  if (!messages.length) {
    chatPlaceholder("No messages yet. Say hi to the fans!");
    return;
  }
  chatMessagesBox.replaceChildren(...messages.map(chatMessageNode));
  chatMessagesBox.scrollTop = chatMessagesBox.scrollHeight;
}

function addChatMessage(message) {
  const empty = chatMessagesBox.querySelector(".chat-empty");
  if (empty) empty.remove();

  const nearBottom =
    chatMessagesBox.scrollHeight - chatMessagesBox.scrollTop - chatMessagesBox.clientHeight < 80;
  chatMessagesBox.appendChild(chatMessageNode(message));
  while (chatMessagesBox.children.length > 200) chatMessagesBox.firstChild.remove();
  if (nearBottom) chatMessagesBox.scrollTop = chatMessagesBox.scrollHeight;
}

function handleChatEvent(raw) {
  let event;
  try {
    event = JSON.parse(raw);
  } catch (error) {
    return;
  }

  if (event.type === "history") {
    chatIsAdmin = Boolean(event.admin);
    showChatHistory(event.messages || []);
  } else if (event.type === "message") {
    addChatMessage(event.message);
  } else if (event.type === "deleted") {
    for (const row of chatMessagesBox.querySelectorAll(".chat-msg")) {
      if (row.dataset.id === event.id) row.remove();
    }
  } else if (event.type === "count") {
    chatOnline.textContent = event.online + " online";
    chatOnline.hidden = false;
  } else if (event.type === "error") {
    setChatStatus(event.error, true);
  }
}

function connectChat() {
  chatActive = true;
  if (chatSocket && chatSocket.readyState <= WebSocket.OPEN) return; // already connecting or open

  const protocol = location.protocol === "https:" ? "wss://" : "ws://";
  const socket = new WebSocket(protocol + location.host + "/chat");
  chatSocket = socket;
  setChatStatus("Connecting...");

  socket.addEventListener("open", () => {
    chatRetry = 0;
    setChatStatus("Connected");
    if (chatWantedRoom) socket.send(JSON.stringify({ type: "join", room: chatWantedRoom }));
  });

  socket.addEventListener("message", (event) => handleChatEvent(event.data));

  socket.addEventListener("close", () => {
    if (chatSocket !== socket) return; // we replaced it on purpose
    chatOnline.hidden = true;
    setChatStatus("Reconnecting...");
    const wait = Math.min(15000, 1500 * 2 ** chatRetry);
    chatRetry += 1;
    chatTimer = setTimeout(connectChat, wait);
  });
}

// Used after logging in or out, so the server knows who we are now
function reconnectChat() {
  if (!chatActive) return;
  clearTimeout(chatTimer);
  chatRetry = 0;
  const old = chatSocket;
  chatSocket = null;
  if (old) old.close();
  connectChat();
}

function wantRoom(team) {
  chatWantedRoom = slugify(team);
  chatPlaceholder("Loading...");
  if (chatIsOpen()) chatSocket.send(JSON.stringify({ type: "join", room: chatWantedRoom }));
}

// Fills the team list from the league table
function updateChatTeams(teams) {
  if (!teams.length) return;
  const previous = chatTeamSelect.value;
  chatTeamSelect.replaceChildren(
    ...teams.map((team) => {
      const option = document.createElement("option");
      option.value = team;
      option.textContent = team;
      return option;
    })
  );

  const keep = teams.includes(previous)
    ? previous
    : favorites.find((team) => teams.includes(team)) || teams[0];
  chatTeamSelect.value = keep;
  if (keep !== previous) wantRoom(keep);
}

chatTeamSelect.addEventListener("change", () => wantRoom(chatTeamSelect.value));
chatLoginButton.addEventListener("click", openAuthDialog);

chatNickForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  try {
    const result = await postJson("/api/nickname", { nickname: chatNick.value });
    currentUser = result.user;
    updateAccountArea();
    reconnectChat();
  } catch (error) {
    setChatStatus(error.message, true);
  }
});

chatForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const text = chatText.value.trim();
  if (!text) return;
  if (!chatIsOpen()) {
    setChatStatus("Not connected yet. Please wait a moment.", true);
    return;
  }
  chatSocket.send(JSON.stringify({ type: "say", text }));
  chatText.value = "";
});

// Connect only when the visitor scrolls near the chat, to save server power
if ("IntersectionObserver" in window) {
  const chatWatcher = new IntersectionObserver(
    (entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        chatWatcher.disconnect();
        connectChat();
      }
    },
    { rootMargin: "300px" }
  );
  chatWatcher.observe(chatSection);
} else {
  connectChat();
}

// ---------- Today's vibe (music square) ----------
// Tap the square to start. Songs then play one after another by themselves.
// The poster changes with every song. The music stops by itself when the visitor
// watches a highlight, a short or a live stream.
const vibeAudio = new Audio();
vibeAudio.preload = "none";

let vibeTracks = [];
let vibeIndex = 0;
let vibeStarted = false;
let vibeFront = "a"; // which poster layer is showing now
let vibeFailures = 0;

const VIBE_HINTS = {
  idle: "Tap to play",
  playing: "Now playing",
  paused: "Tap to resume",
  watching: "Paused while you watch. Tap to resume",
  empty: "Playlist coming soon",
  error: "Could not play. Tap to try again"
};

function setVibeState(state) {
  vibeCard.dataset.state = state;
  vibeHint.textContent = VIBE_HINTS[state] || "";
  vibeCard.setAttribute(
    "aria-label",
    "Today's vibe. " + (state === "playing" ? "Playing. Tap to pause." : VIBE_HINTS[state])
  );
}

// Shows the poster of a song with a soft cross-fade
function showVibeArt(track, index) {
  vibeCard.style.setProperty("--hue", String((index * 47 + 300) % 360));
  const incoming = vibeFront === "a" ? vibeArtB : vibeArtA;
  const outgoing = vibeFront === "a" ? vibeArtA : vibeArtB;
  const safe = /^\/api\/news\/image\/[a-f0-9]{24}$/.test(track.posterUrl || "");

  if (!safe) {
    outgoing.classList.remove("on");
    incoming.classList.remove("on");
    return;
  }

  const loader = new Image();
  loader.onload = () => {
    incoming.style.backgroundImage = 'url("' + track.posterUrl + '")';
    incoming.classList.add("on");
    outgoing.classList.remove("on");
    vibeFront = vibeFront === "a" ? "b" : "a";
  };
  loader.src = track.posterUrl;
}

function loadVibeTrack(index) {
  vibeIndex = (index + vibeTracks.length) % vibeTracks.length;
  const track = vibeTracks[vibeIndex];
  vibeAudio.src = track.audioUrl;
  vibeAudio.loop = vibeTracks.length === 1;
  vibeTrackText.textContent = track.title;
  vibeArtistText.textContent = track.artist;
  showVibeArt(track, vibeIndex);

  try {
    if ("mediaSession" in navigator) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.title,
        artist: track.artist || "90Live",
        album: "Today's vibe",
        artwork: track.posterUrl ? [{ src: track.posterUrl }] : []
      });
    }
  } catch (error) {
    // not supported, that is fine
  }
}

function playVibe() {
  // The older background music bar (media.json) must not play at the same time
  audio.pause();
  updateMusicButton();

  return vibeAudio.play().catch(() => {
    setVibeState("error");
  });
}

function pauseVibeForVideo() {
  if (!vibeAudio.paused) {
    vibeAudio.pause();
    setVibeState("watching");
  }
}

vibeCard.addEventListener("click", () => {
  if (!vibeTracks.length) return;

  if (!vibeStarted) {
    vibeStarted = true;
    loadVibeTrack(0);
  }

  if (vibeAudio.paused) {
    playVibe();
  } else {
    vibeAudio.pause();
    setVibeState("paused");
  }
});

vibeAudio.addEventListener("playing", () => {
  vibeFailures = 0;
  setVibeState("playing");
});

// When a song ends, the next one starts by itself
vibeAudio.addEventListener("ended", () => {
  loadVibeTrack(vibeIndex + 1);
  playVibe();
});

// A broken song is skipped. If every song is broken, we stop.
vibeAudio.addEventListener("error", () => {
  if (!vibeStarted) return;
  vibeFailures += 1;
  if (vibeFailures >= vibeTracks.length) {
    vibeFailures = 0;
    setVibeState("error");
    return;
  }
  loadVibeTrack(vibeIndex + 1);
  playVibe();
});

// Stop the music when the visitor starts a video:
// the live stream player, or a short that is your own video file...
player.addEventListener("play", pauseVibeForVideo);

// ...or a YouTube video (highlights and shorts). A page cannot see inside a YouTube
// frame, so we stop the music when the visitor clicks into one to watch it.
window.addEventListener("blur", () => {
  setTimeout(() => {
    const active = document.activeElement;
    if (active && active.tagName === "IFRAME" && active.closest("#highlights, #shorts")) {
      pauseVibeForVideo();
    }
  }, 0);
});

async function loadVibe() {
  try {
    vibeTracks = await getJson("/api/vibe");
  } catch (error) {
    vibeTracks = [];
  }

  vibeAudio.pause();
  vibeStarted = false;
  vibeFailures = 0;
  vibeArtA.classList.remove("on");
  vibeArtB.classList.remove("on");
  vibeTrackText.textContent = "";
  vibeArtistText.textContent = "";

  if (vibeTracks.length) {
    vibeCard.disabled = false;
    setVibeState("idle");
  } else {
    vibeCard.disabled = true;
    setVibeState("empty");
  }
}

// ----- Editing the playlist (admin only) -----
const MAX_AUDIO_BYTES = 10 * 1024 * 1024;
const AUDIO_BY_EXTENSION = {
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  ogg: "audio/ogg",
  wav: "audio/wav"
};

function showVibeError(text) {
  vibeError.textContent = text;
  vibeError.hidden = false;
}

function audioTypeOf(file) {
  const fromName = AUDIO_BY_EXTENSION[(file.name.split(".").pop() || "").toLowerCase()];
  return fromName || null;
}

async function uploadFile(url, file, type) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": type },
    body: file
  });
  let data = null;
  try {
    data = await response.json();
  } catch (error) {
    data = null;
  }
  if (!response.ok) throw new Error((data && data.error) || "Upload failed.");
  return data;
}

function renderVibeAdminList() {
  if (!vibeTracks.length) {
    vibeAdminList.replaceChildren(make("p", "muted", "No songs yet. Add your first song below."));
    return;
  }

  const rows = vibeTracks.map((track, number) => {
    const row = make("div", "vibe-admin-item");
    const info = make("div");
    info.appendChild(make("span", "", number + 1 + ". " + track.title));
    if (track.artist) info.appendChild(make("small", "", track.artist));
    row.appendChild(info);

    const remove = make("button", "quiet small", "Remove");
    remove.type = "button";
    remove.addEventListener("click", async () => {
      try {
        await getJson("/api/admin/vibe/" + encodeURIComponent(track.id), { method: "DELETE" });
        await loadVibe();
        renderVibeAdminList();
      } catch (error) {
        showVibeError(error.message);
      }
    });
    row.appendChild(remove);
    return row;
  });
  vibeAdminList.replaceChildren(...rows);
}

vibeEdit.addEventListener("click", () => {
  vibeForm.reset();
  vibeError.hidden = true;
  renderVibeAdminList();
  vibeDialog.showModal();
});

vibeClose.addEventListener("click", () => vibeDialog.close());

vibeClear.addEventListener("click", async () => {
  if (!confirm("Remove ALL songs and posters from today's playlist?")) return;
  try {
    await getJson("/api/admin/vibe", { method: "DELETE" });
    await loadVibe();
    renderVibeAdminList();
  } catch (error) {
    showVibeError(error.message);
  }
});

vibeForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  vibeError.hidden = true;

  const song = vibeAudioInput.files[0];
  const poster = vibePosterInput.files[0];

  const songType = song ? audioTypeOf(song) : null;
  if (!songType) {
    showVibeError("Please choose an MP3, M4A, OGG or WAV song.");
    return;
  }
  if (song.size > MAX_AUDIO_BYTES) {
    showVibeError("That song is too big. The limit is 10 MB.");
    return;
  }
  if (poster && !ALLOWED_IMAGE_TYPES.includes(poster.type)) {
    showVibeError("The poster must be a JPG, PNG or WebP image.");
    return;
  }
  if (poster && poster.size > MAX_IMAGE_BYTES) {
    showVibeError("That poster is too big. The limit is 3 MB.");
    return;
  }

  vibeAdd.disabled = true;
  vibeAdd.textContent = "Uploading...";
  try {
    const posterId = poster
      ? (await uploadFile("/api/admin/image", poster, poster.type)).imageId
      : null;
    const audioId = (await uploadFile("/api/admin/audio", song, songType)).audioId;

    await postJson("/api/admin/vibe", {
      title: vibeTitleInput.value,
      artist: vibeArtistInput.value,
      audioId,
      posterId
    });

    vibeForm.reset();
    await loadVibe();
    renderVibeAdminList();
  } catch (error) {
    showVibeError(error.message);
  } finally {
    vibeAdd.disabled = false;
    vibeAdd.textContent = "Add song";
  }
});

// ---------- Start ----------
async function start() {
  try {
    const competitions = await getJson("/api/competitions");
    competitions.forEach((c) => {
      const option = document.createElement("option");
      option.value = c.code;
      option.textContent = c.name;
      competitionSelect.appendChild(option);
    });
  } catch (error) {
    showMessage(matchesBox, "Could not reach the server. Run: npm start");
    return;
  }

  // Are we already logged in from an earlier visit?
  try {
    const me = await getJson("/api/me");
    currentUser = me.user;
  } catch (error) {
    currentUser = null;
  }
  updateAccountArea();

  try {
    favorites = currentUser ? await getJson("/api/favorites") : [];
  } catch (error) {
    favorites = [];
  }

  await loadReminders();

  competitionSelect.addEventListener("change", loadLeague);
  loadLeague();

  getJson("/api/highlights").then(renderHighlights).catch(() => {
    showMessage(highlightBox, "Could not load highlights.");
  });
  loadStreams();
  loadMedia();
  loadNews();
  loadShorts();
  loadVibe();
}

start();
