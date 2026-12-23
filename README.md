# Southern Culture LLC apps showcase

Southern Culture LLC in Abingdon, VA builds commerce, voice AI, and local food-system software for Appalachian grocery, wholesale, and restaurant operations. The suite runs on Cloudflare Workers and TypeScript, with Stripe for payments, e-commerce catalog APIs for catalog and order writes, and Google Merchant APIs for product listings. The applications were designed and shipped with Grok Build and Grok Bot.

This repository is the public showcase: architecture notes for each product, plus runnable TypeScript reference modules that encode the core planning, loyalty, and support rules. It contains no production credentials, customer records, or internal account identifiers.

## Projects

| App | What it does | Architecture | Reference module |
| --- | --- | --- | --- |
| Split Orders | Multi-shipment cart preview, one Stripe Checkout, linked per-shipment orders | [docs/split-orders.md](docs/split-orders.md) | [src/split-orders/planner.ts](src/split-orders/planner.ts) |
| Merchant Boost | Flat-rate Google Merchant Center feed fixer and free-listings manager | [docs/merchant-boost.md](docs/merchant-boost.md) | Architecture only |
| Allure Loyalty | Tiered points for Retail, Friends and Family, and Commercial Wholesale | [docs/allure-loyalty.md](docs/allure-loyalty.md) | [src/loyalty/ledger.ts](src/loyalty/ledger.ts) |
| Farmer Marketplace | Multi-vendor local food marketplace with conversational producer intake | [docs/farmer-marketplace.md](docs/farmer-marketplace.md) | Architecture only |
| Support Portal | Shared ticket desk across the suite, with public status lookup | [docs/support-portal.md](docs/support-portal.md) | [src/support/workflow.ts](src/support/workflow.ts) |
| April Voice MCP | Read-only MCP Worker for the 24/7 phone and web voice assistant | [docs/april-voice-mcp.md](docs/april-voice-mcp.md) | Architecture only |

## System architecture

```mermaid
flowchart LR
  subgraph Storefronts
    Shop[Grocery and wholesale storefront]
    Farm[Farmer Marketplace]
    Boost[Merchant Boost console]
  end

  subgraph Workers[Cloudflare Workers]
    Split[Split Orders Worker]
    Loyalty[Allure Loyalty Worker]
    Feed[Merchant Boost Worker]
    Market[Marketplace Worker]
    Voice[April Voice MCP Worker]
    Portal[Support Portal Worker]
  end

  Stripe[Stripe Checkout and webhooks]
  Catalog[E-commerce catalog and order APIs]
  Google[Google Merchant API]
  D1[(Cloudflare D1)]
  VoiceClients[Phone and web voice clients]

  Shop --> Split
  Shop --> Loyalty
  Shop --> Catalog
  Farm --> Market
  Boost --> Feed
  Split --> Stripe
  Split --> Catalog
  Split --> Portal
  Loyalty --> D1
  Feed --> Google
  Feed --> Catalog
  Market --> D1
  Market --> Portal
  VoiceClients --> Voice
  Voice --> Catalog
  Voice --> Portal
  Portal --> D1
```

Storefront apps talk to dedicated Workers. Split Orders creates one Stripe Checkout payment and then writes linked per-shipment orders through the e-commerce APIs. Merchant Boost reads and repairs product feeds through the Google Merchant API while leaving the merchant Google account in the merchant's control. April Voice MCP answers live menu, specials, and delivery-zone questions and writes structured call logs. Every customer-facing app can open or update a ticket in the shared Support Portal.

## Quickstart

Requires Node.js 20 or newer.

```bash
npm install
npm run typecheck
npm test
```

`npm run typecheck` runs the TypeScript compiler with no emit. `npm test` runs the Node.js test runner through `tsx`.

## Repository layout

```
docs/                         Architecture and product writeups
src/split-orders/planner.ts   Shipment grouping, payment intersection, linked orders
src/loyalty/ledger.ts         Earn, pending, redeem, and quarterly expiry
src/support/workflow.ts       Ticket numbering, public views, approval gate
tests/                        Unit tests for the reference modules
.github/workflows/ci.yml      Typecheck and test on push and pull request
```

## License

MIT. See [LICENSE](LICENSE).
