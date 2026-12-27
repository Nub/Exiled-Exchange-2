import FEES from "./gold-fees.json";

/**
 * Gold paid for every unit received, whatever is given for it. Collected from
 * poe2db, which has it from the game files. The rest is not known.
 */
export const GOLD_FEES: Partial<Record<string, number>> = FEES;
