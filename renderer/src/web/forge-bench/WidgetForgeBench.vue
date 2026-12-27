<template>
  <Widget
    :config="config"
    :removable="false"
    :inline-edit="false"
    move-handles="corners"
  >
    <div
      class="widget-default-style flex min-h-0 flex-col gap-1 overflow-y-auto p-2 text-gray-100"
      :style="{ width: '36rem', maxHeight: '80vh' }"
    >
      <h2 class="text-gray-400">{{ t(":name") }}</h2>
      <price-source />
      <div v-if="!pricesUpdatedAt" class="text-gray-500">
        {{ t(":no_prices") }}
      </div>
      <div v-else-if="!crafts.length" class="text-gray-500">
        {{ t(":no_crafts", [config.minMargin]) }}
      </div>
      <template v-else>
        <div class="text-sm text-gray-500">{{ t(":bench_hint") }}</div>
        <table class="w-full table-fixed">
          <thead class="text-left text-gray-500">
            <tr>
              <th class="font-normal">{{ t(":craft") }}</th>
              <th class="w-36 font-normal">{{ t(":cost") }}</th>
              <th class="w-20 font-normal">{{ t(":sells_for") }}</th>
              <th class="w-24 font-normal">{{ t(":profit") }}</th>
              <th class="w-12 font-normal">{{ t(":batch") }}</th>
            </tr>
          </thead>
          <tbody>
            <template v-for="craft in crafts" :key="craft.output">
              <tr
                class="cursor-pointer border-t border-gray-700 hover:bg-gray-700"
                :class="{ 'opacity-60': !craft.batch }"
                :title="craft.batch ? undefined : t(':thin_market')"
                @click="toggle(craft)"
              >
                <td>
                  <div class="truncate">{{ nameOf(craft.output) }}</div>
                  <div class="truncate text-sm text-gray-500">
                    {{ nameOf(craft.route.buy) }}
                  </div>
                </td>
                <td>
                  {{ money(craft.route.cost) }}
                  <div class="text-sm text-gray-500">
                    {{ materialText(craft.route) }}
                  </div>
                </td>
                <td>{{ unitPrice(craft.revenue) }}</td>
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
      <exchange-arbitrage
        :shown="config.wmWants === 'show'"
        :min-margin="config.minMargin"
      />
    </div>
  </Widget>
</template>

<script lang="ts">
import type { WidgetSpec } from "../overlay/interfaces.js";
import type { ForgeBenchWidget } from "./widget.js";

export default {
  widget: {
    type: "forge-bench",
    instances: "single",
    initInstance: (): ForgeBenchWidget => {
      return {
        wmId: 0,
        wmType: "forge-bench",
        wmTitle: "{icon=fa-fire}",
        wmWants: "hide",
        wmZorder: null,
        wmFlags: ["invisible-on-blur"],
        anchor: {
          pos: "tl",
          x: 30,
          y: 16,
        },
        minMargin: 10,
      };
    },
  } satisfies WidgetSpec,
};
</script>

<script setup lang="ts">
import { computed, inject, shallowRef, watch } from "vue";
import { useI18nNs } from "@/web/i18n";
import { usePoeninja } from "@/web/background/Prices";
import type { WidgetManager } from "../overlay/interfaces.js";
import { money, nameOf } from "../profit-craft/format.js";
import { BenchCraft, findBenchCrafts, Route } from "./bench.js";
import { marketPriceOf, unitPrice } from "./exchange.js";
import ExchangeArbitrage from "../exchange-arbitrage/ExchangeArbitrage.vue";
import PriceSource from "./PriceSource.vue";
import Widget from "../overlay/Widget.vue";

const props = defineProps<{
  config: ForgeBenchWidget;
}>();

const wm = inject<WidgetManager>("wm")!;
const { t } = useI18nNs("forge_bench");
const { pricesUpdatedAt, queuePricesFetch } = usePoeninja();

const selected = shallowRef<string | null>(null);

watch(
  () => [props.config.wmWants, wm.active.value],
  ([wants]) => {
    if (wants === "show") queuePricesFetch();
  },
  { immediate: true },
);

const crafts = computed(() => {
  // The price database itself is not reactive
  if (!pricesUpdatedAt.value) return [];
  return findBenchCrafts(marketPriceOf, props.config.minMargin / 100);
});

function materialText({ count, cost }: Route) {
  return `${count} × ${unitPrice(cost / count)}`;
}

function toggle(craft: BenchCraft) {
  selected.value = selected.value === craft.output ? null : craft.output;
}

function routeSteps({ buy, count, cost, path }: Route, batch: number) {
  const steps = [
    t(":step_buy", [
      batch * count,
      nameOf(buy),
      unitPrice(cost / count),
      money(cost * batch),
    ]),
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
      unitPrice(craft.revenue),
      money(craft.revenue * batch),
    ]),
  ];
}
</script>

<style lang="postcss" module>
.steps {
  @apply list-decimal py-1 pl-6 text-gray-300;
}
</style>
