<template>
  <div class="flex max-w-md flex-col gap-4 p-2">
    <div>
      <div class="flex">
        <label class="flex-1">{{ t(":hotkey") }}</label>
        <hotkey-input v-model="hotkey" class="w-48" />
      </div>
      <div class="mt-1 text-sm text-gray-500">{{ t(":hotkey_help") }}</div>
    </div>
    <div>
      <div class="flex">
        <label class="flex-1">{{ t(":min_margin") }}</label>
        <input
          v-model.number="minMargin"
          type="number"
          min="0"
          class="w-48 rounded bg-gray-900 px-1 text-center"
        />
      </div>
      <div class="mt-1 text-sm text-gray-500">{{ t(":min_margin_help") }}</div>
    </div>
  </div>
</template>

<script lang="ts">
import { defineComponent, computed } from "vue";
import { useI18nNs } from "@/web/i18n";
import { configModelValue, configProp, findWidget } from "../settings/utils.js";
import HotkeyInput from "../settings/HotkeyInput.vue";
import type { ProfitCraftWidget } from "./widget.js";

export default defineComponent({
  name: "profit_craft.name",
  components: { HotkeyInput },
  props: configProp(),
  setup(props) {
    const widget = computed(() =>
      findWidget<ProfitCraftWidget>("profit-craft", props.config)!,
    );
    const { t } = useI18nNs("profit_craft");

    return {
      t,
      hotkey: configModelValue(() => widget.value, "hotkey"),
      minMargin: computed<number>({
        get: () => widget.value.minMargin,
        set: (value) => {
          if (typeof value === "number" && value >= 0) {
            widget.value.minMargin = value;
          }
        },
      }),
    };
  },
});
</script>
