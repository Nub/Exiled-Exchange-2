import { ItemCategory } from "@/parser";
import {
  MARTIAL_WEAPON,
  SHIELD,
  WEAPON_ONE_HANDED_MELEE,
  WEAPON_TWO_HANDED_MELEE,
} from "@/parser/meta";
import type { Side } from "./mod-pools";

/** Essence for a rare item: removes a random modifier and adds this one */
export interface PerfectEssence {
  essence: string;
  categories: Set<ItemCategory>;
  side: Side;
  ref: string;
  rolls: Array<[min: number, max: number]>;
  level: number;
}

const { Bow, Crossbow, Trap, Wand, Staff, Sceptre, Focus } = ItemCategory;
const { Amulet, Ring, Belt, Quiver, Boots, Gloves, Helmet, BodyArmour } =
  ItemCategory;

const ONE_HANDED = [...WEAPON_ONE_HANDED_MELEE, Bow];
const TWO_HANDED = [...WEAPON_TWO_HANDED_MELEE, Trap, Crossbow];
const SHIELDS = [...SHIELD].filter((category) => category !== Focus);

function mod(
  essence: string,
  categories: Iterable<ItemCategory>,
  side: Side,
  ref: string,
  roll: [number, number] | Array<[number, number]>,
  level = 57,
): PerfectEssence {
  return {
    essence,
    categories: new Set(categories),
    side,
    ref,
    rolls: Array.isArray(roll[0])
      ? (roll as Array<[number, number]>)
      : [roll as [number, number]],
    level,
  };
}

const EXTRA_DAMAGE: Array<[essence: string, damage: string]> = [
  ["Abrasion", "Physical"],
  ["Flames", "Fire"],
  ["Ice", "Cold"],
  ["Electricity", "Lightning"],
];

/** As of 1.0 */
// prettier-ignore
export const PERFECT_ESSENCES: PerfectEssence[] = [
  ...EXTRA_DAMAGE.flatMap(([name, damage]) => [
    mod(`Perfect Essence of ${name}`, ONE_HANDED, "prefix", `Gain #% of Damage as Extra ${damage} Damage`, [15, 20]),
    mod(`Perfect Essence of ${name}`, TWO_HANDED, "prefix", `Gain #% of Damage as Extra ${damage} Damage`, [25, 33]),
  ]),
  mod("Perfect Essence of the Body", [BodyArmour], "prefix", "#% increased maximum Life", [8, 10]),
  mod("Perfect Essence of the Mind", [Ring], "prefix", "#% increased maximum Mana", [4, 6]),
  mod("Perfect Essence of Enhancement", [Amulet], "prefix", "#% increased Global Armour, Evasion and Energy Shield", [20, 30]),
  mod("Perfect Essence of Battle", ONE_HANDED, "suffix", "# to Level of all Attack Skills", [2, 2]),
  mod("Perfect Essence of Battle", TWO_HANDED, "suffix", "# to Level of all Attack Skills", [3, 3]),
  mod("Perfect Essence of Sorcery", [Wand], "prefix", "# to Level of all Spell Skills", [2, 2]),
  mod("Perfect Essence of Sorcery", [Staff], "prefix", "# to Level of all Spell Skills", [3, 3]),
  mod("Perfect Essence of Haste", MARTIAL_WEAPON, "suffix", "#% chance to gain Onslaught on Killing Hits with this Weapon", [20, 25]),
  mod("Perfect Essence of Ruin", [BodyArmour], "prefix", "#% of Physical Damage from Hits taken as Chaos Damage", [10, 15]),
  mod("Perfect Essence of Insulation", [Belt], "suffix", "#% of Fire Damage taken Recouped as Life", [26, 30]),
  mod("Perfect Essence of Thawing", [Helmet], "suffix", "#% of Cold Damage taken Recouped as Life", [26, 30]),
  mod("Perfect Essence of Grounding", [Gloves], "suffix", "#% of Lightning Damage taken Recouped as Life", [26, 30]),
  mod("Perfect Essence of Seeking", [BodyArmour], "suffix", "Hits against you have #% reduced Critical Damage Bonus", [40, 50]),
  mod("Perfect Essence of Alacrity", [Focus, Wand], "suffix", "#% increased Mana Cost Efficiency", [18, 20]),
  mod("Perfect Essence of Alacrity", [Staff], "suffix", "#% increased Mana Cost Efficiency", [28, 32]),
  mod("Perfect Essence of Command", [Sceptre], "suffix", "Aura Skills have #% increased Magnitudes", [15, 20]),
  mod("Essence of Hysteria", [Boots], "prefix", "#% increased Movement Speed", [30, 30], 52),
  mod("Essence of Hysteria", [Helmet], "suffix", "# to Level of all Minion Skills", [1, 1], 4),
  mod("Essence of Hysteria", [Gloves], "suffix", "#% increased Critical Damage Bonus", [25, 29], 36),
  mod("Essence of Hysteria", [Amulet], "suffix", "#% of Damage taken Recouped as Life", [19, 21], 54),
  mod("Essence of Hysteria", [Ring], "suffix", "#% increased Mana Regeneration Rate", [50, 59], 44),
  mod("Essence of Hysteria", SHIELDS, "prefix", "#% increased Block chance", [20, 24], 26),
  mod("Essence of Hysteria", [Quiver], "prefix", "#% increased Damage with Bow Skills", [36, 40], 48),
  mod("Essence of Hysteria", [Belt], "suffix", "# to Stun Threshold", [254, 304]),
];
