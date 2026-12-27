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
import { weakBaseOf } from "@/web/profit-craft/base-rank";
import {
  ENHANCEMENT_REFS,
  ESSENCE_MODS,
  essenceModsFor,
} from "@/web/profit-craft/essence-mods";
import {
  affixesOf,
  chooseMagicTarget,
  chooseTarget,
  keepersOf,
} from "@/web/profit-craft/goals";
import { materialsFor } from "@/web/profit-craft/materials";
import { modPoolOf } from "@/web/profit-craft/mod-pools";
import { PERFECT_ESSENCES } from "@/web/profit-craft/perfect-essences";
import { findRoute } from "@/web/profit-craft/plan";
import { useProfitCraft } from "@/web/profit-craft/profit-craft";
import {
  basesFor,
  isAsGoodAs,
  RECIPE_KINDS,
  whiteBase,
} from "@/web/profit-craft/recipe-bases";
import { magicSalesOf, rungsOf, salesOf } from "@/web/profit-craft/sales";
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
const ARMOUR = `{ Prefix Modifier "Impenetrable" (Tier: 1) — Defences }
105(101-110)% increased Armour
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
      { wmType: "profit-craft" },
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

describe("a chest with only a top defence modifier", () => {
  const CHEST = `Item Class: Body Armours
Rarity: Magic
Phantasm's Sleek Jacket
--------
Evasion Rating: 508
Energy Shield: 156
--------
Item Level: 82
--------
{ Prefix Modifier "Phantasm's" (Tier: 1) — Defences }
105(101-110)% increased Evasion and Energy Shield
`;
  // In exalted, as of 2026-12-27
  const MARKET = {
    "Orb of Transmutation": 0.1,
    "Greater Orb of Transmutation": 0.3,
    "Perfect Orb of Transmutation": 21.6,
    "Orb of Augmentation": 0.26,
    "Greater Orb of Augmentation": 0.46,
    "Perfect Orb of Augmentation": 77,
    "Regal Orb": 1,
    "Greater Regal Orb": 2.6,
    "Perfect Regal Orb": 22.7,
    "Exalted Orb": 1,
    "Greater Exalted Orb": 5.6,
    "Perfect Exalted Orb": 757,
    "Orb of Annulment": 138,
    "Preserved Rib": 5.6,
    "Omen of Sinistral Exaltation": 14.6,
    "Omen of Dextral Exaltation": 9,
    "Greater Essence of Insulation": 0.6,
    "Chaos Orb": 15,
    "Greater Chaos Orb": 43.5,
    "Fracturing Orb": 983,
    "Ancient Rib": 689,
    "Omen of Abyssal Echoes": 862,
    "Omen of Sinistral Necromancy": 141,
    "Incurable Hide": 118,
  };

  /** Item text from a player */
  const CLANDESTINE = `Item Class: Body Armours
Rarity: Magic
Banshee's Clandestine Jacket
--------
Evasion Rating: 353 (augmented)
Energy Shield: 113 (augmented)
--------
Requires: Level 60, 48 Dex, 48 Int
--------
Sockets: S 
--------
Item Level: 79
--------
{ Prefix Modifier "Banshee's" (Tier: 1) — Evasion, Energy Shield }
+145(142-161) to Evasion Rating
+48(43-48) to maximum Energy Shield
`;

  async function routeFor(
    size: number,
    depth: number,
    sold: number[],
    { text = CHEST, perfectOrbs = false } = {},
  ) {
    const divine = 376.6;
    for (const [name, exalted] of Object.entries(MARKET)) {
      prices.set(name, exalted / divine);
    }
    const item = parse(text);
    const pool = (await modPoolOf(item))!;
    const { goals, start } = chooseTarget(item, pool, { size, depth, priceOf });
    const rungs = rungsOf(goals).map((rung, i) => ({
      ...rung,
      price: sold[i],
    }));
    const route = findRoute({
      category: item.category!,
      itemLevel: item.itemLevel!,
      pool,
      goals,
      start,
      basePrice: 0.1,
      perfectOrbs,
      sales: salesOf(goals, rungs),
      effort: { step: 0.005, base: 0.1 },
      prices: Object.fromEntries(prices),
    })!;
    return { goals, route };
  }

  it("fills the open suffix with a Perfect Augmentation first", async () => {
    const { goals, route } = await routeFor(6, 1, [1, 5, 25, 120]);
    expect(goals.map(({ side }) => side).sort()).toEqual([
      "prefix",
      "prefix",
      "prefix",
      "suffix",
      "suffix",
      "suffix",
    ]);
    for (const { side, families } of goals) {
      const refs = families.flatMap(({ refs }) => refs).join();
      expect(refs).toMatch(side === "prefix" ? /Evasion/ : /Resistance/);
    }
    expect(route.steps[0].action.materials).toEqual([
      { name: "Perfect Orb of Augmentation", count: 1 },
    ]);
    expect(route.steps[1].action.kind).toBe("regal");
  });

  it("uses a Perfect Augmentation on a high end item if it pays off", async () => {
    const options = { text: CLANDESTINE, perfectOrbs: true };
    const firstOf = async (sold: number[]) => {
      const { route } = await routeFor(6, 1, sold, options);
      const [{ action }] = route.steps;
      return { orb: action.materials[0].name, other: route.otherOrb };
    };

    const good = await firstOf([0.6, 3, 15, 72]);
    expect(good.orb).toBe("Perfect Orb of Augmentation");

    // Tells why it's not the one that everybody uses
    const poor = await firstOf([0.1, 0.5, 2.5, 12]);
    expect(poor.orb).not.toMatch(/^Perfect/);
    expect(poor.other!.name).toBe("Perfect Orb of Augmentation");
    expect(poor.other!.chance).toBeGreaterThan(0.3);
    expect(poor.other!.gain).toBeLessThan(0);
  }, 30_000);

  it("warns when the base is not one of the two best", () => {
    const weak = weakBaseOf(parse(CLANDESTINE))!;
    expect(weak.better).toEqual(["Assassin Garb", "Austere Garb"]);
    expect(weak.behind).toBeCloseTo(0.27);

    const onBase = (refName: string) =>
      weakBaseOf(whiteBase({ refName })!)?.better ?? null;
    expect(weakBaseOf(parse(CHEST))).toBeUndefined();
    expect(onBase("Assassin Garb")).toBeNull();
    expect(onBase("Vaal Wraps")).toBeNull();
    expect(onBase("Elegant Wraps")).toEqual(["Secured Wraps", "Vaal Wraps"]);
    expect(onBase("Gold Ring")).toBeNull();
    for (const { refName } of basesFor("rare")) {
      expect(onBase(refName), refName).toBeNull();
    }
  });

  it("goes on with an essence when cheap modifiers are enough", async () => {
    const { route } = await routeFor(4, 3, [0.3, 1]);
    expect(route.steps.slice(0, 2).map(({ action }) => action.kind)).toEqual([
      "augment",
      "greater-essence",
    ]);
  });
});

describe("magic bases", () => {
  const sides = (goals: Array<{ side: string }>) => goals.map((g) => g.side);

  it("have only the best tier of the most wanted modifiers", async () => {
    const amulet = whiteBase({ refName: "Gold Amulet" })!;
    const { goals } = chooseMagicTarget(amulet, (await modPoolOf(amulet))!);
    expect(sides(goals)).toEqual([
      "prefix",
      "prefix",
      "prefix",
      "suffix",
      "suffix",
      "suffix",
    ]);
    const refs = goals.map(({ families }) => families[0].refs.join());
    expect(refs.join()).toMatch(/Spirit/);
    expect(refs.join()).toMatch(/Level of all/);
  });

  it("sell for more with a prefix and a suffix", async () => {
    const amulet = whiteBase({ refName: "Gold Amulet" })!;
    const { goals } = chooseMagicTarget(amulet, (await modPoolOf(amulet))!);
    const singles = [4, 2, undefined, 6, 1, 1].map((price, idx) => ({
      hits: 1 << idx,
      price,
    }));
    const sales = magicSalesOf(goals, [
      ...singles,
      { hits: 0b001001, price: 30 },
    ]);
    expect(sales[0]).toBe(0);
    expect(sales[0b000001]).toBe(4);
    expect(sales[0b001001]).toBeCloseTo(30);
    // Three times the sum, same as for the best pair
    expect(sales[0b010010]).toBeCloseTo(9);
    // One that nobody buys adds nothing
    expect(sales[0b001100]).toBe(6);
  });

  it("can be Exceptional, and those don't follow recipes for them if they aren't", () => {
    const refName = "Sleek Jacket";
    const plain = whiteBase({ refName })!;
    const sockets = whiteBase({ refName, exceptional: "sockets" })!;
    const quality = whiteBase({ refName, exceptional: "quality" })!;
    expect(sockets.augmentSockets).toMatchObject({ normal: 2, current: 3 });
    expect(quality.quality).toBeGreaterThan(20);

    expect(isAsGoodAs(sockets, plain)).toBe(true);
    expect(isAsGoodAs(plain, sockets)).toBe(false);
    expect(isAsGoodAs(plain, quality)).toBe(false);
    expect(isAsGoodAs(sockets, quality)).toBe(false);
  });
});

describe("prices of unfinished items", () => {
  it("are lower for less wanted modifiers", async () => {
    const item = parse(boots("Normal", ""));
    const pool = (await modPoolOf(item))!;
    const { goals } = chooseTarget(item, pool, { size: 6, depth: 1, priceOf });
    const rungs = rungsOf(goals);
    expect(rungs).toHaveLength(4);
    const sales = salesOf(
      goals,
      rungs.map((rung, i) => ({ ...rung, price: 10 ** i })),
    );
    expect(sales[0]).toBe(0);
    expect(rungs.map(({ hits }) => sales[hits])).toEqual([1, 10, 100, 1000]);
    // Nobody buys boots without speed
    const speed = 1 << goals.findIndex(({ weight }) => weight === 95);
    expect(sales[speed]).toBe(0);
    expect(sales[63 & ~speed]).toBe(0);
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
    expect(plans.map(({ strategy }) => strategy)).toEqual([
      "cheap",
      "high_end",
    ]);
    for (const { cost, revenue, profit, route, rungs } of plans) {
      expect(rungs.every(({ price }) => price === 50)).toBe(true);
      expect(revenue).toBeLessThanOrEqual(50);
      expect(cost).toBe(route!.cost);
      expect(profit).toBeCloseTo(revenue! - cost! - 0.1);
      const chances = route!.results.map(({ chance }) => chance);
      expect(chances.reduce((a, b) => a + b, 0)).toBeCloseTo(1);
      expect(route!.chanceOfProfit).toBeGreaterThan(0.5);
    }
    expect(plans.at(-1)!.route!.steps.length).toBeGreaterThan(2);
    // It already has one of the two best tiers
    expect(plans[selected].strategy).toBe("high_end");
  });

  it("follows the item without new searches", async () => {
    mockPrices(10, 5000);
    await checkItem(MAGIC_BOOTS);
    selectPlan(0);
    const { goals, reached } = advice.value!.plans[0];
    expect(reached.filter(Boolean)).toHaveLength(2);
    vi.mocked(autoPriceItem).mockClear();

    await checkItem(boots("Rare", SPEED + FIRE + ARMOUR + JUNK));
    expect(autoPriceItem).not.toHaveBeenCalled();
    expect(advice.value!.isFollowUp).toBe(true);
    expect(advice.value!.plans).toHaveLength(1);
    expect(advice.value!.plans[0].goals).toBe(goals);
    expect(advice.value!.plans[0].reached.filter(Boolean)).toHaveLength(3);

    await planAnew();
    expect(autoPriceItem).toHaveBeenCalled();
    expect(advice.value!.isFollowUp).toBe(false);
  });

  it("turns white bases into magic ones to sell", async () => {
    const { recipes, findRecipes, selectRecipe } = useProfitCraft();
    vi.mocked(autoPriceItem).mockImplementation(async (item) => {
      if (item.info.refName !== "Gold Amulet") return quote(null);
      if (item.rarity === "Normal") return quote(1);
      return quote(item.newMods.length > 1 ? 900 : 100);
    });
    vi.stubGlobal("localStorage", { setItem: vi.fn(), getItem: vi.fn() });
    await findRecipes(["magic"]);
    expect(recipes.value).toHaveLength(1);
    const [recipe] = recipes.value;
    expect(recipe).toMatchObject({
      refName: "Gold Amulet",
      plan: { strategy: "magic" },
    });
    for (const [item, opts] of vi.mocked(autoPriceItem).mock.calls) {
      expect(item.rarity).not.toBe("Rare");
      expect(opts).toMatchObject({ asBase: true });
    }
    const kinds = recipe.plan.route!.steps.map(({ action }) => action.kind);
    expect(kinds[0]).toBe("transmute");
    expect(["transmute", "augment", "annul"]).toEqual(
      expect.arrayContaining(kinds),
    );

    selectRecipe(recipe);
    vi.mocked(autoPriceItem).mockClear();
    await checkItem(`Item Class: Amulets
Rarity: Normal
Gold Amulet
--------
Item Level: 83
`);
    expect(advice.value).toMatchObject({ state: "done", isFollowUp: true });
    expect(autoPriceItem).not.toHaveBeenCalled();
  });

  it("doesn't waste searches on a base that nobody wants", async () => {
    vi.mocked(autoPriceItem).mockResolvedValue(quote(1));
    vi.stubGlobal("localStorage", { setItem: vi.fn(), getItem: vi.fn() });
    const { recipes, findRecipes } = useProfitCraft();
    await findRecipes(["magic"]);
    expect(recipes.value).toEqual([]);
    // The base, the best prefix, the best suffix and both together
    expect(vi.mocked(autoPriceItem).mock.calls.length).toBeLessThanOrEqual(
      3 * basesFor("magic").length,
    );
  });

  it("shows the plan even if the result can't be priced", async () => {
    mockPrices(null, null);
    await checkItem(MAGIC_BOOTS);
    expect(advice.value).toMatchObject({ state: "done", ownValue: 0 });
    expect(advice.value!.plans[0].route!.steps.length).toBeGreaterThan(0);
    expect(advice.value!.plans[0].profit).toBeUndefined();
  }, 30_000);

  it("finds recipes and follows one for every base", async () => {
    const { recipes, findRecipes, selectRecipe, isSearching } =
      useProfitCraft();
    vi.mocked(autoPriceItem).mockImplementation(async (item) => {
      if (item.info.refName !== "Tasalian Greaves") return quote(null);
      return quote(item.rarity === "Normal" ? 1 : 5000);
    });
    vi.stubGlobal("localStorage", { setItem: vi.fn(), getItem: vi.fn() });
    await findRecipes(["rare"]);
    expect(localStorage.setItem).toHaveBeenCalled();
    expect(isSearching.value).toBe(false);
    expect(recipes.value.map(({ refName }) => refName)).toEqual([
      "Tasalian Greaves",
      "Tasalian Greaves",
    ]);
    const [first, second] = recipes.value;
    expect(first.plan.profit).toBeGreaterThanOrEqual(second.plan.profit!);
    expect(first.plan.route!.steps[0].action.kind).toBe("transmute");

    selectRecipe(first);
    vi.mocked(autoPriceItem).mockClear();
    const base = boots("Normal", "").replace(
      "Stacked Sabatons",
      "Tasalian Greaves",
    );
    // One after another
    for (let i = 0; i < 2; ++i) {
      await checkItem(base);
      expect(advice.value!.isFollowUp).toBe(true);
      expect(advice.value!.plans[0].goals).toBe(first.plan.goals);
    }
    expect(autoPriceItem).not.toHaveBeenCalled();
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
  it("has modifiers for every base of a recipe", async () => {
    for (const base of RECIPE_KINDS.flatMap(basesFor)) {
      const item = whiteBase(base);
      expect(item, base.refName).toBeTruthy();
      expect(await modPoolOf(item!), base.refName).toBeTruthy();
    }
  });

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
