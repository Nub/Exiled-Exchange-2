import fs from "fs";
import path from "path";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ref } from "vue";
import { setupTests } from "@specs/vitest.setup";
import { RareItem, RareWithImplicit, UniqueItem } from "@specs/Parser/items";
import { init } from "@/assets/data";
import type { Widget } from "@/web/overlay/widgets";
import { Host } from "@/web/background/IPC";
import { useBatchPrice } from "@/web/batch-price/batch";
import { tradeItemToText } from "@/web/batch-price/item-text";
import { autoPriceItem, PriceQuote } from "@/web/price-check/auto-price";

vi.mock("@/web/background/Leagues", () => ({
  useLeagues: () => ({ selectedId: ref("Standard") }),
}));
vi.mock("@/web/background/Prices", () => ({
  usePoeninja: () => ({
    queuePricesFetch: vi.fn(),
    initialLoading: () => false,
  }),
}));
vi.mock("@/web/price-check/trade/common", () => ({
  adjustRateLimits: vi.fn(),
  getTradeEndpoint: () => "trade",
  RATE_LIMIT_RULES: { SEARCH: new Set(), FETCH: new Set() },
}));
vi.mock("@/web/price-check/auto-price", () => ({
  autoPriceItem: vi.fn(),
  exchangeRates: () => ({ toDivine: () => 1 }),
}));

const QUOTE: PriceQuote = {
  source: "trade",
  searches: 1,
  matched: 50,
  usedStats: [],
  estimate: {
    quick: { amount: 4, currency: "exalted" },
    fair: { amount: 5, currency: "exalted" },
    patient: { amount: 6, currency: "exalted" },
    confidence: "high",
    sampleSize: 10,
    excluded: 0,
  },
};

const trade = JSON.parse(
  fs.readFileSync(
    path.resolve(__dirname, "../../docs/fetchResponses2.json"),
    "utf8",
  ),
);

/** Trade site that returns up to 100 ids per search, in the asked order */
function mockTradeSite(total: number) {
  const ids = Array.from({ length: total }, (_, i) => `id${i}`);
  const searches: unknown[] = [];
  vi.mocked(Host.proxy).mockImplementation(async (url, init) => {
    let body: unknown;
    if ((url as string).includes("/search/")) {
      const request = JSON.parse(init!.body as string);
      searches.push(request);
      const isDesc = Object.values(request.sort)[0] === "desc";
      const result = (isDesc ? ids.toReversed() : ids).slice(0, 100);
      body = { id: "q", total, result };
    } else {
      const requested = (url as string).split("/").pop()!.split("?")[0];
      body = {
        result: requested.split(",").map((id) => ({
          id,
          item: { ...trade[1].item, name: `Name ${id}` },
          listing: trade[1].listing,
        })),
      };
    }
    return { headers: new Headers(), json: async () => body } as Response;
  });
  return searches;
}

describe("useBatchPrice", () => {
  const batch = useBatchPrice();

  beforeAll(async () => {
    setupTests({
      widgets: [
        { wmType: "price-check", savedAugments: {} },
        { wmType: "batch-price", slowAfterDays: 3 },
      ] as unknown as Widget[],
    });
    await init("en");
  });

  beforeEach(async () => {
    batch.clear();
    await vi.waitUntil(() => !batch.isPricing.value);
    vi.mocked(autoPriceItem).mockReset().mockResolvedValue(QUOTE);
    vi.mocked(Host.sendEvent).mockReset();
  });

  const donePricing = () =>
    vi.waitUntil(() => !batch.isPricing.value, { timeout: 4000 });

  it("adds an item, and chooses its price on the second key press", async () => {
    expect(batch.handleHover(RareItem.rawText).type).toBe("added");
    expect(batch.handleHover(RareItem.rawText).type).toBe("waiting");
    await donePricing();

    expect(batch.rows.length).toBe(1);
    expect(batch.rows[0].name).toBe("Oblivion Strike, Rider Bow");
    expect(Host.sendEvent).not.toHaveBeenCalled();

    expect(batch.handleHover(RareItem.rawText)).toMatchObject({
      type: "selected",
      price: { amount: 5, currency: "exalted" },
    });
    expect(Host.sendEvent).toHaveBeenCalledExactlyOnceWith({
      name: "CLIENT->MAIN::user-action",
      payload: { action: "copy-text", text: "5" },
    });
  });

  const userActions = (action: string) =>
    vi
      .mocked(Host.sendEvent)
      .mock.calls.map(([e]) => e.payload)
      .filter((payload) => (payload as { action: string }).action === action);

  const priced = async (note: string) => {
    batch.handleHover(`${RareItem.rawText}\n--------\nNote: ${note}\n`);
    await donePricing();
    return batch.rows[0];
  };

  it("shows the price from the item text, also when it changes", async () => {
    const row = await priced("~b/o 10 divine");
    expect(row.listing).toEqual({ price: { amount: 10, currency: "divine" } });
    await priced("~price 7 exalted");
    expect(batch.rows.length).toBe(1);
    expect(row.listing!.price).toEqual({ amount: 7, currency: "exalted" });
  });

  it("enters the price once after a click on the item", async () => {
    const row = await priced("~b/o 9 exalted");
    batch.startReprice(row);
    expect(userActions("stash-search")).toEqual([
      { action: "stash-search", text: '"Oblivion Strike"' },
    ]);
    expect(userActions("type-price")).toEqual([]);

    batch.applySelected();
    batch.applySelected();
    expect(userActions("type-price")).toEqual([
      { action: "type-price", text: "5", confirm: true },
    ]);
    expect(batch.rows[0].isApplied).toBe(true);
  });

  it("doesn't confirm the price when currency has to be chosen", async () => {
    batch.handleHover(RareItem.rawText);
    await donePricing();
    batch.startReprice(batch.rows[0]);
    batch.applySelected();
    expect(userActions("type-price")).toEqual([
      { action: "type-price", text: "5", confirm: false },
    ]);
  });

  it("only finds the item when its price is fine", async () => {
    batch.startReprice(await priced("~b/o 5 exalted"));
    expect(batch.notice.value?.type).toBe("keep");
    batch.applySelected();
    expect(userActions("stash-search").length).toBe(1);
    expect(userActions("type-price")).toEqual([]);
  });

  it("doesn't copy anything when there is no price", async () => {
    vi.mocked(autoPriceItem).mockResolvedValue({ ...QUOTE, estimate: null });
    batch.handleHover(RareItem.rawText);
    await donePricing();
    expect(batch.handleHover(RareItem.rawText).type).toBe("no-price");
    expect(Host.sendEvent).not.toHaveBeenCalled();
  });

  it("continues after an error, and stops when nothing works", async () => {
    vi.mocked(autoPriceItem).mockRejectedValueOnce(new Error("oops"));
    batch.handleHover(RareItem.rawText);
    batch.handleHover(RareWithImplicit.rawText);
    await donePricing();
    expect(batch.rows.map((row) => row.state)).toEqual(["failed", "priced"]);

    batch.clear();
    mockTradeSite(8);
    vi.mocked(autoPriceItem).mockReset().mockRejectedValue(new Error("down"));
    await batch.loadListings();
    await donePricing();
    expect(autoPriceItem).toHaveBeenCalledTimes(3);
    expect(batch.error.value).toBe("down");
    expect(batch.rows.filter((row) => row.state === "queued").length).toBe(5);
  });

  it("loads listings of the account", async () => {
    const searches = mockTradeSite(23);
    batch.handleHover(UniqueItem.rawText);
    await batch.loadListings();
    await donePricing();

    expect(searches).toMatchObject([
      {
        query: {
          status: { option: "any" },
          filters: {
            trade_filters: { filters: { account: { input: "TestAccount" } } },
          },
        },
      },
    ]);
    // item from the stash isn't lost
    expect(batch.rows.length).toBe(24);
    expect(batch.rows[0].listing).toMatchObject({
      price: { amount: 1, currency: "transmute" },
      stash: { name: "*", x: 10, y: 4 },
    });
    expect(batch.notLoaded.value).toBe(0);
  });

  it("uses other order to load more than 100 listings", async () => {
    const searches = mockTradeSite(150);
    await batch.loadListings();
    expect(searches.length).toBe(2);
    expect(batch.rows.length).toBe(150);
    batch.stop();
  });

  it("tells how many listings are missing", async () => {
    const searches = mockTradeSite(250);
    await batch.loadListings();
    expect(searches.length).toBe(4);
    expect(batch.rows.length).toBe(200);
    expect(batch.notLoaded.value).toBe(50);
    batch.stop();
  });

  it("keeps prices when listings are loaded again", async () => {
    mockTradeSite(5);
    await batch.loadListings();
    await donePricing();
    await batch.loadListings();
    await donePricing();
    expect(autoPriceItem).toHaveBeenCalledTimes(5);
    expect(batch.rows.length).toBe(5);
  });

  it("recognizes a listed item in the game", async () => {
    mockTradeSite(2);
    await batch.loadListings();
    await donePricing();

    const text = tradeItemToText({ ...trade[1].item, name: "Name id1" });
    // in the game text has extra details, and stat could be worded differently
    const inGame = text
      .replace("Evasion Rating: 637", "Evasion Rating: 637 (augmented)")
      .replace("+282(254-304) to Stun Threshold", "Something unknown");
    const result = batch.handleHover(inGame);
    expect(result).toMatchObject({ type: "keep" });
    expect(batch.rows.length).toBe(2);
    expect(result).toMatchObject({ row: { id: batch.rows[1].id } });
  });
});
