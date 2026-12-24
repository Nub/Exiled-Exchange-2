import { execFile } from "node:child_process";
import type { Rectangle } from "electron";
import type { ImageData } from "../../vision/utils";

const TIMEOUT_MS = 3000;
const MAX_IMAGE_BYTES = 256 * 1024 * 1024;

/** @param rect in compositor's layout coordinates */
export async function captureScreen(rect: Rectangle): Promise<ImageData> {
  const geometry = `${rect.x},${rect.y} ${rect.width}x${rect.height}`;
  const ppm = await new Promise<Buffer>((resolve, reject) => {
    execFile(
      "grim",
      ["-t", "ppm", "-g", geometry, "-"],
      { encoding: "buffer", timeout: TIMEOUT_MS, maxBuffer: MAX_IMAGE_BYTES },
      (error, stdout) => {
        if (!error) resolve(stdout);
        else if (error.code === "ENOENT") {
          reject(new Error("grim is not installed"));
        } else reject(error);
      },
    );
  });
  return decodePpm(ppm);
}

export function decodePpm(ppm: Buffer): ImageData {
  const header = /^P6\s+(\d+)\s+(\d+)\s+255\s/.exec(
    ppm.toString("latin1", 0, 64),
  );
  if (!header) throw new Error("Unexpected image format");
  const width = Number(header[1]);
  const height = Number(header[2]);
  const pixels = ppm.subarray(header[0].length);
  if (pixels.length < width * height * 3) throw new Error("Incomplete image");

  const data = new Uint8Array(width * height * 4);
  for (let from = 0, to = 0; to < data.length; from += 3, to += 4) {
    data[to] = pixels[from + 2];
    data[to + 1] = pixels[from + 1];
    data[to + 2] = pixels[from];
    data[to + 3] = 255;
  }
  return { width, height, data };
}
