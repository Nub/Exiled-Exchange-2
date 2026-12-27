import type { Move } from "./solver";

export interface BatchPolicy {
  /** Undefined where the item is better sold as it is */
  policy: Array<Move | undefined>;
  /** What an item is worth in each of the states, if crafted from there on */
  value: Float64Array;
  /** On average from the first state, without effort */
  spent: number;
  revenue: number;
  /** Selling at once is better than any craft, so the first move is a loss */
  isLoss: boolean;
}

const MAX_ROUNDS = 100;
const MAX_SWEEPS = 1000;
/** Of the highest price */
const TOLERANCE = 1e-5;

/**
 * Decides when to go on, and when to sell the item and take the next one, so
 * that a base brings the highest profit on average. When crafting many bases,
 * nothing is worth saving only because a lot was already spent on it.
 */
export function bestForBatch(
  moves: Move[][],
  /** Price of the item in each of the states */
  sale: number[],
  start: number,
): BatchPolicy {
  const value = Float64Array.from(sale);
  const policy: Array<Move | undefined> = new Array(moves.length);
  const precision = TOLERANCE * Math.max(...sale, 1e-9);
  const table = tableOf(moves);

  /** Value of the state if this move is made */
  const valueOf = (move: number, self: number) => {
    const { cost, stays, from, next, chance } = table;
    let sum = -cost[move];
    for (let i = from[move]; i < from[move + 1]; ++i) {
      sum += chance[i] * value[next[i]];
    }
    // Repeated until something changes
    return stays[move] < 1 ? sum / (1 - stays[move]) : value[self];
  };

  // Starts with selling everything at once and only gets better from there
  const chosen = new Int32Array(moves.length).fill(-1);
  const sweep = () => {
    let change = 0;
    for (let i = moves.length - 1; i >= 0; --i) {
      if (chosen[i] === -1) continue;
      const next = valueOf(chosen[i], i);
      change = Math.max(change, Math.abs(next - value[i]));
      value[i] = next;
    }
    return change;
  };
  for (let round = 0; round < MAX_ROUNDS; ++round) {
    let isBetter = false;
    for (let i = moves.length - 1; i >= 0; --i) {
      for (let move = table.first[i]; move < table.first[i + 1]; ++move) {
        const next = valueOf(move, i);
        if (next > value[i] + precision) {
          value[i] = next;
          chosen[i] = move;
          isBetter = true;
        }
      }
    }
    if (!isBetter) break;
    for (let n = 0; n < MAX_SWEEPS && sweep() > precision; ++n);
  }

  const isLoss = chosen[start] === -1 && moves[start].length > 0;
  if (isLoss) {
    // Still useful to see how it would go
    let best = -Infinity;
    for (let m = table.first[start]; m < table.first[start + 1]; ++m) {
      const next = valueOf(m, start);
      if (next <= best) continue;
      best = next;
      chosen[start] = m;
    }
    value[start] = best;
  }
  for (const [i, move] of chosen.entries()) {
    if (move !== -1) policy[i] = moves[i][move - table.first[i]];
  }

  const expected = (
    { next, chances }: Move,
    self: number,
    of: Float64Array,
    cost: number,
  ) => {
    let sum = -cost;
    let stays = 0;
    for (let i = 0; i < next.length; ++i) {
      if (next[i] === self) stays += chances[i];
      else sum += chances[i] * of[next[i]];
    }
    return sum / (1 - stays);
  };

  // Most of the states never happen when only the best moves are made
  const visited = new Set([start]);
  for (const i of visited)
    for (const n of policy[i]?.next ?? []) visited.add(n);
  const order = [...visited].reverse();
  /** Average of what is added up along the way */
  const total = (costOf: (move: Move) => number, atTheEnd: number[]) => {
    const sums = Float64Array.from(atTheEnd);
    for (const i of order) if (policy[i]) sums[i] = 0;
    let change = Infinity;
    for (let n = 0; n < MAX_SWEEPS && change > precision; ++n) {
      change = 0;
      for (const i of order) {
        const move = policy[i];
        if (!move) continue;
        const next = expected(move, i, sums, costOf(move));
        change = Math.max(change, Math.abs(next - sums[i]));
        sums[i] = next;
      }
    }
    return sums[start];
  };
  return {
    policy,
    value,
    spent: -total(({ cost }) => cost, new Array(sale.length).fill(0)),
    revenue: total(() => 0, sale),
    isLoss,
  };
}

/** All moves in a few flat arrays, there can be millions of outcomes */
function tableOf(moves: Move[][]) {
  const all = moves.flat();
  const outcomes = all.reduce((sum, { next }) => sum + next.length, 0);
  const table = {
    /** The first move of a state */
    first: new Int32Array(moves.length + 1),
    cost: new Float64Array(all.length),
    /** Chance that nothing changes */
    stays: new Float64Array(all.length),
    /** The first outcome of a move */
    from: new Int32Array(all.length + 1),
    next: new Int32Array(outcomes),
    chance: new Float64Array(outcomes),
  };
  let at = 0;
  let move = 0;
  for (const [self, list] of moves.entries()) {
    table.first[self] = move;
    for (const { cost, effort, next, chances } of list) {
      table.cost[move] = cost + effort;
      table.from[move] = at;
      for (let i = 0; i < next.length; ++i) {
        if (next[i] === self) {
          table.stays[move] += chances[i];
        } else {
          table.next[at] = next[i];
          table.chance[at++] = chances[i];
        }
      }
      move += 1;
    }
  }
  table.first[moves.length] = move;
  table.from[move] = at;
  return table;
}
