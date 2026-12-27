/** Item prices in divines */
export interface MarketPrice {
  value: number;
  /** Value traded on the currency exchange, undefined if not known */
  volume?: number;
}

export type PriceOf = (refName: string) => MarketPrice | undefined;

/** The cheapest way to get one item: buy it, or buy a lower tier and forge */
export interface Route {
  buy: string;
  count: number;
  cost: number;
  /** Every item on the way from the bought one to the result */
  path: string[];
}

export interface BenchCraft {
  output: string;
  route: Route;
  revenue: number;
  profit: number;
  /** Profit relative to the cost */
  margin: number;
  /** How many can be crafted without moving the market, 0 if barely traded */
  batch: number;
}

const FORGE_INPUTS = 3;
// 9 items for one result, longer chains take too many clicks
const MAX_FORGES_DEEP = 2;
const VOLUME_SHARE = 0.05;
const MAX_BATCH = 20;

const EMOTIONS = [
  "Diluted Liquid Ire",
  "Diluted Liquid Guilt",
  "Diluted Liquid Greed",
  "Liquid Paranoia",
  "Liquid Envy",
  "Liquid Disgust",
  "Liquid Despair",
  "Concentrated Liquid Fear",
  "Concentrated Liquid Suffering",
  "Concentrated Liquid Isolation",
];

const ESSENCES = [
  "Essence of Abrasion",
  "Essence of Alacrity",
  "Essence of Battle",
  "Essence of Command",
  "Essence of Electricity",
  "Essence of Enhancement",
  "Essence of Flames",
  "Essence of Grounding",
  "Essence of Haste",
  "Essence of Ice",
  "Essence of Insulation",
  "Essence of Opulence",
  "Essence of Ruin",
  "Essence of Seeking",
  "Essence of Sorcery",
  "Essence of Thawing",
  "Essence of the Body",
  "Essence of the Infinite",
  "Essence of the Mind",
];

const RUNES = [
  "Adept Rune",
  "Body Rune",
  "Desert Rune",
  "Glacial Rune",
  "Inspiration Rune",
  "Iron Rune",
  "Mind Rune",
  "Rebirth Rune",
  "Resolve Rune",
  "Robust Rune",
  "Stone Rune",
  "Storm Rune",
  "Vision Rune",
  "Ward Rune",
];

/**
 * Three of the same item make one of the next. Only recipes with a certain
 * result: Soul Cores and Catalysts give a random one, and neither Perfect
 * Essences nor Perfect Runes can be made this way.
 */
export const BENCH_LADDERS: string[][] = [
  EMOTIONS,
  ...[...ESSENCES, ...RUNES].map((name) => [
    `Lesser ${name}`,
    name,
    `Greater ${name}`,
  ]),
  // Doesn't have a lesser tier
  ["Charging Rune", "Greater Charging Rune"],
];

function routesTo(output: string, priceOf: PriceOf): Route[] {
  const ladder = BENCH_LADDERS.find((names) => names.includes(output));
  if (!ladder) {
    const price = priceOf(output);
    return price
      ? [{ buy: output, count: 1, cost: price.value, path: [output] }]
      : [];
  }

  const outputIdx = ladder.indexOf(output);
  const routes: Route[] = [];
  for (let deep = 0; deep <= Math.min(MAX_FORGES_DEEP, outputIdx); ++deep) {
    const buy = ladder[outputIdx - deep];
    const price = priceOf(buy);
    if (!price) continue;
    const count = FORGE_INPUTS ** deep;
    routes.push({
      buy,
      count,
      cost: price.value * count,
      path: ladder.slice(outputIdx - deep, outputIdx + 1),
    });
  }
  return routes;
}

export function cheapestRoute(
  output: string,
  priceOf: PriceOf,
): Route | undefined {
  return routesTo(output, priceOf).sort((a, b) => a.cost - b.cost)[0];
}

/** Crafts that sell for more than their materials, best batch first */
export function findBenchCrafts(
  priceOf: PriceOf,
  minMargin: number,
): BenchCraft[] {
  const crafts: BenchCraft[] = [];
  for (const output of BENCH_LADDERS.flat()) {
    const price = priceOf(output);
    const route = cheapestRoute(output, priceOf);
    if (!price || !route || route.count === 1 || route.cost <= 0) continue;

    const profit = price.value - route.cost;
    const margin = profit / route.cost;
    if (margin < minMargin) continue;
    crafts.push({
      output,
      route,
      revenue: price.value,
      profit,
      margin,
      batch: batchSize(route, price, priceOf(route.buy)!),
    });
  }
  return crafts.sort(
    (a, b) => b.profit * b.batch - a.profit * a.batch || b.profit - a.profit,
  );
}

function batchSize(route: Route, output: MarketPrice, input: MarketPrice) {
  const fits = (volume: number | undefined, value: number) =>
    volume == null ? 0 : Math.floor((volume * VOLUME_SHARE) / value);
  return Math.min(
    MAX_BATCH,
    fits(output.volume, output.value),
    fits(input.volume, route.cost),
  );
}
