import { ITEM_BY_REF } from "@/assets/data";
import { displayRounding, usePoeninja } from "@/web/background/Prices";
import type { NotePrice } from "@/web/price-check/auto-price";

export function nameOf(refName: string) {
  return ITEM_BY_REF("ITEM", refName)?.[0].name ?? refName;
}

export function money(divines: number) {
  const { min, currency } = usePoeninja().autoCurrency(Math.abs(divines));
  const amount = displayRounding(min);
  const sign = divines < 0 && amount !== "0" ? "-" : "";
  return `${sign}${amount} ${currency === "exalted" ? "ex" : currency}`;
}

export function noteText({ amount, currency }: NotePrice) {
  const short = { exalted: "ex", chaos: "chaos", divine: "div" }[currency];
  return `${amount} ${short}`;
}

export function percent(chance: number) {
  if (chance > 0.995) return "100%";
  const value = chance * 100;
  return `${value < 0.1 ? "<0.1" : value.toFixed(value < 10 ? 1 : 0)}%`;
}
