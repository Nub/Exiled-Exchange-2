import { Host } from "@/web/background/IPC";
import {
  adjustRateLimits,
  getTradeEndpoint,
  RATE_LIMIT_RULES,
  TradeResponse,
} from "@/web/price-check/trade/common";
import { RateLimiter } from "@/web/price-check/trade/RateLimiter";
import type { SearchResult } from "@/web/price-check/trade/pathofexile-trade";
import type { TradeItem } from "./item-text";

const FETCH_SIZE = 10;

export interface Price {
  amount: number;
  currency: string;
}

/** Price that seller has set, as shown in the item text: `~b/o 10 divine` */
export function parsePriceNote(note?: string): Price | undefined {
  const match = note?.trim().match(/^~(?:b\/o|price) (\d+(?:\.\d+)?) (\S+)$/);
  return match ? { amount: Number(match[1]), currency: match[2] } : undefined;
}

export interface OwnListing {
  id: string;
  item: TradeItem;
  indexed: string;
  price?: Price;
  stash?: { name: string; x: number; y: number };
}

interface FetchedListing {
  id: string;
  item: TradeItem;
  listing: {
    indexed: string;
    price?: Price | null;
    stash?: OwnListing["stash"];
  };
}

// One search returns no more than 100 ids, a different order gives other ones.
const SORT_ORDERS: Array<Record<string, string>> = [
  { indexed: "asc" },
  { indexed: "desc" },
  { price: "asc" },
  { price: "desc" },
];

/** Everything that is publicly listed by the account, no game input needed */
export async function fetchOwnListings(opts: {
  accountName: string;
  league: string;
  signal: AbortSignal;
  onProgress: (loaded: number, total: number) => void;
}): Promise<{ listings: OwnListing[]; total: number }> {
  const listings = new Map<string, OwnListing>();
  let total = 0;

  for (const sort of SORT_ORDERS) {
    const search = await searchAccount(opts, sort);
    total = Math.max(total, search.total);

    const ids = search.result.filter((id) => !listings.has(id));
    for (let i = 0; i < ids.length; i += FETCH_SIZE) {
      for (const entry of await fetchListings(
        search.id,
        ids.slice(i, i + FETCH_SIZE),
        opts.signal,
      )) {
        listings.set(entry.id, entry);
      }
      opts.onProgress(listings.size, total);
    }

    if (search.result.length >= search.total || listings.size >= total) break;
  }

  return { listings: Array.from(listings.values()), total };
}

async function searchAccount(
  opts: { accountName: string; league: string; signal: AbortSignal },
  sort: Record<string, string>,
): Promise<SearchResult> {
  await RateLimiter.waitMulti(RATE_LIMIT_RULES.SEARCH);
  opts.signal.throwIfAborted();

  const response = await Host.proxy(
    `${getTradeEndpoint()}/api/trade2/search/${opts.league}`,
    {
      method: "POST",
      headers: {
        "Accept": "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        query: {
          status: { option: "any" },
          stats: [{ type: "and", filters: [] }],
          filters: {
            trade_filters: {
              filters: { account: { input: opts.accountName } },
            },
          },
        },
        sort,
      }),
      signal: opts.signal,
    },
  );
  adjustRateLimits(RATE_LIMIT_RULES.SEARCH, response.headers);

  const data = (await response.json()) as TradeResponse<SearchResult>;
  if (data.error) throw new Error(data.error.message);
  return data;
}

async function fetchListings(
  queryId: string,
  ids: string[],
  signal: AbortSignal,
): Promise<OwnListing[]> {
  await RateLimiter.waitMulti(RATE_LIMIT_RULES.FETCH);
  signal.throwIfAborted();

  const response = await Host.proxy(
    `${getTradeEndpoint()}/api/trade2/fetch/${ids.join(",")}?query=${queryId}`,
    { signal },
  );
  adjustRateLimits(RATE_LIMIT_RULES.FETCH, response.headers);

  const data = (await response.json()) as TradeResponse<{
    result: Array<FetchedListing | null>;
  }>;
  if (data.error) throw new Error(data.error.message);

  return data.result
    .filter((entry) => entry != null)
    .map(({ id, item, listing }) => ({
      id,
      item,
      indexed: listing.indexed,
      price: listing.price
        ? { amount: listing.price.amount, currency: listing.price.currency }
        : parsePriceNote(item.note),
      stash: listing.stash,
    }));
}
