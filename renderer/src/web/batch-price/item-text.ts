import { CLIENT_STRINGS as _$ } from "@/assets/data";
import { parseAffixStrings } from "@/parser/Parser";

interface TradeItemProperty {
  name: string;
  values: Array<[string, number]>;
  displayMode?: number;
  type?: number;
}

interface TradeItemModInfo {
  name?: string;
  tier?: string;
  magnitudes?: Array<{ min: string; max: string }> | null;
}

interface TradeItemMod {
  description: string;
  flags?: Record<string, boolean>;
  mods?: TradeItemModInfo[];
}

export interface TradeItem {
  name: string;
  typeLine: string;
  note?: string;
  rarity?: string;
  frameType?: number;
  ilvl?: number;
  identified?: boolean;
  unidentifiedTier?: number;
  corrupted?: boolean;
  doubleCorrupted?: boolean;
  duplicated?: boolean;
  sanctified?: boolean;
  sockets?: Array<{ type?: string }>;
  properties?: TradeItemProperty[];
  requirements?: TradeItemProperty[];
  grantedSkills?: TradeItemProperty[];
  enchantMods?: Array<string | TradeItemMod>;
  runeMods?: Array<string | TradeItemMod>;
  implicitMods?: Array<string | TradeItemMod>;
  explicitMods?: Array<string | TradeItemMod>;
  fracturedMods?: Array<string | TradeItemMod>;
  desecratedMods?: Array<string | TradeItemMod>;
  craftedMods?: Array<string | TradeItemMod>;
  mutatedMods?: Array<string | TradeItemMod>;
  veiledMods?: Array<string | TradeItemMod>;
  extended?: {
    mods?: Record<string, TradeItemModInfo[]>;
    hashes?: Record<string, Array<[string, number[] | null]>>;
  };
}

interface ModLine {
  text: string;
  info?: TradeItemModInfo;
}

const FRAME_CURRENCY = 5;
const FRAME_GEM = 4;
const PROPERTY_MAP_TIER = 1;
const PROPERTY_MAP_PACK_SIZE = 4;
const WAYSTONE_BASE_LEVEL = 64;

/**
 * Trade API doesn't return the text that the game copies to clipboard,
 * so rebuild it to be able to use the same parser for both sources.
 */
export function tradeItemToText(item: TradeItem): string {
  const sections: string[][] = [
    namePlate(item),
    properties(item),
    requirements(item),
    item.sockets?.some((s) => s.type === "rune")
      ? [_$.SOCKETS + item.sockets.map(() => "S").join(" ")]
      : [],
    item.ilvl ? [`${_$.ITEM_LEVEL}${item.ilvl}`] : [],
    withEnding(item.enchantMods, "enchant"),
    withEnding(item.runeMods, "rune"),
    implicits(item),
    (item.grantedSkills ?? []).map(
      (skill) => _$.GRANTS_SKILL + parseAffixStrings(skill.values[0][0]),
    ),
    explicits(item),
    item.identified === false ? [unidentified(item)] : [],
    item.doubleCorrupted
      ? [_$.DOUBLE_CORRUPTED]
      : item.corrupted
        ? [_$.CORRUPTED]
        : [],
    item.duplicated ? [_$.MIRRORED] : [],
    item.sanctified ? [_$.SANCTIFIED] : [],
  ];

  return (
    sections
      .filter((section) => section.length)
      .map((section) => section.join("\n"))
      .join("\n--------\n") + "\n"
  );
}

function namePlate(item: TradeItem): string[] {
  const itemClass = item.properties?.find((p) => !p.values.length)?.name ?? "";
  return [
    _$.ITEM_CLASS + parseAffixStrings(itemClass),
    _$.RARITY + rarity(item),
    ...[item.name, item.typeLine].filter(Boolean).map(parseAffixStrings),
  ];
}

function rarity(item: TradeItem): string {
  switch (item.rarity) {
    case "Magic":
      return _$.RARITY_MAGIC;
    case "Rare":
      return _$.RARITY_RARE;
    case "Unique":
      return _$.RARITY_UNIQUE;
  }
  if (item.frameType === FRAME_CURRENCY) return _$.RARITY_CURRENCY;
  if (item.frameType === FRAME_GEM) return _$.RARITY_GEM;
  return _$.RARITY_NORMAL;
}

function properties(item: TradeItem): string[] {
  const props = (item.properties ?? []).filter((p) => p.values.length);
  const lines = props.map(propertyLine);
  const tier = props.find((p) => p.type === PROPERTY_MAP_TIER);
  if (tier) {
    // the game shows monster level first, and parser relies on it
    const level = WAYSTONE_BASE_LEVEL + Number(tier.values[0][0]);
    lines.unshift(`${_$.WAYSTONE_MONSTER_LEVEL}${level}`);
  }
  return lines;
}

function propertyLine({ name, values, type }: TradeItemProperty): string {
  if (type === PROPERTY_MAP_PACK_SIZE) {
    return _$.WAYSTONE_PACK_SIZE + values[0][0];
  }
  if (!name) return values[0][0];
  name = parseAffixStrings(name);
  if (name.includes("{0}")) {
    return name.replace(/\{(\d+)\}/g, (_, idx) => values[Number(idx)]?.[0]);
  }
  return `${name}: ${values.map(([value]) => value).join(", ")}`;
}

function requirements(item: TradeItem): string[] {
  if (!item.requirements?.length) return [];
  const line =
    _$.REQUIRES +
    item.requirements
      .map(({ name, values, displayMode }) => {
        name = parseAffixStrings(name);
        return displayMode === 1
          ? `${values[0][0]} ${name}`
          : `${name} ${values[0][0]}`;
      })
      .join(", ");
  // parser throws when it doesn't understand this line
  return _$.REQUIRES_LINE.test(line) ? [line] : [];
}

function unidentified(item: TradeItem): string {
  const text = _$.UNIDENTIFIED.source.match(/^\^([^(]+)\(/)![1];
  const word = tierWord(_$.UNIDENTIFIED);
  return item.unidentifiedTier && word
    ? `${text} (${word} ${item.unidentifiedTier})`
    : text;
}

/** Localized "Tier" is available only as a part of regular expression */
function tierWord(regex: RegExp): string | undefined {
  return regex.source.match(/\\\(([^()\\]+?)(?:\\s\*| )\(\?<tier>/)?.[1];
}

function modText(mod: string | TradeItemMod): string {
  return parseAffixStrings(typeof mod === "string" ? mod : mod.description);
}

function withEnding(
  mods: Array<string | TradeItemMod> | undefined,
  ending: string,
): string[] {
  return (mods ?? []).flatMap((mod) =>
    modText(mod)
      .split("\n")
      .map((line) => `${line.trim()} (${ending})`),
  );
}

function implicits(item: TradeItem): string[] {
  return modLines(item, "implicit").flatMap((mod) => [
    `{ ${_$.IMPLICIT_MODIFIER} }`,
    ...withRanges([mod.text], mod.info),
  ]);
}

function explicits(item: TradeItem): string[] {
  const lines = [
    ...modLines(item, "explicit"),
    ...modLines(item, "fractured"),
    ...modLines(item, "desecrated"),
    ...modLines(item, "crafted"),
  ];

  // one modifier can have multiple stats
  const groups: Array<{ info?: TradeItemModInfo; lines: string[] }> = [];
  for (const { text, info } of lines) {
    const sameMod =
      info?.name &&
      groups.find(
        (group) =>
          group.info?.name === info.name && group.info?.tier === info.tier,
      );
    if (sameMod) {
      sameMod.lines.push(text);
    } else {
      groups.push({ info, lines: [text] });
    }
  }

  const out = groups.flatMap((group) => [
    modInfoLine(item, group.info),
    ...withRanges(group.lines, group.info),
  ]);
  for (const mod of modLines(item, "mutated")) {
    out.push(`{ ${_$.VAAL_UNIQUE_MODIFIER} }`, mod.text);
  }
  for (const mod of item.veiledMods ?? []) {
    const isPrefix = modText(mod).startsWith("Prefix");
    out.push(
      `{ ${isPrefix ? _$.PREFIX_MODIFIER : _$.SUFFIX_MODIFIER} }`,
      isPrefix ? _$.VEILED_PREFIX : _$.VEILED_SUFFIX,
    );
  }
  return out;
}

function modLines(
  item: TradeItem,
  type:
    | "implicit"
    | "explicit"
    | "fractured"
    | "desecrated"
    | "crafted"
    | "mutated",
): ModLine[] {
  const mods = item[`${type}Mods`] ?? [];
  return mods.map((mod, idx) => {
    if (typeof mod === "string") {
      const modIdx = item.extended?.hashes?.[type]?.[idx]?.[1]?.[0];
      return {
        text: markLine(modText(mod), type),
        info:
          modIdx != null ? item.extended?.mods?.[type]?.[modIdx] : undefined,
      };
    }
    const flag = (["fractured", "desecrated", "crafted"] as const).find(
      (flag) => mod.flags?.[flag],
    );
    return {
      text: markLine(modText(mod), flag ?? type),
      info: mod.mods?.[0],
    };
  });
}

function markLine(text: string, type: string): string {
  if (type === "explicit" || type === "implicit" || type === "mutated") {
    return text;
  }
  return text
    .split("\n")
    .map((line) => `${line} (${type})`)
    .join("\n");
}

function modInfoLine(item: TradeItem, info: TradeItemModInfo | undefined) {
  if (item.rarity === "Unique") return `{ ${_$.UNIQUE_MODIFIER} }`;

  const [, generation, tier] = info?.tier?.match(/^([PS])(\d+)$/) ?? [];
  let line = generation === "S" ? _$.SUFFIX_MODIFIER : _$.PREFIX_MODIFIER;
  if (info?.name) {
    line += ` "${info.name}"`;
  }
  const word = tierWord(_$.MODIFIER_LINE);
  if (word && Number(tier)) {
    line += ` (${word} ${tier})`;
  }
  return `{ ${line} }`;
}

/**
 * Adds roll ranges, `12` -> `12(10-15)`.
 * Skipped when it is not certain which range belongs to which number.
 */
function withRanges(
  lines: string[],
  info: TradeItemModInfo | undefined,
): string[] {
  const NUMBER = /\d+(?:\.\d+)?/g;
  const ranges = (info?.magnitudes ?? []).map(({ min, max }) => [
    Math.abs(Number(min)),
    Math.abs(Number(max)),
  ]);
  const rolls = lines.flatMap((line) => line.match(NUMBER) ?? []).map(Number);

  const isMatching =
    rolls.length > 0 &&
    rolls.length === ranges.length &&
    rolls.every((roll, idx) => {
      const [a, b] = ranges[idx];
      return roll >= Math.min(a, b) && roll <= Math.max(a, b);
    });

  let idx = 0;
  return lines
    .map((line) =>
      isMatching
        ? line.replace(NUMBER, (roll) => {
            const [min, max] = ranges[idx++];
            return min === max ? roll : `${roll}(${min}${_$.HYPHEN}${max})`;
          })
        : line,
    )
    .flatMap((line) => line.split("\n").map((part) => part.trim()));
}
