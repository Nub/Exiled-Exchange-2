import ITEM_IDS from "./item-ids.json";

/**
 * Hourly history of the Currency Exchange published by GGG, needs no login.
 * https://www.pathofexile.com/developer/docs/reference#currencyexchange
 */
export interface Digest {
  next_change_id: number;
  markets: DigestMarket[];
}

type PerItem = Partial<Record<string, number>>;

interface DigestMarket {
  league: string;
  market_pair: string[];
  volume_traded: PerItem;
  lowest_stock: PerItem;
  highest_stock: PerItem;
  /** Amounts of both items in one trade, such as 5 and 1 */
  lowest_ratio: PerItem;
  highest_ratio: PerItem;
}

/** What everyone who gave `from` for `to` got during one hour */
export interface Trade {
  from: string;
  to: string;
  /** Average amount of `to` for one `from` */
  rate: number;
  /** The same for the least favourable trade */
  worstRate: number;
  /** Amount of `from` that changed hands */
  volume: number;
  /** The least of `to` that was on offer at any time */
  stock: number;
}

/** Trades of one hour by the item that is given, then the one received */
export type HourMarket = Map<string, Map<string, Trade>>;

export function readMarket(digest: Digest, league: string): HourMarket {
  const market: HourMarket = new Map();
  for (const entry of digest.markets) {
    if (entry.league !== league) continue;
    const [a, b] = entry.market_pair;
    addTrade(market, entry, a, b);
    addTrade(market, entry, b, a);
  }
  return market;
}

function addTrade(
  market: HourMarket,
  entry: DigestMarket,
  fromId: string,
  toId: string,
) {
  const from = refNameOf(fromId);
  const to = refNameOf(toId);
  const given = entry.volume_traded[fromId];
  const received = entry.volume_traded[toId];
  // Pairs with offers but without a single trade have zeros
  if (!from || !to || !given || !received) return;

  const rate = received / given;
  const extremes = [entry.lowest_ratio, entry.highest_ratio]
    .map((ratio) => (ratio[toId] ?? 0) / (ratio[fromId] || Infinity))
    .filter((value) => value > 0);

  let trades = market.get(from);
  if (!trades) market.set(from, (trades = new Map()));
  // A few items have two ids, keep the one that is really traded
  if ((trades.get(to)?.volume ?? 0) >= given) return;
  trades.set(to, {
    from,
    to,
    rate,
    worstRate: Math.min(rate, ...extremes),
    volume: given,
    stock: entry.lowest_stock[toId] ?? 0,
  });
}

/** Items that are not known yet are left out, there is no name to show */
function refNameOf(id: string): string | undefined {
  const key = id.slice(id.lastIndexOf("/") + 1);
  return (ITEM_IDS as Partial<Record<string, string>>)[key];
}
