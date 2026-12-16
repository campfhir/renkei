/**
 * Page layouts: reading an object's layouts (which profiles and record
 * types use each, and one layout's sections field by field with its related
 * lists), and proposing a change to one — fields placed, moved, taken off
 * or made required or read only there; sections added, renamed or removed;
 * related lists added or removed; and which profiles see the layout. A
 * layout deploys whole, so a proposal carries the live layout with only its
 * changes merged in (mergeLayoutChanges, @renkei/connector-salesforce), and applying it is refused if anyone
 * edited the layout since it was read. Which profile sees it deploys as a
 * Profile file holding only that assignment, which Salesforce overlays.
 */

import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';
import {
  layoutBehaviors,
  layoutButtons,
  layoutRelatedLists,
  layoutSections,
  soqlString,
} from '@renkei/connector-salesforce';
import type { MCPToolContext } from '../common';
import type { SalesforceAuth } from '../salesforce/salesforce-auth';
import { errText, rec, str, textResult } from '../salesforce/client';
import { resolveObject } from '../salesforce/schema';
import { objectField } from '../salesforce/fields';
import { entityKey, listLayouts, readLayout, toolingQuery } from '@/lib/salesforce-admin/plan';

export function registerAdminLayoutTools(
  server: McpServer,
  context: MCPToolContext,
  auth: SalesforceAuth
): void {
  server.registerTool(
    'salesforce_admin_get_layout',
    {
      title: 'Salesforce Admin · Read — Page layouts',
      description:
        'An object’s page layouts and which profiles and record types use each; with `layout`, ' +
        'that layout’s sections and the fields in each column, top to bottom (marked where one ' +
        'is required or read only on the layout), and its related lists with their columns. ' +
        'Read this before proposing layout changes, or placing new fields on a layout.',
      annotations: { readOnlyHint: true },
      inputSchema: z.object({
        object: objectField,
        layout: z.string().optional().describe('A layout’s name, to read its sections.'),
      }),
    },
    async (args) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const describe = await resolveObject(context, access, args.object);
      if (typeof describe === 'string') return errText(describe);
      const layouts = await listLayouts(context, access, describe.name);
      if (typeof layouts === 'string') return errText(layouts);

      const table = await entityKey(context, access, describe.name);
      const used = table
        ? await toolingQuery(
            context,
            access,
            `SELECT LayoutId, Profile.Name, RecordType.Name FROM ProfileLayout WHERE TableEnumOrId = ${soqlString(table)}`
          )
        : null;
      const usersOf = (id: string): string[] =>
        used?.ok
          ? used.records
              .filter((row) => str(row.LayoutId) === id)
              .map((row) => {
                const profile = str(rec(row.Profile).Name) || 'a profile';
                const recordType = str(rec(row.RecordType).Name);
                return recordType ? `${profile} (${recordType})` : profile;
              })
          : [];
      const usedLine = (id: string) => {
        if (!used?.ok) return '  Used by: could not be read.';
        const users = usersOf(id);
        return `  Used by: ${users.length ? users.join(', ') : 'no profile'}`;
      };

      if (!args.layout) {
        if (layouts.length === 0) return textResult(`${describe.name} has no page layouts.`);
        return textResult(
          [
            `${describe.label} (${describe.name}) has ${layouts.length} page layout${layouts.length === 1 ? '' : 's'}:`,
            ...layouts.flatMap((layout) => [`• ${layout.name}`, usedLine(layout.id)]),
            '',
            'Name one as layout to read its sections.',
          ].join('\n')
        );
      }

      const live = await readLayout(context, access, describe.name, args.layout);
      if (typeof live === 'string') return errText(live);
      const sections = layoutSections(live.metadata);
      const behaviors = layoutBehaviors(live.metadata);
      const shown = (field: string) => {
        const behavior = behaviors.get(field.toLowerCase());
        return behavior === 'Required'
          ? `${field} (required)`
          : behavior === 'Readonly'
            ? `${field} (read only)`
            : field;
      };
      const relatedLists = layoutRelatedLists(live.metadata);
      const buttons = layoutButtons(live.metadata);
      return textResult(
        [
          `Layout “${live.name}” on ${describe.name} (${live.fullName})`,
          usedLine(live.id),
          '',
          ...sections.flatMap((section, index) => [
            `${index + 1}. ${section.label || '(no heading)'} — ${section.columns.length} column${section.columns.length === 1 ? '' : 's'}`,
            ...section.columns.map(
              (column, c) =>
                `   Column ${c + 1}: ${column.length ? column.map(shown).join(', ') : '(empty)'}`
            ),
          ]),
          '',
          relatedLists.length > 0 ? 'Related lists, in order:' : 'No related lists.',
          ...relatedLists.map(
            (related) =>
              `• ${related.relatedList}${related.fields.length ? ` — ${related.fields.join(', ')}` : ''}`
          ),
          '',
          `Custom buttons: ${buttons.buttons.join(', ') || 'none'}`,
          buttons.actions
            ? `Lightning and mobile actions, in order: ${buttons.actions.join(', ') || 'none'}`
            : 'Lightning and mobile actions: Salesforce’s defaults (the layout has no list of its own).',
        ].join('\n')
      );
    }
  );
}
