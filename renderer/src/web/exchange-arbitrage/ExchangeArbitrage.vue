<template>
  <section class="mt-1 border-t border-gray-600 pt-2">
    <div class="flex items-baseline gap-2">
      <h2 class="text-gray-400">{{ t(":title") }}</h2>
      <label class="ml-auto text-sm text-gray-500" :title="t(':budget_help')">
        {{ t(":budget") }}
        <input
          v-model.number="budget"
          type="number"
          min="0"
          class="w-16 rounded bg-gray-900 px-1 text-gray-300"
        />
        div
      </label>
    </div>
    <div v-if="hours.length" class="text-sm text-gray-500">
      {{ t(":source", [hourText]) }}
    </div>

    <div v-if="error" class="text-orange-400">{{ t(":error", [error]) }}</div>
    <div v-else-if="!hours.length" class="text-gray-500">
      {{ t(isLoading ? ":loading" : ":no_data") }}
    </div>
    <div v-else-if="!loops.length" class="text-gray-500">
      {{ t(":no_loops", [minMargin]) }}
    </div>
    <template v-else>
      <table class="w-full table-fixed">
        <thead class="text-left text-gray-500">
          <tr>
            <th class="font-normal">{{ t(":route") }}</th>
            <th class="w-24 font-normal">{{ t(":spend") }}</th>
            <th class="w-28 font-normal">{{ t(":profit") }}</th>
            <th class="w-16 font-normal" :title="t(':worst_help')">
              {{ t(":worst") }}
            </th>
            <th class="w-14 font-normal" :title="t(':hours_help')">
              {{ t(":hours") }}
            </th>
          </tr>
        </thead>
        <tbody>
          <template v-for="loop in loops" :key="loop.id">
            <tr
              class="cursor-pointer border-t border-gray-700 hover:bg-gray-700"
              data-qa="loop"
              @click="selected = selected === loop.id ? null : loop.id"
            >
              <td>
                <div class="truncate">{{ titleOf(loop) }}</div>
                <div class="truncate text-sm text-gray-500">
                  {{ t(":steps", [loop.steps.length, goldShort(loop)]) }}
                  <span v-if="needsHiveblood(loop)" class="text-orange-400">{{
                    t(":hiveblood")
                  }}</span>
                </div>
              </td>
              <td>{{ amountText(loop.spent, loop.start) }}</td>
              <td class="text-green-400">
                {{ amountText(loop.earned - loop.spent, loop.start) }}
                <span class="text-sm text-gray-500">{{
                  percentText(loop.margin)
                }}</span>
              </td>
              <td :class="{ 'text-orange-400': loop.worstMargin < 0 }">
                {{ percentText(loop.worstMargin) }}
              </td>
              <td>{{ loop.hoursGood }}/{{ loop.hoursSeen }}</td>
            </tr>
            <tr v-if="selected === loop.id">
              <td colspan="5">
                <ol class="list-decimal py-1 pl-6 text-gray-300">
                  <li v-for="(step, idx) in loop.steps" :key="idx">
                    {{ stepText(step) }}
                    <span v-if="step.waits" class="text-orange-400">{{
                      t(":waits")
                    }}</span>
                  </li>
                </ol>
                <div class="text-sm text-gray-500">{{ goldText(loop) }}</div>
              </td>
            </tr>
          </template>
        </tbody>
      </table>
      <div class="text-sm text-gray-500">{{ t(":caveats") }}</div>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed, inject, shallowRef, watch } from "vue";
import { useLocalStorage } from "@vueuse/core";
import { displayRounding } from "@/web/background/Prices";
import { useI18nNs } from "@/web/i18n";
import type { WidgetManager } from "../overlay/interfaces.js";
import { nameOf } from "../profit-craft/format.js";
import { findLoops, Loop, PlanStep } from "./arbitrage.js";
import { useExchangeHistory } from "./history.js";

const props = defineProps<{
  shown: boolean;
  /** In percent */
  minMargin: number;
}>();

const MOST_SHOWN = 15;
const SHORT_NAMES: Partial<Record<string, string>> = {
  "Exalted Orb": "ex",
  "Chaos Orb": "chaos",
  "Divine Orb": "div",
};

const { active } = inject<WidgetManager>("wm")!;
const { t } = useI18nNs("exchange_arbitrage");
const { hours, isLoading, error, load } = useExchangeHistory();

const budget = useLocalStorage("exchange-arbitrage-budget", 10);
const selected = shallowRef<string | null>(null);

watch(
  () => [props.shown, active.value],
  ([shown]) => {
    if (shown) load();
  },
  { immediate: true },
);

const loops = computed(() =>
  props.shown
    ? findLoops(
        hours.value.map((hour) => hour.market),
        {
          minMargin: props.minMargin / 100,
          // The field is an empty string while it's being typed in
          budget: Number(budget.value) || 0,
        },
      ).slice(0, MOST_SHOWN)
    : [],
);

const hourText = computed(() => {
  const start = hours.value[0].startsAt;
  return [start, start + 60 * 60]
    .map((time) =>
      new Date(time * 1000).toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
      }),
    )
    .join(" - ");
});

function titleOf({ steps }: Loop) {
  const items = steps.map((step) => step.to).filter((to) => !SHORT_NAMES[to]);
  return items.length ? items.map(nameOf).join(" → ") : t(":currencies_only");
}

function needsHiveblood({ steps }: Loop) {
  return steps.some(
    (step) => step.type === "convert" && step.conversion.how === "wombgift",
  );
}

function amountText(amount: number, refName: string) {
  return `${amount.toLocaleString("en")} ${SHORT_NAMES[refName] ?? nameOf(refName)}`;
}

function percentText(value: number) {
  return `${Math.round(value * 100)}%`;
}

function ratioText({ gives, gets }: PlanStep) {
  const digits = (value: number) => String(Number(value.toPrecision(3)));
  return gives > gets
    ? `${digits(gives / gets)} : 1`
    : `1 : ${digits(gets / gives)}`;
}

function stepText(step: PlanStep) {
  if (step.type === "trade") {
    return t(":step_trade", [
      amountText(step.gives, step.from),
      amountText(step.gets, step.to),
      ratioText(step),
    ]);
  }
  const { count, how } = step.conversion;
  return t(`:step_${how}`, [
    count,
    nameOf(step.from),
    nameOf(step.to),
    step.gets,
  ]);
}

function goldShort({ gold, goldUnknown }: Loop) {
  return displayRounding(gold, false, true) + (goldUnknown.length ? "+" : "");
}

function goldText({ gold, goldUnknown }: Loop) {
  const known = t(":gold", [gold.toLocaleString("en")]);
  return goldUnknown.length
    ? `${known} ${t(":gold_unknown", [goldUnknown.map(nameOf).join(", ")])}`
    : known;
}
</script>
