<template>
  <div class="flex max-w-md flex-col gap-4 p-2">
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
import { configProp, findWidget } from "../settings/utils.js";
import type { ForgeBenchWidget } from "./widget.js";

export default defineComponent({
  name: "forge_bench.name",
  props: configProp(),
  setup(props) {
    const widget = computed(() =>
      findWidget<ForgeBenchWidget>("forge-bench", props.config)!,
    );
    const { t } = useI18nNs("forge_bench");

    return {
      t,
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
