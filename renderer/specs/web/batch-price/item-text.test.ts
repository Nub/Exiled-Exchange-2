import fs from "fs";
import path from "path";
import { beforeEach, describe, expect, it } from "vitest";
import { setupTests } from "@specs/vitest.setup";
import { init } from "@/assets/data";
import { ItemCategory, ItemRarity, parseClipboard } from "@/parser";
import { ModifierType } from "@/parser/modifiers";
import { TradeItem, tradeItemToText } from "@/web/batch-price/item-text";

function load(file: string): TradeItem[] {
  const json = JSON.parse(
    fs.readFileSync(path.resolve(__dirname, "../../docs", file), "utf8"),
  );
  const items: TradeItem[] = [];
  (function collect(value: unknown) {
    if (!value || typeof value !== "object") return;
    if ("item" in value && "listing" in value) {
      items.push(value.item as TradeItem);
    } else {
      Object.values(value).forEach(collect);
    }
  })(json);
  return items;
}

const items = [...load("fetchResponses.json"), ...load("fetchResponses2.json")];

function parse(typeLine: string) {
  const item = items.find((item) => item.typeLine === typeLine)!;
  return parseClipboard(tradeItemToText(item))._unsafeUnwrap();
}

describe("tradeItemToText", () => {
  beforeEach(async () => {
    setupTests();
    await init("en");
  });

  it("parses every listing without unknown modifiers", () => {
    expect(items.length).toBe(23);
    const failed = items.flatMap((item) => {
      const parsed = parseClipboard(tradeItemToText(item));
      if (parsed.isErr()) return [`${item.typeLine}: ${parsed.error}`];
      return parsed.value.unknownModifiers.map(
        (mod) => `${item.typeLine}: ${mod.text}`,
      );
    });
    // these are missing in stats data, not in the text
    expect(failed).toEqual([
      "Fortified Vase Relic of Dignity: Monsters deal 7% reduced Damage",
      "Precursor Tablet: 34(25-40)% increased Gold found in Map",
      "Trarthan Cannon: Grenade Skills have +1 Cooldown Use",
    ]);
  });

  it("keeps weapon properties and modifier details", () => {
    const item = parse("Trarthan Cannon");
    expect(item.rarity).toBe(ItemRarity.Rare);
    expect(item.category).toBe(ItemCategory.Crossbow);
    expect(item.itemLevel).toBe(82);
    expect(item.quality).toBe(20);
    expect(item.isCorrupted).toEqual({});
    expect(item.isFractured).toBe(true);
    expect(item.weaponPHYSICAL).toBe(157);
    expect(item.weaponELEMENTAL).toBe(212);
    expect(item.augmentSockets?.current).toBe(2);
    expect(item.requires).toEqual({ level: 65, str: 74, dex: 40, int: 0 });

    const fire = item.newMods.find((mod) => mod.info.name === "Cremating")!;
    expect(fire.info).toMatchObject({
      type: ModifierType.Fractured,
      generation: "prefix",
      tier: 2,
    });
    const hybrid = item.newMods.find((mod) => mod.info.name === "of Radiance")!;
    expect(hybrid.stats.length).toBe(2);
    expect(hybrid.stats[0].roll).toMatchObject({ value: 47, min: 41, max: 60 });
  });

  it("recognizes unrevealed modifiers", () => {
    expect(parse("Swiftstalker Coat").isVeiled).toBe(true);
  });

  it("keeps waystone properties", () => {
    const item = parse("Waystone (Tier 16)");
    expect(item.mapTier).toBe(16);
    expect(item.mapPackSize).toBe(19);
    expect(item.mapDropChance).toBe(95);
  });

  it("keeps trial properties", () => {
    expect(parse("Vaal Inscribed Ultimatum of Hexing").trials).toEqual({
      numberOfTrials: 10,
      ultimatumHint: "Cowardly",
    });
  });

  it("uses localized tier", async () => {
    await init("de");
    const text = tradeItemToText(items[0]);
    expect(text).toContain('"Collector\'s" (Level: 2) }');
  });
});
