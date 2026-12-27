import { BENCH_LADDERS } from "../forge-bench/bench";

/** Turns several of one item into another without the exchange */
export interface Conversion {
  from: string;
  to: string;
  count: number;
  how: "forge" | "stack" | "wombgift";
}

const SHARDS = ["Transmutation", "Regal", "Chance"].map((name): Conversion => ({
  from: `${name} Shard`,
  to: name === "Regal" ? "Regal Orb" : `Orb of ${name}`,
  count: 10,
  how: "stack",
}));

/**
 * Only conversions with a certain result. Not here: Catalysts and Soul Cores,
 * which forge into a random one, Origin Cores, which are made in a map, and
 * Triskelions, because no source says how many pieces one takes.
 */
export const CONVERSIONS: Conversion[] = [
  ...BENCH_LADDERS.flatMap((ladder) =>
    ladder.slice(1).map((to, idx): Conversion => ({
      from: ladder[idx],
      to,
      count: 3,
      how: "forge",
    })),
  ),
  ...SHARDS,
  {
    from: "Artificer's Shard",
    to: "Artificer's Orb",
    count: 10,
    how: "stack",
  },
  {
    from: "Simulacrum Splinter",
    to: "Simulacrum",
    count: 300,
    how: "stack",
  },
  // Grown on the Genesis Tree, which also takes Hiveblood
  { from: "Breach Splinter", to: "Breachstone", count: 300, how: "wombgift" },
];
