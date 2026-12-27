import {
  ALCHEMY,
  ANNULMENT,
  AUGMENTATION,
  boneFor,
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
}

export interface CraftStatistics {
  /** Of every run, the lowest first */
  costs: number[];
  /** Average use of materials */
  materials: Material[];
  /** Average number of new bases */
  bases: number;
}

interface Move {
  action: CraftAction;
  cost: number;
  chances: number[];
  next: number[];
}

export interface Outcome {
  chance: number;
  state: CraftState;
}

export interface CraftSolution {
  /** Average cost to finish the item, starting with this state */
  costFrom(state: CraftState): number;
  /** Undefined if the item is finished */
  best(
    state: CraftState,
  ): { action: CraftAction; cost: number; outcomes: Outcome[] } | undefined;
  /** Follows the best actions from the start until the item is finished */
  simulate(runs: number, random?: () => number): CraftStatistics;
  /** Cost with the best action other than starting over */
  costToContinue: number;
  states: number;
}

const SIDES: Side[] = ["prefix", "suffix"];
const MAX_STATES = 60_000;
const MAX_STEPS = 50_000;
const MAX_ROUNDS = 100;
const MAX_SWEEPS = 200;
// Relative, prices and weights are much less accurate
const TOLERANCE = 1e-6;

type Chances = Map<number, number>;

// #region State as a number, to have it as a key
function encode(s: CraftState): number {
  const des = !s.badDesecrated ? 0 : s.badDesecrated === "prefix" ? 1 : 2;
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
    badDesecrated: des === 0 ? undefined : SIDES[des - 1],
  };
}
// #endregion

export function solve(problem: CraftProblem): CraftSolution {
  const { goals, pool, itemLevel, category, basePrice } = problem;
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

  function weightsFor(minLevel: number, boosted?: string[]): Weights {
    const key = `${minLevel} ${boosted?.join()}`;
    const cached = weightsCache.get(key);
    if (cached) return cached;

    const sum = (family: ModFamily, from: number) => {
      if (family.lich) return 0;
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
          minLevel,
        ),
        suffix: sumAll(
          pool.families.filter(({ side }) => side === "suffix"),
          minLevel,
        ),
      },
      hit: goals.map((goal) =>
        goal.source === "pool"
          ? sumAll(goal.families, Math.max(minLevel, goal.minLevel))
          : 0,
      ),
      family: goals.map((goal) =>
        goal.source === "pool" ? sumAll(goal.families, minLevel) : 0,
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
          removed.push(changed(s, { hits: s.hits & ~(1 << idx) }));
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

  /** Chance that one of the revealed modifiers is wanted */
  function revealChance(goal: CraftGoal, lich?: Lich): number {
    const options = pool.families.filter(
      (family) => family.lich && family.side === goal.side,
    );
    const wanted = goal.families.length;
    const missAll = (total: number, picks: number) => {
      let miss = 1;
      for (let i = 0; i < picks; ++i) {
        miss *= Math.max(0, total - wanted - i) / Math.max(1, total - i);
      }
      return miss;
    };
    if (!lich) return 1 - missAll(options.length, REVEAL_OPTIONS);

    // The omen decides only one of the options
    const ofLich = options.filter((family) => family.lich === lich).length;
    const wantedOfLich = goal.families.filter(
      (family) => family.lich === lich,
    ).length;
    if (!ofLich) return 0;
    return (
      1 -
      (1 - wantedOfLich / ofLich) *
        missAll(options.length - 1, REVEAL_OPTIONS - 1)
    );
  }

  /** How likely a random modifier has a lower level than any of the wanted */
  const lowLevelShare = SIDES.map((side) => {
    const lowest = Math.min(
      ...goals
        .filter((goal) => goal.source === "pool")
        .map((goal) => goal.minLevel),
      DESECRATED_LEVEL,
    );
    const { total } = weightsFor(EXALTED[1].minLevel);
    const above = weightsFor(Math.max(lowest, EXALTED[1].minLevel)).total;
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
        if (!takesCatalysts(category)) continue;
        for (const { name, tags } of CATALYSTS) {
          const isUseful = goals.some(
            ({ families, source }, idx) =>
              source === "pool" &&
              !has(s.hits, idx) &&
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
      for (const [idx, goal] of goals.entries()) {
        if (goal.source !== "desecrated" || open(s, goal.side) < 1) continue;
        const liches = hasLichOmens(category)
          ? new Set(goal.families.map(({ lich }) => lich))
          : [];
        for (const lich of [undefined, ...liches]) {
          for (const echoes of [false, true]) {
            let chance = revealChance(goal, lich);
            if (echoes) chance = 1 - (1 - chance) ** 2;
            const materials = [one(boneFor(category))];
            const otherSide = goal.side === "prefix" ? "suffix" : "prefix";
            if (open(s, otherSide) > 0) {
              materials.push(one(OMEN.necromancy[goal.side]));
            }
            if (lich) materials.push(one(LICH_OMENS[lich]));
            if (echoes) materials.push(one(OMEN.echoes));

            const miss = changed(s, { badDesecrated: goal.side });
            miss.junk[goal.side] += 1;
            const out: Chances = new Map();
            addTo(out, changed(s, { hits: s.hits | (1 << idx) }), chance);
            addTo(out, miss, 1 - chance);
            yield [
              { kind: "desecrate", side: goal.side, goal: idx, materials },
              out,
            ];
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
      bitCount(s.hits & ~desecratedHits) + looseJunk.prefix + looseJunk.suffix;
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

  const isDone = (s: CraftState) =>
    s.rarity === Rarity.Rare && s.hits === allHits;

  // A copy, because equal goals are sorted
  const startIdx = visit(toKey(changed(problem.start, {})));
  const emptyIdx = visit(encode(emptyState()));
  for (let i = 0; i < keys.length; ++i) {
    const state = decode(keys[i]);
    moves[i] = [];
    if (isDone(state)) continue;
    for (const [action, chances] of movesFrom(state, i === startIdx)) {
      if (!chances) continue;
      const cost = costOf(action);
      if (cost == null) continue;
      if (keys.length > MAX_STATES) throw new Error("Too many ways to craft");
      const next = Array.from(chances.keys(), visit);
      // Nothing changes
      if (next.length === 1 && next[0] === i) continue;
      moves[i].push({ action, cost, chances: [...chances.values()], next });
    }
  }
  // #endregion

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

  const expected = (move: Move, self: number) => {
    if (move.action.restart) return move.cost + fromEmpty;
    let sum = move.cost;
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
    let sum = move.cost;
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
    const change = Math.abs(sum - spent[self]) / sum;
    spent[self] = sum;
    restarts[self] = Math.min(1, again);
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
    if (isStable && change <= TOLERANCE) break;
  }
  const costAt = (idx: number) => spent[idx] + restarts[idx] * fromEmpty;
  // #endregion

  const find = (state: CraftState) => indexOf.get(toKey(changed(state, {})));

  function simulate(runs: number, random = Math.random): CraftStatistics {
    const uses = new Map<CraftAction, number>();
    const costs = Array.from({ length: runs }, () => {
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
      return cost;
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
      costs: costs.sort((a, b) => a - b),
      materials: Array.from(materials, ([name, count]) => ({ name, count })),
      bases,
    };
  }

  return {
    simulate,
    states: keys.length,
    costFrom(state) {
      const idx = find(state);
      return idx != null && canFinish.has(idx) ? costAt(idx) : Infinity;
    },
    best(state) {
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
    },
    costToContinue: Math.min(
      Infinity,
      ...moves[startIdx]
        .filter(({ action }) => !action.restart)
        .map((move) => expected(move, startIdx)),
      isDone(decode(keys[startIdx])) ? 0 : Infinity,
      startIdx === emptyIdx ? costAt(emptyIdx) : Infinity,
    ),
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
