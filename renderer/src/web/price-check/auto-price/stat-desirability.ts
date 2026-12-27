import { ItemCategory } from "@/parser";
import { ACCESSORY, ARMOUR, MARTIAL_WEAPON, WEAPON } from "@/parser/meta";

/** What a build has to be doing for the stat to be useful to it */
export type BuildTag = "attack" | "spell" | "minion";
export type ElementTag = "physical" | "fire" | "cold" | "lightning" | "chaos";

export interface StatDesirability {
  /** How much buyers pay for a good roll of this stat, 0-100 */
  weight: number;
  builds: BuildTag[];
  elements: ElementTag[];
  /**
   * Roll that buyers consider good. Without it the tier of the modifier is used.
   */
  good?: number;
  /** Only one stat of the group is worth searching by */
  exclusive?: string;
}

interface Rule {
  match: RegExp;
  weight: number;
  /** Replaces `weight` on these item categories */
  on?: Array<[Iterable<ItemCategory>, number]>;
  builds?: BuildTag[];
  good?: number;
  goodOn?: Array<[Iterable<ItemCategory>, number]>;
  exclusive?: string;
}

const CASTER_WEAPON = [
  ItemCategory.Wand,
  ItemCategory.Staff,
  ItemCategory.Sceptre,
  ItemCategory.Focus,
];

// First match wins, so specific rules go before generic ones.
// Keyed by ref, which is English regardless of the game language.
const RULES: Rule[] = [
  // #region Item properties, already include local modifiers and quality
  {
    match: /^(Total|Physical|Elemental) DPS: #$/,
    weight: 100,
    on: [[CASTER_WEAPON, 0]],
    exclusive: "dps",
  },
  {
    match: /^(Armour|Evasion Rating|Energy Shield): #$/,
    weight: 60,
    on: [[[ItemCategory.BodyArmour], 75]],
  },
  { match: /^Spirit: #/, weight: 75 },
  { match: /^Critical Hit Chance: #%$/, weight: 40, builds: ["attack"] },
  { match: /^Runic Ward: #$/, weight: 35 },
  { match: /^(Block|Attacks per Second|Reload Time): #/, weight: 0 },
  // #endregion

  // #region Skill levels
  {
    match: /^# to Level of all (.+ )?Spell Skills$/,
    weight: 100,
    builds: ["spell"],
  },
  {
    match: /^# to Level of all Minion Skills$/,
    weight: 95,
    builds: ["minion"],
  },
  {
    match: /^# to Level of all (Melee|Projectile|Attack) Skills$/,
    weight: 95,
    builds: ["attack"],
  },
  { match: /^# to Level of all /, weight: 90 },
  // #endregion

  // #region Universal
  {
    match: /^#% increased Movement Speed$/,
    weight: 95,
    good: 30,
  },
  {
    match: /^#% increased Rarity of Items found$/,
    weight: 65,
    good: 18,
  },
  {
    match: /^# to Spirit$/,
    weight: 85,
    good: 45,
  },
  {
    match: /Reservation Efficiency of Skills$/,
    weight: 75,
  },
  {
    match: /^#% to all maximum Resistances$|^#% to all Maximum Elemental/i,
    weight: 85,
  },
  { match: /^#% to Maximum \w+ Resistance$/, weight: 65 },
  { match: /^#% total Elemental Resistance$/, weight: 60, good: 75 },
  { match: /^#% total to Chaos Resistance$/, weight: 45, good: 23 },
  { match: /^#% total to /, weight: 0 },
  {
    match: /^\+# total maximum Life$/,
    weight: 60,
    good: 120,
    goodOn: [[[ItemCategory.BodyArmour], 160]],
  },
  { match: /^\+# total maximum Energy Shield$/, weight: 60, good: 70 },
  { match: /^#% total increased maximum Energy Shield$/, weight: 60 },
  { match: /^#% increased maximum (Energy Shield|Life)$/, weight: 65 },
  { match: /^#% increased maximum Mana$/, weight: 45 },
  {
    match: /^\+# total maximum Mana$/,
    weight: 30,
    on: [[CASTER_WEAPON, 40]],
    good: 150,
  },
  { match: /^Gain Deflection Rating equal to /, weight: 65 },
  { match: /^\+# total to all Attributes$/, weight: 35, good: 24 },
  { match: /^\+# total to /, weight: 22, good: 33 },
  // #endregion

  // #region Minions
  {
    match: /^(Minions|Allies in your Presence) (deal|have) .*Damage/,
    weight: 65,
    builds: ["minion"],
  },
  {
    match: /^(Minions|Companions|Allies in your Presence) /,
    weight: 45,
    builds: ["minion"],
  },
  // #endregion

  // #region Attacks
  {
    match: /^Adds # to # \w+ damage to Attacks$/i,
    weight: 65,
    builds: ["attack"],
  },
  {
    match: /^#% increased Attack Speed/,
    weight: 65,
    on: [[[ItemCategory.Jewel], 60]],
    builds: ["attack"],
  },
  {
    match: /^#% increased Critical Hit Chance for Attacks$/,
    weight: 60,
    builds: ["attack"],
  },
  { match: /^#% increased Projectile (Range|Speed)/, weight: 25 },
  {
    match: /Projectile|Arrow/,
    weight: 60,
    builds: ["attack"],
  },
  {
    match:
      /with (Bow|Crossbow|Spear|Mace|Quarterstave|Attack|Sword|Dagger|Axe)|Melee|Attack Damage/,
    weight: 50,
    builds: ["attack"],
  },
  // Little demand: cheap to get elsewhere
  { match: /Accuracy/, weight: 15, builds: ["attack"] },
  { match: /Leech|per Enemy (Hit|Killed)|on Kill$/, weight: 20 },
  // #endregion

  // #region Spells
  {
    match: /^#% increased Cast Speed/,
    weight: 70,
    builds: ["spell"],
  },
  {
    match: /Critical .*Spell|Spell.* Critical/,
    weight: 65,
    builds: ["spell"],
  },
  {
    match: /^Gain #% of (.+ )?Damage as Extra/i,
    weight: 75,
  },
  {
    match: /^#% increased Spell (\w+ )?Damage$/,
    weight: 65,
    builds: ["spell"],
  },
  { match: /Spell/, weight: 45, builds: ["spell"] },
  // #endregion

  // #region Generic offence
  {
    match: /^#% increased Critical (Hit Chance|Damage Bonus)$/,
    weight: 60,
  },
  { match: /^#% to Critical Damage Bonus$/, weight: 55 },
  { match: /Penetrates? #%/, weight: 50 },
  {
    match: /^#% increased (\w+ )?Damage$/,
    weight: 45,
    on: [[CASTER_WEAPON, 60]],
  },
  { match: /^#% increased Area of Effect/, weight: 40 },
  // #endregion

  // #region Filler that rarely changes the price
  { match: /^#% increased Mana Regeneration Rate$/, weight: 25 },
  {
    match:
      /Light Radius|Attribute Requirements|Thorns|Stun|Ailment|Bleeding|Poison|Ignite|Freeze|Shock|Flask|Charm|Regenerate|Duration/,
    weight: 12,
  },
  // #endregion
];

const DEFAULT_WEIGHT = 20;

const ELEMENTS: Array<[RegExp, ElementTag]> = [
  [/Physical/i, "physical"],
  [/Fire/i, "fire"],
  [/Cold/i, "cold"],
  [/Lightning/i, "lightning"],
  [/Chaos/i, "chaos"],
];

export function statDesirability(
  ref: string,
  category: ItemCategory | undefined,
): StatDesirability {
  const rule = RULES.find((rule) => rule.match.test(ref));
  return {
    weight: byCategory(rule?.on, category) ?? rule?.weight ?? DEFAULT_WEIGHT,
    good: byCategory(rule?.goodOn, category) ?? rule?.good,
    builds: rule?.builds ?? [],
    // Resistances are wanted by everyone, they say nothing about the build
    elements: /Resistance/.test(ref)
      ? []
      : ELEMENTS.filter(([match]) => match.test(ref)).map(([, tag]) => tag),
    exclusive: rule?.exclusive,
  };
}

function byCategory(
  overrides: Array<[Iterable<ItemCategory>, number]> | undefined,
  category: ItemCategory | undefined,
) {
  if (!category) return undefined;
  return overrides?.find(([categories]) =>
    Array.from(categories).includes(category),
  )?.[1];
}

/** Builds that would equip the item at all, before looking at its modifiers */
export function buildOfCategory(
  category: ItemCategory | undefined,
): BuildTag | undefined {
  if (!category) return undefined;
  if (MARTIAL_WEAPON.has(category) || category === ItemCategory.Quiver) {
    return "attack";
  }
  if (category === ItemCategory.Sceptre) return "minion";
  if (CASTER_WEAPON.includes(category)) return "spell";
  return undefined;
}

export function hasRankedStats(category: ItemCategory | undefined): boolean {
  return (
    category != null &&
    (WEAPON.has(category) ||
      ARMOUR.has(category) ||
      ACCESSORY.has(category) ||
      category === ItemCategory.Quiver ||
      category === ItemCategory.Jewel)
  );
}
