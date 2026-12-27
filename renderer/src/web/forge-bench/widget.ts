import type { Anchor, Widget } from "@/web/overlay/widgets";

export interface ForgeBenchWidget extends Widget {
  anchor: Anchor;
  /** Crafts that earn less than this % of their cost are not shown */
  minMargin: number;
}
