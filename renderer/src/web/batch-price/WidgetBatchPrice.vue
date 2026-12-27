<template>
  <Widget
    :config="config"
    :removable="false"
    :inline-edit="false"
    move-handles="corners"
  >
    <div
      class="widget-default-style flex min-h-0 flex-col gap-1 p-1 text-gray-100"
      :style="{ width: active ? '38rem' : '20rem', maxHeight: '60vh' }"
    >
      <div v-if="active" class="flex items-center gap-1">
        <button
          v-if="!loading && !isPricing"
          :class="$style.btn"
          :disabled="!accountName || !league"
          @click="loadListings"
        >
          <i class="fas fa-download"></i> {{ t(":load_listings") }}
        </button>
        <button v-else :class="$style.btn" @click="stop">
          <i class="fas fa-stop"></i> {{ t(":stop") }}
        </button>
        <button
          v-if="hasQueued && !isPricing && !loading"
          :class="$style.btn"
          @click="startPricing"
        >
          <i class="fas fa-play"></i> {{ t(":resume") }}
        </button>
        <input
          v-model.trim="accountName"
          class="w-32 rounded bg-gray-900 px-1"
          :title="t(':account_name_help')"
          placeholder="Name#1234"
        />
        <ui-toggle v-model="onlyChanges" class="ml-auto">{{
          t(":only_changes")
        }}</ui-toggle>
        <button v-if="rows.length" :class="$style.btn" @click="clear">
          {{ t(":clear") }}
        </button>
      </div>

      <div class="flex gap-2 px-1 text-gray-400">
        <span v-if="loading">{{
          t(":loading", [loading.loaded, loading.total])
        }}</span>
        <span v-else-if="rows.length">{{
          t(":progress", [pricedCount, rows.length])
        }}</span>
        <span v-if="notLoaded" class="text-orange-400">{{
          t(":not_loaded", [notLoaded])
        }}</span>
      </div>
      <div v-if="error" class="rounded bg-orange-800 px-1">{{ error }}</div>
      <div v-if="lastHover" class="rounded bg-gray-900 p-1">
        <template v-if="lastHover.type === 'error'">{{
          t(lastHover.message)
        }}</template>
        <template v-else>
          <div class="truncate text-gray-400">{{ lastHover.row.name }}</div>
          <div v-if="lastHover.type === 'copied'" class="text-lg">
            {{
              t(":hover_copied", [
                lastHover.price.amount,
                currencyName(lastHover.price),
              ])
            }}
          </div>
          <div v-else>{{ t(hoverText[lastHover.type]) }}</div>
        </template>
      </div>
      <div v-if="!rows.length && !loading" class="px-1 text-gray-400">
        {{ t(":empty", [config.hotkey ?? t(":no_hotkey")]) }}
      </div>

      <div v-if="active && visibleRows.length" class="min-h-0 overflow-y-auto">
        <table class="w-full table-fixed text-left">
          <thead class="sticky top-0 bg-gray-800 text-gray-500">
            <tr>
              <th class="px-1 font-normal">{{ t(":item") }}</th>
              <th class="w-12 font-normal">{{ t(":age") }}</th>
              <th class="w-24 font-normal">{{ t(":now") }}</th>
              <th class="w-24 font-normal">{{ t(":suggested") }}</th>
              <th class="w-28 font-normal"></th>
              <th class="w-12"></th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="{ row, suggestion } in visibleRows"
              :key="row.id"
              :class="{ 'opacity-50': row.isCopied }"
              class="border-t border-gray-700"
            >
              <td class="px-1">
                <button
                  class="block w-full truncate text-left hover:underline"
                  :title="t(':find')"
                  @click="findInStash(row)"
                >
                  {{ row.name }}
                </button>
                <div
                  v-if="row.listing?.stash"
                  class="truncate text-sm text-gray-500"
                >
                  {{ row.listing.stash.name }}
                </div>
              </td>
              <td :class="{ 'text-orange-400': suggestion?.isSlow }">
                <template v-if="row.listing">{{
                  t(":listed_ago", [ageDays(row)])
                }}</template>
              </td>
              <td class="truncate">{{ priceText(row.listing?.price) }}</td>
              <td class="truncate" :title="quoteTitle(row)">
                {{ priceText(suggestion?.price) }}
              </td>
              <td class="truncate" :title="row.error">
                <span v-if="suggestion" :class="$style[suggestion.action]">
                  {{ t(`:action_${suggestion.action}`) }}
                </span>
                <span v-else-if="row.state === 'failed'" class="text-red-400">{{
                  row.error
                }}</span>
                <span v-else class="text-gray-500">{{
                  t(`:state_${row.state}`)
                }}</span>
              </td>
              <td class="whitespace-nowrap text-right text-gray-500">
                <button
                  v-if="row.state === 'failed' || row.state === 'priced'"
                  class="px-1 hover:text-gray-100"
                  :title="t(':retry')"
                  @click="retry(row)"
                >
                  <i class="fas fa-redo"></i>
                </button>
                <button
                  class="px-1 hover:text-gray-100"
                  :title="t(':remove')"
                  @click="remove(row)"
                >
                  <i class="fas fa-times"></i>
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </Widget>
</template>

<script lang="ts">
import type { WidgetSpec } from "../overlay/interfaces.js";
import type { BatchPriceWidget } from "./widget.js";

export default {
  widget: {
    type: "batch-price",
    instances: "single",
    initInstance: (): BatchPriceWidget => {
      return {
        wmId: 0,
        wmType: "batch-price",
        wmTitle: "{icon=fa-tags}",
        wmWants: "hide",
        wmZorder: null,
        wmFlags: [],
        anchor: {
          pos: "tl",
          x: 38,
          y: 12,
        },
        hotkey: "Ctrl + B",
        slowAfterDays: 3,
      };
    },
  } satisfies WidgetSpec,
};
</script>

<script setup lang="ts">
import { computed, inject, shallowRef } from "vue";
import { useI18nNs } from "@/web/i18n";
import { AppConfig } from "@/web/Config";
import { Host } from "@/web/background/IPC";
import { useLeagues } from "@/web/background/Leagues";
import { TRADE_TAG_TO_REF } from "@/assets/data";
import type { WidgetManager } from "../overlay/interfaces.js";
import type { Price } from "./own-listings.js";
import type { SuggestedAction } from "./suggest.js";
import { BatchRow, useBatchPrice } from "./batch.js";
import Widget from "../overlay/Widget.vue";
import UiToggle from "@/web/ui/UiToggle.vue";

const props = defineProps<{
  config: BatchPriceWidget;
}>();

const wm = inject<WidgetManager>("wm")!;
const active = wm.active;
const { t } = useI18nNs("batch_price");
const league = useLeagues().selectedId;

const {
  rows,
  loading,
  isPricing,
  error,
  notLoaded,
  lastHover,
  pricedCount,
  loadListings,
  startPricing,
  stop,
  retry,
  remove,
  clear,
  suggestionFor,
  handleHover,
} = useBatchPrice();

const hoverText = {
  "added": ":hover_added",
  "waiting": ":hover_waiting",
  "no-price": ":hover_no_price",
} as const;

const ACTION_ORDER: SuggestedAction[] = [
  "lower",
  "raise",
  "list",
  "manual",
  "keep",
];

const accountName = computed<string>({
  get: () => AppConfig().accountName,
  set: (value) => {
    AppConfig().accountName = value;
  },
});

const onlyChanges = shallowRef(false);
const hasQueued = computed(() => rows.some((row) => row.state === "queued"));

const visibleRows = computed(() =>
  rows
    .map((row) => ({ row, suggestion: suggestionFor(row) }))
    .filter(
      ({ suggestion }) => !onlyChanges.value || suggestion?.action !== "keep",
    )
    .sort((a, b) => order(a.suggestion?.action) - order(b.suggestion?.action)),
);

function order(action?: SuggestedAction) {
  return action ? ACTION_ORDER.indexOf(action) : ACTION_ORDER.length;
}

function currencyName(price: Price) {
  return TRADE_TAG_TO_REF.get(price.currency) ?? price.currency;
}

function priceText(price?: Price) {
  return price ? `${price.amount} ${price.currency}` : "";
}

function quoteTitle({ quote }: BatchRow) {
  if (!quote) return undefined;
  return [...quote.usedStats, quote.source].join("\n");
}

function ageDays(row: BatchRow) {
  const age = Date.now() - Date.parse(row.listing!.indexed);
  return Math.floor(age / (24 * 60 * 60 * 1000));
}

function findInStash(row: BatchRow) {
  Host.sendEvent({
    name: "CLIENT->MAIN::user-action",
    payload: {
      action: "stash-search",
      text: `"${row.name.split(", ")[0]}"`,
    },
  });
}

Host.onEvent("MAIN->CLIENT::item-text", (e) => {
  if (e.target !== "batch-price") return;
  if (props.config.wmWants === "hide") {
    wm.show(props.config.wmId);
  }
  handleHover(e.clipboard);
});
</script>

<style lang="postcss" module>
.btn {
  @apply whitespace-nowrap rounded bg-gray-800 px-2 py-1 leading-none;

  &:hover {
    @apply bg-gray-700;
  }

  &:disabled {
    @apply text-gray-600;
  }
}

.lower {
  @apply text-orange-400;
}

.raise,
.list {
  @apply text-green-400;
}

.manual {
  @apply text-yellow-400;
}

.keep {
  @apply text-gray-500;
}
</style>
