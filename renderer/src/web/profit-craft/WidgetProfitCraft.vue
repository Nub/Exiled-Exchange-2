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
        wmFlags: ["invisible-on-blur"],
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
import { useI18nNs } from "@/web/i18n";
import { Host } from "@/web/background/IPC";
import type { WidgetManager } from "../overlay/interfaces.js";
import type { BenchCraft, Route } from "./bench.js";
import { money, nameOf } from "./format.js";
import { useProfitCraft } from "./profit-craft.js";
import CraftingGuide from "./CraftingGuide.vue";
import RecipeFinder from "./RecipeFinder.vue";
import Widget from "../overlay/Widget.vue";

const props = defineProps<{
  config: ProfitCraftWidget;
}>();

const wm = inject<WidgetManager>("wm")!;
const { t } = useI18nNs("profit_craft");
const { benchCrafts, pricesUpdatedAt, refreshPrices, checkItem } =
  useProfitCraft();

const selected = shallowRef<string | null>(null);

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

const updatedText = computed(() =>
  new Date(pricesUpdatedAt.value).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  }),
);

function toggle(craft: BenchCraft) {
  selected.value = selected.value === craft.output ? null : craft.output;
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

Host.onEvent("MAIN->CLIENT::item-text", (e) => {
  if (e.target !== "profit-craft") return;
  if (props.config.wmWants === "hide") {
    wm.show(props.config.wmId);
  }
  if (!wm.active.value) stayOverGame(true);
  checkItem(e.clipboard);
});
</script>

<style lang="postcss" module>
.steps {
  @apply list-decimal py-1 pl-6 text-gray-300;
}
</style>
