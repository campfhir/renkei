/**
 * Record types: reading an object's (with each one's business process,
 * what it offers of each picklist, and the layout each profile sees), and
 * proposing a new one or a change to one — its label, whether it is
 * active, its process, which values of each picklist it offers — with the
 * profiles that may use it and the layout they get. A record type deploys
 * as a child of its object, an existing one read whole and written back
 * with only the change (guarded by a hash of what was read); profile access
 * deploys as a Profile file holding only that, which Salesforce overlays
 * on the profile. Record type access in an existing permission set is not
 * offered: a permission set deploys whole (a new one can carry it —
 * salesforce_admin_propose_permission_set).
 */

import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';
import { PROCESS_OBJECTS, recordTypePicklists, soqlString } from '@renkei/connector-salesforce';
import type { MCPToolContext } from '../common';
import type { SalesforceAuth } from '../salesforce/salesforce-auth';
import { errText, rec, recs, str, textResult } from '../salesforce/client';
import { resolveObject } from '../salesforce/schema';
import { objectField } from '../salesforce/fields';
import { toolingQuery } from '@/lib/salesforce-admin/plan';
import {
  findRecordType,
  listBusinessProcesses,
  listRecordTypes,
  readBusinessProcess,
  readRecordType,
} from '@/lib/salesforce-admin/whole-components';

export function registerAdminRecordTypeTools(
  server: McpServer,
  context: MCPToolContext,
  auth: SalesforceAuth
): void {
  server.registerTool(
    'salesforce_admin_get_record_type',
    {
      title: 'Salesforce Admin · Read — Record types',
      description:
        'An object’s record types — active or not, their business process (Opportunity, Lead, ' +
        'Case), description; with `recordType`, what that one offers of each picklist and the ' +
        'layout each profile sees for it.',
      annotations: { readOnlyHint: true },
      inputSchema: z.object({
        object: objectField,
        recordType: z.string().optional().describe('A record type’s API name or label.'),
      }),
    },
    async (args) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const describe = await resolveObject(context, access, args.object);
      if (typeof describe === 'string') return errText(describe);
      const types = await listRecordTypes(context, access, describe.name);
      if (typeof types === 'string') return errText(types);
      const processes = PROCESS_OBJECTS[describe.name]
        ? await listBusinessProcesses(context, access, describe.name)
        : [];
      const processName = (id: string) =>
        Array.isArray(processes) ? processes.find((p) => p.id === id)?.name : undefined;

      if (!args.recordType) {
        if (types.length === 0)
          return textResult(`${describe.name} has no record types: everyone uses the master.`);
        return textResult(
          [
            `${describe.label} (${describe.name}) record types:`,
            ...types.map(
              (rt) =>
                `• ${rt.label} (${rt.developerName})${rt.active ? '' : ', inactive'}${
                  rt.businessProcessId
                    ? ` — ${processName(rt.businessProcessId) ?? 'a process'}`
                    : ''
                }${rt.description ? `\n  ${rt.description}` : ''}`
            ),
            ...(Array.isArray(processes) && processes.length
              ? [
                  '',
                  `Its ${PROCESS_OBJECTS[describe.name]}es: ${processes.map((p) => p.name).join(', ')}.`,
                ]
              : []),
          ].join('\n')
        );
      }

      const rt = findRecordType(types, args.recordType);
      if (typeof rt === 'string') return errText(rt);
      const live = await readRecordType(context, access, rt.id);
      if (typeof live === 'string') return errText(live);
      if (!live) return errText(`The record type ${rt.label} is gone.`);
      const assigned = await toolingQuery(
        context,
        access,
        `SELECT Profile.Name, Layout.Name FROM ProfileLayout WHERE RecordTypeId = ${soqlString(rt.id)}`
      );
      const lines = [
        `Record type ${rt.label} (${describe.name}.${rt.developerName})${rt.active ? '' : ' — inactive'}`,
        ...(rt.description ? [rt.description] : []),
        ...(rt.businessProcessId
          ? [
              `${PROCESS_OBJECTS[describe.name]}: ${processName(rt.businessProcessId) ?? rt.businessProcessId}`,
            ]
          : []),
        '',
        'Picklists it offers:',
        ...recordTypePicklists(live.metadata).map((p) => `• ${p.picklist}: ${p.values.join(', ')}`),
      ];
      if (rt.businessProcessId) {
        const process = await readBusinessProcess(context, access, rt.businessProcessId);
        if (process && typeof process !== 'string') {
          lines.push(
            `• (from the process) ${recs(process.metadata.values)
              .map((v) => (v.default === true ? `${str(v.fullName)} (default)` : str(v.fullName)))
              .join(', ')}`
          );
        }
      }
      lines.push(
        '',
        'Layout by profile:',
        ...(assigned.ok
          ? assigned.records.length
            ? assigned.records.map(
                (r) => `• ${str(rec(r.Profile).Name)}: ${str(rec(r.Layout).Name)}`
              )
            : ['• none assigned']
          : [`• could not be read: ${assigned.error}`])
      );
      return textResult(lines.join('\n'));
    }
  );
}
