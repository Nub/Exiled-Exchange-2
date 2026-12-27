import { describe, expect, it } from "vitest";
import { findLoops } from "@/web/exchange-arbitrage/arbitrage";
import { Digest, readMarket } from "@/web/exchange-arbitrage/digest";

const EX = "Metadata/Items/Currency/CurrencyAddModToRare";
const CHAOS = "Metadata/Items/Currency/CurrencyRerollRare";
const DIV = "Metadata/Items/Currency/CurrencyModValues";
const OMEN = "Metadata/Items/Currency/OmenOnChaosLowestLevelMod";
const ANNUL = "Metadata/Items/Currency/CurrencyRemoveMod";
const SPLINTER = "Metadata/Items/Currency/CurrencyAfflictionShard";
const SIMULACRUM = "Metadata/Items/Currency/CurrencyAfflictionFragment";

const LEAGUE = "Conquerors of Wraeclast";
const OPTIONS = { minMargin: 0.05, budget: 100 };

type Pair = [
  a: string,
  b: string,
  volumeA: number,
  volumeB: number,
  extra?: {
    lowest?: number;
    highest?: number;
    stock?: number;
    league?: string;
  },
];

/** `lowest` and `highest` are amounts of A for one B */
function hour(pairs: Pair[]) {
  const digest: Digest = {
    next_change_id: 0,
    markets: pairs.map(([a, b, volumeA, volumeB, extra = {}]) => {
      const { lowest, highest, stock = 1e9, league = LEAGUE } = extra;
      const average = volumeB ? volumeA / volumeB : 0;
      return {
        league,
        market_pair: [a, b],
        volume_traded: { [a]: volumeA, [b]: volumeB },
        lowest_stock: { [a]: stock, [b]: stock },
        highest_stock: { [a]: stock, [b]: stock },
        lowest_ratio: { [a]: lowest ?? average, [b]: volumeB ? 1 : 0 },
        highest_ratio: { [a]: highest ?? average, [b]: volumeB ? 1 : 0 },
      };
    }),
  };
  return readMarket(digest, LEAGUE);
}

// 1 div = 400 ex = 25 chaos
const FAIR: Pair[] = [
  [EX, DIV, 4_000_000, 10_000],
  [CHAOS, DIV, 250_000, 10_000],
  [EX, CHAOS, 4_000_000, 250_000],
];

describe("readMarket", () => {
  it("reads both directions with the worst price of each", () => {
    // From the feed: 5702 chaos for 1108 div, from 5:1 to 7:1
    const market = hour([[CHAOS, DIV, 5702, 1108, { lowest: 5, highest: 7 }]]);

    const buying = market.get("Chaos Orb")!.get("Divine Orb")!;
    expect(buying.rate).toBeCloseTo(1108 / 5702);
    expect(buying.worstRate).toBeCloseTo(1 / 7);
    expect(buying.volume).toBe(5702);

    const selling = market.get("Divine Orb")!.get("Chaos Orb")!;
    expect(selling.rate).toBeCloseTo(5702 / 1108);
    expect(selling.worstRate).toBeCloseTo(5);
    expect(selling.volume).toBe(1108);
  });

  it("skips other leagues, pairs without trades and unknown items", () => {
    const market = hour([
      [CHAOS, DIV, 10, 1, { league: "Standard" }],
      [EX, DIV, 0, 0],
      ["Metadata/Items/Currency/AddedNextPatch", DIV, 10, 1],
    ]);
    expect(market.size).toBe(0);
  });
});

describe("findLoops", () => {
  it("finds nothing when prices agree", () => {
    const market = hour([
      ...FAIR,
      [CHAOS, OMEN, 50_000, 1000],
      [OMEN, DIV, 1000, 2000],
    ]);
    expect(findLoops([market, market], OPTIONS)).toEqual([]);
  });

  it("finds a loop between the currencies in the right direction", () => {
    const market = hour([
      [EX, DIV, 4_000_000, 10_000],
      [CHAOS, DIV, 250_000, 10_000],
      // Chaos is cheap here: 14 ex and not 16
      [EX, CHAOS, 3_500_000, 250_000],
    ]);
    const [loop, ...rest] = findLoops([market, market], OPTIONS);
    expect(rest).toEqual([]);
    expect(loop.id).toBe("Exalted Orb>Chaos Orb>Divine Orb>Exalted Orb");
    expect(loop.margin).toBeCloseTo(16 / 14 - 1, 2);
  });

  it("buys with one currency, sells for another and trades back", () => {
    const market = hour([
      ...FAIR,
      [CHAOS, OMEN, 50_000, 1000],
      [OMEN, DIV, 1000, 2400],
    ]);
    const [loop] = findLoops([market, market], OPTIONS);
    expect(loop.id).toBe("Chaos Orb>Omen of Whittling>Divine Orb>Chaos Orb");
    expect(loop.margin).toBeCloseTo(0.2, 1);
    expect(loop.cost).toBeLessThanOrEqual(OPTIONS.budget);
    expect(loop.steps.map((step) => step.type)).toEqual([
      "trade",
      "trade",
      "trade",
    ]);
    for (const [idx, step] of loop.steps.entries()) {
      expect(Number.isInteger(step.gets)).toBe(true);
      if (idx) expect(step.gives).toBe(loop.steps[idx - 1].gets);
    }
  });

  it("combines two items when that saves the exchange back", () => {
    const market = hour([
      ...FAIR,
      [CHAOS, OMEN, 50_000, 1000],
      [OMEN, DIV, 1000, 2200],
      [DIV, ANNUL, 1000, 10_000],
      [ANNUL, CHAOS, 10_000, 28_000],
    ]);
    const loops = findLoops([market, market], OPTIONS);
    const both = loops.find((loop) => loop.steps.length === 4);
    expect(both?.steps.map((step) => step.to).sort()).toEqual([
      "Chaos Orb",
      "Divine Orb",
      "Omen of Whittling",
      "Orb of Annulment",
    ]);
    expect(both!.margin).toBeCloseTo(1.1 * 1.12 - 1, 1);
  });

  it("converts items on the way and buys a whole number of stacks", () => {
    const market = hour([
      ...FAIR,
      [EX, SPLINTER, 1_000_000, 100_000],
      [SIMULACRUM, DIV, 1000, 9000],
    ]);
    const [loop] = findLoops([market, market], OPTIONS);
    const convert = loop.steps.find((step) => step.type === "convert")!;
    expect(convert).toMatchObject({
      from: "Simulacrum Splinter",
      to: "Simulacrum",
    });
    expect(convert.gives).toBe(convert.gets * 300);
    // 300 splinters are 7.5 div
    expect(loop.margin).toBeCloseTo(0.2, 2);
  });

  it("leaves out items that are hardly traded", () => {
    const market = hour([...FAIR, [CHAOS, OMEN, 150, 3], [OMEN, DIV, 3, 12]]);
    expect(findLoops([market, market], OPTIONS)).toEqual([]);
  });

  it("leaves out a gap that was there for one hour only", () => {
    const usual: Pair[] = [
      [CHAOS, OMEN, 50_000, 1000],
      [OMEN, DIV, 1000, 2000],
    ];
    const gap: Pair[] = [
      [CHAOS, OMEN, 50_000, 1000],
      [OMEN, DIV, 1000, 2400],
    ];
    const now = hour([...FAIR, ...gap]);
    const before = hour([...FAIR, ...usual]);
    expect(findLoops([now, before, before], OPTIONS)).toEqual([]);

    const [loop] = findLoops([now, now, before], OPTIONS);
    expect(loop).toMatchObject({ hoursGood: 2, hoursSeen: 3 });
  });

  it("tells the worst case, the gold and when an order has to wait", () => {
    const market = hour([
      ...FAIR,
      [CHAOS, OMEN, 50_000, 1000, { highest: 60, stock: 3 }],
      [OMEN, DIV, 1000, 2400],
    ]);
    const [loop] = findLoops([market, market], OPTIONS);
    expect(loop.worstMargin).toBeCloseTo((2.4 * 25) / 60 - 1);
    expect(loop.steps.map((step) => step.waits)).toEqual([true, false, false]);
    const [omens, divines, chaos] = loop.steps.map((step) => step.gets);
    expect(loop.gold).toBe(omens * 800 + divines * 800 + chaos * 160);
    expect(loop.goldUnknown).toEqual([]);
  });

  it("lists items whose gold fee is not known", () => {
    const market = hour([
      ...FAIR,
      [EX, SPLINTER, 1_000_000, 100_000],
      [SIMULACRUM, DIV, 1000, 9000],
    ]);
    const [loop] = findLoops([market, market], OPTIONS);
    expect(loop.goldUnknown).toEqual(["Simulacrum Splinter"]);
  });

  it("takes the way that costs less gold when the profit is close", () => {
    const market = hour([
      ...FAIR,
      [EX, OMEN, 800_000, 1000],
      [OMEN, DIV, 1000, 2400],
      [OMEN, CHAOS, 1000, 59_000],
    ]);
    const loops = findLoops([market, market], OPTIONS);
    expect(loops).toHaveLength(1);
    // Fees for the last trade are the same, but 800 for a Divine Orb is less
    // than 160 for each of 25 Chaos Orbs
    expect(loops[0].steps[1].to).toBe("Divine Orb");
  });
});
