// Ported from RuneHelper, see README.md
import { resize, type Gray } from "./gray";

const MAGIC = "RHOCR3\0\0";
const MIN_INPUT_WIDTH = 8;

interface Layer {
  outputs: number;
  inputs: number;
  kernelHeight: number;
  kernelWidth: number;
  padHeight: number;
  padWidth: number;
  poolHeight: number;
  poolWidth: number;
  relu: boolean;
  weights: Float32Array;
  bias: Float32Array;
}

interface Tensor {
  channels: number;
  height: number;
  width: number;
  data: Float32Array;
}

function convolve(input: Tensor, layer: Layer): Tensor {
  const { kernelHeight, kernelWidth, padHeight, padWidth } = layer;
  const paddedHeight = input.height + 2 * padHeight;
  const paddedWidth = input.width + 2 * padWidth;
  const planeSize = paddedHeight * paddedWidth;
  const padded = new Float32Array(input.channels * planeSize);
  for (let c = 0; c < input.channels; c += 1) {
    for (let y = 0; y < input.height; y += 1) {
      const from = (c * input.height + y) * input.width;
      padded.set(
        input.data.subarray(from, from + input.width),
        c * planeSize + (y + padHeight) * paddedWidth + padWidth,
      );
    }
  }

  const height = paddedHeight - kernelHeight + 1;
  const width = paddedWidth - kernelWidth + 1;
  const data = new Float32Array(layer.outputs * height * width);
  let w = 0;
  for (let o = 0; o < layer.outputs; o += 1) {
    const out = data.subarray(o * height * width, (o + 1) * height * width);
    for (let c = 0; c < input.channels; c += 1) {
      for (let ky = 0; ky < kernelHeight; ky += 1) {
        for (let kx = 0; kx < kernelWidth; kx += 1) {
          const weight = layer.weights[w];
          w += 1;
          for (let y = 0; y < height; y += 1) {
            const from = c * planeSize + (y + ky) * paddedWidth + kx;
            const to = y * width;
            for (let x = 0; x < width; x += 1) {
              out[to + x] += weight * padded[from + x];
            }
          }
        }
      }
    }
    const bias = layer.bias[o];
    for (let i = 0; i < out.length; i += 1) {
      const value = out[i] + bias;
      out[i] = layer.relu && value < 0 ? 0 : value;
    }
  }
  return { channels: layer.outputs, height, width, data };
}

function maxPool(input: Tensor, poolHeight: number, poolWidth: number): Tensor {
  const { channels } = input;
  const height = Math.trunc(input.height / poolHeight);
  const width = Math.trunc(input.width / poolWidth);
  const data = new Float32Array(channels * height * width);
  let i = 0;
  for (let c = 0; c < channels; c += 1) {
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        let best = -Infinity;
        for (let dy = 0; dy < poolHeight; dy += 1) {
          const from =
            (c * input.height + y * poolHeight + dy) * input.width +
            x * poolWidth;
          for (let dx = 0; dx < poolWidth; dx += 1) {
            if (input.data[from + dx] > best) best = input.data[from + dx];
          }
        }
        data[i] = best;
        i += 1;
      }
    }
  }
  return { channels, height, width, data };
}

function interpolatedPercentile(sorted: Uint8Array, share: number): number {
  const position = share * (sorted.length - 1);
  const lower = Math.floor(position);
  const low = sorted[lower];
  const high = sorted[Math.min(sorted.length - 1, lower + 1)];
  return low + (high - low) * (position - lower);
}

/** Small convolutional network trained on the font of the panel, CTC decoded */
export class LineReader {
  private readonly charset: string[] = [];
  private readonly layers: Layer[] = [];
  private readonly inputHeight: number;
  private readonly stride: number;

  constructor(model: Buffer) {
    let offset = MAGIC.length;
    if (model.toString("latin1", 0, offset) !== MAGIC) {
      throw new Error("Not a text model");
    }
    const readU32 = () => {
      offset += 4;
      return model.readUInt32LE(offset - 4);
    };
    const readFloats = (length: number) => {
      const values = new Float32Array(length);
      for (let i = 0; i < length; i += 1) {
        values[i] = model.readFloatLE(offset + i * 4);
      }
      offset += length * 4;
      return values;
    };

    this.inputHeight = readU32();
    const symbols = readU32();
    for (let i = 0; i < symbols; i += 1) {
      const end = offset + 1 + model[offset];
      this.charset.push(model.toString("utf8", offset + 1, end));
      offset = end;
    }
    const layers = readU32();
    for (let i = 0; i < layers; i += 1) {
      const header = {
        outputs: readU32(),
        inputs: readU32(),
        kernelHeight: readU32(),
        kernelWidth: readU32(),
        padHeight: readU32(),
        padWidth: readU32(),
        poolHeight: readU32(),
        poolWidth: readU32(),
        relu: readU32() !== 0,
      };
      const kernels = header.outputs * header.inputs;
      this.layers.push({
        ...header,
        weights: readFloats(kernels * header.kernelHeight * header.kernelWidth),
        bias: readFloats(header.outputs),
      });
    }
    this.stride = this.layers.reduce((n, layer) => n * layer.poolWidth, 1);
  }

  read(gray: Gray): { text: string; confidence: number } {
    const scale = this.inputHeight / gray.height;
    const textWidth = Math.max(MIN_INPUT_WIDTH, Math.round(gray.width * scale));
    const { data } = resize(gray, textWidth, this.inputHeight, scale);
    const sorted = data.slice().sort();
    const low = interpolatedPercentile(sorted, 0.02);
    const span = Math.max(8, interpolatedPercentile(sorted, 0.98) - low);

    const width = Math.ceil(textWidth / this.stride) * this.stride;
    let tensor: Tensor = {
      channels: 1,
      height: this.inputHeight,
      width,
      data: new Float32Array(width * this.inputHeight).fill(1),
    };
    data.forEach((level, i) => {
      const y = Math.trunc(i / textWidth);
      tensor.data[y * width + (i % textWidth)] = Math.min(
        1,
        Math.max(0, (level - low) / span),
      );
    });

    for (const layer of this.layers) {
      tensor = convolve(tensor, layer);
      if (layer.poolHeight > 1 || layer.poolWidth > 1) {
        tensor = maxPool(tensor, layer.poolHeight, layer.poolWidth);
      }
    }
    return this.decode(
      tensor,
      Math.min(tensor.width, Math.trunc(textWidth / this.stride)),
    );
  }

  private decode(logits: Tensor, steps: number) {
    let text = "";
    let confidence = 0;
    let emitted = 0;
    let previous = 0;
    for (let step = 0; step < steps; step += 1) {
      const at = (k: number) => logits.data[k * logits.width + step];
      let best = 0;
      for (let k = 1; k < logits.channels; k += 1) {
        if (at(k) > at(best)) best = k;
      }
      // 0 is a separator between symbols
      if (best !== 0 && best !== previous) {
        let sum = 0;
        for (let k = 0; k < logits.channels; k += 1) {
          sum += Math.exp(at(k) - at(best));
        }
        text += this.charset[best - 1];
        confidence += 1 / sum;
        emitted += 1;
      }
      previous = best;
    }
    return { text, confidence: emitted ? confidence / emitted : 0 };
  }
}
