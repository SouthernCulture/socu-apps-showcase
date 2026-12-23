/**
 * Pure support ticket state machine with SOCU-1001+ numbering,
 * public vs internal views, and a front-desk approval gate.
 */

export type TicketStatus =
  | "open"
  | "waiting_internal"
  | "waiting_customer"
  | "resolved"
  | "closed";

export type StaffRole = "agent" | "front_desk" | "admin";
export type ActorRole = StaffRole | "customer";

export interface PublicMessage {
  messageId: string;
  authorRole: ActorRole;
  body: string;
  createdAt: string;
}

export interface InternalNote {
  noteId: string;
  authorRole: StaffRole;
  body: string;
  createdAt: string;
}

export interface PendingReply {
  draftId: string;
  authorRole: StaffRole;
  body: string;
  createdAt: string;
}

export interface Ticket {
  ticketId: string;
  sequence: number;
  appId: string;
  status: TicketStatus;
  createdAt: string;
  updatedAt: string;
  publicMessages: PublicMessage[];
  internalNotes: InternalNote[];
  pendingReply: PendingReply | null;
}

export interface PublicTicketView {
  ticketId: string;
  appId: string;
  status: TicketStatus;
  createdAt: string;
  updatedAt: string;
  publicMessages: PublicMessage[];
}

export const FIRST_TICKET_SEQUENCE = 1001;

export function formatTicketId(sequence: number): string {
  if (!Number.isInteger(sequence) || sequence < FIRST_TICKET_SEQUENCE) {
    throw new Error(
      `Ticket sequence must be an integer greater than or equal to ${FIRST_TICKET_SEQUENCE}.`,
    );
  }
  return `SOCU-${sequence}`;
}

export function allocateTicketId(lastSequence: number | null): {
  ticketId: string;
  sequence: number;
} {
  if (lastSequence === null) {
    return {
      ticketId: formatTicketId(FIRST_TICKET_SEQUENCE),
      sequence: FIRST_TICKET_SEQUENCE,
    };
  }
  if (!Number.isInteger(lastSequence) || lastSequence < FIRST_TICKET_SEQUENCE) {
    throw new Error(
      `Last ticket sequence must be null or an integer >= ${FIRST_TICKET_SEQUENCE}.`,
    );
  }
  const sequence = lastSequence + 1;
  return { ticketId: formatTicketId(sequence), sequence };
}

export function openTicket(input: {
  lastSequence: number | null;
  appId: string;
  body: string;
  createdAt: string;
  messageId: string;
}): Ticket {
  const appId = requireText(input.appId, "App id");
  const body = requireText(input.body, "Ticket body");
  const createdAt = requireIso(input.createdAt, "createdAt");
  const allocated = allocateTicketId(input.lastSequence);

  return {
    ticketId: allocated.ticketId,
    sequence: allocated.sequence,
    appId,
    status: "open",
    createdAt,
    updatedAt: createdAt,
    publicMessages: [
      {
        messageId: requireText(input.messageId, "Message id"),
        authorRole: "customer",
        body,
        createdAt,
      },
    ],
    internalNotes: [],
    pendingReply: null,
  };
}

export function toPublicView(ticket: Ticket): PublicTicketView {
  return {
    ticketId: ticket.ticketId,
    appId: ticket.appId,
    status: ticket.status,
    createdAt: ticket.createdAt,
    updatedAt: ticket.updatedAt,
    publicMessages: ticket.publicMessages.map((message) => ({ ...message })),
  };
}

export function addInternalNote(
  ticket: Ticket,
  input: {
    role: ActorRole;
    noteId: string;
    body: string;
    createdAt: string;
  },
): Ticket {
  assertStaff(input.role, "Only staff can add internal notes.");
  assertNotClosed(ticket);
  return {
    ...cloneTicket(ticket),
    updatedAt: requireIso(input.createdAt, "createdAt"),
    internalNotes: [
      ...ticket.internalNotes.map((note) => ({ ...note })),
      {
        noteId: requireText(input.noteId, "Note id"),
        authorRole: input.role,
        body: requireText(input.body, "Note body"),
        createdAt: input.createdAt,
      },
    ],
  };
}

export function draftCustomerReply(
  ticket: Ticket,
  input: {
    role: ActorRole;
    draftId: string;
    body: string;
    createdAt: string;
  },
): Ticket {
  assertStaff(input.role, "Only staff can draft a customer reply.");
  assertNotClosed(ticket);
  if (ticket.status === "resolved") {
    throw new Error("Resolved tickets must be reopened before a customer reply.");
  }
  if (ticket.pendingReply) {
    throw new Error("A pending customer reply already exists on this ticket.");
  }

  const createdAt = requireIso(input.createdAt, "createdAt");
  const body = requireText(input.body, "Reply body");

  if (input.role === "agent") {
    return {
      ...cloneTicket(ticket),
      updatedAt: createdAt,
      pendingReply: {
        draftId: requireText(input.draftId, "Draft id"),
        authorRole: input.role,
        body,
        createdAt,
      },
    };
  }

  return publishReply(ticket, {
    messageId: requireText(input.draftId, "Draft id"),
    authorRole: input.role,
    body,
    createdAt,
  });
}

export function approvePendingReply(
  ticket: Ticket,
  input: {
    role: ActorRole;
    messageId: string;
    approvedAt: string;
  },
): Ticket {
  assertApprover(input.role);
  assertNotClosed(ticket);
  if (!ticket.pendingReply) {
    throw new Error("No pending customer reply to approve.");
  }

  return publishReply(ticket, {
    messageId: requireText(input.messageId, "Message id"),
    authorRole: ticket.pendingReply.authorRole,
    body: ticket.pendingReply.body,
    createdAt: requireIso(input.approvedAt, "approvedAt"),
  });
}

export function rejectPendingReply(
  ticket: Ticket,
  input: {
    role: ActorRole;
    rejectedAt: string;
  },
): Ticket {
  assertApprover(input.role);
  if (!ticket.pendingReply) {
    throw new Error("No pending customer reply to reject.");
  }
  return {
    ...cloneTicket(ticket),
    pendingReply: null,
    updatedAt: requireIso(input.rejectedAt, "rejectedAt"),
  };
}

export function addCustomerMessage(
  ticket: Ticket,
  input: {
    messageId: string;
    body: string;
    createdAt: string;
  },
): Ticket {
  if (ticket.status === "closed") {
    throw new Error("Closed tickets cannot receive customer messages.");
  }

  const createdAt = requireIso(input.createdAt, "createdAt");
  const nextStatus: TicketStatus =
    ticket.status === "resolved" ? "open" : "waiting_internal";

  return {
    ...cloneTicket(ticket),
    status: nextStatus,
    updatedAt: createdAt,
    publicMessages: [
      ...ticket.publicMessages.map((message) => ({ ...message })),
      {
        messageId: requireText(input.messageId, "Message id"),
        authorRole: "customer",
        body: requireText(input.body, "Message body"),
        createdAt,
      },
    ],
  };
}

export function resolveTicket(
  ticket: Ticket,
  input: { role: ActorRole; resolvedAt: string },
): Ticket {
  assertStaff(input.role, "Only staff can resolve a ticket.");
  if (ticket.status === "closed") {
    throw new Error("Closed tickets cannot be resolved.");
  }
  if (ticket.pendingReply) {
    throw new Error("Resolve the pending customer reply before closing the loop.");
  }
  return {
    ...cloneTicket(ticket),
    status: "resolved",
    updatedAt: requireIso(input.resolvedAt, "resolvedAt"),
  };
}

export function closeTicket(
  ticket: Ticket,
  input: { role: ActorRole; closedAt: string },
): Ticket {
  assertStaff(input.role, "Only staff can close a ticket.");
  if (ticket.status !== "resolved") {
    throw new Error("Only resolved tickets can be closed.");
  }
  return {
    ...cloneTicket(ticket),
    status: "closed",
    updatedAt: requireIso(input.closedAt, "closedAt"),
  };
}

export function reopenTicket(
  ticket: Ticket,
  input: { role: ActorRole; reopenedAt: string },
): Ticket {
  if (ticket.status !== "resolved" && ticket.status !== "closed") {
    throw new Error("Only resolved or closed tickets can be reopened.");
  }
  if (input.role === "customer" && ticket.status === "closed") {
    throw new Error("Customers cannot reopen a closed ticket.");
  }
  return {
    ...cloneTicket(ticket),
    status: "open",
    updatedAt: requireIso(input.reopenedAt, "reopenedAt"),
  };
}

function publishReply(
  ticket: Ticket,
  message: PublicMessage,
): Ticket {
  return {
    ...cloneTicket(ticket),
    status: "waiting_customer",
    updatedAt: message.createdAt,
    pendingReply: null,
    publicMessages: [
      ...ticket.publicMessages.map((row) => ({ ...row })),
      message,
    ],
  };
}

function cloneTicket(ticket: Ticket): Ticket {
  return {
    ...ticket,
    publicMessages: ticket.publicMessages.map((message) => ({ ...message })),
    internalNotes: ticket.internalNotes.map((note) => ({ ...note })),
    pendingReply: ticket.pendingReply ? { ...ticket.pendingReply } : null,
  };
}

function assertStaff(
  role: ActorRole,
  message: string,
): asserts role is StaffRole {
  if (role === "customer") {
    throw new Error(message);
  }
}

function assertApprover(role: ActorRole): asserts role is "front_desk" | "admin" {
  if (role !== "front_desk" && role !== "admin") {
    throw new Error("Front-desk approval is required before a customer reply.");
  }
}

function assertNotClosed(ticket: Ticket): void {
  if (ticket.status === "closed") {
    throw new Error("Closed tickets cannot be updated.");
  }
}

function requireText(value: string, label: string): string {
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    throw new Error(`${label} is required.`);
  }
  return trimmed;
}

function requireIso(value: string, field: string): string {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error(`${field} must be a valid ISO timestamp.`);
  }
  return parsed.toISOString();
}
