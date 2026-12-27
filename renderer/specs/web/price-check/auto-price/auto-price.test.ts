import { beforeEach, describe, expect, it, vi } from "vitest";
import { setupTests } from "@specs/vitest.setup";
import { init } from "@/assets/data";
import { parseClipboard } from "@/parser";
import { AppConfig } from "@/web/Config";
import type { PriceCheckWidget } from "@/web/overlay/interfaces";
import { autoPriceItem } from "@/web/price-check/auto-price";
import {
  PricingResult,
  requestResults,
  requestTradeResultList,
} from "@/web/price-check/trade/pathofexile-trade";
import { HighDamageRareItem, RareItem } from "@specs/Parser/items";

const findPriceByQuery = vi.hoisted(() => vi.fn());

vi.mock("@/web/background/Leagues", () => ({
  useLeagues: () => ({ selectedId: { value: "Standard" } }),
}));
vi.mock("@/web/background/Prices", () => ({
  usePoeninja: () => ({ findPriceByQuery }),
}));
vi.mock(
  "@/web/price-check/trade/pathofexile-trade",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    requestTradeResultList: vi.fn(),
    requestResults: vi.fn(),
  }),
);

/** Each search returns next set of prices in exalted, each from own seller */
function mockSearches(
  ...searches: Array<{ prices: number[]; total?: number }>
) {
  for (const [idx, { prices, total }] of searches.entries()) {
    vi.mocked(requestTradeResultList).mockResolvedValueOnce({
      id: `search-${idx}`,
      result: prices.map((price, i) => `${idx}-${i}:${price}`),
      total: total ?? prices.length,
      inexact: false,
    });
  }
  vi.mocked(requestResults).mockImplementation(async (_, ids) =>
    ids.map(
      (id) =>
        ({
          accountName: id,
          priceAmount: Number(id.split(":")[1]),
          priceCurrencyId: "exalted",
        }) as PricingResult,
    ),
  );
}
const enabledStats = (call: number) => {
  const [body] = vi.mocked(requestTradeResultList).mock.calls[call];
  return body.query.stats
    .flatMap((group) => (group.type === "not" ? [] : group.filters))
    .filter((filter) => !filter.disabled);
};
const pdps = (call: number) =>
  vi.mocked(requestTradeResultList).mock.calls[call][0].query.filters
    .equipment_filters!.filters.pdps!.min!;

describe("autoPriceItem", () => {
  const parse = (text: string) => parseClipboard(text)._unsafeUnwrap();
  const TEN = [40, 41, 42, 43, 44, 45, 46, 47, 48, 49];

  beforeEach(async () => {
    vi.resetAllMocks();
    setupTests();
    Object.assign(AppConfig<PriceCheckWidget>("price-check")!, {
      searchStatRange: 10,
      listingType: "securable",
      coreCurrency: "exalted",
    });
    await init("en");
    findPriceByQuery.mockImplementation(({ name }: { name: string }) =>
      name === "Exalted Orb" ? { primaryValue: 1 / 200 } : null,
    );
  });

  it("prices with one search when results are conclusive", async () => {
    mockSearches({ prices: TEN });
    const quote = await autoPriceItem(parse(HighDamageRareItem.rawText));

    expect(quote).toMatchObject({
      source: "trade",
      searches: 1,
      matched: 10,
      searchId: "search-0",
      estimate: { fair: { amount: 43, currency: "exalted" } },
    });
    expect(quote.usedStats).toHaveLength(2);
    expect(vi.mocked(requestTradeResultList).mock.calls[0][2]).toEqual({
      waitInQueue: true,
    });
  });

  it("allows worse rolls when there are few sellers", async () => {
    mockSearches({ prices: [] }, { prices: TEN });
    const quote = await autoPriceItem(parse(HighDamageRareItem.rawText));

    expect(quote.searches).toBe(2);
    expect(quote.estimate!.confidence).toBe("low");
    expect(pdps(1)).toBeLessThan(pdps(0));
  });

  it("adds a stat when there are too many results", async () => {
    mockSearches({ prices: [1, 1, 1, 1, 1, 1], total: 5000 }, { prices: TEN });
    const quote = await autoPriceItem(parse(AMULET));

    expect(quote.searches).toBe(2);
    expect(enabledStats(1).length).toBe(enabledStats(0).length + 1);
    expect(quote.estimate!.fair.amount).toBe(43);
  });

  it("keeps the wide search if the narrow one finds nobody", async () => {
    mockSearches({ prices: TEN, total: 5000 }, { prices: [90] });
    const quote = await autoPriceItem(parse(AMULET));

    expect(quote).toMatchObject({ searches: 2, matched: 5000 });
    expect(quote.estimate!.fair.amount).toBe(43);
  });

  it("respects the search limit and reports when nothing is found", async () => {
    mockSearches({ prices: [] }, { prices: [] });
    const quote = await autoPriceItem(parse(HighDamageRareItem.rawText), {
      maxSearches: 2,
    });
    expect(quote).toMatchObject({
      source: "none",
      searches: 2,
      estimate: null,
    });
  });

  it("doesn't search after it is cancelled", async () => {
    await expect(
      autoPriceItem(parse(RareItem.rawText), { signal: AbortSignal.abort() }),
    ).rejects.toThrow();
    expect(requestTradeResultList).not.toHaveBeenCalled();
  });

  it("prices a stack of currency from poe.ninja without a search", async () => {
    const quote = await autoPriceItem(
      parse(`Item Class: Stackable Currency
Rarity: Currency
Exalted Orb
--------
Stack Size: 7/20
--------
Augments a Rare item with a new random modifier
`),
    );
    expect(quote).toMatchObject({
      source: "poe.ninja",
      searches: 0,
      estimate: { fair: { amount: 7, currency: "exalted" } },
    });
    expect(requestTradeResultList).not.toHaveBeenCalled();
  });
});

const AMULET = `Item Class: Amulets
Rarity: Rare
Brood Locket
Gold Amulet
--------
Item Level: 81
--------
{ Suffix Modifier "of the Sorcerer" (Tier: 1) — Caster, Gem }
+3 to Level of all Spell Skills
{ Prefix Modifier "x" (Tier: 4) — Life }
+80(80-90) to maximum Life
{ Prefix Modifier "Gentian" (Tier: 1) — Mana }
+190(180-200) to maximum Mana
`;
