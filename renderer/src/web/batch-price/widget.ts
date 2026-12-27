import type { Anchor, Widget } from "@/web/overlay/widgets";

export interface BatchPriceWidget extends Widget {
  anchor: Anchor;
  hotkey: string | null;
  slowAfterDays: number;
}
