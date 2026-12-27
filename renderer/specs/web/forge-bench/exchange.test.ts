import { describe, expect, it, vi } from "vitest";
import { unitPrice } from "@/web/forge-bench/exchange";

const EXALTED_PER_DIVINE = 300;

vi.mock("@/web/background/Prices", () => ({
  usePoeninja: () => ({
    autoCurrency: (divines: number) =>
      divines < 1
        ? { min: divines * EXALTED_PER_DIVINE, currency: "exalted" }
        : { min: divines, currency: "div" },
  }),
}));

describe("unitPrice", () => {
  it.each([
    [0.4 / EXALTED_PER_DIVINE, "0.4 ex (2.5 : 1)"],
    [0.0133 / EXALTED_PER_DIVINE, "0.0133 ex (75.2 : 1)"],
    [7.456 / EXALTED_PER_DIVINE, "7.46 ex"],
    [123.4 / EXALTED_PER_DIVINE, "123 ex"],
    [2.5, "2.5 div"],
    [0, "0 ex"],
  ])("shows enough digits of %d", (divines, text) => {
    expect(unitPrice(divines)).toBe(text);
  });
});
