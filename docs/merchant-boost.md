# Merchant Boost

Merchant Boost is a flat-rate Google Merchant Center feed fixer and free-listings manager. The subscription is **$14.99 per month**. Southern Culture takes **zero cut of ad spend**. The merchant keeps ownership of the Google account, Merchant Center, and any Ads billing.

## Problem

Local grocers and specialty food sellers often have product data that Merchant Center rejects or ranks poorly: missing GTINs, mismatched titles, stale availability, broken image links, or shipping settings that do not match the storefront. Agencies that "manage ads" often take a percentage of spend and sit on the merchant's Google login. Merchant Boost sells feed repair and free-listings hygiene as software, billed as a flat monthly fee.

## What the Worker does

A Cloudflare Worker, driven by a small merchant console, performs a closed loop:

1. **Connect.** The merchant authorizes Merchant Boost against a Google account they own. Tokens stay in Worker secrets. This showcase stores none of them.
2. **Read.** The Worker pulls the current product feed, diagnostics, and free-listing status from the Google Merchant API, and compares them with the live e-commerce catalog.
3. **Repair.** It writes a corrected supplemental feed: titles, descriptions, availability, price, identifiers, images, and shipping labels that match the catalog.
4. **Monitor.** Scheduled runs re-check diagnostics, flag new disapprovals, and refresh availability when the catalog changes.
5. **Report.** The console shows item counts, disapproval reasons, and the last successful sync. It does not show ad ROAS dashboards or take a media-buying role.

## Pricing and account ownership

| Item | Rule |
| --- | --- |
| Price | $14.99 per month, flat |
| Ad spend | Merchant pays Google directly; Merchant Boost takes 0% |
| Google account | Merchant-owned; access can be revoked by the merchant |
| Catalog source | Merchant e-commerce catalog |
| Listings focus | Free listings and feed health, with optional later ads use by the merchant |

Canceling the subscription stops Worker writes. The Merchant Center account and historical listings remain with the merchant.

## Safety boundaries

- The Worker requests the narrow Merchant API scopes required for feed and diagnostics work.
- It does not create Google Ads campaigns or change bids.
- It does not store customer PII from orders.
- Failed Google calls retry with backoff and leave the last good supplemental feed in place.

## Relation to the rest of the suite

Merchant Boost shares the Support Portal for merchant tickets and uses the same Cloudflare Worker deployment pattern as Split Orders and Allure Loyalty. It does not share checkout or loyalty ledgers. Catalog reads go through the merchant's e-commerce APIs.
