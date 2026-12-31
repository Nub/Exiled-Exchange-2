import { ItemCategory, ParsedItem } from "@/parser";

export type Side = "prefix" | "suffix";
export type Lich = "Ulaman" | "Amanamu" | "Kurgal";

/** Item level, weight, then min and max for every number in the text */
export type ModTier = [level: number, weight: number, ...rolls: number[]];

/** Modifier with all of its tiers */
export interface ModFamily {
  /** Item can't have two modifiers of the same group */
  group: number;
  side: Side;
  refs: string[];
  tags?: string[];
  /** For every ref, text says "reduced" where the stat says "increased" */
  negated?: boolean[];
  /** Only for modifiers added by desecration */
  lich?: Lich;
  /** Best tier first */
  tiers: ModTier[];
}

export interface ModPool {
  maxPrefixes: number;
  maxSuffixes: number;
  families: ModFamily[];
}

interface PoolData {
  patch: string;
  classes: Record<string, [number, number, number[]]>;
  families: ModFamily[];
}

/**
 * Pools and weights come from exile-mcp (MIT, see data/LICENSE.exile-mcp),
 * which takes them from Craft of Exile. GGG doesn't publish the weights,
 * these are estimates of the community.
 * Regenerate with `scripts/make-craft-pools.mjs` after a patch.
 */
let loaded: Promise<PoolData> | undefined;

function loadPools(): Promise<PoolData> {
  loaded ??= import("./data/mod-pools.json").then(
    (module) => module.default as unknown as PoolData,
  );
  return loaded;
}

const CLASS_BY_CATEGORY: Partial<Record<ItemCategory, string>> = {
  [ItemCategory.Ring]: "Rings",
  [ItemCategory.Amulet]: "Amulets",
  [ItemCategory.Belt]: "Belts",
  [ItemCategory.Quiver]: "Quivers",
  [ItemCategory.TowerShield]: "Tower Shields",
  [ItemCategory.Buckler]: "Bucklers",
  [ItemCategory.Focus]: "Foci",
  [ItemCategory.Targe]: "Targes",
  [ItemCategory.CrestShield]: "Crest Shields",
  [ItemCategory.Spear]: "Spears",
  [ItemCategory.Flail]: "Flails",
  [ItemCategory.Wand]: "Wands",
  [ItemCategory.Dagger]: "Daggers",
  [ItemCategory.Claw]: "Claws",
  [ItemCategory.OneHandedAxe]: "One Hand Axes",
  [ItemCategory.OneHandedSword]: "One Hand Swords",
  [ItemCategory.OneHandedMace]: "One Hand Maces",
  [ItemCategory.Sceptre]: "Sceptres",
  [ItemCategory.Bow]: "Bows",
  [ItemCategory.Crossbow]: "Crossbows",
  [ItemCategory.Staff]: "Staves",
  [ItemCategory.Warstaff]: "Quarterstaves",
  [ItemCategory.TwoHandedAxe]: "Two Hand Axes",
  [ItemCategory.TwoHandedSword]: "Two Hand Swords",
  [ItemCategory.TwoHandedMace]: "Two Hand Maces",
  [ItemCategory.Talisman]: "Talismans",
  [ItemCategory.Trap]: "Traps",
};

const ARMOUR_CLASSES: Partial<Record<ItemCategory, string>> = {
  [ItemCategory.BodyArmour]: "Body Armours",
  [ItemCategory.Boots]: "Boots",
  [ItemCategory.Gloves]: "Gloves",
  [ItemCategory.Helmet]: "Helmets",
};

export function poolNameOf(item: ParsedItem): string | undefined {
  if (!item.category) return undefined;
  const armour = ARMOUR_CLASSES[item.category];
  if (!armour) return CLASS_BY_CATEGORY[item.category];

  const attributes = [
    item.armourAR && "STR",
    item.armourEV && "DEX",
    item.armourES && "INT",
  ].filter(Boolean);
  return attributes.length ? `${armour} (${attributes.join("/")})` : undefined;
}

/** Names of all pools, for a choice without an item */
export async function modPoolNames(): Promise<string[]> {
  return Object.keys((await loadPools()).classes);
}

export async function modPoolOf(item: ParsedItem): Promise<ModPool | null> {
  const name = poolNameOf(item);
  return name ? await modPoolByName(name) : null;
}

export async function modPoolByName(name: string): Promise<ModPool | null> {
  const { classes, families } = await loadPools();
  if (!classes[name]) return null;

  const [maxPrefixes, maxSuffixes, indexes] = classes[name];
  return {
    maxPrefixes,
    maxSuffixes,
    families: indexes.map((idx) => families[idx]),
  };
}
