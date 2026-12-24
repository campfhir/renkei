/**
 * The Jira and Service Management tickets a deliverable is tied to: who
 * may tie one, what a typed key or pasted link is read as, and how a
 * ticket shows. The project keeps only the key. A ticket's title and
 * where it stands are Jira's, read as the person looking
 * (ticket-cards.ts), and they never move the deliverable: done here is
 * still a sign-off.
 */

import { isRecord } from '@renkei/guards';
import type { Read } from './requests';
import { canChangePlan, readsAlong, type ProjectRole } from './roles';

export const TICKETS_MAX = 20;

/** Where a ticket stands, as Jira groups its statuses. */
export type TicketStage = 'todo' | 'doing' | 'done';

/** A ticket as Jira has it for the person looking. */
export interface TicketCard {
  title: string;
  /** The status in the site's own words: "In Progress", "Waiting for customer". */
  status: string;
  stage: TicketStage;
  url: string;
}

export interface TicketView {
  key: string;
  addedBy: string;
  /** Null when Jira did not answer for it: no connection, no such ticket, or not theirs to open. */
  card: TicketCard | null;
}

/** What the deliverable's page is sent. */
export interface TicketsView {
  tickets: TicketView[];
  /** Whether the person looking has a Jira connection to read them with. */
  connected: boolean;
}

/**
 * Why this person may not tie or untie a deliverable's tickets, or null
 * when they may: whoever changes the plan, and the deliverable's owner.
 */
export function ticketRefusal(
  role: ProjectRole,
  subject: string,
  deliverable: { ownerSubject: string | null }
): string | null {
  if (readsAlong(role)) return 'Stakeholders follow the plan but do not change it.';
  if (canChangePlan(role) || deliverable.ownerSubject === subject) return null;
  return 'This deliverable belongs to someone else.';
}

const KEY = /[A-Z][A-Z0-9_]*-\d+/;

/**
 * The ticket named by what was typed: a key in any case (`eng-789`), or
 * a link to the ticket in Jira or on a customer portal. Null when it
 * names none.
 */
export function ticketKeyOf(typed: string): string | null {
  const text = typed.trim();
  const parts = text
    .split(/[/?#&=\s]/)
    .filter(Boolean)
    .reverse();
  for (const part of parts) {
    const match = KEY.exec(part.toUpperCase());
    if (match && match[0].length === part.length) return match[0];
  }
  return null;
}

export function readTicket(body: unknown): Read<string> {
  const typed = isRecord(body) && typeof body.ticket === 'string' ? body.ticket : '';
  const key = ticketKeyOf(typed);
  return key
    ? { ok: true, value: key }
    : { ok: false, error: 'Give a ticket key like ENG-789, or paste its link.' };
}

/** Jira's status category (`new`, `indeterminate`, `done`) as a stage; anything else is to do. */
export function stageOf(category: unknown): TicketStage {
  if (category === 'done') return 'done';
  return category === 'indeterminate' ? 'doing' : 'todo';
}
