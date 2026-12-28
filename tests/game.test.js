import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createDoubleSixSet,
  createMatchState,
  createEmptyBoard,
  getBoardEndSum,
  getOpenEnds,
  playTile,
  drawTile,
  passTurn,
  chooseBotAction,
  serializeStateForSeat,
  startNewRound
} from '../server/game.js';
import { computeBoardLayout } from '../public/board.js';

function tileObj(a, b) {
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  return { id: `${lo}-${hi}`, a: lo, b: hi, isDouble: lo === hi, pips: lo + hi };
}

function rectsOverlap(r1, r2, eps = 0.5) {
  const l1 = r1.cx - r1.w / 2 + eps;
  const right1 = r1.cx + r1.w / 2 - eps;
  const t1 = r1.cy - r1.h / 2 + eps;
  const b1 = r1.cy + r1.h / 2 - eps;

  const l2 = r2.cx - r2.w / 2 + eps;
  const right2 = r2.cx + r2.w / 2 - eps;
  const t2 = r2.cy - r2.h / 2 + eps;
  const b2 = r2.cy + r2.h / 2 - eps;

  return !(right1 <= l2 || right2 <= l1 || b1 <= t2 || b2 <= t1);
}

test('Double-Six set has 28 unique tiles totaling 168 pips', () => {
  const set = createDoubleSixSet();
  assert.equal(set.length, 28);
  assert.equal(new Set(set.map((t) => t.id)).size, 28);
  assert.equal(set.reduce((acc, t) => acc + t.pips, 0), 168);
});

test('Block mode deals 7 tiles each with empty boneyard and enforces 6-6 lead', () => {
  const state = createMatchState({ variant: 'block', teamMode: 'teams', targetScore: 100 });
  assert.equal(state.boneyard.length, 0);
  for (let s = 0; s < 4; s++) {
    assert.equal(state.hands[s].length, 7);
  }
  assert.equal(state.forcedTileId, '6-6');
  assert.ok(state.hands[state.turn].some((t) => t.id === '6-6'));
});

test('Draw mode deals 5 tiles each with 8 tiles in boneyard', () => {
  const state = createMatchState({ variant: 'draw', teamMode: 'ffa', targetScore: 100 });
  assert.equal(state.boneyard.length, 8);
  for (let s = 0; s < 4; s++) {
    assert.equal(state.hands[s].length, 5);
  }
});

test('All Fives spinner opens top/bottom after left+right and scores exact multiples of 5', () => {
  const state = createMatchState({ variant: 'allfives', teamMode: 'teams', targetScore: 100 });
  // Deterministic board setup
  state.board = createEmptyBoard();
  state.hands = [
    [tileObj(5, 5), tileObj(1, 2)],
    [tileObj(5, 2), tileObj(3, 4)],
    [tileObj(5, 3), tileObj(0, 6)],
    [tileObj(5, 0), tileObj(2, 2)]
  ];
  state.boneyard = [];
  state.turn = 0;
  state.forcedTileId = null;

  // 1) Spinner 5-5 -> end sum 10 -> Team 0 scores +10
  let r = playTile(state, 0, '5-5', 'root');
  assert.equal(r.ok, true);
  assert.equal(r.event.scoreGain, 10);
  assert.equal(state.scores[0], 10);
  assert.equal(getOpenEnds(state.board, state.settings).length, 2);

  // 2) Play 5-2 on left -> left=2, spinner=10 -> sum=12 -> no score
  r = playTile(state, 1, '2-5', 'left');
  assert.equal(r.ok, true);
  assert.equal(getBoardEndSum(state.board), 12);
  assert.equal(r.event.scoreGain, 0);
  assert.equal(getOpenEnds(state.board, state.settings).length, 2);

  // 3) Play 5-3 on right -> left=2, right=3 -> sum=5 -> Team 0 scores +5, spinner opens 4 ends!
  r = playTile(state, 2, '3-5', 'right');
  assert.equal(r.ok, true);
  assert.equal(getBoardEndSum(state.board), 5);
  assert.equal(r.event.scoreGain, 5);
  assert.equal(state.scores[0], 15);
  assert.equal(getOpenEnds(state.board, state.settings).length, 4);

  // 4) Play 5-0 on top -> left=2, right=3, top=0 -> sum=5 -> Team 1 scores +5
  r = playTile(state, 3, '0-5', 'top');
  assert.equal(r.ok, true);
  assert.equal(getBoardEndSum(state.board), 5);
  assert.equal(r.event.scoreGain, 5);
  assert.equal(state.scores[1], 5);
});

test('Anti-cheat serialization hides opponent hands and boneyard tiles during active play', () => {
  const state = createMatchState({ variant: 'draw', teamMode: 'teams', targetScore: 100 });
  const view = serializeStateForSeat(state, 1);
  assert.equal(view.myHand.length, 5);
  for (let s = 0; s < 4; s++) {
    if (s === 1) {
      assert.equal(view.hands[s].tiles.length, 5);
    } else {
      assert.equal(view.hands[s].tiles, null);
      assert.equal(view.hands[s].count, 5);
      assert.equal(view.hands[s].pips, null);
    }
  }
  assert.equal('boneyard' in view, false);
  assert.equal(view.boneyardCount, 8);
});

test('Full-game simulation & snaking board layout collision check across 150 random games', () => {
  const configs = [
    { variant: 'block', teamMode: 'teams', targetScore: 100 },
    { variant: 'draw', teamMode: 'ffa', targetScore: 100 },
    { variant: 'allfives', teamMode: 'teams', targetScore: 150 },
    { variant: 'allfives', teamMode: 'ffa', targetScore: 150 }
  ];

  let totalBoardsChecked = 0;
  let maxOverlapFound = null;

  for (let g = 0; g < 150; g++) {
    const cfg = configs[g % configs.length];
    const state = createMatchState(cfg);
    let safety = 0;

    while (state.phase !== 'match_over' && safety < 1500) {
      safety++;
      if (state.phase === 'round_over') {
        startNewRound(state);
        continue;
      }

      const seat = state.turn;
      const move = chooseBotAction(state, seat);
      let res;
      if (move.action === 'play') res = playTile(state, seat, move.tileId, move.side);
      else if (move.action === 'draw') res = drawTile(state, seat);
      else res = passTurn(state, seat);
      assert.equal(res.ok, true, `Bot action failed: ${JSON.stringify(res)}`);

      // Validate board geometry has zero overlaps
      const layout = computeBoardLayout(
        {
          ...state.board,
          ends: getOpenEnds(state.board, state.settings)
        },
        cfg.variant === 'allfives'
      );
      totalBoardsChecked++;
      for (let i = 0; i < layout.tiles.length; i++) {
        for (let j = i + 1; j < layout.tiles.length; j++) {
          if (rectsOverlap(layout.tiles[i], layout.tiles[j], 1.0)) {
            maxOverlapFound = {
              cfg,
              tileCount: state.board.tileCount,
              a: layout.tiles[i],
              b: layout.tiles[j]
            };
            break;
          }
        }
        if (maxOverlapFound) break;
      }
      if (maxOverlapFound) break;
    }

    assert.equal(
      maxOverlapFound,
      null,
      `Board layout overlap detected: ${JSON.stringify(maxOverlapFound)}`
    );
    assert.ok(safety < 1500, `Game ${g} failed to terminate in 1500 steps`);
  }

  assert.ok(totalBoardsChecked > 1000, `Expected >1000 boards verified, got ${totalBoardsChecked}`);
});
