import { describe, expect, it } from "vitest";
import {
  computeSubscriberMovement, formatCount, formatPercent, type BusinessSubscriberLoss,
} from "../business-finance.js";
import { AS_OF, EXPIRED, GAINED, ID_1, MONTH, PRODUCT_A, PRODUCT_B, PROJECTS, SNAPSHOTS, TR } from "./test-fixtures.js";

describe("computeSubscriberMovement", () => {
  it("reproduces 3.180 → 3.400 with 1.040 gained and 820 lost from the expired chart", () => {
    const movement = computeSubscriberMovement({ month: MONTH, asOfDay: AS_OF, snapshots: SNAPSHOTS, gained: GAINED, expired: EXPIRED, projects: PROJECTS });
    expect(movement).toMatchObject({
      start: 3180, gained: 1040, gainedByAcquisition: { ad: 446, organic: 594, unknown: 0 }, lost: 820, lostPercent: "26",
      returningAndOther: 0, end: 3400, net: 220, netPercent: "7",
    });
    expect(movement?.perProduct.map((product) => [product.name, product.start, product.end, product.lost, product.returningAndOther])).toEqual([
      ["Örnek uygulama A", 2230, 2390, 570, 0],
      ["Örnek uygulama B", 950, 1010, 250, 0],
    ]);
    expect(formatCount(movement!.start, TR)).toBe("3.180");
    expect(formatCount(movement!.end, TR)).toBe("3.400");
    expect(formatCount(movement!.net, { ...TR, sign: "always" })).toBe("+220");
    expect(formatPercent(movement!.netPercent, { ...TR, sign: "always" })).toBe("+%7");
  });

  it("closes the movement with the reconciliation line \"geri dönen ve diğer\" (either sign)", () => {
    // A: fewer expired than the residual → subscriptions came back (billing recovery, reactivation).
    // B: more expired than the residual → refunded subscriptions taken out of past days, late churn.
    const expired: BusinessSubscriberLoss[] = [
      { day: "2026-11-03", projectId: PRODUCT_A, value: 620 },
      { day: "2026-11-12", projectId: PRODUCT_B, value: 230 },
    ];
    const movement = computeSubscriberMovement({ month: MONTH, asOfDay: AS_OF, snapshots: SNAPSHOTS, gained: GAINED, expired, projects: PROJECTS })!;
    const [a, b] = movement.perProduct;
    expect([a!.lost, a!.returningAndOther]).toEqual([620, 50]);
    expect([b!.lost, b!.returningAndOther]).toEqual([230, -20]);
    expect(movement).toMatchObject({ lost: 850, lostPercent: "27", returningAndOther: 30, net: 220 });
    for (const row of [movement, a!, b!]) expect(row.start + row.gained - row.lost + row.returningAndOther).toBe(row.end);
    expect(formatCount(movement.returningAndOther, { ...TR, sign: "always" })).toBe("+30");
  });

  it("counts no loss without expired rows and keeps the identity", () => {
    const movement = computeSubscriberMovement({ month: MONTH, asOfDay: AS_OF, snapshots: SNAPSHOTS, gained: GAINED, expired: [] })!;
    expect(movement).toMatchObject({ lost: 0, lostPercent: "0", returningAndOther: -820 });
  });

  it("uses a snapshot up to three days earlier, else reports no data", () => {
    const withoutBStart = SNAPSHOTS.filter((snapshot) => !(snapshot.projectId === PRODUCT_B && snapshot.day === "2026-10-31"));
    const fallback = computeSubscriberMovement({ month: MONTH, asOfDay: AS_OF, snapshots: [...withoutBStart, { day: "2026-10-28", projectId: PRODUCT_B, value: 950 }], gained: GAINED, expired: EXPIRED });
    expect(fallback?.start).toBe(3180);
    const tooOld = computeSubscriberMovement({ month: MONTH, asOfDay: AS_OF, snapshots: [...withoutBStart, { day: "2026-10-27", projectId: PRODUCT_B, value: 950 }], gained: GAINED, expired: EXPIRED });
    expect(tooOld).toBeNull();
    expect(computeSubscriberMovement({ month: "2026-12", asOfDay: AS_OF, snapshots: SNAPSHOTS, gained: GAINED, expired: EXPIRED })).toBeNull();
    expect(computeSubscriberMovement({ month: MONTH, asOfDay: AS_OF, snapshots: [], gained: [], expired: [] })).toBeNull();
    // A product known only from its expired rows has no snapshot: "veri yok".
    const orphan = computeSubscriberMovement({ month: MONTH, asOfDay: AS_OF, snapshots: SNAPSHOTS, gained: GAINED, expired: [...EXPIRED, { day: "2026-11-04", projectId: ID_1, value: 3 }] });
    expect(orphan).toBeNull();
  });
});
