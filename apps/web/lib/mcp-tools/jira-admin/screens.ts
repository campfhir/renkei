/**
 * Screens: jira_admin_get_space_screens reads the screens a space shows its
 * work types on — each tab's fields, and which other spaces show the same
 * screen. Nothing changes in Jira here.
 */

import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';
import { withPresentationHint } from '../common';
import type { MCPToolContext } from '../common';
import type { JiraAdminAuth } from './jira-admin-auth';
import { errText, jiraAdminGet, rec, records, str, textResult } from './client';
import { readScreenTabs } from '@/lib/jira-admin/screen-tabs';
import { otherSpacesOnScreens, readSpaceScreens } from '@/lib/jira-admin/space-screens';

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

export async function registerScreenTools(
  server: McpServer,
  context: MCPToolContext,
  auth: JiraAdminAuth
): Promise<void> {
  server.registerTool(
    'jira_admin_get_space_screens',
    {
      title: 'Jira Admin · Read — A space’s screens',
      description:
        'The screens a company-managed space shows its work types on (or the ones you name): ' +
        'each screen’s id, when the space shows it (creating, editing, viewing), its tabs with ' +
        'their fields in order, and which other spaces show the same screen. Use the ids with ' +
        'jira_admin_propose_screen_changes.',
      annotations: { readOnlyHint: true },
      inputSchema: z.object({
        space: z.string().min(1).describe('The space (project) key, e.g. OPS'),
        workTypes: z
          .array(z.string().min(1))
          .max(30)
          .describe('Only these work types, e.g. Bug, Task — default every one in the space')
          .optional(),
      }),
    },
    async (args: Record<string, unknown>) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const spaceRef = text(args.space).toUpperCase();
      if (!spaceRef) return errText('space is required');
      const project = await jiraAdminGet(
        context,
        access,
        `/rest/api/3/project/${encodeURIComponent(spaceRef)}`
      );
      if (!project.ok) return errText(`Space ${spaceRef}: ${project.error}`);
      const spaceRecord = rec(project.body);
      const space = { id: str(spaceRecord.id), key: str(spaceRecord.key) || spaceRef };
      if (spaceRecord.simplified === true || spaceRecord.style === 'next-gen') {
        return errText(`${space.key} is team-managed: its screens live inside the space.`);
      }
      const spaceTypes = records(spaceRecord.issueTypes).map((type) => ({
        id: str(type.id),
        name: str(type.name),
      }));
      const wanted = Array.isArray(args.workTypes) ? args.workTypes.map(text).filter(Boolean) : [];
      const chosen = wanted.map((name) =>
        spaceTypes.find((type) => type.name.toLowerCase() === name.toLowerCase())
      );
      const unknown = wanted.filter((_, index) => !chosen[index]);
      if (unknown.length > 0) {
        return errText(
          `${space.key} has no work type ${unknown.map((name) => `“${name}”`).join(', ')}. Its ` +
            `work types: ${spaceTypes.map((type) => type.name).join(', ')}.`
        );
      }
      const issueTypes = chosen.flatMap((type) => (type ? [type] : []));
      const read = await readSpaceScreens(context, access, {
        spaceId: space.id,
        issueTypeIds: (issueTypes.length > 0 ? issueTypes : spaceTypes).map((type) => type.id),
      });
      if (!read.ok) return errText(`${space.key}’s screens: ${read.reason}`);
      const sharing = await otherSpacesOnScreens(
        context,
        access,
        read.screens.map((screen) => screen.id),
        space.id
      );
      const lines: string[] = [
        `${space.key} shows ${read.screens.length} screen${read.screens.length === 1 ? '' : 's'}:`,
      ];
      for (const screen of read.screens) {
        const tabs = await readScreenTabs(context, access, screen.id);
        const found = sharing?.get(screen.id);
        const shared = !sharing
          ? 'possibly other spaces too — Jira would not say'
          : found && found.spaces.length > 0
            ? `also shown by ${found.spaces.slice(0, 8).join(', ')}${found.more || found.spaces.length > 8 ? ' and more' : ''}`
            : found?.more
              ? 'possibly other spaces too'
              : `${space.key}’s alone`;
        lines.push(
          '',
          `${screen.name} — id ${screen.id} — ${screen.uses.join(', ') || 'unused'} — ${shared}`
        );
        if (!tabs.ok) {
          lines.push(`  ${tabs.error}`);
          continue;
        }
        for (const tab of tabs.tabs) {
          lines.push(
            `  Tab “${tab.name}” (id ${tab.id}): ` +
              (tab.fields.length > 0
                ? tab.fields.map((field) => `${field.name} (${field.id})`).join(', ')
                : 'no fields')
          );
        }
      }
      return textResult(
        withPresentationHint(
          lines.join('\n'),
          'one block per screen, its tabs and fields as a list; keep the ids, they are what ' +
            'jira_admin_propose_screen_changes takes'
        )
      );
    }
  );
}
