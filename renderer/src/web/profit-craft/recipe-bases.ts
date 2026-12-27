import { ITEM_BY_REF } from "@/assets/data";
import { ItemRarity, ParsedItem } from "@/parser";
import { createVirtualItem } from "@/parser/ParsedItem";

/** Best tiers of resistances and hybrid defences need it */
export const RECIPE_ITEM_LEVEL = 82;

/**
 * Bases that are sold white and used in the end game, one for each pool of
 * modifiers. Martial weapons are not here, because their damage is not in the
 * data, and without it there is no way to tell the price of the result.
 */
// prettier-ignore
export const RECIPE_BASES = [
  "Vile Robe", "Sleek Jacket", "Slipstrike Vest", "Warlord Cuirass", "Death Mail", "Zenith Vestments",
  "Ancestral Tiara", "Grinning Mask", "Freebooter Cap", "Imperial Greathelm", "Gladiatorial Helm", "Cryptic Crown",
  "Sekhema Sandals", "Daggerfoot Shoes", "Drakeskin Boots", "Tasalian Greaves", "Blacksteel Sabatons", "Cryptic Leggings",
  "Sirenscale Gloves", "Secured Wraps", "Polished Bracers", "Massive Mitts", "Blacksteel Gauntlets", "Adherent Cuffs",
  "Gold Ring", "Prismatic Ring", "Gold Amulet", "Stellar Amulet", "Utility Belt",
  "Tasalian Focus", "Attuned Wand", "Chiming Staff",
];

/** White item without quality and with average defences */
export function whiteBase(refName: string): ParsedItem | undefined {
  const info = ITEM_BY_REF("ITEM", refName)?.find((base) => base.craftable);
  if (!info) return undefined;
  const average = (range?: [number, number]) =>
    range?.[1] ? (range[0] + range[1]) / 2 : undefined;
  return createVirtualItem({
    info,
    rarity: ItemRarity.Normal,
    category: info.craftable!.category,
    itemLevel: RECIPE_ITEM_LEVEL,
    armourAR: average(info.armour?.ar),
    armourEV: average(info.armour?.ev),
    armourES: average(info.armour?.es),
  });
}
