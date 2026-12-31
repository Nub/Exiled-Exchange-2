import { beforeEach, describe, expect, it } from "vitest";
import { setupTests } from "@specs/vitest.setup";
import { init } from "@/assets/data";
import { parseClipboard } from "@/parser";
import {
  essenceRowsOf,
  matchesSearch,
  modRowsOf,
} from "@/web/mod-list/mod-list";
import {
  modPoolByName,
  modPoolNames,
  modPoolOf,
} from "@/web/profit-craft/mod-pools";

const CHEST = `Item Class: Body Armours
Rarity: Magic
Banshee's Clandestine Jacket
--------
Evasion Rating: 353 (augmented)
Energy Shield: 113 (augmented)
--------
Requires: Level 60, 48 Dex, 48 Int
--------
Sockets: S 
--------
Item Level: 79
--------
{ Prefix Modifier "Banshee's" (Tier: 1) — Evasion, Energy Shield }
+145(142-161) to Evasion Rating
+48(43-48) to maximum Energy Shield
`;

beforeEach(async () => {
  setupTests();
  await init("en");
});

describe("list of modifiers", () => {
  async function chestRows() {
    const item = parseClipboard(CHEST)._unsafeUnwrap();
    return modRowsOf((await modPoolOf(item))!, item.itemLevel!, item);
  }
  const find = (rows: Awaited<ReturnType<typeof chestRows>>, text: string) =>
    rows.find((row) => row.tiers[0].lines.join(", ").includes(text))!;

  it("shows what the item has first", async () => {
    const [first, second] = await chestRows();
    expect(first.current).toMatchObject({
      tier: 1,
      level: 75,
      lines: ["142-161 to Evasion Rating", "43-48 to maximum Energy Shield"],
    });
    expect(second.current).toBeUndefined();
  });

  it("tells which tiers need a higher item level", async () => {
    const fire = find(await chestRows(), "to Fire Resistance");
    expect(fire.tiers[0]).toMatchObject({
      level: 82,
      reachable: false,
      chance: undefined,
    });
    expect(fire.best).toMatchObject({
      tier: 2,
      level: 71,
      lines: ["36-40% to Fire Resistance"],
    });
  });

  it("has odds that add up for each side", async () => {
    for (const side of ["prefix", "suffix"]) {
      const total = (await chestRows())
        .filter((row) => row.side === side)
        .reduce((sum, { chance = 0 }) => sum + chance, 0);
      expect(total).toBeCloseTo(1);
    }
  });

  it("says reduced when the modifier reduces", async () => {
    expect(
      find(await chestRows(), "Attribute Requirements").tiers[0].lines,
    ).toEqual(["35% reduced Attribute Requirements"]);
  });

  it("has values for every base", async () => {
    for (const name of await modPoolNames()) {
      const rows = modRowsOf((await modPoolByName(name))!, 82);
      expect(rows.length, name).toBeGreaterThan(0);
      for (const { tiers, best } of rows) {
        expect(best?.tier).toBe(1);
        const levels = tiers.map(({ level }) => level);
        expect(levels).toEqual([...levels].sort((a, b) => b - a));
        expect(tiers.flatMap(({ lines }) => lines).join()).not.toMatch(
          /#|undefined|NaN/,
        );
      }
    }
  });

  it("lists modifiers from essences", () => {
    const rows = essenceRowsOf(parseClipboard(CHEST)._unsafeUnwrap());
    expect(rows).toContainEqual({
      essence: "Perfect Essence of the Body",
      side: "prefix",
      line: "8-10% increased maximum Life",
    });
  });

  it("finds by words and tags", () => {
    const lines = ["36-40% to Fire Resistance"];
    expect(matchesSearch("", lines)).toBe(true);
    expect(matchesSearch("res fire", lines)).toBe(true);
    expect(matchesSearch("elemental ", lines, ["elemental"])).toBe(true);
    expect(matchesSearch("cold res", lines)).toBe(false);
  });
});
