import { AppConfig } from "@/web/Config";
import type { PriceCheckWidget } from "@/web/overlay/interfaces";
import type { CreatePresetsOptions } from "./create-presets";

/** Options for `createPresets` as set by user in price check settings */
export function presetOptionsFromConfig(league: string): CreatePresetsOptions {
  const widget = AppConfig<PriceCheckWidget>("price-check")!;
  return {
    league,
    collapseListings: widget.collapseListings,
    activateStockFilter: widget.activateStockFilter,
    searchStatRange: widget.searchStatRange,
    useEn:
      (AppConfig().language === "cmn-Hant" && AppConfig().realm === "pc-ggg") ||
      AppConfig().preferredTradeSite === "www",
    currency: widget.defaultCurrency,
    listingType: widget.listingType,
    defaultAllSelected: widget.defaultAllSelected,
    autoSelectStats: widget.autoSelectStats,
  };
}
