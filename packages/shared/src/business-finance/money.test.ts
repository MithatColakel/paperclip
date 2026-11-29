import { describe, expect, it } from "vitest";
import {
  changePercent, compareDecimal, majorToCents, multiplyCentsByRate, percent, ratio, roundCentsTo, roundDiv,
  scaleCents, sumCents,
} from "../business-finance.js";
import { usd } from "./test-fixtures.js";

describe("business finance money helpers", () => {
  it("roundDiv rounds half away from zero", () => {
    expect(roundDiv(5n, 2n)).toBe(3n);
    expect(roundDiv(-5n, 2n)).toBe(-3n);
    expect(roundDiv(4n, 2n)).toBe(2n);
    expect(roundDiv(1n, 3n)).toBe(0n);
    expect(roundDiv(2n, 3n)).toBe(1n);
    expect(roundDiv(5n, -2n)).toBe(-3n);
    expect(roundDiv(-5n, -2n)).toBe(3n);
    expect(() => roundDiv(1n, 0n)).toThrow("Division by zero");
  });

  it("majorToCents converts major units and refuses anything else", () => {
    expect(majorToCents("44.10")).toBe("4410.0000000");
    expect(majorToCents("1000")).toBe("100000.0000000");
    expect(majorToCents("0.000001")).toBe("0.0001000");
    expect(majorToCents("999999999999.999999")).toBe("99999999999999.9999000");
    for (const bad of ["-1", "1e3", "1.1234567", "", " 1", "1,5", "1234567890123"]) expect(() => majorToCents(bad)).toThrow();
  });

  it("multiplyCentsByRate converts with one rounding", () => {
    expect(multiplyCentsByRate("100000", "0.029")).toBe("2900.0000000");
    expect(multiplyCentsByRate("4410.0000000", "1")).toBe("4410.0000000");
    expect(multiplyCentsByRate("-240000", "0.03125")).toBe("-7500.0000000");
    expect(multiplyCentsByRate("0.0000001", "0.5")).toBe("0.0000001");
    expect(multiplyCentsByRate("-0.0000001", "0.5")).toBe("-0.0000001");
    expect(multiplyCentsByRate("1", "0.00000000005")).toBe("0.0000000");
    for (const bad of ["0.1234567890123", "-1", "abc", "1e2"]) expect(() => multiplyCentsByRate("100", bad)).toThrow();
  });

  it("scaleCents, ratio, percent and changePercent stay exact", () => {
    expect(scaleCents("107333.3333334", 3n, 7n)).toBe("46000.0000000");
    expect(ratio(usd(9240), usd(7150))).toBe("1.2923");
    expect(ratio("1", "0")).toBeNull();
    expect(ratio(usd(3260), usd(410), 2)).toBe("7.95");
    expect(ratio("-1", "3")).toBe("-0.3333");
    expect(() => ratio("1", "2", 13)).toThrow();
    expect(percent(usd(9240), usd(24980))).toBe("37");
    expect(percent(12, 1000, 1)).toBe("1.2");
    expect(percent(446, 1040)).toBe("43");
    expect(percent(-820, 3180)).toBe("-26");
    expect(percent(1, 0)).toBeNull();
    expect(changePercent(usd(26110), usd(23500))).toBe("11");
    expect(changePercent(usd(-500), usd(-1000))).toBe("50");
    expect(changePercent(usd(5), 0)).toBeNull();
  });

  it("compareDecimal compares decimal strings exactly", () => {
    expect(compareDecimal("1.0", "1.0000")).toBe(0);
    expect(compareDecimal("0.8", "0.80001")).toBe(-1);
    expect(compareDecimal("10", "9.9999")).toBe(1);
    expect(compareDecimal("-0.5", "-0.4")).toBe(-1);
    expect(compareDecimal("0.000000000001", "0")).toBe(1);
    expect(() => compareDecimal("abc", "1")).toThrow();
  });

  it("sumCents and roundCentsTo", () => {
    expect(sumCents(["1", "2.5", 3])).toBe("6.5000000");
    expect(sumCents([])).toBe("0.0000000");
    expect(roundCentsTo(usd(2565), "hundred_dollars")).toBe(usd(2600));
    expect(roundCentsTo(usd("2549.99"), "hundred_dollars")).toBe(usd(2500));
    expect(roundCentsTo(usd("-0.50"), "dollar")).toBe("-100.0000000");
    expect(roundCentsTo("1234.5000000", "cent")).toBe("1235.0000000");
  });
});
