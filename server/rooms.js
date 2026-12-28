/**
 * Mesa Dominoes - Room, Lobby, Presence & Bot Orchestration Manager
 */
import crypto from 'node:crypto';
import {
  DEFAULT_SETTINGS,
  normalizeSettings,
  createMatchState,
  startNewRound,
  playTile,
  drawTile,
  passTurn,
  chooseBotAction,
  serializeStateForSeat
} from './game.js';

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const BOT_NAMES = ['Marisol', 'Mateo', 'Camilo', 'Valentina', 'Diego', 'Lucía'];
const BOT_AVATARS = ['🀱', '🀲', '🀳', '🀴', '🀵', '🀶'];
const MAX_CHAT = 40;
const STALE_ROOM_MS = 3 * 60 * 60 * 1000; // 3 hours

export class RoomManager {
  constructor() {
    /** @type {Map<string, object>} */
    this.rooms = new Map();
    this.cleanupTimer = setInterval(() => this.cleanupStaleRooms(), 10 * 60 * 1000);
    this.cleanupTimer.unref?.();
  }

  generateCode() {
    for (let attempt = 0; attempt < 50; attempt++) {
      let code = '';
      for (let i = 0; i < 4; i++) {
        code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
      }
      if (!this.rooms.has(code)) return code;
    }
    return crypto.randomBytes(3).toString('hex').toUpperCase().slice(0, 5);
  }

  sanitizeName(name, fallback = 'Player') {
    const clean = String(name || '').replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, 18);
    return clean || fallback;
  }

  sanitizeAvatar(avatar) {
    const allowed = ['♠', '♦', '♣', '♥', '☀', '★', '☕', '🌴', '🔥', '🎲', '👑', '🎯'];
    return allowed.includes(avatar) ? avatar : allowed[Math.floor(Math.random() * allowed.length)];
  }

  createRoom({ name, token, avatar, settings }, ws) {
    const code = this.generateCode();
    const playerToken = token || crypto.randomUUID();
    const now = Date.now();
    const room = {
      code,
      createdAt: now,
      updatedAt: now,
      hostToken: playerToken,
      settings: normalizeSettings({ ...DEFAULT_SETTINGS, ...settings }),
      seats: [
        {
          seat: 0,
          token: playerToken,
          name: this.sanitizeName(name, 'Host'),
          avatar: this.sanitizeAvatar(avatar),
          isBot: false,
          connected: true,
          ws
        },
        null,
        null,
        null
      ],
      game: null, // null when in lobby
      chat: [],
      botTimer: null,
      lastReactions: new Map()
    };
    this.rooms.set(code, room);
    this.broadcastRoom(room);
    return { room, seat: 0, token: playerToken };
  }

  getRoom(code) {
    if (!code) return null;
    return this.rooms.get(String(code).trim().toUpperCase()) || null;
  }

  findSeatByToken(room, token) {
    if (!room || !token) return -1;
    return room.seats.findIndex((p) => p && p.token === token);
  }

  joinRoom({ code, name, token, avatar }, ws) {
    const room = this.getRoom(code);
    if (!room) return { error: `Room "${String(code || '').toUpperCase()}" was not found.` };

    const playerToken = token || crypto.randomUUID();
    room.updatedAt = Date.now();

    // 1. Reconnect existing player cleanly
    const existingSeat = this.findSeatByToken(room, playerToken);
    if (existingSeat !== -1) {
      const p = room.seats[existingSeat];
      if (p.ws && p.ws !== ws && p.ws.readyState === 1) {
        try { p.ws.close(4001, 'Replaced by another tab'); } catch {}
      }
      p.ws = ws;
      p.connected = true;
      if (name) p.name = this.sanitizeName(name, p.name);
      if (avatar) p.avatar = this.sanitizeAvatar(avatar);
      this.broadcastRoom(room);
      this.maybeScheduleBot(room);
      return { room, seat: existingSeat, token: playerToken, reconnected: true };
    }

    // 2. Find an empty seat (or replace a bot if still in lobby)
    let targetSeat = room.seats.findIndex((p) => p === null);
    if (targetSeat === -1 && !room.game) {
      targetSeat = room.seats.findIndex((p) => p && p.isBot);
    }
    if (targetSeat === -1) {
      return { error: 'This table already has 4 players.' };
    }

    room.seats[targetSeat] = {
      seat: targetSeat,
      token: playerToken,
      name: this.sanitizeName(name, `Player ${targetSeat + 1}`),
      avatar: this.sanitizeAvatar(avatar),
      isBot: false,
      connected: true,
      ws
    };

    this.pushSystemChat(room, `${room.seats[targetSeat].name} pulled up a chair.`);
    this.broadcastRoom(room);
    return { room, seat: targetSeat, token: playerToken, reconnected: false };
  }

  disconnectSocket(ws) {
    for (const room of this.rooms.values()) {
      for (const p of room.seats) {
        if (p && p.ws === ws) {
          p.ws = null;
          p.connected = false;
          room.updatedAt = Date.now();
          this.broadcastRoom(room);
          return;
        }
      }
    }
  }

  isHost(room, token) {
    return room && room.hostToken === token;
  }

  leaveRoom(room, token) {
    const seat = this.findSeatByToken(room, token);
    if (seat === -1) return;
    const leaving = room.seats[seat];
    room.updatedAt = Date.now();

    if (!room.game) {
      room.seats[seat] = null;
      this.pushSystemChat(room, `${leaving.name} left the table.`);
      // Reassign host if host left
      if (room.hostToken === token) {
        const nextHuman = room.seats.find((p) => p && !p.isBot);
        room.hostToken = nextHuman ? nextHuman.token : null;
      }
      if (room.seats.every((p) => !p || p.isBot)) {
        this.clearBotTimer(room);
        this.rooms.delete(room.code);
        return;
      }
      this.broadcastRoom(room);
    } else {
      // Mid-game: replace leaving player with a bot so the other 3 friends can finish!
      leaving.isBot = true;
      leaving.connected = true;
      leaving.ws = null;
      leaving.name = `${leaving.name.slice(0, 12)} (Bot)`;
      this.pushSystemChat(room, `A bot stepped into Seat ${seat + 1}.`);
      if (room.hostToken === token) {
        const nextHuman = room.seats.find((p) => p && !p.isBot);
        if (nextHuman) room.hostToken = nextHuman.token;
      }
      this.broadcastRoom(room);
      this.maybeScheduleBot(room);
    }
  }

  swapSeat(room, token, targetSeat) {
    if (room.game) return { error: 'Cannot switch seats during a match.' };
    if (targetSeat < 0 || targetSeat > 3) return { error: 'Invalid seat.' };
    const currentSeat = this.findSeatByToken(room, token);
    if (currentSeat === -1) return { error: 'Not seated.' };
    if (currentSeat === targetSeat) return { ok: true };

    const me = room.seats[currentSeat];
    const other = room.seats[targetSeat];
    room.seats[targetSeat] = me;
    me.seat = targetSeat;
    room.seats[currentSeat] = other || null;
    if (other) other.seat = currentSeat;

    room.updatedAt = Date.now();
    this.broadcastRoom(room);
    return { ok: true };
  }

  updateSettings(room, token, settings) {
    if (!this.isHost(room, token)) return { error: 'Only the host can change table rules.' };
    if (room.game && room.game.phase === 'playing') {
      return { error: 'Finish the current match before changing rules.' };
    }
    room.settings = normalizeSettings({ ...room.settings, ...settings });
    room.updatedAt = Date.now();
    this.broadcastRoom(room);
    return { ok: true };
  }

  createBot(seat, room) {
    const usedNames = new Set(room.seats.filter(Boolean).map((p) => p.name));
    const name = BOT_NAMES.find((n) => !usedNames.has(n)) || `Bot ${seat + 1}`;
    return {
      seat,
      token: `bot-${crypto.randomUUID()}`,
      name,
      avatar: ['🎲', '☕', '☀', '★'][seat % 4],
      isBot: true,
      connected: true,
      ws: null
    };
  }

  fillBots(room, token) {
    if (!this.isHost(room, token)) return { error: 'Only the host can add bots.' };
    if (room.game) return { error: 'Match already in progress.' };
    for (let s = 0; s < 4; s++) {
      if (!room.seats[s]) {
        room.seats[s] = this.createBot(s, room);
      }
    }
    room.updatedAt = Date.now();
    this.broadcastRoom(room);
    return { ok: true };
  }

  removeSeat(room, token, targetSeat) {
    if (!this.isHost(room, token)) return { error: 'Only the host can manage seats.' };
    const target = room.seats[targetSeat];
    if (!target) return { ok: true };
    if (target.token === token) return { error: 'Use Leave Table instead.' };

    if (!room.game) {
      if (target.ws && target.ws.readyState === 1) {
        this.sendJson(target.ws, { type: 'kicked', message: 'Removed from the table by the host.' });
      }
      room.seats[targetSeat] = null;
      this.broadcastRoom(room);
      return { ok: true };
    }

    // During a match: allow replacing a disconnected human with a bot
    if (!target.isBot && !target.connected) {
      target.isBot = true;
      target.connected = true;
      target.ws = null;
      target.name = `${target.name.slice(0, 12)} (Bot)`;
      this.pushSystemChat(room, `${target.name} took over the seat.`);
      this.broadcastRoom(room);
      this.maybeScheduleBot(room);
      return { ok: true };
    }
    return { error: 'Cannot kick an active player mid-match.' };
  }

  startMatch(room, token) {
    if (!this.isHost(room, token)) return { error: 'Only the host can start the game.' };
    // Auto-fill any empty seats with bots so 1–4 humans can jump straight in!
    for (let s = 0; s < 4; s++) {
      if (!room.seats[s]) {
        room.seats[s] = this.createBot(s, room);
      }
    }
    this.clearBotTimer(room);
    room.game = createMatchState(room.settings);
    room.updatedAt = Date.now();
    this.pushSystemChat(room, `Round 1 dealt — ${room.seats[room.game.turn].name} leads!`);
    this.broadcastRoom(room);
    this.maybeScheduleBot(room);
    return { ok: true };
  }

  nextRound(room, token) {
    if (!room.game || room.game.phase !== 'round_over') {
      return { error: 'No finished round to advance from.' };
    }
    const seat = this.findSeatByToken(room, token);
    if (seat === -1) return { error: 'Not seated.' };
    this.clearBotTimer(room);
    startNewRound(room.game);
    room.updatedAt = Date.now();
    this.pushSystemChat(room, `Round ${room.game.roundNumber} dealt — ${room.seats[room.game.turn].name} leads!`);
    this.broadcastRoom(room);
    this.maybeScheduleBot(room);
    return { ok: true };
  }

  returnToLobby(room, token) {
    if (!this.isHost(room, token)) return { error: 'Only the host can return to lobby.' };
    this.clearBotTimer(room);
    room.game = null;
    room.updatedAt = Date.now();
    this.broadcastRoom(room);
    return { ok: true };
  }

  handlePlay(room, token, { tileId, side }) {
    if (!room.game) return { error: 'Game has not started.' };
    const seat = this.findSeatByToken(room, token);
    if (seat === -1) return { error: 'Not seated.' };
    const res = playTile(room.game, seat, tileId, side);
    if (!res.ok) return { error: res.error };
    room.updatedAt = Date.now();
    this.announceGameEvent(room, res.event);
    this.broadcastRoom(room);
    this.maybeScheduleBot(room);
    return { ok: true };
  }

  handleDraw(room, token) {
    if (!room.game) return { error: 'Game has not started.' };
    const seat = this.findSeatByToken(room, token);
    if (seat === -1) return { error: 'Not seated.' };
    const res = drawTile(room.game, seat);
    if (!res.ok) return { error: res.error };
    room.updatedAt = Date.now();
    this.broadcastRoom(room);
    return { ok: true };
  }

  handlePass(room, token) {
    if (!room.game) return { error: 'Game has not started.' };
    const seat = this.findSeatByToken(room, token);
    if (seat === -1) return { error: 'Not seated.' };
    const res = passTurn(room.game, seat);
    if (!res.ok) return { error: res.error };
    room.updatedAt = Date.now();
    this.announceGameEvent(room, res.event);
    this.broadcastRoom(room);
    this.maybeScheduleBot(room);
    return { ok: true };
  }

  announceGameEvent(room, event) {
    if (!event) return;
    if (event.type === 'play' && event.scoreGain > 0) {
      this.pushSystemChat(room, `${room.seats[event.seat].name} scored +${event.scoreGain}!`);
    } else if (event.type === 'play' && event.capicua) {
      this.pushSystemChat(room, `CAPICÚA by ${room.seats[event.seat].name}!`);
    } else if (event.type === 'pass') {
      this.pushSystemChat(room, `${room.seats[event.seat].name} knocked (pass).`);
    }
  }

  handleChat(room, token, text) {
    const seat = this.findSeatByToken(room, token);
    if (seat === -1) return;
    const clean = String(text || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 120);
    if (!clean) return;
    room.chat.push({
      id: crypto.randomUUID(),
      system: false,
      seat,
      name: room.seats[seat].name,
      text: clean,
      ts: Date.now()
    });
    if (room.chat.length > MAX_CHAT) room.chat.shift();
    room.updatedAt = Date.now();
    this.broadcastEvent(room, { type: 'chat', message: room.chat[room.chat.length - 1] });
  }

  handleReaction(room, token, emoji) {
    const seat = this.findSeatByToken(room, token);
    if (seat === -1) return;
    const allowed = ['👏', '🔥', '😂', '😮', '💀', '🤝', '👑', '🥁'];
    if (!allowed.includes(emoji)) return;
    const last = room.lastReactions.get(token) || 0;
    if (Date.now() - last < 450) return;
    room.lastReactions.set(token, Date.now());
    this.broadcastEvent(room, {
      type: 'reaction',
      seat,
      name: room.seats[seat].name,
      emoji,
      id: crypto.randomUUID()
    });
  }

  pushSystemChat(room, text) {
    room.chat.push({
      id: crypto.randomUUID(),
      system: true,
      text,
      ts: Date.now()
    });
    if (room.chat.length > MAX_CHAT) room.chat.shift();
  }

  clearBotTimer(room) {
    if (room.botTimer) {
      clearTimeout(room.botTimer);
      room.botTimer = null;
    }
  }

  maybeScheduleBot(room) {
    this.clearBotTimer(room);
    if (!room.game || room.game.phase !== 'playing') return;
    const activePlayer = room.seats[room.game.turn];
    if (!activePlayer || !activePlayer.isBot) return;

    const delay = room.game.board.tileCount === 0 ? 900 : 750 + Math.floor(Math.random() * 450);
    room.botTimer = setTimeout(() => {
      room.botTimer = null;
      if (!room.game || room.game.phase !== 'playing') return;
      const seat = room.game.turn;
      const bot = room.seats[seat];
      if (!bot || !bot.isBot) return;

      const decision = chooseBotAction(room.game, seat);
      if (decision.action === 'play') {
        const res = playTile(room.game, seat, decision.tileId, decision.side);
        if (res.ok) this.announceGameEvent(room, res.event);
      } else if (decision.action === 'draw') {
        drawTile(room.game, seat);
      } else {
        const res = passTurn(room.game, seat);
        if (res.ok) this.announceGameEvent(room, res.event);
      }
      room.updatedAt = Date.now();
      this.broadcastRoom(room);
      this.maybeScheduleBot(room);
    }, delay);
  }

  serializeLobbyPlayers(room) {
    return room.seats.map((p, seat) =>
      p
        ? {
            seat,
            name: p.name,
            avatar: p.avatar,
            isBot: p.isBot,
            connected: p.connected,
            isHost: p.token === room.hostToken,
            team: seat % 2
          }
        : null
    );
  }

  broadcastRoom(room) {
    const players = this.serializeLobbyPlayers(room);
    for (const p of room.seats) {
      if (!p || p.isBot || !p.ws || p.ws.readyState !== 1) continue;
      this.sendJson(p.ws, {
        type: 'state',
        room: {
          code: room.code,
          settings: room.settings,
          players,
          you: {
            seat: p.seat,
            isHost: p.token === room.hostToken,
            name: p.name,
            avatar: p.avatar
          },
          chat: room.chat.slice(-20)
        },
        game: room.game ? serializeStateForSeat(room.game, p.seat) : null
      });
    }
  }

  broadcastEvent(room, payload) {
    for (const p of room.seats) {
      if (!p || p.isBot || !p.ws || p.ws.readyState !== 1) continue;
      this.sendJson(p.ws, payload);
    }
  }

  sendJson(ws, data) {
    try {
      if (ws.readyState === 1) ws.send(JSON.stringify(data));
    } catch {}
  }

  cleanupStaleRooms() {
    const now = Date.now();
    for (const [code, room] of this.rooms.entries()) {
      const anyConnected = room.seats.some((p) => p && !p.isBot && p.connected);
      if (!anyConnected && now - room.updatedAt > STALE_ROOM_MS) {
        this.clearBotTimer(room);
        this.rooms.delete(code);
      }
    }
  }
}
