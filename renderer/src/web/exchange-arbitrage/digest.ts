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
  /** Most of `from` that was on offer, a new order waits behind it */
  queue: number;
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
    queue: entry.highest_stock[fromId] ?? 0,
  });
}

/** Items that are not known yet are left out, there is no name to show */
function refNameOf(id: string): string | undefined {
  const key = id.slice(id.lastIndexOf("/") + 1);
  return (ITEM_IDS as Partial<Record<string, string>>)[key];
}

/** An item sold for a currency that few use for it has a chance price */
const MIN_PAIR_SHARE = 0.05;

/**
 * Prices to plan with: the less favourable of the newest hour and the average
 * of all hours. Volume and queue are for one hour. Pairs that hold only a small
 * part of an item's trades are left out. Their prices are far off, because the
 * trades are made by the few people who don't compare.
 * @param hours newest first
 */
export function summarize(hours: HourMarket[], hubs: string[]): HourMarket {
  const market: HourMarket = new Map();
  for (const [from, trades] of hours[0] ?? []) {
    const summaries = new Map<string, Trade>();
    for (const [to, trade] of trades) {
      const isUsual = [from, to].every(
        (item) =>
          hubs.includes(item) ||
          shareOfTrades(hours, item, item === from ? to : from) >=
            MIN_PAIR_SHARE,
      );
      if (!isUsual) continue;

      const given = sum(hours, (hour) => hour.get(from)?.get(to)?.volume);
      const received = sum(hours, (hour) => hour.get(to)?.get(from)?.volume);
      const rate = Math.min(trade.rate, received / given);
      summaries.set(to, {
        ...trade,
        rate,
        worstRate: Math.min(rate, trade.worstRate),
        volume: given / hours.length,
      });
    }
    market.set(from, summaries);
  }
  return market;
}

function shareOfTrades(hours: HourMarket[], item: string, other: string) {
  const inPair = sum(hours, (hour) => hour.get(item)?.get(other)?.volume);
  const total = sum(hours, (hour) =>
    sum([...(hour.get(item)?.values() ?? [])], (trade) => trade.volume),
  );
  return inPair / total;
}

function sum<T>(list: T[], valueOf: (entry: T) => number | undefined) {
  return list.reduce((total, entry) => total + (valueOf(entry) ?? 0), 0);
}
