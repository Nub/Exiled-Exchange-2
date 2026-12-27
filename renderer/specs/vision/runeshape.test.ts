import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { decodePpm } from "../../../main/src/platform/hyprland/capture";
import { LineReader } from "../../../main/src/vision/runeshape/LineReader";
import { readRewardRows } from "../../../main/src/vision/runeshape/read-panel";

const FIXTURES = path.join(__dirname, "../fixtures/runeshape");
const MODEL = path.join(__dirname, "../../../main/assets/runeshape-text.model");

function loadBmp(name: string) {
  const file = fs.readFileSync(path.join(FIXTURES, name));
  const offset = file.readUInt32LE(10);
  const width = file.readInt32LE(18);
  const height = file.readInt32LE(22);
  const bytes = file.readUInt16LE(28) / 8;
  const stride = Math.ceil((width * bytes) / 4) * 4;
  const rows = Math.abs(height);
  const data = new Uint8Array(width * rows * 4);
  for (let y = 0; y < rows; y += 1) {
    const from = offset + (height > 0 ? rows - 1 - y : y) * stride;
    for (let x = 0; x < width; x += 1) {
      const pixel = file.subarray(from + x * bytes, from + x * bytes + 3);
      data.set([...pixel, 255], (y * width + x) * 4);
    }
  }
  return { width, height: rows, data };
}

describe("readRewardRows", () => {
  const reader = new LineReader(fs.readFileSync(MODEL));

  it.each([
    [
      "five-rows.bmp",
      [
        "Warding Rune of Hollowing",
        "Warding Rune of Bodyguards",
        "Warding Rune of Equinox",
        "Warding Rune of Obsession",
        "Warding Rune of Armature",
      ],
    ],
    ["two-rows.bmp", ["Perfect Chaos Orb", "Perfect Exalted Orb"]],
  ])("reads all rewards in %s", (name, expected) => {
    const image = loadBmp(name);
    for (const brightness of [1, 0.6]) {
      const data = image.data.map((v) => v * brightness);
      const rows = readRewardRows(reader, { ...image, data });
      expect(rows.map((row) => row.text)).toEqual(
        expected.map((text) => `1x ${text}`),
      );
      const positions = rows.map((row) => row.y);
      expect(positions).toEqual([...positions].sort((a, b) => a - b));
      expect(positions.every((y) => y >= 0 && y < 1)).toBe(true);
    }
  });

  it("finds nothing in an empty image", () => {
    const data = new Uint8Array(400 * 500 * 4).fill(90);
    expect(readRewardRows(reader, { width: 400, height: 500, data })).toEqual(
      [],
    );
  });
});

describe("decodePpm", () => {
  it("converts RGB to BGRA", () => {
    const ppm = Buffer.concat([
      Buffer.from("P6\n2 1\n255\n"),
      Buffer.from([1, 2, 3, 10, 20, 30]),
    ]);
    expect(decodePpm(ppm)).toEqual({
      width: 2,
      height: 1,
      data: new Uint8Array([3, 2, 1, 255, 30, 20, 10, 255]),
    });
    expect(() => decodePpm(ppm.subarray(0, -1))).toThrow("Incomplete");
  });
});
