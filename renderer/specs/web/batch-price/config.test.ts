import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppConfig, Config, initConfig } from "@/web/Config";
import { Host } from "@/web/background/IPC";
import type { BatchPriceWidget } from "@/web/batch-price/widget";

vi.unmock("@/web/Config");
vi.mock("@/web/overlay/widget-registry", () => ({
  registry: {
    widgets: [
      {
        widget: {
          type: "batch-price",
          instances: "single",
          initInstance: () => ({
            wmId: 0,
            wmType: "batch-price",
            wmFlags: [],
            hotkey: "Ctrl + B",
            applyHotkey: "F3",
            slowAfterDays: 3,
          }),
        },
      },
      {
        widget: {
          type: "profit-craft",
          instances: "single",
          initInstance: () => ({
            wmId: 0,
            wmType: "profit-craft",
            wmFlags: [],
            hotkey: "Ctrl + G",
          }),
        },
      },
      {
        widget: {
          type: "forge-bench",
          instances: "single",
          initInstance: () => ({
            wmId: 0,
            wmType: "forge-bench",
            wmFlags: [],
            minMargin: 10,
          }),
        },
      },
      {
        widget: {
          type: "mod-list",
          instances: "single",
          initInstance: () => ({
            wmId: 0,
            wmType: "mod-list",
            wmFlags: [],
            hotkey: "Ctrl + M",
          }),
        },
      },
    ],
  },
}));

async function load(config: object) {
  vi.mocked(Host.getConfig).mockResolvedValue(JSON.stringify(config));
  await initConfig();
  return AppConfig();
}

const saved = (priceCheckKey: string, commandKey: string | null) => ({
  configVersion: 37,
  commands: [{ text: "/hideout", hotkey: commandKey, send: true }],
  widgets: [
    {
      wmId: 7,
      wmType: "price-check",
      wmFlags: [],
      hotkeyHold: "Ctrl",
      hotkey: priceCheckKey,
    },
  ],
});

const batchPrice = (config: Config) =>
  config.widgets.filter(
    (w) => w.wmType === "batch-price",
  ) as BatchPriceWidget[];

describe("batch price in saved config", () => {
  beforeEach(() => {
    vi.stubGlobal("document", { documentElement: { style: {} } });
    return () => vi.unstubAllGlobals();
  });

  it("is added once, without a new config version", async () => {
    const config = await load(saved("D", "F5"));
    expect(config.configVersion).toBe(37);
    expect(batchPrice(config)).toMatchObject([{ wmId: 8, hotkey: "Ctrl + B" }]);

    const again = await load(config);
    expect(batchPrice(again).length).toBe(1);
  });

  it("comes together with the crafting windows", async () => {
    const { widgets } = await load(saved("G", "F5"));
    expect(widgets.map((w) => [w.wmType, w.wmId])).toEqual([
      ["price-check", 7],
      ["batch-price", 8],
      ["profit-craft", 9],
      ["forge-bench", 10],
      ["mod-list", 11],
    ]);
    expect(widgets[1]).toMatchObject({ hotkey: "Ctrl + B" });
    expect(widgets[2]).toMatchObject({ hotkey: null });
    expect(widgets[4]).toMatchObject({ hotkey: "Ctrl + M" });
  });

  it("keeps the smallest profit when the bench gets its own window", async () => {
    const config = JSON.parse(JSON.stringify(await load(saved("D", "F5"))));
    config.widgets.splice(-2);
    expect(config.widgets.at(-1).wmType).toBe("profit-craft");
    config.widgets.at(-1).minMargin = 25;
    const { widgets } = await load(config);
    expect(widgets.at(-2)).toMatchObject({
      wmType: "forge-bench",
      minMargin: 25,
    });
  });

  it("doesn't take a hotkey that is already used", async () => {
    expect(batchPrice(await load(saved("B", null)))[0].hotkey).toBeNull();
    expect(batchPrice(await load(saved("D", "Ctrl + B")))[0].hotkey).toBeNull();
    expect(batchPrice(await load(saved("D", "F3")))[0].applyHotkey).toBeNull();
  });

  it("gets a hotkey for entering the price", async () => {
    const older = async (commandKey: string) => {
      const config = JSON.parse(
        JSON.stringify(await load(saved("D", commandKey))),
      ) as Config;
      delete (batchPrice(config)[0] as Partial<BatchPriceWidget>).applyHotkey;
      return batchPrice(await load(config))[0].applyHotkey;
    };
    expect(await older("F5")).toBe("F3");
    expect(await older("F3")).toBeNull();
  });
});
