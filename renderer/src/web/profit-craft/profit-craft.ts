import { computed, shallowRef } from "vue";
import { createGlobalState } from "@vueuse/core";
import { parseClipboard, ParsedItem } from "@/parser";
import { AppConfig } from "@/web/Config";
import { useLeagues } from "@/web/background/Leagues";
import { usePoeninja } from "@/web/background/Prices";
import { itemName, waitForSpareRequests } from "@/web/batch-price/batch";
import {
  autoPriceItem,
  exchangeRates,
  PriceQuote,
} from "@/web/price-check/auto-price";
import { findBenchCrafts, MarketPrice } from "./bench";
import {
  EssenceCraft,
  essenceCandidates,
  NotCraftableReason,
  noteToDivines,
  priceEssenceCraft,
  whyNotCraftable,
} from "./essence-craft";
import type { ProfitCraftWidget } from "./widget";

export interface ItemAdvice {
  name: string;
  state: "pricing" | "done" | "stopped";
  problem?: NotCraftableReason | "no_rates" | "no_demand" | "parse_error";
  error?: string;
  /** Price of the item as it is now */
  base?: PriceQuote;
  /** In divines, zero if there is nothing to compare the item with */
  baseValue: number;
  crafts: EssenceCraft[];
  progress: { done: number; total: number };
}

// Every candidate takes up to two trade searches
const MAX_CANDIDATES = 4;

export const useProfitCraft = createGlobalState(() => {
  const { findPriceByQuery, pricesUpdatedAt, queuePricesFetch } = usePoeninja();
  const advice = shallowRef<ItemAdvice | null>(null);
  let controller: AbortController | undefined;

  function priceOf(refName: string): MarketPrice | undefined {
    const entry = findPriceByQuery({ ns: "ITEM", name: refName });
    if (!entry) return undefined;
    return {
      value: entry.primaryValue,
      volume:
        "volumePrimaryValue" in entry ? entry.volumePrimaryValue : undefined,
    };
  }

  const benchCrafts = computed(() => {
    // The price database itself is not reactive
    if (!pricesUpdatedAt.value) return [];
    const { minMargin } = AppConfig<ProfitCraftWidget>("profit-craft")!;
    return findBenchCrafts(priceOf, minMargin / 100);
  });

  function stop() {
    controller?.abort();
    if (advice.value?.state === "pricing") {
      advice.value = { ...advice.value, state: "stopped" };
    }
  }

  /** One key press reads one item, everything after it is trade searches */
  async function checkItem(clipboard: string) {
    stop();
    const parsed = parseClipboard(clipboard);
    if (parsed.isErr()) {
      advice.value = { ...emptyAdvice(""), problem: "parse_error" };
      return;
    }
    const item = parsed.value;
    const problem = whyNotCraftable(item);
    if (problem) {
      advice.value = { ...emptyAdvice(itemName(item)), problem };
      return;
    }
    controller = new AbortController();
    await priceCrafts(item, controller.signal);
  }

  async function priceCrafts(item: ParsedItem, signal: AbortSignal) {
    let current: ItemAdvice = { ...emptyAdvice(itemName(item)) };
    const update = (changes: Partial<ItemAdvice>) => {
      if (signal.aborted) return;
      current = { ...current, ...changes };
      advice.value = current;
    };

    update({ state: "pricing" });
    try {
      queuePricesFetch();
      await waitForSpareRequests(signal);
      signal.throwIfAborted();

      const league = useLeagues().selectedId.value;
      const rates = exchangeRates();
      if (!league || rates.toDivine("exalted") == null) {
        update({ state: "done", problem: "no_rates" });
        return;
      }
      const candidates = essenceCandidates(item, league, priceOf).slice(
        0,
        MAX_CANDIDATES,
      );
      if (!candidates.length) {
        update({ state: "done", problem: "no_demand" });
        return;
      }
      const total = candidates.length + 1;
      update({ progress: { done: 0, total } });

      const base = await autoPriceItem(item, { signal, maxSearches: 2 });
      const baseValue = base.estimate
        ? (noteToDivines(base.estimate.fair, rates) ?? 0)
        : 0;
      update({ base, baseValue, progress: { done: 1, total } });

      for (const [idx, candidate] of candidates.entries()) {
        await waitForSpareRequests(signal);
        const craft = await priceEssenceCraft(
          candidate,
          baseValue,
          rates,
          signal,
        );
        update({
          crafts: craft
            ? [...current.crafts, craft].sort((a, b) => b.profit - a.profit)
            : current.crafts,
          progress: { done: idx + 2, total },
        });
      }
      update({ state: "done" });
    } catch (e) {
      update({ state: "done", error: (e as Error).message });
    }
  }

  return {
    advice,
    benchCrafts,
    pricesUpdatedAt,
    refreshPrices: queuePricesFetch,
    checkItem,
    stop,
  };
});

function emptyAdvice(name: string): ItemAdvice {
  return {
    name,
    state: "done",
    baseValue: 0,
    crafts: [],
    progress: { done: 0, total: 0 },
  };
}
