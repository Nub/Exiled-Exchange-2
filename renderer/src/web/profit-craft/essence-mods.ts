import { ItemCategory, ParsedItem } from "@/parser";
import {
  ACCESSORY,
  ARMOUR,
  MARTIAL_WEAPON,
  WEAPON_ONE_HANDED_MELEE,
  WEAPON_TWO_HANDED_MELEE,
} from "@/parser/meta";

export type RollRange = [min: number, max: number];

export interface EssenceMod {
  essence: string;
  categories: Set<ItemCategory>;
  ref: string;
  rolls: RollRange[];
  /** Item level of the modifier */
  level: number;
}

const { Wand, Staff, Focus, Sceptre, Bow, Crossbow, Trap, Quiver } =
  ItemCategory;
const { Amulet, Ring, Belt, Boots, Gloves, Helmet, BodyArmour } = ItemCategory;

const JEWELLERY = [Amulet, Ring];
const RESISTANCE = new Set([...ARMOUR, ...ACCESSORY]);
const ONE_HANDED = new Set([...WEAPON_ONE_HANDED_MELEE, Bow]);
const TWO_HANDED = new Set([...WEAPON_TWO_HANDED_MELEE, Trap, Crossbow]);
const RANGED = new Set([Bow, Crossbow]);
const MELEE = new Set([...WEAPON_ONE_HANDED_MELEE, ...WEAPON_TWO_HANDED_MELEE]);
const SHIELDS = [
  ItemCategory.Buckler,
  ItemCategory.TowerShield,
  ItemCategory.Targe,
  ItemCategory.CrestShield,
];

// Level that covers essences for which the modifier level is not known
const HIGHEST_LEVEL = 60;

function mod(
  essence: string,
  categories: Iterable<ItemCategory>,
  ref: string,
  rolls: RollRange[],
  level = HIGHEST_LEVEL,
): EssenceMod {
  return {
    essence: `Greater Essence of ${essence}`,
    categories: new Set(categories),
    ref,
    rolls,
    level,
  };
}

/**
 * Modifiers guaranteed by Greater Essences as of 1.0. Not included is
 * the Infinite, because it adds one of three attributes at random.
 */
export const ESSENCE_MODS: EssenceMod[] = [
  mod(
    "the Body",
    [Belt, BodyArmour, Helmet, ...SHIELDS],
    "# to maximum Life",
    [[120, 139]],
    54,
  ),
  mod(
    "the Body",
    [Amulet, Boots, Gloves],
    "# to maximum Life",
    [[100, 119]],
    46,
  ),
  mod(
    "the Mind",
    [Belt, Boots, Gloves, Helmet],
    "# to maximum Mana",
    [[80, 89]],
    46,
  ),
  mod("the Mind", JEWELLERY, "# to maximum Mana", [[90, 104]], 54),
  mod("Abrasion", ONE_HANDED, "Adds # to # Physical Damage", [
    [16, 24],
    [28, 42],
  ]),
  mod("Abrasion", TWO_HANDED, "Adds # to # Physical Damage", [
    [21, 32],
    [36, 54],
  ]),
  mod("Flames", ONE_HANDED, "Adds # to # Fire Damage", [
    [35, 44],
    [56, 71],
  ]),
  mod("Flames", TWO_HANDED, "Adds # to # Fire Damage", [
    [51, 64],
    [77, 98],
  ]),
  mod("Ice", ONE_HANDED, "Adds # to # Cold Damage", [
    [31, 38],
    [47, 59],
  ]),
  mod("Ice", TWO_HANDED, "Adds # to # Cold Damage", [
    [42, 53],
    [64, 81],
  ]),
  mod("Electricity", ONE_HANDED, "Adds # to # Lightning Damage", [
    [1, 6],
    [85, 107],
  ]),
  mod("Electricity", TWO_HANDED, "Adds # to # Lightning Damage", [
    [1, 8],
    [117, 149],
  ]),
  mod("Ruin", RESISTANCE, "#% to Chaos Resistance", [[16, 19]], 56),
  mod("Insulation", RESISTANCE, "#% to Fire Resistance", [[31, 35]]),
  mod("Thawing", RESISTANCE, "#% to Cold Resistance", [[31, 35]]),
  mod("Grounding", RESISTANCE, "#% to Lightning Resistance", [[31, 35]]),
  mod("Battle", [...MARTIAL_WEAPON, Gloves, Quiver], "# to Accuracy Rating", [
    [237, 346],
  ]),
  mod("Sorcery", [Wand], "#% more Spell Damage", [[42, 46]]),
  mod("Sorcery", [Focus], "#% more Spell Damage", [[18, 19]], 40),
  mod("Sorcery", [Staff], "#% more Spell Damage", [[67, 76]]),
  mod("Haste", MELEE, "#% increased Attack Speed", [[23, 25]]),
  mod("Haste", RANGED, "#% increased Attack Speed", [[14, 16]], 30),
  mod(
    "Seeking",
    MARTIAL_WEAPON,
    "#% increased Critical Hit Chance",
    [[37, 46]],
    44,
  ),
  mod(
    "Seeking",
    [Focus, Wand],
    "#% increased Critical Hit Chance for Spells",
    [[47, 53]],
    41,
  ),
  mod(
    "Seeking",
    [Staff],
    "#% increased Critical Hit Chance for Spells",
    [[70, 79]],
    41,
  ),
  mod("Alacrity", [Focus, Wand], "#% increased Cast Speed", [[22, 24]]),
  mod("Alacrity", [Staff], "#% increased Cast Speed", [[34, 37]]),
  mod(
    "Opulence",
    [Boots, Gloves, Helmet, ...JEWELLERY],
    "#% increased Rarity of Items found",
    [[15, 18]],
    40,
  ),
  mod(
    "Command",
    [Sceptre],
    "Allies in your Presence deal #% increased Damage",
    [[75, 89]],
  ),
];

export const ENHANCEMENT_ROLL: RollRange = [68, 79];
/** Stat of the Essence of Enhancement depends on defences of the base */
export const ENHANCEMENT_REFS: Record<string, string> = {
  "AR": "#% increased Armour",
  "EV": "#% increased Evasion Rating",
  "ES": "#% increased Energy Shield",
  "AR+EV": "#% increased Armour and Evasion",
  "AR+ES": "#% increased Armour and Energy Shield",
  "EV+ES": "#% increased Evasion and Energy Shield",
};
export const enhancementMod = (
  category: ItemCategory,
  ref: string,
): EssenceMod => mod("Enhancement", [category], ref, [ENHANCEMENT_ROLL]);

/** Greater Essences that can be used on this base */
export function essenceModsFor(item: ParsedItem): EssenceMod[] {
  const { category, itemLevel = 0 } = item;
  if (!category) return [];

  const mods = ESSENCE_MODS.filter((mod) => mod.categories.has(category));
  const defences = [
    item.armourAR && "AR",
    item.armourEV && "EV",
    item.armourES && "ES",
  ].filter(Boolean);
  const enhancement = ENHANCEMENT_REFS[defences.join("+")];
  if (enhancement) mods.push(enhancementMod(category, enhancement));
  return mods.filter((mod) => itemLevel >= mod.level);
}
