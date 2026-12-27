import { beforeEach, describe, expect, it, vi } from "vitest";
import { ref } from "vue";
import { setupTests } from "@specs/vitest.setup";
import { MagicItem, RareItem, UnidentifiedTier } from "@specs/Parser/items";
import { init, ITEM_BY_REF, STAT_BY_REF_V2 } from "@/assets/data";
import { parseClipboard, ParsedItem } from "@/parser";
import type { Widget } from "@/web/overlay/widgets";
import {
  autoPriceItem,
  NotePrice,
  PriceQuote,
} from "@/web/price-check/auto-price";
import {
  applyEssence,
  essenceCandidates,
  essenceModsFor,
  whyNotCraftable,
} from "@/web/profit-craft/essence-craft";
import {
  ENHANCEMENT_REFS,
  ESSENCE_MODS,
} from "@/web/profit-craft/essence-mods";
import { useProfitCraft } from "@/web/profit-craft/profit-craft";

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

const BOOTS = `Item Class: Boots
Rarity: Magic
Cheetah's Stacked Sabatons of the Drake
--------
Armour: 200
--------
Requires: Level 65, 100 Str
--------
Item Level: 82
--------
{ Prefix Modifier "Cheetah's" (Tier: 2) — Speed }
30% increased Movement Speed
{ Suffix Modifier "of the Drake" (Tier: 3) — Elemental, Fire, Resistance }
+33(31-35)% to Fire Resistance
`;
const parse = (text: string) => parseClipboard(text)._unsafeUnwrap();

const MAUL = MagicItem.rawText.replace("Item Level: 32", "Item Level: 82");

function modOf(item: ParsedItem, essence: string) {
  return essenceModsFor(item).find(
    (mod) => mod.essence === `Greater Essence of ${essence}`,
  )!;
}

function rollOf(item: ParsedItem, statRef: string) {
  return item.statsByType.find(({ stat }) => stat.ref === statRef)?.sources[0]
    .contributes;
}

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

describe("essence data", () => {
  it("refers to existing essences and stats", () => {
    for (const mod of ESSENCE_MODS) {
      expect(ITEM_BY_REF("ITEM", mod.essence), mod.essence).toBeTruthy();
      expect(STAT_BY_REF_V2(mod.ref), mod.ref).toBeTruthy();
      expect(mod.ref.match(/#/g)).toHaveLength(mod.rolls.length);
    }
    for (const statRef of Object.values(ENHANCEMENT_REFS)) {
      expect(STAT_BY_REF_V2(statRef), statRef).toBeTruthy();
    }
  });
});

describe("essenceModsFor", () => {
  it("skips modifiers the item already has", () => {
    const names = essenceModsFor(parse(BOOTS)).map((mod) => mod.essence);
    expect(names).toContain("Greater Essence of the Body");
    expect(names).toContain("Greater Essence of Thawing");
    expect(names).toContain("Greater Essence of Enhancement");
    expect(names).not.toContain("Greater Essence of Insulation");
    expect(names).not.toContain("Greater Essence of Haste");
  });

  it("skips modifiers above the item level", () => {
    const low = parse(BOOTS.replace("Item Level: 82", "Item Level: 50"));
    const names = essenceModsFor(low).map((mod) => mod.essence);
    expect(names).toEqual([
      "Greater Essence of the Body",
      "Greater Essence of the Mind",
      "Greater Essence of Opulence",
    ]);
  });
});

describe("applyEssence", () => {
  it("adds the modifier and makes the item rare", () => {
    const item = parse(BOOTS);
    const result = applyEssence(item, modOf(item, "the Body"));
    expect(result.rarity).toBe("Rare");
    expect(rollOf(result, "# to maximum Life")).toMatchObject({
      value: 109,
      min: 100,
      max: 119,
    });
    expect(result.unknownModifiers).toEqual(item.unknownModifiers);
    // the original is not changed
    expect(item.rarity).toBe("Magic");
    expect(rollOf(item, "# to maximum Life")).toBeUndefined();
  });

  it("uses defences of the base for Enhancement", () => {
    const item = parse(BOOTS);
    const result = applyEssence(item, modOf(item, "Enhancement"));
    expect(rollOf(result, "#% increased Armour")!.value).toBe(73);
    expect(result.armourAR).toBeCloseTo(200 * 1.73);
  });

  it("recalculates damage of a weapon", () => {
    const item = parse(MAUL);
    const fire = applyEssence(item, modOf(item, "Flames"));
    expect(fire.weaponELEMENTAL).toBeCloseTo(25.5 + (57 + 87) / 2);
    expect(fire.weaponPHYSICAL).toBeCloseTo(53.5);

    const physical = applyEssence(item, modOf(item, "Abrasion"));
    expect(physical.weaponPHYSICAL).toBeCloseTo(53.5 + (26 + 45) / 2);

    const speed = applyEssence(item, modOf(item, "Haste"));
    expect(speed.weaponAS).toBeCloseTo(1.2 * 1.24);
  });

  it("is understood by the parser for every essence", () => {
    const base = parse(BOOTS);
    for (const mod of ESSENCE_MODS) {
      for (const category of mod.categories) {
        const item: ParsedItem = {
          ...base,
          category,
          newMods: [],
          statsByType: [],
        };
        const result = applyEssence(item, mod);
        const label = `${mod.essence} on ${category}`;
        expect(result.unknownModifiers, label).toEqual([]);
        const [{ stat }] = result.newMods[0].stats;
        expect(stat.ref, label).toBe(mod.ref);
        expect(stat.trade.ids.explicit, label).toBeTruthy();
      }
    }
  });
});

describe("whyNotCraftable", () => {
  it("accepts only identified magic items", () => {
    expect(whyNotCraftable(parse(BOOTS))).toBeUndefined();
    expect(whyNotCraftable(parse(RareItem.rawText))).toBe("not_magic");
    expect(whyNotCraftable(parse(UnidentifiedTier.rawText))).toBe(
      "unidentified",
    );
    expect(whyNotCraftable(parse(`${BOOTS}--------\nCorrupted\n`))).toBe(
      "not_modifiable",
    );
  });
});

describe("essenceCandidates", () => {
  it("skips essences without a price or demand", () => {
    prices.set("Greater Essence of Thawing", 1);
    prices.set("Greater Essence of the Body", 1);
    // not among the stats that boots with movement speed are searched by
    prices.set("Greater Essence of the Mind", 1);
    const names = essenceCandidates(parse(BOOTS), "Standard", (name) =>
      prices.has(name) ? { value: prices.get(name)! } : undefined,
    ).map((candidate) => candidate.essence);
    expect(names.sort()).toEqual([
      "Greater Essence of Thawing",
      "Greater Essence of the Body",
    ]);
  });

  it("prefers damage on weapons", () => {
    const names = essenceCandidates(parse(MAUL), "Standard", () => ({
      value: 1,
    })).map((candidate) => candidate.essence);
    expect(names).toEqual([
      "Greater Essence of Flames",
      "Greater Essence of Ice",
      "Greater Essence of Abrasion",
      "Greater Essence of Haste",
      "Greater Essence of Seeking",
    ]);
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
  const { advice, checkItem, stop } = useProfitCraft();
  const LIFE = "# to maximum Life";
  const COLD = "#% to Cold Resistance";

  /** Amounts by the added stat, `base` is the item without an essence */
  function mockPrices(
    amounts: Record<string, number | null>,
    withStats = true,
  ) {
    const usedStats = withStats
      ? essenceCandidates(parse(BOOTS), "Standard", () => ({
          value: 1,
        })).flatMap((candidate) => candidate.searchedBy)
      : ["other"];
    vi.mocked(autoPriceItem).mockImplementation(async (item) => {
      const added = item.newMods[item.newMods.length - 1].stats[0].stat.ref;
      const amount = amounts[item.rarity === "Magic" ? "base" : added];
      return { ...quote(amount), usedStats };
    });
  }

  beforeEach(() => {
    prices.set("Greater Essence of the Body", 0.05);
    prices.set("Greater Essence of Thawing", 0.05);
  });

  it("subtracts the essence and the value of the item", async () => {
    mockPrices({ base: 10, [LIFE]: 40, [COLD]: 12 });
    await checkItem(BOOTS);

    expect(advice.value).toMatchObject({ state: "done", baseValue: 0.1 });
    const [life, cold] = advice.value!.crafts;
    expect(life.essence).toBe("Greater Essence of the Body");
    expect(life.profit).toBeCloseTo(0.4 - 0.05 - 0.1);
    expect(cold.profit).toBeCloseTo(0.12 - 0.05 - 0.1);
  });

  it("leaves out results that can't be priced", async () => {
    mockPrices({ base: null, [LIFE]: null, [COLD]: 12 });
    await checkItem(BOOTS);
    expect(advice.value).toMatchObject({ state: "done", baseValue: 0 });
    expect(advice.value!.crafts.map((c) => c.essence)).toEqual([
      "Greater Essence of Thawing",
    ]);
  });

  it("leaves out prices found without the added stat", async () => {
    mockPrices({ base: 1, [LIFE]: 40, [COLD]: 40 }, false);
    await checkItem(BOOTS);
    expect(advice.value).toMatchObject({ state: "done", crafts: [] });
  });

  it("explains when it can't help", async () => {
    await checkItem(RareItem.rawText);
    expect(advice.value!.problem).toBe("not_magic");
    prices.clear();
    await checkItem(BOOTS);
    expect(advice.value!.problem).toBe("no_rates");
    expect(autoPriceItem).not.toHaveBeenCalled();
  });

  it("shows an error of the trade site", async () => {
    vi.mocked(autoPriceItem).mockRejectedValueOnce(new Error("Rate limit"));
    await checkItem(BOOTS);
    expect(advice.value).toMatchObject({ state: "done", error: "Rate limit" });
  });

  it("ignores an answer for the previous item", async () => {
    let answer!: (quote: PriceQuote) => void;
    vi.mocked(autoPriceItem).mockReturnValueOnce(
      new Promise((resolve) => (answer = resolve)),
    );
    const first = checkItem(BOOTS);
    await vi.waitFor(() => expect(autoPriceItem).toHaveBeenCalled());
    stop();
    expect(advice.value!.state).toBe("stopped");
    await checkItem(RareItem.rawText);
    answer(quote(99));
    await first;
    expect(advice.value!.problem).toBe("not_magic");
  });
});
