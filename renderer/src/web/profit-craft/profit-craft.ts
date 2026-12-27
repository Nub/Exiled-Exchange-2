import { shallowRef } from "vue";
import { createGlobalState } from "@vueuse/core";
import { ItemRarity, parseClipboard, ParsedItem } from "@/parser";
import { useLeagues } from "@/web/background/Leagues";
import { usePoeninja } from "@/web/background/Prices";
import { itemName, waitForSpareRequests } from "@/web/batch-price/batch";
import { weakBaseOf, WeakBase } from "./base-rank";
import {
  autoPriceItem,
  ExchangeRates,
  exchangeRates,
  NotePrice,
  PriceQuote,
} from "@/web/price-check/auto-price";
import { marketPriceOf as priceOf } from "../forge-bench/exchange";
import {
  affixesOf,
  chooseMagicTarget,
  chooseTarget,
  CraftTarget,
  keepersOf,
  stateOf,
  TargetGoal,
} from "./goals";
import { ARTIFICER, EXALTED, materialsFor } from "./materials";
import { ModPool, modPoolOf } from "./mod-pools";
import type { CraftRoute, RouteProblem } from "./plan";
import {
  basesFor,
  Exceptional,
  isAsGoodAs,
  RecipeBase,
  RecipeKind,
  whiteBase,
} from "./recipe-bases";
import { findRouteInBackground } from "./route";
import { salePriceOf } from "./solver";
import {
  bestOfSidesFirst,
  bestPairOf,
  magicRungsOf,
  magicSalesOf,
  Rung,
  rungsOf,
  salesOf,
} from "./sales";
import {
  asBase,
  finishedItem,
  NotCraftableReason,
  whyNotCraftable,
} from "./target-item";

/** In divines, for one click and for getting a new base */
const EFFORT = { step: 0.005, base: 0.1 };

// The number changes together with the data that is saved
const RECIPES_KEY = "profit-craft-recipes-2";
interface SavedRecipes {
  league: string;
  recipes: Recipe[];
}

/** Magic items are sold as bases for others to craft on */
export type Strategy = "cheap" | "high_end" | "magic";
type PlannedTarget = CraftTarget & { strategy: Strategy };

export interface CraftPlan {
  strategy: Strategy;
  goals: TargetGoal[];
  /** Goals that the item already has */
  reached: boolean[];
  /** Results that can be sold, their prices are being looked up */
  rungs: Rung[];
  /** Undefined while it's being searched for, null if there is none */
  route?: CraftRoute | null;
  /** Below are averages for one item in divines */
  cost?: number;
  revenue?: number;
  /** After the price of the item itself */
  profit?: number;
}

/** Plan that starts with a white base, to be repeated */
export interface Recipe extends RecipeBase {
  basePrice: number;
  plan: CraftPlan;
}

export interface ItemAdvice {
  name: string;
  state: "working" | "done" | "stopped";
  problem?: NotCraftableReason | "no_rates" | "no_goals" | "parse_error";
  error?: string;
  item?: ParsedItem;
  /** A recipe was picked that needs bases like this */
  exceptional?: Exceptional;
  /** Buyers want better bases */
  weakBase?: WeakBase;
  /** Price of the item as it is now */
  own?: PriceQuote;
  /** In divines, zero if there is nothing to compare the item with */
  ownValue: number;
  /** Price of a new base in divines */
  basePrice: number;
  plans: CraftPlan[];
  selected: number;
  /** The item is on its way to the target chosen before */
  isFollowUp: boolean;
}

export const useProfitCraft = createGlobalState(() => {
  const { queuePricesFetch } = usePoeninja();
  const advice = shallowRef<ItemAdvice | null>(null);
  let controller: AbortController | undefined;
  let isPicked = false;
  let recipeController: AbortController | undefined;
  const recipes = shallowRef<Recipe[]>([]);
  /** Null before the first search */
  const recipesProgress = shallowRef<{ checked: number; total: number } | null>(
    null,
  );
  const recipesError = shallowRef<string>();
  const isSearching = shallowRef(false);

  function stop() {
    controller?.abort();
    if (advice.value?.state === "working") {
      advice.value = { ...advice.value, state: "stopped" };
    }
  }

  function selectPlan(idx: number) {
    if (!advice.value?.plans[idx]) return;
    isPicked = true;
    advice.value = { ...advice.value, selected: idx };
  }

  /** One key press reads one item, everything after it is trade searches */
  async function checkItem(clipboard: string) {
    const previous = advice.value;
    stop();
    const parsed = parseClipboard(clipboard);
    if (parsed.isErr()) {
      advice.value = { ...emptyAdvice(""), problem: "parse_error" };
      return;
    }
    await adviseOn(parsed.value, previous);
  }

  /** Forgets the target and looks for the best ones for the item as it is */
  async function planAnew() {
    const item = advice.value?.item;
    stop();
    if (item) await adviseOn(item, null);
  }

  async function adviseOn(item: ParsedItem, previous: ItemAdvice | null) {
    let current: ItemAdvice = {
      ...emptyAdvice(itemName(item)),
      item,
      weakBase: weakBaseOf(item),
    };
    const problem = whyNotCraftable(item);
    if (problem) {
      // A plan stays for the time when the modifier is revealed
      advice.value = {
        ...(problem === "unrevealed" && previous ? previous : current),
        state: "done",
        problem,
      };
      return;
    }

    controller = new AbortController();
    const { signal } = controller;
    const update = (changes: Partial<ItemAdvice>) => {
      if (signal.aborted) return;
      // The player may have picked another plan in the meantime
      const selected = advice.value?.selected ?? 0;
      current = { ...current, selected, ...changes };
      advice.value = current;
    };

    advice.value = current;
    update({ state: "working", selected: 0 });
    try {
      queuePricesFetch();
      await waitForSpareRequests(signal);
      const pool = await modPoolOf(item);
      signal.throwIfAborted();

      if (!pool) {
        update({ state: "done", problem: "not_gear" });
        return;
      }
      const rates = exchangeRates();
      if (
        !useLeagues().selectedId.value ||
        rates.toDivine("exalted") == null ||
        !priceOf(EXALTED[0].name)
      ) {
        update({ state: "done", problem: "no_rates" });
        return;
      }

      const followed = previous && planToFollow(previous, item);
      if (followed) {
        await followUp(item, pool, previous, followed, update, signal);
      } else {
        await planFrom(item, pool, rates, update, signal);
      }
      update({ state: "done" });
    } catch (e) {
      update({ state: "done", error: (e as Error).message });
    }
  }

  async function planFrom(
    item: ParsedItem,
    pool: ModPool,
    rates: ExchangeRates,
    update: (changes: Partial<ItemAdvice>) => void,
    signal: AbortSignal,
  ) {
    isPicked = false;
    const targets = targetsFor(item, pool);
    if (item.rarity === ItemRarity.Normal) {
      const magic = magicTargetFor(item, pool);
      if (magic.goals.length) targets.push(magic);
    }
    if (!targets.length) {
      update({ problem: "no_goals" });
      return;
    }
    let plans = targets.map(newPlan);
    update({ plans });

    const own = await autoPriceItem(item, { signal, maxSearches: 2 });
    const ownValue = valueOf(own.estimate?.fair, rates) ?? 0;
    update({ own, ownValue });

    const isBase = item.rarity === ItemRarity.Normal;
    const isGoodStart = hasTopModifier(item, pool);
    await waitForSpareRequests(signal);
    const base = isBase
      ? own
      : await autoPriceItem(asBase(item), { signal, maxSearches: 1 });
    const basePrice = priceOfBase(base, rates);
    update({ basePrice });

    for (const [idx, target] of targets.entries()) {
      const rungs = await priceRungs(
        item,
        plans[idx],
        basePrice,
        rates,
        signal,
      );
      const plan = await withRoute({ ...plans[idx], rungs }, item, pool, {
        target,
        basePrice,
        itemPrice: isBase ? basePrice : ownValue,
        signal,
      });
      signal.throwIfAborted();
      plans = plans.with(idx, plan);
      update({
        plans,
        ...(isPicked ? {} : { selected: planToShow(plans, isGoodStart) }),
      });
    }
  }

  function priceOfBase(quote: PriceQuote, rates: ExchangeRates) {
    return (
      valueOf(quote.estimate?.quick, rates) ?? priceOf(EXALTED[0].name)!.value
    );
  }

  /** Trade searches for everything that the plan can end with */
  async function priceRungs(
    item: ParsedItem,
    { strategy, goals, rungs }: CraftPlan,
    basePrice: number,
    rates: ExchangeRates,
    signal: AbortSignal,
  ): Promise<Rung[]> {
    const isMagic = strategy === "magic";
    const withPrice = async (rung: Rung): Promise<Rung> => {
      await waitForSpareRequests(signal);
      const wanted = goals.filter((_, idx) => ((rung.hits >> idx) & 1) === 1);
      const { estimate } = isMagic
        ? await autoPriceItem(finishedItem(item, wanted, ItemRarity.Magic), {
            signal,
            asBase: true,
          })
        : await autoPriceItem(finishedItem(item, wanted), {
            signal,
            maxSearches: 2,
          });
      signal.throwIfAborted();
      return {
        ...rung,
        price: valueOf(estimate?.quick, rates),
        isUncertain: estimate?.confidence === "low",
      };
    };

    let priced = rungs;
    for (const [n, idx] of (isMagic
      ? bestOfSidesFirst(goals)
      : [...rungs.keys()]
    ).entries()) {
      priced = priced.with(idx, await withPrice(rungs[idx]));
      // Buyers don't care for this base, so don't waste searches on the rest
      const isWanted = priced.some(({ price = 0 }) => price > basePrice);
      if (isMagic && n === 1 && !isWanted) return priced;
    }
    const pair = isMagic && bestPairOf(goals, priced);
    return pair ? [...priced, await withPrice(pair)] : priced;
  }

  /** The target is the same, so nothing has to be priced again */
  async function followUp(
    item: ParsedItem,
    pool: ModPool,
    previous: ItemAdvice,
    plan: CraftPlan,
    update: (changes: Partial<ItemAdvice>) => void,
    signal: AbortSignal,
  ) {
    const target: CraftTarget = {
      goals: plan.goals,
      ...stateOf(item, affixesOf(item, pool), plan.goals),
    };
    const next: CraftPlan = {
      ...plan,
      route: undefined,
      reached: reachedBy(target),
    };
    const { own, ownValue, basePrice } = previous;
    update({
      own,
      ownValue,
      basePrice,
      isFollowUp: true,
      plans: [next],
      selected: 0,
    });
    update({
      plans: [
        // What was spent before doesn't matter anymore
        await withRoute(next, item, pool, {
          target,
          basePrice,
          itemPrice: 0,
          signal,
        }),
      ],
    });
  }

  /** Looks for bases to craft on again and again, the best recipe goes first */
  async function findRecipes(kinds: RecipeKind[]) {
    stopRecipes();
    isSearching.value = true;
    recipeController = new AbortController();
    const { signal } = recipeController;
    const jobs = kinds.flatMap((kind) =>
      basesFor(kind).map((base) => ({ kind, base })),
    );
    recipes.value = [];
    recipesError.value = undefined;
    recipesProgress.value = { checked: 0, total: jobs.length };
    try {
      queuePricesFetch();
      for (const [idx, { kind, base }] of jobs.entries()) {
        await waitForSpareRequests(signal);
        signal.throwIfAborted();
        const rates = exchangeRates();
        if (
          !useLeagues().selectedId.value ||
          rates.toDivine("exalted") == null ||
          !priceOf(EXALTED[0].name)
        ) {
          recipesError.value = "no_rates";
          break;
        }
        const found = await recipesFor(base, kind, rates, signal);
        signal.throwIfAborted();
        recipes.value = [...recipes.value, ...found].sort(
          (a, b) => b.plan.profit! - a.plan.profit!,
        );
        recipesProgress.value = { checked: idx + 1, total: jobs.length };
        saveRecipes();
      }
    } catch (e) {
      if (!signal.aborted) recipesError.value = (e as Error).message;
    }
    if (!signal.aborted) isSearching.value = false;
  }

  async function recipesFor(
    base: RecipeBase,
    kind: RecipeKind,
    rates: ExchangeRates,
    signal: AbortSignal,
  ): Promise<Recipe[]> {
    const item = whiteBase(base);
    const pool = item && (await modPoolOf(item));
    if (!pool) return [];

    const quote = await autoPriceItem(item, { signal, asBase: true });
    // Nobody sells it, so there is nothing to repeat
    if (!quote.estimate) return [];
    const basePrice = priceOfBase(quote, rates);
    const targets =
      kind === "rare" ? targetsFor(item, pool) : [magicTargetFor(item, pool)];
    const found: Recipe[] = [];
    for (const target of targets) {
      const plan = newPlan(target);
      const rungs = await priceRungs(item, plan, basePrice, rates, signal);
      if (!rungs.some(({ price }) => price)) continue;
      const planned = await withRoute({ ...plan, rungs }, item, pool, {
        target,
        basePrice,
        itemPrice: basePrice,
        signal,
      });
      if (planned.profit! > 0) {
        found.push({ ...base, basePrice, plan: planned });
      }
    }
    return found;
  }

  /** They are good for hours, while a search takes a while */
  function saveRecipes() {
    const saved: SavedRecipes = {
      league: useLeagues().selectedId.value!,
      recipes: recipes.value,
    };
    localStorage.setItem(RECIPES_KEY, JSON.stringify(saved));
  }

  function loadRecipes() {
    try {
      const saved: SavedRecipes | null = JSON.parse(
        localStorage.getItem(RECIPES_KEY)!,
      );
      if (saved?.league === useLeagues().selectedId.value) {
        recipes.value = saved!.recipes;
      }
    } catch {
      // Saved by another version
    }
  }

  function stopRecipes() {
    recipeController?.abort();
    isSearching.value = false;
  }

  /** Items with this base follow the recipe from now on */
  function selectRecipe({ basePrice, plan, ...base }: Recipe) {
    const item = whiteBase(base)!;
    stop();
    isPicked = true;
    advice.value = {
      ...emptyAdvice(item.info.name),
      item,
      exceptional: base.exceptional,
      ownValue: basePrice,
      basePrice,
      plans: [plan],
    };
  }

  function targetsFor(item: ParsedItem, pool: ModPool): PlannedTarget[] {
    const kept = keepersOf(item, affixesOf(item, pool)).length;
    const most = pool.maxPrefixes + pool.maxSuffixes;
    const targets: PlannedTarget[] = [];
    for (const { strategy, size, depth } of [
      { strategy: "cheap", size: Math.max(4, kept + 1), depth: 3 },
      // Only the two best tiers sell for a lot
      { strategy: "high_end", size: most, depth: 1 },
    ] as const) {
      const target = chooseTarget(item, pool, {
        size: Math.min(size, most),
        depth,
        priceOf,
      });
      const isSame = targets.some(
        ({ goals }) => signatureOf(goals) === signatureOf(target.goals),
      );
      if (target.goals.length && !isSame) targets.push({ ...target, strategy });
    }
    return targets;
  }

  async function withRoute(
    plan: CraftPlan,
    item: ParsedItem,
    pool: ModPool,
    {
      target,
      basePrice,
      itemPrice,
      signal,
    }: {
      target: CraftTarget;
      basePrice: number;
      /** What the player gives up by crafting on it */
      itemPrice: number;
      signal: AbortSignal;
    },
  ): Promise<CraftPlan> {
    const staysMagic = plan.strategy === "magic";
    // Those who buy a base add sockets at the end
    const sockets = staysMagic
      ? 0
      : socketsToAdd(item) * (priceOf(ARTIFICER)?.value ?? 0);
    const sales = (staysMagic ? magicSalesOf : salesOf)(
      plan.goals,
      plan.rungs,
    ).map((price) => Math.max(0, price - sockets));
    const hasPrices = plan.rungs.some(({ price }) => price);
    if (staysMagic && !hasPrices) return { ...plan, route: null };
    const route = await routeTo(item, pool, target, {
      basePrice: hasPrices ? itemPrice : basePrice,
      startValue: itemPrice,
      sales: hasPrices ? sales : undefined,
      staysMagic,
      perfectOrbs:
        plan.strategy === "high_end" &&
        item.rarity === ItemRarity.Magic &&
        hasTopModifier(item, pool),
      signal,
    });
    const revenue = route?.revenue;
    if (hasPrices && !itemPrice && (route?.isLoss || !route?.steps.length)) {
      // It's on the way to the target, and here is where it ends
      const price = salePriceOf({ sales, staysMagic }, target.start);
      return { ...plan, route, cost: 0, revenue: price, profit: price };
    }
    return {
      ...plan,
      route,
      cost: route?.cost,
      revenue,
      profit: revenue == null ? undefined : revenue - route!.cost - itemPrice,
    };
  }

  function routeTo(
    item: ParsedItem,
    pool: ModPool,
    { goals, start, lowest }: CraftTarget,
    {
      signal,
      ...money
    }: Pick<
      RouteProblem,
      "basePrice" | "startValue" | "sales" | "staysMagic" | "perfectOrbs"
    > & {
      signal: AbortSignal;
    },
  ) {
    const names = new Set([
      ...materialsFor(item.category!, item.itemLevel ?? 0),
      ...goals.flatMap(({ greaterEssence, perfectEssence }) =>
        [greaterEssence, perfectEssence].flatMap(
          (source) => source?.materials.map(({ name }) => name) ?? [],
        ),
      ),
    ]);
    const prices: Record<string, number> = {};
    for (const name of names) {
      const price = priceOf(name)?.value;
      // Can't be bought
      if (price) prices[name] = price;
    }
    return findRouteInBackground(
      {
        category: item.category!,
        itemLevel: item.itemLevel ?? 0,
        pool,
        // Parsed modifiers are not needed for this, and can't be sent
        goals: goals.map((goal) => ({ ...goal, affix: undefined })),
        start,
        lowest,
        ...money,
        effort: EFFORT,
        prices,
      },
      signal,
    );
  }

  return {
    advice,
    refreshPrices: queuePricesFetch,
    checkItem,
    planAnew,
    selectPlan,
    stop,
    recipes,
    loadRecipes,
    recipesProgress,
    recipesError,
    isSearching,
    findRecipes,
    stopRecipes,
    selectRecipe,
  };
});

function newPlan(target: PlannedTarget): CraftPlan {
  const { strategy, goals } = target;
  return {
    strategy,
    goals,
    reached: reachedBy(target),
    rungs: strategy === "magic" ? magicRungsOf(goals) : rungsOf(goals),
  };
}

function magicTargetFor(item: ParsedItem, pool: ModPool): PlannedTarget {
  return { ...chooseMagicTarget(item, pool), strategy: "magic" };
}

function reachedBy({ goals, start }: CraftTarget): boolean[] {
  return goals.map((_, idx) => ((start.hits >> idx) & 1) === 1);
}

export function socketsToAdd({ augmentSockets }: ParsedItem): number {
  if (!augmentSockets) return 0;
  return Math.max(0, augmentSockets.normal - augmentSockets.current);
}

function planToFollow(
  { item, plans, selected }: ItemAdvice,
  next: ParsedItem,
): CraftPlan | undefined {
  // Any of the bases of a batch, better ones too
  const isSame = item != null && isAsGoodAs(next, item);
  const plan = plans[selected];
  return isSame && plan?.route !== undefined ? plan : undefined;
}

/** Has one of the two best tiers of something that buyers want */
function hasTopModifier(item: ParsedItem, pool: ModPool): boolean {
  return keepersOf(item, affixesOf(item, pool)).some(({ rank }) => rank <= 1);
}

function planToShow(plans: CraftPlan[], isGoodStart: boolean): number {
  // It would be a waste to finish a good start with cheap modifiers
  const highEnd = plans.findIndex(({ strategy }) => strategy === "high_end");
  if (isGoodStart && (plans[highEnd]?.profit ?? 0) > 0) return highEnd;
  const profits = plans.map(({ profit }) => profit ?? -Infinity);
  return Math.max(0, profits.indexOf(Math.max(...profits)));
}

function signatureOf(goals: TargetGoal[]): string {
  return goals
    .map(({ families, minLevel }) => `${families[0].refs} ${minLevel}`)
    .sort()
    .join();
}

function valueOf(
  note: NotePrice | undefined,
  rates: ExchangeRates,
): number | undefined {
  const rate = note && rates.toDivine(note.currency);
  return rate == null ? undefined : rate * note!.amount;
}

function emptyAdvice(name: string): ItemAdvice {
  return {
    name,
    state: "done",
    ownValue: 0,
    basePrice: 0,
    plans: [],
    selected: 0,
    isFollowUp: false,
  };
}
