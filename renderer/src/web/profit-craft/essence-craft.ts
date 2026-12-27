import {
  CLIENT_STRINGS as _$,
  STAT_BY_REF_V2,
  StatOrGroup,
} from "@/assets/data";
import { itemIsModifiable, ItemRarity, ParsedItem } from "@/parser";
import { recalculateItemProperties } from "@/parser/calc-base";
import type { ParsedModifier } from "@/parser/advanced-mod-desc";
import { MARTIAL_WEAPON } from "@/parser/meta";
import { ModifierType, sumStatsByModType } from "@/parser/modifiers";
import { parseStatsFromMod } from "@/parser/Parser";
import {
  autoPriceItem,
  ExchangeRates,
  NotePrice,
  PriceQuote,
} from "@/web/price-check/auto-price";
import {
  pickDesirable,
  rankStats,
} from "@/web/price-check/auto-price/select-stats";
import { createPresets } from "@/web/price-check/filters/create-presets";
import type { StatFilter } from "@/web/price-check/filters/interfaces";
import { presetOptionsFromConfig } from "@/web/price-check/filters/preset-options";
import { cheapestRoute, PriceOf, Route } from "./bench";
import {
  ENHANCEMENT_REFS,
  enhancementMod,
  ESSENCE_MODS,
  EssenceMod,
} from "./essence-mods";

export interface EssenceCandidate {
  essence: string;
  /** Text of the guaranteed modifier, with an average roll */
  modText: string;
  route: Route;
  result: ParsedItem;
  /** Stats affected by the essence that the result is searched by */
  searchedBy: string[];
}

export interface EssenceCraft extends EssenceCandidate {
  quote: PriceQuote;
  sellFor: NotePrice;
  /** All in divines */
  revenue: number;
  profit: number;
}

export type NotCraftableReason =
  "not_magic" | "unidentified" | "not_modifiable" | "no_essence";

export function whyNotCraftable(
  item: ParsedItem,
): NotCraftableReason | undefined {
  if (item.isUnidentified) return "unidentified";
  if (item.rarity !== ItemRarity.Magic) return "not_magic";
  if (!itemIsModifiable(item) || item.isUnmodifiable) return "not_modifiable";
  if (!essenceModsFor(item).length) return "no_essence";
  return undefined;
}

export function essenceModsFor(item: ParsedItem): EssenceMod[] {
  const { category, itemLevel = 0 } = item;
  if (!category) return [];

  const mods = ESSENCE_MODS.filter((mod) => mod.categories.has(category));
  const enhancement = ENHANCEMENT_REFS[defencesOf(item)];
  if (enhancement) mods.push(enhancementMod(category, enhancement));

  // Item can't have two modifiers of the same kind
  const taken = new Set(
    item.newMods
      .filter(({ info }) => info.type !== ModifierType.Implicit)
      .filter(({ info }) => info.type !== ModifierType.Augment)
      .flatMap(({ stats }) => stats.map(({ stat }) => stat.ref)),
  );
  return mods.filter((mod) => itemLevel >= mod.level && !taken.has(mod.ref));
}

function defencesOf(item: ParsedItem): string {
  return [item.armourAR && "AR", item.armourEV && "EV", item.armourES && "ES"]
    .filter(Boolean)
    .join("+");
}

function average([min, max]: [number, number]) {
  return Math.floor((min + max) / 2);
}

/** Text of the modifier as it is in the game, in the language of the game */
function modLine({ ref, rolls }: EssenceMod, withRange: boolean): string {
  const found = STAT_BY_REF_V2(ref)!;
  let idx = 0;
  return matcherOf(found).replace(/#/g, () => {
    const [min, max] = rolls[idx++];
    const value = average([min, max]);
    return withRange ? `${value}(${min}${_$.HYPHEN}${max})` : String(value);
  });
}

function matcherOf(found: StatOrGroup): string {
  const stat = "stats" in found ? found.stats[0] : found;
  return stat.matchers.find((m) => !m.negate && m.value == null)!.string;
}

/** What the item becomes after the essence is used on it */
export function applyEssence(item: ParsedItem, mod: EssenceMod): ParsedItem {
  const result: ParsedItem = {
    ...item,
    rarity: ItemRarity.Rare,
    newMods: [...item.newMods],
    unknownModifiers: [...item.unknownModifiers],
  };
  parseStatsFromMod([modLine(mod, true)], result, {
    info: { type: ModifierType.Explicit, tags: [] },
    stats: [],
  });
  result.statsByType = sumStatsByModType(result.newMods);
  recalculateItemProperties(result, item);
  return result;
}

/** Essences that are worth a trade search, the most promising first */
export function essenceCandidates(
  item: ParsedItem,
  league: string,
  priceOf: PriceOf,
): EssenceCandidate[] {
  return essenceModsFor(item)
    .flatMap((mod) => {
      const route = cheapestRoute(mod.essence, priceOf);
      if (!route) return [];
      const result = applyEssence(item, mod);
      const { score, searchedBy } = evaluate(result, league);
      // Otherwise the found price would be the same without the essence
      if (!searchedBy.length) return [];
      const candidate: EssenceCandidate = {
        essence: mod.essence,
        modText: modLine(mod, false),
        route,
        result,
        searchedBy,
      };
      return { candidate, score };
    })
    .sort((a, b) => b.score - a.score)
    .map(({ candidate }) => candidate);
}

function evaluate(result: ParsedItem, league: string) {
  const { presets, active } = createPresets(result, {
    ...presetOptionsFromConfig(league),
    defaultAllSelected: false,
    autoSelectStats: true,
    currency: null,
  });
  const { stats } = presets.find(({ id }) => id === active)!;
  const ranked = rankStats(result, stats);
  const added = result.newMods[result.newMods.length - 1];

  return {
    score: MARTIAL_WEAPON.has(result.category!)
      ? damageOf(result)
      : ranked.slice(0, 4).reduce((sum, { score }) => sum + score, 0),
    searchedBy: pickDesirable(result, ranked)
      .filter(({ filter }) => isAffectedBy(filter, added))
      .map(({ filter }) => filter.text),
  };
}

function isAffectedBy({ statRef, sources }: StatFilter, mod: ParsedModifier) {
  return (
    sources.some(({ modifier }) => modifier === mod) ||
    // Attack speed isn't listed as a source of DPS
    (/ DPS: #$/.test(statRef) &&
      mod.stats.some(({ stat }) => stat.ref === "#% increased Attack Speed"))
  );
}

function damageOf(item: ParsedItem) {
  return (
    ((item.weaponPHYSICAL ?? 0) + (item.weaponELEMENTAL ?? 0)) *
    (item.weaponAS ?? 1)
  );
}

export function noteToDivines(
  { amount, currency }: NotePrice,
  rates: ExchangeRates,
): number | undefined {
  const rate = rates.toDivine(currency);
  return rate == null ? undefined : rate * amount;
}

export async function priceEssenceCraft(
  candidate: EssenceCandidate,
  baseValue: number,
  rates: ExchangeRates,
  signal: AbortSignal,
): Promise<EssenceCraft | null> {
  const quote = await autoPriceItem(candidate.result, {
    signal,
    maxSearches: 2,
  });
  if (!quote.estimate) return null;
  // Dropped from the search to find more items, so says nothing about the craft
  if (!candidate.searchedBy.some((text) => quote.usedStats.includes(text))) {
    return null;
  }

  // Listings are only asking prices, so count on the one that sells soon
  const sellFor = quote.estimate.quick;
  const revenue = noteToDivines(sellFor, rates);
  if (revenue == null) return null;
  return {
    ...candidate,
    quote,
    sellFor,
    revenue,
    profit: revenue - candidate.route.cost - baseValue,
  };
}
