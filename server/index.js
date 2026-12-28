/**
 * Mesa Dominoes - HTTP + WebSocket Server
 */
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { WebSocketServer } from 'ws';
import { RoomManager } from './rooms.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const PORT = Number(process.env.PORT) || 3000;

const app = express();
app.disable('x-powered-by');

app.get('/health', (_req, res) => {
  res.json({ ok: true, rooms: roomManager.rooms.size, uptime: Math.round(process.uptime()) });
});

app.get('/join/:code', (req, res) => {
  const code = String(req.params.code || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 6);
  res.redirect(302, `/?room=${encodeURIComponent(code)}`);
});

app.use(
  express.static(PUBLIC_DIR, {
    setHeaders: (res, filePath) => {
      if (filePath.endsWith('sw.js') || filePath.endsWith('manifest.json') || filePath.endsWith('index.html')) {
        res.setHeader('Cache-Control', 'no-cache');
      } else if (filePath.includes(`${path.sep}icons${path.sep}`)) {
        res.setHeader('Cache-Control', 'public, max-age=604800');
      }
    }
  })
);

app.get('*', (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 16 * 1024 });
const roomManager = new RoomManager();

function send(ws, payload) {
  if (ws.readyState === 1) {
    try { ws.send(JSON.stringify(payload)); } catch {}
  }
}

wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.roomCode = null;
  ws.playerToken = null;

  ws.on('pong', () => {
    ws.isAlive = true;
  });

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString('utf8'));
    } catch {
      return send(ws, { type: 'error', message: 'Invalid message format.' });
    }
    if (!msg || typeof msg.type !== 'string') return;

    const currentRoom = () => roomManager.getRoom(ws.roomCode);

    switch (msg.type) {
      case 'ping': {
        return send(ws, { type: 'pong', ts: Date.now() });
      }

      case 'create_room': {
        const { room, seat, token } = roomManager.createRoom(
          {
            name: msg.name,
            token: msg.token,
            avatar: msg.avatar,
            settings: msg.settings
          },
          ws
        );
        ws.roomCode = room.code;
        ws.playerToken = token;
        return send(ws, { type: 'joined', code: room.code, seat, token, reconnected: false });
      }

      case 'join_room': {
        const res = roomManager.joinRoom(
          {
            code: msg.code,
            name: msg.name,
            token: msg.token,
            avatar: msg.avatar
          },
          ws
        );
        if (res.error) return send(ws, { type: 'error', message: res.error, code: 'JOIN_FAILED' });
        ws.roomCode = res.room.code;
        ws.playerToken = res.token;
        return send(ws, {
          type: 'joined',
          code: res.room.code,
          seat: res.seat,
          token: res.token,
          reconnected: res.reconnected
        });
      }

      case 'leave_room': {
        const room = currentRoom();
        if (room && ws.playerToken) roomManager.leaveRoom(room, ws.playerToken);
        ws.roomCode = null;
        return send(ws, { type: 'left' });
      }

      case 'swap_seat': {
        const room = currentRoom();
        if (!room) return;
        const res = roomManager.swapSeat(room, ws.playerToken, Number(msg.seat));
        if (res?.error) send(ws, { type: 'error', message: res.error });
        return;
      }

      case 'update_settings': {
        const room = currentRoom();
        if (!room) return;
        const res = roomManager.updateSettings(room, ws.playerToken, msg.settings || {});
        if (res?.error) send(ws, { type: 'error', message: res.error });
        return;
      }

      case 'fill_bots': {
        const room = currentRoom();
        if (!room) return;
        const res = roomManager.fillBots(room, ws.playerToken);
        if (res?.error) send(ws, { type: 'error', message: res.error });
        return;
      }

      case 'remove_seat': {
        const room = currentRoom();
        if (!room) return;
        const res = roomManager.removeSeat(room, ws.playerToken, Number(msg.seat));
        if (res?.error) send(ws, { type: 'error', message: res.error });
        return;
      }

      case 'start_match': {
        const room = currentRoom();
        if (!room) return;
        const res = roomManager.startMatch(room, ws.playerToken);
        if (res?.error) send(ws, { type: 'error', message: res.error });
        return;
      }

      case 'next_round': {
        const room = currentRoom();
        if (!room) return;
        const res = roomManager.nextRound(room, ws.playerToken);
        if (res?.error) send(ws, { type: 'error', message: res.error });
        return;
      }

      case 'return_lobby': {
        const room = currentRoom();
        if (!room) return;
        const res = roomManager.returnToLobby(room, ws.playerToken);
        if (res?.error) send(ws, { type: 'error', message: res.error });
        return;
      }

      case 'play_tile': {
        const room = currentRoom();
        if (!room) return;
        const res = roomManager.handlePlay(room, ws.playerToken, {
          tileId: msg.tileId,
          side: msg.side
        });
        if (res?.error) send(ws, { type: 'error', message: res.error });
        return;
      }

      case 'draw_tile': {
        const room = currentRoom();
        if (!room) return;
        const res = roomManager.handleDraw(room, ws.playerToken);
        if (res?.error) send(ws, { type: 'error', message: res.error });
        return;
      }

      case 'pass_turn': {
        const room = currentRoom();
        if (!room) return;
        const res = roomManager.handlePass(room, ws.playerToken);
        if (res?.error) send(ws, { type: 'error', message: res.error });
        return;
      }

      case 'chat': {
        const room = currentRoom();
        if (!room) return;
        roomManager.handleChat(room, ws.playerToken, msg.text);
        return;
      }

      case 'reaction': {
        const room = currentRoom();
        if (!room) return;
        roomManager.handleReaction(room, ws.playerToken, msg.emoji);
        return;
      }

      default:
        return;
    }
  });

  ws.on('close', () => {
    roomManager.disconnectSocket(ws);
  });

  ws.on('error', () => {
    roomManager.disconnectSocket(ws);
  });
});

// Keepalive ping for mobile clients & reverse proxies
const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) {
      try { ws.terminate(); } catch {}
      continue;
    }
    ws.isAlive = false;
    try { ws.ping(); } catch {}
  }
}, 25000);
heartbeat.unref?.();

wss.on('close', () => clearInterval(heartbeat));

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Mesa Dominoes listening on http://localhost:${PORT}`);
});
