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

const VAAL = "Metadata/Items/Currency/CurrencyCorrupt";
const GREATER_JEWELLER = "Metadata/Items/Currency/CurrencyAddSkillGemSocket4";
const PERFECT_AUG = "Metadata/Items/Currency/CurrencyAddModToMagic3";

const INFUSER = "Metadata/Items/Currency/CurrencyIncursionCorruptTablet";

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
      const { lowest, highest, stock = 0, league = LEAGUE } = extra;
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
    // In chaos, 25 for a Divine Orb
    expect(loop.spent).toBeLessThanOrEqual(OPTIONS.budget * 25);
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

  it("tells the worst case, the gold and how long the orders wait", () => {
    const market = hour([
      ...FAIR,
      [CHAOS, OMEN, 50_000, 1000, { highest: 60, stock: 100_000 }],
      [OMEN, DIV, 1000, 2400],
    ]);
    const [loop] = findLoops([market, market], OPTIONS);
    expect(loop.worstMargin).toBeCloseTo((2.4 * 25) / 60 - 1);
    // 100,000 chaos are on offer already, 50,000 are taken in an hour
    expect(loop.steps[0].wait).toBeCloseTo((100_000 + loop.spent) / 50_000);
    const [omens, divines, chaos] = loop.steps.map((step) => step.gets);
    expect(loop.gold).toBe(omens * 800 + divines * 800 + chaos * 160);
    expect(loop.goldUnknown).toEqual([]);
    const exaltedProfit = (loop.earned - loop.spent) * 16;
    expect(loop.perGold).toBeCloseTo((exaltedProfit / loop.gold) * 100_000);
  });

  it("ranks by profit for the gold and keeps to the gold limit", () => {
    const market = hour([
      ...FAIR,
      // More profit, but 60 gold for every tenth of an Exalted Orb
      [EX, SPLINTER, 1_000_000, 100_000],
      [SIMULACRUM, DIV, 1000, 9000],
      [CHAOS, OMEN, 50_000, 1000],
      [OMEN, DIV, 1000, 2300],
    ]);
    const hours = [market, market];
    const [first] = findLoops(hours, { ...OPTIONS, rankBy: "gold" });
    expect(first.steps[0].to).toBe("Omen of Whittling");
    for (const loop of findLoops(hours, { ...OPTIONS, maxGold: 50_000 })) {
      expect(loop.gold).toBeLessThanOrEqual(50_000);
    }
  });

  it("ignores pairs that hardly anyone uses for an item", () => {
    // Real prices: most Vaal Orbs go for 5.1 ex, but not the few in the last pair
    const market = hour([
      ...FAIR,
      [VAAL, EX, 19_900, 103_000],
      [VAAL, GREATER_JEWELLER, 192, 143],
      [GREATER_JEWELLER, EX, 30_000, 60_000],
      [PERFECT_AUG, EX, 1000, 78_000],
      [VAAL, PERFECT_AUG, 350, 70],
    ]);
    expect(findLoops([market, market], OPTIONS)).toEqual([]);
  });

  it("plans with the average of all hours when the newest is better", () => {
    const fair = hour([
      ...FAIR,
      [CHAOS, OMEN, 50_000, 1000],
      [OMEN, DIV, 1000, 2200],
    ]);
    const spike = hour([
      ...FAIR,
      [CHAOS, OMEN, 50_000, 1000],
      [OMEN, DIV, 1000, 3000],
    ]);
    const [loop] = findLoops([spike, fair, fair, fair], OPTIONS);
    expect(loop.margin).toBeCloseTo(0.2, 1);
  });

  it("ranks loops with an unknown gold fee last", () => {
    const market = hour([
      ...FAIR,
      [CHAOS, OMEN, 50_000, 1000],
      [OMEN, DIV, 1000, 2300],
      [CHAOS, INFUSER, 50_000, 1000],
      [INFUSER, DIV, 1000, 3000],
    ]);
    const loops = findLoops([market, market], { ...OPTIONS, rankBy: "gold" });
    const last = loops[loops.length - 1];
    expect(last.goldUnknown).toEqual(["Ancient Infuser"]);
    expect(last.perGold).toBeUndefined();
  });
});
