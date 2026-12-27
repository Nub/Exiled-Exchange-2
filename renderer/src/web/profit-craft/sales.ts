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

/** Magic items with one of the modifiers, prices are looked up for all */
export function magicRungsOf(goals: TargetGoal[]): Rung[] {
  return goals.map((_, idx) => ({ hits: 1 << idx }));
}

/** Indexes of goals, which are sorted by demand, the best of each side first */
export function bestOfSidesFirst(goals: TargetGoal[]): number[] {
  const place = goals.map(
    ({ side }, idx) =>
      goals.slice(0, idx).filter((g) => g.side === side).length,
  );
  return [...goals.keys()].sort((a, b) => place[a] - place[b]);
}

const trusted = ({ price = 0, isUncertain }: Rung) =>
  price * (isUncertain ? UNCERTAIN : 1);

/** The best prefix with the best suffix, once it's known which are the best */
export function bestPairOf(
  goals: TargetGoal[],
  singles: Rung[],
): Rung | undefined {
  const bestOf = (side: Side) =>
    singles
      .filter((_, idx) => goals[idx].side === side)
      .filter(({ price }) => price)
      .sort((a, b) => trusted(b) - trusted(a))[0];
  const prefix = bestOf("prefix");
  const suffix = bestOf("suffix");
  return prefix && suffix && { hits: prefix.hits | suffix.hits };
}

/** Same as `salesOf`, but for magic items. The last rung can be a pair. */
export function magicSalesOf(goals: TargetGoal[], rungs: Rung[]): number[] {
  const singles = goals.map((_, idx) => trusted(rungs[idx]));
  const pair = rungs[goals.length] as Rung | undefined;
  const sumOf = (hits: number) =>
    singles.reduce((sum, price, idx) => sum + (has(hits, idx) ? price : 0), 0);
  // How much more a pair is worth than its parts is about the same for all
  const ratio = pair?.price ? trusted(pair) / sumOf(pair.hits) : 0;

  return Array.from({ length: 1 << goals.length }, (_, hits) => {
    const own = singles.filter((_, idx) => has(hits, idx));
    // The second one doesn't make it worse, it can be removed
    const highest = Math.max(0, ...own);
    const isPair = own.length === 2 && own.every((price) => price > 0);
    return isPair ? Math.max(highest, ratio * sumOf(hits)) : highest;
  });
}
