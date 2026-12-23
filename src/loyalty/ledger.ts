/**
 * Pure tiered loyalty points calculator: earn, pending window,
 * minimum order and redemption, and quarterly expiry.
 */

export type LoyaltyGroup = "retail" | "friends_family" | "commercial_wholesale";

export interface LoyaltyRules {
  group: LoyaltyGroup;
  pointsPerDollar: number;
  pendingDays: number;
  minOrderCents: number;
  minRedemptionPoints: number;
}

export interface PointLot {
  lotId: string;
  customerId: string;
  group: LoyaltyGroup;
  orderId: string;
  orderCents: number;
  pointsEarned: number;
  pointsRemaining: number;
  earnedAt: string;
  availableAt: string;
  expiresAt: string;
}

export interface LotDraw {
  lotId: string;
  points: number;
}

export interface Redemption {
  redemptionId: string;
  customerId: string;
  group: LoyaltyGroup;
  points: number;
  redeemedAt: string;
  lotDraws: LotDraw[];
}

export interface LedgerState {
  lots: PointLot[];
  redemptions: Redemption[];
}

export interface EarnResult {
  state: LedgerState;
  lot: PointLot | null;
  points: number;
  reason: "earned" | "below_minimum";
}

export const LOYALTY_RULES: Record<LoyaltyGroup, LoyaltyRules> = {
  retail: {
    group: "retail",
    pointsPerDollar: 1,
    pendingDays: 14,
    minOrderCents: 1000,
    minRedemptionPoints: 100,
  },
  friends_family: {
    group: "friends_family",
    pointsPerDollar: 2,
    pendingDays: 7,
    minOrderCents: 500,
    minRedemptionPoints: 50,
  },
  commercial_wholesale: {
    group: "commercial_wholesale",
    pointsPerDollar: 0.5,
    pendingDays: 30,
    minOrderCents: 10000,
    minRedemptionPoints: 500,
  },
};

export function emptyLedger(): LedgerState {
  return { lots: [], redemptions: [] };
}

export function calculateEarnPoints(
  orderCents: number,
  group: LoyaltyGroup,
): number {
  assertNonNegativeInteger(orderCents, "Order amount");
  const rules = LOYALTY_RULES[group];
  if (orderCents < rules.minOrderCents) {
    return 0;
  }
  return Math.floor((orderCents / 100) * rules.pointsPerDollar);
}

export function earnFromOrder(
  state: LedgerState,
  input: {
    lotId: string;
    customerId: string;
    group: LoyaltyGroup;
    orderId: string;
    orderCents: number;
    earnedAt: string;
  },
): EarnResult {
  const earnedAt = parseIso(input.earnedAt, "earnedAt");
  const points = calculateEarnPoints(input.orderCents, input.group);
  if (points === 0) {
    return {
      state: cloneState(state),
      lot: null,
      points: 0,
      reason: "below_minimum",
    };
  }

  if (state.lots.some((lot) => lot.lotId === input.lotId)) {
    throw new Error(`Lot ${input.lotId} already exists.`);
  }
  if (state.lots.some((lot) => lot.orderId === input.orderId)) {
    throw new Error(`Order ${input.orderId} already earned points.`);
  }

  const rules = LOYALTY_RULES[input.group];
  const lot: PointLot = {
    lotId: input.lotId,
    customerId: input.customerId,
    group: input.group,
    orderId: input.orderId,
    orderCents: input.orderCents,
    pointsEarned: points,
    pointsRemaining: points,
    earnedAt: earnedAt.toISOString(),
    availableAt: addUtcDays(earnedAt, rules.pendingDays).toISOString(),
    expiresAt: nextQuarterStart(earnedAt).toISOString(),
  };

  return {
    state: {
      lots: [...state.lots.map(cloneLot), lot],
      redemptions: state.redemptions.map(cloneRedemption),
    },
    lot,
    points,
    reason: "earned",
  };
}

export function lotStatus(
  lot: PointLot,
  asOf: string,
): "pending" | "available" | "expired" | "exhausted" {
  const when = parseIso(asOf, "asOf");
  if (lot.pointsRemaining <= 0) {
    return "exhausted";
  }
  if (when.getTime() >= parseIso(lot.expiresAt, "expiresAt").getTime()) {
    return "expired";
  }
  if (when.getTime() < parseIso(lot.availableAt, "availableAt").getTime()) {
    return "pending";
  }
  return "available";
}

export function pendingBalance(
  state: LedgerState,
  customerId: string,
  asOf: string,
): number {
  return state.lots
    .filter(
      (lot) =>
        lot.customerId === customerId && lotStatus(lot, asOf) === "pending",
    )
    .reduce((sum, lot) => sum + lot.pointsRemaining, 0);
}

export function availableBalance(
  state: LedgerState,
  customerId: string,
  asOf: string,
): number {
  return state.lots
    .filter(
      (lot) =>
        lot.customerId === customerId && lotStatus(lot, asOf) === "available",
    )
    .reduce((sum, lot) => sum + lot.pointsRemaining, 0);
}

export function redeemPoints(
  state: LedgerState,
  input: {
    redemptionId: string;
    customerId: string;
    group: LoyaltyGroup;
    points: number;
    redeemedAt: string;
  },
): { state: LedgerState; redemption: Redemption } {
  assertPositiveInteger(input.points, "Redemption points");
  const redeemedAt = parseIso(input.redeemedAt, "redeemedAt");
  const rules = LOYALTY_RULES[input.group];

  if (input.points < rules.minRedemptionPoints) {
    throw new Error(
      `Redemption requires at least ${rules.minRedemptionPoints} points for ${input.group}.`,
    );
  }
  if (state.redemptions.some((row) => row.redemptionId === input.redemptionId)) {
    throw new Error(`Redemption ${input.redemptionId} already exists.`);
  }

  const available = availableBalance(state, input.customerId, input.redeemedAt);
  if (input.points > available) {
    throw new Error(
      `Insufficient available points: requested ${input.points}, available ${available}.`,
    );
  }

  const lots = state.lots.map(cloneLot);
  const eligible = lots
    .filter(
      (lot) =>
        lot.customerId === input.customerId &&
        lot.group === input.group &&
        lotStatus(lot, input.redeemedAt) === "available",
    )
    .sort((left, right) => {
      const byTime = left.earnedAt.localeCompare(right.earnedAt);
      return byTime !== 0 ? byTime : left.lotId.localeCompare(right.lotId);
    });

  let remaining = input.points;
  const lotDraws: LotDraw[] = [];

  for (const lot of eligible) {
    if (remaining === 0) {
      break;
    }
    const draw = Math.min(lot.pointsRemaining, remaining);
    lot.pointsRemaining -= draw;
    remaining -= draw;
    lotDraws.push({ lotId: lot.lotId, points: draw });
  }

  if (remaining !== 0) {
    throw new Error("Redemption could not be fully allocated from available lots.");
  }

  const redemption: Redemption = {
    redemptionId: input.redemptionId,
    customerId: input.customerId,
    group: input.group,
    points: input.points,
    redeemedAt: redeemedAt.toISOString(),
    lotDraws,
  };

  return {
    state: {
      lots,
      redemptions: [...state.redemptions.map(cloneRedemption), redemption],
    },
    redemption,
  };
}

export function applyQuarterlyExpiry(
  state: LedgerState,
  asOf: string,
): LedgerState {
  parseIso(asOf, "asOf");
  return {
    lots: state.lots.map((lot) => {
      const cloned = cloneLot(lot);
      if (lotStatus(cloned, asOf) === "expired") {
        cloned.pointsRemaining = 0;
      }
      return cloned;
    }),
    redemptions: state.redemptions.map(cloneRedemption),
  };
}

export function nextQuarterStart(from: Date): Date {
  const year = from.getUTCFullYear();
  const month = from.getUTCMonth();
  if (month <= 2) {
    return new Date(Date.UTC(year, 3, 1));
  }
  if (month <= 5) {
    return new Date(Date.UTC(year, 6, 1));
  }
  if (month <= 8) {
    return new Date(Date.UTC(year, 9, 1));
  }
  return new Date(Date.UTC(year + 1, 0, 1));
}

function addUtcDays(from: Date, days: number): Date {
  return new Date(from.getTime() + days * 24 * 60 * 60 * 1000);
}

function parseIso(value: string, field: string): Date {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error(`${field} must be a valid ISO timestamp.`);
  }
  return parsed;
}

function assertNonNegativeInteger(value: number, label: string): void {
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`${label} must be a non-negative integer.`);
  }
}

function assertPositiveInteger(value: number, label: string): void {
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${label} must be a positive integer.`);
  }
}

function cloneLot(lot: PointLot): PointLot {
  return { ...lot };
}

function cloneRedemption(redemption: Redemption): Redemption {
  return {
    ...redemption,
    lotDraws: redemption.lotDraws.map((draw) => ({ ...draw })),
  };
}

function cloneState(state: LedgerState): LedgerState {
  return {
    lots: state.lots.map(cloneLot),
    redemptions: state.redemptions.map(cloneRedemption),
  };
}
