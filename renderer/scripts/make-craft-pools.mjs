// Converts the modifier pools of exile-mcp (MIT, https://www.npmjs.com/package/exile-mcp)
// to the format used by the crafting guide.
//
// usage: node scripts/make-craft-pools.mjs <unpacked package> <patch>
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const [, , packageDir, patch] = process.argv;
const root = path.join(import.meta.dirname, "..");
const { classes, patch: sourcePatch } = JSON.parse(
  zlib.gunzipSync(
    fs.readFileSync(path.join(packageDir, `data/mod-pools-${patch}.json.gz`)),
  ),
);

// Generic wands and staves roll the same modifiers as the elemental ones
const NOT_CRAFTED =
  /Flask|Relic|Tablet|Waystone|Charm|BASE|Grasping|Diamond|Ruby|Emerald|Sapphire|Time-Lost|(Wands|Staves) \(/;
const STRONGBOXES = new Set([
  "Blacksmith",
  "Arcane",
  "Armourer",
  "Jewellers",
  "Research",
  "Cartographer",
  "Generic",
]);

const refByText = new Map();
const refByNegated = new Map();
for (const line of fs
  .readFileSync(path.join(root, "public/data/en/stats.ndjson"), "utf8")
  .trim()
  .split("\n")) {
  const entry = JSON.parse(line);
  for (const stat of entry.stats ?? [entry]) {
    for (const { string, negate } of stat.matchers) {
      const known = negate ? refByNegated : refByText;
      if (!known.has(string)) known.set(string, stat.ref);
    }
  }
}

function refOf(text) {
  // Same text as in the game, except for signs and hidden "local"
  const unsigned = text.replace(/\+#/g, "#").replace("\\n", "\n");
  return (
    refByText.get(text) ?? refByText.get(unsigned) ?? refByNegated.get(unsigned)
  );
}

/** Stat is "increased", but the modifier says "reduced" */
function isNegated(text) {
  const unsigned = text.replace(/\+#/g, "#").replace("\\n", "\n");
  return (
    !refByText.has(text) &&
    !refByText.has(unsigned) &&
    refByNegated.has(unsigned)
  );
}

/** Desecrated modifiers belong to one of three liches */
function lichOf(name) {
  const lich = name.match(/Ulaman|Amanamu|Kurgal/)?.[0];
  if (!lich) throw new Error(`Unknown lich: ${name}`);
  return lich;
}

const unknown = new Set();
const families = new Map();
const out = {};

for (const [name, { maxPrefixes, maxSuffixes, tiers }] of Object.entries(
  classes,
)) {
  if (NOT_CRAFTED.test(name) || STRONGBOXES.has(name)) continue;

  const ofClass = new Map();
  for (const tier of tiers) {
    const texts = tier.ranges.map(({ text }) => text);
    // Every number of "Adds # to #" is listed separately
    const refs = [...new Set(texts)].map((text) => refOf(text) ?? text);
    for (const text of texts) if (!refOf(text)) unknown.add(text);

    const key = JSON.stringify([tier.group, tier.side, refs, tier.influence]);
    if (!ofClass.has(key)) {
      ofClass.set(key, {
        group: Number(tier.group),
        side: tier.side,
        refs,
        ...(tier.tags?.length && { tags: tier.tags }),
        ...(texts.some(isNegated) && {
          negated: [...new Set(texts)].map(isNegated),
        }),
        ...(tier.influence === "Desecrated" && { lich: lichOf(tier.name) }),
        tiers: [],
      });
    }
    ofClass
      .get(key)
      .tiers.push([
        tier.ilvl,
        tier.weight,
        ...tier.ranges.flatMap(({ min, max }) => [min, max]),
      ]);
  }

  const indexes = [];
  for (const family of ofClass.values()) {
    // Best tier first
    family.tiers.sort((a, b) => b[0] - a[0]);
    const key = JSON.stringify(family);
    if (!families.has(key)) families.set(key, families.size);
    indexes.push(families.get(key));
  }
  out[name] = [maxPrefixes, maxSuffixes, indexes];
}

const lines = [...families.keys()].join(",\n");
fs.writeFileSync(
  path.join(root, "src/web/profit-craft/data/mod-pools.json"),
  `{"patch":${JSON.stringify(sourcePatch)},\n"classes":${JSON.stringify(out)},\n"families":[\n${lines}\n]}\n`,
);
console.log(`${Object.keys(out).length} classes, ${families.size} families`);
console.log(`${unknown.size} texts without a stat`, [...unknown]);
