import { beforeEach, describe, expect, it } from "vitest";
import { setupTests } from "@specs/vitest.setup";
import { createTestCreateOptions } from "@specs/helper";
import { init } from "@/assets/data";
import { parseClipboard } from "@/parser";
import { createPresets } from "@/web/price-check/filters/create-presets";
import {
  ArmourHighValueRareItem,
  HighDamageRareItem,
  NewExplicitTypeDefinitions,
  RareItem,
  UniqueItem,
  WandRareItem,
} from "@specs/Parser/items";

function rare(itemClass: string, base: string, mods: string[]) {
  return `Item Class: ${itemClass}
Rarity: Rare
Doom Loop
${base}
--------
Item Level: 81
--------
${mods.join("\n")}
`;
}

function selected(rawText: string, opts: { autoSelectStats?: boolean } = {}) {
  const item = parseClipboard(rawText)._unsafeUnwrap();
  const { presets } = createPresets(item, {
    ...createTestCreateOptions(),
    autoSelectStats: true,
    ...opts,
  });
  return presets[0].stats
    .filter((s) => !s.disabled && !s.not)
    .map((s) => s.statRef)
    .sort();
}

describe("selectDesirableStats", () => {
  beforeEach(async () => {
    setupTests();
    await init("en");
  });

  it("prefers movement speed, life and resistances on boots", () => {
    expect(
      selected(
        rare("Boots", "Rawhide Boots", [
          '{ Prefix Modifier "Hellion\'s" (Tier: 1) — Speed }',
          "35% increased Movement Speed",
          '{ Prefix Modifier "Robust" (Tier: 3) — Life }',
          "+95(85-99) to maximum Life",
          '{ Suffix Modifier "of the Penguin" (Tier: 2) — Elemental, Cold, Resistance }',
          "+38(36-40)% to Cold Resistance",
          '{ Suffix Modifier "of the Salamander" (Tier: 3) — Elemental, Fire, Resistance }',
          "+32(31-35)% to Fire Resistance",
          '{ Suffix Modifier "of the Wrestler" (Tier: 7) — Attribute }',
          "+12(9-12) to Strength",
        ]),
      ),
    ).toEqual([
      "#% increased Movement Speed",
      "#% total Elemental Resistance",
      "+# total maximum Life",
    ]);
  });

  it("skips caster stats when the rest is for attacks", () => {
    const stats = selected(
      rare("Rings", "Sapphire Ring", [
        '{ Prefix Modifier "x" (Tier: 1) — Damage, Physical, Attack }',
        "Adds 12(10-14) to 20(18-22) Physical Damage to Attacks",
        '{ Prefix Modifier "x" (Tier: 2) — Damage, Lightning, Attack }',
        "Adds 2(1-3) to 50(45-55) Lightning damage to Attacks",
        '{ Suffix Modifier "of x" (Tier: 1) — Caster, Speed }',
        "18(17-20)% increased Cast Speed",
      ]),
    );
    expect(stats).toEqual([
      "Adds # to # Lightning damage to Attacks",
      "Adds # to # Physical Damage to Attacks",
    ]);
  });

  it("skips attack stats when the rest is for spells", () => {
    const stats = selected(
      rare("Rings", "Sapphire Ring", [
        '{ Prefix Modifier "x" (Tier: 1) — Damage, Elemental, Cold }',
        "28(27-30)% increased Cold Damage",
        '{ Prefix Modifier "x" (Tier: 1) — Damage, Fire, Attack }',
        "Adds 25(20-28) to 40(35-42) Fire damage to Attacks",
        '{ Suffix Modifier "of x" (Tier: 1) — Caster, Speed }',
        "18(17-20)% increased Cast Speed",
      ]),
    );
    expect(stats).toEqual([
      "#% increased Cast Speed",
      "#% increased Cold Damage",
    ]);
  });

  it("doesn't mix damage types on a caster weapon", () => {
    expect(selected(WandRareItem.rawText)).not.toContain(
      "#% increased Chaos Damage",
    );
  });

  it("finds the value that defaults miss on an amulet", () => {
    const stats = selected(NewExplicitTypeDefinitions.rawText);
    expect(stats).toContain("# to Level of all Spell Skills");
    expect(stats).toContain("# to Spirit");
    expect(stats.length).toBeLessThanOrEqual(5);
  });

  it("uses a single DPS filter on weapons", () => {
    expect(selected(RareItem.rawText)).toEqual(["Total DPS: #"]);
    expect(selected(HighDamageRareItem.rawText)).toEqual([
      "# to Level of all Projectile Skills",
      "Physical DPS: #",
    ]);
  });

  it("uses defences on an armour without other good stats", () => {
    expect(selected(ArmourHighValueRareItem.rawText)).toEqual(["Armour: #"]);
  });

  it("changes nothing when turned off or for uniques", () => {
    expect(
      selected(HighDamageRareItem.rawText, { autoSelectStats: false }),
    ).toEqual(["Physical DPS: #"]);
    expect(selected(UniqueItem.rawText)).toEqual(
      selected(UniqueItem.rawText, { autoSelectStats: false }),
    );
  });
});
