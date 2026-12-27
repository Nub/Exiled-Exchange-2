<template>
  <Widget
    :config="config"
    :removable="false"
    :inline-edit="false"
    move-handles="corners"
  >
    <div
      class="widget-default-style flex min-h-0 flex-col gap-2 overflow-y-auto p-2 text-gray-100"
      :style="{ width: '32rem', maxHeight: '80vh' }"
    >
      <crafting-guide :hotkey="config.hotkey" />
      <recipe-finder />
    </div>
  </Widget>
</template>

<script lang="ts">
import type { WidgetSpec } from "../overlay/interfaces.js";
import type { ProfitCraftWidget } from "./widget.js";

export default {
  widget: {
    type: "profit-craft",
    instances: "single",
    initInstance: (): ProfitCraftWidget => {
      return {
        wmId: 0,
        wmType: "profit-craft",
        wmTitle: "{icon=fa-hammer}",
        wmWants: "hide",
        wmZorder: null,
        wmFlags: ["invisible-on-blur"],
        anchor: {
          pos: "tl",
          x: 36,
          y: 12,
        },
        hotkey: "Ctrl + G",
      };
    },
  } satisfies WidgetSpec,
};
</script>

<script setup lang="ts">
import { inject, watch } from "vue";
import { Host } from "@/web/background/IPC";
import type { WidgetManager } from "../overlay/interfaces.js";
import { useProfitCraft } from "./profit-craft.js";
import CraftingGuide from "./CraftingGuide.vue";
import RecipeFinder from "./RecipeFinder.vue";
import Widget from "../overlay/Widget.vue";

const props = defineProps<{
  config: ProfitCraftWidget;
}>();

const wm = inject<WidgetManager>("wm")!;
const { refreshPrices, checkItem } = useProfitCraft();

// Over the game it's shown only from the hotkey until the overlay is closed.
// Configs saved by older versions don't have the flag.
function stayOverGame(state: boolean) {
  wm.setFlag(props.config.wmId, "invisible-on-blur", !state);
}
watch(wm.active, () => stayOverGame(false), { immediate: true });

watch(
  () => [props.config.wmWants, wm.active.value],
  ([wants]) => {
    if (wants === "show") refreshPrices();
  },
  { immediate: true },
);

Host.onEvent("MAIN->CLIENT::item-text", (e) => {
  if (e.target !== "profit-craft") return;
  if (props.config.wmWants === "hide") {
    wm.show(props.config.wmId);
  }
  if (!wm.active.value) stayOverGame(true);
  checkItem(e.clipboard);
});
</script>
