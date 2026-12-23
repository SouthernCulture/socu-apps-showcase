import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  applyQuarterlyExpiry,
  availableBalance,
  calculateEarnPoints,
  earnFromOrder,
  emptyLedger,
  lotStatus,
  nextQuarterStart,
  pendingBalance,
  redeemPoints,
} from "../src/loyalty/ledger.js";

describe("calculateEarnPoints", () => {
  it("applies separate earn rates and minimum orders by group", () => {
    assert.equal(calculateEarnPoints(999, "retail"), 0);
    assert.equal(calculateEarnPoints(1000, "retail"), 10);
    assert.equal(calculateEarnPoints(2550, "retail"), 25);
    assert.equal(calculateEarnPoints(500, "friends_family"), 10);
    assert.equal(calculateEarnPoints(9999, "commercial_wholesale"), 0);
    assert.equal(calculateEarnPoints(10000, "commercial_wholesale"), 50);
    assert.equal(calculateEarnPoints(25000, "commercial_wholesale"), 125);
  });
});

describe("earn, pending window, and balances", () => {
  it("holds newly earned points in pending until the group window elapses", () => {
    const earned = earnFromOrder(emptyLedger(), {
      lotId: "lot-1",
      customerId: "cust-1",
      group: "retail",
      orderId: "ord-1",
      orderCents: 4000,
      earnedAt: "2026-01-10T12:00:00.000Z",
    });

    assert.equal(earned.reason, "earned");
    assert.equal(earned.points, 40);
    assert.ok(earned.lot);
    assert.equal(lotStatus(earned.lot, "2026-01-20T12:00:00.000Z"), "pending");
    assert.equal(pendingBalance(earned.state, "cust-1", "2026-01-20T12:00:00.000Z"), 40);
    assert.equal(availableBalance(earned.state, "cust-1", "2026-01-20T12:00:00.000Z"), 0);
    assert.equal(lotStatus(earned.lot, "2026-01-24T12:00:00.000Z"), "available");
    assert.equal(availableBalance(earned.state, "cust-1", "2026-01-24T12:00:00.000Z"), 40);
  });

  it("uses a shorter pending window for Friends and Family", () => {
    const earned = earnFromOrder(emptyLedger(), {
      lotId: "lot-ff",
      customerId: "cust-ff",
      group: "friends_family",
      orderId: "ord-ff",
      orderCents: 2000,
      earnedAt: "2026-02-01T00:00:00.000Z",
    });
    assert.equal(earned.points, 40);
    assert.equal(availableBalance(earned.state, "cust-ff", "2026-02-07T23:59:59.000Z"), 0);
    assert.equal(availableBalance(earned.state, "cust-ff", "2026-02-08T00:00:00.000Z"), 40);
  });

  it("does not create a lot when the order is below the group minimum", () => {
    const result = earnFromOrder(emptyLedger(), {
      lotId: "lot-small",
      customerId: "cust-1",
      group: "commercial_wholesale",
      orderId: "ord-small",
      orderCents: 5000,
      earnedAt: "2026-03-01T00:00:00.000Z",
    });
    assert.equal(result.reason, "below_minimum");
    assert.equal(result.lot, null);
    assert.equal(result.state.lots.length, 0);
  });

  it("rejects a duplicate order earn", () => {
    const first = earnFromOrder(emptyLedger(), {
      lotId: "lot-1",
      customerId: "cust-1",
      group: "retail",
      orderId: "ord-1",
      orderCents: 2000,
      earnedAt: "2026-01-10T12:00:00.000Z",
    });
    assert.throws(
      () =>
        earnFromOrder(first.state, {
          lotId: "lot-2",
          customerId: "cust-1",
          group: "retail",
          orderId: "ord-1",
          orderCents: 2000,
          earnedAt: "2026-01-11T12:00:00.000Z",
        }),
      /already earned/,
    );
  });
});

describe("redemption", () => {
  function fundedRetailLedger() {
    const first = earnFromOrder(emptyLedger(), {
      lotId: "lot-a",
      customerId: "cust-1",
      group: "retail",
      orderId: "ord-a",
      orderCents: 8000,
      earnedAt: "2026-01-01T00:00:00.000Z",
    });
    return earnFromOrder(first.state, {
      lotId: "lot-b",
      customerId: "cust-1",
      group: "retail",
      orderId: "ord-b",
      orderCents: 7000,
      earnedAt: "2026-01-05T00:00:00.000Z",
    }).state;
  }

  it("enforces the minimum redemption and draws FIFO from available lots", () => {
    const state = fundedRetailLedger();
    assert.throws(
      () =>
        redeemPoints(state, {
          redemptionId: "red-small",
          customerId: "cust-1",
          group: "retail",
          points: 50,
          redeemedAt: "2026-01-20T00:00:00.000Z",
        }),
      /at least 100 points/,
    );

    const redeemed = redeemPoints(state, {
      redemptionId: "red-1",
      customerId: "cust-1",
      group: "retail",
      points: 100,
      redeemedAt: "2026-01-20T00:00:00.000Z",
    });

    assert.equal(redeemed.redemption.lotDraws.length, 2);
    assert.deepEqual(redeemed.redemption.lotDraws, [
      { lotId: "lot-a", points: 80 },
      { lotId: "lot-b", points: 20 },
    ]);
    assert.equal(
      availableBalance(redeemed.state, "cust-1", "2026-01-20T00:00:00.000Z"),
      50,
    );
  });

  it("blocks redemption of pending or insufficient points", () => {
    const earned = earnFromOrder(emptyLedger(), {
      lotId: "lot-1",
      customerId: "cust-1",
      group: "retail",
      orderId: "ord-1",
      orderCents: 20000,
      earnedAt: "2026-01-10T00:00:00.000Z",
    });

    assert.throws(
      () =>
        redeemPoints(earned.state, {
          redemptionId: "red-pending",
          customerId: "cust-1",
          group: "retail",
          points: 100,
          redeemedAt: "2026-01-12T00:00:00.000Z",
        }),
      /Insufficient available points/,
    );
  });
});

describe("quarterly expiry", () => {
  it("expires remaining points at the start of the next quarter", () => {
    assert.equal(
      nextQuarterStart(new Date("2026-01-10T12:00:00.000Z")).toISOString(),
      "2026-04-01T00:00:00.000Z",
    );
    assert.equal(
      nextQuarterStart(new Date("2026-12-31T23:00:00.000Z")).toISOString(),
      "2027-01-01T00:00:00.000Z",
    );

    const earned = earnFromOrder(emptyLedger(), {
      lotId: "lot-q1",
      customerId: "cust-1",
      group: "retail",
      orderId: "ord-q1",
      orderCents: 5000,
      earnedAt: "2026-01-10T00:00:00.000Z",
    });

    assert.equal(availableBalance(earned.state, "cust-1", "2026-03-31T23:59:59.000Z"), 50);
    assert.equal(lotStatus(earned.lot!, "2026-04-01T00:00:00.000Z"), "expired");

    const expired = applyQuarterlyExpiry(earned.state, "2026-04-01T00:00:00.000Z");
    assert.equal(expired.lots[0]?.pointsRemaining, 0);
    assert.equal(availableBalance(expired, "cust-1", "2026-04-01T00:00:00.000Z"), 0);
  });

  it("does not expire points that are still inside the earn quarter", () => {
    const earned = earnFromOrder(emptyLedger(), {
      lotId: "lot-q2",
      customerId: "cust-2",
      group: "friends_family",
      orderId: "ord-q2",
      orderCents: 3000,
      earnedAt: "2026-04-02T00:00:00.000Z",
    });
    const stillOpen = applyQuarterlyExpiry(
      earned.state,
      "2026-06-30T23:59:59.000Z",
    );
    assert.equal(stillOpen.lots[0]?.pointsRemaining, 60);
  });
});
