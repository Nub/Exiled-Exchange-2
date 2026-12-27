import { ITEM_BY_REF } from "@/assets/data";
import { ItemRarity, ParsedItem } from "@/parser";
import { getMaxSockets } from "@/parser/Parser";
import { createVirtualItem } from "@/parser/ParsedItem";

/** Best tiers of resistances and hybrid defences need it */
export const RECIPE_ITEM_LEVEL = 82;

// prettier-ignore
const ARMOUR_BASES = [
  "Vile Robe", "Sleek Jacket", "Slipstrike Vest", "Warlord Cuirass", "Death Mail", "Zenith Vestments",
  "Ancestral Tiara", "Grinning Mask", "Freebooter Cap", "Imperial Greathelm", "Gladiatorial Helm", "Cryptic Crown",
  "Sekhema Sandals", "Daggerfoot Shoes", "Drakeskin Boots", "Tasalian Greaves", "Blacksteel Sabatons", "Cryptic Leggings",
  "Sirenscale Gloves", "Secured Wraps", "Polished Bracers", "Massive Mitts", "Blacksteel Gauntlets", "Adherent Cuffs",
  "Tasalian Focus",
];
const CASTER_BASES = ["Attuned Wand", "Chiming Staff"];
/** The rest of the rings and amulets have the same pool of modifiers */
const JEWELLERY_BASES = [
  "Gold Ring",
  "Prismatic Ring",
  "Gold Amulet",
  "Stellar Amulet",
  "Utility Belt",
];
// prettier-ignore
const MORE_JEWELLERY_BASES = [
  "Amethyst Ring", "Ruby Ring", "Sapphire Ring", "Topaz Ring", "Breach Ring",
  "Solar Amulet", "Lunar Amulet", "Heavy Belt",
];
/**
 * Damage of these is not in the data, and without it there is no way to tell
 * the price of a finished weapon. It doesn't matter for a base.
 */
// prettier-ignore
const MARTIAL_BASES = [
  "Warmonger Bow", "Obliterator Bow", "Gemini Bow", "Siege Crossbow", "Desolate Crossbow",
  "Striking Quarterstaff", "Aegis Quarterstaff", "Flying Spear", "Primed Quiver", "Visceral Quiver",
];

/** What is made of white bases */
export type RecipeKind = "rare" | "magic" | "exceptional";
export const RECIPE_KINDS: RecipeKind[] = ["magic", "exceptional", "rare"];

/** Exceptional bases have one of these, and drop only white */
export type Exceptional = "sockets" | "quality";
/** Out of 30, there are few with more */
const EXCEPTIONAL_QUALITY = 28;

export interface RecipeBase {
  refName: string;
  exceptional?: Exceptional;
}

/** The ones that take fewer searches go first */
export function basesFor(kind: RecipeKind): RecipeBase[] {
  const plain = (refNames: string[]) =>
    refNames.map((refName) => ({ refName }));
  switch (kind) {
    case "rare":
      return plain([...ARMOUR_BASES, ...JEWELLERY_BASES, ...CASTER_BASES]);
    case "magic":
      return plain([
        ...JEWELLERY_BASES,
        ...MORE_JEWELLERY_BASES,
        ...MARTIAL_BASES,
        ...CASTER_BASES,
        ...ARMOUR_BASES,
      ]);
    case "exceptional":
      return (["sockets", "quality"] as const).flatMap((exceptional) =>
        [...ARMOUR_BASES, ...CASTER_BASES, ...MARTIAL_BASES]
          .filter((refName) => !refName.endsWith("Quiver"))
          .map((refName) => ({ refName, exceptional })),
      );
  }
}

/** White item with average defences */
export function whiteBase({
  refName,
  exceptional,
}: RecipeBase): ParsedItem | undefined {
  const info = ITEM_BY_REF("ITEM", refName)?.find((base) => base.craftable);
  if (!info) return undefined;
  const average = (range?: [number, number]) =>
    range?.[1] ? (range[0] + range[1]) / 2 : undefined;
  const item = createVirtualItem({
    info,
    rarity: ItemRarity.Normal,
    category: info.craftable!.category,
    itemLevel: RECIPE_ITEM_LEVEL,
    armourAR: average(info.armour?.ar),
    armourEV: average(info.armour?.ev),
    armourES: average(info.armour?.es),
  });
  if (exceptional === "quality") item.quality = EXCEPTIONAL_QUALITY;
  if (exceptional === "sockets") {
    const normal = getMaxSockets(item) ?? 0;
    const current = normal + 1;
    item.augmentSockets = {
      normal,
      current,
      available: current,
      empty: 0,
      augments: Array(current).fill(null),
    };
  }
  return item;
}

/** Not worth less than the base, so it can be crafted in the same way */
export function isAsGoodAs(item: ParsedItem, base: ParsedItem): boolean {
  const extraSockets = ({ augmentSockets: sockets }: ParsedItem) =>
    sockets ? Math.max(0, sockets.current - sockets.normal) : 0;
  const extraQuality = ({ quality = 0 }: ParsedItem) =>
    quality > 20 ? quality : 0;
  return (
    item.info.refName === base.info.refName &&
    (item.itemLevel ?? 0) >= (base.itemLevel ?? 0) &&
    extraSockets(item) >= extraSockets(base) &&
    // The player will see that a few percent less is not the same
    extraQuality(item) >= Math.min(21, extraQuality(base))
  );
}
