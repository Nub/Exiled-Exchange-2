import { ACCESSORY, ItemCategory, WEAPON } from "@/parser/meta";
import type { Lich, Side } from "./mod-pools";

/**
 * Currency of patch 1.0. The names are used to look up the price, and the ones
 * without a price are never suggested, so removed items take care of themselves.
 */
export interface Orb {
  name: string;
  /** Lowest level of the modifier that can be added */
  minLevel: number;
}

function orbs(name: string, greater: number, perfect: number): Orb[] {
  return [
    { name, minLevel: 0 },
    { name: `Greater ${name}`, minLevel: greater },
    { name: `Perfect ${name}`, minLevel: perfect },
  ];
}

export const TRANSMUTATION = orbs("Orb of Transmutation", 44, 70);
export const AUGMENTATION = orbs("Orb of Augmentation", 44, 70);
export const REGAL = orbs("Regal Orb", 35, 50);
export const EXALTED = orbs("Exalted Orb", 35, 50);
export const CHAOS = orbs("Chaos Orb", 35, 50);
export const ALCHEMY = "Orb of Alchemy";
export const ANNULMENT = "Orb of Annulment";
export const FRACTURING = "Fracturing Orb";
export const ARTIFICER = "Artificer's Orb";

export const OMEN = {
  exaltation: {
    prefix: "Omen of Sinistral Exaltation",
    suffix: "Omen of Dextral Exaltation",
  },
  annulment: {
    prefix: "Omen of Sinistral Annulment",
    suffix: "Omen of Dextral Annulment",
  },
  erasure: {
    prefix: "Omen of Sinistral Erasure",
    suffix: "Omen of Dextral Erasure",
  },
  crystallisation: {
    prefix: "Omen of Sinistral Crystallisation",
    suffix: "Omen of Dextral Crystallisation",
  },
  necromancy: {
    prefix: "Omen of Sinistral Necromancy",
    suffix: "Omen of Dextral Necromancy",
  },
  greaterExaltation: "Omen of Greater Exaltation",
  catalysing: "Omen of Catalysing Exaltation",
  whittling: "Omen of Whittling",
  light: "Omen of Light",
  echoes: "Omen of Abyssal Echoes",
} satisfies Record<string, string | Record<Side, string>>;

export const LICH_OMENS: Record<Lich, string> = {
  Ulaman: "Omen of the Sovereign",
  Amanamu: "Omen of the Liege",
  Kurgal: "Omen of the Blackblooded",
};

/** Doesn't work on armour */
export function hasLichOmens(category: ItemCategory) {
  return WEAPON.has(category) || ACCESSORY.has(category);
}

/** Every desecrated modifier has this level */
export const DESECRATED_LEVEL = 65;
/**
 * Modifiers to choose from at the Well of Souls. One can be added only by
 * desecration, the others by orbs too. The game doesn't tell how many there
 * are of each, so this is an assumption.
 */
export const REVEAL_OPTIONS = { desecrated: 1, regular: 2 };

type Material = "iron" | "gold" | "hide";

function materialOf(category: ItemCategory): Material {
  if (WEAPON.has(category) || category === ItemCategory.Quiver) return "iron";
  return category === ItemCategory.Ring || category === ItemCategory.Amulet
    ? "gold"
    : "hide";
}

/** The cheapest one that works on any item level goes first */
export function bonesFor(category: ItemCategory): Orb[] {
  const part = ACCESSORY.has(category)
    ? "Collarbone"
    : materialOf(category) === "iron"
      ? "Jawbone"
      : "Rib";
  return [
    { name: `Preserved ${part}`, minLevel: 0 },
    { name: `Ancient ${part}`, minLevel: 40 },
  ];
}

const FORGEMARKS: Record<Material, Array<Orb & { maxItemLevel?: number }>> = {
  iron: [
    { name: "Crimson Iron", minLevel: 0, maxItemLevel: 64 },
    { name: "Sanguine Iron", minLevel: 35 },
    { name: "Sovereign Iron", minLevel: 50 },
  ],
  hide: [
    { name: "Scarlet Hide", minLevel: 0, maxItemLevel: 64 },
    { name: "Incurable Hide", minLevel: 35 },
    { name: "Undying Hide", minLevel: 50 },
  ],
  gold: [
    { name: "Vermilion Gold", minLevel: 0, maxItemLevel: 64 },
    { name: "Auric Gold", minLevel: 35 },
    { name: "Eternal Gold", minLevel: 50 },
  ],
};

export function forgemarksFor(category: ItemCategory, itemLevel: number) {
  return FORGEMARKS[materialOf(category)].filter(
    ({ maxItemLevel }) => !maxItemLevel || itemLevel <= maxItemLevel,
  );
}

/** Used up by Omen of Catalysing Exaltation to favour modifiers with the tag */
export const CATALYSTS: Array<{ name: string; tags: string[] }> = [
  { name: "Flesh Catalyst", tags: ["life"] },
  { name: "Neural Catalyst", tags: ["mana"] },
  { name: "Carapace Catalyst", tags: ["armour", "evasion", "energy_shield"] },
  { name: "Uul-Netol's Catalyst", tags: ["physical"] },
  { name: "Xoph's Catalyst", tags: ["fire"] },
  { name: "Tul's Catalyst", tags: ["cold"] },
  { name: "Esh's Catalyst", tags: ["lightning"] },
  { name: "Chayula's Catalyst", tags: ["chaos"] },
  { name: "Reaver Catalyst", tags: ["attack"] },
  { name: "Sibilant Catalyst", tags: ["caster"] },
  { name: "Skittering Catalyst", tags: ["speed"] },
  { name: "Adaptive Catalyst", tags: ["attribute"] },
];
/** One catalyst adds 1% of quality */
export const CATALYST_COUNT = 20;
/** Estimate of the community: 20% of weight per 1% of quality */
export const CATALYST_BOOST = 1 + 0.2 * CATALYST_COUNT;

export function takesCatalysts(category: ItemCategory) {
  return category === ItemCategory.Ring || category === ItemCategory.Amulet;
}

/** Null if quality comes from catalysts */
export function qualityCurrencyFor(category: ItemCategory): string | null {
  if (ACCESSORY.has(category) || category === ItemCategory.Quiver) return null;
  if (
    category === ItemCategory.Wand ||
    category === ItemCategory.Staff ||
    category === ItemCategory.Sceptre
  ) {
    return "Arcanist's Etcher";
  }
  return WEAPON.has(category) ? "Blacksmith's Whetstone" : "Armourer's Scrap";
}

/** Everything except for essences, prices of these are always needed */
export function materialsFor(category: ItemCategory, itemLevel: number) {
  return [
    ...[...TRANSMUTATION, ...AUGMENTATION, ...REGAL, ...EXALTED, ...CHAOS],
    ...forgemarksFor(category, itemLevel),
    ...bonesFor(category),
    ...(takesCatalysts(category) ? CATALYSTS : []),
  ]
    .map(({ name }) => name)
    .concat(
      [ALCHEMY, ANNULMENT, FRACTURING, ARTIFICER],
      Object.values(OMEN).flatMap((omen) =>
        typeof omen === "string" ? omen : Object.values(omen),
      ),
      Object.values(LICH_OMENS),
    );
}
