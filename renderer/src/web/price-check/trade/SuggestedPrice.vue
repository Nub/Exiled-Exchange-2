<template>
  <div v-if="estimate" class="mb-2 rounded bg-gray-900 px-2 py-1">
    <div class="flex items-baseline gap-x-2">
      <span class="text-gray-500">{{ t(":suggested_price") }}</span>
      <span class="text-base" data-qa="suggested-price">{{
        format(estimate.fair)
      }}</span>
      <div class="flex-1"></div>
      <span :class="CONFIDENCE_COLOR[estimate.confidence]">{{
        t(`:price_confidence_${estimate.confidence}`)
      }}</span>
    </div>
    <div class="flex flex-wrap gap-x-3 text-xs text-gray-500">
      <span
        >{{ t(":price_quick") }}:
        <span class="text-gray-400">{{ format(estimate.quick) }}</span></span
      >
      <span
        >{{ t(":price_patient") }}:
        <span class="text-gray-400">{{ format(estimate.patient) }}</span></span
      >
      <span v-if="estimate.excluded">{{
        t(":price_outliers", [estimate.excluded])
      }}</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { useI18nNs } from "@/web/i18n";
import { exchangeRates } from "../auto-price";
import { estimatePrice, NotePrice } from "../auto-price/estimate";
import { PricingResult } from "./pathofexile-trade";

const CONFIDENCE_COLOR = {
  low: "text-red-400",
  medium: "text-yellow-500",
  high: "text-green-500",
};

const props = defineProps<{ results: PricingResult[] }>();

const { t } = useI18nNs("trade_result");

const estimate = computed(() => estimatePrice(props.results, exchangeRates()));

function format({ amount, currency }: NotePrice) {
  return `${amount} ${currency}`;
}
</script>
