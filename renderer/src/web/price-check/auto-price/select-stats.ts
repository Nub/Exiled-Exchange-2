import { ItemRarity, ParsedItem } from "@/parser";
import { ModifierType } from "@/parser/modifiers";
import { FilterTag, StatFilter } from "../filters/interfaces";
import {
  BuildTag,
  buildOfCategory,
  ElementTag,
  hasRankedStats,
  StatDesirability,
  statDesirability,
} from "./stat-desirability";

export interface RankedStat {
  filter: StatFilter;
  /** Desirability of the roll in the context of the whole item */
  score: number;
}

const MAX_SELECTED = 4;
const MAX_SELECTED_MAGIC = 2;
// Compared to the best stat on the item
const MIN_RELATIVE_SCORE = 0.45;
const MIN_SCORE = 22;

// Not stats of the item itself, or already have own rules for selection
const IGNORED_TAGS = new Set<FilterTag>([
  FilterTag.Augment,
  FilterTag.AddedAugment,
  FilterTag.Skill,
  FilterTag.Not,
]);
const IGNORED_REFS = new Set([
  "# Empty Modifier",
  "# uses remaining",
  "Rarity: Magic",
  "Allocates #",
]);

const AUGMENT_TYPES = new Set([
  ModifierType.Augment,
  ModifierType.AddedAugment,
]);
const BASE_TYPES = new Set([...AUGMENT_TYPES, ModifierType.Implicit]);

export function canRankStats(item: ParsedItem): boolean {
  return (
    (item.rarity === ItemRarity.Rare || item.rarity === ItemRarity.Magic) &&
    !item.isUnidentified &&
    !item.isVeiled &&
    hasRankedStats(item.category)
  );
}

/**
 * Orders stats by how much they add to the price, best first.
 * Stats which can't be used by the same build as the rest of the item go down.
 */
export function rankStats(item: ParsedItem, stats: StatFilter[]): RankedStat[] {
  const candidates = stats
    .filter(
      (filter) =>
        !filter.hidden &&
        !filter.not &&
        !IGNORED_TAGS.has(filter.tag) &&
        !IGNORED_REFS.has(filter.statRef),
    )
    .map((filter) => {
      const info = statDesirability(filter.statRef, item.category);
      return { filter, info, value: info.weight * rollQuality(filter, info) };
    })
    .filter(({ value }) => value > 0);

  const build = dominantBuild(item, candidates);
  const element = dominantElement(
    candidates.filter(({ info }) => fitsBuild(info, build)),
  );

  return candidates
    .map(({ filter, info, value }) => ({
      filter,
      score: value * synergy(info, build, element),
      group: info.exclusive,
    }))
    .sort((a, b) => b.score - a.score)
    .filter(
      (stat, idx, all) =>
        !stat.group ||
        stat.filter ===
          pickExclusive(all.filter((s) => s.group === stat.group)),
    )
    .map(({ filter, score }) => ({ filter, score }));
}

/** Stats to search by, a subset of `rankStats` result */
export function pickDesirable(
  item: ParsedItem,
  ranked: RankedStat[],
): RankedStat[] {
  if (!ranked.length) return [];
  const threshold = Math.max(MIN_SCORE, ranked[0].score * MIN_RELATIVE_SCORE);
  const picked = ranked
    .filter(({ score }) => score >= threshold)
    .slice(
      0,
      item.rarity === ItemRarity.Magic ? MAX_SELECTED_MAGIC : MAX_SELECTED,
    );
  // Search by nothing returns every item of the category
  return picked.length ? picked : ranked.slice(0, 2);
}

/** Enables only the most desirable stats, returns all stats in ranked order */
export function selectDesirableStats(
  item: ParsedItem,
  stats: StatFilter[],
): RankedStat[] {
  const ranked = rankStats(item, stats);
  // Nothing recognized, keep defaults
  if (!ranked.length) return ranked;

  enableOnly(stats, pickDesirable(item, ranked));
  return ranked;
}

/** Leaves alone the filters that ranking doesn't apply to */
export function enableOnly(stats: StatFilter[], selected: RankedStat[]) {
  const enabled = new Set(selected.map(({ filter }) => filter));
  for (const filter of stats) {
    if (
      filter.not ||
      IGNORED_TAGS.has(filter.tag) ||
      IGNORED_REFS.has(filter.statRef)
    ) {
      continue;
    }
    filter.disabled = !enabled.has(filter);
  }
}

function rollQuality(filter: StatFilter, info: StatDesirability): number {
  const own = filter.sources.filter(
    (source) => !BASE_TYPES.has(source.modifier.info.type),
  );

  if (filter.tag === FilterTag.Property) {
    // Same for every item of this base
    if (!own.length) return 0.3;
    return clamp(tierQuality(own) + 0.1 * (own.length - 1), 0.2, 1.25);
  }

  if (info.good) {
    // Augments can be replaced by the buyer
    const value = filter.sources
      .filter((source) => !AUGMENT_TYPES.has(source.modifier.info.type))
      .reduce((sum, source) => sum + (source.contributes?.value ?? 0), 0);
    return clamp(value / info.good, 0, 1.25);
  }

  if (filter.tag === FilterTag.Implicit) return 0.4;
  if (!own.length) return filter.sources.length ? 0.2 : 0.7;
  return tierQuality(own);
}

function tierQuality(sources: StatFilter["sources"]): number {
  const tiers = sources
    .map((source) => source.modifier.info.tier)
    .filter((tier) => tier != null);
  // Tiers are known only when item is copied with advanced descriptions
  if (!tiers.length) return 0.7;
  return clamp(1.1 - 0.1 * Math.min(...tiers), 0.3, 1);
}

type Candidate = { info: StatDesirability; value: number };

function dominantBuild(
  item: ParsedItem,
  candidates: Candidate[],
): BuildTag | undefined {
  const byCategory = buildOfCategory(item.category);
  const totals = sumByTag(candidates, (info) => info.builds);
  if (byCategory) {
    // The base decides unless modifiers clearly say otherwise
    totals.set(byCategory, (totals.get(byCategory) ?? 0) + 60);
  }
  return dominant(totals);
}

function dominantElement(candidates: Candidate[]): ElementTag | undefined {
  // Counting only stats that commit to a single element
  return dominant(
    sumByTag(candidates, (info) =>
      info.elements.length === 1 ? info.elements : [],
    ),
  );
}

function sumByTag<T>(
  candidates: Candidate[],
  tags: (info: StatDesirability) => T[],
): Map<T, number> {
  const totals = new Map<T, number>();
  for (const { info, value } of candidates) {
    for (const tag of tags(info)) {
      totals.set(tag, (totals.get(tag) ?? 0) + value);
    }
  }
  return totals;
}

function dominant<T>(totals: Map<T, number>): T | undefined {
  const [first, second] = Array.from(totals).sort((a, b) => b[1] - a[1]);
  if (!first) return undefined;
  // No clear winner
  if (second && second[1] === first[1]) return undefined;
  return first[0];
}

function fitsBuild(info: StatDesirability, build: BuildTag | undefined) {
  return !build || !info.builds.length || info.builds.includes(build);
}

function synergy(
  info: StatDesirability,
  build: BuildTag | undefined,
  element: ElementTag | undefined,
): number {
  let factor = 1;
  if (build && info.builds.length) {
    factor *= fitsBuild(info, build) ? 1.2 : 0.45;
  }
  // Attacks scale with flat damage of any type
  if (element && info.elements.length && build !== "attack") {
    factor *= info.elements.includes(element) ? 1.1 : 0.7;
  }
  return factor;
}

function pickExclusive(
  stats: Array<{ filter: StatFilter }>,
): StatFilter | undefined {
  const find = (ref: string) =>
    stats.find(({ filter }) => filter.statRef === ref)?.filter;
  const total = find("Total DPS: #");
  const pure = ["Physical DPS: #", "Elemental DPS: #"]
    .map(find)
    .filter((filter) => filter != null)
    .sort((a, b) => (b.roll?.value ?? 0) - (a.roll?.value ?? 0))[0];

  if (!total) return pure;
  // Damage of one kind scales better, so it is worth more than the same total
  return pure?.roll && pure.roll.value >= total.roll!.value * 0.8
    ? pure
    : total;
}

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}
