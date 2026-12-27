import {
  bitCount,
  CraftAction,
  CraftProblem,
  CraftSolution,
  CraftState,
  CraftStatistics,
  Material,
  OtherOrb,
  Outcome,
  solve,
} from "./solver";

/** One thing to do, and what to expect of it */
export interface PlanStep {
  action: CraftAction;
  cost: number;
  /** Chance that the item gets better */
  chance: number;
  /** Goals that can be reached by this step, any of them is a success */
  hopeFor: number[];
  /** A random modifier is a success too, it's needed only to take the slot */
  fillsSlot: boolean;
  /** Chance to lose a modifier that is wanted, and to get nothing for it */
  risk: number;
  /** What to do after the most likely failure */
  onMiss?: { kind: CraftAction["kind"] | "sell" | "drop"; chance: number };
}

/** What becomes of the items of a batch */
export interface CraftResult {
  /** Number of wanted modifiers */
  count: number;
  chance: number;
  /** Average, zero if it's not worth selling */
  price: number;
}

export interface CraftRoute {
  steps: PlanStep[];
  /** Average cost for one item, the item itself is not included */
  cost: number;
  /** Average price it's sold for, undefined if the prices are not known */
  revenue?: number;
  /** The best thing to do is to sell the item or to throw it away */
  isLoss: boolean;
  /** From worst to best */
  results: CraftResult[];
  /** Below is for BATCH_SIZE items, together with their price */
  batchBudget: number;
  chanceOfProfit: number;
  /** Everything needed on average for one item, the most expensive first */
  shopping: Material[];
  bases: number;
  /** It's cheaper to start with a new base than to fix this item */
  startsOver: boolean;
  /** Why the first step uses an orb of this tier, if another could be expected */
  otherOrb?: OtherOrb;
  /** Cost if the item is kept anyway, at least for the next step */
  costToKeep: number;
}

export type RouteProblem = Omit<CraftProblem, "priceOf"> & {
  prices: Record<string, number>;
};

const MAX_STEPS = 16;
const RUNS = 5000;
export const BATCH_SIZE = 10;

/** Null if there is no way to get there */
export function findRoute({
  prices,
  ...problem
}: RouteProblem): CraftRoute | null {
  const priceOf = (name: string) => prices[name];
  let solution = solve({ ...problem, priceOf });
  if (
    problem.perfectOrbs &&
    (solution.isLoss || !solution.best(problem.start))
  ) {
    // The result sells for too little to pay for them
    solution = solve({ ...problem, priceOf, perfectOrbs: false });
  }
  const { cost } = solution;
  if (!Number.isFinite(cost)) return null;

  const { runs, materials, bases } = solution.simulate(RUNS);
  const batches = Array.from({ length: RUNS / BATCH_SIZE }, (_, i) =>
    runs.slice(i * BATCH_SIZE, (i + 1) * BATCH_SIZE).reduce(
      (sum, { cost, revenue }) => ({
        cost: sum.cost + cost + problem.basePrice,
        revenue: sum.revenue + revenue,
      }),
      { cost: 0, revenue: 0 },
    ),
  );
  return {
    steps: stepsOf(solution, problem.start),
    cost,
    revenue: solution.revenue,
    isLoss: solution.isLoss,
    results: resultsOf(runs),
    batchBudget: batches.map(({ cost }) => cost).sort((a, b) => a - b)[
      Math.floor(batches.length * 0.8)
    ],
    chanceOfProfit:
      batches.filter(({ cost, revenue }) => revenue > cost).length /
      batches.length,
    shopping: materials.sort(
      (a, b) => b.count * prices[b.name] - a.count * prices[a.name],
    ),
    bases,
    startsOver: solution.best(problem.start)?.action.kind === "restart",
    costToKeep: solution.costToContinue,
    otherOrb: otherOrbOf(solution, problem.start),
  };
}

function otherOrbOf(
  { best, otherOrbs }: CraftSolution,
  start: CraftState,
): OtherOrb | undefined {
  const used = best(start)?.action.materials[0].name;
  if (!used?.startsWith("Perfect ")) {
    return otherOrbs.find(({ name }) => name.startsWith("Perfect "));
  }
  return otherOrbs
    .filter(({ gain }) => gain > 0)
    .sort((a, b) => b.gain - a.gain)[0];
}

function resultsOf(runs: CraftStatistics["runs"]): CraftResult[] {
  const results = new Map<number, CraftResult>();
  for (const { hits, revenue } of runs) {
    // Nobody needs to know what exactly was thrown away
    const count = revenue > 0 ? bitCount(hits) : 0;
    const result = results.get(count) ?? { count, chance: 0, price: 0 };
    result.chance += 1 / runs.length;
    result.price += revenue / runs.length;
    results.set(count, result);
  }
  return [...results.values()]
    .map((result) => ({ ...result, price: result.price / result.chance }))
    .sort((a, b) => a.count - b.count);
}

/** Steps of an attempt in which everything goes well */
function stepsOf(solution: CraftSolution, start: CraftState): PlanStep[] {
  const steps: PlanStep[] = [];
  let state = start;
  while (steps.length < MAX_STEPS) {
    const move = solution.best(state);
    if (!move) break;
    const before = solution.costFrom(state);
    const good = successesOf(solution, move.outcomes, state, before);
    if (!good.length) break;

    const gained = (next: CraftState) => next.hits & ~state.hits;
    const hope = good.reduce((mask, { state }) => mask | gained(state), 0);
    const bad = move.outcomes.filter((outcome) => !good.includes(outcome));
    const worst = mostLikely(bad);
    const isRestart = move.action.kind === "restart";
    steps.push({
      action: move.action,
      cost: move.cost,
      chance: sum(good),
      hopeFor: isRestart ? [] : bitsOf(hope),
      fillsSlot: !isRestart && good.some(({ state }) => !gained(state)),
      risk: isRestart
        ? 0
        : sum(bad.filter((o) => (state.hits & ~o.state.hits) !== 0)),
      onMiss: worst && {
        kind:
          solution.best(worst.state)?.action.kind ??
          (solution.costFrom(worst.state) < 0 ? "sell" : "drop"),
        chance: sum(bad),
      },
    });
    state = mostLikely(good)!.state;
  }
  return steps;
}

function successesOf(
  solution: CraftSolution,
  outcomes: Outcome[],
  from: CraftState,
  before: number,
): Outcome[] {
  const better = outcomes.filter(
    ({ state }) => solution.costFrom(state) < before,
  );
  const isHit = ({ state }: Outcome) =>
    bitCount(state.hits) > bitCount(from.hits);
  const saved = (some: Outcome[]) =>
    some.reduce(
      (total, { chance, state }) =>
        total + chance * (before - solution.costFrom(state)),
      0,
    );
  // Almost any modifier makes a tiny difference, that is not what we hope for
  const hits = better.filter(isHit);
  return saved(hits) * 2 >= saved(better) ? hits : better;
}

function mostLikely(outcomes: Outcome[]): Outcome | undefined {
  return outcomes.reduce<Outcome | undefined>(
    (a, b) => (!a || b.chance > a.chance ? b : a),
    undefined,
  );
}

function sum(outcomes: Outcome[]) {
  return outcomes.reduce((total, { chance }) => total + chance, 0);
}

function bitsOf(mask: number): number[] {
  const bits: number[] = [];
  for (let idx = 0; mask >> idx; ++idx) if ((mask >> idx) & 1) bits.push(idx);
  return bits;
}
