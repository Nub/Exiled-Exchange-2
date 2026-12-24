// Ported from RuneHelper, see README.md
import { columnInk, crop, histogram, type Gray, type Rect } from "./gray";

const TILE_EDGE = 2;
const TILE_SLACK = 2;

interface TileGap {
  start: number;
  end: number;
  blank: number;
  /** left frame of the next tile */
  frame: number;
  /** has frame of a tile on both sides */
  isClosed: boolean;
}

function otsuThreshold(gray: Gray): number {
  const counts = histogram(gray, { x: 0, y: 0, ...gray });
  const total = gray.data.length;
  let sum = 0;
  counts.forEach((n, level) => {
    sum += n * level;
  });
  let best = 0;
  let bestVariance = -1;
  let below = 0;
  let sumBelow = 0;
  for (let level = 0; level < 256; level += 1) {
    below += counts[level];
    sumBelow += counts[level] * level;
    if (!below || below === total) continue;
    const diff = sumBelow / below - (sum - sumBelow) / (total - below);
    const variance = below * (total - below) * diff * diff;
    if (variance > bestVariance) {
      bestVariance = variance;
      best = level;
    }
  }
  return best;
}

function findTall(ink: number[], tall: number, from: number, to: number) {
  for (let x = Math.max(0, from); x <= Math.min(ink.length - 1, to); x += 1) {
    if (ink[x] >= tall) return x;
  }
  return -1;
}

function findTileGaps(ink: number[], tall: number, lastInk: number) {
  const gaps: TileGap[] = [];
  for (let x = 0; x <= lastInk; x += 1) {
    if (ink[x]) continue;
    const start = x;
    while (x <= lastInk && !ink[x]) x += 1;
    const end = x - 1;
    const blank = end - start + 1;
    if (blank * 100 > ink.length * 3) continue;
    const frame = findTall(ink, tall, end + 1, end + 1 + TILE_EDGE);
    if (frame < 0) continue;
    const isClosed = findTall(ink, tall, start - 1 - TILE_EDGE, start - 1) >= 0;
    gaps.push({ start, end, blank, frame, isClosed });
  }
  return gaps;
}

/** Finds the longest run of evenly spaced tiles */
function findLastTile(ink: number[], tall: number, lastInk: number) {
  const gaps = findTileGaps(ink, tall, lastInk);
  let best = { count: 0, right: 0, blank: 0 };

  for (const [i, first] of gaps.entries()) {
    if (!first.isClosed) continue;
    if (first.start * 100 > ink.length * 25) break;
    for (const second of gaps.slice(i + 1)) {
      if (!second.isClosed) continue;
      const pitch = second.frame - first.frame;
      if (pitch * 100 < ink.length * 4) continue;
      if (pitch * 100 > ink.length * 14) break;
      if (Math.abs(second.blank - first.blank) > 1) continue;
      if (first.start < pitch - first.blank) continue;

      let tileRight = second.start - 1;
      while (tileRight > first.frame && ink[tileRight] < tall) tileRight -= 1;
      if (tileRight <= first.frame) continue;

      let last = second;
      let count = 2;
      for (;;) {
        const next = last.frame + pitch;
        const distance = (gap: TileGap) => Math.abs(gap.frame - next);
        const follow = gaps
          .filter(
            (gap) =>
              gap.start > last.frame &&
              gap.blank <= first.blank + 1 &&
              distance(gap) <= TILE_SLACK + 1,
          )
          .sort((a, b) => distance(a) - distance(b))[0];
        if (!follow) break;
        last = follow;
        count += 1;
      }
      if (count > best.count) {
        const right = last.frame + tileRight - first.frame;
        best = { count, right, blank: first.blank };
      }
    }
  }
  if (!best.count) return null;

  let right = -1;
  for (let d = -TILE_SLACK; d <= TILE_SLACK; d += 1) {
    const x = best.right + d;
    if (x >= 0 && x <= lastInk && ink[x] >= tall) right = x;
  }
  if (right < 0) {
    right = Math.min(best.right, lastInk);
    while (right > best.right - TILE_SLACK && !ink[right]) right -= 1;
    if (!ink[right]) return null;
  }
  return { right, blank: best.blank };
}

function findWidestGap(ink: number[], lastInk: number) {
  let best = { start: -1, width: 0 };
  let start = -1;
  for (let x = 0; x <= lastInk; x += 1) {
    if (!ink[x]) {
      if (start < 0) start = x;
      continue;
    }
    if (start >= 0 && x - start > best.width) {
      best = { start, width: x - start };
    }
    start = -1;
  }
  return best;
}

function rowTextStart(row: Gray): number | null {
  const threshold = otsuThreshold(row);
  const ink = columnInk({
    ...row,
    data: row.data.map((level) => (level <= threshold ? 1 : 0)),
  });
  let lastInk = ink.length - 1;
  while (lastInk >= 0 && !ink[lastInk]) lastInk -= 1;

  const gap = findWidestGap(ink, lastInk);
  if (gap.start < 0) return null;
  const inGap = gap.start + Math.trunc(gap.width / 2);

  const tall = Math.ceil(row.height * 0.8);
  const tile = findLastTile(ink, tall, lastInk);
  if (!tile || tile.right >= lastInk) return inGap;

  const solid = Math.max(2, Math.ceil(row.height * 0.2));
  let textFrom = tile.right + 1 + TILE_EDGE;
  while (textFrom <= lastInk && ink[textFrom] < solid) textFrom += 1;
  const afterTile =
    tile.right + 1 + Math.trunc((textFrom - tile.right - 1 - TILE_EDGE) / 2);

  if (gap.start <= tile.right) return afterTile;
  if (gap.start < textFrom) return inGap;

  const nextFrame = Math.min(lastInk, tile.right + tile.blank + TILE_EDGE + 1);
  if (
    findTall(ink, tall, tile.right + TILE_EDGE, nextFrame) >= 0 ||
    gap.start - textFrom < tile.blank
  ) {
    return inGap;
  }
  const covered = ink.slice(textFrom, gap.start).reduce((sum, n) => sum + n, 0);
  return covered / (row.height * (gap.start - textFrom)) < 0.08
    ? inGap
    : afterTile;
}

/** X coordinate between rune tiles and reward name, for each row */
export function findTextStarts(gray: Gray, rows: Rect[]): number[] {
  const starts = rows.map((row) => rowTextStart(crop(gray, row)));
  const known = starts
    .filter((x): x is number => x !== null)
    .sort((a, b) => a - b);
  const fallback = known[Math.trunc(known.length / 2)] ?? 0;
  return starts.map((x) => x ?? fallback);
}
