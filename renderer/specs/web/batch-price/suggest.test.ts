import { describe, expect, it } from "vitest";
import type { PriceQuote } from "@/web/price-check/auto-price";
import { suggest } from "@/web/batch-price/suggest";

const NOW = Date.parse("2026-01-10T00:00:00Z");
const RATES: Record<string, number> = { exalted: 1, divine: 100 };

const quote = (confidence: "low" | "medium" | "high" = "high"): PriceQuote => ({
  source: "trade",
  searches: 1,
  matched: 50,
  usedStats: [],
  estimate: {
    quick: { amount: 80, currency: "exalted" },
    fair: { amount: 1, currency: "divine" },
    patient: { amount: 120, currency: "exalted" },
    confidence,
    sampleSize: 10,
    excluded: 0,
  },
});

function run(
  price: [number, string] | null,
  daysListed = 0,
  usedQuote = quote(),
) {
  const { action, price: suggested } = suggest({
    quote: usedQuote,
    listing: price
      ? {
          price: { amount: price[0], currency: price[1] },
          indexed: new Date(NOW - daysListed * 86400000).toISOString(),
        }
      : undefined,
    slowAfterDays: 3,
    now: NOW,
    toValue: ({ amount, currency }) =>
      RATES[currency] && RATES[currency] * amount,
  });
  return suggested
    ? `${action} ${suggested.amount} ${suggested.currency}`
    : action;
}

describe("suggest", () => {
  it("lists new items at the fair price", () => {
    expect(run(null)).toBe("list 1 divine");
  });

  it("keeps recent listings near the market", () => {
    expect(run([110, "exalted"])).toBe("keep 110 exalted");
    expect(run([1, "divine"], 2.9)).toBe("keep 1 divine");
  });

  it("lowers slow listings to the quick price", () => {
    expect(run([1, "divine"], 3)).toBe("lower 80 exalted");
  });

  it("doesn't touch slow listings that are already cheap", () => {
    expect(run([82, "exalted"], 9)).toBe("keep 82 exalted");
    expect(run([20, "exalted"], 9)).toBe("keep 20 exalted");
  });

  it("lowers overpriced and raises underpriced recent listings", () => {
    expect(run([2, "divine"])).toBe("lower 1 divine");
    expect(run([50, "exalted"])).toBe("raise 100 exalted");
  });

  it("keeps the currency of the listing when rounding allows", () => {
    expect(run([250, "exalted"])).toBe("lower 100 exalted");
    // 0.8 divine
    expect(run([3, "divine"], 9)).toBe("lower 80 exalted");
  });

  it("doesn't call an item slow when its age is unknown", () => {
    const { action, isSlow } = suggest({
      quote: quote(),
      listing: { price: { amount: 110, currency: "exalted" } },
      slowAfterDays: 3,
      now: NOW,
      toValue: ({ amount, currency }) => RATES[currency] * amount,
    });
    expect([action, isSlow]).toEqual(["keep", false]);
  });

  it("compares prices in the same currency without rates", () => {
    const price = { amount: 5, currency: "chaos" as const };
    const estimate = { ...quote().estimate!, quick: price, fair: price };
    expect(
      suggest({
        quote: { ...quote(), estimate: { ...estimate, patient: price } },
        listing: { price: { amount: 9, currency: "chaos" }, indexed: "2026" },
        slowAfterDays: 3,
        now: Date.parse("2026-01-01"),
        toValue: () => undefined,
      }),
    ).toMatchObject({ action: "lower", price });
  });

  it("leaves the decision to user when price isn't reliable", () => {
    expect(run([5, "divine"], 9, quote("low"))).toBe("manual 80 exalted");
    expect(run([5, "unknown"])).toBe("manual 1 divine");
    expect(run(null, 0, { ...quote(), estimate: null })).toBe("manual");
  });
});
