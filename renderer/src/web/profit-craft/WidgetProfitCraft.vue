<template>
  <Widget
    :config="config"
    :removable="false"
    :inline-edit="false"
    move-handles="corners"
  >
    <div
      class="widget-default-style flex min-h-0 flex-col gap-2 overflow-y-auto p-2 text-gray-100"
      :style="{ width: '28rem', maxHeight: '70vh' }"
    >
      <section>
        <div class="flex items-baseline gap-2">
          <h2 class="text-gray-400">{{ t(":item_title") }}</h2>
          <button
            v-if="advice?.state === 'pricing'"
            :class="$style.btn"
            class="ml-auto"
            @click="stop"
          >
            <i class="fas fa-stop"></i> {{ t(":stop") }}
          </button>
        </div>
        <div v-if="!advice" class="text-gray-500">
          {{ t(":item_hint", [config.hotkey ?? t(":no_hotkey")]) }}
        </div>
        <template v-else>
          <div class="truncate">{{ advice.name }}</div>
          <div v-if="advice.problem" class="text-orange-400">
            {{ t(`:problem_${advice.problem}`) }}
          </div>
          <div v-if="advice.error" class="rounded bg-orange-800 px-1">
            {{ advice.error }}
          </div>
          <div v-if="advice.base" class="text-gray-400">
            {{ t(":as_is") }}:
            {{
              advice.base.estimate
                ? noteText(advice.base.estimate.fair)
                : t(":unknown")
            }}
          </div>
          <div v-if="advice.state === 'pricing'" class="text-gray-500">
            {{ t(":pricing", [advice.progress.done, advice.progress.total]) }}
          </div>
          <div v-else-if="advice.state === 'stopped'" class="text-gray-500">
            {{ t(":stopped") }}
          </div>
          <div v-if="verdict" data-qa="verdict">{{ verdict }}</div>
          <div
            v-if="advice.base && !advice.base.estimate && advice.crafts.length"
            class="text-sm text-orange-400"
          >
            {{ t(":base_unknown") }}
          </div>

          <table v-if="advice.crafts.length" class="w-full table-fixed">
            <thead class="text-left text-gray-500">
              <tr>
                <th class="font-normal">{{ t(":craft") }}</th>
                <th class="w-20 font-normal">{{ t(":cost") }}</th>
                <th class="w-20 font-normal">{{ t(":sells_for") }}</th>
                <th class="w-20 font-normal">{{ t(":profit") }}</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="craft in advice.crafts"
                :key="craft.essence"
                class="border-t border-gray-700"
              >
                <td>
                  <div class="truncate">{{ nameOf(craft.essence) }}</div>
                  <div class="truncate text-sm text-gray-500">
                    {{ craft.modText }}
                  </div>
                </td>
                <td>{{ money(craft.route.cost) }}</td>
                <td
                  :class="{
                    'text-orange-400': isUncertain(craft),
                  }"
                  :title="isUncertain(craft) ? t(':low_confidence') : undefined"
                >
                  {{ noteText(craft.sellFor) }}
                </td>
                <td :class="profitClass(craft.profit)">
                  {{ money(craft.profit) }}
                </td>
              </tr>
            </tbody>
          </table>
          <ol v-if="bestCraft" :class="$style.steps">
            <li v-for="step in essenceSteps(bestCraft)" :key="step">
              {{ step }}
            </li>
          </ol>
        </template>
      </section>

      <section class="border-t border-gray-600 pt-2">
        <div class="flex items-baseline gap-2">
          <h2 class="text-gray-400">{{ t(":bench_title") }}</h2>
          <span v-if="pricesUpdatedAt" class="ml-auto text-sm text-gray-500">{{
            t(":updated", [updatedText])
          }}</span>
        </div>
        <div v-if="!pricesUpdatedAt" class="text-gray-500">
          {{ t(":no_prices") }}
        </div>
        <div v-else-if="!benchCrafts.length" class="text-gray-500">
          {{ t(":no_crafts", [config.minMargin]) }}
        </div>
        <template v-else>
          <div class="text-sm text-gray-500">{{ t(":bench_hint") }}</div>
          <table class="w-full table-fixed">
            <thead class="text-left text-gray-500">
              <tr>
                <th class="font-normal">{{ t(":craft") }}</th>
                <th class="w-20 font-normal">{{ t(":cost") }}</th>
                <th class="w-20 font-normal">{{ t(":sells_for") }}</th>
                <th class="w-24 font-normal">{{ t(":profit") }}</th>
                <th class="w-12 font-normal">{{ t(":batch") }}</th>
              </tr>
            </thead>
            <tbody>
              <template v-for="craft in benchCrafts" :key="craft.output">
                <tr
                  class="cursor-pointer border-t border-gray-700 hover:bg-gray-700"
                  :class="{ 'opacity-60': !craft.batch }"
                  :title="craft.batch ? undefined : t(':thin_market')"
                  @click="toggle(craft)"
                >
                  <td class="truncate">{{ nameOf(craft.output) }}</td>
                  <td>{{ money(craft.route.cost) }}</td>
                  <td>{{ money(craft.revenue) }}</td>
                  <td class="text-green-400">
                    {{ money(craft.profit) }}
                    <span class="text-sm text-gray-500"
                      >{{ Math.round(craft.margin * 100) }}%</span
                    >
                  </td>
                  <td>{{ craft.batch || "?" }}</td>
                </tr>
                <tr v-if="selected === craft.output">
                  <td colspan="5">
                    <ol :class="$style.steps">
                      <li v-for="step in benchSteps(craft)" :key="step">
                        {{ step }}
                      </li>
                    </ol>
                    <div class="pb-1 text-sm text-gray-500">
                      <span v-if="!craft.batch" class="text-orange-400"
                        >{{ t(":thin_market") }}.
                      </span>
                      {{ t(":step_check") }}
                    </div>
                  </td>
                </tr>
              </template>
            </tbody>
          </table>
        </template>
      </section>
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
        wmFlags: [],
        anchor: {
          pos: "tl",
          x: 36,
          y: 12,
        },
        hotkey: "Ctrl + G",
        minMargin: 10,
      };
    },
  } satisfies WidgetSpec,
};
</script>

<script setup lang="ts">
import { computed, inject, shallowRef, watch } from "vue";
import { ITEM_BY_REF } from "@/assets/data";
import { useI18nNs } from "@/web/i18n";
import { Host } from "@/web/background/IPC";
import { displayRounding, usePoeninja } from "@/web/background/Prices";
import type { NotePrice } from "@/web/price-check/auto-price";
import type { WidgetManager } from "../overlay/interfaces.js";
import type { BenchCraft, Route } from "./bench.js";
import type { EssenceCraft } from "./essence-craft.js";
import { useProfitCraft } from "./profit-craft.js";
import Widget from "../overlay/Widget.vue";

const props = defineProps<{
  config: ProfitCraftWidget;
}>();

const wm = inject<WidgetManager>("wm")!;
const { t } = useI18nNs("profit_craft");
const { autoCurrency } = usePoeninja();
const { advice, benchCrafts, pricesUpdatedAt, refreshPrices, checkItem, stop } =
  useProfitCraft();

const selected = shallowRef<string | null>(null);

watch(
  () => [props.config.wmWants, wm.active.value],
  ([wants]) => {
    if (wants === "show") refreshPrices();
  },
  { immediate: true },
);

const updatedText = computed(() =>
  new Date(pricesUpdatedAt.value).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  }),
);

const bestCraft = computed(() => {
  const best = advice.value?.crafts[0];
  return best && best.profit > 0 ? best : undefined;
});

const verdict = computed(() => {
  if (advice.value?.state !== "done" || !advice.value.base) return undefined;
  if (bestCraft.value) return t(":best", [nameOf(bestCraft.value.essence)]);
  return advice.value.crafts.length ? t(":no_profit") : t(":nothing_similar");
});

function toggle(craft: BenchCraft) {
  selected.value = selected.value === craft.output ? null : craft.output;
}

function nameOf(refName: string) {
  return ITEM_BY_REF("ITEM", refName)?.[0].name ?? refName;
}

function money(divines: number) {
  const { min, currency } = autoCurrency(Math.abs(divines));
  const amount = displayRounding(min);
  const sign = divines < 0 && amount !== "0" ? "-" : "";
  return `${sign}${amount} ${currency === "exalted" ? "ex" : currency}`;
}

function noteText({ amount, currency }: NotePrice) {
  const short = { exalted: "ex", chaos: "chaos", divine: "div" }[currency];
  return `${amount} ${short}`;
}

function profitClass(profit: number) {
  return profit > 0 ? "text-green-400" : "text-red-400";
}

function isUncertain(craft: EssenceCraft) {
  return craft.quote.estimate!.confidence === "low";
}

function routeSteps({ buy, count, cost, path }: Route, batch: number) {
  const steps = [
    t(":step_buy", [batch * count, nameOf(buy), money(cost * batch)]),
  ];
  let left = batch * count;
  for (let i = 1; i < path.length; ++i) {
    left /= 3;
    steps.push(t(":step_forge", [nameOf(path[i - 1]), nameOf(path[i]), left]));
  }
  return steps;
}

function benchSteps(craft: BenchCraft) {
  const batch = Math.max(1, craft.batch);
  return [
    ...routeSteps(craft.route, batch),
    t(":step_sell", [
      batch,
      nameOf(craft.output),
      money(craft.revenue * batch),
    ]),
  ];
}

function essenceSteps(craft: EssenceCraft) {
  return [
    ...routeSteps(craft.route, 1),
    t(":step_use", [nameOf(craft.essence), craft.modText]),
    t(":step_list", [
      noteText(craft.sellFor),
      noteText(craft.quote.estimate!.patient),
    ]),
  ];
}

Host.onEvent("MAIN->CLIENT::item-text", (e) => {
  if (e.target !== "profit-craft") return;
  if (props.config.wmWants === "hide") {
    wm.show(props.config.wmId);
  }
  checkItem(e.clipboard);
});
</script>

<style lang="postcss" module>
.btn {
  @apply whitespace-nowrap rounded bg-gray-800 px-2 py-1 leading-none;

  &:hover {
    @apply bg-gray-700;
  }
}

.steps {
  @apply list-decimal py-1 pl-6 text-gray-300;
}
</style>
