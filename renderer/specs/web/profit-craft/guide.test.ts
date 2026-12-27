import { beforeEach, describe, expect, it, vi } from "vitest";
import { ref } from "vue";
import { setupTests } from "@specs/vitest.setup";
import { MagicItem, RareItem, UnidentifiedTier } from "@specs/Parser/items";
import { init, ITEM_BY_REF, STAT_BY_REF_V2 } from "@/assets/data";
import { ItemCategory, parseClipboard } from "@/parser";
import type { Widget } from "@/web/overlay/widgets";
import {
  autoPriceItem,
  NotePrice,
  PriceQuote,
} from "@/web/price-check/auto-price";
import {
  ENHANCEMENT_REFS,
  ESSENCE_MODS,
  essenceModsFor,
} from "@/web/profit-craft/essence-mods";
import { affixesOf, chooseTarget, keepersOf } from "@/web/profit-craft/goals";
import { materialsFor } from "@/web/profit-craft/materials";
import { modPoolOf } from "@/web/profit-craft/mod-pools";
import { PERFECT_ESSENCES } from "@/web/profit-craft/perfect-essences";
import { useProfitCraft } from "@/web/profit-craft/profit-craft";
import {
  asBase,
  finishedItem,
  whyNotCraftable,
} from "@/web/profit-craft/target-item";

const prices = vi.hoisted(() => new Map<string, number>());

vi.mock("@/web/background/Leagues", () => ({
  useLeagues: () => ({ selectedId: ref("Standard") }),
}));
vi.mock("@/web/background/Prices", () => ({
  usePoeninja: () => ({
    queuePricesFetch: vi.fn(),
    initialLoading: () => false,
    pricesUpdatedAt: ref(1),
    findPriceByQuery: ({ name }: { name: string }) =>
      prices.has(name) ? { primaryValue: prices.get(name) } : null,
  }),
}));
vi.mock("@/web/price-check/auto-price", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  autoPriceItem: vi.fn(),
}));
// There are no workers in tests
vi.mock("@/web/profit-craft/route", async () => {
  const { findRoute } = await import("@/web/profit-craft/plan");
  return {
    findRouteInBackground: async (problem: Parameters<typeof findRoute>[0]) =>
      findRoute(structuredClone(problem)),
  };
});

const parse = (text: string) => parseClipboard(text)._unsafeUnwrap();
const priceOf = (name: string) =>
  prices.has(name) ? { value: prices.get(name)! } : undefined;

const boots = (rarity: string, mods: string) => `Item Class: Boots
Rarity: ${rarity}
${rarity === "Rare" ? "Dire Track\n" : ""}Stacked Sabatons
--------
Armour: 200
--------
Requires: Level 65, 100 Str
--------
Item Level: 82
${mods && `--------\n${mods}`}`;
const SPEED = `{ Prefix Modifier "Cheetah's" (Tier: 2) — Speed }
30% increased Movement Speed
`;
const FIRE = `{ Suffix Modifier "of the Drake" (Tier: 3) — Elemental, Fire, Resistance }
+33(31-35)% to Fire Resistance
`;
const LIFE = `{ Prefix Modifier "Virile" (Tier: 3) — Life }
+109(100-119) to maximum Life
`;
const JUNK = `{ Suffix Modifier "of the Brute" (Tier: 8) — Attribute }
+6(5-8) to Strength
`;
const MAGIC_BOOTS = boots("Magic", SPEED + FIRE);
const RARE_BOOTS = boots("Rare", SPEED + FIRE + LIFE + JUNK);

beforeEach(async () => {
  vi.mocked(autoPriceItem).mockReset();
  setupTests({
    widgets: [
      {
        wmType: "price-check",
        savedAugments: {},
        searchStatRange: 10,
        coreCurrency: "exalted",
      },
      { wmType: "profit-craft", minMargin: 10 },
    ] as unknown as Widget[],
  });
  await init("en");
  prices.clear();
  prices.set("Exalted Orb", 0.01);
});

describe("crafting data", () => {
  it("refers to existing items and stats", () => {
    for (const mod of [...ESSENCE_MODS, ...PERFECT_ESSENCES]) {
      expect(ITEM_BY_REF("ITEM", mod.essence), mod.essence).toBeTruthy();
      expect(STAT_BY_REF_V2(mod.ref), mod.ref).toBeTruthy();
      expect(mod.ref.match(/#/g)).toHaveLength(mod.rolls.length);
    }
    for (const statRef of Object.values(ENHANCEMENT_REFS)) {
      expect(STAT_BY_REF_V2(statRef), statRef).toBeTruthy();
    }
    for (const category of [
      ItemCategory.Ring,
      ItemCategory.Boots,
      ItemCategory.Bow,
    ]) {
      for (const itemLevel of [60, 82]) {
        for (const name of materialsFor(category, itemLevel)) {
          expect(ITEM_BY_REF("ITEM", name), name).toBeTruthy();
        }
      }
    }
  });

  it("limits essences by the item level", () => {
    const low = parse(MAGIC_BOOTS.replace("Item Level: 82", "Item Level: 50"));
    expect(essenceModsFor(low).map((mod) => mod.essence)).toEqual([
      "Greater Essence of the Body",
      "Greater Essence of the Mind",
      "Greater Essence of Opulence",
    ]);
  });
});

describe("whyNotCraftable", () => {
  it("accepts items that can be crafted", () => {
    for (const text of [boots("Normal", ""), MAGIC_BOOTS, RARE_BOOTS]) {
      expect(whyNotCraftable(parse(text))).toBeUndefined();
    }
    expect(whyNotCraftable(parse(UnidentifiedTier.rawText))).toBe(
      "unidentified",
    );
    expect(whyNotCraftable(parse(`${MAGIC_BOOTS}--------\nCorrupted\n`))).toBe(
      "not_modifiable",
    );
  });
});

describe("reading an item", () => {
  it("finds the tier of every modifier", async () => {
    const item = parse(RARE_BOOTS);
    const pool = (await modPoolOf(item))!;
    expect(
      affixesOf(item, pool).map(({ side, level, rank }) => [side, level, rank]),
    ).toEqual([
      ["prefix", 65, 1],
      ["suffix", 60, 2],
      ["prefix", 46, 2],
      ["suffix", 1, 7],
    ]);
  });

  it("keeps only what is worth building on", async () => {
    const item = parse(RARE_BOOTS);
    const pool = (await modPoolOf(item))!;
    const kept = keepersOf(item, affixesOf(item, pool));
    expect(kept.flatMap(({ family }) => family!.refs)).toEqual([
      "#% increased Movement Speed",
      "# to maximum Life",
      "#% to Fire Resistance",
    ]);
  });
});

describe("chooseTarget", () => {
  const target = async (text: string, size: number) => {
    const item = parse(text);
    const pool = (await modPoolOf(item))!;
    return { item, ...chooseTarget(item, pool, { size, depth: 2, priceOf }) };
  };

  it("builds on the modifiers of the item", async () => {
    const { goals, start, lowest } = await target(RARE_BOOTS, 5);
    expect(goals).toHaveLength(5);
    expect(goals.filter((goal) => goal.affix)).toHaveLength(3);
    expect(start).toMatchObject({
      rarity: 2,
      hits: 0b111,
      junk: { prefix: 0, suffix: 1 },
    });
    expect(lowest).toEqual({ junk: "suffix" });
  });

  it("fills only the slots that exist", async () => {
    const { goals } = await target(boots("Normal", ""), 6);
    for (const side of ["prefix", "suffix"]) {
      expect(goals.filter((goal) => goal.side === side)).toHaveLength(3);
    }
  });

  it("doesn't count on a slot with a fractured modifier", async () => {
    const { goals, start } = await target(
      boots("Rare", SPEED + JUNK.replace("Suffix", "Fractured Suffix")),
      6,
    );
    expect(goals.filter(({ side }) => side === "suffix")).toHaveLength(2);
    expect(start.lockedJunk).toEqual({ prefix: 0, suffix: 1 });
  });

  it("knows what the finished item looks like", async () => {
    const { item, goals } = await target(RARE_BOOTS, 5);
    const result = finishedItem(item, goals);
    expect(result.rarity).toBe("Rare");
    expect(result.newMods).toHaveLength(5);
    expect(result.unknownModifiers).toEqual([]);
    const refs = result.statsByType.map(({ stat }) => stat.ref);
    expect(refs).toContain("#% increased Movement Speed");
    expect(refs).not.toContain("# to Strength");
    // the original is not changed
    expect(item.newMods).toHaveLength(4);
    expect(asBase(item)).toMatchObject({ rarity: "Normal", newMods: [] });
  });
});

describe("useProfitCraft", () => {
  const quote = (amount: number | null): PriceQuote => {
    const price: NotePrice = { amount: amount ?? 0, currency: "exalted" };
    return {
      source: "trade",
      searches: 1,
      matched: 10,
      usedStats: [],
      estimate:
        amount == null
          ? null
          : {
              quick: price,
              fair: price,
              patient: price,
              confidence: "high",
              sampleSize: 10,
              excluded: 0,
            },
    };
  };
  const { advice, checkItem, planAnew, selectPlan, stop } = useProfitCraft();

  function mockPrices(own: number | null, finished: number | null) {
    const goalsOfOwn = parse(MAGIC_BOOTS).newMods.length;
    vi.mocked(autoPriceItem).mockImplementation(async (item) => {
      if (item.rarity === "Normal") return quote(1);
      return quote(item.newMods.length > goalsOfOwn ? finished : own);
    });
  }

  beforeEach(() => {
    stop();
    advice.value = null;
    for (const [name, exalted] of Object.entries({
      "Orb of Transmutation": 0.3,
      "Orb of Augmentation": 0.3,
      "Regal Orb": 1,
      "Greater Exalted Orb": 5,
      "Orb of Annulment": 130,
      "Greater Essence of the Body": 1,
      "Omen of Sinistral Exaltation": 15,
      "Omen of Dextral Exaltation": 10,
      "Artificer's Orb": 1,
    })) {
      prices.set(name, exalted / 100);
    }
  });

  it("plans more than one step and subtracts all costs", async () => {
    mockPrices(10, 5000);
    await checkItem(MAGIC_BOOTS);
    expect(advice.value).toMatchObject({ state: "done", ownValue: 0.1 });
    expect(advice.value!.error).toBeUndefined();

    const { plans, selected } = advice.value!;
    expect(plans.length).toBeGreaterThan(1);
    for (const { cost, revenue, profit, route } of plans) {
      expect(revenue).toBe(50);
      expect(cost).toBeGreaterThan(route!.cost);
      expect(profit).toBeCloseTo(50 - cost! - (route!.startsOver ? 0 : 0.1));
    }
    expect(plans.at(-1)!.route!.steps.length).toBeGreaterThan(2);
    const best = Math.max(...plans.map(({ profit }) => profit!));
    expect(plans[selected].profit).toBe(best);
  });

  it("follows the item without new searches", async () => {
    mockPrices(10, 5000);
    await checkItem(MAGIC_BOOTS);
    selectPlan(1);
    const { goals, reached } = advice.value!.plans[1];
    expect(reached.filter(Boolean)).toHaveLength(2);
    vi.mocked(autoPriceItem).mockClear();

    await checkItem(RARE_BOOTS);
    expect(autoPriceItem).not.toHaveBeenCalled();
    expect(advice.value!.isFollowUp).toBe(true);
    expect(advice.value!.plans).toHaveLength(1);
    expect(advice.value!.plans[0].goals).toBe(goals);
    expect(advice.value!.plans[0].reached.filter(Boolean)).toHaveLength(3);

    await planAnew();
    expect(autoPriceItem).toHaveBeenCalled();
    expect(advice.value!.isFollowUp).toBe(false);
  });

  it("shows the plan even if the result can't be priced", async () => {
    mockPrices(null, null);
    await checkItem(MAGIC_BOOTS);
    expect(advice.value).toMatchObject({ state: "done", ownValue: 0 });
    expect(advice.value!.plans[0].route!.steps.length).toBeGreaterThan(0);
    expect(advice.value!.plans[0].profit).toBeUndefined();
  });

  it("explains when it can't help", async () => {
    prices.clear();
    await checkItem(MAGIC_BOOTS);
    expect(advice.value!.problem).toBe("no_rates");
    await checkItem(UnidentifiedTier.rawText);
    expect(advice.value!.problem).toBe("unidentified");
    expect(autoPriceItem).not.toHaveBeenCalled();
  });

  it("shows an error of the trade site", async () => {
    vi.mocked(autoPriceItem).mockRejectedValueOnce(new Error("Rate limit"));
    await checkItem(MAGIC_BOOTS);
    expect(advice.value).toMatchObject({ state: "done", error: "Rate limit" });
  });

  it("ignores an answer for the previous item", async () => {
    let answer!: (quote: PriceQuote) => void;
    vi.mocked(autoPriceItem).mockReturnValueOnce(
      new Promise((resolve) => (answer = resolve)),
    );
    const first = checkItem(MAGIC_BOOTS);
    await vi.waitFor(() => expect(autoPriceItem).toHaveBeenCalled());
    stop();
    expect(advice.value!.state).toBe("stopped");
    await checkItem(UnidentifiedTier.rawText);
    answer(quote(99));
    await first;
    expect(advice.value!.problem).toBe("unidentified");
  });
});

describe("all kinds of gear", () => {
  it("has modifiers for items from the game", async () => {
    for (const { rawText } of [MagicItem, RareItem]) {
      const item = parse(rawText);
      const pool = await modPoolOf(item);
      expect(pool, item.category).toBeTruthy();
      const affixes = affixesOf(item, pool!);
      expect(affixes.length, item.category).toBeGreaterThan(0);
      expect(affixes.filter(({ family }) => !family)).toEqual([]);
    }
  });
});
