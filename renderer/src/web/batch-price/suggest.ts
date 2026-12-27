import type { PriceQuote } from "@/web/price-check/auto-price";
import type { Price } from "./own-listings";

export type SuggestedAction =
  /** isn't for sale yet */
  | "list"
  /** listed too high, or doesn't sell */
  | "lower"
  /** listed way below the market */
  | "raise"
  | "keep"
  /** there is no price that can be trusted */
  | "manual";

export interface Suggestion {
  action: SuggestedAction;
  price?: Price;
  isSlow: boolean;
}

const DAY_MS = 24 * 60 * 60 * 1000;
// small differences are not worth the effort
const SAME_PRICE = 1.05;
const OVERPRICED = 1.25;
const UNDERPRICED = 0.7;

export function suggest(opts: {
  quote: PriceQuote;
  listing?: { price?: Price; indexed: string };
  slowAfterDays: number;
  now: number;
  /** result is in any unit, as long as it is the same for all currencies */
  toValue: (price: Price) => number | undefined;
}): Suggestion {
  const { listing } = opts;
  const { estimate } = opts.quote;

  const isSlow =
    listing != null &&
    opts.now - Date.parse(listing.indexed) >= opts.slowAfterDays * DAY_MS;

  if (!estimate) return { action: "manual", isSlow };
  if (estimate.confidence === "low") {
    return {
      action: "manual",
      price: isSlow ? estimate.quick : estimate.fair,
      isSlow,
    };
  }
  if (!listing?.price) {
    return { action: "list", price: estimate.fair, isSlow };
  }

  // exchange rates are not needed (and may be missing) for the same currency
  const { currency } = listing.price;
  const isSameCurrency = [
    estimate.quick,
    estimate.fair,
    estimate.patient,
  ].every((price) => price.currency === currency);
  const toValue = isSameCurrency
    ? (price: Price) => price.amount
    : opts.toValue;

  const current = toValue(listing.price);
  const quick = toValue(estimate.quick);
  const fair = toValue(estimate.fair);
  const patient = toValue(estimate.patient);
  if (!current || !quick || !fair || !patient) {
    return { action: "manual", price: estimate.fair, isSlow };
  }

  if (isSlow) {
    return current > quick * SAME_PRICE
      ? { action: "lower", price: estimate.quick, isSlow }
      : { action: "keep", price: listing.price, isSlow };
  }
  if (current > patient * OVERPRICED) {
    return { action: "lower", price: estimate.fair, isSlow };
  }
  if (current < quick * UNDERPRICED) {
    return { action: "raise", price: estimate.fair, isSlow };
  }
  return { action: "keep", price: listing.price, isSlow };
}
