import { describe, expect, it } from "vitest";
import {
  estimatePrice,
  ExchangeRates,
  Listing,
} from "@/web/price-check/auto-price/estimate";

const NOW = Date.parse("2026-12-27T00:00:00Z");
const HOUR = 60 * 60 * 1000;

const RATES: ExchangeRates = {
  toDivine: (currency) =>
    ({ divine: 1, exalted: 1 / 200, chaos: 1 / 20, alch: 1 / 2000 })[currency],
  coreCurrency: "exalted",
};
const NO_RATES: ExchangeRates = {
  toDivine: (currency) => (currency === "divine" ? 1 : undefined),
  coreCurrency: "exalted",
};

let sellers = 0;
function listing(
  priceAmount: number,
  priceCurrencyId = "exalted",
  props: Partial<Listing> = {},
): Listing {
  return {
    priceAmount,
    priceCurrencyId,
    accountName: `seller-${++sellers}`,
    isMine: false,
    isInstantBuyout: false,
    indexed: new Date(NOW - HOUR).toISOString(),
    ...props,
  };
}
const estimate = (listings: Listing[], rates = RATES) =>
  estimatePrice(listings, rates, NOW);

const MARKET = [50, 50, 55, 55, 60, 60, 65, 70];

describe("estimatePrice", () => {
  it("prices from the cheaper part of a healthy market", () => {
    expect(estimate(MARKET.map((p) => listing(p)))).toEqual({
      quick: { amount: 50, currency: "exalted" },
      fair: { amount: 55, currency: "exalted" },
      patient: { amount: 60, currency: "exalted" },
      confidence: "high",
      sampleSize: 8,
      excluded: 0,
    });
  });

  it("isn't affected by baits and overpriced listings", () => {
    const result = estimate([
      listing(1, "alch"),
      listing(1),
      ...MARKET.map((p) => listing(p)),
      listing(50, "divine"),
    ])!;
    expect(result.fair).toEqual({ amount: 55, currency: "exalted" });
    expect(result.excluded).toBe(3);
  });

  it("gives one vote to a seller with many listings", () => {
    const result = estimate([
      ...Array.from({ length: 12 }, () =>
        listing(1, "exalted", { accountName: "fixer" }),
      ),
      ...MARKET.map((p) => listing(p)),
    ])!;
    expect(result.fair).toEqual({ amount: 55, currency: "exalted" });
    expect(result.excluded).toBe(1);
  });

  it("trusts a low price that anyone could have bought for a day", () => {
    const cheap = {
      isInstantBuyout: true,
      indexed: new Date(NOW - 48 * HOUR).toISOString(),
    };
    const result = estimate([
      listing(5, "exalted", cheap),
      listing(6, "exalted", cheap),
      ...MARKET.map((p) => listing(p)),
    ])!;
    expect(result.excluded).toBe(0);
  });

  it("ignores own listings", () => {
    const result = estimate([
      listing(10, "exalted", { isMine: true }),
      ...MARKET.map((p) => listing(p)),
    ])!;
    expect(result.sampleSize).toBe(8);
    expect(estimate([listing(10, "exalted", { isMine: true })])).toBeNull();
  });

  it("has low confidence with few sellers", () => {
    expect(estimate([listing(50)])!.confidence).toBe("low");
  });

  it("compares different currencies by value", () => {
    const result = estimate([
      listing(1, "divine"),
      listing(20, "chaos"),
      listing(200),
      listing(210),
    ])!;
    expect(result.fair).toEqual({ amount: 1, currency: "divine" });
  });

  it("uses smaller currency when divines are too coarse", () => {
    const result = estimate([1.4, 1.4, 1.4].map((p) => listing(p, "divine")))!;
    expect(result.fair).toEqual({ amount: 280, currency: "exalted" });
  });

  it("falls back to the most common currency without rates", () => {
    const result = estimate(
      [...MARKET.map((p) => listing(p)), listing(3, "divine")],
      NO_RATES,
    )!;
    expect(result.fair).toEqual({ amount: 55, currency: "exalted" });
    expect(result.sampleSize).toBe(8);
  });

  it("returns null when nothing is priced", () => {
    expect(estimate([])).toBeNull();
    expect(estimate([listing(0, "no price")])).toBeNull();
  });
});
