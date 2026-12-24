// Ported from RuneHelper, see README.md
import {
  crop,
  histogram,
  mapLevels,
  percentile,
  resize,
  type Gray,
  type Rect,
} from "./gray";

const MAX_NATIVE_WIDTH = 750;
const REDUCED_WIDTH = 680;
const TEXT_P25 = 144;
const TEXT_P50 = 165;
const TEXT_P95 = 190;
const TEXT_LEVEL_TOLERANCE = 12;

const MIN_PANEL_SIDE = 64;
const MIN_EDGE_CONTRAST = 12;
const EDGE_SPAN = 3;
const EDGE_SHARE = 0.3;
const LEFT_EDGE_SHARE = 0.5;
const ROW_DENSITY = 0.4;
const MIN_MARGIN = 0.05;

function strongestColumn(counts: number[], from: number, to: number) {
  let best = -1;
  for (let x = Math.max(0, from); x < to; x += 1) {
    if (best < 0 || counts[x] > counts[best]) best = x;
  }
  return best;
}

function blurRows(image: Gray, radius: number): Uint8Array {
  const { width, height, data } = image;
  const out = new Uint8Array(data.length);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let sum = 0;
      for (let d = -radius; d <= radius; d += 1) {
        let at = Math.abs(x + d);
        if (at >= width) at = 2 * (width - 1) - at;
        sum += data[y * width + at];
      }
      out[y * width + x] = Math.round(sum / (2 * radius + 1));
    }
  }
  return out;
}

/** Selected region may be loose, with game world visible around the panel */
export function findPanel(gray: Gray): Rect {
  const whole = { x: 0, y: 0, width: gray.width, height: gray.height };
  if (gray.width < MIN_PANEL_SIDE || gray.height < MIN_PANEL_SIDE) return whole;

  const levels = histogram(gray, whole);
  const threshold = Math.max(
    MIN_EDGE_CONTRAST,
    Math.trunc((percentile(levels, 0.95) - percentile(levels, 0.05)) / 5),
  );
  const smooth = blurRows(gray, EDGE_SPAN);
  const width = gray.width - 2 * EDGE_SPAN;
  const darkening = new Uint8Array(width * gray.height);
  const darkeningRows = new Array<number>(width).fill(0);
  const brighteningRows = new Array<number>(width).fill(0);
  for (let y = 0; y < gray.height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const at = y * gray.width + x;
      const change = smooth[at] - smooth[at + 2 * EDGE_SPAN];
      if (change > threshold) {
        darkening[y * width + x] = 1;
        darkeningRows[x] += 1;
      } else if (change < -threshold) {
        brighteningRows[x] += 1;
      }
    }
  }

  const right = strongestColumn(darkeningRows, Math.trunc(width * 0.55), width);
  if (right < 0 || darkeningRows[right] < EDGE_SHARE * gray.height) {
    return whole;
  }

  const edgeRows = Array.from({ length: gray.height }, (_, y) => {
    for (
      let x = Math.max(0, right - 1);
      x <= Math.min(width - 1, right + 1);
      x += 1
    ) {
      if (darkening[y * width + x]) return 1;
    }
    return 0;
  });
  const window = Math.max(8, Math.trunc(gray.height / 16));
  let top = -1;
  let bottom = -1;
  for (let y = 0; y < gray.height; y += 1) {
    let sum = 0;
    for (let d = 0; d < window; d += 1) {
      const at = y + d - Math.trunc(window / 2);
      sum += edgeRows[Math.min(gray.height - 1, Math.max(0, at))];
    }
    if (sum / window < ROW_DENSITY) continue;
    if (top < 0) top = y;
    bottom = y;
  }
  if (top < 0) return whole;

  const left = strongestColumn(brighteningRows, 0, Math.trunc(width * 0.25));
  const isFramedLeft =
    left >= 0 &&
    brighteningRows[left] >= LEFT_EDGE_SHARE * darkeningRows[right];
  const panelLeft = isFramedLeft ? left + EDGE_SPAN : 0;
  const panelRight = right + EDGE_SPAN;

  const sideMargin = Math.trunc(gray.width * MIN_MARGIN);
  const endMargin = Math.trunc(gray.height * MIN_MARGIN);
  const x1 = panelLeft >= sideMargin ? panelLeft : 0;
  const x2 = gray.width - panelRight >= sideMargin ? panelRight : gray.width;
  const y1 = top >= endMargin ? top : 0;
  const y2 = gray.height - 1 - bottom >= endMargin ? bottom + 1 : gray.height;
  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
}

/** Brings size and brightness (HDR, dimmed screen) to what row finder expects */
export function preparePanel(
  source: Gray,
  panel: Rect,
): { gray: Gray; scale: number } {
  let gray = crop(source, panel);
  let scale = 1;
  if (gray.width > MAX_NATIVE_WIDTH) {
    scale = REDUCED_WIDTH / gray.width;
    gray = resize(gray, REDUCED_WIDTH, Math.round(gray.height * scale), scale);
  }

  const x = Math.trunc(gray.width * 0.5);
  const y = Math.trunc(gray.height * 0.1);
  const levels = histogram(gray, {
    x,
    y,
    width: Math.trunc(gray.width * 0.85) - x,
    height: Math.trunc(gray.height * 0.9) - y,
  });
  const p25 = percentile(levels, 0.25);
  const p50 = percentile(levels, 0.5);
  const p95 = percentile(levels, 0.95);
  const isDrifted =
    Math.abs(p50 - TEXT_P50) > TEXT_LEVEL_TOLERANCE ||
    Math.abs(p95 - TEXT_P95) > TEXT_LEVEL_TOLERANCE;
  if (isDrifted && p95 > p25) {
    const gain = (TEXT_P95 - TEXT_P25) / (p95 - p25);
    gray = mapLevels(gray, (level) => TEXT_P25 + (level - p25) * gain);
  }
  return { gray, scale };
}
