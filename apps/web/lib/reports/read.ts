/** Reports as administrators read them: the rows, each with who sent it. */

import { actorAttrs, getDataStore, type ReportKind } from '@renkei/db';
import { reportView, type ReportView } from './view';

/** The most the Reports page and the tools read at once. */
export const REPORTS_LIST_MAX = 500;

async function namesOf(subjects: string[]): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  for (const subject of new Set(subjects)) {
    names.set(subject, (await actorAttrs(subject)).actor);
  }
  return names;
}

export async function listReportViews(options: {
  kind?: ReportKind;
  limit?: number;
}): Promise<ReportView[]> {
  const rows = await getDataStore().reports.list({
    kind: options.kind,
    limit: Math.min(options.limit ?? REPORTS_LIST_MAX, REPORTS_LIST_MAX),
  });
  const names = await namesOf(rows.map((row) => row.subject));
  return rows.map((row) => reportView(row, names.get(row.subject) ?? row.subject));
}

export async function getReportView(id: string): Promise<ReportView | null> {
  const row = await getDataStore().reports.get(id);
  if (!row) return null;
  return reportView(row, (await actorAttrs(row.subject)).actor);
}
