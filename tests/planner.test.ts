import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildLinkedOrderPayload,
  groupCartIntoShipments,
  intersectPaymentMethods,
  previewCheckout,
  type CartLine,
} from "../src/split-orders/planner.js";

function line(overrides: Partial<CartLine> & Pick<CartLine, "lineId" | "sku" | "fulfillment">): CartLine {
  return {
    name: overrides.name ?? overrides.sku,
    quantity: overrides.quantity ?? 1,
    unitPriceCents: overrides.unitPriceCents ?? 500,
    ...overrides,
  };
}

describe("groupCartIntoShipments", () => {
  it("groups warehouse, pickup, and drop-ship lines into separate shipments", () => {
    const shipments = groupCartIntoShipments([
      line({
        lineId: "l1",
        sku: "APPLE-1",
        fulfillment: "warehouse",
        warehouseId: "main",
        quantity: 2,
        unitPriceCents: 300,
      }),
      line({
        lineId: "l2",
        sku: "EGG-1",
        fulfillment: "warehouse",
        warehouseId: "main",
        quantity: 1,
        unitPriceCents: 400,
      }),
      line({
        lineId: "l3",
        sku: "BREAD-1",
        fulfillment: "local_pickup",
        pickupLocationId: "abingdon",
      }),
      line({
        lineId: "l4",
        sku: "HONEY-1",
        fulfillment: "drop_ship",
        supplierId: "supplier-a",
      }),
      line({
        lineId: "l5",
        sku: "JAM-1",
        fulfillment: "drop_ship",
        supplierId: "supplier-b",
      }),
    ]);

    assert.equal(shipments.length, 4);
    assert.deepEqual(
      shipments.map((shipment) => shipment.shipmentKey),
      [
        "dropship:supplier-a",
        "dropship:supplier-b",
        "pickup:abingdon",
        "warehouse:main",
      ],
    );
    const warehouse = shipments.find(
      (shipment) => shipment.shipmentKey === "warehouse:main",
    );
    assert.ok(warehouse);
    assert.equal(warehouse.lines.length, 2);
    assert.equal(warehouse.subtotalCents, 1000);
  });

  it("rejects an empty cart, invalid quantities, and drop-ship lines without a supplier", () => {
    assert.throws(() => groupCartIntoShipments([]), /at least one line/);
    assert.throws(
      () =>
        groupCartIntoShipments([
          line({
            lineId: "bad-qty",
            sku: "APPLE-1",
            fulfillment: "warehouse",
            quantity: 0,
          }),
        ]),
      /positive integer/,
    );
    assert.throws(
      () =>
        groupCartIntoShipments([
          line({
            lineId: "no-supplier",
            sku: "HONEY-1",
            fulfillment: "drop_ship",
          }),
        ]),
      /supplier id/,
    );
  });
});

describe("intersectPaymentMethods", () => {
  it("returns methods valid for the customer group and every shipment", () => {
    const preview = previewCheckout({
      customerGroup: "retail",
      lines: [
        line({ lineId: "l1", sku: "APPLE-1", fulfillment: "warehouse" }),
        line({
          lineId: "l2",
          sku: "BREAD-1",
          fulfillment: "local_pickup",
        }),
      ],
    });

    assert.deepEqual(preview.payment.methods, [
      "card",
      "apple_pay",
      "google_pay",
      "store_credit",
    ]);
    assert.equal(preview.payment.usedFallback, false);
    assert.equal(preview.payment.warning, null);
    assert.equal(preview.shipmentCount, 2);
  });

  it("keeps Net-7 invoicing when every shipment allows it", () => {
    const shipments = groupCartIntoShipments([
      line({
        lineId: "l1",
        sku: "CASE-1",
        fulfillment: "warehouse",
        warehouseId: "main",
      }),
      line({
        lineId: "l2",
        sku: "CASE-2",
        fulfillment: "warehouse",
        warehouseId: "cold",
      }),
    ]);
    const payment = intersectPaymentMethods("commercial_net7", shipments);
    assert.deepEqual(payment.methods, ["invoice_net7", "ach"]);
    assert.equal(payment.usedFallback, false);
  });

  it("keeps ACH for a commercial Net-7 cart that includes drop-ship", () => {
    const preview = previewCheckout({
      customerGroup: "commercial_net7",
      lines: [
        line({ lineId: "l1", sku: "CASE-1", fulfillment: "warehouse" }),
        line({
          lineId: "l2",
          sku: "HONEY-1",
          fulfillment: "drop_ship",
          supplierId: "supplier-a",
        }),
      ],
    });

    assert.equal(preview.payment.usedFallback, false);
    assert.deepEqual(preview.payment.methods, ["ach"]);
  });

  it("falls back with a warning when Net-7 terms and pickup rules share no method", () => {
    const preview = previewCheckout({
      customerGroup: "commercial_net7",
      lines: [
        line({ lineId: "l1", sku: "CASE-1", fulfillment: "warehouse" }),
        line({
          lineId: "l2",
          sku: "BREAD-1",
          fulfillment: "local_pickup",
        }),
      ],
    });

    assert.equal(preview.payment.usedFallback, true);
    assert.ok(preview.payment.warning);
    assert.match(preview.payment.warning, /staff-reviewed/);
    assert.deepEqual(preview.payment.methods, ["invoice_net7", "ach"]);
  });
});

describe("buildLinkedOrderPayload", () => {
  const cart: CartLine[] = [
    line({
      lineId: "l1",
      sku: "APPLE-1",
      fulfillment: "warehouse",
      quantity: 3,
      unitPriceCents: 250,
    }),
    line({
      lineId: "l2",
      sku: "HONEY-1",
      fulfillment: "drop_ship",
      supplierId: "supplier-a",
      quantity: 2,
      unitPriceCents: 800,
    }),
  ];

  it("creates one linked order and notification per shipment plus drop-ship POs", () => {
    const { batch, reused } = buildLinkedOrderPayload({
      idempotencyKey: "checkout-abc",
      customerGroup: "retail",
      paymentMethod: "card",
      lines: cart,
    });

    assert.equal(reused, false);
    assert.equal(batch.orders.length, 2);
    assert.equal(batch.notifications.length, 2);
    assert.equal(batch.purchaseOrders.length, 1);
    assert.equal(batch.purchaseOrders[0]?.supplierId, "supplier-a");
    assert.equal(batch.purchaseOrders[0]?.status, "queued");
    assert.equal(
      batch.notifications.every(
        (notice) => notice.template === "shipment_order_created",
      ),
      true,
    );
    assert.equal(
      batch.orders.reduce((sum, order) => sum + order.subtotalCents, 0),
      2350,
    );
  });

  it("returns the same payload on retry with the same idempotency key", () => {
    const first = buildLinkedOrderPayload({
      idempotencyKey: "checkout-retry",
      customerGroup: "retail",
      paymentMethod: "card",
      lines: cart,
    });
    const second = buildLinkedOrderPayload(
      {
        idempotencyKey: "checkout-retry",
        customerGroup: "retail",
        paymentMethod: "card",
        lines: cart,
      },
      first.batch,
    );

    assert.equal(second.reused, true);
    assert.equal(second.batch, first.batch);
    assert.equal(second.batch.checkoutRef, first.batch.checkoutRef);
    assert.deepEqual(
      second.batch.orders.map((order) => order.orderId),
      first.batch.orders.map((order) => order.orderId),
    );
  });

  it("rebuilds deterministic ids when no prior batch is supplied", () => {
    const first = buildLinkedOrderPayload({
      idempotencyKey: "checkout-stable",
      customerGroup: "retail",
      paymentMethod: "card",
      lines: cart,
    });
    const second = buildLinkedOrderPayload({
      idempotencyKey: "checkout-stable",
      customerGroup: "retail",
      paymentMethod: "card",
      lines: cart,
    });

    assert.equal(first.batch.checkoutRef, second.batch.checkoutRef);
    assert.deepEqual(
      first.batch.orders.map((order) => order.orderId),
      second.batch.orders.map((order) => order.orderId),
    );
    assert.deepEqual(
      first.batch.purchaseOrders.map((po) => po.poNumber),
      second.batch.purchaseOrders.map((po) => po.poNumber),
    );
  });

  it("rejects a payment method outside the available set", () => {
    assert.throws(
      () =>
        buildLinkedOrderPayload({
          idempotencyKey: "checkout-bad-pay",
          customerGroup: "retail",
          paymentMethod: "invoice_net7",
          lines: cart,
        }),
      /not available/,
    );
  });

  it("records the fallback warning on the linked-order payload", () => {
    const { batch } = buildLinkedOrderPayload({
      idempotencyKey: "checkout-fallback",
      customerGroup: "commercial_net7",
      paymentMethod: "invoice_net7",
      lines: [
        line({
          lineId: "l1",
          sku: "CASE-1",
          fulfillment: "warehouse",
        }),
        line({
          lineId: "l2",
          sku: "BREAD-1",
          fulfillment: "local_pickup",
        }),
      ],
    });

    assert.ok(batch.paymentWarning);
    assert.match(batch.paymentWarning, /staff-reviewed/);
  });
});
