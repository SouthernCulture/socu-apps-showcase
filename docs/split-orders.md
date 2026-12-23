# Split Orders

Split Orders turns one grocery or wholesale cart into the shipments the warehouse, pickup counter, and drop-ship suppliers will actually fulfill. The shopper still pays once. The Worker then creates linked per-shipment orders, notifies each fulfillment path, and queues supplier purchase orders when drop-ship automation is enabled.

The reference planner lives in [`src/split-orders/planner.ts`](../src/split-orders/planner.ts).

## Problem

A single cart can mix:

- Warehouse picks from one or more warehouse ids
- Local pickup at a named counter
- Drop-ship lines that a supplier ships directly

Treating that cart as one order hides split ship dates, mixes payment rules, and makes retries create duplicate orders. Split Orders previews the split before payment and keeps the post-payment writes idempotent.

## Cart preview

`groupCartIntoShipments` buckets lines by fulfillment key:

| Fulfillment | Shipment key |
| --- | --- |
| Warehouse | `warehouse:<warehouseId>` (defaults to `main`) |
| Local pickup | `pickup:<pickupLocationId>` (defaults to `store`) |
| Drop-ship | `dropship:<supplierId>` |

Each shipment carries its lines, merchandise subtotal in cents, and the payment methods that fulfillment path accepts. `previewCheckout` returns shipment count, merchandise total, and the payment-method intersection described below.

Drop-ship lines without a supplier id are rejected. Quantities must be positive integers. Prices are integer cents.

## Payment-method intersection

Customer groups and fulfillment paths each publish an allowed method list. Checkout may offer a method only when it is valid for the customer group **and** for every shipment in the cart.

Customer groups:

| Group | Methods |
| --- | --- |
| Retail | Card, Apple Pay, Google Pay, store credit |
| Tax-Exempt | Card, ACH |
| Commercial Net-7 Terms | Net-7 invoice, ACH |

Fulfillment paths:

| Path | Methods |
| --- | --- |
| Warehouse | Card, Apple Pay, Google Pay, ACH, store credit, Net-7 invoice |
| Local pickup | Card, Apple Pay, Google Pay, store credit |
| Drop-ship | Card, ACH (funds must clear before a supplier PO is queued) |

If the intersection is empty, the planner returns the customer-group methods as a staff-reviewed fallback and attaches a warning. A Commercial Net-7 cart that mixes warehouse cases with local pickup is the common empty case: pickup does not accept Net-7 invoices or ACH, and Net-7 accounts do not pay with consumer wallets.

## One payment, linked orders

After preview, the storefront opens a single Stripe Checkout Session for the cart total. On successful payment, the Worker calls `buildLinkedOrderPayload`:

1. Rebuild the shipment plan from the paid cart.
2. Confirm the captured method is in the available set (intersection, or fallback methods when a warning is present).
3. Create one linked order per shipment.
4. Enqueue one `shipment_order_created` notification per shipment.
5. Queue a supplier purchase order for each drop-ship shipment.

Order ids, the checkout reference, and PO numbers are derived from the idempotency key plus the shipment or supplier key. A retry with the same key returns the original batch when the Worker still holds it, and rebuilds the same public ids when it recomputes from the key. Stripe webhook retries therefore do not mint a second set of orders.

## Drop-ship supplier PO automation

Drop-ship automation is configurable per supplier. When it is on, each drop-ship shipment produces a queued PO with supplier id, linked order id, SKU, and quantity. When it is off, the shipment order is still created and staff fulfill the supplier request by hand. The planner always emits the PO payload for drop-ship shipments so the Worker can decide whether to send it.

## Notifications

Each linked order emits its own notification. A three-shipment cart produces three customer messages, each naming that shipment's contents and fulfillment path. The parent checkout reference ties the messages together for support lookup in the shared portal.

## Runtime

The production Worker receives the cart from the storefront, talks to Stripe for Checkout and webhooks, and writes orders through the e-commerce APIs. This repository ships the pure planner and unit tests only. Secrets, webhook signing keys, and store credentials stay in the Worker environment and are absent from this showcase.
