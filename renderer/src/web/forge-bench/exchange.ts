import { usePoeninja } from "@/web/background/Prices";
import type { MarketPrice } from "./bench";

/** Not reactive, use `pricesUpdatedAt` to know when prices change */
export function marketPriceOf(refName: string): MarketPrice | undefined {
  const entry = usePoeninja().findPriceByQuery({ ns: "ITEM", name: refName });
  if (!entry) return undefined;
  return {
    value: entry.primaryValue,
    volume:
      "volumePrimaryValue" in entry ? entry.volumePrimaryValue : undefined,
  };
}

/** With enough digits to compare it with a ratio on the Currency Exchange */
export function unitPrice(divines: number): string {
  const { min, currency } = usePoeninja().autoCurrency(divines);
  const short = currency === "exalted" ? "ex" : currency;
  const digits = (value: number) => String(Number(value.toPrecision(3)));
  const text = `${min < 100 ? digits(min) : Math.round(min)} ${short}`;
  return min > 0 && min < 1 ? `${text} (${digits(1 / min)} : 1)` : text;
}
