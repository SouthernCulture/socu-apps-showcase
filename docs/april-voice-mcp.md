# April Voice MCP

April is the 24/7 phone and web voice assistant for Southern Culture. A read-only Cloudflare Worker exposes an MCP server that the voice runtime calls for live answers. The Worker looks up menu, specials, and delivery zones, and it writes structured call and callback logs. It does not place orders, charge cards, or change catalog data.

## Why a read-only MCP Worker

Voice callers ask the same operational questions all day: what is on the Frisky Biscuit menu, what the market special is, whether an address sits inside the local delivery zone, and when pickup runs. Those answers change with the catalog and the weekly schedule. Putting lookup behind MCP keeps the voice model from inventing prices or zones. Keeping the Worker read-only (aside from append-only logs) limits blast radius if a prompt goes wrong.

## MCP tools

| Tool | Access | Result |
| --- | --- | --- |
| `get_menu` | Read | Current menu sections and item names for the requested service (restaurant, market, or wholesale guide) |
| `get_specials` | Read | Active specials with start and end windows |
| `lookup_delivery_zone` | Read | Whether a locality or postal area is in zone, plus the published delivery days |
| `log_call` | Append | Structured call record: intent, tools used, outcome, timestamp |
| `log_callback` | Append | Callback request with a Support Portal ticket id |

Lookup tools return structured JSON. The voice runtime speaks from that JSON. If a tool fails, April says the detail is unavailable and offers a callback instead of guessing.

`lookup_delivery_zone` accepts a locality or postal area supplied by the caller. It does not require a full street address. Logs store the zone result and the call intent. They do not store payment data.

## Call and callback logging

Every completed call writes a `log_call` record:

- Channel: phone or web
- Intent labels (menu, specials, delivery, hours, other)
- Tools invoked
- Outcome: answered, transferred to staff, or callback requested
- Timestamp

When the caller wants a person, April calls `log_callback`, which opens a Support Portal ticket (`SOCU-1001+`) with a public summary. Staff see the ticket in the shared console. Internal notes stay off the public lookup.

## Clients

Phone calls reach April through the voice provider, which calls the MCP Worker over HTTPS. Web visitors use the same tools through the site widget. Both clients share one Worker so menu and zone answers stay consistent.

## Boundaries

- No order placement, refunds, or loyalty redemptions through MCP
- No catalog writes
- No customer account dumps
- Secrets for the voice provider and catalog read APIs live in the Worker environment and are absent from this repository

## Relation to the suite

April reads catalog and schedule data that the storefront and Farmer Marketplace already publish. It writes support tickets through the Support Portal. Split Orders, Stripe, and loyalty mutations stay on their own authenticated paths.
