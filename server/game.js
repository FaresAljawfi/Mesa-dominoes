/**
 * Mesa Dominoes - Authoritative Double-Six Rules Engine
 * Supports: 2v2 Teams & Free-for-All | Block, Draw, and All Fives (Muggins)
 */

export const VARIANTS = ['block', 'draw', 'allfives'];
export const TEAM_MODES = ['teams', 'ffa'];
export const TARGET_SCORES = [50, 100, 150, 200];
export const ALL_SIDES = ['left', 'right', 'top', 'bottom'];

export const DEFAULT_SETTINGS = {
  variant: 'block',      // 'block' | 'draw' | 'allfives'
  teamMode: 'teams',     // 'teams' (2v2: 0+2 vs 1+3) | 'ffa'
  targetScore: 100,      // 50 | 100 | 150 | 200
  spinnerEnabled: true   // Used in All Fives; first double opens top/bottom after left+right played
};

export function normalizeSettings(input = {}) {
  const variant = VARIANTS.includes(input.variant) ? input.variant : DEFAULT_SETTINGS.variant;
  const teamMode = TEAM_MODES.includes(input.teamMode) ? input.teamMode : DEFAULT_SETTINGS.teamMode;
  const parsedTarget = Number(input.targetScore);
  const targetScore = TARGET_SCORES.includes(parsedTarget) ? parsedTarget : DEFAULT_SETTINGS.targetScore;
  const spinnerEnabled = variant === 'allfives' ? input.spinnerEnabled !== false : false;
  return { variant, teamMode, targetScore, spinnerEnabled };
}

export function createDoubleSixSet() {
  const tiles = [];
  for (let a = 0; a <= 6; a++) {
    for (let b = a; b <= 6; b++) {
      tiles.push({
        id: `${a}-${b}`,
        a,
        b,
        isDouble: a === b,
        pips: a + b
      });
    }
  }
  return tiles;
}

export function shuffle(arr, rng = Math.random) {
  const copy = arr.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export function handPipSum(hand) {
  let sum = 0;
  for (const t of hand) sum += t.a + t.b;
  return sum;
}

export function getTeamIndex(seat) {
  return seat % 2; // Seat 0 & 2 -> Team 0; Seat 1 & 3 -> Team 1
}

export function tilesPerPlayer(variant) {
  // Double-Six = 28 tiles across 4 seats:
  // Block: 7 each (0 boneyard)
  // Draw / All Fives: 5 each (8 boneyard)
  return variant === 'block' ? 7 : 5;
}

export function createEmptyBoard() {
  return {
    root: null,
    arms: {
      left: [],
      right: [],
      top: [],
      bottom: []
    },
    tileCount: 0,
    lastPlay: null
  };
}

/**
 * Returns currently open playable ends on the board.
 */
export function getOpenEnds(board, settings = DEFAULT_SETTINGS) {
  if (!board.root) {
    return [{ side: 'root', value: null, isDouble: false, open: true }];
  }

  const root = board.root;
  const ends = [];

  // Left arm
  if (board.arms.left.length > 0) {
    const last = board.arms.left[board.arms.left.length - 1];
    ends.push({ side: 'left', value: last.open, isDouble: last.isDouble });
  } else {
    ends.push({ side: 'left', value: root.a, isDouble: root.isDouble });
  }

  // Right arm
  if (board.arms.right.length > 0) {
    const last = board.arms.right[board.arms.right.length - 1];
    ends.push({ side: 'right', value: last.open, isDouble: last.isDouble });
  } else {
    ends.push({ side: 'right', value: root.b, isDouble: root.isDouble });
  }

  // Spinner branches (All Fives): open once left AND right arms both have at least one tile
  const spinnerOpen =
    settings.variant === 'allfives' &&
    settings.spinnerEnabled &&
    root.isSpinner &&
    board.arms.left.length > 0 &&
    board.arms.right.length > 0;

  if (spinnerOpen) {
    if (board.arms.top.length > 0) {
      const last = board.arms.top[board.arms.top.length - 1];
      ends.push({ side: 'top', value: last.open, isDouble: last.isDouble });
    } else {
      ends.push({ side: 'top', value: root.a, isDouble: root.isDouble });
    }

    if (board.arms.bottom.length > 0) {
      const last = board.arms.bottom[board.arms.bottom.length - 1];
      ends.push({ side: 'bottom', value: last.open, isDouble: last.isDouble });
    } else {
      ends.push({ side: 'bottom', value: root.a, isDouble: root.isDouble });
    }
  }

  return ends;
}

/**
 * Computes exact open-end pip sum for All Fives (Muggins).
 */
export function getBoardEndSum(board) {
  if (!board.root) return 0;
  const root = board.root;
  const hasL = board.arms.left.length > 0;
  const hasR = board.arms.right.length > 0;
  const hasT = board.arms.top.length > 0;
  const hasB = board.arms.bottom.length > 0;

  const endValue = (arm) => {
    const t = arm[arm.length - 1];
    return t.isDouble ? t.open * 2 : t.open;
  };

  if (!hasL && !hasR) {
    return root.a + root.b;
  }

  let total = 0;
  if (hasL && !hasR) {
    total += endValue(board.arms.left);
    total += root.isDouble ? root.a * 2 : root.b;
  } else if (!hasL && hasR) {
    total += endValue(board.arms.right);
    total += root.isDouble ? root.a * 2 : root.a;
  } else {
    total += endValue(board.arms.left);
    total += endValue(board.arms.right);
    if (hasT) total += endValue(board.arms.top);
    if (hasB) total += endValue(board.arms.bottom);
  }
  return total;
}

function tileMatches(tile, value) {
  return tile.a === value || tile.b === value;
}

/**
 * Finds the seat that must open Round 1 (highest double; fallback to highest pip sum).
 */
export function findOpeningLead(hands) {
  // Check doubles 6-6 down to 0-0
  for (let d = 6; d >= 0; d--) {
    const id = `${d}-${d}`;
    for (let seat = 0; seat < hands.length; seat++) {
      if (hands[seat].some((t) => t.id === id)) {
        return { seat, forcedTileId: id };
      }
    }
  }
  // Fallback if somehow no double dealt
  let bestSeat = 0;
  let bestTile = hands[0][0];
  for (let seat = 0; seat < hands.length; seat++) {
    for (const t of hands[seat]) {
      if (t.pips > bestTile.pips || (t.pips === bestTile.pips && t.b > bestTile.b)) {
        bestSeat = seat;
        bestTile = t;
      }
    }
  }
  return { seat: bestSeat, forcedTileId: bestTile.id };
}

/**
 * Initializes a brand new match state (4 seats).
 */
export function createMatchState(settingsInput = {}, rng = Math.random) {
  const settings = normalizeSettings(settingsInput);
  const state = {
    settings,
    phase: 'playing', // 'playing' | 'round_over' | 'match_over'
    roundNumber: 0,
    scores: settings.teamMode === 'teams' ? [0, 0] : [0, 0, 0, 0],
    hands: [[], [], [], []],
    boneyard: [],
    board: createEmptyBoard(),
    turn: 0,
    forcedTileId: null,
    consecutivePasses: 0,
    passedSuits: [new Set(), new Set(), new Set(), new Set()],
    lastRoundStarter: null,
    nextRoundStarter: null,
    lastRoundResult: null,
    roundHistory: [],
    moveSeq: 0,
    lastEvent: null,
    winner: null, // { type: 'team'|'seat', index, scores }
    spinnerPlaced: false
  };
  startNewRound(state, rng);
  return state;
}

export function startNewRound(state, rng = Math.random) {
  state.roundNumber += 1;
  state.phase = 'playing';
  state.board = createEmptyBoard();
  state.consecutivePasses = 0;
  state.passedSuits = [new Set(), new Set(), new Set(), new Set()];
  state.spinnerPlaced = false;
  state.lastRoundResult = null;

  const deck = shuffle(createDoubleSixSet(), rng);
  const perPlayer = tilesPerPlayer(state.settings.variant);
  state.hands = [[], [], [], []];
  for (let i = 0; i < perPlayer; i++) {
    for (let seat = 0; seat < 4; seat++) {
      state.hands[seat].push(deck.pop());
    }
  }
  state.boneyard = deck;

  if (state.roundNumber === 1 || state.nextRoundStarter === null) {
    const lead = findOpeningLead(state.hands);
    state.turn = lead.seat;
    state.forcedTileId = lead.forcedTileId;
  } else {
    state.turn = state.nextRoundStarter;
    state.forcedTileId = null;
  }
  state.lastRoundStarter = state.turn;
  state.lastEvent = {
    seq: ++state.moveSeq,
    type: 'round_start',
    roundNumber: state.roundNumber,
    seat: state.turn,
    forcedTileId: state.forcedTileId
  };
}

/**
 * Clone board lightly for score preview.
 */
function simulateBoardEndSum(board, tile, side, settings) {
  const sim = {
    root: board.root ? { ...board.root } : null,
    arms: {
      left: board.arms.left.slice(),
      right: board.arms.right.slice(),
      top: board.arms.top.slice(),
      bottom: board.arms.bottom.slice()
    }
  };
  if (!sim.root) {
    sim.root = {
      id: tile.id,
      a: tile.a,
      b: tile.b,
      isDouble: tile.isDouble,
      isSpinner: settings.variant === 'allfives' && settings.spinnerEnabled && tile.isDouble
    };
  } else {
    const ends = getOpenEnds(board, settings);
    const target = ends.find((e) => e.side === side);
    if (!target) return 0;
    const connect = target.value;
    const open = tile.a === connect ? tile.b : tile.a;
    sim.arms[side].push({
      id: tile.id,
      a: tile.a,
      b: tile.b,
      isDouble: tile.isDouble,
      connect,
      open
    });
  }
  return getBoardEndSum(sim);
}

/**
 * Computes all legal moves for `seat`.
 */
export function getLegalMoves(state, seat) {
  if (state.phase !== 'playing' || state.turn !== seat) return [];
  const hand = state.hands[seat];
  const ends = getOpenEnds(state.board, state.settings);
  const moves = [];

  if (!state.board.root) {
    const candidates = state.forcedTileId
      ? hand.filter((t) => t.id === state.forcedTileId)
      : hand;
    for (const tile of candidates) {
      const endSum = simulateBoardEndSum(state.board, tile, 'root', state.settings);
      const scoreGain =
        state.settings.variant === 'allfives' && endSum > 0 && endSum % 5 === 0 ? endSum : 0;
      moves.push({
        tileId: tile.id,
        side: 'root',
        openValue: null,
        endSum,
        scoreGain
      });
    }
    return moves;
  }

  for (const tile of hand) {
    for (const end of ends) {
      if (tileMatches(tile, end.value)) {
        const endSum = simulateBoardEndSum(state.board, tile, end.side, state.settings);
        const scoreGain =
          state.settings.variant === 'allfives' && endSum > 0 && endSum % 5 === 0 ? endSum : 0;
        moves.push({
          tileId: tile.id,
          side: end.side,
          openValue: end.value,
          endSum,
          scoreGain
        });
      }
    }
  }
  return moves;
}

export function canDraw(state, seat) {
  if (state.phase !== 'playing' || state.turn !== seat) return false;
  if (state.settings.variant === 'block') return false;
  if (state.boneyard.length === 0) return false;
  return getLegalMoves(state, seat).length === 0;
}

export function canPass(state, seat) {
  if (state.phase !== 'playing' || state.turn !== seat) return false;
  if (getLegalMoves(state, seat).length > 0) return false;
  if (canDraw(state, seat)) return false;
  return true;
}

function addScore(state, seat, points) {
  if (points <= 0) return;
  if (state.settings.teamMode === 'teams') {
    state.scores[getTeamIndex(seat)] += points;
  } else {
    state.scores[seat] += points;
  }
}

function checkImmediateWin(state) {
  const target = state.settings.targetScore;
  if (state.settings.teamMode === 'teams') {
    for (let team = 0; team < 2; team++) {
      if (state.scores[team] >= target) {
        return { type: 'team', index: team, score: state.scores[team] };
      }
    }
  } else {
    for (let seat = 0; seat < 4; seat++) {
      if (state.scores[seat] >= target) {
        return { type: 'seat', index: seat, score: state.scores[seat] };
      }
    }
  }
  return null;
}

function roundToNearestFive(n) {
  return Math.round(n / 5) * 5;
}

/**
 * Checks if a winning tile could have played on 2+ distinct ends (Capicúa).
 */
function isCapicuaPlay(boardBefore, tile, settings) {
  if (!boardBefore.root || boardBefore.tileCount < 2) return false;
  if (tile.isDouble) return false;
  const ends = getOpenEnds(boardBefore, settings);
  const matchingSides = ends.filter((e) => tileMatches(tile, e.value));
  if (matchingSides.length < 2) return false;
  // Classic Capicúa: either matches both distinct ends with its two faces, or both ends share a value it has
  return true;
}

function finishRound(state, reason, winnerSeat, extra = {}) {
  const pipTotals = state.hands.map((h) => handPipSum(h));
  let winningTeam = null;
  let winningSeatOut = winnerSeat;
  let rawPoints = 0;
  let pointsAwarded = 0;
  let isTie = false;

  if (reason === 'domino') {
    if (state.settings.teamMode === 'teams') {
      winningTeam = getTeamIndex(winnerSeat);
      const losingTeam = 1 - winningTeam;
      rawPoints = pipTotals
        .filter((_, seat) => getTeamIndex(seat) === losingTeam)
        .reduce((acc, v) => acc + v, 0);
    } else {
      rawPoints = pipTotals
        .filter((_, seat) => seat !== winnerSeat)
        .reduce((acc, v) => acc + v, 0);
    }
    pointsAwarded = state.settings.variant === 'allfives' ? roundToNearestFive(rawPoints) : rawPoints;
    addScore(state, winnerSeat, pointsAwarded);
    state.nextRoundStarter = winnerSeat;
  } else if (reason === 'blocked') {
    if (state.settings.teamMode === 'teams') {
      const team0Pips = pipTotals[0] + pipTotals[2];
      const team1Pips = pipTotals[1] + pipTotals[3];
      if (team0Pips === team1Pips) {
        isTie = true;
        winningTeam = null;
        winningSeatOut = null;
        pointsAwarded = 0;
        state.nextRoundStarter = (state.lastRoundStarter + 1) % 4;
      } else {
        winningTeam = team0Pips < team1Pips ? 0 : 1;
        const losingTeam = 1 - winningTeam;
        rawPoints = losingTeam === 0 ? team0Pips : team1Pips;
        pointsAwarded = state.settings.variant === 'allfives' ? roundToNearestFive(rawPoints) : rawPoints;
        state.scores[winningTeam] += pointsAwarded;
        // Pick lowest-pip player on winning team to lead next round
        const seats = winningTeam === 0 ? [0, 2] : [1, 3];
        winningSeatOut = pipTotals[seats[0]] <= pipTotals[seats[1]] ? seats[0] : seats[1];
        state.nextRoundStarter = winningSeatOut;
      }
    } else {
      const minPips = Math.min(...pipTotals);
      const leaders = pipTotals
        .map((p, seat) => ({ p, seat }))
        .filter((x) => x.p === minPips);
      if (leaders.length > 1) {
        isTie = true;
        winningSeatOut = null;
        pointsAwarded = 0;
        state.nextRoundStarter = (state.lastRoundStarter + 1) % 4;
      } else {
        winningSeatOut = leaders[0].seat;
        rawPoints = pipTotals
          .filter((_, seat) => seat !== winningSeatOut)
          .reduce((acc, v) => acc + v, 0);
        pointsAwarded = state.settings.variant === 'allfives' ? roundToNearestFive(rawPoints) : rawPoints;
        state.scores[winningSeatOut] += pointsAwarded;
        state.nextRoundStarter = winningSeatOut;
      }
    }
  }

  const result = {
    roundNumber: state.roundNumber,
    reason,
    isTie,
    winnerSeat: winningSeatOut,
    winningTeam,
    pipTotals,
    rawPoints,
    pointsAwarded,
    capicua: Boolean(extra.capicua),
    scoresAfter: state.scores.slice()
  };
  state.lastRoundResult = result;
  state.roundHistory.push(result);

  const matchWinner = checkImmediateWin(state);
  if (matchWinner) {
    state.phase = 'match_over';
    state.winner = matchWinner;
  } else {
    state.phase = 'round_over';
  }

  state.lastEvent = {
    seq: ++state.moveSeq,
    type: 'round_over',
    result,
    matchWinner
  };
}

/**
 * Applies a play move. Returns { ok, error?, event? }.
 */
export function playTile(state, seat, tileId, side) {
  if (state.phase !== 'playing') return { ok: false, error: 'Round is not active.' };
  if (state.turn !== seat) return { ok: false, error: 'Not your turn.' };

  const hand = state.hands[seat];
  const idx = hand.findIndex((t) => t.id === tileId);
  if (idx === -1) return { ok: false, error: 'Tile not in hand.' };
  const tile = hand[idx];

  if (state.forcedTileId && tile.id !== state.forcedTileId) {
    return { ok: false, error: `Opening play must be ${state.forcedTileId.replace('-', '|')}.` };
  }

  const boardBefore = {
    root: state.board.root ? { ...state.board.root } : null,
    arms: {
      left: state.board.arms.left.slice(),
      right: state.board.arms.right.slice(),
      top: state.board.arms.top.slice(),
      bottom: state.board.arms.bottom.slice()
    },
    tileCount: state.board.tileCount
  };

  let resolvedSide = side;
  let scoreGain = 0;
  let endSum = 0;
  let isSpinner = false;

  if (!state.board.root) {
    resolvedSide = 'root';
    isSpinner =
      state.settings.variant === 'allfives' &&
      state.settings.spinnerEnabled &&
      tile.isDouble;
    if (isSpinner) state.spinnerPlaced = true;

    state.board.root = {
      id: tile.id,
      a: tile.a,
      b: tile.b,
      isDouble: tile.isDouble,
      isSpinner,
      seat
    };
  } else {
    const ends = getOpenEnds(state.board, state.settings);
    let target = ends.find((e) => e.side === side && tileMatches(tile, e.value));
    // Auto-select the matching side only if client passed 'auto' or omitted side and there's a unique match
    if (!target && (!side || side === 'auto')) {
      const matching = ends.filter((e) => tileMatches(tile, e.value));
      if (matching.length === 1) target = matching[0];
    }
    if (!target) {
      return { ok: false, error: 'That tile cannot be played on that end.' };
    }
    resolvedSide = target.side;
    const connect = target.value;
    const open = tile.a === connect ? tile.b : tile.a;

    state.board.arms[resolvedSide].push({
      id: tile.id,
      a: tile.a,
      b: tile.b,
      isDouble: tile.isDouble,
      connect,
      open,
      seat
    });
  }

  // Remove tile from hand
  hand.splice(idx, 1);
  state.board.tileCount += 1;
  state.forcedTileId = null;
  state.consecutivePasses = 0;

  endSum = getBoardEndSum(state.board);
  if (state.settings.variant === 'allfives' && endSum > 0 && endSum % 5 === 0) {
    scoreGain = endSum;
    addScore(state, seat, scoreGain);
  }

  state.board.lastPlay = {
    seat,
    tileId: tile.id,
    side: resolvedSide,
    scoreGain,
    endSum
  };

  const event = {
    seq: ++state.moveSeq,
    type: 'play',
    seat,
    tileId: tile.id,
    side: resolvedSide,
    endSum,
    scoreGain,
    isSpinner
  };
  state.lastEvent = event;

  // Check if player hit target mid-round in All Fives
  if (state.settings.variant === 'allfives' && scoreGain > 0) {
    const immediateWin = checkImmediateWin(state);
    if (immediateWin) {
      state.phase = 'match_over';
      state.winner = immediateWin;
      state.lastRoundResult = {
        roundNumber: state.roundNumber,
        reason: 'target_reached',
        isTie: false,
        winnerSeat: seat,
        winningTeam: state.settings.teamMode === 'teams' ? getTeamIndex(seat) : null,
        pipTotals: state.hands.map((h) => handPipSum(h)),
        rawPoints: scoreGain,
        pointsAwarded: scoreGain,
        capicua: false,
        scoresAfter: state.scores.slice()
      };
      state.roundHistory.push(state.lastRoundResult);
      return { ok: true, event, matchWinner: immediateWin };
    }
  }

  // Check Domino (empty hand)
  if (hand.length === 0) {
    const capicua = isCapicuaPlay(boardBefore, tile, state.settings);
    event.capicua = capicua;
    finishRound(state, 'domino', seat, { capicua });
    return { ok: true, event, roundOver: true };
  }

  // Advance turn
  state.turn = (state.turn + 1) % 4;
  return { ok: true, event };
}

/**
 * Draws one tile from the boneyard (Draw / All Fives mode when player has no legal play).
 */
export function drawTile(state, seat) {
  if (!canDraw(state, seat)) {
    return { ok: false, error: 'You cannot draw right now.' };
  }
  // Track open end values the player couldn't match before drawing
  const ends = getOpenEnds(state.board, state.settings);
  for (const e of ends) {
    if (e.value !== null) state.passedSuits[seat].add(e.value);
  }
  const tile = state.boneyard.pop();
  state.hands[seat].push(tile);
  const event = {
    seq: ++state.moveSeq,
    type: 'draw',
    seat,
    boneyardRemaining: state.boneyard.length
  };
  state.lastEvent = event;
  return { ok: true, tile, event };
}

/**
 * Passes turn when no legal moves and cannot draw.
 */
export function passTurn(state, seat) {
  if (!canPass(state, seat)) {
    return { ok: false, error: 'You cannot pass right now.' };
  }
  const ends = getOpenEnds(state.board, state.settings);
  for (const e of ends) {
    if (e.value !== null) state.passedSuits[seat].add(e.value);
  }
  state.consecutivePasses += 1;

  const event = {
    seq: ++state.moveSeq,
    type: 'pass',
    seat,
    consecutivePasses: state.consecutivePasses
  };
  state.lastEvent = event;

  if (state.consecutivePasses >= 4) {
    finishRound(state, 'blocked', null);
    return { ok: true, event, roundOver: true };
  }

  state.turn = (state.turn + 1) % 4;
  return { ok: true, event };
}

/**
 * Smart heuristic bot move selector.
 */
export function chooseBotAction(state, seat) {
  const legal = getLegalMoves(state, seat);
  if (legal.length === 0) {
    if (canDraw(state, seat)) return { action: 'draw' };
    return { action: 'pass' };
  }

  const hand = state.hands[seat];
  const suitCounts = new Array(7).fill(0);
  for (const t of hand) {
    suitCounts[t.a] += 1;
    if (t.b !== t.a) suitCounts[t.b] += 1;
  }

  const partnerSeat = state.settings.teamMode === 'teams' ? (seat + 2) % 4 : null;
  const oppSeats =
    state.settings.teamMode === 'teams'
      ? [(seat + 1) % 4, (seat + 3) % 4]
      : [0, 1, 2, 3].filter((s) => s !== seat);

  let best = legal[0];
  let bestScore = -Infinity;

  for (const move of legal) {
    const tile = hand.find((t) => t.id === move.tileId);
    let heuristic = 0;

    // 1. Strongly prioritize scoring points in All Fives
    heuristic += move.scoreGain * 6.0;

    // 2. Shed heavier tiles to minimize pip penalty on blocks
    heuristic += tile.pips * 0.9;

    // 3. Prefer getting rid of doubles when we have another tile in that suit
    if (tile.isDouble) {
      heuristic += suitCounts[tile.a] >= 2 ? 4.5 : 1.5;
    }

    // 4. Maintain flexibility: prefer leaving values we hold multiple of
    if (move.side !== 'root') {
      const targetVal = move.openValue;
      const newOpen = tile.a === targetVal ? tile.b : tile.a;
      heuristic += (suitCounts[newOpen] - 1) * 1.4;

      // 5. In 2v2, slightly favor leaving suits partner hasn't passed on & opponents have passed on
      if (partnerSeat !== null && state.passedSuits[partnerSeat].has(newOpen)) {
        heuristic -= 3.2;
      }
      for (const opp of oppSeats) {
        if (state.passedSuits[opp].has(newOpen)) heuristic += 1.6;
      }
    }

    // Small tie-breaker noise so bots feel lively
    heuristic += Math.random() * 0.35;

    if (heuristic > bestScore) {
      bestScore = heuristic;
      best = move;
    }
  }

  return { action: 'play', tileId: best.tileId, side: best.side };
}

/**
 * Serializes authoritative game state safely for a specific viewer seat.
 * Opponents' hands and boneyard tiles are strictly hidden during active play.
 */
export function serializeStateForSeat(state, viewerSeat) {
  const revealAll = state.phase === 'round_over' || state.phase === 'match_over';
  const ends = getOpenEnds(state.board, state.settings);
  const canViewerAct = viewerSeat !== null && viewerSeat >= 0 && viewerSeat < 4;

  return {
    settings: state.settings,
    phase: state.phase,
    roundNumber: state.roundNumber,
    scores: state.scores,
    board: {
      root: state.board.root,
      arms: state.board.arms,
      tileCount: state.board.tileCount,
      lastPlay: state.board.lastPlay,
      ends,
      endSum: getBoardEndSum(state.board)
    },
    turn: state.turn,
    forcedTileId: state.turn === viewerSeat ? state.forcedTileId : null,
    consecutivePasses: state.consecutivePasses,
    boneyardCount: state.boneyard.length,
    hands: state.hands.map((h, seat) => ({
      seat,
      count: h.length,
      tiles: revealAll || seat === viewerSeat ? h : null,
      pips: revealAll ? handPipSum(h) : null
    })),
    myHand: canViewerAct ? state.hands[viewerSeat] : [],
    legalMoves: canViewerAct ? getLegalMoves(state, viewerSeat) : [],
    canDraw: canViewerAct ? canDraw(state, viewerSeat) : false,
    canPass: canViewerAct ? canPass(state, viewerSeat) : false,
    lastRoundResult: state.lastRoundResult,
    roundHistory: state.roundHistory.slice(-12),
    winner: state.winner,
    lastEvent: state.lastEvent
  };
}
