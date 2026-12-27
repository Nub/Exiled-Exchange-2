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
            minMargin: 10,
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

  it("comes together with profit crafting", async () => {
    const { widgets } = await load(saved("G", "F5"));
    expect(widgets.map((w) => [w.wmType, w.wmId])).toEqual([
      ["price-check", 7],
      ["batch-price", 8],
      ["profit-craft", 9],
    ]);
    expect(widgets[1]).toMatchObject({ hotkey: "Ctrl + B" });
    expect(widgets[2]).toMatchObject({ hotkey: null });
  });

  it("doesn't take a hotkey that is already used", async () => {
    expect(batchPrice(await load(saved("B", null)))[0].hotkey).toBeNull();
    expect(batchPrice(await load(saved("D", "Ctrl + B")))[0].hotkey).toBeNull();
  });
});
