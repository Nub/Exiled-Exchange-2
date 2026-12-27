import { beforeAll, describe, expect, it } from "vitest";
import { setupTests } from "@specs/vitest.setup";
import { init, ITEM_BY_REF } from "@/assets/data";
import {
  BENCH_LADDERS,
  cheapestRoute,
  findBenchCrafts,
  MarketPrice,
} from "@/web/profit-craft/bench";

const market =
  (prices: Record<string, number | MarketPrice>) => (name: string) => {
    const price = prices[name];
    return typeof price === "number" ? { value: price, volume: 1000 } : price;
  };

describe("BENCH_LADDERS", () => {
  beforeAll(async () => {
    setupTests();
    await init("en");
  });

  it("has only existing items, each once", () => {
    const names = BENCH_LADDERS.flat();
    expect(names.filter((name) => !ITEM_BY_REF("ITEM", name))).toEqual([]);
    expect(new Set(names).size).toBe(names.length);
  });
});

describe("findBenchCrafts", () => {
  it("compares three inputs with the output", () => {
    const [craft, ...rest] = findBenchCrafts(
      market({ "Liquid Envy": 1, "Liquid Disgust": 4, "Liquid Despair": 9.5 }),
      0.1,
    );
    expect(rest).toEqual([]);
    expect(craft).toMatchObject({
      output: "Liquid Disgust",
      route: { buy: "Liquid Envy", count: 3, cost: 3 },
      profit: 1,
    });
    expect(craft.margin).toBeCloseTo(1 / 3);
  });

  it("starts two tiers lower when it's cheaper", () => {
    const crafts = findBenchCrafts(
      market({
        "Lesser Iron Rune": 1,
        "Iron Rune": 5,
        "Greater Iron Rune": 20,
      }),
      0.1,
    );
    expect(
      crafts.find((c) => c.output === "Greater Iron Rune")!.route,
    ).toMatchObject({
      buy: "Lesser Iron Rune",
      count: 9,
      cost: 9,
      path: ["Lesser Iron Rune", "Iron Rune", "Greater Iron Rune"],
    });
  });

  it("doesn't go deeper than two forges", () => {
    const priceOf = market({
      "Diluted Liquid Ire": 0.01,
      "Liquid Paranoia": 5,
    });
    expect(cheapestRoute("Liquid Paranoia", priceOf)!.count).toBe(1);
  });

  it("limits the batch by the volume of both sides", () => {
    const batch = (input: number | undefined, output: number | undefined) =>
      findBenchCrafts(
        market({
          "Iron Rune": { value: 1, volume: input },
          "Greater Iron Rune": { value: 5, volume: output },
        }),
        0.1,
      )[0].batch;
    expect(batch(1000, 1000)).toBe(10);
    expect(batch(120, 1000)).toBe(2);
    expect(batch(1e6, 1e6)).toBe(20);
    expect(batch(1000, undefined)).toBe(0);
  });

  it("puts crafts that can't be traded last", () => {
    const crafts = findBenchCrafts(
      market({
        "Iron Rune": { value: 1, volume: 1 },
        "Greater Iron Rune": { value: 50, volume: 1 },
        "Body Rune": 1,
        "Greater Body Rune": 4,
      }),
      0.1,
    );
    expect(crafts.map((c) => c.output)).toEqual([
      "Greater Body Rune",
      "Greater Iron Rune",
    ]);
  });
});
