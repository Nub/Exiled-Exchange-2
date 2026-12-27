import { ItemRarity, ParsedItem } from "@/parser";
import { AppConfig } from "@/web/Config";
import { useLeagues } from "@/web/background/Leagues";
import { usePoeninja } from "@/web/background/Prices";
import type { PriceCheckWidget } from "@/web/overlay/interfaces";
import { createFilters } from "../filters/create-item-filters";
import { createPresets } from "../filters/create-presets";
import { createExactStatFilters } from "../filters/create-stat-filters";
import type { FilterPreset, StatFilter } from "../filters/interfaces";
import { presetOptionsFromConfig } from "../filters/preset-options";
import { apiToSatisfySearch } from "../trade/common";
import {
  createTradeRequest,
  PricingResult,
  requestResults,
  requestTradeResultList,
} from "../trade/pathofexile-trade";
import { getCurrencyDetailsId, getDetailsId } from "../trends/getDetailsId";
import {
  divineToNote,
  estimatePrice,
  ExchangeRates,
  PriceEstimate,
} from "./estimate";
import {
  canRankStats,
  enableOnly,
  pickDesirable,
  RankedStat,
  rankStats,
} from "./select-stats";

export type {
  ExchangeRates,
  NotePrice,
  NoteCurrency,
  PriceEstimate,
} from "./estimate";

export interface PriceQuote {
  source: "trade" | "poe.ninja" | "none";
  /** Price of the item (whole stack if it is stackable), null when there is nothing to compare with */
  estimate: PriceEstimate | null;
  /** Trade searches spent */
  searches: number;
  /** Total results of the search that the estimate is based on */
  matched: number;
  /** Stats the item was searched by */
  usedStats: string[];
  /** Id of the search on the trade site */
  searchId?: string;
}

export interface AutoPriceOptions {
  /** Default 3, more than one is used only if results are not conclusive */
  maxSearches?: number;
  /**
   * Compare a white or magic item only with others that are bought to craft on:
   * same rarity, base, item level, best tiers, extra sockets and quality
   */
  asBase?: boolean;
  signal?: AbortSignal;
}

const MIN_SELLERS = 5;
const TOO_MANY_RESULTS = 300;
const FETCH_BATCH = 10;
const MAX_FETCHED = 40;

/** Prices an item without UI, waits for its turn if rate limited */
export async function autoPriceItem(
  item: ParsedItem,
  opts: AutoPriceOptions = {},
): Promise<PriceQuote> {
  const { signal, maxSearches = 3, asBase = false } = opts;
  signal?.throwIfAborted();

  const league = useLeagues().selectedId.value;
  if (!league) throw new Error("League is not selected");

  if (asBase) {
    const options = presetOptionsFromConfig(league);
    return search(
      item,
      {
        id: "filters.preset_base_item",
        filters: createFilters(item, {
          ...options,
          currency: null,
          exact: true,
        }),
        stats: createExactStatFilters(item, item.statsByType, options),
      },
      signal,
    );
  }

  const { presets, active } = createPresets(item, {
    ...presetOptionsFromConfig(league),
    // User preferences for manual search would only get in the way
    defaultAllSelected: false,
    autoSelectStats: true,
    currency: null,
  });
  const preset = presets.find(({ id }) => id === active)!;

  if (apiToSatisfySearch(item, preset.stats, preset.filters) === "bulk") {
    return priceFromNinja(item);
  }
  if (item.rarity === ItemRarity.Unique && item.info.unique == null) {
    // Unidentified, can be any of the uniques with this base
    return nothingFound(0);
  }

  // Empty for items that are not compared by a few best stats
  const ranked = canRankStats(item) ? rankStats(item, preset.stats) : [];
  let best: PriceQuote | null = null;
  let searches = 0;
  let next: SearchPlan | null = {
    kind: "initial",
    selected: pickDesirable(item, ranked),
  };

  while (next && searches < Math.max(1, maxSearches)) {
    const plan: SearchPlan = next;
    if (ranked.length) enableOnly(preset.stats, plan.selected);
    const quote = await search(item, preset, signal);
    searches += 1;

    if (plan.kind === "loosened" && quote.estimate) {
      // Found items are worse than this one
      quote.estimate.confidence = "low";
    }
    if (isBetterQuote(quote, best)) best = quote;
    next = ranked.length ? planNext(plan, quote, ranked) : null;
  }

  return best!.estimate ? { ...best!, searches } : nothingFound(searches);
}

function nothingFound(searches: number): PriceQuote {
  return {
    source: "none",
    estimate: null,
    searches,
    matched: 0,
    usedStats: [],
  };
}

interface SearchPlan {
  kind: "initial" | "loosened" | "tightened";
  selected: RankedStat[];
}

function planNext(
  prev: SearchPlan,
  quote: PriceQuote,
  ranked: RankedStat[],
): SearchPlan | null {
  const sellers = quote.estimate
    ? quote.estimate.sampleSize + quote.estimate.excluded
    : 0;

  if (sellers < MIN_SELLERS) {
    // Went too far, results of the previous search are used
    if (prev.kind === "tightened") return null;

    const selected =
      prev.selected.length > 2 ? prev.selected.slice(0, -1) : prev.selected;
    const changed = loosenRolls(selected.map(({ filter }) => filter));
    return changed || selected !== prev.selected
      ? { kind: "loosened", selected }
      : null;
  }

  if (prev.kind !== "loosened" && quote.matched > TOO_MANY_RESULTS) {
    // The cheapest ones may lack what makes this item better
    const extra = ranked.find(
      (stat) =>
        !prev.selected.includes(stat) && stat.score >= ranked[0].score * 0.3,
    );
    return extra
      ? { kind: "tightened", selected: [...prev.selected, extra] }
      : null;
  }
  return null;
}

function isBetterQuote(quote: PriceQuote, best: PriceQuote | null) {
  if (!best?.estimate) return true;
  if (!quote.estimate) return false;
  return (
    quote.estimate.sampleSize >= MIN_SELLERS ||
    quote.estimate.sampleSize > best.estimate.sampleSize
  );
}

/** Allows rolls worse than on the item by further 10% */
function loosenRolls(filters: StatFilter[]): boolean {
  let changed = false;
  for (const { roll } of filters) {
    if (!roll) continue;
    const step = Math.abs(roll.value) * 0.1;
    const round = (value: number) =>
      roll.dp ? Number(value.toFixed(2)) : Math.floor(value);
    if (typeof roll.min === "number") {
      const min = round(roll.min - step);
      changed ||= min !== roll.min;
      roll.min = min;
    }
    if (typeof roll.max === "number") {
      const max = -round(-(roll.max + step));
      changed ||= max !== roll.max;
      roll.max = max;
    }
  }
  return changed;
}

async function search(
  item: ParsedItem,
  { filters, stats }: FilterPreset,
  signal: AbortSignal | undefined,
): Promise<PriceQuote> {
  signal?.throwIfAborted();
  const found = await requestTradeResultList(
    createTradeRequest(filters, stats, item),
    filters.trade.league,
    { waitInQueue: true },
  );

  const rates = exchangeRates();
  const listings: PricingResult[] = [];
  let estimate: PriceEstimate | null = null;
  for (
    let from = 0;
    from < Math.min(found.result.length, MAX_FETCHED);
    from += FETCH_BATCH
  ) {
    signal?.throwIfAborted();
    listings.push(
      ...(await requestResults(
        found.id,
        found.result.slice(from, from + FETCH_BATCH),
        { accountName: AppConfig().accountName },
      )),
    );
    estimate = estimatePrice(listings, rates);
    // First two are always needed to see past the cheapest outliers
    if (from >= FETCH_BATCH && (estimate?.sampleSize ?? 0) >= 8) break;
  }

  return {
    source: "trade",
    estimate,
    searches: 1,
    matched: found.total,
    usedStats: stats.filter((s) => !s.disabled && !s.hidden).map((s) => s.text),
    searchId: found.id,
  };
}

function priceFromNinja(item: ParsedItem): PriceQuote {
  const query = getDetailsId(item);
  const entry = query && usePoeninja().findPriceByQuery(query);
  if (!entry) return nothingFound(0);

  const rates = exchangeRates();
  const value = entry.primaryValue * (item.stackSize?.value ?? 1);
  const price = divineToNote(value, rates);
  // Can't ask for less than one exalted
  const isTooCheap = value < (rates.toDivine("exalted") ?? 0) * 0.5;
  return {
    ...nothingFound(0),
    source: "poe.ninja",
    estimate: {
      quick: price,
      fair: price,
      patient: price,
      confidence: isTooCheap ? "low" : "high",
      sampleSize: 0,
      excluded: 0,
    },
  };
}

export function exchangeRates(): ExchangeRates {
  const { findPriceByQuery } = usePoeninja();
  const known = new Map<string, number | undefined>([["divine", 1]]);
  return {
    toDivine(currency) {
      if (!known.has(currency)) {
        known.set(
          currency,
          findPriceByQuery(getCurrencyDetailsId(currency))?.primaryValue,
        );
      }
      return known.get(currency);
    },
    coreCurrency: AppConfig<PriceCheckWidget>("price-check")!.coreCurrency,
  };
}
