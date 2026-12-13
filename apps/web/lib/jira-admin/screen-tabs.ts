/** A screen as it is: its tabs, each with its fields in order. Read only. */

import {
  jiraAdminGet,
  records,
  str,
  type JiraAdminAccess,
} from '@/lib/mcp-tools/jira-admin/client';

interface LogScope {
  subject?: string;
}

export interface ScreenTabFields {
  id: string;
  name: string;
  fields: { id: string; name: string }[];
}

/** A screen's tabs, each with its fields in order — or Jira's reason it would not say. */
export async function readScreenTabs(
  scope: LogScope,
  access: JiraAdminAccess,
  screenId: string
): Promise<{ ok: true; tabs: ScreenTabFields[] } | { ok: false; error: string }> {
  const base = `/rest/api/3/screens/${encodeURIComponent(screenId)}/tabs`;
  const listing = await jiraAdminGet(scope, access, base);
  if (!listing.ok) return { ok: false, error: `Reading the screen’s tabs: ${listing.error}` };
  const tabs = records(listing.body)
    .map((tab) => ({ id: str(tab.id), name: str(tab.name) }))
    .filter((tab) => tab.id);
  const fields = await Promise.all(
    tabs.map((tab) => jiraAdminGet(scope, access, `${base}/${encodeURIComponent(tab.id)}/fields`))
  );
  const out: ScreenTabFields[] = [];
  for (const [index, tab] of tabs.entries()) {
    const result = fields[index];
    if (!result?.ok) {
      return {
        ok: false,
        error: `Reading the fields of tab “${tab.name}”: ${result?.error ?? 'could not be read'}`,
      };
    }
    out.push({
      ...tab,
      fields: records(result.body)
        .map((field) => ({ id: str(field.id), name: str(field.name) || str(field.id) }))
        .filter((field) => field.id),
    });
  }
  return { ok: true, tabs: out };
}
