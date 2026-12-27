import type { Anchor, Widget } from "@/web/overlay/widgets";

export interface BatchPriceWidget extends Widget {
  anchor: Anchor;
  hotkey: string | null;
  /** enters the price that was chosen in the list */
  applyHotkey: string | null;
  slowAfterDays: number;
}
