import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppConfig, initConfig } from "@/web/Config";
import { Host } from "@/web/background/IPC";
import type { PriceCheckWidget } from "@/web/overlay/widgets";

vi.unmock("@/web/Config");
vi.mock("@/web/overlay/widget-registry", () => ({
  registry: { widgets: [] },
}));
vi.mock("@/web/background/IPC", () => ({
  Host: { onEvent: vi.fn(), sendEvent: vi.fn(), getConfig: vi.fn() },
}));

async function load(priceCheck: Partial<PriceCheckWidget>) {
  vi.mocked(Host.getConfig).mockResolvedValue(
    JSON.stringify({
      configVersion: 37,
      widgets: [
        { wmType: "price-check", wmFlags: [], ...priceCheck },
        // Present, so that they aren't added from the (mocked) registry
        { wmType: "batch-price", wmFlags: [] },
        { wmType: "profit-craft", wmFlags: [] },
        { wmType: "forge-bench", wmFlags: [] },
        { wmType: "mod-list", wmFlags: [] },
      ],
    }),
  );
  await initConfig();
  return AppConfig<PriceCheckWidget>("price-check")!;
}

describe("item hover tooltip in saved config", () => {
  beforeEach(() => {
    vi.stubGlobal("document", { documentElement: { style: {} } });
    return () => vi.unstubAllGlobals();
  });

  it("switches from the old default to plain hover once", async () => {
    const migrated = await load({ itemHoverTooltip: "keybind" });
    expect(migrated.itemHoverTooltip).toBe("always");

    const chosenAfter = await load({
      ...migrated,
      itemHoverTooltip: "keybind",
    });
    expect(chosenAfter.itemHoverTooltip).toBe("keybind");
  });

  it("keeps the tooltip turned off", async () => {
    const config = await load({ itemHoverTooltip: "off" });
    expect(config.itemHoverTooltip).toBe("off");
  });
});
