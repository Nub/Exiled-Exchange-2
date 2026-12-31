<template>
  <section class="flex flex-col gap-2">
    <div class="flex items-baseline gap-2">
      <h2 class="mr-auto text-gray-400">{{ t(":guide_title") }}</h2>
      <button v-if="isWorking" :class="$style.btn" @click="stop">
        <i class="fas fa-stop"></i> {{ t(":stop") }}
      </button>
      <button
        v-else-if="advice?.item"
        :class="$style.btn"
        :title="t(':new_plan_help')"
        @click="planAnew"
      >
        <i class="fas fa-redo"></i> {{ t(":new_plan") }}
      </button>
    </div>
    <div v-if="!advice" class="text-gray-500">
      {{ t(":guide_hint", [hotkeyText]) }}
    </div>
    <template v-else>
      <div class="flex gap-2">
        <span class="truncate">{{ advice.name }}</span>
        <span v-if="advice.exceptional" class="text-gray-400">{{
          t(`:exceptional_${advice.exceptional}`)
        }}</span>
        <span v-if="advice.own" class="ml-auto whitespace-nowrap text-gray-400">
          {{ t(":own_value") }}:
          {{
            advice.own.estimate
              ? noteText(advice.own.estimate.fair)
              : t(":unknown")
          }}
        </span>
      </div>
      <div v-if="advice.problem" class="text-orange-400">
        {{ t(`:problem_${advice.problem}`) }}
      </div>
      <div v-if="advice.error" class="rounded bg-orange-800 px-1">
        {{ advice.error }}
      </div>
      <div v-if="weakBaseText" class="text-orange-400" data-qa="weak-base">
        {{ weakBaseText }}
      </div>
      <div v-if="advice.isFollowUp" class="text-sm text-gray-500">
        {{ t(":follow_up") }}
      </div>

      <div v-if="advice.state === 'stopped'" class="text-gray-500">
        {{ t(":stopped") }}
      </div>

      <table v-if="advice.plans.length" class="w-full table-fixed">
        <thead class="text-left text-gray-500">
          <tr>
            <th class="font-normal">{{ t(":target") }}</th>
            <th class="w-24 font-normal">{{ t(":average_cost") }}</th>
            <th class="w-24 font-normal">{{ t(":sells_for") }}</th>
            <th class="w-24 font-normal">{{ t(":profit") }}</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="(plan, idx) in advice.plans"
            :key="idx"
            class="cursor-pointer border-t border-gray-700 hover:bg-gray-700"
            :class="{ 'bg-gray-800': idx === advice.selected }"
            data-qa="plan"
            @click="selectPlan(idx)"
          >
            <td class="px-1">
              {{ t(`:target_${plan.strategy}`, [plan.goals.length]) }}
            </td>
            <td v-if="plan.route === null" colspan="3" class="text-gray-500">
              {{ t(":no_route") }}
            </td>
            <template v-else>
              <td>{{ plan.cost != null ? money(plan.cost) : "…" }}</td>
              <td
                :class="{ 'text-orange-400': isUncertain(plan) }"
                :title="isUncertain(plan) ? t(':low_confidence') : undefined"
              >
                {{
                  plan.revenue != null
                    ? money(plan.revenue)
                    : plan.route
                      ? t(":unknown")
                      : "…"
                }}
              </td>
              <td v-if="plan.profit != null" :class="profitClass(plan.profit)">
                {{ money(plan.profit) }}
              </td>
              <td v-else>{{ plan.route ? "?" : "…" }}</td>
            </template>
          </tr>
        </tbody>
      </table>

      <template v-if="plan">
        <div v-if="verdict" data-qa="verdict">{{ verdict }}</div>
        <div v-if="plan.route?.startsOver" class="text-orange-400">
          {{ t(":starts_over") }}
          <span v-if="Number.isFinite(plan.route.costToKeep)">{{
            t(":cost_to_keep", [money(plan.route.costToKeep)])
          }}</span>
        </div>
        <div>
          <div class="text-gray-400">
            {{ t(plan.strategy === "magic" ? ":target_any" : ":target_mods") }}
          </div>
          <ul class="leading-tight">
            <li v-for="(goal, idx) in plan.goals" :key="idx" class="flex gap-2">
              <i
                class="fa-fw pt-0.5"
                :class="
                  plan.reached[idx]
                    ? 'fas fa-check text-green-400'
                    : 'far fa-circle text-gray-600'
                "
              ></i>
              <span :class="{ 'text-gray-500': plan.reached[idx] }">{{
                goalText(goal)
              }}</span>
            </li>
          </ul>
        </div>

        <div v-if="isWorking && plan.route === undefined" class="text-gray-500">
          {{ t(":planning") }}
        </div>
        <template v-if="plan.route">
          <ol v-if="!isStopped" class="flex flex-col gap-1" data-qa="steps">
            <template v-for="(step, idx) in plan.route.steps" :key="idx">
              <li v-if="idx < 2" class="text-gray-400">
                {{ idx === 0 ? t(":do_now") : t(":after") }}
              </li>
              <li
                class="flex gap-2 rounded px-1"
                :class="idx === 0 ? 'bg-gray-700 py-1' : ''"
              >
                <span class="w-4 shrink-0 text-right text-gray-500">{{
                  idx + 1
                }}</span>
                <div class="min-w-0 flex-1">
                  <div>{{ actionText(step) }}</div>
                  <div
                    v-if="step.action.kind !== 'restart'"
                    class="text-sm text-gray-400"
                  >
                    {{ `${chanceText(step)}. ` }}
                    <span v-if="step.onMiss">{{ `${missText(step)} ` }}</span>
                    <span v-if="step.risk >= 0.005" class="text-orange-400">
                      {{ t(":risk", [percent(step.risk)]) }}
                    </span>
                  </div>
                  <div
                    v-if="idx === 0 && otherOrbText"
                    class="text-sm text-gray-400"
                    data-qa="other-orb"
                  >
                    {{ otherOrbText }}
                  </div>
                </div>
                <span class="whitespace-nowrap text-gray-500">{{
                  money(step.cost)
                }}</span>
              </li>
            </template>
          </ol>
          <div
            v-if="plan.route.steps.length && !isStopped"
            class="text-sm text-gray-400"
          >
            {{ t(":check_again", [hotkeyText]) }}
          </div>

          <div v-if="plan.revenue != null && !isStopped">
            <div class="text-gray-400">{{ t(":results") }}</div>
            <ul :class="$style.list" data-qa="results">
              <li v-for="line in results" :key="line">{{ line }}</li>
            </ul>
            <div v-if="!advice.isFollowUp">
              {{
                t(":batch_budget", [
                  BATCH_SIZE,
                  money(plan.route.batchBudget),
                  percent(plan.route.chanceOfProfit),
                ])
              }}
            </div>
          </div>
          <div v-if="!isStopped || plan.profit">
            <div class="text-gray-400">{{ t(":finish") }}</div>
            <ul :class="$style.list">
              <li v-for="line in finishing" :key="line">{{ line }}</li>
            </ul>
          </div>
          <template v-if="plan.route.steps.length && !isStopped">
            <details>
              <summary class="cursor-pointer text-gray-400">
                {{ t(":shopping") }}
              </summary>
              <ul :class="$style.list">
                <li v-if="plan.route.bases >= 0.1">
                  {{ t(":shopping_bases", [countText(plan.route.bases)]) }}
                </li>
                <li v-for="{ name, count } in shopping" :key="name">
                  {{ countText(count) }} × {{ nameOf(name) }}
                </li>
              </ul>
            </details>
            <div class="text-sm text-gray-500">{{ t(":odds_note") }}</div>
          </template>
        </template>
      </template>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { useI18nNs } from "@/web/i18n";
import { rollsOf, TargetGoal } from "./goals.js";
import { ARTIFICER, qualityCurrencyFor } from "./materials.js";
import { BATCH_SIZE, PlanStep } from "./plan.js";
import type { CraftKind, Material } from "./solver.js";
import { money, nameOf, noteText, percent } from "./format.js";
import { CraftPlan, socketsToAdd, useProfitCraft } from "./profit-craft.js";
import { acceptedTier, statText } from "./target-item.js";

const props = defineProps<{
  hotkey: string | null;
}>();

const { t } = useI18nNs("profit_craft");
const { advice, planAnew, selectPlan, stop } = useProfitCraft();

const REMOVES: CraftKind[] = ["annul", "annul-desecrated"];

const hotkeyText = computed(() => props.hotkey ?? t(":no_hotkey"));
const isWorking = computed(() => advice.value?.state === "working");
const plan = computed<CraftPlan | undefined>(
  () => advice.value?.plans[advice.value.selected],
);

/** Following a recipe, and it says that this item is not worth more work */
const isStopped = computed(
  () =>
    advice.value!.isFollowUp &&
    plan.value?.route != null &&
    (plan.value.route.isLoss || !plan.value.route.steps.length),
);

const weakBaseText = computed(() => {
  const { weakBase, item } = advice.value!;
  if (!weakBase) return undefined;
  const { behind, better } = weakBase;
  return t(":weak_base", [
    item!.info.name,
    percent(behind),
    ...better.map(nameOf),
  ]);
});

const otherOrbText = computed(() => {
  const other = plan.value?.route?.otherOrb;
  if (!other) return undefined;
  const { name, cost, chance, gain } = other;
  return gain > 0
    ? t(":cheaper_orb", [nameOf(name), money(cost), money(gain)])
    : t(":better_orb", [
        nameOf(name),
        money(cost),
        percent(chance),
        money(-gain),
      ]);
});

const verdict = computed(() => {
  if (!plan.value?.route) return undefined;
  const { route, profit } = plan.value;
  if (isStopped.value) {
    return profit ? t(":verdict_sell", [money(profit)]) : t(":verdict_drop");
  }
  if (!route.steps.length && !route.isLoss) return t(":verdict_done");
  if (profit == null) return t(":verdict_unknown");
  if (advice.value!.isFollowUp) return t(":verdict_go_on", [money(profit)]);
  return profit > 0
    ? t(":verdict_profit", [money(profit)])
    : t(":verdict_loss", [money(-profit)]);
});

const results = computed(() => {
  const { route, goals, strategy } = plan.value!;
  if (strategy === "magic") {
    return route!.results.map(({ chance, count, price }) =>
      price > 0
        ? t(":result_magic", [percent(chance), money(price), count])
        : t(":result_dropped", [percent(chance)]),
    );
  }
  return route!.results.map(({ chance, count, price }) =>
    price > 0
      ? t(":result_sold", [percent(chance), money(price), count, goals.length])
      : t(":result_dropped", [percent(chance)]),
  );
});

const shopping = computed(() =>
  plan.value!.route!.shopping.filter(({ count }) => count >= 0.1),
);

const finishing = computed(() => {
  const { item } = advice.value!;
  if (plan.value!.strategy === "magic") return [t(":finish_magic")];
  const lines: string[] = [];
  if ((item!.quality ?? 0) < 20) {
    const currency = qualityCurrencyFor(item!.category!);
    lines.push(
      currency
        ? t(":finish_quality", [nameOf(currency)])
        : t(":finish_catalyst"),
    );
  }
  const sockets = socketsToAdd(item!);
  if (sockets) {
    lines.push(
      t(":finish_sockets", [materialText({ name: ARTIFICER, count: sockets })]),
    );
  }
  lines.push(t(":finish_divine"), t(":finish_vaal"));
  return lines;
});

function goalText(goal: TargetGoal): string {
  const orBetter = (min: number) => t(":or_better", [min]);
  if (goal.shared) {
    const [family] = goal.families;
    const [[min]] = rollsOf(family, acceptedTier(goal, family), 0);
    return t(":any_resistance", [min]);
  }
  return goal.families
    .map((family) => {
      const tier = acceptedTier(goal, family);
      return family.refs
        .map((statRef, idx) =>
          statText(
            statRef,
            rollsOf(family, tier, idx),
            orBetter,
            family.negated?.[idx],
          ),
        )
        .join(", ");
    })
    .join(t(":or"));
}

/** The full list is above the steps */
function shortGoalText(goal: TargetGoal): string {
  return goal.source === "desecrated" && goal.families.length > 1
    ? t(":wanted_desecrated")
    : goalText(goal);
}

function materialText({ name, count }: Material) {
  return count === 1 ? nameOf(name) : `${count} × ${nameOf(name)}`;
}

function actionText({ action, cost }: PlanStep): string {
  if (action.kind === "restart") {
    return t(":step_restart", [advice.value!.item!.itemLevel, money(cost)]);
  }
  const isOmen = ({ name }: Material) => name.startsWith("Omen ");
  const join = (some: Material[]) => some.map(materialText).join(" + ");
  const omens = join(action.materials.filter(isOmen));
  const others = action.materials.filter((material) => !isOmen(material));

  switch (action.kind) {
    case "reforge":
      return t(":step_reforge", [join(others)]);
    case "exalt-catalyst":
      return t(":step_catalyst", [
        materialText(others[0]),
        omens,
        materialText(others[1]),
      ]);
    case "desecrate":
      return omens
        ? t(":step_desecrate_omen", [omens, join(others)])
        : t(":step_desecrate", [join(others)]);
    default:
      return omens
        ? t(":step_use_omen", [omens, join(others)])
        : t(":step_use", [join(others)]);
  }
}

function chanceText({ action, chance, hopeFor, fillsSlot }: PlanStep): string {
  const odds = percent(chance);
  const isSure = chance > 0.995;
  if (REMOVES.includes(action.kind)) {
    return isSure ? t(":sure_removed") : t(":chance_removed", [odds]);
  }
  if (action.kind === "fracture") return t(":chance_fractured", [odds]);

  const names = new Set(
    hopeFor.map((idx) => shortGoalText(plan.value!.goals[idx])),
  );
  const goals =
    plan.value!.strategy === "magic" && names.size > 1
      ? t(":wanted_any")
      : [...names].join(t(":or"));
  if (!goals) return isSure ? t(":sure_slot") : t(":chance_slot", [odds]);
  if (fillsSlot) {
    return isSure ? t(":sure_slot") : t(":chance_goal_or_slot", [odds, goals]);
  }
  return isSure ? t(":sure_goal", [goals]) : t(":chance_for", [odds, goals]);
}

function missText({ action, onMiss }: PlanStep): string {
  const next =
    onMiss!.kind === action.kind ? t(":miss_same") : t(`:miss_${onMiss!.kind}`);
  return t(":miss", [next]);
}

function countText(count: number) {
  return count < 10 ? count.toFixed(1).replace(/\.0$/, "") : Math.round(count);
}

function profitClass(profit: number) {
  return profit > 0 ? "text-green-400" : "text-red-400";
}

function isUncertain({ rungs }: CraftPlan) {
  return rungs.some(({ isUncertain }) => isUncertain);
}
</script>

<style lang="postcss" module>
.btn {
  @apply whitespace-nowrap rounded bg-gray-800 px-2 py-1 leading-none;

  &:hover {
    @apply bg-gray-700;
  }
}

.list {
  @apply list-disc pl-6 text-gray-300;
}
</style>
