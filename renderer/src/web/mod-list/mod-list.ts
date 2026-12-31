import type { ParsedItem } from "@/parser";
import { affixesOf, rollsOf } from "../profit-craft/goals";
import type { Lich, ModFamily, ModPool, Side } from "../profit-craft/mod-pools";
import { PERFECT_ESSENCES } from "../profit-craft/perfect-essences";
import { statText } from "../profit-craft/target-item";

export interface TierRow {
  /** 1 is the best, same as in the game */
  tier: number;
  /** Item level it needs */
  level: number;
  lines: string[];
  /** Item level is high enough */
  reachable: boolean;
  /** Item has it */
  onItem: boolean;
  /** Share among random modifiers of the same side at this item level */
  chance?: number;
}

export interface ModRow {
  key: string;
  side: Side;
  lich?: Lich;
  tags: string[];
  /** Best tier first */
  tiers: TierRow[];
  /** Best tier for this item level */
  best?: TierRow;
  /** The one that item has */
  current?: TierRow;
  chance?: number;
}

export interface EssenceRow {
  essence: string;
  side: Side;
  line: string;
}

const range = (min: number, max: number) =>
  min === max ? `${min}` : `${min}-${max}`;

/** Every modifier that the base can have, those on the item go first */
export function modRowsOf(
  pool: ModPool,
  itemLevel: number,
  item?: ParsedItem,
): ModRow[] {
  const affixes = item ? affixesOf(item, pool) : [];
  const totals = { prefix: 0, suffix: 0 };
  for (const { side, lich, tiers } of pool.families) {
    if (lich) continue;
    for (const [level, weight] of tiers) {
      if (level <= itemLevel) totals[side] += weight;
    }
  }

  const rows = pool.families.map((family, idx) => {
    const { side, lich, tags = [] } = family;
    const onItem = affixes.find((affix) => affix.family === family);
    const tiers = family.tiers.map((tier, tierIdx): TierRow => {
      const [level, weight] = tier;
      const reachable = level <= itemLevel;
      return {
        tier: tierIdx + 1,
        level,
        lines: linesOf(family, tierIdx),
        reachable,
        onItem: onItem?.level === level,
        // Desecrated ones are not added by orbs
        chance: !lich && reachable ? weight / totals[side] : undefined,
      };
    });
    return {
      key: `${idx}`,
      side,
      lich,
      tags,
      tiers,
      best: tiers.find((tier) => tier.reachable),
      current: tiers.find((tier) => tier.onItem),
      chance: lich
        ? undefined
        : tiers.reduce((sum, { chance = 0 }) => sum + chance, 0),
    };
  });
  return [
    ...rows.filter((row) => row.current),
    ...rows.filter((row) => !row.current),
  ];
}

function linesOf(family: ModFamily, tierIdx: number): string[] {
  const { refs, negated } = family;
  const tier = family.tiers[tierIdx];
  // "an additional Attack" stands for a number
  if (refs.length === 1 && !refs[0].includes("#") && tier.length > 2) {
    return [statText(refs[0], [[tier[2], tier[3]]], range)];
  }
  return refs.map((statRef, idx) =>
    statText(statRef, rollsOf(family, tier, idx), range, negated?.[idx]),
  );
}

/** Modifiers that only essences add */
export function essenceRowsOf(item: ParsedItem): EssenceRow[] {
  return PERFECT_ESSENCES.filter(({ categories }) =>
    categories.has(item.category!),
  ).map(({ essence, side, ref, rolls }) => ({
    essence,
    side,
    line: statText(ref, rolls, range),
  }));
}

/** Every word has to be somewhere in the text or in the tags */
export function matchesSearch(
  search: string,
  lines: string[],
  tags: string[] = [],
): boolean {
  const text = [...lines, ...tags].join(" ").toLowerCase();
  return search
    .toLowerCase()
    .split(/\s+/)
    .every((word) => text.includes(word));
}
