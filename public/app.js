/**
 * Mesa Dominoes - Client Application
 */
import { computeBoardLayout } from './board.js';
import { soundFX } from './audio.js';

const AVATARS = ['♠', '♦', '♣', '♥', '☀', '★', '☕', '🌴', '🔥', '🎲', '👑', '🎯'];
const PIP_MAPS = {
  0: [],
  1: [4],
  2: [0, 8],
  3: [0, 4, 8],
  4: [0, 2, 6, 8],
  5: [0, 2, 4, 6, 8],
  6: [0, 2, 3, 5, 6, 8]
};
const VARIANT_DESCS = {
  block: '7 tiles each, no boneyard. Empty your hand or win the lowest pip total if blocked.',
  draw: '5 tiles each, 8 in the boneyard. Draw until you can play or the boneyard runs empty.',
  allfives: '5 tiles each with spinner. Score immediately whenever open ends add up to a multiple of 5.'
};

const STORAGE = {
  name: 'mesa.name',
  avatar: 'mesa.avatar',
  token: 'mesa.token',
  room: 'mesa.room',
  sound: 'mesa.sound',
  colorPips: 'mesa.colorPips'
};

const state = {
  ws: null,
  connected: false,
  reconnectAttempts: 0,
  reconnectTimer: null,
  pendingAction: null,
  room: null,
  game: null,
  selectedTileId: null,
  lastEventSeq: 0,
  lastTurnSeat: null,
  soundOn: localStorage.getItem(STORAGE.sound) !== '0',
  colorPips: localStorage.getItem(STORAGE.colorPips) === '1',
  avatar: localStorage.getItem(STORAGE.avatar) || AVATARS[0],
  deferredInstall: null,
  toastTimer: null,
  unreadChat: 0,
  chatOpen: false
};

soundFX.setEnabled(state.soundOn);

// DOM references
const $ = (id) => document.getElementById(id);
const els = {
  homeScreen: $('home-screen'),
  lobbyScreen: $('lobby-screen'),
  gameScreen: $('game-screen'),
  playerName: $('player-name'),
  avatarPicker: $('avatar-picker'),
  btnCreate: $('btn-create'),
  joinForm: $('join-form'),
  joinCode: $('join-code'),
  resumeBanner: $('resume-banner'),
  resumeCode: $('resume-code'),
  btnResume: $('btn-resume'),
  btnForget: $('btn-forget'),
  installBanner: $('install-banner'),
  installText: $('install-text'),
  btnInstall: $('btn-install'),
  lobbyCode: $('lobby-code'),
  lobbySeats: $('lobby-seats'),
  lobbyConnDot: $('lobby-conn-dot'),
  lobbyConnText: $('lobby-conn-text'),
  btnCopyLink: $('btn-copy-link'),
  btnCopyCode: $('btn-copy-code'),
  btnLobbyLeave: $('btn-lobby-leave'),
  btnStartMatch: $('btn-start-match'),
  btnFillBots: $('btn-fill-bots'),
  hostWaitHint: $('host-wait-hint'),
  variantDesc: $('variant-desc'),
  scoreStrip: $('score-strip'),
  btnPipStyle: $('btn-pip-style'),
  btnSound: $('btn-sound'),
  btnChatToggle: $('btn-chat-toggle'),
  btnGameMenu: $('btn-game-menu'),
  badgeTop: $('badge-top'),
  badgeLeft: $('badge-left'),
  badgeRight: $('badge-right'),
  turnToast: $('turn-toast'),
  boardViewport: $('board-viewport'),
  boardWorld: $('board-world'),
  boneyardPill: $('boneyard-pill'),
  boneyardCount: $('boneyard-count'),
  endsumPill: $('endsum-pill'),
  endsumVal: $('endsum-val'),
  handHint: $('hand-hint'),
  btnDraw: $('btn-draw'),
  btnPass: $('btn-pass'),
  handScroll: $('hand-scroll'),
  chatDrawer: $('chat-drawer'),
  chatList: $('chat-list'),
  chatForm: $('chat-form'),
  chatInput: $('chat-input'),
  btnChatClose: $('btn-chat-close'),
  roundModal: $('round-modal'),
  modalCapicua: $('modal-capicua'),
  modalTitle: $('modal-title'),
  modalSub: $('modal-sub'),
  modalBreakdown: $('modal-breakdown'),
  btnModalPrimary: $('btn-modal-primary'),
  btnModalLobby: $('btn-modal-lobby'),
  menuModal: $('menu-modal'),
  menuCode: $('menu-code'),
  menuRulesSummary: $('menu-rules-summary'),
  btnMenuInvite: $('btn-menu-invite'),
  btnMenuLobby: $('btn-menu-lobby'),
  btnMenuLeave: $('btn-menu-leave'),
  btnMenuClose: $('btn-menu-close'),
  fxLayer: $('fx-layer'),
  toastBar: $('toast-bar')
};

/* ==========================================================================
   Toast & Floating FX
   ========================================================================== */
function showToast(msg, isError = false, ms = 2600) {
  els.toastBar.textContent = msg;
  els.toastBar.classList.toggle('error', isError);
  els.toastBar.classList.remove('hidden');
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => els.toastBar.classList.add('hidden'), ms);
}

function showScorePop(text) {
  const el = document.createElement('div');
  el.className = 'float-score';
  el.textContent = text;
  els.fxLayer.appendChild(el);
  setTimeout(() => el.remove(), 1400);
}

function showReactionBubble(seat, emoji) {
  const mySeat = state.room?.you?.seat ?? 0;
  const rel = (seat - mySeat + 4) % 4;
  let target = els.handScroll;
  if (rel === 1) target = els.badgeRight;
  else if (rel === 2) target = els.badgeTop;
  else if (rel === 3) target = els.badgeLeft;

  const rect = target.getBoundingClientRect();
  const el = document.createElement('div');
  el.className = 'reaction-bubble';
  el.textContent = emoji;
  el.style.left = `${rect.left + rect.width / 2}px`;
  el.style.top = `${rect.top + rect.height / 2}px`;
  els.fxLayer.appendChild(el);
  setTimeout(() => el.remove(), 1800);
}

/* ==========================================================================
   WebSocket Connection & Reconnection
   ========================================================================== */
function getPlayerToken() {
  let token = localStorage.getItem(STORAGE.token);
  if (!token) {
    token = (crypto.randomUUID ? crypto.randomUUID() : `t-${Date.now()}-${Math.random().toString(16).slice(2)}`);
    localStorage.setItem(STORAGE.token, token);
  }
  return token;
}

function wsUrl() {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws`;
}

function send(payload) {
  if (state.ws && state.ws.readyState === WebSocket.OPEN) {
    state.ws.send(JSON.stringify(payload));
    return true;
  }
  state.pendingAction = payload;
  connectWS();
  return false;
}

function connectWS() {
  if (state.ws && (state.ws.readyState === WebSocket.OPEN || state.ws.readyState === WebSocket.CONNECTING)) {
    return;
  }
  const ws = new WebSocket(wsUrl());
  state.ws = ws;

  ws.addEventListener('open', () => {
    state.connected = true;
    state.reconnectAttempts = 0;
    updateConnIndicator();

    if (state.pendingAction) {
      const msg = state.pendingAction;
      state.pendingAction = null;
      ws.send(JSON.stringify(msg));
    } else if (state.room?.code) {
      // Seamless auto-rejoin after network drop
      ws.send(
        JSON.stringify({
          type: 'join_room',
          code: state.room.code,
          token: getPlayerToken(),
          name: els.playerName.value.trim() || localStorage.getItem(STORAGE.name) || 'Player',
          avatar: state.avatar
        })
      );
    }
  });

  ws.addEventListener('message', (evt) => {
    let msg;
    try { msg = JSON.parse(evt.data); } catch { return; }
    handleServerMessage(msg);
  });

  ws.addEventListener('close', () => {
    state.connected = false;
    updateConnIndicator();
    if (state.room?.code) {
      const delay = Math.min(5000, 600 * Math.pow(1.6, state.reconnectAttempts++));
      clearTimeout(state.reconnectTimer);
      state.reconnectTimer = setTimeout(connectWS, delay);
    }
  });

  ws.addEventListener('error', () => {
    try { ws.close(); } catch {}
  });
}

function updateConnIndicator() {
  if (els.lobbyConnDot) els.lobbyConnDot.classList.toggle('offline', !state.connected);
  if (els.lobbyConnText) els.lobbyConnText.textContent = state.connected ? 'Connected' : 'Reconnecting…';
}

function handleServerMessage(msg) {
  switch (msg.type) {
    case 'joined': {
      localStorage.setItem(STORAGE.token, msg.token);
      localStorage.setItem(STORAGE.room, msg.code);
      if (msg.reconnected) showToast('Reconnected to your seat!');
      // Keep URL clean with room code for easy sharing
      const url = new URL(window.location.href);
      url.searchParams.set('room', msg.code);
      window.history.replaceState({}, '', url);
      break;
    }

    case 'state': {
      const prevGame = state.game;
      state.room = msg.room;
      state.game = msg.game;
      handleGameEvents(prevGame, msg.game);
      render();
      break;
    }

    case 'chat': {
      if (!state.room) return;
      state.room.chat = [...(state.room.chat || []), msg.message].slice(-30);
      renderChat();
      if (!state.chatOpen && !msg.message.system) {
        state.unreadChat += 1;
        const dot = document.getElementById('chat-unread-dot');
        if (dot) dot.classList.remove('hidden');
      }
      break;
    }

    case 'reaction': {
      showReactionBubble(msg.seat, msg.emoji);
      break;
    }

    case 'left': {
      clearSession();
      render();
      break;
    }

    case 'kicked': {
      clearSession();
      showToast(msg.message || 'Removed from table.', true);
      render();
      break;
    }

    case 'error': {
      showToast(msg.message || 'Action failed.', true);
      if (msg.code === 'JOIN_FAILED') {
        const savedRoom = localStorage.getItem(STORAGE.room);
        if (savedRoom && els.joinCode.value.toUpperCase() === savedRoom) {
          localStorage.removeItem(STORAGE.room);
          updateResumeBanner();
        }
      }
      break;
    }
  }
}

function clearSession() {
  state.room = null;
  state.game = null;
  state.selectedTileId = null;
  state.lastEventSeq = 0;
  state.lastTurnSeat = null;
  localStorage.removeItem(STORAGE.room);
  els.chatDrawer.classList.add('hidden');
  state.chatOpen = false;
  els.roundModal.classList.add('hidden');
  els.menuModal.classList.add('hidden');
  const url = new URL(window.location.href);
  url.searchParams.delete('room');
  window.history.replaceState({}, '', url);
  updateResumeBanner();
}

function handleGameEvents(prevGame, nextGame) {
  if (!nextGame || !nextGame.lastEvent) return;
  const ev = nextGame.lastEvent;
  if (ev.seq === state.lastEventSeq) return;
  const isInitialLoad = !prevGame && state.lastEventSeq === 0;
  state.lastEventSeq = ev.seq;

  if (isInitialLoad) {
    state.lastTurnSeat = nextGame.turn;
    return;
  }

  const mySeat = state.room?.you?.seat;
  if (ev.type === 'play') {
    soundFX.clack(ev.seat === mySeat ? 1.0 : 0.78);
    if (ev.scoreGain > 0) {
      soundFX.score();
      showScorePop(`+${ev.scoreGain}!`);
    }
    if (ev.capicua) {
      showScorePop('CAPICÚA!');
    }
  } else if (ev.type === 'draw') {
    soundFX.draw();
  } else if (ev.type === 'pass') {
    soundFX.knock();
  } else if (ev.type === 'round_over') {
    if (!ev.result.isTie) soundFX.win();
  } else if (ev.type === 'round_start') {
    state.selectedTileId = null;
    soundFX.draw();
  }

  if (nextGame.phase === 'playing' && nextGame.turn === mySeat && state.lastTurnSeat !== mySeat) {
    soundFX.turn();
    if (navigator.vibrate) {
      try { navigator.vibrate(25); } catch {}
    }
  }
  state.lastTurnSeat = nextGame.turn;
}

/* ==========================================================================
   Domino Tile Renderer
   ========================================================================== */
function createPipHalf(value) {
  const half = document.createElement('div');
  half.className = 'domino-half';
  const map = PIP_MAPS[value] || [];
  for (let i = 0; i < 9; i++) {
    const cell = document.createElement('span');
    if (map.includes(i)) {
      cell.className = state.colorPips ? `pip pip-c-${value}` : 'pip';
    }
    half.appendChild(cell);
  }
  return half;
}

function createDominoEl(first, second, orient = 'v', extraClass = '') {
  const el = document.createElement('div');
  el.className = `domino ${orient === 'h' ? 'horiz' : 'vert'} ${extraClass}`.trim();
  el.appendChild(createPipHalf(first));
  el.appendChild(createPipHalf(second));
  return el;
}

/* ==========================================================================
   Screen Rendering
   ========================================================================== */
function render() {
  const inRoom = Boolean(state.room);
  const inGame = Boolean(state.game);

  els.homeScreen.classList.toggle('hidden', inRoom);
  els.lobbyScreen.classList.toggle('hidden', !inRoom || inGame);
  els.gameScreen.classList.toggle('hidden', !inGame);

  if (!inRoom) {
    updateResumeBanner();
    return;
  }

  renderChat();
  if (!inGame) {
    renderLobby();
  } else {
    renderGame();
  }
}

function updateResumeBanner() {
  const saved = localStorage.getItem(STORAGE.room);
  if (saved && !state.room) {
    els.resumeCode.textContent = saved;
    els.resumeBanner.classList.remove('hidden');
  } else {
    els.resumeBanner.classList.add('hidden');
  }
}

function renderLobby() {
  const { code, settings, players, you } = state.room;
  els.lobbyCode.textContent = code;
  els.variantDesc.textContent = VARIANT_DESCS[settings.variant] || '';
  updateConnIndicator();

  // Render seats in visual compass order: 2 (Top), 3 (Left), 1 (Right), 0 (Bottom)
  els.lobbySeats.innerHTML = '';
  const seatOrder = [2, 3, 1, 0];
  const isTeams = settings.teamMode === 'teams';

  for (const s of seatOrder) {
    const p = players[s];
    const teamClass = isTeams ? (s % 2 === 0 ? 'team-a' : 'team-b') : '';
    const slot = document.createElement('button');
    slot.type = 'button';
    slot.dataset.seat = String(s);
    slot.className = `seat-slot ${teamClass} ${p ? '' : 'empty'} ${p && s === you.seat ? 'is-me' : ''}`;

    if (p) {
      const roleTags = [];
      if (isTeams) roleTags.push(s % 2 === 0 ? 'Team A' : 'Team B');
      if (p.isHost) roleTags.push('Host');
      if (p.isBot) roleTags.push('Bot');
      if (s === you.seat) roleTags.push('You');
      slot.innerHTML = `
        <div class="seat-avatar">${p.avatar}</div>
        <div class="seat-info">
          <div class="seat-name">${escapeHtml(p.name)}</div>
          <div class="seat-meta">
            ${isTeams ? `<span class="team-dot ${s % 2 === 0 ? 'a' : 'b'}"></span>` : ''}
            <span>${roleTags.join(' · ')}</span>
          </div>
        </div>
      `;
      if (you.isHost && p.isBot) {
        slot.title = 'Tap to remove bot';
        slot.addEventListener('click', () => send({ type: 'remove_seat', seat: s }));
      } else if (s !== you.seat) {
        slot.addEventListener('click', () => showToast('Tap an empty seat to swap positions.'));
      }
    } else {
      slot.innerHTML = `
        <div class="seat-avatar" style="opacity:0.45;">+</div>
        <div class="seat-info">
          <div class="seat-name" style="color:var(--ink-muted);">Open Seat</div>
          <div class="seat-meta">
            ${isTeams ? `<span class="team-dot ${s % 2 === 0 ? 'a' : 'b'}"></span><span>${s % 2 === 0 ? 'Team A' : 'Team B'}</span>` : `<span>Seat ${s + 1}</span>`}
          </div>
        </div>
      `;
      slot.addEventListener('click', () => send({ type: 'swap_seat', seat: s }));
    }
    els.lobbySeats.appendChild(slot);
  }

  // Rule toggles
  document.querySelectorAll('.seg-row').forEach((row) => {
    const key = row.dataset.setting;
    const current = String(settings[key]);
    row.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.val === current);
      btn.disabled = !you.isHost;
    });
  });

  // Host actions
  const hasEmpty = players.some((p) => !p);
  const humanCount = players.filter((p) => p && !p.isBot).length;
  els.btnStartMatch.classList.toggle('hidden', !you.isHost);
  els.btnFillBots.classList.toggle('hidden', !you.isHost || !hasEmpty);
  els.hostWaitHint.classList.toggle('hidden', you.isHost);
  els.btnStartMatch.textContent = hasEmpty
    ? `Deal First Hand (${humanCount}/4 Humans + Bots)`
    : 'Deal First Hand';
}

function renderGame() {
  const { room, game } = state;
  const mySeat = room.you.seat;
  const isTeams = game.settings.teamMode === 'teams';

  // Top scoreboard strip
  els.scoreStrip.innerHTML = '';
  const roundBadge = document.createElement('span');
  roundBadge.className = 'round-badge';
  roundBadge.textContent = `R${game.roundNumber} · /${game.settings.targetScore}`;
  els.scoreStrip.appendChild(roundBadge);

  if (isTeams) {
    const myTeam = mySeat % 2;
    [0, 1].forEach((team) => {
      const names = [team, team + 2].map((s) => room.players[s]?.name.split(' ')[0] || `P${s + 1}`).join(' & ');
      const pill = document.createElement('div');
      pill.className = `score-pill ${team === 0 ? 'team-a' : 'team-b'} ${team === myTeam ? 'is-me' : ''}`;
      pill.innerHTML = `
        <span class="team-dot ${team === 0 ? 'a' : 'b'}"></span>
        <span>${escapeHtml(names)}</span>
        <span class="score-num">${game.scores[team]}</span>
      `;
      els.scoreStrip.appendChild(pill);
    });
  } else {
    for (let s = 0; s < 4; s++) {
      const p = room.players[s];
      const pill = document.createElement('div');
      pill.className = `score-pill ${s === mySeat ? 'is-me' : ''}`;
      pill.innerHTML = `
        <span>${escapeHtml((p?.name || `P${s + 1}`).split(' ')[0])}</span>
        <span class="score-num">${game.scores[s]}</span>
      `;
      els.scoreStrip.appendChild(pill);
    }
  }

  // Opponent badges rotated relative to current player
  const badgeMap = [
    { el: els.badgeRight, seat: (mySeat + 1) % 4 },
    { el: els.badgeTop, seat: (mySeat + 2) % 4 },
    { el: els.badgeLeft, seat: (mySeat + 3) % 4 }
  ];
  for (const { el, seat } of badgeMap) {
    const p = room.players[seat];
    const h = game.hands[seat];
    const isTurn = game.phase === 'playing' && game.turn === seat;
    el.classList.toggle('active-turn', isTurn);
    el.classList.toggle('disconnected', Boolean(p && !p.connected));
    const ring = isTeams ? (seat % 2 === 0 ? 'pb-team-ring-a' : 'pb-team-ring-b') : '';
    const tileBacks = '<span class="mini-tile-back"></span>'.repeat(Math.min(7, h?.count || 0));
    el.innerHTML = `
      <div class="pb-avatar ${ring}">
        ${p?.avatar || '•'}
        <span class="pb-status-dot ${p?.connected ? '' : 'off'}"></span>
      </div>
      <div class="pb-text">
        <div class="pb-name">${escapeHtml(p?.name || `Seat ${seat + 1}`)}${isTeams && seat === (mySeat + 2) % 4 ? ' ★' : ''}</div>
        <div class="pb-tiles">${tileBacks}<span class="pb-count">${h?.count ?? 0}</span></div>
      </div>
    `;
  }

  // Turn banner
  const activePlayer = room.players[game.turn];
  if (game.phase !== 'playing') {
    els.turnToast.textContent = game.phase === 'match_over' ? 'Match complete' : `Round ${game.roundNumber} complete`;
    els.turnToast.classList.remove('your-turn');
  } else if (game.turn === mySeat) {
    els.turnToast.textContent = game.forcedTileId
      ? `Your lead — play ${game.forcedTileId.replace('-', '|')}`
      : 'Your turn';
    els.turnToast.classList.add('your-turn');
  } else {
    els.turnToast.textContent = `${activePlayer?.name || 'Player'}'s turn…`;
    els.turnToast.classList.remove('your-turn');
  }

  // Boneyard & All Fives sum pills
  const showYard = game.settings.variant !== 'block';
  els.boneyardPill.classList.toggle('hidden', !showYard);
  els.boneyardCount.textContent = String(game.boneyardCount);

  const showSum = game.settings.variant === 'allfives' && game.board.tileCount > 0;
  els.endsumPill.classList.toggle('hidden', !showSum);
  els.endsumVal.textContent = String(game.board.endSum);
  els.endsumPill.classList.toggle('scoring', showSum && game.board.endSum > 0 && game.board.endSum % 5 === 0);

  // Sound / pip icon buttons
  els.btnSound.innerHTML = state.soundOn
    ? '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>'
    : '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>';
  els.btnSound.title = state.soundOn ? 'Sound: On' : 'Sound: Off';
  els.btnPipStyle.style.color = state.colorPips ? '#f0ca75' : 'var(--ink)';
  els.btnPipStyle.title = state.colorPips ? 'Pip colors: Heritage' : 'Pip colors: Classic';

  renderBoard();
  renderHand();
  renderRoundModal();
}

function renderBoard() {
  const game = state.game;
  if (!game) return;

  const hasSpinnerMode = game.settings.variant === 'allfives' && game.settings.spinnerEnabled;
  const layout = computeBoardLayout(game.board, hasSpinnerMode);
  const { bounds, tiles, slots } = layout;

  els.boardWorld.style.width = `${bounds.width}px`;
  els.boardWorld.style.height = `${bounds.height}px`;
  els.boardWorld.innerHTML = '';

  const offsetX = -bounds.minX;
  const offsetY = -bounds.minY;

  // Render placed tiles
  const lastId = game.board.lastPlay?.tileId;
  for (const t of tiles) {
    const classes = ['on-board'];
    if (t.id === lastId) classes.push('last-played', 'tile-pop');
    if (t.isSpinner) classes.push('spinner-tile');
    const el = createDominoEl(t.first, t.second, t.orient, classes.join(' '));
    el.style.width = `${t.w}px`;
    el.style.height = `${t.h}px`;
    el.style.left = `${t.cx - t.w / 2 + offsetX}px`;
    el.style.top = `${t.cy - t.h / 2 + offsetY}px`;
    els.boardWorld.appendChild(el);
  }

  // Render playable drop targets when it's your turn & a tile is selected (or board is empty!)
  const isMyTurn = game.phase === 'playing' && game.turn === state.room.you.seat;
  if (isMyTurn) {
    const selectedMoves = state.selectedTileId
      ? game.legalMoves.filter((m) => m.tileId === state.selectedTileId)
      : !game.board.root && game.legalMoves.length === 1
        ? game.legalMoves
        : [];

    for (const move of selectedMoves) {
      const slot = slots[move.side];
      if (!slot) continue;
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'drop-slot';
      el.style.width = `${slot.w}px`;
      el.style.height = `${slot.h}px`;
      el.style.left = `${slot.cx - slot.w / 2 + offsetX}px`;
      el.style.top = `${slot.cy - slot.h / 2 + offsetY}px`;
      el.setAttribute('aria-label', `Play on ${move.side}`);

      if (move.side === 'root') {
        el.innerHTML = `<span class="drop-slot-label">PLAY</span>`;
      } else {
        el.innerHTML = `
          <span class="drop-slot-label">${move.openValue}</span>
          ${move.scoreGain > 0 ? `<span class="drop-slot-pts">+${move.scoreGain}</span>` : ''}
        `;
      }
      el.addEventListener('click', () => {
        soundFX.unlock();
        send({ type: 'play_tile', tileId: move.tileId, side: move.side });
        state.selectedTileId = null;
      });
      els.boardWorld.appendChild(el);
    }
  }

  fitBoardToViewport(bounds);
}

function fitBoardToViewport(bounds) {
  const vw = els.boardViewport.clientWidth || 300;
  const vh = els.boardViewport.clientHeight || 260;
  const scaleX = vw / bounds.width;
  const scaleY = vh / bounds.height;
  // Never blow up 1-2 tiles absurdly huge; gracefully shrink for 28-tile chains
  const maxScale = state.game?.board?.tileCount <= 2 ? 1.0 : 0.96;
  const scale = Math.max(0.28, Math.min(maxScale, scaleX, scaleY));
  els.boardWorld.style.transform = `scale(${scale.toFixed(3)})`;
}

function renderHand() {
  const game = state.game;
  const mySeat = state.room.you.seat;
  const isMyTurn = game.phase === 'playing' && game.turn === mySeat;
  const legalByTile = new Map();

  for (const m of game.legalMoves || []) {
    if (!legalByTile.has(m.tileId)) legalByTile.set(m.tileId, []);
    legalByTile.get(m.tileId).push(m);
  }

  // Clear selection if tile is no longer playable
  if (state.selectedTileId && !legalByTile.has(state.selectedTileId)) {
    state.selectedTileId = null;
  }

  // Hint text & Draw/Pass controls
  els.btnDraw.classList.toggle('hidden', !game.canDraw);
  els.btnPass.classList.toggle('hidden', !game.canPass);

  if (!isMyTurn) {
    els.handHint.textContent = `${game.myHand.length} tiles in hand`;
  } else if (state.selectedTileId && (legalByTile.get(state.selectedTileId)?.length || 0) > 1) {
    els.handHint.innerHTML = 'Tap a <strong>glowing spot</strong> on the table';
  } else if (game.legalMoves.length > 0) {
    els.handHint.innerHTML = game.forcedTileId
      ? `Tap <strong>${game.forcedTileId.replace('-', '|')}</strong> to open`
      : 'Tap a highlighted tile to play';
  } else if (game.canDraw) {
    els.handHint.innerHTML = 'No match — <strong>draw from boneyard</strong>';
  } else if (game.canPass) {
    els.handHint.innerHTML = 'No match — <strong>knock to pass</strong>';
  } else {
    els.handHint.textContent = '';
  }

  // Sort hand neatly (doubles / high pips visual clarity)
  const hand = game.myHand.slice().sort((x, y) => x.a - y.a || x.b - y.b);
  els.handScroll.innerHTML = '';

  for (const tile of hand) {
    const moves = legalByTile.get(tile.id) || [];
    const playable = isMyTurn && moves.length > 0;
    const selected = state.selectedTileId === tile.id;
    const forced = isMyTurn && game.forcedTileId === tile.id;
    const classes = ['hand-tile'];
    if (isMyTurn) classes.push(playable ? 'playable' : 'unplayable');
    if (selected) classes.push('selected');
    if (forced) classes.push('forced');

    const el = createDominoEl(tile.a, tile.b, 'v', classes.join(' '));
    el.setAttribute('role', 'button');
    el.setAttribute('tabindex', playable ? '0' : '-1');
    el.setAttribute('aria-disabled', playable ? 'false' : 'true');
    el.setAttribute('aria-label', `Tile ${tile.a} and ${tile.b}${playable ? ', playable' : ''}`);
    const bestGain = moves.reduce((max, m) => Math.max(max, m.scoreGain || 0), 0);
    if (playable && bestGain > 0) {
      const badge = document.createElement('span');
      badge.className = 'score-tag';
      badge.textContent = `+${bestGain}`;
      el.appendChild(badge);
    }

    const activateTile = () => {
      if (!playable) return;
      soundFX.unlock();
      if (moves.length === 1) {
        send({ type: 'play_tile', tileId: tile.id, side: moves[0].side });
        state.selectedTileId = null;
        return;
      }
      // Multiple ends fit — select and highlight exact slots on table
      if (state.selectedTileId === tile.id) {
        state.selectedTileId = null;
      } else {
        state.selectedTileId = tile.id;
        soundFX.draw();
      }
      renderBoard();
      renderHand();
    };

    el.addEventListener('click', activateTile);
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        activateTile();
      }
    });

    els.handScroll.appendChild(el);
  }
}

function renderRoundModal() {
  const { game, room } = state;
  const open = game.phase === 'round_over' || game.phase === 'match_over';
  els.roundModal.classList.toggle('hidden', !open);
  if (!open || !game.lastRoundResult) return;

  const res = game.lastRoundResult;
  const isTeams = game.settings.teamMode === 'teams';
  const isMatchOver = game.phase === 'match_over';

  els.modalCapicua.classList.toggle('hidden', !res.capicua);

  if (isMatchOver && game.winner) {
    if (game.winner.type === 'team') {
      const t = game.winner.index;
      const names = [t, t + 2].map((s) => room.players[s]?.name || `P${s + 1}`).join(' & ');
      els.modalTitle.textContent = `${names} Win!`;
    } else {
      els.modalTitle.textContent = `${room.players[game.winner.index]?.name || 'Winner'} Wins!`;
    }
    els.modalSub.textContent = `Final score reached the target of ${game.settings.targetScore} points.`;
    els.btnModalPrimary.textContent = room.you.isHost ? 'Play Rematch' : 'Waiting for Host…';
    els.btnModalPrimary.disabled = !room.you.isHost;
    els.btnModalLobby.classList.toggle('hidden', !room.you.isHost);
  } else if (res.isTie) {
    els.modalTitle.textContent = 'Blocked — Tie!';
    els.modalSub.textContent = 'Equal remaining pips. No points awarded this round.';
    els.btnModalPrimary.textContent = 'Deal Next Round';
    els.btnModalPrimary.disabled = false;
    els.btnModalLobby.classList.add('hidden');
  } else {
    const reasonLabel = res.reason === 'blocked' ? 'Blocked' : res.reason === 'target_reached' ? 'Target Reached' : 'Domino!';
    if (isTeams && res.winningTeam !== null) {
      const t = res.winningTeam;
      const names = [t, t + 2].map((s) => room.players[s]?.name || `P${s + 1}`).join(' & ');
      els.modalTitle.textContent = `${reasonLabel} +${res.pointsAwarded}`;
      els.modalSub.textContent = `${names} take Round ${res.roundNumber}.`;
    } else {
      els.modalTitle.textContent = `${reasonLabel} +${res.pointsAwarded}`;
      els.modalSub.textContent = `${room.players[res.winnerSeat]?.name || 'Winner'} takes Round ${res.roundNumber}.`;
    }
    els.btnModalPrimary.textContent = 'Deal Next Round';
    els.btnModalPrimary.disabled = false;
    els.btnModalLobby.classList.add('hidden');
  }

  // Remaining tiles breakdown
  els.modalBreakdown.innerHTML = '';
  for (let s = 0; s < 4; s++) {
    const p = room.players[s];
    const h = game.hands[s];
    const chips = (h?.tiles || []).map((t) => `<span class="mini-chip">${t.a}|${t.b}</span>`).join('');
    const row = document.createElement('div');
    row.className = 'breakdown-row';
    row.innerHTML = `
      <div>
        <div style="font-weight:600; display:flex; align-items:center; gap:6px;">
          ${isTeams ? `<span class="team-dot ${s % 2 === 0 ? 'a' : 'b'}"></span>` : ''}
          <span>${escapeHtml(p?.name || `Seat ${s + 1}`)}</span>
        </div>
        <div class="breakdown-tiles" style="margin-top:4px;">${chips || '<span style="color:var(--success);">Out!</span>'}</div>
      </div>
      <div style="font-family:var(--font-mono); font-weight:700; color:var(--brass-bright); white-space:nowrap;">
        ${h?.pips ?? 0} pips
      </div>
    `;
    els.modalBreakdown.appendChild(row);
  }
}

function renderChat() {
  const list = state.room?.chat || [];
  els.chatList.innerHTML = '';
  for (const m of list) {
    const div = document.createElement('div');
    div.className = `chat-msg ${m.system ? 'system' : ''}`;
    if (m.system) {
      div.textContent = m.text;
    } else {
      div.innerHTML = `<strong>${escapeHtml(m.name)}:</strong>${escapeHtml(m.text)}`;
    }
    els.chatList.appendChild(div);
  }
  els.chatList.scrollTop = els.chatList.scrollHeight;
}

function escapeHtml(str) {
  return String(str || '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

/* ==========================================================================
   Share / Invite Helper
   ========================================================================== */
async function shareInvite(code) {
  const link = `${window.location.origin}/join/${code}`;
  if (navigator.share) {
    try {
      await navigator.share({
        title: `Join my Mesa Dominoes table (${code})`,
        text: `Hop in for a 4-player game of dominoes! Table code: ${code}`,
        url: link
      });
      return;
    } catch {}
  }
  try {
    await navigator.clipboard.writeText(link);
    showToast(`Invite link copied! (${code})`);
  } catch {
    showToast(`Share code: ${code}`);
  }
}

/* ==========================================================================
   Event Wiring
   ========================================================================== */
function init() {
  // Restore saved player info
  els.playerName.value = localStorage.getItem(STORAGE.name) || '';

  // Render avatar picker
  for (const av of AVATARS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `avatar-chip ${av === state.avatar ? 'active' : ''}`;
    btn.textContent = av;
    btn.addEventListener('click', () => {
      state.avatar = av;
      localStorage.setItem(STORAGE.avatar, av);
      els.avatarPicker.querySelectorAll('.avatar-chip').forEach((c) => c.classList.toggle('active', c === btn));
    });
    els.avatarPicker.appendChild(btn);
  }

  // Check invite URL parameter (?room=ABCD)
  const params = new URLSearchParams(window.location.search);
  const urlRoom = params.get('room');
  if (urlRoom) {
    els.joinCode.value = urlRoom.toUpperCase().slice(0, 5);
    showToast(`Table code ${els.joinCode.value} ready — enter your name and tap Join.`);
  }

  updateResumeBanner();

  els.btnCreate.addEventListener('click', () => {
    soundFX.unlock();
    const name = els.playerName.value.trim() || 'Player';
    localStorage.setItem(STORAGE.name, name);
    send({
      type: 'create_room',
      name,
      token: getPlayerToken(),
      avatar: state.avatar
    });
  });

  els.joinForm.addEventListener('submit', (e) => {
    e.preventDefault();
    soundFX.unlock();
    const code = els.joinCode.value.trim().toUpperCase();
    if (!code) return showToast('Enter a 4-letter table code.', true);
    const name = els.playerName.value.trim() || 'Player';
    localStorage.setItem(STORAGE.name, name);
    send({
      type: 'join_room',
      code,
      name,
      token: getPlayerToken(),
      avatar: state.avatar
    });
  });

  els.btnResume.addEventListener('click', () => {
    const code = localStorage.getItem(STORAGE.room);
    if (!code) return;
    soundFX.unlock();
    const name = els.playerName.value.trim() || localStorage.getItem(STORAGE.name) || 'Player';
    send({
      type: 'join_room',
      code,
      name,
      token: getPlayerToken(),
      avatar: state.avatar
    });
  });

  els.btnForget.addEventListener('click', () => {
    localStorage.removeItem(STORAGE.room);
    updateResumeBanner();
  });

  // Lobby controls
  els.btnCopyLink.addEventListener('click', () => state.room && shareInvite(state.room.code));
  els.btnCopyCode.addEventListener('click', async () => {
    if (!state.room) return;
    try {
      await navigator.clipboard.writeText(state.room.code);
      showToast(`Code ${state.room.code} copied!`);
    } catch {
      showToast(`Code: ${state.room.code}`);
    }
  });
  els.btnLobbyLeave.addEventListener('click', () => send({ type: 'leave_room' }));
  els.btnStartMatch.addEventListener('click', () => {
    soundFX.unlock();
    send({ type: 'start_match' });
  });
  els.btnFillBots.addEventListener('click', () => send({ type: 'fill_bots' }));

  document.querySelectorAll('.seg-row').forEach((row) => {
    const key = row.dataset.setting;
    row.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!state.room?.you?.isHost) return;
        const val = key === 'targetScore' ? Number(btn.dataset.val) : btn.dataset.val;
        send({ type: 'update_settings', settings: { [key]: val } });
      });
    });
  });

  // Game controls
  els.btnDraw.addEventListener('click', () => {
    soundFX.unlock();
    send({ type: 'draw_tile' });
  });
  els.btnPass.addEventListener('click', () => {
    soundFX.unlock();
    send({ type: 'pass_turn' });
  });
  els.btnSound.addEventListener('click', () => {
    state.soundOn = !state.soundOn;
    soundFX.setEnabled(state.soundOn);
    localStorage.setItem(STORAGE.sound, state.soundOn ? '1' : '0');
    if (state.soundOn) soundFX.draw();
    renderGame();
  });
  els.btnPipStyle.addEventListener('click', () => {
    state.colorPips = !state.colorPips;
    localStorage.setItem(STORAGE.colorPips, state.colorPips ? '1' : '0');
    showToast(state.colorPips ? 'Heritage color pips on' : 'Classic ebony pips on');
    renderGame();
  });

  // Chat drawer
  els.btnChatToggle.addEventListener('click', () => {
    state.chatOpen = !state.chatOpen;
    els.chatDrawer.classList.toggle('hidden', !state.chatOpen);
    if (state.chatOpen) {
      state.unreadChat = 0;
      const dot = document.getElementById('chat-unread-dot');
      if (dot) dot.classList.add('hidden');
      els.chatList.scrollTop = els.chatList.scrollHeight;
      els.chatInput.focus();
    }
  });
  els.btnChatClose.addEventListener('click', () => {
    state.chatOpen = false;
    els.chatDrawer.classList.add('hidden');
  });
  els.chatForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = els.chatInput.value.trim();
    if (!text) return;
    send({ type: 'chat', text });
    els.chatInput.value = '';
  });

  // Reactions
  document.querySelectorAll('.react-btn').forEach((btn) => {
    btn.addEventListener('click', () => send({ type: 'reaction', emoji: btn.dataset.emoji }));
  });

  // Round / Match Over Modal
  els.btnModalPrimary.addEventListener('click', () => {
    soundFX.unlock();
    if (state.game?.phase === 'match_over') {
      send({ type: 'start_match' });
    } else {
      send({ type: 'next_round' });
    }
  });
  els.btnModalLobby.addEventListener('click', () => send({ type: 'return_lobby' }));

  // Table Menu Modal
  els.btnGameMenu.addEventListener('click', () => {
    if (!state.room || !state.game) return;
    els.menuCode.textContent = state.room.code;
    const v = state.game.settings.variant === 'allfives' ? 'All Fives' : state.game.settings.variant === 'draw' ? 'Draw' : 'Block';
    const t = state.game.settings.teamMode === 'teams' ? '2v2 Teams' : 'Free-for-All';
    els.menuRulesSummary.textContent = `${v} · ${t} · First to ${state.game.settings.targetScore}`;
    els.btnMenuLobby.classList.toggle('hidden', !state.room.you.isHost);
    els.menuModal.classList.remove('hidden');
  });
  els.btnMenuClose.addEventListener('click', () => els.menuModal.classList.add('hidden'));
  els.btnMenuInvite.addEventListener('click', () => {
    if (state.room) shareInvite(state.room.code);
    els.menuModal.classList.add('hidden');
  });
  els.btnMenuLobby.addEventListener('click', () => {
    send({ type: 'return_lobby' });
    els.menuModal.classList.add('hidden');
  });
  els.btnMenuLeave.addEventListener('click', () => {
    send({ type: 'leave_room' });
    els.menuModal.classList.add('hidden');
  });

  // Re-fit board on window/orientation resize
  window.addEventListener('resize', () => {
    if (state.game) renderBoard();
  });

  // Register PWA service worker
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }

  // PWA install banner (Android/Desktop Chrome/Edge) & iOS tip
  const isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone;
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;
  if (!isStandalone && isIOS) {
    els.installText.textContent = 'Install app on iPhone: tap Share → “Add to Home Screen”.';
    els.installBanner.classList.remove('hidden');
  }
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    state.deferredInstall = e;
    if (!isStandalone) {
      els.installText.textContent = 'Install Mesa as an app on your device.';
      els.btnInstall.classList.remove('hidden');
      els.installBanner.classList.remove('hidden');
    }
  });
  els.btnInstall.addEventListener('click', async () => {
    if (!state.deferredInstall) return;
    state.deferredInstall.prompt();
    try { await state.deferredInstall.userChoice; } catch {}
    state.deferredInstall = null;
    els.installBanner.classList.add('hidden');
  });

  connectWS();
}

init();
