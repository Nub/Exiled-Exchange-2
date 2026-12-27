<template>
  <div v-if="pricesUpdatedAt" class="text-sm text-gray-500">
    {{ t(":prices_source", [updatedText, ageMinutes]) }}
    <span v-if="divineRate">{{ t(":divine_rate", [divineRate]) }}</span>
  </div>
</template>

<script setup lang="ts">
import { computed, inject, shallowRef, watch } from "vue";
import { useI18nNs } from "@/web/i18n";
import { usePoeninja } from "@/web/background/Prices";
import type { WidgetManager } from "../overlay/interfaces.js";
import { marketPriceOf } from "./exchange.js";

const { active } = inject<WidgetManager>("wm")!;
const { t } = useI18nNs("forge_bench");
const { pricesUpdatedAt } = usePoeninja();

const now = shallowRef(Date.now());
watch([active, pricesUpdatedAt], () => {
  now.value = Date.now();
});

const updatedText = computed(() =>
  new Date(pricesUpdatedAt.value).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  }),
);
const ageMinutes = computed(() =>
  Math.max(0, Math.round((now.value - pricesUpdatedAt.value) / 60_000)),
);

/** Exalted Orbs for one Divine Orb */
const divineRate = computed(() => {
  const exalted = pricesUpdatedAt.value && marketPriceOf("Exalted Orb")?.value;
  return exalted ? Math.round(1 / exalted) : undefined;
});
</script>
