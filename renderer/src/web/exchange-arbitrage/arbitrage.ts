import { CONVERSIONS, Conversion } from "./conversions";
import { HourMarket, summarize, Trade } from "./digest";
import { GOLD_FEES } from "./gold-fees";

/** Currencies that almost everything is traded for, loops start with them */
const EXALTED = "Exalted Orb";
const DIVINE = "Divine Orb";
const HUBS = [EXALTED, "Chaos Orb", DIVINE];

const MAX_ITEM_TRADES = 3;
const MAX_CONVERSIONS = 2;
/** Of what is traded in an hour, more would move the price or take a day */
const VOLUME_SHARE = 0.3;
/** In hours, prices don't stay the same for longer */
const MAX_WAIT = 24;
/** Loops through two items are compared only for the best of each */
const BEST_PATHS = 12;
/** A longer loop has to return this many times what its parts do */
const LONGER_IS_WORTH = 1.08;
const SIZES_TO_TRY = 200;
/** Three times a third is 2.9999999999999996 */
const ROUNDING_ERROR = 1e-6;

type Step =
  | { type: "trade"; from: string; to: string }
  | { type: "convert"; from: string; to: string; conversion: Conversion };

interface Path {
  steps: Step[];
  /** Amount of the last item for one of the first */
  rate: number;
}

export type PlanStep = Step & {
  gives: number;
  gets: number;
  /** Hours until the offers that are already there are sold */
  wait: number;
};

export interface Loop {
  /** Same for the same loop at any hour */
  id: string;
  steps: PlanStep[];
  start: string;
  spent: number;
  earned: number;
  /** In divines */
  profit: number;
  /** Profit in Exalted Orbs for 100,000 gold, undefined if a fee isn't known */
  perGold?: number;
  /** Profit relative to the cost, after rounding to whole items */
  margin: number;
  /** The same if every trade gets the least favourable price of the hour */
  worstMargin: number;
  /** Hours when it earned a profit, out of the ones when it was possible */
  hoursGood: number;
  hoursSeen: number;
  /** Hours for all steps, if nothing changes meanwhile */
  wait: number;
  gold: number;
  /** Items with a gold fee that isn't known and isn't included */
  goldUnknown: string[];
}

export type RankBy = "profit" | "gold";

export interface LoopOptions {
  minMargin: number;
  /** Most to spend on one run, in divines */
  budget: number;
  /** Most gold to pay for one run, no limit by default */
  maxGold?: number;
  rankBy?: RankBy;
}

const CONVERSIONS_FROM = new Map<string, Conversion[]>();
for (const conversion of CONVERSIONS) {
  const known = CONVERSIONS_FROM.get(conversion.from) ?? [];
  CONVERSIONS_FROM.set(conversion.from, [...known, conversion]);
}

/**
 * Chains of trades and conversions that end with more of the currency they
 * start with, most profitable run first.
 * @param hours newest first
 */
export function findLoops(
  hours: HourMarket[],
  { minMargin, budget, maxGold = Infinity, rankBy = "profit" }: LoopOptions,
): Loop[] {
  if (!hours.length) return [];
  const market = summarize(hours, HUBS);

  const loops: Loop[] = [];
  for (const path of candidatePaths(market, 1 + minMargin)) {
    const loop = planLoop(path.steps, market, budget, maxGold);
    if (!loop || loop.margin < minMargin || loop.wait > MAX_WAIT) continue;

    const margins = hours
      .map((hour) => rateOf(path.steps, hour))
      .filter((rate): rate is number => rate !== undefined);
    loop.hoursSeen = margins.length;
    loop.hoursGood = margins.filter((rate) => rate > 1).length;
    // Averages of one hour differ by chance, a real gap shows up again
    if (hours.length > 1 && loop.hoursGood < 2) continue;
    if (loop.hoursGood * 2 <= loop.hoursSeen) continue;
    loops.push(loop);
  }
  const rankOf = (loop: Loop) =>
    rankBy === "gold" ? (loop.perGold ?? -1) : loop.profit;
  return bestPerItems(
    loops.sort((a, b) => rankOf(b) - rankOf(a) || b.profit - a.profit),
  );
}

/** The same items through other currencies are the same opportunity */
function bestPerItems(loops: Loop[]): Loop[] {
  const seen = new Set<string>();
  return loops.filter((loop) => {
    const items = loop.steps
      .map((step) => step.to)
      .filter((name) => !HUBS.includes(name));
    const key = items.sort().join();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function tradeOf(market: HourMarket, from: string, to: string) {
  return market.get(from)?.get(to);
}

function candidatePaths(market: HourMarket, minRate: number): Path[] {
  const found: Path[] = [];
  const closings = new Map<string, Path>();
  for (const from of HUBS) {
    for (const to of HUBS) {
      const path = bestHubPath(market, from, to);
      if (path) closings.set(`${from}>${to}`, path);
    }
  }

  // Between the currencies alone, both directions
  const [first, ...others] = HUBS;
  for (const [a, b] of [others, [...others].reverse()]) {
    const path = pathOf([first, a, b, first], market);
    if (path) found.push(path);
  }

  // Through one item and back to the start
  const byEnds = new Map<string, Path[]>();
  for (const from of HUBS) {
    for (const path of itemPaths(market, from)) {
      const to = path.steps[path.steps.length - 1].to;
      const ends = `${from}>${to}`;
      byEnds.set(ends, [...(byEnds.get(ends) ?? []), path]);
      if (to === from) {
        found.push(path);
      } else {
        const closing = closings.get(`${to}>${from}`);
        if (closing) found.push(join(path, closing));
      }
    }
  }

  // Out through one item and back through another
  const bestOf = (from: string, to: string) =>
    (byEnds.get(`${from}>${to}`) ?? [])
      .sort((a, b) => b.rate - a.rate)
      .slice(0, BEST_PATHS);
  for (const [idx, a] of HUBS.entries()) {
    for (const b of HUBS.slice(idx + 1)) {
      const there = closings.get(`${a}>${b}`)?.rate ?? 0;
      const back = closings.get(`${b}>${a}`)?.rate ?? 0;
      for (const out of bestOf(a, b)) {
        for (const home of bestOf(b, a)) {
          const items = new Set(out.steps.map((step) => step.to));
          if (home.steps.some((s) => s.to !== a && items.has(s.to))) continue;
          const path = join(out, home);
          const best = Math.max(1, out.rate * back, there * home.rate);
          if (path.rate > best * LONGER_IS_WORTH) found.push(path);
        }
      }
    }
  }
  return found.filter((path) => path.rate >= minRate);
}

function join(a: Path, b: Path): Path {
  return { steps: [...a.steps, ...b.steps], rate: a.rate * b.rate };
}

function pathOf(names: string[], market: HourMarket): Path | undefined {
  const steps = names
    .slice(1)
    .map((to, idx): Step => ({ type: "trade", from: names[idx], to }));
  const rate = rateOf(steps, market);
  return rate === undefined ? undefined : { steps, rate };
}

/** Directly or through the third currency, whichever gives more */
function bestHubPath(market: HourMarket, from: string, to: string) {
  if (from === to) return undefined;
  const third = HUBS.find((hub) => hub !== from && hub !== to)!;
  return [pathOf([from, to], market), pathOf([from, third, to], market)]
    .filter((path): path is Path => path !== undefined)
    .sort((a, b) => b.rate - a.rate)[0];
}

/** From one currency through other items until the first currency after that */
function itemPaths(market: HourMarket, start: string): Path[] {
  const found: Path[] = [];

  function walk(path: Path, trades: number, conversions: number) {
    const { from: previous, to: item } = path.steps[path.steps.length - 1];
    const seen = (name: string) =>
      name === previous || path.steps.some((step) => step.to === name);

    for (const trade of market.get(item)?.values() ?? []) {
      const isEnd = HUBS.includes(trade.to);
      // Selling right back what was just bought can't earn anything
      if (isEnd && trade.to === start && path.steps.length === 1) continue;
      if (!isEnd && (trades + 1 >= MAX_ITEM_TRADES || seen(trade.to))) continue;
      const next = extend(path, toStep(trade), trade.rate);
      if (isEnd) found.push(next);
      else walk(next, trades + 1, conversions);
    }
    if (conversions >= MAX_CONVERSIONS) return;
    for (const conversion of CONVERSIONS_FROM.get(item) ?? []) {
      if (seen(conversion.to)) continue;
      walk(
        extend(path, toConvertStep(conversion), 1 / conversion.count),
        trades,
        conversions + 1,
      );
    }
  }

  for (const trade of market.get(start)?.values() ?? []) {
    if (HUBS.includes(trade.to)) continue;
    walk({ steps: [toStep(trade)], rate: trade.rate }, 1, 0);
  }
  return found;
}

function extend(path: Path, step: Step, rate: number): Path {
  return { steps: [...path.steps, step], rate: path.rate * rate };
}

function toStep({ from, to }: Trade): Step {
  return { type: "trade", from, to };
}

function toConvertStep(conversion: Conversion): Step {
  const { from, to } = conversion;
  return { type: "convert", from, to, conversion };
}

/** Undefined if something wasn't traded in that hour */
function rateOf(
  steps: Step[],
  market: HourMarket,
  kind: "rate" | "worstRate" = "rate",
): number | undefined {
  let rate = 1;
  for (const step of steps) {
    if (step.type === "convert") {
      rate /= step.conversion.count;
      continue;
    }
    const trade = tradeOf(market, step.from, step.to);
    if (!trade) return undefined;
    rate *= trade[kind];
  }
  return rate;
}

/** Finds the amount to start with that earns the most in whole items */
function planLoop(
  steps: Step[],
  market: HourMarket,
  budget: number,
  maxGold: number,
): Loop | undefined {
  const start = steps[0].from;
  const startValue =
    start === DIVINE ? 1 : tradeOf(market, start, DIVINE)?.rate;
  if (!startValue) return undefined;

  let most = budget / startValue;
  let goldForOne = 0;
  let rate = 1;
  for (const step of steps) {
    if (step.type === "trade") {
      const trade = tradeOf(market, step.from, step.to)!;
      most = Math.min(most, (trade.volume * VOLUME_SHARE) / rate);
      rate *= trade.rate;
      goldForOne += rate * (GOLD_FEES[step.to] ?? 0);
    } else {
      rate /= step.conversion.count;
    }
  }

  if (goldForOne) most = Math.min(most, maxGold / goldForOne);

  let best: { spent: number; plan: PlanStep[]; earned: number } | undefined;
  for (const spent of startAmounts(steps, market, most)) {
    const plan = runSteps(steps, market, spent);
    if (!plan) continue;
    const earned = plan[plan.length - 1].gets;
    if (!best || earned - spent > best.earned - best.spent) {
      best = { spent, plan, earned };
    }
  }
  if (!best) return undefined;

  const { spent, earned, plan } = best;
  const received = plan.filter((step) => step.type === "trade");
  const gold = received.reduce(
    (sum, step) => sum + step.gets * (GOLD_FEES[step.to] ?? 0),
    0,
  );
  const goldUnknown = received
    .map((step) => step.to)
    .filter((name) => GOLD_FEES[name] === undefined);
  const profit = (earned - spent) * startValue;
  const exalted = tradeOf(market, DIVINE, EXALTED)?.rate;
  return {
    id: [start, ...steps.map((step) => step.to)].join(">"),
    steps: plan,
    start,
    spent,
    earned,
    profit,
    perGold:
      goldUnknown.length || !exalted
        ? undefined
        : (profit * exalted * 100_000) / gold,
    margin: earned / spent - 1,
    worstMargin: rateOf(steps, market, "worstRate")! - 1,
    hoursGood: 0,
    hoursSeen: 0,
    gold,
    goldUnknown,
    wait: plan.reduce((sum, step) => sum + step.wait, 0),
  };
}

/**
 * Whole items get lost to rounding unless the amount fits the scarcest item
 * on the way, so try amounts that give a whole number of it.
 */
function startAmounts(steps: Step[], market: HourMarket, most: number) {
  const rates = steps.map((step) => rateOf([step], market)!);
  let rate = 1;
  let scarcest = 1;
  let scarcestIdx = -1;
  for (const [idx, stepRate] of rates.entries()) {
    rate *= stepRate;
    if (rate < scarcest) {
      scarcest = rate;
      scarcestIdx = idx;
    }
  }
  const before = rates.slice(0, scarcestIdx + 1).reverse();

  const units = Math.floor(most * scarcest);
  const skip = Math.max(1, Math.ceil(units / SIZES_TO_TRY));
  const amounts: number[] = [];
  for (let count = units; count > 0; count -= skip) {
    const amount = before.reduce(
      (needed, stepRate) => Math.ceil(needed / stepRate - ROUNDING_ERROR),
      count,
    );
    if (amount <= most) amounts.push(amount);
  }
  return amounts;
}

function runSteps(
  steps: Step[],
  market: HourMarket,
  spent: number,
): PlanStep[] | undefined {
  const plan: PlanStep[] = [];
  let amount = spent;
  for (const step of steps) {
    const gets = Math.floor(amount * rateOf([step], market)! + ROUNDING_ERROR);
    if (gets < 1) return undefined;
    let wait = 0;
    if (step.type === "trade") {
      const { queue, volume } = tradeOf(market, step.from, step.to)!;
      wait = (queue + amount) / volume;
    }
    plan.push({ ...step, gives: amount, gets, wait });
    amount = gets;
  }
  return plan;
}
