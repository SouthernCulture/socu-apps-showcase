import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  addCustomerMessage,
  addInternalNote,
  allocateTicketId,
  approvePendingReply,
  closeTicket,
  draftCustomerReply,
  formatTicketId,
  openTicket,
  rejectPendingReply,
  reopenTicket,
  resolveTicket,
  toPublicView,
} from "../src/support/workflow.js";

function opened() {
  return openTicket({
    lastSequence: null,
    appId: "split-orders",
    body: "Where is the second shipment?",
    createdAt: "2026-05-01T10:00:00.000Z",
    messageId: "msg-1",
  });
}

describe("ticket numbering", () => {
  it("starts at SOCU-1001 and increments from the last sequence", () => {
    assert.equal(formatTicketId(1001), "SOCU-1001");
    assert.deepEqual(allocateTicketId(null), {
      ticketId: "SOCU-1001",
      sequence: 1001,
    });
    assert.deepEqual(allocateTicketId(1001), {
      ticketId: "SOCU-1002",
      sequence: 1002,
    });
    assert.throws(() => formatTicketId(1000), /1001/);
  });

  it("opens the first ticket as SOCU-1001", () => {
    const ticket = opened();
    assert.equal(ticket.ticketId, "SOCU-1001");
    assert.equal(ticket.status, "open");
    assert.equal(ticket.publicMessages.length, 1);
  });
});

describe("public view filtering", () => {
  it("omits internal notes and pending drafts from the public lookup", () => {
    let ticket = opened();
    ticket = addInternalNote(ticket, {
      role: "agent",
      noteId: "note-1",
      body: "Warehouse confirmed a split label reprint.",
      createdAt: "2026-05-01T10:05:00.000Z",
    });
    ticket = draftCustomerReply(ticket, {
      role: "agent",
      draftId: "draft-1",
      body: "The second shipment leaves tomorrow.",
      createdAt: "2026-05-01T10:06:00.000Z",
    });

    const publicView = toPublicView(ticket);
    assert.equal(publicView.ticketId, "SOCU-1001");
    assert.equal(publicView.publicMessages.length, 1);
    assert.equal(
      "internalNotes" in publicView,
      false,
    );
    assert.equal(
      "pendingReply" in publicView,
      false,
    );
    assert.equal(ticket.internalNotes.length, 1);
    assert.ok(ticket.pendingReply);
  });

  it("blocks customers from writing internal notes", () => {
    assert.throws(
      () =>
        addInternalNote(opened(), {
          role: "customer",
          noteId: "note-x",
          body: "internal note",
          createdAt: "2026-05-01T10:05:00.000Z",
        }),
      /Only staff/,
    );
  });
});

describe("front-desk approval gate", () => {
  it("keeps agent drafts off the public thread until front desk approves", () => {
    let ticket = opened();
    ticket = draftCustomerReply(ticket, {
      role: "agent",
      draftId: "draft-1",
      body: "The second shipment leaves tomorrow.",
      createdAt: "2026-05-01T10:06:00.000Z",
    });

    assert.equal(ticket.publicMessages.length, 1);
    assert.equal(ticket.status, "open");
    assert.throws(
      () =>
        approvePendingReply(ticket, {
          role: "agent",
          messageId: "msg-2",
          approvedAt: "2026-05-01T10:07:00.000Z",
        }),
      /Front-desk approval/,
    );

    ticket = approvePendingReply(ticket, {
      role: "front_desk",
      messageId: "msg-2",
      approvedAt: "2026-05-01T10:07:00.000Z",
    });

    assert.equal(ticket.pendingReply, null);
    assert.equal(ticket.status, "waiting_customer");
    assert.equal(ticket.publicMessages.length, 2);
    assert.equal(
      ticket.publicMessages[1]?.body,
      "The second shipment leaves tomorrow.",
    );
    assert.equal(toPublicView(ticket).publicMessages.length, 2);
  });

  it("lets front desk publish a reply without a separate draft", () => {
    const ticket = draftCustomerReply(opened(), {
      role: "front_desk",
      draftId: "msg-fd",
      body: "We are checking the carrier scan now.",
      createdAt: "2026-05-01T11:00:00.000Z",
    });
    assert.equal(ticket.pendingReply, null);
    assert.equal(ticket.status, "waiting_customer");
    assert.equal(ticket.publicMessages[1]?.authorRole, "front_desk");
  });

  it("lets front desk reject a pending agent draft", () => {
    let ticket = draftCustomerReply(opened(), {
      role: "agent",
      draftId: "draft-2",
      body: "Please ignore this draft.",
      createdAt: "2026-05-01T10:06:00.000Z",
    });
    ticket = rejectPendingReply(ticket, {
      role: "admin",
      rejectedAt: "2026-05-01T10:08:00.000Z",
    });
    assert.equal(ticket.pendingReply, null);
    assert.equal(ticket.publicMessages.length, 1);
  });
});

describe("ticket state machine", () => {
  it("moves through customer reply, resolve, close, and staff reopen", () => {
    let ticket = draftCustomerReply(opened(), {
      role: "front_desk",
      draftId: "msg-2",
      body: "Tracking is posted on the shipment page.",
      createdAt: "2026-05-01T11:00:00.000Z",
    });
    ticket = addCustomerMessage(ticket, {
      messageId: "msg-3",
      body: "Thanks, I see it now.",
      createdAt: "2026-05-01T12:00:00.000Z",
    });
    assert.equal(ticket.status, "waiting_internal");

    ticket = resolveTicket(ticket, {
      role: "agent",
      resolvedAt: "2026-05-01T12:30:00.000Z",
    });
    assert.equal(ticket.status, "resolved");

    ticket = closeTicket(ticket, {
      role: "front_desk",
      closedAt: "2026-05-02T09:00:00.000Z",
    });
    assert.equal(ticket.status, "closed");

    assert.throws(
      () =>
        addCustomerMessage(ticket, {
          messageId: "msg-4",
          body: "One more question.",
          createdAt: "2026-05-02T10:00:00.000Z",
        }),
      /Closed tickets/,
    );

    ticket = reopenTicket(ticket, {
      role: "admin",
      reopenedAt: "2026-05-02T11:00:00.000Z",
    });
    assert.equal(ticket.status, "open");
  });

  it("reopens a resolved ticket when the customer writes again", () => {
    let ticket = resolveTicket(opened(), {
      role: "agent",
      resolvedAt: "2026-05-01T12:30:00.000Z",
    });
    ticket = addCustomerMessage(ticket, {
      messageId: "msg-followup",
      body: "The box arrived damaged.",
      createdAt: "2026-05-03T08:00:00.000Z",
    });
    assert.equal(ticket.status, "open");
  });

  it("refuses to resolve while a customer reply is still pending approval", () => {
    const ticket = draftCustomerReply(opened(), {
      role: "agent",
      draftId: "draft-3",
      body: "Working on it.",
      createdAt: "2026-05-01T10:06:00.000Z",
    });
    assert.throws(
      () =>
        resolveTicket(ticket, {
          role: "front_desk",
          resolvedAt: "2026-05-01T10:10:00.000Z",
        }),
      /pending customer reply/,
    );
  });
});
