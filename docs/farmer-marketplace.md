# Farmer Marketplace

Farmer Marketplace is a multi-vendor local food-system marketplace. Independent producers list weekly availability. Buyers (households, restaurants, and the Southern Culture storefront) order against that availability. Staff run pick sheets from the same records.

## Multi-vendor catalog

Each producer is a vendor with its own catalog slice, harvest calendar, and fulfillment notes. A marketplace order can include items from several vendors. The Marketplace Worker stores vendor, item, availability, and order rows in D1 and writes buyer-facing orders through the same e-commerce order path used by the main storefront when a listing is sold there.

Vendor records hold business contact fields needed for fulfillment. This public showcase does not include vendor or buyer personal data.

## Conversational AI producer intake

Producers often update availability from a truck, a packing shed, or a market stall. Intake accepts three channels:

| Channel | Input | Worker handling |
| --- | --- | --- |
| Text | SMS or web chat | Parse item, quantity, unit, and available date |
| Voice | Phone or web voice note | Transcribe, then run the same parser |
| Photo | Crate, label, or handwritten sheet | Extract visible item names and counts, then confirm with the producer |

The assistant asks for missing fields (unit, date, quantity) before it writes a listing. Ambiguous items stay in a confirmation step. Confirmed listings become that week's availability. The producer can correct a listing with a follow-up message.

Intake is conversational. It does not publish a listing until the producer confirms the structured result.

## Weekly availability and pick sheets

The marketplace week is the planning unit:

1. Producers submit or refresh availability before the weekly cutoff.
2. The Worker closes ordering for items that reached their listed quantity.
3. After cutoff, the Worker builds pick sheets: one sheet per producer, with buyer, item, quantity, and pickup or delivery slot.
4. Staff and producers use the sheets for pack-out. Sold-out items drop off the storefront until the next confirmed listing.

Availability is quantity-based. A producer who lists 12 dozen eggs can sell 12 dozen across marketplace and storefront channels. The Worker decrements remaining quantity on paid orders and restores it on cancellation before cutoff.

## Support and voice

Producer and buyer issues open tickets in the shared Support Portal. April Voice MCP can read public marketplace hours and pickup windows for callers. It does not write listings; listing writes stay on the authenticated producer intake path.

## Runtime

Cloudflare Workers host intake, availability, and pick-sheet jobs. D1 holds the weekly records. Grok models assist with text, voice, and photo extraction. Production credentials for messaging, storage, and catalog APIs remain in Worker secrets and are omitted here.
