/**
 * Picklists, wherever their values live: a custom field's own values, a
 * global value set (every field on it changes together), or a standard
 * value set (Lead Source, Industry, Stage… — some shared by several
 * objects' fields). Reading one shows its values, active or not, and what
 * each record type offers; a proposal changes the values, and which record
 * types offer them — for Stage and the Status fields, through each record
 * type's business process, which is where Salesforce keeps those.
 *
 * Every part is read whole and written back whole with only the change
 * merged in (@renkei/connector-salesforce picklists.ts), each guarded by a
 * hash of what was read; values are never deleted.
 */

import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';
import {
  fieldsOfValueSet,
  processOf,
  recordTypePicklists,
  soqlString,
  standardValueSetOf,
} from '@renkei/connector-salesforce';
import type { MCPToolContext } from '../common';
import type { SalesforceAuth } from '../salesforce/salesforce-auth';
import { errText, rec, recs, str, textResult, type SalesforceAccess } from '../salesforce/client';
import { resolveObject } from '../salesforce/schema';
import { readCustomField, toolingQuery, type LiveCustomField } from '@/lib/salesforce-admin/plan';
import {
  listRecordTypes,
  readBusinessProcess,
  readGlobalValueSet,
  readRecordType,
  readStandardValueSet,
  type LiveGlobalValueSet,
  type LiveStandardValueSet,
} from '@/lib/salesforce-admin/whole-components';

type Json = Record<string, unknown>;

/** Where a picklist's values live, as read. */
type Target =
  | { source: 'local'; object: string; label: string; field: string; live: LiveCustomField }
  | { source: 'global'; object?: string; label?: string; field?: string; set: LiveGlobalValueSet }
  | {
      source: 'standard';
      object: string;
      label: string;
      field: string;
      set: LiveStandardValueSet;
    };

const PICKLIST_TYPES = new Set(['picklist', 'multipicklist']);

/** The picklist named, or why not. */
async function resolvePicklist(
  context: MCPToolContext,
  access: SalesforceAccess,
  input: { object?: string; field?: string; valueSet?: string }
): Promise<Target | string> {
  if (!input.field) {
    if (!input.valueSet) return 'Name the picklist: object and field, or a global valueSet.';
    if (input.object) return 'With object, name the field too.';
    const set = await readGlobalValueSet(context, access, input.valueSet.trim());
    if (typeof set === 'string') return set;
    if (!set) return `No global value set ${input.valueSet} in this org.`;
    return { source: 'global', set };
  }
  if (!input.object) return 'Name the object the field is on.';
  const describe = await resolveObject(context, access, input.object);
  if (typeof describe === 'string') return describe;
  const field = describe.fields.find(
    (f) => f.name.toLowerCase() === input.field?.trim().toLowerCase()
  );
  if (!field) return `${describe.name} has no field ${input.field} that you can see.`;
  if (!PICKLIST_TYPES.has(field.type)) return `${describe.name}.${field.name} is not a picklist.`;
  const where = { object: describe.name, label: describe.label, field: field.name };

  if (!field.custom) {
    const setName = standardValueSetOf(describe.name, field.name);
    if (!setName) {
      return `${describe.name}.${field.name} is a standard picklist whose values Salesforce manages; they are not changed here.`;
    }
    const set = await readStandardValueSet(context, access, setName, describe.name, field.name);
    if (typeof set === 'string') return set;
    return { source: 'standard', ...where, set };
  }
  const live = await readCustomField(context, access, describe.name, field.name);
  if (typeof live === 'string') return live;
  if (!live) return `${describe.name} has no custom field ${field.name}.`;
  const shared = str(rec(live.metadata.valueSet).valueSetName);
  if (shared) {
    const set = await readGlobalValueSet(context, access, shared);
    if (typeof set === 'string') return set;
    if (!set)
      return `${describe.name}.${field.name} uses the global value set ${shared}, which could not be read.`;
    return { source: 'global', ...where, set };
  }
  return { source: 'local', ...where, live };
}

/** Each value as metadata holds it: name, label, default, active. */
function valueEntries(target: Target): Json[] {
  switch (target.source) {
    case 'local':
      return recs(rec(rec(target.live.metadata.valueSet).valueSetDefinition).value);
    case 'global':
      return recs(target.set.metadata.customValue);
    case 'standard':
      return target.set.values.map((v) => ({
        fullName: v.value,
        label: v.label,
        default: v.default,
        ...(v.flags ?? {}),
      }));
  }
}

/** Where the values live, in words, with what else changes with them. */
async function sourceLine(
  context: MCPToolContext,
  access: SalesforceAccess,
  target: Target
): Promise<string> {
  switch (target.source) {
    case 'local':
      return `${target.object}.${target.field} has its own values.`;
    case 'standard': {
      const others = fieldsOfValueSet(target.set.set).filter(
        (f) => f.toLowerCase() !== `${target.object}.${target.field}`.toLowerCase()
      );
      return `${target.object}.${target.field} takes its values from the standard value set ${target.set.set}${others.length ? `, which ${others.join(', ')} also use — a change here changes them too` : ''}.`;
    }
    case 'global': {
      const users = await toolingQuery(
        context,
        access,
        `SELECT MetadataComponentName, MetadataComponentType FROM MetadataComponentDependency WHERE RefMetadataComponentId = ${soqlString(target.set.id)} AND MetadataComponentType = 'CustomField'`
      );
      const fields = users.ok ? users.records.map((r) => str(r.MetadataComponentName)) : [];
      return `${target.field ? `${target.object}.${target.field} uses` : 'This is'} the global value set ${target.set.name} (“${target.set.label}”)${
        fields.length ? `, used by ${fields.join(', ')}` : ''
      } — a change to its values changes every field on it.`;
    }
  }
}

function valueLine(entry: Json): string {
  const name = str(entry.fullName);
  const label = str(entry.label);
  const flags = [
    entry.default === true && 'default',
    entry.isActive === false && 'inactive',
    typeof entry.probability === 'number' && `${entry.probability}%`,
    str(entry.forecastCategory) && `forecast ${str(entry.forecastCategory)}`,
    entry.won === true ? 'won' : entry.closed === true && 'closed',
    entry.converted === true && 'converted',
    entry.highPriority === true && 'high priority',
  ].filter(Boolean);
  return `• ${name}${label && label !== name ? ` — shown as “${label}”` : ''}${flags.length ? ` (${flags.join(', ')})` : ''}`;
}

export function registerAdminPicklistTools(
  server: McpServer,
  context: MCPToolContext,
  auth: SalesforceAuth
): void {
  server.registerTool(
    'salesforce_admin_get_picklist',
    {
      title: 'Salesforce Admin · Read — A picklist’s values',
      description:
        'A picklist’s values, active and inactive, with labels and the default; where they live ' +
        '(the field’s own, a global value set and the fields that share it, or a standard value ' +
        'set such as Lead Source or Stage, with the other fields on it); and what each record ' +
        'type offers — for Stage and the Status fields, each record type’s business process. ' +
        'Name object and field, or a global value set alone.',
      annotations: { readOnlyHint: true },
      inputSchema: z.object({
        object: z.string().optional().describe('The object’s API name or label.'),
        field: z.string().optional().describe('The picklist field’s API name.'),
        valueSet: z.string().optional().describe('A global value set’s API name, alone.'),
      }),
    },
    async (args) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const target = await resolvePicklist(context, access, args);
      if (typeof target === 'string') return errText(target);
      const lines = [await sourceLine(context, access, target), '', 'Values:'];
      lines.push(...valueEntries(target).map(valueLine));
      if (target.object && target.field) {
        lines.push('', ...(await availabilityLines(context, access, target.object, target.field)));
      }
      return textResult(lines.join('\n'));
    }
  );
}

/** What each record type (or its process) offers of this picklist, in lines. */
async function availabilityLines(
  context: MCPToolContext,
  access: SalesforceAccess,
  object: string,
  field: string
): Promise<string[]> {
  const types = await listRecordTypes(context, access, object);
  if (typeof types === 'string') return [`Record types could not be read: ${types}`];
  if (types.length === 0) return [`${object} has no record types: every value is offered.`];
  const process = processOf(object, field);
  const lines = [process ? `By record type (through each one’s ${process}):` : 'By record type:'];
  const seen = new Map<string, string>();
  for (const rt of types.slice(0, 20)) {
    const head = `• ${rt.label} (${rt.developerName})${rt.active ? '' : ', inactive'}`;
    if (process) {
      if (!rt.businessProcessId) {
        lines.push(`${head}: no ${process}`);
        continue;
      }
      const cached = seen.get(rt.businessProcessId);
      if (cached) {
        lines.push(`${head}: ${cached}`);
        continue;
      }
      const live = await readBusinessProcess(context, access, rt.businessProcessId);
      const offered =
        live && typeof live !== 'string'
          ? `${live.name}: ${recs(live.metadata.values)
              .map((v) => (v.default === true ? `${str(v.fullName)} (default)` : str(v.fullName)))
              .join(', ')}`
          : 'could not be read';
      seen.set(rt.businessProcessId, offered);
      lines.push(`${head}: ${offered}`);
      continue;
    }
    const live = await readRecordType(context, access, rt.id);
    if (!live || typeof live === 'string') {
      lines.push(`${head}: could not be read`);
      continue;
    }
    const entry = recordTypePicklists(live.metadata).find(
      (p) => p.picklist.toLowerCase() === field.toLowerCase()
    );
    lines.push(
      `${head}: ${entry ? entry.values.join(', ') : 'does not list it (Salesforce’s default)'}`
    );
  }
  if (types.length > 20) lines.push(`…and ${types.length - 20} more.`);
  return lines;
}
