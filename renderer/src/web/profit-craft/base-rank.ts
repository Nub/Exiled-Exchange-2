import { ITEMS_ITERATOR } from "@/assets/data";
import type { BaseType } from "@/assets/data/interfaces";
import type { ParsedItem } from "@/parser";
import { ItemCategory } from "@/parser/meta";

export interface WeakBase {
  /** How much lower its defences are than those of the best base, 0 to 1 */
  behind: number;
  /** Bases to buy instead, ref names */
  better: string[];
}

/** The base of the highest level for each kind of armour has this tag */
const TOP_LEVEL_TAG = "karui_basetype";
const VARIANT = /^(Runeforged|Runemastered) /;
// In the data with much higher defences than anything else, but can't be found
const NOT_FOUND = new Set(["Ornate Ringmail"]);

const DEFENCES = ["ar", "ev", "es"] as const;

const totalOf = ({ armour }: BaseType) =>
  DEFENCES.reduce((sum, key) => sum + (armour?.[key]?.[1] ?? 0), 0);
const kindOf = ({ armour, craftable }: BaseType) =>
  `${craftable?.category} ${DEFENCES.filter((key) => armour?.[key]?.[1])}`;

/**
 * Buyers want one of the two best bases for the defences they need:
 * - body armour with the highest defences, or one of the highest level, which
 *   has less of them and an implicit modifier instead
 * - for other slots, the two with the highest defences
 *
 * Undefined if the base is one of these, or it can't be told. Only for armour,
 * the data has neither damage of weapons nor implicit modifiers.
 */
export function weakBaseOf({ info }: ParsedItem): WeakBase | undefined {
  const own = totalOf(info);
  if (!own) return undefined;

  const kind = kindOf(info);
  const peers = [...ITEMS_ITERATOR('"armour": {')]
    .filter(
      (base) =>
        base.namespace === "ITEM" &&
        kindOf(base) === kind &&
        !VARIANT.test(base.refName) &&
        !NOT_FOUND.has(base.refName),
    )
    .sort((a, b) => totalOf(b) - totalOf(a));
  // Sorted, so it's the best of them
  const topLevel = peers.find(({ tags }) => tags.includes(TOP_LEVEL_TAG));
  if (!topLevel) return undefined;

  const [best] = peers;
  const second =
    info.craftable!.category === ItemCategory.BodyArmour
      ? topLevel
      : (peers.find((base) => totalOf(base) < totalOf(best)) ?? best);
  if (own >= totalOf(second)) return undefined;
  return {
    behind: 1 - own / totalOf(best),
    better: [best.refName, second.refName],
  };
}
