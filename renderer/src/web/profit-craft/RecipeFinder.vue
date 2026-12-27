<template>
  <section class="border-t border-gray-600 pt-2">
    <div class="flex items-baseline gap-2">
      <h2 class="mr-auto text-gray-400">{{ t(":recipes_title") }}</h2>
      <span v-if="isSearching" class="text-sm text-gray-500">{{
        t(":recipes_progress", [
          recipesProgress?.checked,
          recipesProgress?.total,
        ])
      }}</span>
      <button v-if="isSearching" :class="$style.btn" @click="stopRecipes">
        <i class="fas fa-stop"></i> {{ t(":stop") }}
      </button>
      <button v-else :class="$style.btn" @click="findRecipes(kinds)">
        <i class="fas fa-search"></i> {{ t(":recipes_find") }}
      </button>
    </div>
    <div class="flex gap-1 py-1">
      <button
        v-for="kind in RECIPE_KINDS"
        :key="kind"
        :class="[$style.btn, { [$style.off]: !kinds.includes(kind) }]"
        :disabled="isSearching"
        :title="t(`:recipes_${kind}_help`)"
        @click="toggle(kind)"
      >
        {{ t(`:recipes_${kind}`) }}
      </button>
    </div>
    <div v-if="recipesError" class="text-orange-400">
      {{ recipesError === "no_rates" ? t(":problem_no_rates") : recipesError }}
    </div>
    <div v-if="recipes.length" class="text-sm text-gray-500">
      {{ t(":recipes_use") }}
    </div>
    <div v-else class="text-sm text-gray-500">
      {{
        !recipesProgress || isSearching
          ? t(":recipes_hint")
          : t(":recipes_none")
      }}
    </div>
    <table v-if="recipes.length" class="w-full table-fixed">
      <thead class="text-left text-gray-500">
        <tr>
          <th class="font-normal">{{ t(":recipes_base") }}</th>
          <th class="w-20 font-normal">{{ t(":recipes_base_price") }}</th>
          <th class="w-20 font-normal">{{ t(":cost") }}</th>
          <th class="w-20 font-normal">{{ t(":profit") }}</th>
          <th class="w-24 font-normal" :title="t(':batch_odds_help')">
            {{ t(":batch_odds", [BATCH_SIZE]) }}
          </th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="recipe in recipes"
          :key="`${recipe.refName} ${recipe.exceptional} ${recipe.plan.strategy}`"
          class="cursor-pointer border-t border-gray-700 hover:bg-gray-700"
          data-qa="recipe"
          @click="selectRecipe(recipe)"
        >
          <td class="truncate">
            {{ nameOf(recipe.refName) }}
            <span class="text-sm text-gray-500">{{ kindText(recipe) }}</span>
          </td>
          <td>{{ money(recipe.basePrice) }}</td>
          <td>{{ money(recipe.plan.cost!) }}</td>
          <td class="text-green-400">{{ money(recipe.plan.profit!) }}</td>
          <td>{{ percent(recipe.plan.route!.chanceOfProfit) }}</td>
        </tr>
      </tbody>
    </table>
  </section>
</template>

<script setup lang="ts">
import { shallowRef, watch } from "vue";
import { useLeagues } from "@/web/background/Leagues";
import { useI18nNs } from "@/web/i18n";
import { money, nameOf, percent } from "./format.js";
import { BATCH_SIZE } from "./plan.js";
import { Recipe, useProfitCraft } from "./profit-craft.js";
import { RECIPE_KINDS, RecipeKind } from "./recipe-bases.js";

const { t } = useI18nNs("profit_craft");
const {
  recipes,
  recipesProgress,
  recipesError,
  isSearching,
  findRecipes,
  stopRecipes,
  selectRecipe,
  loadRecipes,
} = useProfitCraft();

const kinds = shallowRef<RecipeKind[]>(RECIPE_KINDS);
function toggle(kind: RecipeKind) {
  const isOn = kinds.value.includes(kind);
  // Something has to be searched for
  if (isOn && kinds.value.length === 1) return;
  kinds.value = RECIPE_KINDS.filter(
    (other) => (other === kind) !== kinds.value.includes(other),
  );
}

function kindText({ exceptional, plan: { strategy } }: Recipe) {
  const text = t(`:strategy_${strategy}`);
  return exceptional ? `${text}, ${t(`:exceptional_${exceptional}`)}` : text;
}

watch(
  useLeagues().selectedId,
  () => {
    if (!recipesProgress.value) loadRecipes();
  },
  { immediate: true },
);
</script>

<style lang="postcss" module>
.btn {
  @apply whitespace-nowrap rounded bg-gray-800 px-2 py-1 leading-none;

  &:hover {
    @apply bg-gray-700;
  }
}

.off {
  @apply bg-transparent text-gray-500;
}
</style>
