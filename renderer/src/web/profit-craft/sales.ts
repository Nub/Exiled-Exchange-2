import type { TargetGoal } from "./goals";
import type { Side } from "./mod-pools";

/** Set of goals that is good enough to sell the item, looked up on the market */
export interface Rung {
  /** Bit per goal */
  hits: number;
  /** In divines, undefined if nothing similar is sold */
  price?: number;
  /** Only a few similar items, or they are not that similar */
  isUncertain?: boolean;
}

/** Fewer good modifiers are worth close to nothing */
const FEWEST = 3;
/** Buyers pay much less for something that is only close to what they want */
const PENALTY = 3;
/** Such prices are usually too optimistic */
const UNCERTAIN = 0.7;

const has = (hits: number, idx: number) => ((hits >> idx) & 1) === 1;

/** Items from decent to perfect, all of them can be made on the way */
export function rungsOf(goals: TargetGoal[]): Rung[] {
  const rungs: Rung[] = [];
  let hits = 0;
  const count = (side: Side) =>
    goals.filter((goal, idx) => goal.side === side && has(hits, idx)).length;
  for (let size = 1; size <= goals.length; ++size) {
    const left = goals.keys().filter((idx) => !has(hits, idx));
    // Modifiers on both sides, the best first
    const byValue = [...left].sort(
      (a, b) =>
        count(goals[a].side) - count(goals[b].side) ||
        goals[b].weight - goals[a].weight,
    );
    hits |= 1 << byValue[0];
    if (size >= Math.min(FEWEST, goals.length)) rungs.push({ hits });
  }
  return rungs;
}

/** Price for each set of goals, index is `hits` */
export function salesOf(goals: TargetGoal[], rungs: Rung[]): number[] {
  const best = goals.reduce((a, b) => (b.weight > a.weight ? b : a));
  const weightsOf = (hits: number, side: Side) =>
    goals
      .filter((goal, idx) => goal.side === side && has(hits, idx))
      .map(({ weight }) => weight)
      .sort((a, b) => b - a);

  return Array.from({ length: 1 << goals.length }, (_, hits) => {
    if (!has(hits, goals.indexOf(best))) return 0;
    let highest = 0;
    for (const rung of rungs) {
      if (!rung.price) continue;
      let share = 1;
      if ((hits & rung.hits) !== rung.hits) {
        let wanted = 0;
        let found = 0;
        for (const side of ["prefix", "suffix"] as const) {
          const sold = weightsOf(rung.hits, side);
          const own = weightsOf(hits, side);
          if (own.length < sold.length) found = -Infinity;
          for (const [i, weight] of sold.entries()) {
            wanted += weight;
            found += Math.min(weight, own[i] ?? 0);
          }
        }
        share = Math.max(0, found / wanted) ** PENALTY;
      }
      const trust = rung.isUncertain ? UNCERTAIN : 1;
      highest = Math.max(highest, rung.price * share * trust);
    }
    return highest;
  });
}
