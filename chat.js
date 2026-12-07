// 90Live fan chat (real-time, one room per team).
//
// It uses WebSockets (the "ws" library), which keep a live connection open
// between the browser and the server, so messages appear instantly.
//
// Rules:
//   - Anyone can READ a room.
//   - Only logged-in users can WRITE. Each account has a unique nickname.
//   - The admin can delete any message.
//   - No links, max 300 letters, slow down a little between messages.

const { WebSocketServer, WebSocket } = require("ws");

const ROOM_PATTERN = /^[a-z0-9-]{1,40}$/;
const MAX_TEXT = 300;
const HISTORY_SIZE = 50;
const MIN_GAP_MS = 1500; // wait between two messages from one person
const MAX_PER_MINUTE = 15; // messages per person per minute
const MAX_PER_IP_MINUTE = 40; // messages per internet address per minute
const MAX_CONNECTIONS_PER_IP = 8;

// Words that nobody except the admin may use inside a nickname
const RESERVED_NAME = /admin|moderator|staff|90live/i;

// Blocks web links (spam is mostly links)
const LINK_PATTERN =
  /(https?:\/\/|www\.|[a-z0-9-]+\.(com|net|org|io|in|xyz|ru|cn|co|me|ly|gg|tv|app|link|info|site|top)\b)/i;

// ---------- Cleaning text ----------
function cleanNickname(value) {
  const text = String(value || "")
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N} _-]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 20)
    .trim();
  return text.length >= 2 ? text : null;
}

function isReservedNickname(nickname) {
  return RESERVED_NAME.test(nickname.normalize("NFKC"));
}

function cleanText(value) {
  return String(value || "")
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function readCookie(header, name) {
  for (const part of String(header || "").split(";")) {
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

function clientIp(request) {
  const forwarded = String(request.headers["x-forwarded-for"] || "").split(",")[0].trim();
  return forwarded || request.socket.remoteAddress || "unknown";
}

// Stops other websites from opening a chat connection in a visitor's browser
function sameOrigin(request) {
  const origin = request.headers.origin;
  if (!origin) return true;
  try {
    return new URL(origin).host === request.headers.host;
  } catch (error) {
    return false;
  }
}

function rejectUpgrade(socket, code, text) {
  socket.write("HTTP/1.1 " + code + " " + text + "\r\nConnection: close\r\n\r\n");
  socket.destroy();
}

// Keeps only the timestamps from the last minute and tells if there is room for one more
function underLimit(list, limit, now) {
  while (list.length && now - list[0] > 60 * 1000) list.shift();
  return list.length < limit;
}

function attachChat(server, db, options) {
  const isAdminUser = (options && options.isAdmin) || (() => false);

  const wss = new WebSocketServer({ noServer: true, maxPayload: 2048 });
  const rooms = new Map(); // room name -> set of connected sockets
  const connectionsPerIp = new Map();
  const messagesPerIp = new Map();

  // ---------- Sending ----------
  function send(ws, payload) {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(payload));
  }

  function broadcast(room, payload) {
    const members = rooms.get(room);
    if (!members) return;
    const text = JSON.stringify(payload);
    for (const member of members) {
      if (member.readyState === WebSocket.OPEN) member.send(text);
    }
  }

  function broadcastCount(room) {
    const members = rooms.get(room);
    broadcast(room, { type: "count", online: members ? members.size : 0 });
  }

  function leaveRoom(ws) {
    const room = ws.room;
    if (!room) return;
    const members = rooms.get(room);
    if (members) {
      members.delete(ws);
      if (members.size === 0) rooms.delete(room);
    }
    ws.room = null;
    broadcastCount(room);
  }

  // ---------- What visitors can ask for ----------
  async function join(ws, room) {
    if (typeof room !== "string" || !ROOM_PATTERN.test(room)) {
      return send(ws, { type: "error", error: "That chat room does not exist." });
    }
    if (ws.room === room) return;

    leaveRoom(ws);
    if (!rooms.has(room)) rooms.set(room, new Set());
    rooms.get(room).add(ws);
    ws.room = room;

    const messages = await db.listChatMessages(room, HISTORY_SIZE);
    if (ws.room !== room) return; // they moved to another room while we were loading
    send(ws, { type: "history", room, messages, admin: ws.admin, canWrite: Boolean(ws.user) });
    broadcastCount(room);
  }

  async function say(ws, input) {
    if (!ws.user) {
      return send(ws, { type: "error", error: "Please log in to write in the chat." });
    }
    if (!ws.room) {
      return send(ws, { type: "error", error: "Pick a team room first." });
    }
    if (!ws.user.nickname) {
      return send(ws, { type: "error", error: "Choose a nickname first." });
    }

    const text = cleanText(input.text);
    if (!text) return;
    if (text.length > MAX_TEXT) {
      return send(ws, { type: "error", error: "Messages can have up to " + MAX_TEXT + " letters." });
    }
    if (LINK_PATTERN.test(text)) {
      return send(ws, { type: "error", error: "Links are not allowed in the chat." });
    }

    const now = Date.now();
    if (now - ws.lastSent < MIN_GAP_MS || !underLimit(ws.sent, MAX_PER_MINUTE, now)) {
      return send(ws, { type: "error", error: "Slow down a little." });
    }
    const ipList = messagesPerIp.get(ws.ip) || [];
    messagesPerIp.set(ws.ip, ipList);
    if (!underLimit(ipList, MAX_PER_IP_MINUTE, now)) {
      return send(ws, { type: "error", error: "Too many messages from your network. Wait a minute." });
    }
    ws.lastSent = now;
    ws.sent.push(now);
    ipList.push(now);

    const room = ws.room;
    const saved = await db.addChatMessage({
      room,
      name: ws.user.nickname,
      text,
      role: ws.admin ? "admin" : "member"
    });
    broadcast(room, { type: "message", message: saved });
  }

  async function remove(ws, id) {
    if (!ws.admin) {
      return send(ws, { type: "error", error: "Only the admin can delete messages." });
    }
    const room = await db.deleteChatMessage(id);
    if (room) broadcast(room, { type: "deleted", id: String(id) });
  }

  // ---------- A new connection ----------
  server.on("upgrade", async (request, socket, head) => {
    let pathname;
    try {
      pathname = new URL(request.url, "http://localhost").pathname;
    } catch (error) {
      return socket.destroy();
    }
    if (pathname !== "/chat") return socket.destroy();
    if (!sameOrigin(request)) return rejectUpgrade(socket, 403, "Forbidden");

    const ip = clientIp(request);
    if ((connectionsPerIp.get(ip) || 0) >= MAX_CONNECTIONS_PER_IP) {
      return rejectUpgrade(socket, 429, "Too Many Requests");
    }

    let user = null;
    try {
      const token = readCookie(request.headers.cookie, "session");
      user = token ? await db.getUserBySession(token) : null;
    } catch (error) {
      user = null;
    }

    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit("connection", ws, request, { user, ip });
    });
  });

  wss.on("connection", (ws, request, info) => {
    ws.user = info.user;
    ws.ip = info.ip;
    ws.admin = isAdminUser(info.user);
    ws.room = null;
    ws.alive = true;
    ws.lastSent = 0;
    ws.sent = [];

    connectionsPerIp.set(ws.ip, (connectionsPerIp.get(ws.ip) || 0) + 1);

    ws.on("pong", () => {
      ws.alive = true;
    });

    ws.on("message", async (data) => {
      let input;
      try {
        input = JSON.parse(String(data));
      } catch (error) {
        return;
      }
      if (!input || typeof input !== "object") return;

      try {
        if (input.type === "join") await join(ws, input.room);
        else if (input.type === "say") await say(ws, input);
        else if (input.type === "delete") await remove(ws, input.id);
      } catch (error) {
        console.error("Chat error:", error.message);
        send(ws, { type: "error", error: "Something went wrong. Please try again." });
      }
    });

    ws.on("close", () => {
      leaveRoom(ws);
      const left = (connectionsPerIp.get(ws.ip) || 1) - 1;
      if (left <= 0) connectionsPerIp.delete(ws.ip);
      else connectionsPerIp.set(ws.ip, left);
    });

    ws.on("error", () => {});
  });

  // Every 30 seconds: drop dead connections and clean old counters
  const timer = setInterval(() => {
    const now = Date.now();
    for (const ws of wss.clients) {
      if (!ws.alive) {
        ws.terminate();
        continue;
      }
      ws.alive = false;
      ws.ping();
    }
    for (const [ip, list] of messagesPerIp) {
      underLimit(list, Infinity, now);
      if (!list.length) messagesPerIp.delete(ip);
    }
  }, 30 * 1000);
  if (timer.unref) timer.unref();

  return wss;
}

module.exports = attachChat;
module.exports.cleanNickname = cleanNickname;
module.exports.isReservedNickname = isReservedNickname;
