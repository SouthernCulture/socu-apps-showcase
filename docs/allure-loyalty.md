# Allure Loyalty

Allure Loyalty is a tiered, multi-group points engine on Cloudflare Workers and D1. Retail shoppers, Friends and Family members, and Commercial Wholesale accounts earn and redeem under separate rules. Points sit in a pending window, then become available, then expire at the quarterly reset.

The reference calculator lives in [`src/loyalty/ledger.ts`](../src/loyalty/ledger.ts).

## Groups and rules

| Group | Earn rate | Pending window | Minimum order | Minimum redemption |
| --- | --- | --- | --- | --- |
| Retail | 1 point per dollar | 14 days | $10.00 | 100 points |
| Friends and Family | 2 points per dollar | 7 days | $5.00 | 50 points |
| Commercial Wholesale | 0.5 points per dollar | 30 days | $100.00 | 500 points |

Earn uses integer cents and floors fractional points. A $25.50 Retail order earns 25 points. A $250.00 Commercial Wholesale order earns 125 points. Orders below the group minimum earn nothing and do not create a lot.

## Ledger model

Each qualifying order creates a point lot:

- `pointsEarned` and `pointsRemaining`
- `earnedAt`
- `availableAt` = earned time plus the group pending window
- `expiresAt` = 00:00 UTC on the first day of the next calendar quarter

A customer balance is the sum of lots for that customer. Pending lots count toward pending balance only. Available balance includes lots whose pending window has elapsed and whose quarterly expiry has not arrived.

Redemption draws FIFO from available lots in the same group, oldest `earnedAt` first. The engine rejects redemptions below the group minimum and redemptions larger than the available balance. Pending points cannot be redeemed.

## Quarterly reset

Calendar quarters end on March 31, June 30, September 30, and December 31. At 00:00 UTC on the next quarter start, remaining points from lots earned in the closed quarter expire. `applyQuarterlyExpiry` zeros `pointsRemaining` on expired lots so D1 rows can keep the audit history without leaving spendable points behind.

A lot earned on January 10 is available after its pending window and expires on April 1. A lot earned on December 31 expires on January 1 of the next year.

## Worker and D1

The production Worker exposes earn, balance, and redeem operations to the storefront. D1 stores lots and redemptions. Earn is idempotent on order id: a second earn for the same order is rejected. This showcase implements the pure ledger only. Database bindings and storefront session secrets stay in the deployed Worker.

## Relation to checkout

Split Orders and the storefront call Allure after payment succeeds. Points use the paid merchandise total for the customer group on the order. Refunds and voids are handled by the Worker as compensating ledger entries in production; the reference module covers earn, pending, redeem, and expiry.
