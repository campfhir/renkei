/**
 * invariant: the project keeps only a ticket's key. Its title and where it
 * stands are Jira's, read as the person looking (ticket-cards.ts), and
 * they never move the deliverable: done here is still a sign-off.
 */

import { isRecord } from '@renkei/guards';
import type { Read } from './requests';
import { canChangePlan, type ProjectRole } from './roles';

export const TICKETS_MAX = 20;

export type TicketStage = 'todo' | 'doing' | 'done';

export interface TicketCard {
  title: string;
  /** invariant: the status in the site's own words: "In Progress", "Waiting for customer". */
  status: string;
  stage: TicketStage;
  url: string;
}

export interface TicketView {
  key: string;
  addedBy: string;
  /**
   * invariant: null when Jira did not answer for it: no connection, no such ticket, or not theirs to open.
   */
  card: TicketCard | null;
}

export interface TicketsView {
  tickets: TicketView[];
  /** invariant: whether the person looking has a Jira connection to read them with. */
  connected: boolean;
}

export function ticketRefusal(
  role: ProjectRole,
  subject: string,
  deliverable: { ownerSubject: string | null }
): string | null {
  if (role === 'stakeholder') return 'Stakeholders follow the plan but do not change it.';
  if (canChangePlan(role) || deliverable.ownerSubject === subject) return null;
  return 'This deliverable belongs to someone else.';
}

const KEY = /[A-Z][A-Z0-9_]*-\d+/;

/**
 * example: `eng-789` reads as ENG-789, and so does a link to the ticket in
 * Jira or on a customer portal.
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

/** vendor: Jira groups its statuses into the categories `new`, `indeterminate` and `done`. */
export function stageOf(category: unknown): TicketStage {
  if (category === 'done') return 'done';
  return category === 'indeterminate' ? 'doing' : 'todo';
}
