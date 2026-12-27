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
        <label class="flex-1">{{ t(":apply_hotkey") }}</label>
        <hotkey-input v-model="applyHotkey" class="w-48" />
      </div>
      <div class="mt-1 text-sm text-gray-500">
        {{ t(":apply_hotkey_help") }}
      </div>
    </div>
    <div>
      <div class="flex">
        <label class="flex-1">{{ t(":account_name") }}</label>
        <input
          v-model.trim="accountName"
          class="w-48 rounded bg-gray-900 px-1"
          placeholder="Name#1234"
        />
      </div>
      <div class="mt-1 text-sm text-gray-500">
        {{ t(":account_name_help") }}
      </div>
    </div>
    <div>
      <div class="flex">
        <label class="flex-1">{{ t(":slow_after") }}</label>
        <input
          v-model.number="slowAfterDays"
          type="number"
          min="1"
          class="w-48 rounded bg-gray-900 px-1 text-center"
        />
      </div>
      <div class="mt-1 text-sm text-gray-500">{{ t(":slow_after_help") }}</div>
    </div>
  </div>
</template>

<script lang="ts">
import { defineComponent, computed } from "vue";
import { useI18nNs } from "@/web/i18n";
import { configModelValue, configProp, findWidget } from "../settings/utils.js";
import HotkeyInput from "../settings/HotkeyInput.vue";
import type { BatchPriceWidget } from "./widget.js";

export default defineComponent({
  name: "batch_price.name",
  components: { HotkeyInput },
  props: configProp(),
  setup(props) {
    const widget = computed(() =>
      findWidget<BatchPriceWidget>("batch-price", props.config)!,
    );
    const { t } = useI18nNs("batch_price");

    return {
      t,
      hotkey: configModelValue(() => widget.value, "hotkey"),
      applyHotkey: configModelValue(() => widget.value, "applyHotkey"),
      accountName: configModelValue(() => props.config, "accountName"),
      slowAfterDays: computed<number>({
        get: () => widget.value.slowAfterDays,
        set: (value) => {
          if (typeof value === "number" && value >= 1) {
            widget.value.slowAfterDays = value;
          }
        },
      }),
    };
  },
});
</script>
