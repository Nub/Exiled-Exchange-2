import {
  CLIENT_STRINGS as _$,
  STAT_BY_REF_V2,
  StatOrGroup,
} from "@/assets/data";
import { itemIsModifiable, ItemRarity, ParsedItem } from "@/parser";
import { recalculateItemProperties } from "@/parser/calc-base";
import {
  EXPLICIT_MOD_TYPES,
  ModifierType,
  sumStatsByModType,
} from "@/parser/modifiers";
import { parseStatsFromMod } from "@/parser/Parser";
import { rollsOf, TargetGoal, tiersFor } from "./goals";
import type { ModFamily, ModTier } from "./mod-pools";

export type NotCraftableReason =
  "not_gear" | "unidentified" | "not_modifiable" | "unrevealed";

export function whyNotCraftable(
  item: ParsedItem,
): NotCraftableReason | undefined {
  if (item.isUnidentified) return "unidentified";
  if (item.isVeiled) return "unrevealed";
  if (
    item.rarity !== ItemRarity.Normal &&
    item.rarity !== ItemRarity.Magic &&
    item.rarity !== ItemRarity.Rare
  ) {
    return "not_gear";
  }
  if (!itemIsModifiable(item) || item.isUnmodifiable) return "not_modifiable";
  return undefined;
}

/** Text of a stat as it is in the game, in the language of the game */
export function statText(
  statRef: string,
  rolls: Array<[min: number, max: number]>,
  format: (min: number, max: number) => string,
  negated = false,
): string {
  const found = STAT_BY_REF_V2(statRef);
  let idx = 0;
  return (found ? matcherOf(found, negated) : statRef).replace(/#/g, () => {
    const roll = rolls[idx++];
    return roll ? format(...roll) : "#";
  });
}

function matcherOf(found: StatOrGroup, negated: boolean): string {
  const stat = "stats" in found ? found.stats[0] : found;
  return (
    stat.matchers.find((m) => !m.negate === !negated && m.value == null) ??
    stat.matchers[0]
  ).string;
}

const average = (min: number, max: number) => Math.floor((min + max) / 2);
const withRange = (min: number, max: number) =>
  `${average(min, max)}(${min}${_$.HYPHEN}${max})`;

/** The worst tier that is still accepted, so the price is not too optimistic */
export function acceptedTier(
  { minLevel }: TargetGoal,
  family: ModFamily,
): ModTier {
  return (
    family.tiers.findLast(([level]) => level >= minLevel) ?? family.tiers[0]
  );
}

/** Item without modifiers that are added by crafting */
export function asBase(item: ParsedItem): ParsedItem {
  return withMods(item, ItemRarity.Normal, []);
}

function withMods(
  item: ParsedItem,
  rarity: ItemRarity,
  explicit: ParsedItem["newMods"],
): ParsedItem {
  const result: ParsedItem = {
    ...item,
    rarity,
    isFractured: explicit.some(
      ({ info }) => info.type === ModifierType.Fractured,
    ),
    newMods: [
      ...item.newMods.filter(({ info }) => !EXPLICIT_MOD_TYPES.has(info.type)),
      ...explicit,
    ],
    unknownModifiers: [],
  };
  return updated(result, item);
}

function updated(result: ParsedItem, item: ParsedItem) {
  result.statsByType = sumStatsByModType(result.newMods);
  recalculateItemProperties(result, item);
  return result;
}

/** What the item looks like when all of the goals are reached */
export function finishedItem(
  item: ParsedItem,
  goals: TargetGoal[],
  rarity: ItemRarity.Rare | ItemRarity.Magic = ItemRarity.Rare,
): ParsedItem {
  const result = withMods(
    item,
    rarity,
    goals.flatMap(({ affix }) => affix?.modifier ?? []),
  );
  const taken = new Set(goals.flatMap(({ affix }) => affix?.family ?? []));
  for (const goal of goals) {
    if (goal.affix) continue;
    const family =
      goal.families.find((family) => !taken.has(family)) ?? goal.families[0];
    taken.add(family);
    const tier = acceptedTier(goal, family);
    const tiers = tiersFor(family, item.itemLevel ?? 0);
    parseStatsFromMod(
      family.refs.map((statRef, idx) =>
        statText(
          statRef,
          rollsOf(family, tier, idx),
          withRange,
          family.negated?.[idx],
        ),
      ),
      result,
      {
        info: {
          type: ModifierType.Explicit,
          generation: family.side,
          tier: Math.max(0, tiers.indexOf(tier)) + 1,
          tags: [],
        },
        stats: [],
      },
    );
  }
  return updated(result, item);
}
