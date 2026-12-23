/**
 * Pure shipment grouping, payment-method intersection, and idempotent
 * linked-order payload construction for multi-shipment carts.
 */

export type CustomerGroup = "retail" | "tax_exempt" | "commercial_net7";

export type PaymentMethod =
  | "card"
  | "apple_pay"
  | "google_pay"
  | "ach"
  | "store_credit"
  | "invoice_net7";

export type FulfillmentKind = "warehouse" | "local_pickup" | "drop_ship";

export interface CartLine {
  lineId: string;
  sku: string;
  name: string;
  quantity: number;
  unitPriceCents: number;
  fulfillment: FulfillmentKind;
  warehouseId?: string;
  pickupLocationId?: string;
  supplierId?: string;
}

export interface ShipmentPlan {
  shipmentKey: string;
  fulfillment: FulfillmentKind;
  originId: string;
  lines: CartLine[];
  subtotalCents: number;
  allowedPaymentMethods: readonly PaymentMethod[];
}

export interface PaymentIntersection {
  methods: PaymentMethod[];
  usedFallback: boolean;
  warning: string | null;
}

export interface ShipmentNotification {
  shipmentKey: string;
  orderId: string;
  channel: "email";
  template: "shipment_order_created";
}

export interface SupplierPurchaseOrder {
  poNumber: string;
  supplierId: string;
  shipmentKey: string;
  orderId: string;
  lines: Array<{ sku: string; quantity: number }>;
  status: "queued";
}

export interface LinkedShipmentOrder {
  orderId: string;
  shipmentKey: string;
  fulfillment: FulfillmentKind;
  originId: string;
  lines: CartLine[];
  subtotalCents: number;
}

export interface LinkedOrderBatch {
  idempotencyKey: string;
  checkoutRef: string;
  customerGroup: CustomerGroup;
  paymentMethod: PaymentMethod;
  orders: LinkedShipmentOrder[];
  notifications: ShipmentNotification[];
  purchaseOrders: SupplierPurchaseOrder[];
  paymentWarning: string | null;
}

export interface CheckoutPreview {
  shipments: ShipmentPlan[];
  payment: PaymentIntersection;
  shipmentCount: number;
  merchandiseCents: number;
}

export const CUSTOMER_GROUP_PAYMENT_METHODS: Record<
  CustomerGroup,
  readonly PaymentMethod[]
> = {
  retail: ["card", "apple_pay", "google_pay", "store_credit"],
  tax_exempt: ["card", "ach"],
  commercial_net7: ["invoice_net7", "ach"],
};

export const FULFILLMENT_PAYMENT_METHODS: Record<
  FulfillmentKind,
  readonly PaymentMethod[]
> = {
  warehouse: [
    "card",
    "apple_pay",
    "google_pay",
    "ach",
    "store_credit",
    "invoice_net7",
  ],
  local_pickup: ["card", "apple_pay", "google_pay", "store_credit"],
  drop_ship: ["card", "ach"],
};

const FALLBACK_WARNING =
  "No payment method is valid for this customer group and every shipment. Checkout falls back to a staff-reviewed payment path using the customer group methods.";

export function groupCartIntoShipments(
  lines: readonly CartLine[],
): ShipmentPlan[] {
  if (lines.length === 0) {
    throw new Error("Cart must contain at least one line.");
  }

  const groups = new Map<string, CartLine[]>();

  for (const line of lines) {
    validateCartLine(line);
    const key = shipmentKeyFor(line);
    const bucket = groups.get(key);
    if (bucket) {
      bucket.push(cloneLine(line));
    } else {
      groups.set(key, [cloneLine(line)]);
    }
  }

  return [...groups.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([shipmentKey, groupedLines]) => {
      const first = groupedLines[0];
      if (!first) {
        throw new Error(`Shipment ${shipmentKey} has no lines.`);
      }
      return {
        shipmentKey,
        fulfillment: first.fulfillment,
        originId: originIdFor(first),
        lines: groupedLines,
        subtotalCents: groupedLines.reduce(
          (sum, line) => sum + line.quantity * line.unitPriceCents,
          0,
        ),
        allowedPaymentMethods: FULFILLMENT_PAYMENT_METHODS[first.fulfillment],
      };
    });
}

export function intersectPaymentMethods(
  customerGroup: CustomerGroup,
  shipments: readonly ShipmentPlan[],
): PaymentIntersection {
  if (shipments.length === 0) {
    throw new Error("Payment intersection requires at least one shipment.");
  }

  const groupMethods = CUSTOMER_GROUP_PAYMENT_METHODS[customerGroup];
  let intersection = [...groupMethods];

  for (const shipment of shipments) {
    intersection = intersection.filter((method) =>
      shipment.allowedPaymentMethods.includes(method),
    );
  }

  if (intersection.length > 0) {
    return {
      methods: intersection,
      usedFallback: false,
      warning: null,
    };
  }

  return {
    methods: [...groupMethods],
    usedFallback: true,
    warning: FALLBACK_WARNING,
  };
}

export function previewCheckout(input: {
  customerGroup: CustomerGroup;
  lines: readonly CartLine[];
}): CheckoutPreview {
  const shipments = groupCartIntoShipments(input.lines);
  const payment = intersectPaymentMethods(input.customerGroup, shipments);
  return {
    shipments,
    payment,
    shipmentCount: shipments.length,
    merchandiseCents: shipments.reduce(
      (sum, shipment) => sum + shipment.subtotalCents,
      0,
    ),
  };
}

export function buildLinkedOrderPayload(
  input: {
    idempotencyKey: string;
    customerGroup: CustomerGroup;
    paymentMethod: PaymentMethod;
    lines: readonly CartLine[];
  },
  previous?: LinkedOrderBatch | null,
): { batch: LinkedOrderBatch; reused: boolean } {
  const idempotencyKey = input.idempotencyKey.trim();
  if (idempotencyKey.length === 0) {
    throw new Error("Idempotency key is required.");
  }

  if (previous && previous.idempotencyKey === idempotencyKey) {
    return { batch: previous, reused: true };
  }

  const preview = previewCheckout({
    customerGroup: input.customerGroup,
    lines: input.lines,
  });

  if (!preview.payment.methods.includes(input.paymentMethod)) {
    throw new Error(
      `Payment method ${input.paymentMethod} is not available for this checkout.`,
    );
  }

  const checkoutRef = `chk_${stableId(idempotencyKey)}`;
  const orders: LinkedShipmentOrder[] = preview.shipments.map((shipment) => ({
    orderId: `ord_${stableId(`${idempotencyKey}|${shipment.shipmentKey}`)}`,
    shipmentKey: shipment.shipmentKey,
    fulfillment: shipment.fulfillment,
    originId: shipment.originId,
    lines: shipment.lines.map(cloneLine),
    subtotalCents: shipment.subtotalCents,
  }));

  const notifications: ShipmentNotification[] = orders.map((order) => ({
    shipmentKey: order.shipmentKey,
    orderId: order.orderId,
    channel: "email",
    template: "shipment_order_created",
  }));

  const purchaseOrders: SupplierPurchaseOrder[] = orders
    .filter((order) => order.fulfillment === "drop_ship")
    .map((order) => ({
      poNumber: `PO-${stableId(`${idempotencyKey}|po|${order.originId}`)}`,
      supplierId: order.originId,
      shipmentKey: order.shipmentKey,
      orderId: order.orderId,
      lines: order.lines.map((line) => ({
        sku: line.sku,
        quantity: line.quantity,
      })),
      status: "queued" as const,
    }));

  return {
    reused: false,
    batch: {
      idempotencyKey,
      checkoutRef,
      customerGroup: input.customerGroup,
      paymentMethod: input.paymentMethod,
      orders,
      notifications,
      purchaseOrders,
      paymentWarning: preview.payment.warning,
    },
  };
}

function validateCartLine(line: CartLine): void {
  if (line.lineId.trim().length === 0) {
    throw new Error("Cart line id is required.");
  }
  if (line.sku.trim().length === 0) {
    throw new Error(`Cart line ${line.lineId} is missing a SKU.`);
  }
  if (!Number.isInteger(line.quantity) || line.quantity <= 0) {
    throw new Error(`Cart line ${line.lineId} quantity must be a positive integer.`);
  }
  if (!Number.isInteger(line.unitPriceCents) || line.unitPriceCents < 0) {
    throw new Error(
      `Cart line ${line.lineId} unit price must be a non-negative integer in cents.`,
    );
  }
  if (line.fulfillment === "drop_ship" && !line.supplierId?.trim()) {
    throw new Error(`Drop-ship line ${line.lineId} requires a supplier id.`);
  }
}

function shipmentKeyFor(line: CartLine): string {
  switch (line.fulfillment) {
    case "warehouse":
      return `warehouse:${line.warehouseId?.trim() || "main"}`;
    case "local_pickup":
      return `pickup:${line.pickupLocationId?.trim() || "store"}`;
    case "drop_ship":
      return `dropship:${line.supplierId?.trim()}`;
    default: {
      const exhaustive: never = line.fulfillment;
      throw new Error(`Unsupported fulfillment: ${String(exhaustive)}`);
    }
  }
}

function originIdFor(line: CartLine): string {
  switch (line.fulfillment) {
    case "warehouse":
      return line.warehouseId?.trim() || "main";
    case "local_pickup":
      return line.pickupLocationId?.trim() || "store";
    case "drop_ship":
      return line.supplierId?.trim() || "";
    default: {
      const exhaustive: never = line.fulfillment;
      throw new Error(`Unsupported fulfillment: ${String(exhaustive)}`);
    }
  }
}

function cloneLine(line: CartLine): CartLine {
  const cloned: CartLine = {
    lineId: line.lineId,
    sku: line.sku,
    name: line.name,
    quantity: line.quantity,
    unitPriceCents: line.unitPriceCents,
    fulfillment: line.fulfillment,
  };
  if (line.warehouseId !== undefined) {
    cloned.warehouseId = line.warehouseId;
  }
  if (line.pickupLocationId !== undefined) {
    cloned.pickupLocationId = line.pickupLocationId;
  }
  if (line.supplierId !== undefined) {
    cloned.supplierId = line.supplierId;
  }
  return cloned;
}

/** FNV-1a 32-bit digest used only for stable public reference ids. */
export function stableId(input: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}
