import type { ResolvedRune } from "./rune-value";
import type { ExpeditionRowData } from "./rune-display";

// Sample rows for the settings previews, rendered by the same component as the
// real ones. Prices differ, so By rank and Plain look different in their cards.
function rune(
  index: number,
  runeId: string | null,
  rating: ResolvedRune["rating"],
): ResolvedRune {
  return {
    index,
    runeId,
    rating,
    why: null,
    carriesForward: null,
    tier: "none",
  };
}

export const PREVIEW_ROWS: Array<{
  row: ExpeditionRowData;
  priceClass: string;
}> = [
  {
    priceClass: "text-red-400",
    row: {
      quantity: 1,
      displayName: "ancient rune of witchcraft",
      priceText: "3.8 exalted",
      runes: [
        rune(0, "arcane", "unrated"),
        rune(1, "bloodletting", "unrated"),
        rune(2, "celestial", "unrated"),
        rune(3, "opulent", "great"),
      ],
    },
  },
  {
    priceClass: "text-green-400",
    row: {
      quantity: 1,
      displayName: "rune of wisdom",
      priceText: "51 exalted",
      runes: [
        rune(0, "time", "unrated"),
        rune(1, "ward", "unrated"),
        rune(2, "wisdom", "poor"),
        rune(3, "sky", "unrated"),
        rune(4, "oath", "trap"),
      ],
    },
  },
  {
    priceClass: "text-yellow-400",
    row: {
      quantity: 1,
      displayName: "rune of reach",
      priceText: "13 exalted",
      runes: [
        rune(0, "arcane", "unrated"),
        rune(1, "momentum", "unrated"),
        rune(2, "opulent", "great"),
        rune(3, "vision", "unrated"),
      ],
    },
  },
];
