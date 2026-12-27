import {
  ALCHEMY,
  ANNULMENT,
  AUGMENTATION,
  bonesFor,
  CATALYST_BOOST,
  CATALYST_COUNT,
  CATALYSTS,
  CHAOS,
  DESECRATED_LEVEL,
  EXALTED,
  forgemarksFor,
  FRACTURING,
  hasLichOmens,
  LICH_OMENS,
  OMEN,
  REGAL,
  REVEAL_OPTIONS,
  takesCatalysts,
  TRANSMUTATION,
} from "./materials";
import type { ItemCategory } from "@/parser/meta";
import { bestForBatch } from "./batch-policy";
import type { Lich, ModFamily, ModPool, Side } from "./mod-pools";

/**
 * Finds the cheapest way to craft an item.
 *
 * The item is reduced to what matters: which of the wanted modifiers it has,
 * and how many slots are taken by others. Every currency leads from one such
 * state to several others with known probability, so the best thing to do in
 * each of them is a shortest path problem with random moves.
 */

export interface CraftGoal {
  side: Side;
  /** Any of these is fine */
  families: ModFamily[];
  /** Lowest modifier level that is good enough */
  minLevel: number;
  /**
   * - pool: can be added by orbs
   * - essence: only by an essence
   * - desecrated: only by desecration
   */
  source: "pool" | "essence" | "desecrated";
  /** Goals with the same key are satisfied by different `families` */
  shared?: string;
  /** Essences that add a modifier good enough */
  greaterEssence?: EssenceSource;
  perfectEssence?: EssenceSource;
}

export interface EssenceSource {
  name: string;
  /** Materials can differ if it's cheaper to forge the essence */
  materials: Material[];
}

export interface Material {
  name: string;
  count: number;
}

export type CraftKind =
  | "transmute"
  | "augment"
  | "regal"
  | "alchemy"
  | "greater-essence"
  | "exalt"
  | "exalt-two"
  | "exalt-catalyst"
  | "annul"
  | "annul-desecrated"
  | "chaos"
  | "whittle"
  | "perfect-essence"
  | "desecrate"
  | "fracture"
  | "reforge"
  | "restart";

export interface CraftAction {
  kind: CraftKind;
  materials: Material[];
  /** Only modifiers of this side are affected */
  side?: Side;
  /** Index of the goal */
  goal?: number;
  /** Item is lost, a new base is needed */
  restart?: true;
}

export enum Rarity {
  Normal = 0,
  Magic = 1,
  Rare = 2,
}

export interface CraftState {
  rarity: Rarity;
  /** Bit per goal */
  hits: number;
  /** Goals that are fractured */
  locked: number;
  /** Other modifiers, including fractured */
  junk: Record<Side, number>;
  lockedJunk: Record<Side, number>;
  /** Item can have only one crafted modifier */
  crafted: boolean;
  /** Side of a desecrated modifier that is not wanted */
  badDesecrated?: Side;
  /** One of the goals that orbs can reach was reached by desecration */
  goodDesecrated?: boolean;
}

export interface CraftProblem {
  category: ItemCategory;
  itemLevel: number;
  pool: ModPool;
  goals: CraftGoal[];
  start: CraftState;
  /**
   * What Omen of Whittling removes from the item as it is now.
   * Levels of modifiers are not known for later states. Undefined if it can't
   * be told, then the omen is not suggested as the next step.
   */
  lowest?: { goal: number } | { junk: Side };
  /** In any currency, as long as it is the same everywhere */
  priceOf: (name: string) => number | undefined;
  basePrice: number;
  /**
   * What the time of the player is worth. Without it, clicking through hundreds
   * of bases with the cheapest orbs looks better than using good ones on a few.
   * It affects only decisions, and is not included in the reported cost.
   */
  effort?: { step: number; base: number };
  /**
   * Price of the item for each set of reached goals, index is `hits`. With it
   * the solution earns the most per base when a whole batch is crafted. Without
   * it all the goals are reached at the lowest cost, however many bases it takes.
   */
  sales?: number[];
  /** Sold as a base for others to craft on, so it must not become rare */
  staysMagic?: boolean;
  /** What the item can be sold for as it is now */
  startValue?: number;
  /**
   * Use only Perfect Orbs of Transmutation and Augmentation. That's how the
   * best items are made, a cheap orb would waste a slot next to a top modifier.
   */
  perfectOrbs?: boolean;
}

export interface CraftStatistics {
  /** What was spent and what the item was sold for in every run */
  runs: Array<{ cost: number; revenue: number; hits: number }>;
  /** Average use of materials */
  materials: Material[];
  /** Average number of new bases */
  bases: number;
}

export interface Move {
  action: CraftAction;
  cost: number;
  effort: number;
  chances: number[];
  next: number[];
}

export interface Outcome {
  chance: number;
  state: CraftState;
}

/** The same step with another orb */
export interface OtherOrb {
  name: string;
  cost: number;
  /** Chance to reach one more goal */
  chance: number;
  /** How much more it earns than the best action, negative if it earns less */
  gain: number;
}

export interface CraftSolution {
  /**
   * Average cost with effort to finish the item, starting with this state.
   * In a batch it's negative, the less it is the more this state is worth.
   */
  costFrom(state: CraftState): number;
  /** Average amount that is actually spent */
  cost: number;
  /** Average price of the result, only for a batch */
  revenue?: number;
  /** Every craft is worse than selling the item as it is, only for a batch */
  isLoss: boolean;
  /** Undefined if the item is finished */
  best(
    state: CraftState,
  ): { action: CraftAction; cost: number; outcomes: Outcome[] } | undefined;
  /**
   * If the first step is an Orb of Transmutation or Augmentation of one tier,
   * these are the other tiers. Only for a batch.
   */
  otherOrbs: OtherOrb[];
  /** Follows the best actions from the start until the item is finished */
  simulate(runs: number, random?: () => number): CraftStatistics;
  /** Same as `cost`, but with the best action other than starting over */
  costToContinue: number;
  states: number;
}

const SIDES: Side[] = ["prefix", "suffix"];
const PERFECT_ORBS = new Set(
  [TRANSMUTATION, AUGMENTATION].map((orbs) => orbs[orbs.length - 1].name),
);
const MAX_STATES = 60_000;
const MAX_STEPS = 50_000;
const MAX_ROUNDS = 100;
const MAX_SWEEPS = 200;
// Relative, prices and weights are much less accurate
const TOLERANCE = 1e-6;

type Chances = Map<number, number>;

// #region State as a number, to have it as a key
function encode(s: CraftState): number {
  const des = s.goodDesecrated
    ? 3
    : !s.badDesecrated
      ? 0
      : s.badDesecrated === "prefix"
        ? 1
        : 2;
  return (
    s.rarity |
    (s.hits << 2) |
    (s.locked << 8) |
    (s.junk.prefix << 14) |
    (s.junk.suffix << 16) |
    (s.lockedJunk.prefix << 18) |
    (s.lockedJunk.suffix << 20) |
    (Number(s.crafted) << 22) |
    (des << 23)
  );
}

function decode(key: number): CraftState {
  const des = (key >> 23) & 3;
  return {
    rarity: key & 3,
    hits: (key >> 2) & 63,
    locked: (key >> 8) & 63,
    junk: { prefix: (key >> 14) & 3, suffix: (key >> 16) & 3 },
    lockedJunk: { prefix: (key >> 18) & 3, suffix: (key >> 20) & 3 },
    crafted: ((key >> 22) & 1) === 1,
    badDesecrated: SIDES[des - 1],
    goodDesecrated: des === 3,
  };
}
// #endregion

// Buyers of a magic base want the other slot open, or have to clear it
const BLOCKED_SLOT = 0.7;

/** What the item can be sold for in a batch */
export function salePriceOf(
  { sales, staysMagic }: Pick<CraftProblem, "sales" | "staysMagic">,
  { hits, junk }: CraftState,
): number {
  const price = sales?.[hits] ?? 0;
  return staysMagic && junk.prefix + junk.suffix > 0
    ? price * BLOCKED_SLOT
    : price;
}

export function solve(problem: CraftProblem): CraftSolution {
  const { goals, pool, itemLevel, category, basePrice, sales } = problem;
  const capacity: Record<Side, number> = {
    prefix: pool.maxPrefixes,
    suffix: pool.maxSuffixes,
  };
  const allHits = (1 << goals.length) - 1;
  const goalsOf: Record<Side, number> = { prefix: 0, suffix: 0 };
  goals.forEach(({ side }, idx) => (goalsOf[side] |= 1 << idx));

  // #region Helpers for states
  const has = (mask: number, idx: number) => ((mask >> idx) & 1) === 1;
  const used = (s: CraftState, side: Side) =>
    bitCount(s.hits & goalsOf[side]) + s.junk[side];
  const open = (s: CraftState, side: Side) =>
    (s.rarity === Rarity.Magic ? 1 : capacity[side]) - used(s, side);
  const isFractured = (s: CraftState) =>
    s.locked !== 0 || s.lockedJunk.prefix + s.lockedJunk.suffix > 0;
  const hasDesecrated = (s: CraftState) =>
    s.badDesecrated != null ||
    s.goodDesecrated === true ||
    goals.some(
      ({ source }, idx) => source === "desecrated" && has(s.hits, idx),
    );

  // Goals with the same key are interchangeable, keep the first of them set
  const sharedGoals = Array.from(
    Map.groupBy(
      goals.map((goal, idx) => ({ goal, idx })).filter((g) => g.goal.shared),
      (g) => g.goal.shared,
    ).values(),
    (group) => group.map(({ idx }) => idx),
  ).filter((group) => group.length > 1);

  function toKey(s: CraftState): number {
    for (const group of sharedGoals) {
      const bits = group
        .map((idx) => Number(has(s.hits, idx)) + Number(has(s.locked, idx)))
        .sort((a, b) => b - a);
      for (const [n, idx] of group.entries()) {
        const bit = 1 << idx;
        s.hits = bits[n] > 0 ? s.hits | bit : s.hits & ~bit;
        s.locked = bits[n] > 1 ? s.locked | bit : s.locked & ~bit;
      }
    }
    return encode(s);
  }

  function changed(s: CraftState, changes: Partial<CraftState>): CraftState {
    return {
      ...s,
      junk: { ...s.junk },
      lockedJunk: { ...s.lockedJunk },
      ...changes,
    };
  }
  // #endregion

  // #region Weights
  interface Weights {
    total: Record<Side, number>;
    /** Goals reached and missed because of a low tier, both block the family */
    hit: number[];
    family: number[];
  }
  const weightsCache = new Map<string, Weights>();

  /** The best tier this item can have */
  const topLevelOf = new Map(
    pool.families.map((family) => [
      family,
      Math.max(
        0,
        ...family.tiers
          .filter(([level, weight]) => level <= itemLevel && weight > 0)
          .map(([level]) => level),
      ),
    ]),
  );

  /**
   * The minimum modifier level of an orb never excludes a modifier entirely, the
   * best tier can always be added. `isStrict` is for counting only by level.
   */
  function weightsFor(
    minLevel: number,
    boosted?: string[],
    isStrict = false,
  ): Weights {
    const key = `${minLevel} ${boosted?.join()} ${isStrict}`;
    const cached = weightsCache.get(key);
    if (cached) return cached;

    const sum = (family: ModFamily, wanted: number) => {
      if (family.lich) return 0;
      const floor = isStrict
        ? minLevel
        : Math.min(minLevel, topLevelOf.get(family) ?? 0);
      const from = Math.max(floor, wanted);
      const boost = boosted?.some((tag) => family.tags?.includes(tag))
        ? CATALYST_BOOST
        : 1;
      return family.tiers.reduce(
        (total, [level, weight]) =>
          level >= from && level <= itemLevel ? total + weight * boost : total,
        0,
      );
    };
    const sumAll = (families: ModFamily[], from: number) =>
      families.reduce((total, family) => total + sum(family, from), 0);

    const weights: Weights = {
      total: {
        prefix: sumAll(
          pool.families.filter(({ side }) => side === "prefix"),
          0,
        ),
        suffix: sumAll(
          pool.families.filter(({ side }) => side === "suffix"),
          0,
        ),
      },
      hit: goals.map((goal) =>
        goal.source === "pool" ? sumAll(goal.families, goal.minLevel) : 0,
      ),
      family: goals.map((goal) =>
        goal.source === "pool" ? sumAll(goal.families, 0) : 0,
      ),
    };
    weightsCache.set(key, weights);
    return weights;
  }

  /** Part of the shared families that is still available for this goal */
  function shareOf(s: CraftState, idx: number): number {
    const { shared, families } = goals[idx];
    if (!shared) return 1;
    const taken = goals.filter(
      (goal, other) => goal.shared === shared && has(s.hits, other),
    ).length;
    return Math.max(0, families.length - taken) / families.length;
  }
  // #endregion

  // #region What currency does
  function addTo(chances: Chances, s: CraftState, chance: number) {
    if (chance <= 0) return;
    const key = toKey(s);
    chances.set(key, (chances.get(key) ?? 0) + chance);
  }

  function drawInto(
    out: Chances,
    s: CraftState,
    chance: number,
    weights: Weights,
    sides: Side[],
    fractured = false,
  ): boolean {
    const openSides = sides.filter((side) => open(s, side) > 0);
    const outcomes: Array<{ weight: number; next: CraftState }> = [];
    let total = 0;

    for (const side of openSides) {
      let junkWeight = weights.total[side];
      const seen = new Set<string>();
      for (const [idx, goal] of goals.entries()) {
        if (goal.side !== side || goal.source !== "pool") continue;
        if (has(s.hits, idx)) {
          junkWeight -= weights.family[idx] / goal.families.length;
          continue;
        }
        if (goal.shared) {
          if (seen.has(goal.shared)) continue;
          seen.add(goal.shared);
        }
        const weight = weights.hit[idx] * shareOf(s, idx);
        junkWeight -= weight;
        const bit = 1 << idx;
        outcomes.push({
          weight,
          next: changed(s, {
            hits: s.hits | bit,
            locked: fractured ? s.locked | bit : s.locked,
          }),
        });
        total += weight;
      }
      junkWeight = Math.max(0, junkWeight);
      const next = changed(s, {});
      next.junk[side] += 1;
      if (fractured) next.lockedJunk[side] += 1;
      outcomes.push({ weight: junkWeight, next });
      total += junkWeight;
    }
    if (total <= 0) return false;
    for (const { weight, next } of outcomes) {
      addTo(out, next, (chance * weight) / total);
    }
    return true;
  }

  /** Null if there is nothing to add */
  function draw(
    from: Chances,
    minLevel: number,
    sides: Side[] = SIDES,
    boosted?: string[],
  ): Chances | null {
    const out: Chances = new Map();
    const weights = weightsFor(minLevel, boosted);
    for (const [key, chance] of from) {
      if (!drawInto(out, decode(key), chance, weights, sides)) return null;
    }
    return out;
  }

  /** Removes one random modifier that is not fractured */
  function remove(s: CraftState, sides: Side[] = SIDES): Chances | null {
    const removed: CraftState[] = [];
    for (const side of sides) {
      for (const [idx, goal] of goals.entries()) {
        if (goal.side === side && has(s.hits & ~s.locked, idx)) {
          const hits = s.hits & ~(1 << idx);
          // It's not known which of them it is, but the last one is gone
          const isLeft = goals.some(
            ({ source }, i) => source === "pool" && has(hits & ~s.locked, i),
          );
          removed.push(
            changed(s, { hits, goodDesecrated: s.goodDesecrated && isLeft }),
          );
        }
      }
      const loose = s.junk[side] - s.lockedJunk[side];
      for (let i = 0; i < loose; ++i) {
        const next = changed(s, {});
        next.junk[side] -= 1;
        // Any of them can be the desecrated one
        if (i === 0 && s.badDesecrated === side) next.badDesecrated = undefined;
        removed.push(next);
      }
    }
    if (!removed.length) return null;
    const out: Chances = new Map();
    for (const next of removed) addTo(out, next, 1 / removed.length);
    return out;
  }

  function chain(from: Chances, step: (s: CraftState) => Chances | null) {
    const out: Chances = new Map();
    for (const [key, chance] of from) {
      const result = step(decode(key));
      if (!result) return null;
      for (const [next, p] of result) {
        out.set(next, (out.get(next) ?? 0) + p * chance);
      }
    }
    return out;
  }

  const certain = (s: CraftState): Chances => new Map([[toKey(s), 1]]);

  function withGoal(s: CraftState, idx: number, crafted: boolean): Chances {
    return certain(
      changed(s, {
        rarity: Rarity.Rare,
        hits: s.hits | (1 << idx),
        crafted: s.crafted || crafted,
      }),
    );
  }

  /** The player picks one of the modifiers revealed at the Well of Souls */
  function reveal(
    s: CraftState,
    side: Side,
    minLevel: number,
    lich: Lich | undefined,
    echoes: boolean,
  ): Chances {
    const special = pool.families.filter(
      (family) =>
        family.lich && family.side === side && (!lich || family.lich === lich),
    );
    const weights = weightsFor(minLevel);
    let regular = weights.total[side];
    for (const [idx, goal] of goals.entries()) {
      if (goal.side === side && has(s.hits, idx)) {
        regular -= weights.family[idx] / goal.families.length;
      }
    }

    const options: Array<{ idx: number; chance: number }> = [];
    const seen = new Set<string>();
    for (const [idx, goal] of goals.entries()) {
      if (goal.side !== side || has(s.hits, idx)) continue;
      if (goal.shared && seen.has(goal.shared)) continue;
      if (goal.shared) seen.add(goal.shared);

      let miss = 1;
      if (goal.source === "desecrated" && special.length) {
        const wanted = special.filter((f) => goal.families.includes(f)).length;
        miss = (1 - wanted / special.length) ** REVEAL_OPTIONS.desecrated;
      } else if (goal.source === "pool" && regular > 0) {
        const share = (weights.hit[idx] * shareOf(s, idx)) / regular;
        miss = Math.max(0, 1 - share) ** REVEAL_OPTIONS.regular;
      }
      if (echoes) miss **= 2;
      options.push({ idx, chance: 1 - miss });
    }
    // The rarest one is the hardest to get in another way
    options.sort((a, b) => a.chance - b.chance);

    const out: Chances = new Map();
    let left = 1;
    for (const { idx, chance } of options) {
      const next = changed(s, {
        hits: s.hits | (1 << idx),
        goodDesecrated: goals[idx].source === "pool",
      });
      addTo(out, next, left * chance);
      left *= 1 - chance;
    }
    const miss = changed(s, { badDesecrated: side });
    miss.junk[side] += 1;
    addTo(out, miss, left);
    return out;
  }

  /** How likely a random modifier has a lower level than any of the wanted */
  const lowLevelShare = SIDES.map((side) => {
    const lowest = Math.min(
      ...goals
        .filter((goal) => goal.source === "pool")
        .map((goal) => goal.minLevel),
      DESECRATED_LEVEL,
    );
    const { total } = weightsFor(EXALTED[1].minLevel, undefined, true);
    const above = weightsFor(
      Math.max(lowest, EXALTED[1].minLevel),
      undefined,
      true,
    ).total;
    return total[side] > 0 ? 1 - above[side] / total[side] : 0;
  });

  function whittle(s: CraftState, isStart: boolean): Chances | null {
    const removeGoal = (idx: number) =>
      certain(changed(s, { hits: s.hits & ~(1 << idx) }));
    const removeJunk = (side: Side) => {
      const next = changed(s, {});
      next.junk[side] -= 1;
      return certain(next);
    };
    if (isStart) {
      if (!problem.lowest) return null;
      return "goal" in problem.lowest
        ? removeGoal(problem.lowest.goal)
        : removeJunk(problem.lowest.junk);
    }

    const loose = SIDES.map(
      (side) =>
        s.junk[side] - s.lockedJunk[side] - Number(s.badDesecrated === side),
    );
    const allLoose = loose[0] + loose[1];
    if (allLoose <= 0) return null;
    const hasGoals = (s.hits & ~s.locked) !== 0;
    // One of them has to be lower than everything we want to keep
    const miss = hasGoals
      ? SIDES.reduce(
          (p, _, idx) => p * (1 - lowLevelShare[idx]) ** loose[idx],
          1,
        )
      : 0;
    const out: Chances = new Map();
    for (const [idx, side] of SIDES.entries()) {
      if (loose[idx] <= 0) continue;
      for (const [key] of removeJunk(side)) {
        out.set(key, ((1 - miss) * loose[idx]) / allLoose);
      }
    }
    if (hasGoals) {
      for (const [key, p] of remove(
        changed(s, { junk: { ...s.lockedJunk }, badDesecrated: undefined }),
      ) ?? []) {
        // Put the rest back
        const next = decode(key);
        next.junk = { ...s.junk };
        next.badDesecrated = s.badDesecrated;
        addTo(out, next, miss * p);
      }
    }
    return out;
  }
  // #endregion

  function* movesFrom(
    s: CraftState,
    isStart: boolean,
  ): Generator<[CraftAction, Chances | null]> {
    const one = (name: string): Material => ({ name, count: 1 });
    const now = certain(s);

    if (s.rarity === Rarity.Normal) {
      const magic = certain(changed(s, { rarity: Rarity.Magic }));
      for (const orb of TRANSMUTATION) {
        yield [
          { kind: "transmute", materials: [one(orb.name)] },
          draw(magic, orb.minLevel),
        ];
      }
      if (problem.staysMagic) return;
      let rare: Chances | null = certain(changed(s, { rarity: Rarity.Rare }));
      for (let i = 0; i < 4 && rare; ++i) rare = draw(rare, 0);
      yield [{ kind: "alchemy", materials: [one(ALCHEMY)] }, rare];
      return;
    }

    yield [
      { kind: "restart", materials: [], restart: true },
      certain(emptyState()),
    ];

    if (s.rarity === Rarity.Magic) {
      if (open(s, "prefix") + open(s, "suffix") > 0) {
        for (const orb of AUGMENTATION) {
          yield [
            { kind: "augment", materials: [one(orb.name)] },
            draw(now, orb.minLevel),
          ];
        }
      }
      // Clears the slot for another Orb of Augmentation
      yield [{ kind: "annul", materials: [one(ANNULMENT)] }, remove(s)];
      if (problem.staysMagic) return;

      const rare = changed(s, { rarity: Rarity.Rare });
      for (const orb of REGAL) {
        yield [
          { kind: "regal", materials: [one(orb.name)] },
          draw(certain(rare), orb.minLevel),
        ];
      }
      for (const [idx, goal] of goals.entries()) {
        if (!goal.greaterEssence || has(s.hits, idx) || s.crafted) continue;
        yield [
          {
            kind: "greater-essence",
            goal: idx,
            materials: goal.greaterEssence.materials,
          },
          withGoal(rare, idx, true),
        ];
      }
      return;
    }

    // #region Adding modifiers
    for (const orb of EXALTED) {
      for (const side of [undefined, ...SIDES]) {
        const sides = side ? [side] : SIDES;
        const slots = sides.reduce((sum, side) => sum + open(s, side), 0);
        if (slots < 1) continue;
        const materials = [one(orb.name)];
        if (side) materials.push(one(OMEN.exaltation[side]));

        const added = draw(now, orb.minLevel, sides);
        yield [{ kind: "exalt", side, materials }, added];
        if (slots >= 2 && added) {
          yield [
            {
              kind: "exalt-two",
              side,
              materials: [...materials, one(OMEN.greaterExaltation)],
            },
            draw(added, orb.minLevel, sides),
          ];
        }
        // Catalysts cost much more than a better orb or an omen
        const isPrecise = orb.minLevel > 0 && (side || slots < 2);
        if (!takesCatalysts(category) || !isPrecise) continue;
        for (const { name, tags } of CATALYSTS) {
          const isUseful = goals.some(
            ({ families, source, side }, idx) =>
              source === "pool" &&
              !has(s.hits, idx) &&
              open(s, side) > 0 &&
              sides.includes(side) &&
              families.some((f) => f.tags?.some((tag) => tags.includes(tag))),
          );
          if (!isUseful) continue;
          yield [
            {
              kind: "exalt-catalyst",
              side,
              materials: [
                { name, count: CATALYST_COUNT },
                ...materials,
                one(OMEN.catalysing),
              ],
            },
            draw(now, orb.minLevel, sides, tags),
          ];
        }
      }
    }

    if (!hasDesecrated(s) && itemLevel >= DESECRATED_LEVEL) {
      for (const side of SIDES) {
        if ((goalsOf[side] & ~s.hits) === 0) continue;
        // A random modifier is replaced if there is no slot for it
        const before = open(s, side) > 0 ? now : remove(s, [side]);
        if (!before) continue;
        const otherSide = side === "prefix" ? "suffix" : "prefix";
        const isAnySide = open(s, side) < 1 || open(s, otherSide) > 0;
        const liches = hasLichOmens(category)
          ? new Set(
              goals
                .filter((goal, idx) => goal.side === side && !has(s.hits, idx))
                .filter((goal) => goal.source === "desecrated")
                .flatMap(({ families }) => families.map(({ lich }) => lich)),
            )
          : [];
        for (const bone of bonesFor(category)) {
          for (const lich of [undefined, ...liches]) {
            for (const echoes of [false, true]) {
              const materials = [one(bone.name)];
              if (isAnySide) materials.push(one(OMEN.necromancy[side]));
              if (lich) materials.push(one(LICH_OMENS[lich]));
              if (echoes) materials.push(one(OMEN.echoes));
              yield [
                { kind: "desecrate", side, materials },
                chain(before, (next) =>
                  reveal(next, side, bone.minLevel, lich, echoes),
                ),
              ];
            }
          }
        }
      }
    }
    // #endregion

    // #region Removing and replacing modifiers
    for (const side of [undefined, ...SIDES]) {
      const removed = remove(s, side ? [side] : SIDES);
      if (!removed) continue;
      const withOmen = (name: string, omens: Record<Side, string>) =>
        side ? [one(name), one(omens[side])] : [one(name)];

      yield [
        {
          kind: "annul",
          side,
          materials: withOmen(ANNULMENT, OMEN.annulment),
        },
        removed,
      ];
      for (const orb of CHAOS) {
        yield [
          {
            kind: "chaos",
            side,
            materials: withOmen(orb.name, OMEN.erasure),
          },
          draw(removed, orb.minLevel),
        ];
      }
      if (s.crafted) continue;
      for (const [idx, goal] of goals.entries()) {
        if (!goal.perfectEssence || has(s.hits, idx)) continue;
        // Has to have a slot after the removal, whatever it removes
        if (side ? side !== goal.side : open(s, goal.side) < 1) continue;
        yield [
          {
            kind: "perfect-essence",
            side,
            goal: idx,
            materials: [
              ...goal.perfectEssence.materials,
              ...(side ? [one(OMEN.crystallisation[side])] : []),
            ],
          },
          chain(removed, (next) => withGoal(next, idx, true)),
        ];
      }
    }
    if (s.badDesecrated) {
      const next = changed(s, { badDesecrated: undefined });
      next.junk[s.badDesecrated] -= 1;
      yield [
        {
          kind: "annul-desecrated",
          materials: [one(ANNULMENT), one(OMEN.light)],
        },
        certain(next),
      ];
    }
    const whittled = whittle(s, isStart);
    if (whittled) {
      for (const orb of CHAOS) {
        yield [
          {
            kind: "whittle",
            materials: [one(orb.name), one(OMEN.whittling)],
          },
          draw(whittled, orb.minLevel),
        ];
      }
    }
    // #endregion

    // #region Fracturing, once per item
    if (isFractured(s)) return;
    const desecratedHits = goals.reduce(
      (mask, { source }, idx) =>
        source === "desecrated" ? mask | (1 << idx) : mask,
      0,
    );
    const looseJunk = { ...s.junk };
    if (s.badDesecrated) looseJunk[s.badDesecrated] -= 1;
    const fracturable =
      bitCount(s.hits & ~desecratedHits) +
      looseJunk.prefix +
      looseJunk.suffix -
      Number(s.goodDesecrated === true);
    if (fracturable >= 4) {
      const out: Chances = new Map();
      for (const idx of goals.keys()) {
        if (!has(s.hits & ~desecratedHits, idx)) continue;
        addTo(out, changed(s, { locked: 1 << idx }), 1 / fracturable);
      }
      for (const side of SIDES) {
        const next = changed(s, {});
        next.lockedJunk[side] = 1;
        addTo(out, next, looseJunk[side] / fracturable);
      }
      yield [{ kind: "fracture", materials: [one(FRACTURING)] }, out];
    }

    const marks = looseJunk.prefix + looseJunk.suffix;
    if (marks > 0) {
      for (const mark of forgemarksFor(category, itemLevel)) {
        const cleared = changed(s, {
          junk: {
            prefix: s.junk.prefix - looseJunk.prefix,
            suffix: s.junk.suffix - looseJunk.suffix,
          },
        });
        let out: Chances | null = certain(cleared);
        const weights = weightsFor(mark.minLevel);
        for (const side of SIDES) {
          for (let i = 0; i < looseJunk[side]; ++i) {
            const next: Chances = new Map();
            for (const [key, chance] of out) {
              drawInto(next, decode(key), chance, weights, [side], true);
            }
            out = next;
          }
        }
        yield [
          {
            kind: "reforge",
            materials: [{ name: mark.name, count: marks }],
          },
          out,
        ];
      }
    }
    // #endregion
  }

  // #region Collect everything that can happen to the item
  const keys: number[] = [];
  const moves: Move[][] = [];
  const indexOf = new Map<number, number>();
  const visit = (key: number) => {
    let idx = indexOf.get(key);
    if (idx == null) {
      idx = keys.length;
      indexOf.set(key, idx);
      keys.push(key);
    }
    return idx;
  };

  const priceCache = new Map<string, number | undefined>();
  const priceOf = (name: string) => {
    if (!priceCache.has(name)) priceCache.set(name, problem.priceOf(name));
    return priceCache.get(name);
  };
  function costOf(action: CraftAction): number | undefined {
    let total = action.restart ? basePrice : 0;
    for (const { name, count } of action.materials) {
      const price = priceOf(name);
      if (price == null) return undefined;
      total += price * count;
    }
    return total;
  }

  const isAllowed = ({ kind, materials }: CraftAction) =>
    !problem.perfectOrbs ||
    (kind !== "transmute" && kind !== "augment") ||
    PERFECT_ORBS.has(materials[0].name);

  const isDone = (s: CraftState) =>
    s.rarity === Rarity.Rare && s.hits === allHits;

  // A copy, because equal goals are sorted
  const startIdx = visit(toKey(changed(problem.start, {})));
  /** Not used, only to compare with the first step */
  const notAllowed: Move[] = [];
  const emptyIdx = sales ? -1 : visit(encode(emptyState()));
  for (let i = 0; i < keys.length; ++i) {
    const state = decode(keys[i]);
    moves[i] = [];
    if (isDone(state)) continue;
    for (const [action, chances] of movesFrom(state, i === startIdx)) {
      // The next base of a batch is not a part of this one
      if (!chances || (sales && action.restart)) continue;
      const cost = costOf(action);
      if (cost == null) continue;
      if (keys.length > MAX_STATES) throw new Error("Too many ways to craft");
      const next = Array.from(chances.keys(), visit);
      // Nothing changes
      if (next.length === 1 && next[0] === i) continue;
      const effort = problem.effort?.[action.restart ? "base" : "step"] ?? 0;
      const move = {
        action,
        cost,
        effort,
        chances: [...chances.values()],
        next,
      };
      if (isAllowed(action)) moves[i].push(move);
      else if (i === startIdx) notAllowed.push(move);
    }
  }
  // #endregion

  const find = (state: CraftState) => indexOf.get(toKey(changed(state, {})));

  function simulateWith(
    policy: Array<Move | undefined>,
    runs: number,
    random: () => number,
  ): CraftStatistics {
    const uses = new Map<CraftAction, number>();
    const results = Array.from({ length: runs }, () => {
      let cost = 0;
      let at = startIdx;
      for (let step = 0; step < MAX_STEPS && policy[at]; ++step) {
        const { action, chances, next, cost: price } = policy[at]!;
        cost += price;
        uses.set(action, (uses.get(action) ?? 0) + 1);
        let roll = random();
        let picked = 0;
        while (picked < next.length - 1 && roll >= chances[picked]) {
          roll -= chances[picked++];
        }
        at = next[picked];
      }
      const state = decode(keys[at]);
      return { cost, revenue: salePriceOf(problem, state), hits: state.hits };
    });

    const materials = new Map<string, number>();
    let bases = 0;
    for (const [action, count] of uses) {
      if (action.restart) bases += count / runs;
      for (const material of action.materials) {
        materials.set(
          material.name,
          (materials.get(material.name) ?? 0) + (material.count * count) / runs,
        );
      }
    }
    return {
      runs: results,
      materials: Array.from(materials, ([name, count]) => ({ name, count })),
      bases,
    };
  }

  function bestWith(
    policy: Array<Move | undefined>,
    state: CraftState,
  ): ReturnType<CraftSolution["best"]> {
    const idx = find(state);
    const move = idx == null ? undefined : policy[idx];
    if (!move) return undefined;
    return {
      action: move.action,
      cost: move.cost,
      outcomes: move.next.map((next, i) => ({
        chance: move.chances[i],
        state: decode(keys[next]),
      })),
    };
  }

  if (sales) {
    const { policy, value, spent, revenue, isLoss } = bestForBatch(
      moves,
      keys.map((key, idx) =>
        Math.max(
          salePriceOf(problem, decode(key)),
          idx === startIdx ? (problem.startValue ?? 0) : 0,
        ),
      ),
      startIdx,
    );
    const first = policy[startIdx]?.action;
    const hasMore = (key: number) =>
      bitCount(decode(key).hits) > bitCount(decode(keys[startIdx]).hits);
    const otherOrbs =
      first?.kind === "transmute" || first?.kind === "augment"
        ? [...moves[startIdx], ...notAllowed]
            .filter(({ action }) => action.kind === first.kind)
            .filter(({ action }) => action !== first)
            .map(({ action, cost, effort, chances, next }) => ({
              name: action.materials[0].name,
              cost,
              chance: chances.reduce(
                (sum, p, i) => (hasMore(keys[next[i]]) ? sum + p : sum),
                0,
              ),
              gain:
                chances.reduce((sum, p, i) => sum + p * value[next[i]], 0) -
                cost -
                effort -
                value[startIdx],
            }))
        : [];
    return {
      otherOrbs,
      states: keys.length,
      cost: spent,
      revenue,
      isLoss,
      costToContinue: spent,
      costFrom(state) {
        const idx = find(state);
        return idx == null ? Infinity : -value[idx];
      },
      best: (state) => bestWith(policy, state),
      simulate: (runs, random = Math.random) =>
        simulateWith(policy, runs, random),
    };
  }

  // #region Leave only what can't end up with an item impossible to finish
  let canFinish = new Set(keys.keys());
  for (;;) {
    for (const [i, list] of moves.entries()) {
      moves[i] = list.filter(({ next }) => next.every((n) => canFinish.has(n)));
    }
    const cameFrom: number[][] = keys.map(() => []);
    for (const [i, list] of moves.entries()) {
      for (const { next } of list) for (const n of next) cameFrom[n].push(i);
    }
    const reached = new Set<number>();
    const queue = [...keys.keys()].filter((i) => isDone(decode(keys[i])));
    while (queue.length) {
      const i = queue.pop()!;
      if (reached.has(i)) continue;
      reached.add(i);
      queue.push(...cameFrom[i]);
    }
    const isStable = reached.size === canFinish.size;
    canFinish = reached;
    if (isStable) break;
  }
  // #endregion

  // #region Shortest path
  // Most of the attempts end with a new base, and going through this loop
  // thousands of times would take forever. So the cost of a state is kept as
  // `spent + restarts * costOfNewItem`, where the last one is the same for all.
  const spent = new Float64Array(keys.length);
  const restarts = new Float64Array(keys.length);
  const policy: Array<Move | undefined> = new Array(keys.length);
  let fromEmpty = 0;
  let withEffort = true;
  const priceOfMove = ({ cost, effort }: Move) =>
    withEffort ? cost + effort : cost;

  const expected = (move: Move, self: number) => {
    if (move.action.restart) return priceOfMove(move) + fromEmpty;
    let sum = priceOfMove(move);
    let stays = 0;
    for (let i = 0; i < move.next.length; ++i) {
      const next = move.next[i];
      if (next === self) stays += move.chances[i];
      else sum += move.chances[i] * (spent[next] + restarts[next] * fromEmpty);
    }
    // Repeated until something changes
    return stays < 1 ? sum / (1 - stays) : Infinity;
  };
  const settle = (move: Move, self: number): number => {
    let sum = priceOfMove(move);
    let again = 0;
    let stays = 0;
    if (move.action.restart) {
      again = 1;
    } else {
      for (let i = 0; i < move.next.length; ++i) {
        const next = move.next[i];
        if (next === self) {
          stays += move.chances[i];
          continue;
        }
        sum += move.chances[i] * spent[next];
        again += move.chances[i] * restarts[next];
      }
    }
    sum /= 1 - stays;
    again /= 1 - stays;
    const change = Math.abs(sum - spent[self]) / (sum || 1);
    spent[self] = sum;
    restarts[self] = Math.min(1, again);
    return change;
  };

  /** Cost of every state when the current policy is followed */
  const evaluate = () => {
    let change = 1;
    for (let sweep = 0; sweep < MAX_SWEEPS && change > TOLERANCE; ++sweep) {
      change = 0;
      for (let i = keys.length - 1; i >= 0; --i) {
        const move = policy[i];
        if (move) change = Math.max(change, settle(move, i));
      }
    }
    // Huge if every attempt ends with a new base, so next round avoids that
    fromEmpty = spent[emptyIdx] / Math.max(1e-9, 1 - restarts[emptyIdx]);
    return change;
  };

  for (let round = 0; round < MAX_ROUNDS; ++round) {
    let isStable = true;
    for (let i = 0; i < keys.length; ++i) {
      const current = policy[i];
      let best = current ? expected(current, i) * (1 - TOLERANCE) : Infinity;
      for (const move of moves[i]) {
        const cost = expected(move, i);
        if (cost < best) {
          best = cost;
          policy[i] = move;
        }
      }
      if (policy[i] !== current) isStable = false;
    }
    const change = evaluate();
    if (isStable && change <= TOLERANCE) break;
  }
  const costAt = (idx: number) => spent[idx] + restarts[idx] * fromEmpty;
  const costs = keys.map((_, idx) => costAt(idx));
  const toContinue = moves[startIdx]
    .filter(({ action }) => !action.restart)
    .map((move) => ({ move, cost: expected(move, startIdx) }))
    .reduce<{ move?: Move; cost: number }>(
      (a, b) => (b.cost < a.cost ? b : a),
      { cost: Infinity },
    ).move;

  withEffort = false;
  evaluate();
  const canStart = canFinish.has(startIdx);
  // #endregion

  return {
    simulate: (runs, random = Math.random) =>
      simulateWith(policy, runs, random),
    isLoss: false,
    otherOrbs: [],
    states: keys.length,
    cost: canStart ? costAt(startIdx) : Infinity,
    costFrom(state) {
      const idx = find(state);
      return idx != null && canFinish.has(idx) ? costs[idx] : Infinity;
    },
    best: (state) => bestWith(policy, state),
    costToContinue: toContinue
      ? expected(toContinue, startIdx)
      : isDone(decode(keys[startIdx]))
        ? 0
        : Infinity,
  };
}

export function emptyState(): CraftState {
  return {
    rarity: Rarity.Normal,
    hits: 0,
    locked: 0,
    junk: { prefix: 0, suffix: 0 },
    lockedJunk: { prefix: 0, suffix: 0 },
    crafted: false,
  };
}

export function bitCount(mask: number): number {
  let count = 0;
  for (; mask; mask &= mask - 1) ++count;
  return count;
}
