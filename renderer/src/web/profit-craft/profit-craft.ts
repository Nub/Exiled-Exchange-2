import { computed, shallowRef } from "vue";
import { createGlobalState } from "@vueuse/core";
import { ItemRarity, parseClipboard, ParsedItem } from "@/parser";
import { AppConfig } from "@/web/Config";
import { useLeagues } from "@/web/background/Leagues";
import { usePoeninja } from "@/web/background/Prices";
import { itemName, waitForSpareRequests } from "@/web/batch-price/batch";
import {
  autoPriceItem,
  ExchangeRates,
  exchangeRates,
  NotePrice,
  PriceQuote,
} from "@/web/price-check/auto-price";
import { findBenchCrafts, MarketPrice } from "./bench";
import {
  affixesOf,
  chooseTarget,
  CraftTarget,
  keepersOf,
  stateOf,
  TargetGoal,
} from "./goals";
import { ARTIFICER, EXALTED, materialsFor } from "./materials";
import { ModPool, modPoolOf } from "./mod-pools";
import type { CraftRoute } from "./plan";
import { findRouteInBackground } from "./route";
import {
  asBase,
  finishedItem,
  NotCraftableReason,
  whyNotCraftable,
} from "./target-item";
import type { ProfitCraftWidget } from "./widget";

export interface CraftPlan {
  goals: TargetGoal[];
  /** Goals that the item already has */
  reached: boolean[];
  /** Undefined while it's being searched for, null if there is none */
  route?: CraftRoute | null;
  /** Price of the finished item */
  quote?: PriceQuote;
  /** Below are in divines. Sockets are included in the cost. */
  cost?: number;
  revenue?: number;
  profit?: number;
}

export interface ItemAdvice {
  name: string;
  state: "working" | "done" | "stopped";
  problem?: NotCraftableReason | "no_rates" | "no_goals" | "parse_error";
  error?: string;
  item?: ParsedItem;
  /** Price of the item as it is now */
  own?: PriceQuote;
  /** In divines, zero if there is nothing to compare the item with */
  ownValue: number;
  /** Price of a new base in divines */
  basePrice: number;
  /** From modest to ambitious */
  plans: CraftPlan[];
  selected: number;
  /** The item is on its way to the target chosen before */
  isFollowUp: boolean;
}

export const useProfitCraft = createGlobalState(() => {
  const { findPriceByQuery, pricesUpdatedAt, queuePricesFetch } = usePoeninja();
  const advice = shallowRef<ItemAdvice | null>(null);
  let controller: AbortController | undefined;
  let isPicked = false;

  function priceOf(refName: string): MarketPrice | undefined {
    const entry = findPriceByQuery({ ns: "ITEM", name: refName });
    if (!entry) return undefined;
    return {
      value: entry.primaryValue,
      volume:
        "volumePrimaryValue" in entry ? entry.volumePrimaryValue : undefined,
    };
  }

  const benchCrafts = computed(() => {
    // The price database itself is not reactive
    if (!pricesUpdatedAt.value) return [];
    const { minMargin } = AppConfig<ProfitCraftWidget>("profit-craft")!;
    return findBenchCrafts(priceOf, minMargin / 100);
  });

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
    let current: ItemAdvice = { ...emptyAdvice(itemName(item)), item };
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
    if (!targets.length) {
      update({ problem: "no_goals" });
      return;
    }
    let plans = targets.map(({ goals, start }): CraftPlan => ({
      goals,
      reached: goals.map((_, idx) => ((start.hits >> idx) & 1) === 1),
    }));
    update({ plans });

    const own = await autoPriceItem(item, { signal, maxSearches: 2 });
    const ownValue = valueOf(own.estimate?.fair, rates) ?? 0;
    update({ own, ownValue });

    const isBase = item.rarity === ItemRarity.Normal;
    await waitForSpareRequests(signal);
    const base = isBase
      ? own
      : await autoPriceItem(asBase(item), { signal, maxSearches: 1 });
    const basePrice =
      valueOf(base.estimate?.quick, rates) ?? priceOf(EXALTED[0].name)!.value;
    update({ basePrice });

    for (const [idx, target] of targets.entries()) {
      const [route, quote] = await Promise.all([
        routeTo(item, pool, target, basePrice, signal),
        priceFinished(item, target.goals, signal),
      ]);
      signal.throwIfAborted();
      const plan = withMoney(
        {
          ...plans[idx],
          route,
          quote,
          revenue: valueOf(quote.estimate?.quick, rates),
        },
        item,
        ownValue,
      );
      plans = plans.with(idx, plan);
      update({
        plans,
        ...(isPicked ? {} : { selected: mostProfitable(plans) }),
      });
    }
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
    const { start, lowest } = stateOf(item, affixesOf(item, pool), plan.goals);
    const next: CraftPlan = {
      ...plan,
      route: undefined,
      reached: plan.goals.map((_, idx) => ((start.hits >> idx) & 1) === 1),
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
    const route = await routeTo(
      item,
      pool,
      { goals: plan.goals, start, lowest },
      basePrice,
      signal,
    );
    update({ plans: [withMoney({ ...next, route }, item, ownValue)] });
  }

  function targetsFor(item: ParsedItem, pool: ModPool): CraftTarget[] {
    const kept = keepersOf(item, affixesOf(item, pool)).length;
    const most = pool.maxPrefixes + pool.maxSuffixes;
    const targets: CraftTarget[] = [];
    for (const { size, depth } of [
      { size: Math.max(3, kept + 1), depth: 3 },
      { size: Math.max(4, kept + 2), depth: 2 },
      { size: most, depth: 2 },
    ]) {
      const target = chooseTarget(item, pool, {
        size: Math.min(size, most),
        depth,
        priceOf,
      });
      const isSame = targets.some(
        ({ goals }) => signatureOf(goals) === signatureOf(target.goals),
      );
      if (target.goals.length && !isSame) targets.push(target);
    }
    return targets;
  }

  function routeTo(
    item: ParsedItem,
    pool: ModPool,
    { goals, start, lowest }: CraftTarget,
    basePrice: number,
    signal: AbortSignal,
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
        basePrice,
        prices,
      },
      signal,
    );
  }

  function withMoney(
    plan: CraftPlan,
    item: ParsedItem,
    ownValue: number,
  ): CraftPlan {
    if (!plan.route) return { ...plan, cost: undefined, profit: undefined };
    const cost =
      plan.route.cost + socketsToAdd(item) * (priceOf(ARTIFICER)?.value ?? 0);
    // The item can be sold if the craft doesn't use it
    const lost = plan.route.startsOver ? 0 : ownValue;
    return {
      ...plan,
      cost,
      profit: plan.revenue == null ? undefined : plan.revenue - cost - lost,
    };
  }

  return {
    advice,
    benchCrafts,
    pricesUpdatedAt,
    refreshPrices: queuePricesFetch,
    checkItem,
    planAnew,
    selectPlan,
    stop,
  };
});

async function priceFinished(
  item: ParsedItem,
  goals: TargetGoal[],
  signal: AbortSignal,
) {
  await waitForSpareRequests(signal);
  return autoPriceItem(finishedItem(item, goals), { signal, maxSearches: 2 });
}

export function socketsToAdd({ augmentSockets }: ParsedItem): number {
  if (!augmentSockets) return 0;
  return Math.max(0, augmentSockets.normal - augmentSockets.current);
}

function planToFollow(
  { item, plans, selected }: ItemAdvice,
  next: ParsedItem,
): CraftPlan | undefined {
  const isSame =
    item?.info.refName === next.info.refName &&
    item.itemLevel === next.itemLevel;
  const plan = plans[selected];
  return isSame && plan?.quote ? plan : undefined;
}

function mostProfitable(plans: CraftPlan[]): number {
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
