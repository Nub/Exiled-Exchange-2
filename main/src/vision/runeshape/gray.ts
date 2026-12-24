/** 8-bit grayscale image */
export interface Gray {
  width: number;
  height: number;
  data: Uint8Array;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

const clampU8 = (v: number) => Math.min(255, Math.max(0, Math.round(v)));

export function grayFromBgra(
  data: Uint8Array,
  width: number,
  height: number,
): Gray {
  const out = new Uint8Array(width * height);
  for (let i = 0, p = 0; i < out.length; i += 1, p += 4) {
    out[i] = Math.round(
      data[p] * 0.114 + data[p + 1] * 0.587 + data[p + 2] * 0.299,
    );
  }
  return { width, height, data: out };
}

export function crop(image: Gray, rect: Rect): Gray {
  const out = new Uint8Array(rect.width * rect.height);
  for (let y = 0; y < rect.height; y += 1) {
    const start = (rect.y + y) * image.width + rect.x;
    out.set(image.data.subarray(start, start + rect.width), y * rect.width);
  }
  return { width: rect.width, height: rect.height, data: out };
}

type Weights = Array<Array<{ index: number; weight: number }>>;

function areaWeights(from: number, to: number): Weights {
  const scale = from / to;
  return Array.from({ length: to }, (_, i) => {
    const start = i * scale;
    const end = Math.min(from, start + scale);
    const cells = [];
    for (let index = Math.floor(start); index < end; index += 1) {
      const weight = Math.min(end, index + 1) - Math.max(start, index);
      if (weight > 1e-6) cells.push({ index, weight: weight / (end - start) });
    }
    return cells;
  });
}

function cubicWeights(from: number, to: number): Weights {
  const A = -0.75;
  const kernel = (d: number) => {
    d = Math.abs(d);
    if (d <= 1) return ((A + 2) * d - (A + 3)) * d * d + 1;
    if (d < 2) return ((A * d - 5 * A) * d + 8 * A) * d - 4 * A;
    return 0;
  };
  return Array.from({ length: to }, (_, i) => {
    const center = ((i + 0.5) * from) / to - 0.5;
    const base = Math.floor(center);
    return [-1, 0, 1, 2].map((offset) => ({
      index: Math.min(from - 1, Math.max(0, base + offset)),
      weight: kernel(center - base - offset),
    }));
  });
}

/** Area averaging when `scale` is below 1, otherwise bicubic */
export function resize(
  image: Gray,
  width: number,
  height: number,
  scale: number,
): Gray {
  const getWeights = scale < 1 ? areaWeights : cubicWeights;
  const columns = getWeights(image.width, width);
  const rows = getWeights(image.height, height);

  const wide = new Float32Array(width * image.height);
  for (let y = 0; y < image.height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let sum = 0;
      for (const { index, weight } of columns[x]) {
        sum += image.data[y * image.width + index] * weight;
      }
      wide[y * width + x] = sum;
    }
  }
  const data = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let sum = 0;
      for (const { index, weight } of rows[y]) {
        sum += wide[index * width + x] * weight;
      }
      data[y * width + x] = clampU8(sum);
    }
  }
  return { width, height, data };
}

export function mapLevels(image: Gray, fn: (level: number) => number): Gray {
  const lut = Uint8Array.from({ length: 256 }, (_, level) =>
    clampU8(fn(level)),
  );
  return { ...image, data: image.data.map((level) => lut[level]) };
}

export function histogram(image: Gray, rect: Rect): Uint32Array {
  const counts = new Uint32Array(256);
  for (let y = rect.y; y < rect.y + rect.height; y += 1) {
    for (let x = rect.x; x < rect.x + rect.width; x += 1) {
      counts[image.data[y * image.width + x]] += 1;
    }
  }
  return counts;
}

export function percentile(counts: Uint32Array, share: number): number {
  const wanted = share * counts.reduce((sum, n) => sum + n, 0);
  let seen = 0;
  for (let level = 0; level < 256; level += 1) {
    seen += counts[level];
    if (seen >= wanted) return level;
  }
  return 255;
}

/** Number of non-zero pixels in each column */
export function columnInk(mask: Gray): number[] {
  const ink = new Array<number>(mask.width).fill(0);
  for (let i = 0; i < mask.data.length; i += 1) {
    if (mask.data[i]) ink[i % mask.width] += 1;
  }
  return ink;
}

/** Number of non-zero pixels in each row */
export function rowInk(mask: Gray): number[] {
  const ink = new Array<number>(mask.height).fill(0);
  for (let i = 0; i < mask.data.length; i += 1) {
    if (mask.data[i]) ink[Math.floor(i / mask.width)] += 1;
  }
  return ink;
}
