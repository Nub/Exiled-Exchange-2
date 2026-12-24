// Ported from RuneHelper, see README.md
import { columnInk, crop, rowInk, type Gray, type Rect } from "./gray";

const INK_THRESHOLD = 115;
const MIN_INK_PER_ROW = 12;
const MAX_BLANK_GAP = 4;
const MIN_BAND_HEIGHT = 6;

interface Band {
  start: number;
  end: number;
  height: number;
  rightEdge: number;
}

function clearColumns(mask: Gray, from: number, to: number) {
  for (let y = 0; y < mask.height; y += 1) {
    mask.data.fill(0, y * mask.width + from, y * mask.width + to);
  }
}

/** Joins strokes split by thin gaps, 3x2 morphological closing */
function closeGaps(mask: Gray): Gray {
  const { width, height } = mask;
  const pass = (from: Uint8Array, isDilate: boolean) => {
    const out = new Uint8Array(from.length);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        let hit = false;
        for (let ky = Math.max(0, y - 1); ky <= y && !hit; ky += 1) {
          for (
            let kx = Math.max(0, x - 1);
            kx <= Math.min(width - 1, x + 1) && !hit;
            kx += 1
          ) {
            hit = Boolean(from[ky * width + kx]) === isDilate;
          }
        }
        out[y * width + x] = hit === isDilate ? 1 : 0;
      }
    }
    return out;
  };
  return { width, height, data: pass(pass(mask.data, true), false) };
}

function textColumnInk(gray: Gray): Gray {
  const x = Math.trunc(gray.width * 0.5);
  const right = crop(gray, {
    x,
    y: 0,
    width: gray.width - x,
    height: gray.height,
  });
  const dark = closeGaps({
    ...right,
    data: right.data.map((level) => (level <= INK_THRESHOLD ? 1 : 0)),
  });

  columnInk(dark).forEach((ink, x) => {
    if (ink >= dark.height * 0.95) clearColumns(dark, x, x + 1);
  });
  const ink = columnInk(dark);
  const from = dark.width - Math.trunc((dark.width * 15) / 100);
  for (let x = from; x < dark.width; x += 1) {
    if (ink[x] >= dark.height * 0.5) {
      clearColumns(dark, Math.max(0, x - 1), dark.width);
      break;
    }
  }
  return dark;
}

function findBands(dark: Gray): Band[] {
  const bands: Band[] = [];
  let start = -1;
  let end = -1;
  const finish = () => {
    if (start < 0) return;
    const height = end - start + 1;
    const ink = columnInk(
      crop(dark, { x: 0, y: start, width: dark.width, height }),
    );
    const minRows = Math.max(1, Math.trunc((height * 20 + 99) / 100));
    let rightEdge = dark.width - 1;
    while (rightEdge >= 0 && ink[rightEdge] < minRows) rightEdge -= 1;
    bands.push({ start, end, height, rightEdge });
    start = -1;
  };
  rowInk(dark).forEach((ink, y) => {
    if (ink >= MIN_INK_PER_ROW) {
      if (start < 0) start = y;
      end = y;
    } else if (start >= 0 && y - end > MAX_BLANK_GAP) {
      finish();
    }
  });
  finish();
  return bands;
}

/** Text is aligned to the right, rune tiles are on the left */
export function findRows(gray: Gray): Rect[] {
  const dark = textColumnInk(gray);
  const tall = findBands(dark).filter((b) => b.height >= MIN_BAND_HEIGHT);
  const textEdge = Math.max(-1, ...tall.map((b) => b.rightEdge));
  const alignedFrom = textEdge - Math.trunc(dark.width * 0.08);
  const bands = tall.filter(
    (b) => b.rightEdge >= 0 && b.rightEdge >= alignedFrom,
  );
  if (!bands.length) return [];

  const heights = bands.map((b) => b.height).sort((a, b) => a - b);
  const median = heights[Math.trunc(heights.length / 2)];
  const padAbove = Math.max(2, Math.trunc((median * 66) / 100));
  const padBelow = Math.max(2, Math.trunc((median * 33) / 100));

  const rows: Rect[] = [];
  for (const band of bands) {
    if (band.height > median * 2) continue;
    const y = Math.max(0, band.start - padAbove);
    const height = Math.min(gray.height, band.end + padBelow + 1) - y;
    const area = crop(dark, { x: 0, y, width: dark.width, height });
    const ink = columnInk(area).reduce((sum, n) => sum + n, 0);
    if (ink / area.data.length <= 0.25) {
      rows.push({ x: 0, y, width: gray.width, height });
    }
  }
  return rows;
}
