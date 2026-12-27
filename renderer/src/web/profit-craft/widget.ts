import type { Anchor, Widget } from "@/web/overlay/widgets";

export interface ProfitCraftWidget extends Widget {
  anchor: Anchor;
  hotkey: string | null;
}
