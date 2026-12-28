/**
 * Mesa Dominoes - Precision Snaking Domino Board Layout Engine
 * Produces collision-free coordinates for root, left, right, top, and bottom arms,
 * plus exact pixel slots for playable drop targets.
 */

export const LONG = 84;
export const SHORT = 42;
export const GAP = 2;

const DIRS = {
  L: { dx: -1, dy: 0 },
  R: { dx: 1, dy: 0 },
  U: { dx: 0, dy: -1 },
  D: { dx: 0, dy: 1 }
};

function isHorizontal(dir) {
  return dir === 'L' || dir === 'R';
}

function opposite(dir) {
  if (dir === 'L') return 'R';
  if (dir === 'R') return 'L';
  if (dir === 'U') return 'D';
  return 'U';
}

function tileBox(dir, isDouble) {
  const horiz = isHorizontal(dir);
  // Doubles always lie perpendicular to the travel direction
  if (isDouble) {
    return horiz ? { w: SHORT, h: LONG, orient: 'v' } : { w: LONG, h: SHORT, orient: 'h' };
  }
  return horiz ? { w: LONG, h: SHORT, orient: 'h' } : { w: SHORT, h: LONG, orient: 'v' };
}

/**
 * Given previous placed tile rectangle and next direction, compute anchor point
 * (the exact edge touching the new tile's near face).
 */
function exitPoint(prev, nextDir) {
  const { cx, cy, w, h, dir: prevDir, isDouble } = prev;
  const { dx, dy } = DIRS[nextDir];

  // Straight continuation
  if (nextDir === prevDir) {
    return {
      x: cx + dx * (w / 2 + GAP),
      y: cy + dy * (h / 2 + GAP)
    };
  }

  // 90-degree turn from horizontal to vertical
  if (isHorizontal(prevDir) && !isHorizontal(nextDir)) {
    const outerHalfX = isDouble
      ? cx
      : prevDir === 'L'
        ? cx - w / 2 + SHORT / 2
        : cx + w / 2 - SHORT / 2;
    return {
      x: outerHalfX,
      y: cy + dy * (h / 2 + GAP)
    };
  }

  // 90-degree turn from vertical to horizontal
  if (!isHorizontal(prevDir) && isHorizontal(nextDir)) {
    const outerHalfY = isDouble
      ? cy
      : prevDir === 'U'
        ? cy - h / 2 + SHORT / 2
        : cy + h / 2 - SHORT / 2;
    return {
      x: cx + dx * (w / 2 + GAP),
      y: outerHalfY
    };
  }

  // Fallback
  return {
    x: cx + dx * (w / 2 + GAP),
    y: cy + dy * (h / 2 + GAP)
  };
}

function placeRelative(prev, nextDir, item, meta = {}) {
  const box = tileBox(nextDir, item.isDouble);
  const anchor = exitPoint(prev, nextDir);
  const { dx, dy } = DIRS[nextDir];
  const cx = anchor.x + dx * (box.w / 2);
  const cy = anchor.y + dy * (box.h / 2);

  // Face values: `first` = left (if horizontal) or top (if vertical)
  let first = item.connect;
  let second = item.open;
  if (item.isDouble) {
    first = item.connect;
    second = item.connect;
  } else if (nextDir === 'R' || nextDir === 'D') {
    first = item.connect;
    second = item.open;
  } else {
    // Going L or U: open faces outward (left/top), connect faces inward (right/bottom)
    first = item.open;
    second = item.connect;
  }

  return {
    id: item.id,
    side: meta.side,
    index: meta.index,
    dir: nextDir,
    orient: box.orient,
    cx,
    cy,
    w: box.w,
    h: box.h,
    first,
    second,
    isDouble: Boolean(item.isDouble),
    isRoot: false,
    isSpinner: false
  };
}

/**
 * Decides the next direction for a horizontal snaking arm (`left` or `right`).
 * Uses guaranteed non-overlapping vertical legs between rows.
 */
function layoutHorizontalArm(items, rootPlaced, config) {
  const {
    side,
    initialDir,
    bendVertical,
    outerLimitX,
    innerLimitX,
    minLegHeight
  } = config;

  const placed = [];
  let prev = {
    cx: rootPlaced.cx,
    cy: rootPlaced.cy,
    w: rootPlaced.w,
    h: rootPlaced.h,
    dir: initialDir,
    isDouble: rootPlaced.isDouble
  };

  let curDir = initialDir;
  let rowDir = initialDir;
  let legStartY = rootPlaced.cy;
  let lastTurnY = rootPlaced.cy;

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    let nextDir = curDir;

    if (isHorizontal(curDir)) {
      const candidateEdge = curDir === 'L'
        ? prev.cx - prev.w / 2 - (item.isDouble ? SHORT : LONG)
        : prev.cx + prev.w / 2 + (item.isDouble ? SHORT : LONG);

      const goingOutward = curDir === initialDir;
      const pastOuter = initialDir === 'L' ? candidateEdge < -outerLimitX : candidateEdge > outerLimitX;
      const pastInner = initialDir === 'L'
        ? candidateEdge > -innerLimitX
        : candidateEdge < innerLimitX;

      // Never bend directly after a perpendicular double if we still want a clean visual corner,
      // unless it would exceed outerLimit significantly. Wait: exitPoint handles doubles cleanly!
      if ((goingOutward && pastOuter) || (!goingOutward && pastInner)) {
        nextDir = bendVertical;
        legStartY = prev.cy;
      }
    } else {
      // Currently on the vertical leg between rows; keep going until clear of previous row
      const movedY = Math.abs(prev.cy - legStartY);
      if (movedY >= minLegHeight && !item.isDouble) {
        rowDir = opposite(rowDir);
        nextDir = rowDir;
        lastTurnY = prev.cy;
      } else if (movedY >= minLegHeight + 42) {
        rowDir = opposite(rowDir);
        nextDir = rowDir;
        lastTurnY = prev.cy;
      }
    }

    const tile = placeRelative(prev, nextDir, item, { side, index: i });
    placed.push(tile);
    prev = tile;
    curDir = nextDir;
  }

  // Compute exact playable drop slot at the end of this arm
  let slotDir = curDir;
  if (isHorizontal(curDir)) {
    const candidateEdge = curDir === 'L'
      ? prev.cx - prev.w / 2 - LONG
      : prev.cx + prev.w / 2 + LONG;
    const goingOutward = curDir === initialDir;
    const pastOuter = initialDir === 'L' ? candidateEdge < -outerLimitX : candidateEdge > outerLimitX;
    const pastInner = initialDir === 'L'
      ? candidateEdge > -innerLimitX
      : candidateEdge < innerLimitX;
    if ((goingOutward && pastOuter) || (!goingOutward && pastInner)) {
      slotDir = bendVertical;
    }
  } else {
    const movedY = Math.abs(prev.cy - legStartY);
    if (movedY >= minLegHeight) {
      slotDir = opposite(rowDir);
    }
  }

  const slot = placeRelative(
    prev,
    slotDir,
    { id: `slot-${side}`, connect: 0, open: 0, isDouble: false },
    { side, index: items.length }
  );

  return { placed, slot, lastTurnY };
}

/**
 * Straight vertical arm (used for `top` and `bottom` spinner branches in All Fives).
 */
function layoutVerticalArm(items, rootPlaced, side, dir) {
  const placed = [];
  let prev = {
    cx: rootPlaced.cx,
    cy: rootPlaced.cy,
    w: rootPlaced.w,
    h: rootPlaced.h,
    dir,
    isDouble: rootPlaced.isDouble
  };

  for (let i = 0; i < items.length; i++) {
    const tile = placeRelative(prev, dir, items[i], { side, index: i });
    placed.push(tile);
    prev = tile;
  }

  const slot = placeRelative(
    prev,
    dir,
    { id: `slot-${side}`, connect: 0, open: 0, isDouble: false },
    { side, index: items.length }
  );

  return { placed, slot };
}

/**
 * Computes complete board layout:
 *  - tiles: array of placed tile descriptors
 *  - slots: map { root, left, right, top, bottom } -> slot rectangle
 *  - bounds: { minX, minY, maxX, maxY, width, height }
 */
export function computeBoardLayout(board, hasSpinnerMode = false) {
  if (!board || !board.root) {
    return {
      tiles: [],
      slots: {
        root: { cx: 0, cy: 0, w: LONG, h: SHORT, orient: 'h', side: 'root' }
      },
      bounds: { minX: -120, minY: -80, maxX: 120, maxY: 80, width: 240, height: 160 }
    };
  }

  const root = board.root;
  const rootIsVert = Boolean(root.isDouble);
  const rootPlaced = {
    id: root.id,
    side: 'root',
    index: -1,
    dir: 'R',
    orient: rootIsVert ? 'v' : 'h',
    cx: 0,
    cy: 0,
    w: rootIsVert ? SHORT : LONG,
    h: rootIsVert ? LONG : SHORT,
    first: root.a,
    second: root.b,
    isDouble: Boolean(root.isDouble),
    isRoot: true,
    isSpinner: Boolean(root.isSpinner)
  };

  const spinnerActive = hasSpinnerMode && root.isSpinner;
  // In spinner mode, keep left/right arms strictly outside the x=0 center lane so top/bottom never collide.
  // In Block/Draw mode, allow a nice wide balanced snake across the whole table!
  const outerLimitX = spinnerActive ? 395 : 295;
  const innerLimitX = spinnerActive ? 112 : -295;
  const minLegHeight = 148;

  const leftRes = layoutHorizontalArm(board.arms.left || [], rootPlaced, {
    side: 'left',
    initialDir: 'L',
    bendVertical: 'U',
    outerLimitX,
    innerLimitX,
    minLegHeight
  });

  const rightRes = layoutHorizontalArm(board.arms.right || [], rootPlaced, {
    side: 'right',
    initialDir: 'R',
    bendVertical: 'D',
    outerLimitX,
    innerLimitX,
    minLegHeight
  });

  const tiles = [rootPlaced, ...leftRes.placed, ...rightRes.placed];
  const slots = {
    left: leftRes.slot,
    right: rightRes.slot
  };

  if (spinnerActive) {
    const topRes = layoutVerticalArm(board.arms.top || [], rootPlaced, 'top', 'U');
    const bottomRes = layoutVerticalArm(board.arms.bottom || [], rootPlaced, 'bottom', 'D');
    tiles.push(...topRes.placed, ...bottomRes.placed);
    slots.top = topRes.slot;
    slots.bottom = bottomRes.slot;
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const expand = (box) => {
    minX = Math.min(minX, box.cx - box.w / 2);
    maxX = Math.max(maxX, box.cx + box.w / 2);
    minY = Math.min(minY, box.cy - box.h / 2);
    maxY = Math.max(maxY, box.cy + box.h / 2);
  };

  for (const t of tiles) expand(t);
  // Include slots in bounds slightly so playable targets are always visible
  for (const end of board.ends || []) {
    if (slots[end.side]) expand(slots[end.side]);
  }

  const pad = 42;
  minX -= pad;
  minY -= pad;
  maxX += pad;
  maxY += pad;

  return {
    tiles,
    slots,
    bounds: {
      minX,
      minY,
      maxX,
      maxY,
      width: Math.max(220, maxX - minX),
      height: Math.max(150, maxY - minY)
    }
  };
}
