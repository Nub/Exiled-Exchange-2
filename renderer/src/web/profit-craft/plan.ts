import {
  bitCount,
  CraftAction,
  CraftProblem,
  CraftSolution,
  CraftState,
  Material,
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
  onMiss?: { kind: CraftAction["kind"]; chance: number };
}

export interface CraftRoute {
  steps: PlanStep[];
  /** Average cost of all attempts until the item is finished */
  cost: number;
  /** Four of five players spend less than this */
  budget: number;
  /** Everything needed on average, the most expensive first */
  shopping: Material[];
  bases: number;
  /** It's cheaper to start with a new base than to fix this item */
  startsOver: boolean;
  /** Cost if the item is kept anyway, at least for the next step */
  costToKeep: number;
}

export type RouteProblem = Omit<CraftProblem, "priceOf"> & {
  prices: Record<string, number>;
};

const MAX_STEPS = 16;
const RUNS = 1000;

/** Null if there is no way to get there */
export function findRoute({
  prices,
  ...problem
}: RouteProblem): CraftRoute | null {
  const solution = solve({ ...problem, priceOf: (name) => prices[name] });
  const cost = solution.costFrom(problem.start);
  if (!Number.isFinite(cost)) return null;

  const { costs, materials, bases } = solution.simulate(RUNS);
  return {
    steps: stepsOf(solution, problem.start),
    cost,
    budget: costs[Math.floor(costs.length * 0.8)],
    shopping: materials.sort(
      (a, b) => b.count * prices[b.name] - a.count * prices[a.name],
    ),
    bases,
    startsOver: solution.best(problem.start)?.action.kind === "restart",
    costToKeep: solution.costToContinue,
  };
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
        kind: solution.best(worst.state)?.action.kind ?? "restart",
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
