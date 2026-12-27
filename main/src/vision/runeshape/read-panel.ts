import { crop, grayFromBgra } from "./gray";
import type { LineReader } from "./LineReader";
import { findPanel, preparePanel } from "./panel";
import { findRows } from "./rows";
import { findTextStarts } from "./text-start";

const MIN_CONFIDENCE = 0.8;

export interface PanelRow {
  text: string;
  /** fractions (0..1) of the image height */
  y: number;
  height: number;
}

export function readRewardRows(
  reader: LineReader,
  image: { width: number; height: number; data: Uint8Array },
): PanelRow[] {
  const source = grayFromBgra(image.data, image.width, image.height);
  const panel = findPanel(source);
  const { gray, scale } = preparePanel(source, panel);
  const rows = findRows(gray);
  const textStarts = findTextStarts(gray, rows);

  const result: PanelRow[] = [];
  rows.forEach((row, i) => {
    const x = textStarts[i];
    const textRect = { ...row, x, width: row.width - x };
    if (textRect.width <= 0) return;
    const { text, confidence } = reader.read(crop(gray, textRect));
    if (!text.trim() || confidence < MIN_CONFIDENCE) return;
    result.push({
      text: text.trim(),
      y: (panel.y + row.y / scale) / image.height,
      height: row.height / scale / image.height,
    });
  });
  return result;
}
