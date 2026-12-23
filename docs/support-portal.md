# Support Portal

The Support Portal is the shared ticket desk for the Southern Culture software suite. Split Orders, Allure Loyalty, Merchant Boost, Farmer Marketplace, and April Voice MCP all open tickets here. Customers look up status with a ticket number. Staff work a role-based console. Front desk approval is required before an agent reply reaches the customer.

The reference state machine lives in [`src/support/workflow.ts`](../src/support/workflow.ts).

## Ticket numbers

Tickets use the public sequence `SOCU-1001`, `SOCU-1002`, and so on. The first ticket is `SOCU-1001`. Numbers never reuse. The public lookup form accepts that id and returns the customer-visible record.

## Public status lookup

Public lookup returns:

- Ticket id
- Source app
- Status
- Created and updated timestamps
- Customer-visible messages

Public lookup omits internal notes, pending drafts, staff identities beyond role, and any operational fields used by the console. A caller who knows `SOCU-1001` can see that the ticket is `waiting_customer`. They cannot see the warehouse note an agent left, and they cannot see a reply that front desk has not approved.

## Roles

| Role | Console access |
| --- | --- |
| Customer | Open a ticket, add a public message, look up public status |
| Agent | Read the full ticket, add internal notes, draft a customer reply |
| Front desk | Approve or reject agent drafts, publish a reply, resolve and close |
| Admin | Front-desk actions plus reopen of closed tickets |

Agents cannot publish a customer reply. `draftCustomerReply` stores an agent draft on `pendingReply`. The public thread stays unchanged until `approvePendingReply` runs as front desk or admin. Front desk and admin may publish a reply directly because they are the approval gate.

## State machine

| Status | Meaning |
| --- | --- |
| `open` | New ticket, or a resolved ticket the customer reopened |
| `waiting_internal` | Customer wrote last; staff owe a response |
| `waiting_customer` | An approved staff reply is on the public thread |
| `resolved` | Staff marked the issue handled |
| `closed` | Resolved ticket archived; customers cannot write |

Customer messages on an active ticket move it to `waiting_internal`. A customer message on a resolved ticket reopens it. Closed tickets reject customer messages. Resolve is blocked while a draft is still pending, so a ticket cannot close over an unapproved reply.

## Multi-app intake

Each ticket stores an `appId` such as `split-orders` or `april-voice`. The console can filter by app. Routing stays inside one portal so a shopper with a split shipment and a loyalty question does not collect two unrelated ticket systems.

April Voice MCP can create a callback ticket after a call. The voice Worker writes the public call summary; staff notes stay internal.

## Runtime

The portal Worker stores tickets in D1 and serves the public lookup page plus the staff console. Authentication for the console is a Worker concern. This showcase contains the pure workflow, public-view filter, and unit tests only.
