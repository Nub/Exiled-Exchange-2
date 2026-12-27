import { computed, markRaw, reactive, shallowRef } from "vue";
import { createGlobalState } from "@vueuse/core";
import { CLIENT_STRINGS as _$ } from "@/assets/data";
import { parseClipboard, ParsedItem } from "@/parser";
import { AppConfig } from "@/web/Config";
import { Host } from "@/web/background/IPC";
import { useLeagues } from "@/web/background/Leagues";
import { usePoeninja } from "@/web/background/Prices";
import {
  autoPriceItem,
  exchangeRates,
  PriceQuote,
} from "@/web/price-check/auto-price";
import { RATE_LIMIT_RULES } from "@/web/price-check/trade/common";
import { tradeItemToText } from "./item-text";
import { fetchOwnListings, OwnListing, Price } from "./own-listings";
import { suggest, Suggestion } from "./suggest";
import type { BatchPriceWidget } from "./widget";

export interface BatchRow {
  id: number;
  item: ParsedItem;
  name: string;
  key: string;
  listing?: Pick<OwnListing, "price" | "indexed" | "stash">;
  state: "queued" | "pricing" | "priced" | "failed";
  quote?: PriceQuote;
  error?: string;
  isCopied: boolean;
}

export type HoverResult =
  | { type: "added" | "waiting"; row: BatchRow }
  | { type: "copied"; row: BatchRow; price: Price }
  | { type: "no-price"; row: BatchRow }
  | { type: "error"; message: string };

// trade site is down or refuses requests, no point in sending more
const MAX_FAILED_IN_ROW = 3;
const SPARE_REQUESTS = 4;
const RATES_INTERVAL_MS = 10 * 60 * 1000;

export const useBatchPrice = createGlobalState(() => {
  const rows = reactive<BatchRow[]>([]);
  const loading = shallowRef<{ loaded: number; total: number } | null>(null);
  const isPricing = shallowRef(false);
  const error = shallowRef<string | null>(null);
  /** set if trade site didn't return all listings */
  const notLoaded = shallowRef(0);
  const lastHover = shallowRef<HoverResult | null>(null);

  let nextId = 1;
  let lastRatesFetch = 0;
  let loadController: AbortController | undefined;
  let pricingController: AbortController | undefined;

  function addRow(item: ParsedItem, listing?: BatchRow["listing"]) {
    rows.push({
      id: nextId++,
      item: markRaw(item),
      name: itemName(item),
      key: itemKey(item),
      listing,
      state: "queued",
      isCopied: false,
    });
    return rows[rows.length - 1];
  }

  async function loadListings() {
    const league = useLeagues().selectedId.value;
    const accountName = AppConfig().accountName.trim();
    if (loading.value || !league || !accountName) return;

    const controller = new AbortController();
    loadController = controller;
    error.value = null;
    notLoaded.value = 0;
    loading.value = { loaded: 0, total: 0 };
    try {
      const { listings, total } = await fetchOwnListings({
        accountName,
        league,
        signal: controller.signal,
        onProgress: (loaded, total) => {
          loading.value = { loaded, total };
        },
      });
      controller.signal.throwIfAborted();
      const skipped = applyListings(listings);
      notLoaded.value = Math.max(total - listings.length, 0) + skipped;
    } catch (e) {
      if (!controller.signal.aborted) {
        error.value = (e as Error).message;
      }
    } finally {
      if (loadController === controller) {
        loading.value = null;
      }
    }
    startPricing();
  }

  function applyListings(listings: OwnListing[]): number {
    const previous = rows.splice(0);
    let skipped = 0;

    for (const { item, price, indexed, stash } of listings) {
      const parsed = parseClipboard(tradeItemToText(item));
      if (parsed.isErr()) {
        skipped += 1;
        continue;
      }
      const row = addRow(parsed.value, { price, indexed, stash });

      const idx = previous.findIndex((old) => old.key === row.key);
      if (idx === -1) continue;
      const [old] = previous.splice(idx, 1);
      // don't spend requests on the same item twice
      if (old.state === "priced") {
        row.state = "priced";
        row.quote = old.quote;
      }
    }

    // sold and removed listings disappear, items from stash stay
    rows.push(...previous.filter((row) => !row.listing));
    return skipped;
  }

  async function startPricing() {
    if (isPricing.value) return;

    const controller = new AbortController();
    pricingController = controller;
    isPricing.value = true;
    error.value = null;
    let failedInRow = 0;
    try {
      while (!controller.signal.aborted) {
        const row = rows.find((row) => row.state === "queued");
        if (!row) break;
        await prepareRequest(controller.signal);
        if (controller.signal.aborted) break;
        await priceRow(row, controller.signal);
        failedInRow = row.state === "failed" ? failedInRow + 1 : 0;
        if (failedInRow === MAX_FAILED_IN_ROW) {
          error.value = row.error!;
          break;
        }
      }
    } finally {
      isPricing.value = false;
    }
  }

  async function prepareRequest(signal: AbortSignal) {
    const { queuePricesFetch } = usePoeninja();
    // without rates prices in different currencies can't be compared
    if (Date.now() - lastRatesFetch > RATES_INTERVAL_MS) {
      lastRatesFetch = Date.now();
      queuePricesFetch();
    }
    await waitForSpareRequests(signal);
  }

  async function priceRow(row: BatchRow, signal: AbortSignal) {
    row.state = "pricing";
    row.error = undefined;
    try {
      row.quote = markRaw(await autoPriceItem(row.item, { signal }));
      row.state = "priced";
    } catch (e) {
      if (signal.aborted) {
        row.state = "queued";
      } else {
        row.state = "failed";
        row.error = (e as Error).message;
      }
    }
  }

  function stop() {
    loadController?.abort();
    pricingController?.abort();
  }

  function retry(row: BatchRow) {
    if (row.state === "pricing") return;
    row.state = "queued";
    startPricing();
  }

  function remove(row: BatchRow) {
    const idx = rows.findIndex((other) => other.id === row.id);
    if (idx !== -1) rows.splice(idx, 1);
  }

  function clear() {
    stop();
    rows.splice(0);
    error.value = null;
    notLoaded.value = 0;
    lastHover.value = null;
  }

  function suggestionFor(row: BatchRow): Suggestion | undefined {
    if (!row.quote) return undefined;
    const { toDivine } = exchangeRates();
    return suggest({
      quote: row.quote,
      listing: row.listing,
      slowAfterDays: AppConfig<BatchPriceWidget>("batch-price")!.slowAfterDays,
      now: Date.now(),
      toValue: ({ amount, currency }) => {
        const rate = toDivine(currency);
        return rate && rate * amount;
      },
    });
  }

  /**
   * One key press reads one item. New item is added to the list,
   * and for the one with known price it's ready to be pasted in the game.
   */
  function handleHover(clipboard: string): HoverResult {
    lastHover.value = _handleHover(clipboard);
    return lastHover.value;
  }

  function _handleHover(clipboard: string): HoverResult {
    const parsed = parseClipboard(clipboard);
    if (parsed.isErr()) return { type: "error", message: parsed.error };

    const row = findRow(rows, parsed.value);
    if (!row) {
      const added = addRow(parsed.value);
      startPricing();
      return { type: "added", row: added };
    }
    if (row.state === "queued" || row.state === "pricing") {
      if (!isPricing.value) startPricing();
      return { type: "waiting", row };
    }

    const price = suggestionFor(row)?.price;
    if (!price) return { type: "no-price", row };
    copyPrice(row, price);
    return { type: "copied", row, price };
  }

  function copyPrice(row: BatchRow, price: Price) {
    Host.sendEvent({
      name: "CLIENT->MAIN::user-action",
      payload: { action: "copy-text", text: String(price.amount) },
    });
    row.isCopied = true;
  }

  return {
    rows,
    loading,
    isPricing,
    error,
    notLoaded,
    lastHover,
    pricedCount: computed(
      () =>
        rows.filter((row) => row.state === "priced" || row.state === "failed")
          .length,
    ),
    loadListings,
    startPricing,
    stop,
    retry,
    remove,
    clear,
    suggestionFor,
    handleHover,
  };
});

/** Leave some requests, so usual price check works while the list is priced */
function hasSpareRequests() {
  return [...RATE_LIMIT_RULES.SEARCH, ...RATE_LIMIT_RULES.FETCH].every(
    ({ available, max }) => available >= Math.min(SPARE_REQUESTS, max),
  );
}

/** Resolves early when aborted */
export async function waitForSpareRequests(signal: AbortSignal) {
  const { initialLoading } = usePoeninja();
  while (!signal.aborted && (initialLoading() || !hasSpareRequests())) {
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

export function itemName(item: ParsedItem): string {
  // name of the rare item isn't a part of parsed item
  let lines = item.rawText.split(/\r?\n/).slice(2);
  if (lines[0]?.startsWith(_$.CANNOT_USE_ITEM)) {
    lines = lines.slice(2);
  }
  const [name, baseType] = lines.slice(0, lines.indexOf("--------"));
  return baseType ? `${name}, ${baseType}` : (name ?? item.info.name);
}

/** Same for the item copied in the game and received from the trade site */
export function itemKey(item: ParsedItem): string {
  const stats = item.statsByType
    .map(({ type, stat, sources }) => {
      const value = sources.reduce(
        (sum, source) => sum + (source.contributes?.value ?? 0),
        0,
      );
      return `${type}:${stat.ref}:${Math.round(value * 100) / 100}`;
    })
    .sort();
  return JSON.stringify([
    itemName(item),
    item.itemLevel,
    item.quality ?? 0,
    item.gemLevel,
    Boolean(item.isCorrupted),
    stats,
  ]);
}

export function findRow(rows: BatchRow[], item: ParsedItem) {
  const key = itemKey(item);
  const exact = rows.find((row) => row.key === key);
  if (exact) return exact;

  // name of a rare item is random, enough to recognize it
  // even if some modifier is shown differently on the trade site
  if (item.rarity !== "Rare" || item.isUnidentified) return undefined;
  const name = itemName(item);
  const sameName = rows.filter(
    (row) => row.name === name && row.item.itemLevel === item.itemLevel,
  );
  return sameName.length === 1 ? sameName[0] : undefined;
}
