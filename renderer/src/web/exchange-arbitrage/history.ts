import { shallowRef, watch } from "vue";
import { createGlobalState } from "@vueuse/core";
import { Host } from "@/web/background/IPC";
import { useLeagues } from "@/web/background/Leagues";
import { Digest, HourMarket, readMarket } from "./digest";

const HOUR = 60 * 60;
const HOURS_BACK = 6;
// One more, because an hour is published a few minutes after it ends
const HOURS_TO_ASK = HOURS_BACK + 1;

export interface MarketHour {
  /** Unix time in seconds */
  startsAt: number;
  market: HourMarket;
}

export const useExchangeHistory = createGlobalState(() => {
  const leagues = useLeagues();
  /** Newest first */
  const hours = shallowRef<MarketHour[]>([]);
  const isLoading = shallowRef(false);
  const error = shallowRef<string>();
  let controller: AbortController | undefined;

  async function fetchHour(
    startsAt: number,
    league: string,
    signal: AbortSignal,
  ): Promise<MarketHour | undefined> {
    const response = await Host.proxy(
      `web.poecdn.com/api/currency-exchange/poe2/${startsAt}`,
      { signal },
    );
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const digest = (await response.json()) as Digest;
    // Points at itself while the hour isn't published
    if (digest.next_change_id <= startsAt) return undefined;
    return { startsAt, market: readMarket(digest, league) };
  }

  async function load() {
    const league = leagues.selected.value;
    if (isLoading.value || !league?.isPopular || league.realm !== "pc-ggg") {
      return;
    }
    const current = Math.floor(Date.now() / 1000 / HOUR) * HOUR;
    const wanted = Array.from(
      { length: HOURS_TO_ASK },
      (_, idx) => current - (idx + 1) * HOUR,
    );
    const known = new Map(hours.value.map((hour) => [hour.startsAt, hour]));
    if (known.has(wanted[0])) return;

    controller = new AbortController();
    const { signal } = controller;
    isLoading.value = true;
    error.value = undefined;
    try {
      const loaded: MarketHour[] = [];
      // One at a time, every hour is a few megabytes
      for (const startsAt of wanted) {
        if (loaded.length === HOURS_BACK) break;
        const hour =
          known.get(startsAt) ?? (await fetchHour(startsAt, league.id, signal));
        if (hour) loaded.push(hour);
      }
      if (!signal.aborted) hours.value = loaded;
    } catch (e) {
      if (!signal.aborted) error.value = (e as Error).message;
    } finally {
      if (!signal.aborted) isLoading.value = false;
    }
  }

  watch(leagues.selectedId, () => {
    controller?.abort();
    isLoading.value = false;
    hours.value = [];
  });

  return { hours, isLoading, error, load };
});
