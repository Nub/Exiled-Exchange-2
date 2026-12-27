import type { Anchor, Widget } from "@/web/overlay/widgets";

export interface ProfitCraftWidget extends Widget {
  anchor: Anchor;
  hotkey: string | null;
  /** Crafts that earn less than this % of their cost are not shown */
  minMargin: number;
}
