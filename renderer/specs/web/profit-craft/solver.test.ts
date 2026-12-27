import { describe, expect, it } from "vitest";
import { ItemCategory } from "@/parser/meta";
import type { ModFamily, ModPool, Side } from "@/web/profit-craft/mod-pools";
import { findRoute } from "@/web/profit-craft/plan";
import {
  CraftGoal,
  CraftProblem,
  CraftState,
  emptyState,
  Rarity,
  solve,
} from "@/web/profit-craft/solver";

const family = (
  group: number,
  side: Side,
  weights: Array<[level: number, weight: number]>,
  extra: Partial<ModFamily> = {},
): ModFamily => ({
  group,
  side,
  refs: [`${side} ${group}`],
  tiers: weights,
  ...extra,
});

// Four prefixes and four suffixes, equally likely
const families = [
  ...[1, 2, 3, 4].map((n) =>
    family(n, "prefix", [
      [60, 25],
      [1, 75],
    ]),
  ),
  ...[5, 6, 7, 8].map((n) =>
    family(n, "suffix", [
      [60, 25],
      [1, 75],
    ]),
  ),
  ...[11, 12, 13, 14, 15].map((n) =>
    family(n, "suffix", [[65, 1]], { lich: n === 11 ? "Ulaman" : "Kurgal" }),
  ),
];
const pool: ModPool = { maxPrefixes: 3, maxSuffixes: 3, families };

const goal = (group: number, minLevel = 1): CraftGoal => {
  const found = families.find((f) => f.group === group)!;
  return {
    side: found.side,
    families: [found],
    minLevel,
    source: found.lich ? "desecrated" : "pool",
  };
};
const rare = (changes: Partial<CraftState>): CraftState => ({
  ...emptyState(),
  rarity: Rarity.Rare,
  ...changes,
});
const problem = (
  goals: CraftGoal[],
  start: CraftState,
  prices: Record<string, number>,
): CraftProblem => ({
  category: ItemCategory.Boots,
  itemLevel: 82,
  pool,
  goals,
  start,
  basePrice: 1000,
  priceOf: (name) => prices[name],
});

describe("solve", () => {
  it("costs nothing when the item is finished", () => {
    const start = rare({ hits: 1 });
    const solution = solve(problem([goal(1)], start, {}));
    expect(solution.costFrom(start)).toBe(0);
    expect(solution.best(start)).toBeUndefined();
  });

  it("adds a modifier with the known chance", () => {
    // One open slot, and one of four prefixes is wanted
    const start = rare({ junk: { prefix: 2, suffix: 3 } });
    const solution = solve(
      problem([goal(1)], start, { "Exalted Orb": 1, "Orb of Annulment": 10 }),
    );
    const move = solution.best(start)!;
    expect(move.action.kind).toBe("exalt");
    const hit = move.outcomes.find(({ state }) => state.hits === 1)!;
    expect(hit.chance).toBeCloseTo(1 / 4);
  });

  it("uses the average number of attempts", () => {
    // Prefix 2 is taken, so one of three is wanted, and only the added one
    // can be removed after a miss: 3 exalts and 2 annulments
    const start = rare({
      hits: 0b10,
      locked: 0b10,
      junk: { prefix: 1, suffix: 3 },
      lockedJunk: { prefix: 1, suffix: 3 },
    });
    const solution = solve(
      problem([goal(1), goal(2)], start, {
        "Exalted Orb": 1,
        "Orb of Annulment": 10,
      }),
    );
    expect(solution.costFrom(start)).toBeCloseTo(3 * 1 + 2 * 10);
    expect(solution.costToContinue).toBeCloseTo(23);
  });

  it("agrees with a simulation", () => {
    const start = emptyState();
    const solution = solve({
      ...problem([goal(1, 60), goal(5), goal(6)], start, {
        "Orb of Transmutation": 1,
        "Orb of Augmentation": 1,
        "Regal Orb": 2,
        "Exalted Orb": 3,
        "Orb of Annulment": 20,
        "Chaos Orb": 15,
      }),
      basePrice: 5,
    });
    let seed = 1;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const { runs, materials, bases } = solution.simulate(20_000, random);
    const average = runs.reduce((sum, { cost }) => sum + cost, 0) / runs.length;
    expect(average / solution.costFrom(start)).toBeCloseTo(1, 1);
    expect(bases).toBeGreaterThan(0);
    // Every attempt starts with one
    const transmutes = materials.find(({ name }) => /Transm/.test(name))!;
    expect(transmutes.count).toBeCloseTo(bases + 1);
  });

  it("prefers better currency when it pays off", () => {
    const start = rare({ junk: { prefix: 2, suffix: 3 } });
    const prices = { "Exalted Orb": 1, "Orb of Annulment": 50 };
    const chance = (extra: Record<string, number>) => {
      const solution = solve(
        problem([goal(1, 60)], start, { ...prices, ...extra }),
      );
      return solution
        .best(start)!
        .outcomes.find(({ state }) => state.hits === 1)!.chance;
    };
    expect(chance({})).toBeCloseTo(1 / 16);
    // Lower tiers can't be added
    expect(chance({ "Perfect Exalted Orb": 2 })).toBeCloseTo(1 / 4);
    expect(chance({ "Perfect Exalted Orb": 2000 })).toBeCloseTo(1 / 16);
  });

  it("can add the best tier even if its level is too low for the orb", () => {
    const start = rare({ junk: { prefix: 2, suffix: 3 } });
    const solution = solve({
      ...problem([goal(1)], start, {
        "Perfect Exalted Orb": 1,
        "Orb of Annulment": 50,
      }),
      itemLevel: 45,
    });
    const { outcomes } = solution.best(start)!;
    const hit = outcomes.find(({ state }) => state.hits === 1)!;
    expect(hit.chance).toBeCloseTo(1 / 4);
  });

  it("knows how many modifiers are revealed after desecration", () => {
    const start = rare({ hits: 1, junk: { prefix: 2, suffix: 2 } });
    const goals = [goal(1), goal(11)];
    const chance = (extra: Record<string, number>) =>
      solve(
        problem(goals, start, {
          "Preserved Rib": 1,
          "Omen of Light": 50,
          "Orb of Annulment": 50,
          ...extra,
        }),
      )
        .best(start)!
        .outcomes.find(({ state }) => state.hits === 3)!.chance;
    // One of the options is always from the five that only it can add
    expect(chance({})).toBeCloseTo(1 / 5);
    expect(chance({ "Omen of Abyssal Echoes": 1 })).toBeCloseTo(
      1 - (4 / 5) ** 2,
    );
  });

  it("reveals usual modifiers too", () => {
    const start = rare({ hits: 1, junk: { prefix: 1, suffix: 3 } });
    const move = solve(
      problem([goal(1), goal(2)], start, {
        "Preserved Rib": 1,
        "Orb of Annulment": 50,
        "Omen of Light": 50,
      }),
    ).best(start)!;
    expect(move.action.kind).toBe("desecrate");
    const hit = move.outcomes.find(({ state }) => state.hits === 3)!;
    // Two options, each is one of three prefixes that are left
    expect(hit.chance).toBeCloseTo(1 - (2 / 3) ** 2);
    expect(hit.state.goodDesecrated).toBe(true);
  });

  it("clears a slot of a magic item to augment it again", () => {
    const magic = { ...emptyState(), rarity: Rarity.Magic };
    const start = { ...magic, hits: 1, junk: { prefix: 0, suffix: 1 } };
    const solution = solve({
      ...problem([goal(1), goal(5)], start, {
        "Orb of Augmentation": 1,
        "Orb of Annulment": 1,
        "Regal Orb": 1,
      }),
      sales: [0, 0, 0, 100],
    });
    expect(solution.best(start)!.action.kind).toBe("annul");
  });

  it("never touches fractured modifiers", () => {
    const start = rare({
      hits: 1,
      locked: 1,
      junk: { prefix: 1, suffix: 0 },
    });
    const solution = solve(
      problem([goal(1), goal(2)], start, {
        "Chaos Orb": 1,
        "Orb of Annulment": 1,
      }),
    );
    for (const { state } of solution.best(start)!.outcomes) {
      expect(state.hits & 1).toBe(1);
    }
  });

  it("can start over only if there is a way to finish", () => {
    const start = rare({ junk: { prefix: 3, suffix: 3 } });
    expect(solve(problem([goal(1)], start, {})).costFrom(start)).toBe(Infinity);
  });
});

describe("solving for a batch", () => {
  const batch = (
    start: CraftState,
    sales: number[],
    prices: Record<string, number>,
  ) => solve({ ...problem([goal(1)], start, prices), sales });

  it("doesn't save an item that is not worth it", () => {
    const start = rare({ junk: { prefix: 2, suffix: 3 } });
    const missed = rare({ junk: { prefix: 3, suffix: 3 } });
    const orbs = { "Exalted Orb": 1, "Orb of Annulment": 90 };
    const solution = batch(start, [0, 100], orbs);
    expect(solution.best(start)!.action.kind).toBe("exalt");
    expect(solution.best(missed)).toBeUndefined();
    // One of four is sold for 100
    expect(solution.revenue).toBeCloseTo(25);
    expect(solution.cost).toBeCloseTo(1);
    expect(solution.isLoss).toBe(false);
    // The same item is worth saving when it costs less
    const cheap = batch(start, [0, 100], { ...orbs, "Orb of Annulment": 2 });
    expect(cheap.best(missed)!.action.kind).toBe("annul");
    expect(cheap.revenue! - cheap.cost).toBeGreaterThan(24);
  });

  it("agrees with a simulation", () => {
    const start = rare({ junk: { prefix: 2, suffix: 3 } });
    const solution = batch(start, [0, 100], {
      "Exalted Orb": 5,
      "Orb of Annulment": 2,
      "Chaos Orb": 4,
    });
    let seed = 1;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const { runs } = solution.simulate(20_000, random);
    const average = (key: "cost" | "revenue") =>
      runs.reduce((sum, run) => sum + run[key], 0) / runs.length;
    expect(average("cost") / solution.cost).toBeCloseTo(1, 1);
    expect(average("revenue") / solution.revenue!).toBeCloseTo(1, 1);
  });

  it("tells when it's better not to craft", () => {
    const start = rare({ junk: { prefix: 2, suffix: 3 } });
    const solution = batch(start, [0, 100], { "Exalted Orb": 30 });
    expect(solution.isLoss).toBe(true);
    expect(solution.best(start)!.action.kind).toBe("exalt");
    expect(solution.cost).toBeCloseTo(30);
  });

  it("prefers fewer clicks when time is worth more than orbs", () => {
    const start = rare({ junk: { prefix: 2, suffix: 3 } });
    const prices = {
      "Exalted Orb": 1,
      "Perfect Exalted Orb": 20,
      "Orb of Annulment": 1,
    };
    const chance = (step: number) =>
      solve({
        ...problem([goal(1, 60)], start, prices),
        sales: [0, 1000],
        effort: { step, base: 0 },
      })
        .best(start)!
        .outcomes.find(({ state }) => state.hits === 1)!.chance;
    expect(chance(0)).toBeCloseTo(1 / 16);
    expect(chance(5)).toBeCloseTo(1 / 4);
  });
});

describe("findRoute", () => {
  const prices = {
    "Orb of Transmutation": 1,
    "Orb of Augmentation": 1,
    "Regal Orb": 2,
    "Exalted Orb": 3,
    "Orb of Annulment": 20,
  };
  const rest = {
    ...problem([goal(1), goal(5)], emptyState(), {}),
    priceOf: undefined,
  };

  it("leads from a white base to the finished item", () => {
    const route = findRoute({ ...rest, prices, basePrice: 5 })!;
    expect(route.steps[0].action.kind).toBe("transmute");
    const reached = new Set(route.steps.flatMap((step) => step.hopeFor));
    expect([...reached].sort()).toEqual([0, 1]);
    expect(route.cost).toBeGreaterThan(0);
    expect(route.startsOver).toBe(false);
  });

  it("has no steps for a finished item", () => {
    const route = findRoute({ ...rest, prices, start: rare({ hits: 3 }) })!;
    expect(route).toMatchObject({ steps: [], cost: 0 });
  });

  it("tells when there is no way", () => {
    expect(findRoute({ ...rest, prices: {} })).toBeNull();
  });
});
