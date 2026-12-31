import type { Anchor, Widget } from "@/web/overlay/widgets";

export interface ModListWidget extends Widget {
  anchor: Anchor;
  hotkey: string | null;
}
