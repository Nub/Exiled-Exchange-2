import type { ItemCategory, ParsedItem } from "@/parser";
import { ItemRarity } from "@/parser";
import type { ParsedModifier } from "@/parser/advanced-mod-desc";
import { ARMOUR, MARTIAL_WEAPON } from "@/parser/meta";
import { EXPLICIT_MOD_TYPES, ModifierType } from "@/parser/modifiers";
import {
  BuildTag,
  buildOfCategory,
  ElementTag,
  statDesirability,
} from "@/web/price-check/auto-price/stat-desirability";
import { cheapestRoute, PriceOf } from "../forge-bench/bench";
import { essenceModsFor } from "./essence-mods";
import { bonesFor, DESECRATED_LEVEL } from "./materials";
import type { ModFamily, ModPool, ModTier, Side } from "./mod-pools";
import { PERFECT_ESSENCES } from "./perfect-essences";
import {
  CraftGoal,
  CraftProblem,
  CraftState,
  emptyState,
  EssenceSource,
  Rarity,
} from "./solver";

/** Modifier that takes a prefix or a suffix slot */
export interface Affix {
  modifier: ParsedModifier;
  side: Side;
  /** Unknown if it can't be added by currency, or data is outdated */
  family?: ModFamily;
  /** Item level of the modifier */
  level: number;
  /** Position among the tiers this item can have, 0 is the best */
  rank: number;
  fractured: boolean;
  desecrated: boolean;
  crafted: boolean;
}

export interface TargetGoal extends CraftGoal {
  /** Item already has it */
  affix?: Affix;
  /** How much buyers want it, compared to the others */
  weight: number;
}

export interface CraftTarget {
  goals: TargetGoal[];
  start: CraftState;
  lowest: CraftProblem["lowest"];
}

const ALIASES: Record<string, string> = {
  "#% increased Rarity of Items found in Map":
    "#% increased Rarity of Items found",
};
const canonical = (ref: string) => ALIASES[ref] ?? ref;

// #region Demand
// Auto pricing looks at sums like DPS or total life, and these are the parts
const PARTS_DEMAND: Array<[RegExp, number]> = [
  [/^#% to (Fire|Cold|Lightning) Resistance$/, 50],
  [/^#% to Chaos Resistance$/, 45],
  [/^#% to (Fire|Cold|Lightning) and Chaos Resistances$/, 40],
  [/^#% to all Elemental Resistances$/, 55],
  [/^# to maximum Life$/, 65],
  [/^# to maximum Energy Shield$/, 40],
  [/^# to maximum Mana$/, 32],
  [/^# to all Attributes$/, 35],
  [/^# to (Strength|Dexterity|Intelligence)( and \w+)?$/, 22],
  [
    /^#% increased (Armour|Evasion Rating|Energy Shield|Armour and .+|Evasion and .+)$/,
    62,
  ],
  [/^# to (Armour|Evasion Rating)$/, 15],
  [/^Gain Deflection Rating equal to/, 48],
  // Few builds use them
  [/^# to Level of all Trap Skills$/, 25],
];
const WEAPON_DEMAND: Array<[RegExp, number]> = [
  [/^#% increased Physical Damage$/, 100],
  [/^Adds # to # Physical Damage$/, 88],
  [/^Adds # to # (Fire|Cold|Lightning) Damage$/, 72],
  [/^#% increased Elemental Damage with Attacks$/, 60],
  [/Reservation Efficiency/, 25],
  [/^Gain #% of Damage as Extra \w+ Damage$/, 85],
  [/^#% increased Attack Speed$/, 72],
  [/^#% increased Critical Hit Chance$/, 60],
  [/^#% to Critical Damage Bonus$/, 58],
  [/^# to Level of all \w+ Skills$/, 80],
];
const DEFENCE =
  /^#% increased (Armour|Evasion|Energy Shield)( Rating)?( and .+)?$|^# to (Armour|Evasion Rating|maximum Energy Shield)$/;
// Armour is bought for its defences first, and then for resistances
const ARMOUR_DEMAND: Array<[RegExp, number]> = [
  [/^#% increased (Armour|Evasion|Energy Shield)( Rating| and .+)?$/, 90],
  [DEFENCE, 86],
  [/^# to maximum Life$/, 62],
  [/^# to Spirit$/, 66],
  [/^# to Level of all Minion Skills$/, 48],
  [/Reservation Efficiency/, 45],
  [/^#% (increased|faster start of) Energy Shield Recharge/, 45],
];
const DEMAND_ON: Array<[Iterable<ItemCategory>, Array<[RegExp, number]>]> = [
  [MARTIAL_WEAPON, WEAPON_DEMAND],
  [ARMOUR, ARMOUR_DEMAND],
];

const SKILL_LEVEL =
  /^# to Level of all (?:\w+ )?(Spell|Minion|Trap|Melee|Projectile) Skills$/;

interface Demand {
  weight: number;
  builds: BuildTag[];
  elements: ElementTag[];
  /** Kind of skills that get more levels */
  skills?: string;
  isDefence: boolean;
}

export function demandFor(
  family: ModFamily,
  category: ItemCategory | undefined,
): Demand {
  const isArmour = category != null && ARMOUR.has(category);
  const rules = [
    ...DEMAND_ON.filter(([on]) => new Set(on).has(category!)).flatMap(
      ([, demand]) => demand,
    ),
    ...PARTS_DEMAND,
  ];
  const all = family.refs.map((ref) => {
    const info = statDesirability(canonical(ref), category);
    return {
      ...info,
      weight: rules.find(([match]) => match.test(ref))?.[1] ?? info.weight,
      skills: ref.match(SKILL_LEVEL)?.[1],
      isDefence: isArmour && DEFENCE.test(ref),
    };
  });
  const best = all.reduce((a, b) => (b.weight > a.weight ? b : a));
  if (all.length < 2 || all.every(({ isDefence }) => isDefence)) return best;
  // Split between two stats, so neither can be high. With defences it's still
  // one of the three prefixes that make up a good base.
  const factor = all.some(({ isDefence }) => isDefence) ? 0.78 : 0.65;
  return { ...best, weight: best.weight * factor };
}

/** How well the modifier works together with the rest */
function fitWith(
  demand: Demand,
  others: Demand[],
  category: ItemCategory,
): number {
  let factor = 1;
  const builds = new Set(others.flatMap((other) => other.builds));
  const byCategory = buildOfCategory(category);
  if (byCategory) builds.add(byCategory);
  if (
    demand.builds.length &&
    builds.size &&
    !demand.builds.some((build) => builds.has(build))
  ) {
    factor *= 0.25;
  }

  // Nobody uses skills of two kinds, while fire spells are still spells
  if (
    demand.skills &&
    others.some(({ skills }) => skills && skills !== demand.skills)
  ) {
    factor *= 0.25;
  }

  // Gloves are either for attacks or for defence
  const isAttack = ({ builds }: Demand) => builds.includes("attack");
  if (
    (demand.isDefence && others.some(isAttack)) ||
    (isAttack(demand) && others.some(({ isDefence }) => isDefence))
  ) {
    factor *= 0.6;
  }

  if (demand.elements.length !== 1) return factor;
  const [element] = demand.elements;
  // Damage of one kind scales better
  const isMartial = MARTIAL_WEAPON.has(category);
  const kindOf = (e: ElementTag) =>
    isMartial ? (e === "physical" ? "physical" : "elemental") : e;
  const committed = others.filter(({ elements }) => elements.length === 1);
  if (
    committed.length &&
    !committed.some(({ elements }) => kindOf(elements[0]) === kindOf(element))
  ) {
    factor *= 0.35;
  }
  return factor;
}
// #endregion

// #region Reading the item
export function affixesOf(item: ParsedItem, pool: ModPool): Affix[] {
  return item.newMods
    .filter(
      ({ info }) =>
        EXPLICIT_MOD_TYPES.has(info.type) &&
        info.generation !== "corrupted" &&
        info.type !== ModifierType.Sanctum,
    )
    .flatMap((modifier) => {
      const { info } = modifier;
      const family = findFamily(modifier, pool);
      const side =
        info.generation === "prefix" || info.generation === "suffix"
          ? info.generation
          : family?.side;
      if (!side) return [];

      const tier = family && tierOf(modifier, family);
      const tiers = family ? tiersFor(family, item.itemLevel ?? 0) : [];
      return {
        modifier,
        side,
        family,
        level: tier?.[0] ?? 0,
        rank: tier ? Math.max(0, tiers.indexOf(tier)) : Infinity,
        fractured: info.type === ModifierType.Fractured,
        desecrated:
          info.type === ModifierType.Desecrated || family?.lich != null,
        crafted: info.type === ModifierType.Crafted,
      };
    });
}

function findFamily(
  { info, stats }: ParsedModifier,
  pool: ModPool,
): ModFamily | undefined {
  const refs = new Set(stats.map(({ stat }) => canonical(stat.ref)));
  return pool.families.find(
    (family) =>
      (family.side === info.generation ||
        (info.generation !== "prefix" && info.generation !== "suffix")) &&
      family.refs.length === refs.size &&
      family.refs.every((ref) => refs.has(canonical(ref))),
  );
}

function tierOf({ info, stats }: ParsedModifier, family: ModFamily): ModTier {
  const byRoll = family.tiers.filter((tier) =>
    family.refs.every((ref, idx) => {
      const roll = stats.find(
        ({ stat }) => canonical(stat.ref) === canonical(ref),
      )?.roll;
      if (!roll) return true;
      const [min, max] = rollRange(family, tier, idx);
      const value = Math.abs(roll.value);
      return value >= min && value <= max;
    }),
  );
  return (
    byRoll[0] ??
    family.tiers[(info.tier ?? family.tiers.length) - 1] ??
    family.tiers[family.tiers.length - 1]
  );
}

/** Range of the stat, average of both numbers in "Adds # to #" */
export function rollRange(
  family: ModFamily,
  tier: ModTier,
  refIdx: number,
): [min: number, max: number] {
  const rolls = rollsOf(family, tier, refIdx);
  const average = (at: 0 | 1) =>
    rolls.reduce((sum, roll) => sum + roll[at], 0) / Math.max(1, rolls.length);
  return [average(0), average(1)];
}

/** Ranges for every number in the text of the stat */
export function rollsOf(
  { refs }: ModFamily,
  tier: ModTier,
  refIdx: number,
): Array<[min: number, max: number]> {
  const numbersIn = (ref: string) => ref.split("#").length - 1;
  const skip = refs
    .slice(0, refIdx)
    .reduce((sum, ref) => sum + numbersIn(ref), 0);
  return Array.from({ length: numbersIn(refs[refIdx]) }, (_, i) => {
    const at = 2 + (skip + i) * 2;
    return [tier[at], tier[at + 1]] as [number, number];
  }).filter(([min]) => min != null);
}

export function tiersFor(family: ModFamily, itemLevel: number): ModTier[] {
  return family.tiers.filter(
    ([level, weight]) => level <= itemLevel && weight > 0,
  );
}
// #endregion

// #region Choosing the target
export interface TargetOptions {
  /** Good modifiers on the finished item */
  size: number;
  /** Accept this many tiers below the best one */
  depth: number;
  priceOf: PriceOf;
}

interface Candidate {
  goal: TargetGoal;
  /** Rare modifiers are left for those who already have them, 1 is common */
  ease: number;
  demand: Demand;
  groups: number[];
}

const RESISTANCE = /^#% to (Fire|Cold|Lightning) Resistance$/;
/** Not a real one, these modifiers are not in the pool */
const ESSENCE_GROUP = -1;
const MIN_KEEPER_VALUE = 30;
const MIN_DEMAND = 28;
/** Chance to be added by an orb */
const COMMON = 0.02;

/** Modifiers of the item worth building on, the best first */
export function keepersOf(item: ParsedItem, affixes: Affix[]): Affix[] {
  const kept: Array<{ affix: Affix; demand: Demand }> = [];
  const byValue = affixes
    .filter((affix) => affix.family)
    .map((affix) => {
      const demand = demandFor(affix.family!, item.category);
      return { affix, demand, value: demand.weight * qualityOf(affix.rank) };
    })
    .sort((a, b) => b.value - a.value);

  for (const { affix, demand, value } of byValue) {
    const fit = fitWith(
      demand,
      kept.map((k) => k.demand),
      item.category!,
    );
    if (value * fit >= MIN_KEEPER_VALUE) kept.push({ affix, demand });
  }
  return kept.map(({ affix }) => affix);
}

function qualityOf(rank: number) {
  return Math.max(0, 1 - 0.13 * rank);
}

export function chooseTarget(
  item: ParsedItem,
  pool: ModPool,
  { size, depth, priceOf }: TargetOptions,
): CraftTarget {
  const category = item.category!;
  const itemLevel = item.itemLevel ?? 0;
  const affixes = affixesOf(item, pool);

  // Fractured modifiers that are not wanted take a slot forever
  const keepers = keepersOf(item, affixes);
  const free: Record<Side, number> = {
    prefix: pool.maxPrefixes,
    suffix: pool.maxSuffixes,
  };
  for (const affix of affixes) {
    if (affix.fractured && !keepers.includes(affix)) free[affix.side] -= 1;
  }

  const chosen: Candidate[] = [];
  const take = (candidate: Candidate) => {
    chosen.push(candidate);
    free[candidate.goal.side] -= 1;
  };

  for (const affix of keepers) {
    if (free[affix.side] <= 0) continue;
    const family = affix.family!;
    const good = goodLevel(family, itemLevel, depth);
    take({
      goal: {
        side: affix.side,
        families: [family],
        // Replaced by the same or better if it gets lost
        minLevel: Math.min(affix.level, good),
        source: family.lich ? "desecrated" : "pool",
        affix,
        weight: demandFor(family, category).weight,
      },
      demand: demandFor(family, category),
      ease: 1,
      groups: [family.group],
    });
  }

  const candidates = [
    ...poolCandidates(item, pool, depth),
    ...essenceCandidates(item, pool, priceOf),
    ...desecratedCandidates(item, pool, priceOf),
  ];
  // Buyers look for both, and an item with only prefixes wastes its suffixes
  const isBalanced = ({ goal: { side } }: Candidate) =>
    chosen.filter(({ goal }) => goal.side === side).length <
    Math.ceil(size / 2);
  const bestOf = (some: Candidate[]) =>
    some
      .filter(
        ({ goal, groups }) =>
          free[goal.side] > 0 &&
          !chosen.some((other) =>
            other.groups.some((group) => groups.includes(group)),
          ) &&
          // Both can be on the item only once
          (goal.source === "pool" ||
            !chosen.some((other) => other.goal.source === goal.source)),
      )
      .map((candidate) => ({
        candidate,
        score:
          candidate.demand.weight *
          candidate.ease *
          fitWith(
            candidate.demand,
            chosen.map(({ demand }) => demand),
            category,
          ),
      }))
      .filter(({ score }) => score >= MIN_DEMAND)
      .reduce<{ candidate: Candidate; score: number } | undefined>(
        (a, b) => (!a || b.score > a.score ? b : a),
        undefined,
      );
  while (chosen.length < size) {
    const best = bestOf(candidates.filter(isBalanced)) ?? bestOf(candidates);
    if (!best) break;
    take(best.candidate);
  }

  const goals = mergeResistances(chosen, pool, itemLevel, depth);
  addEssences(goals, item, priceOf);
  return { goals, ...stateOf(item, affixes, goals) };
}

const MAGIC_GOALS_PER_SIDE = 3;

/**
 * Modifiers of the best tier that others would craft on. Any of them is enough
 * to sell a magic item, and two are worth more.
 */
export function chooseMagicTarget(
  item: ParsedItem,
  pool: ModPool,
): CraftTarget {
  const itemLevel = item.itemLevel ?? 0;
  const affixes = affixesOf(item, pool);
  const own = affixes.filter(({ rank }) => rank === 0).map((a) => a.family);
  const candidates = poolCandidates(item, pool, 0)
    .filter(({ demand }) => demand.weight >= MIN_DEMAND)
    .sort(
      (a, b) =>
        Number(own.includes(b.goal.families[0])) -
          Number(own.includes(a.goal.families[0])) ||
        b.demand.weight - a.demand.weight,
    )
    // Elemental resistances are one goal
    .filter(
      ({ goal }, idx, all) =>
        !isResistance(goal) ||
        idx === all.findIndex((other) => isResistance(other.goal)),
    );
  const chosen = (["prefix", "suffix"] as const).flatMap((side) =>
    candidates
      .filter(({ goal }) => goal.side === side)
      .slice(0, MAGIC_GOALS_PER_SIDE),
  );
  const goals = mergeResistances(chosen, pool, itemLevel, 0);
  return { goals, ...stateOf(item, affixes, goals) };
}

function isResistance({ families: [{ refs }] }: CraftGoal) {
  return refs.length === 1 && RESISTANCE.test(refs[0]);
}

/** Lowest level that is still good */
function goodLevel(family: ModFamily, itemLevel: number, accepted: number) {
  const tiers = tiersFor(family, itemLevel);
  if (!tiers.length) return family.tiers[family.tiers.length - 1][0];
  // One level less is a different price range
  const isSkillLevel = family.refs.some((ref) => SKILL_LEVEL.test(ref));
  const depth = isSkillLevel ? Math.max(0, accepted - 1) : accepted;
  // The worst ones are never good, some modifiers have only a few
  return tiers[Math.min(depth, Math.ceil((tiers.length - 1) / 2))][0];
}

function weightOf(family: ModFamily, itemLevel: number, minLevel = 0) {
  return tiersFor(family, itemLevel)
    .filter(([level]) => level >= minLevel)
    .reduce((sum, [, weight]) => sum + weight, 0);
}

function poolCandidates(
  item: ParsedItem,
  pool: ModPool,
  depth: number,
): Candidate[] {
  const itemLevel = item.itemLevel ?? 0;
  const totalOf = (side: Side) =>
    pool.families
      .filter((family) => !family.lich && family.side === side)
      .reduce((sum, family) => sum + weightOf(family, itemLevel), 0);
  const total = { prefix: totalOf("prefix"), suffix: totalOf("suffix") };
  return pool.families
    .filter((family) => !family.lich && tiersFor(family, itemLevel).length > 0)
    .map((family) => {
      const demand = demandFor(family, item.category);
      const minLevel = goodLevel(family, itemLevel, depth);
      const chance = weightOf(family, itemLevel, minLevel) / total[family.side];
      return {
        goal: {
          side: family.side,
          families: [family],
          minLevel,
          source: "pool" as const,
          weight: demand.weight,
        },
        demand,
        ease: Math.min(1, (chance / COMMON) ** 0.25),
        groups: [family.group],
      };
    });
}

/** Modifiers that only essences can add */
function essenceCandidates(
  item: ParsedItem,
  pool: ModPool,
  priceOf: PriceOf,
): Candidate[] {
  return PERFECT_ESSENCES.filter(
    ({ essence, categories, level, ref }) =>
      categories.has(item.category!) &&
      level <= (item.itemLevel ?? 0) &&
      !pool.families.some(
        ({ refs, lich }) => !lich && refs.length === 1 && refs[0] === ref,
      ) &&
      priceOf(essence),
  ).map((mod) => {
    const family: ModFamily = {
      group: ESSENCE_GROUP,
      side: mod.side,
      refs: [mod.ref],
      tiers: [[mod.level, 0, ...mod.rolls.flat()]],
    };
    const demand = demandFor(family, item.category);
    return {
      goal: {
        side: mod.side,
        families: [family],
        minLevel: mod.level,
        source: "essence",
        weight: demand.weight,
        perfectEssence: essenceSource(mod.essence, priceOf),
      },
      demand,
      ease: 1,
      groups: [ESSENCE_GROUP],
    };
  });
}

function desecratedCandidates(
  item: ParsedItem,
  pool: ModPool,
  priceOf: PriceOf,
): Candidate[] {
  if (
    (item.itemLevel ?? 0) < DESECRATED_LEVEL ||
    !bonesFor(item.category!).some(({ name }) => priceOf(name))
  ) {
    return [];
  }
  return (["prefix", "suffix"] as const).flatMap((side) => {
    const byDemand = pool.families
      .filter((family) => family.lich && family.side === side)
      .map((family) => ({ family, demand: demandFor(family, item.category) }))
      .sort((a, b) => b.demand.weight - a.demand.weight);
    if (!byDemand.length) return [];
    // A player picks the best of what is revealed, so several are fine
    const good = byDemand.filter(
      ({ demand }) => demand.weight >= byDemand[0].demand.weight * 0.85,
    );
    return {
      goal: {
        side,
        families: good.map(({ family }) => family),
        minLevel: DESECRATED_LEVEL,
        source: "desecrated" as const,
        weight: byDemand[0].demand.weight,
      },
      demand: byDemand[0].demand,
      ease: 1,
      groups: good.map(({ family }) => family.group),
    };
  });
}

/** It doesn't matter which of the elements the item doesn't have yet */
function mergeResistances(
  chosen: Candidate[],
  pool: ModPool,
  itemLevel: number,
  depth: number,
): TargetGoal[] {
  const isMissing = ({ goal }: Candidate) =>
    !goal.affix && goal.source === "pool" && isResistance(goal);
  const missing = chosen.filter(isMissing);
  if (!missing.length) return chosen.map(({ goal }) => goal);

  const present = new Set(
    chosen.filter((c) => c.goal.affix).flatMap(({ groups }) => groups),
  );
  const families = pool.families.filter(
    ({ refs, group }) =>
      refs.length === 1 && RESISTANCE.test(refs[0]) && !present.has(group),
  );
  return chosen.map((candidate) =>
    isMissing(candidate)
      ? {
          ...candidate.goal,
          families,
          minLevel: goodLevel(families[0], itemLevel, depth),
          shared: "resistance",
        }
      : candidate.goal,
  );
}

function essenceSource(name: string, priceOf: PriceOf): EssenceSource {
  const route = cheapestRoute(name, priceOf);
  return {
    name,
    materials: [{ name: route?.buy ?? name, count: route?.count ?? 1 }],
  };
}

function addEssences(goals: TargetGoal[], item: ParsedItem, priceOf: PriceOf) {
  const greater = essenceModsFor(item);
  const perfect = PERFECT_ESSENCES.filter(
    ({ categories, level }) =>
      categories.has(item.category!) && level <= (item.itemLevel ?? 0),
  );
  for (const goal of goals) {
    if (goal.source !== "pool") continue;
    for (const family of goal.families) {
      if (family.refs.length !== 1) continue;
      const lowest = family.tiers.findLast(([level]) => level >= goal.minLevel);
      if (!lowest) continue;
      const [min] = rollRange(family, lowest, 0);
      const isGood = (mod: { ref: string; rolls: number[][] }) =>
        canonical(mod.ref) === canonical(family.refs[0]) &&
        mod.rolls.reduce((sum, [from, to]) => sum + from + to, 0) /
          (2 * mod.rolls.length) >=
          min;

      const found = greater.find(isGood);
      if (found) goal.greaterEssence ??= essenceSource(found.essence, priceOf);
      const better = perfect.find(
        (mod) => mod.side === family.side && isGood(mod),
      );
      if (better)
        goal.perfectEssence ??= essenceSource(better.essence, priceOf);
    }
  }
}

const RARITY: Partial<Record<ItemRarity, Rarity>> = {
  [ItemRarity.Normal]: Rarity.Normal,
  [ItemRarity.Magic]: Rarity.Magic,
  [ItemRarity.Rare]: Rarity.Rare,
};

/** Where the item is on the way to the goals */
export function stateOf(
  item: ParsedItem,
  affixes: Affix[],
  goals: CraftGoal[],
): Pick<CraftTarget, "start" | "lowest"> {
  const start: CraftState = {
    ...emptyState(),
    rarity: RARITY[item.rarity!] ?? Rarity.Normal,
  };
  const reached = new Map<Affix, number>();
  for (const affix of affixes) {
    const idx = goals.findIndex(
      (goal, i) =>
        ((start.hits >> i) & 1) === 0 &&
        affix.family &&
        affix.level >= goal.minLevel &&
        goal.families.includes(affix.family),
    );
    if (idx !== -1) {
      start.hits |= 1 << idx;
      if (affix.fractured) start.locked |= 1 << idx;
      else if (affix.desecrated && goals[idx].source === "pool") {
        start.goodDesecrated = true;
      }
      reached.set(affix, idx);
    } else {
      start.junk[affix.side] += 1;
      if (affix.fractured) start.lockedJunk[affix.side] += 1;
      if (affix.desecrated && !affix.fractured) {
        start.badDesecrated = affix.side;
      }
    }
    if (affix.crafted) start.crafted = true;
  }

  const removable = affixes
    .filter((affix) => !affix.fractured)
    .sort((a, b) => a.level - b.level);
  const lowest = removable[0];
  // No way to tell without the level
  if (!lowest?.family || removable[1]?.level === lowest.level) {
    return { start, lowest: undefined };
  }
  const goal = reached.get(lowest);
  return {
    start,
    lowest: goal != null ? { goal } : { junk: lowest.side },
  };
}
// #endregion
