import { describe, it, expect } from "vitest";
import { PREVIEW_ROWS } from "@/web/expedition-check/settings-preview";

// The settings cards render these rows, so they have to contain every
// situation a card is meant to teach; otherwise a mode could look identical
// to its neighbour in the picker.
describe("PREVIEW_ROWS", () => {
  const ratings = PREVIEW_ROWS.flatMap((r) =>
    r.row.runes.map((rune) => rune.rating),
  );

  it("has both runes from the legend", () => {
    expect(ratings).toContain("great");
    expect(ratings).toContain("trap");
  });

  it("has three distinct prices, so By rank differs visibly from Plain", () => {
    expect(new Set(PREVIEW_ROWS.map((r) => r.row.priceText)).size).toBe(3);
  });
});
