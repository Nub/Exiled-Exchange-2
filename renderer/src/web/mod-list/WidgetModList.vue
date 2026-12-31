<template>
  <Widget
    :config="config"
    :removable="false"
    :inline-edit="false"
    move-handles="corners"
  >
    <div
      class="widget-default-style flex min-h-0 flex-col gap-2 p-2 text-gray-100"
      :style="{ width: '34rem', maxHeight: '80vh' }"
    >
      <div class="flex items-baseline gap-2">
        <h2 class="mr-auto truncate text-gray-400">
          {{ item ? itemName : t(":name") }}
        </h2>
        <label class="whitespace-nowrap text-gray-500">
          {{ t(":item_level") }}
          <input
            v-model.number="itemLevel"
            type="number"
            min="1"
            max="100"
            class="w-14 rounded bg-gray-900 px-1 text-gray-300"
          />
        </label>
      </div>
      <div class="flex gap-2">
        <select
          v-model="poolName"
          class="w-56 rounded bg-gray-900 p-1 text-gray-300"
          @change="item = undefined"
        >
          <option value="" disabled>{{ t(":pick_base") }}</option>
          <option v-for="name in poolNames" :key="name" :value="name">
            {{ name }}
          </option>
        </select>
        <input
          v-model="search"
          :placeholder="t(':search')"
          class="min-w-0 flex-1 rounded bg-gray-900 px-2 text-gray-300"
        />
      </div>
      <div v-if="problem" class="text-orange-400">{{ t(`:${problem}`) }}</div>
      <div v-else-if="!pool" class="text-gray-500">
        {{ t(":hint", [config.hotkey ?? t(":no_hotkey")]) }}
      </div>
      <div v-else class="min-h-0 overflow-y-auto">
        <div class="text-sm text-gray-500">{{ t(":click_hint") }}</div>
        <section
          v-for="section in sections"
          :key="section.id"
          :data-qa="section.id"
          class="pb-2"
        >
          <h3
            class="sticky top-0 flex bg-gray-800 text-gray-400"
            :title="section.help"
          >
            <span class="flex-1">{{ section.title }}</span>
            <span :class="$style.tier">{{ t(":best_tier") }}</span>
            <span :class="$style.level">{{ t(":item_level") }}</span>
            <span :class="$style.chance" :title="t(':chance_help')">{{
              t(":chance")
            }}</span>
          </h3>
          <div
            v-for="row in section.rows"
            :key="row.key"
            class="border-t border-gray-700"
          >
            <button
              class="flex w-full text-left hover:bg-gray-700"
              :class="{ 'text-gray-500': !row.best }"
              @click="toggle(row)"
            >
              <span class="flex-1">
                <span
                  v-for="line in (row.best ?? row.tiers.at(-1)!).lines"
                  :key="line"
                  class="block"
                  >{{ line }}</span
                >
                <span v-if="row.current" class="block text-sm text-green-400">{{
                  t(":on_item", [row.current.tier])
                }}</span>
                <span
                  v-if="!row.tiers[0].reachable"
                  class="block text-sm text-orange-400"
                  >{{
                    t(":needs_level", [row.tiers[0].tier, row.tiers[0].level])
                  }}</span
                >
              </span>
              <span :class="$style.tier">{{
                row.best ? `T${row.best.tier}` : "-"
              }}</span>
              <span :class="$style.level">{{ row.best?.level ?? "-" }}</span>
              <span :class="$style.chance">{{ chanceText(row.chance) }}</span>
            </button>
            <div v-if="opened.has(row.key)" class="pb-1 pl-3 text-sm">
              <div
                v-for="tier in row.tiers"
                :key="tier.tier"
                class="flex"
                :class="
                  tier.onItem
                    ? 'text-green-400'
                    : tier.reachable
                      ? 'text-gray-300'
                      : 'text-gray-500'
                "
              >
                <span class="flex-1">{{ tier.lines.join(", ") }}</span>
                <span :class="$style.tier">T{{ tier.tier }}</span>
                <span :class="$style.level">
                  <i v-if="!tier.reachable" class="fas fa-lock"></i>
                  {{ tier.level }}
                </span>
                <span :class="$style.chance">{{
                  chanceText(tier.chance)
                }}</span>
              </div>
            </div>
          </div>
        </section>
        <section v-if="essences.length" data-qa="essences">
          <h3 class="text-gray-400">{{ t(":essences") }}</h3>
          <div
            v-for="row in essences"
            :key="row.essence + row.line"
            class="flex gap-2 border-t border-gray-700"
          >
            <span class="flex-1">{{ row.line }}</span>
            <span class="text-right text-sm text-gray-500"
              >{{ nameOf(row.essence) }}, {{ t(`:${row.side}`) }}</span
            >
          </div>
        </section>
        <div v-if="!sections.length && !essences.length" class="text-gray-500">
          {{ t(":nothing_found") }}
        </div>
      </div>
    </div>
  </Widget>
</template>

<script lang="ts">
import type { WidgetSpec } from "../overlay/interfaces.js";
import type { ModListWidget } from "./widget.js";

export default {
  widget: {
    type: "mod-list",
    instances: "single",
    initInstance: (): ModListWidget => {
      return {
        wmId: 0,
        wmType: "mod-list",
        wmTitle: "{icon=fa-list-ol}",
        wmWants: "hide",
        wmZorder: null,
        wmFlags: ["invisible-on-blur"],
        anchor: {
          pos: "tl",
          x: 33,
          y: 14,
        },
        hotkey: "Ctrl + M",
      };
    },
  } satisfies WidgetSpec,
};
</script>

<script setup lang="ts">
import { computed, inject, shallowRef, watch } from "vue";
import { Host } from "@/web/background/IPC";
import { useI18nNs } from "@/web/i18n";
import { parseClipboard, ParsedItem } from "@/parser";
import type { WidgetManager } from "../overlay/interfaces.js";
import { nameOf, percent } from "../profit-craft/format.js";
import {
  ModPool,
  modPoolByName,
  modPoolNames,
  poolNameOf,
} from "../profit-craft/mod-pools.js";
import { essenceRowsOf, matchesSearch, ModRow, modRowsOf } from "./mod-list.js";
import Widget from "../overlay/Widget.vue";

const props = defineProps<{
  config: ModListWidget;
}>();

const wm = inject<WidgetManager>("wm")!;
const { t } = useI18nNs("mod_list");

/** Every tier is available from this one */
const HIGHEST_LEVEL = 82;

const item = shallowRef<ParsedItem>();
const itemLevel = shallowRef<number | "">(HIGHEST_LEVEL);
const problem = shallowRef<"parse_error" | "no_pool" | null>(null);
const poolNames = shallowRef<string[]>([]);
const poolName = shallowRef("");
const pool = shallowRef<ModPool | null>(null);
const search = shallowRef("");
const opened = shallowRef(new Set<string>());

const itemName = computed(() => item.value?.info.name);

// Over the game it's shown only from the hotkey until the overlay is closed
function stayOverGame(state: boolean) {
  wm.setFlag(props.config.wmId, "invisible-on-blur", !state);
}
watch(wm.active, () => stayOverGame(false), { immediate: true });

modPoolNames().then((names) => {
  poolNames.value = names;
});

watch(poolName, async (name) => {
  opened.value = new Set();
  const found = name ? await modPoolByName(name) : null;
  if (name !== poolName.value) return;
  pool.value = found;
  if (found) problem.value = null;
});

Host.onEvent("MAIN->CLIENT::item-text", (e) => {
  if (e.target !== "mod-list") return;
  if (props.config.wmWants === "hide") {
    wm.show(props.config.wmId);
  }
  if (!wm.active.value) stayOverGame(true);
  showItem(e.clipboard);
});

function showItem(clipboard: string) {
  const parsed = parseClipboard(clipboard);
  item.value = undefined;
  const fail = (reason: "parse_error" | "no_pool") => {
    problem.value = reason;
    poolName.value = "";
  };
  if (parsed.isErr()) {
    fail("parse_error");
    return;
  }
  const name = poolNameOf(parsed.value);
  if (!name || !poolNames.value.includes(name)) {
    fail("no_pool");
    return;
  }
  problem.value = null;
  item.value = parsed.value;
  itemLevel.value = parsed.value.itemLevel ?? HIGHEST_LEVEL;
  poolName.value = name;
}

const rows = computed(() =>
  pool.value
    ? modRowsOf(pool.value, itemLevel.value || HIGHEST_LEVEL, item.value)
    : [],
);

const sections = computed(() => {
  const found = rows.value.filter((row) =>
    matchesSearch(search.value, row.tiers[0].lines, row.tags),
  );
  return [
    {
      id: "prefixes",
      title: t(":prefixes"),
      rows: found.filter((row) => !row.lich && row.side === "prefix"),
    },
    {
      id: "suffixes",
      title: t(":suffixes"),
      rows: found.filter((row) => !row.lich && row.side === "suffix"),
    },
    ...(["prefix", "suffix"] as const).map((side) => ({
      id: `desecrated-${side}`,
      title: t(`:desecrated_${side}`),
      help: t(":desecrated_help"),
      rows: found.filter((row) => row.lich && row.side === side),
    })),
  ].filter((section) => section.rows.length) as Array<{
    id: string;
    title: string;
    help?: string;
    rows: ModRow[];
  }>;
});

const essences = computed(() =>
  item.value
    ? essenceRowsOf(item.value).filter(({ line, essence }) =>
        matchesSearch(search.value, [line, nameOf(essence)]),
      )
    : [],
);

function toggle({ key }: ModRow) {
  const next = new Set(opened.value);
  if (!next.delete(key)) next.add(key);
  opened.value = next;
}

function chanceText(chance?: number) {
  return chance ? percent(chance) : "-";
}
</script>

<style lang="postcss" module>
.tier {
  @apply w-12 shrink-0 text-right;
}
.level {
  @apply w-20 shrink-0 text-right;
}
.chance {
  @apply w-14 shrink-0 text-right;
}
</style>
