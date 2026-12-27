export interface Listing {
  priceAmount: number;
  priceCurrencyId: string;
  accountName: string;
  isMine: boolean;
  isInstantBuyout: boolean;
  /** ISO time when it was listed at this price */
  indexed?: string;
  gone?: boolean;
}

export type NoteCurrency = "exalted" | "chaos" | "divine";

export interface NotePrice {
  amount: number;
  currency: NoteCurrency;
}

export interface PriceEstimate {
  /** Should sell soon, for items that are slow to move */
  quick: NotePrice;
  fair: NotePrice;
  /** When there is no hurry to sell */
  patient: NotePrice;
  confidence: "low" | "medium" | "high";
  /** Sellers the estimate is based on */
  sampleSize: number;
  /** Sellers ignored because their price stands out */
  excluded: number;
}

export interface ExchangeRates {
  /** Value of one unit of the currency in divines, undefined if not known */
  toDivine(currency: string): number | undefined;
  /** Used for prices under a divine */
  coreCurrency: "exalted" | "chaos";
}

// Times cheaper/pricier than the neighbour to call it a gap
const GAP = 1.8;
const MAX_CHEAP_SHARE = 0.4;
const MIN_SELLERS_FOR_OUTLIERS = 3;
// Nobody can buy a bait, but instant buyout this old was seen by enough buyers
const PROVEN_LISTING_MS = 24 * 60 * 60 * 1000;

interface Offer {
  value: number;
  proven: boolean;
}

/**
 * Suggests a price from listings of similar items.
 * Listings are asking prices sorted from the cheapest,
 * so the first ones are where bait and mistakes end up.
 */
export function estimatePrice(
  listings: Listing[],
  rates: ExchangeRates,
  now = Date.now(),
): PriceEstimate | null {
  const priced = listings.filter(
    (listing) => !listing.isMine && !listing.gone && listing.priceAmount > 0,
  );

  const unit = pickUnit(priced, rates);
  if (!unit) return null;

  const offers = onePerSeller(priced, unit.valueOf, now);
  if (!offers.length) return null;

  const kept = withoutOverpriced(withoutTooCheap(offers));
  const values = kept.map((offer) => offer.value);

  return {
    quick: unit.toNote(quantile(values, 0.1)),
    fair: unit.toNote(quantile(values, 0.35)),
    patient: unit.toNote(quantile(values, 0.65)),
    confidence: rateConfidence(values, offers.length - kept.length),
    sampleSize: kept.length,
    excluded: offers.length - kept.length,
  };
}

function rateConfidence(
  values: number[],
  excluded: number,
): PriceEstimate["confidence"] {
  const spread = quantile(values, 0.65) / quantile(values, 0.1);
  if (values.length >= 8 && spread <= 1.6 && excluded <= values.length / 4) {
    return "high";
  }
  return values.length >= 4 && spread <= 3 ? "medium" : "low";
}

/** Scammers and bots relist many items at once, each seller has one vote */
function onePerSeller(
  listings: Listing[],
  valueOf: (listing: Listing) => number | undefined,
  now: number,
): Offer[] {
  const bySeller = new Map<string, Offer[]>();
  for (const listing of listings) {
    const value = valueOf(listing);
    if (value == null) continue;

    const offer = {
      value,
      proven:
        listing.isInstantBuyout &&
        listing.indexed != null &&
        now - Date.parse(listing.indexed) >= PROVEN_LISTING_MS,
    };
    const offers = bySeller.get(listing.accountName);
    if (offers) {
      offers.push(offer);
    } else {
      bySeller.set(listing.accountName, [offer]);
    }
  }

  return Array.from(bySeller.values(), (offers) => {
    offers.sort((a, b) => a.value - b.value);
    return offers[Math.floor((offers.length - 1) / 2)];
  }).sort((a, b) => a.value - b.value);
}

/** Drops the cheapest offers if there is a gap between them and the rest */
function withoutTooCheap(offers: Offer[]): Offer[] {
  if (offers.length < MIN_SELLERS_FOR_OUTLIERS) return offers;

  const maxDropped = Math.floor(offers.length * MAX_CHEAP_SHARE);
  let start = 0;
  for (let i = 1; i <= maxDropped; ++i) {
    // Anyone could have bought it, so the price is real
    if (offers[i - 1].proven) break;
    if (offers[i].value / offers[i - 1].value >= GAP) start = i;
  }
  return offers.slice(start);
}

function withoutOverpriced(offers: Offer[]): Offer[] {
  if (offers.length < MIN_SELLERS_FOR_OUTLIERS) return offers;

  const logs = offers.map((offer) => Math.log(offer.value));
  const median = quantile(logs, 0.5);
  const deviation = quantile(
    logs.map((v) => Math.abs(v - median)).sort((a, b) => a - b),
    0.5,
  );
  const limit = median + Math.max(Math.log(3), 4 * deviation);
  return offers.filter((_, idx) => logs[idx] <= limit);
}

/** Linear interpolation, `sorted` must be ascending and not empty */
function quantile(sorted: number[], q: number): number {
  const pos = (sorted.length - 1) * q;
  const low = sorted[Math.floor(pos)];
  const high = sorted[Math.ceil(pos)];
  return low + (high - low) * (pos - Math.floor(pos));
}

const NOTE_CURRENCIES: NoteCurrency[] = ["exalted", "chaos", "divine"];

function pickUnit(listings: Listing[], rates: ExchangeRates) {
  if (
    rates.toDivine("exalted") != null &&
    listings.some((listing) => rates.toDivine(listing.priceCurrencyId) != null)
  ) {
    return {
      valueOf(listing: Listing) {
        const rate = rates.toDivine(listing.priceCurrencyId);
        return rate != null ? listing.priceAmount * rate : undefined;
      },
      toNote: (divines: number) => divineToNote(divines, rates),
    };
  }

  // No exchange rates, prices are comparable only within the same currency
  const counts = NOTE_CURRENCIES.map((currency) => ({
    currency,
    count: listings.filter((l) => l.priceCurrencyId === currency).length,
  })).sort((a, b) => b.count - a.count);
  if (!counts[0].count) return null;

  const { currency } = counts[0];
  return {
    valueOf: (listing: Listing) =>
      listing.priceCurrencyId === currency ? listing.priceAmount : undefined,
    toNote: (amount: number): NotePrice => ({
      amount: roundAmount(amount),
      currency,
    }),
  };
}

/** Players price in whole amounts, and in divines when it is precise enough */
export function divineToNote(divines: number, rates: ExchangeRates): NotePrice {
  const whole = roundAmount(divines);
  if (divines >= 0.95 && Math.abs(whole - divines) / divines <= 0.1) {
    return { amount: whole, currency: "divine" };
  }

  const coreRate = rates.toDivine(rates.coreCurrency);
  if (coreRate && divines / coreRate >= 1) {
    return {
      amount: roundAmount(divines / coreRate),
      currency: rates.coreCurrency,
    };
  }
  const exaltedRate = rates.toDivine("exalted");
  return exaltedRate
    ? { amount: roundAmount(divines / exaltedRate), currency: "exalted" }
    : { amount: whole, currency: "divine" };
}

/** Two significant digits, at least 1 */
function roundAmount(amount: number): number {
  if (amount < 10) return Math.max(1, Math.round(amount));
  const step = Math.pow(10, Math.floor(Math.log10(amount)) - 1);
  return Math.round(amount / step) * step;
}
