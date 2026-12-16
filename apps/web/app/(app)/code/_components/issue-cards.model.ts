/**
 * invariant: Jira's card comes first. No token, an API failure (the read
 * failing) and no reference found are the same "say nothing" case, never an
 * error to show.
 */

import { isRecord, isString } from '@renkei/guards';

export interface IssueCard {
  /** example: `PROJ-9`, or `#41` for a GitHub issue. */
  label: string;
  title: string;
  /** invariant: its status or state, as the tracker words it; empty for none. */
  sub: string;
  url: string;
}

export function issueCardsOf(answer: unknown): IssueCard[] {
  if (!isRecord(answer)) return [];
  const cards: IssueCard[] = [];
  const { jira, github } = answer;
  if (isRecord(jira) && isString(jira.key) && jira.key && isString(jira.url)) {
    cards.push({
      label: jira.key,
      title: isString(jira.title) ? jira.title : '',
      sub: isString(jira.status) ? jira.status : '',
      url: jira.url,
    });
  }
  if (isRecord(github) && typeof github.number === 'number' && isString(github.url)) {
    cards.push({
      label: `#${github.number}`,
      title: isString(github.title) ? github.title : '',
      sub: isString(github.state) ? github.state : '',
      url: github.url,
    });
  }
  return cards;
}

export function cardLine(card: IssueCard): string {
  return `${card.label} ${card.title ? `· ${card.title}` : ''}`;
}
