import { computed, markRaw, reactive, shallowRef } from "vue";
import { createGlobalState } from "@vueuse/core";
import type { IpcEvent } from "@ipc/types";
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
import {
  fetchOwnListings,
  OwnListing,
  parsePriceNote,
  Price,
} from "./own-listings";
import { suggest, Suggestion } from "./suggest";
import type { BatchPriceWidget } from "./widget";

export interface BatchRow {
  id: number;
  item: ParsedItem;
  name: string;
  key: string;
  /** without `indexed` it is known only from the text of the item */
  listing?: Partial<Pick<OwnListing, "price" | "indexed" | "stash">>;
  state: "queued" | "pricing" | "priced" | "failed";
  quote?: PriceQuote;
  error?: string;
  /** new price was entered in the game */
  isApplied: boolean;
}

export interface Selected {
  type: "selected";
  row: BatchRow;
  price: Price;
  /**
   * Currency in the price window can't be seen by the app. Unless it stays
   * the same, player has to choose it and confirm the price.
   */
  confirm: boolean;
}

export type Notice =
  | {
      type: "added" | "waiting" | "no-price" | "keep" | "applied";
      row: BatchRow;
    }
  | Selected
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
  /** result of the last key press or click, shown over the game */
  const notice = shallowRef<Notice | null>(null);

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
      isApplied: false,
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
    rows.push(...previous.filter((row) => !row.listing?.indexed));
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
    row.isApplied = false;
    startPricing();
  }

  function remove(row: BatchRow) {
    const idx = rows.findIndex((other) => other.id === row.id);
    if (idx !== -1) rows.splice(idx, 1);
    if (
      notice.value &&
      "row" in notice.value &&
      notice.value.row.id === row.id
    ) {
      notice.value = null;
    }
  }

  function clear() {
    stop();
    rows.splice(0);
    error.value = null;
    notLoaded.value = 0;
    notice.value = null;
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
   * and for the one with known price it's ready to be entered in the game.
   */
  function handleHover(clipboard: string): Notice {
    notice.value = _handleHover(clipboard);
    return notice.value;
  }

  function _handleHover(clipboard: string): Notice {
    const parsed = parseClipboard(clipboard);
    if (parsed.isErr()) return { type: "error", message: parsed.error };

    const price = parsePriceNote(parsed.value.note);
    const row = findRow(rows, parsed.value);
    if (!row) {
      const added = addRow(parsed.value, price && { price });
      startPricing();
      return { type: "added", row: added };
    }
    // could be changed since the listing was loaded
    if (price) row.listing = { ...row.listing, price };

    if (row.state === "queued" || row.state === "pricing") {
      if (!isPricing.value) startPricing();
      return { type: "waiting", row };
    }
    const result = selectPrice(row);
    if (result.type === "selected") {
      // can be pasted if there is no hotkey to enter it
      sendUserAction({
        action: "copy-text",
        text: String(result.price.amount),
      });
    }
    return result;
  }

  function selectPrice(row: BatchRow): Notice {
    const suggestion = suggestionFor(row);
    if (!suggestion?.price) return { type: "no-price", row };
    const { action, price } = suggestion;
    if (action === "keep") return { type: "keep", row };
    return {
      type: "selected",
      row,
      price,
      confirm:
        action !== "manual" && price.currency === row.listing?.price?.currency,
    };
  }

  /** Click on the item in the list, its price window is opened by the player */
  function startReprice(row: BatchRow) {
    notice.value = selectPrice(row);
    sendUserAction({
      action: "stash-search",
      text: `"${row.name.split(", ")[0]}"`,
    });
  }

  /** One key press enters one price, and only once */
  function applySelected() {
    if (notice.value?.type !== "selected") return;
    const { row, price, confirm } = notice.value;
    sendUserAction({
      action: "type-price",
      text: String(price.amount),
      confirm,
    });
    row.isApplied = true;
    notice.value = { type: "applied", row };
  }

  function dismissNotice() {
    notice.value = null;
  }

  return {
    rows,
    loading,
    isPricing,
    error,
    notLoaded,
    notice,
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
    startReprice,
    applySelected,
    dismissNotice,
  };
});

function sendUserAction(
  payload: Extract<IpcEvent, { name: "CLIENT->MAIN::user-action" }>["payload"],
) {
  Host.sendEvent({ name: "CLIENT->MAIN::user-action", payload });
}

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
