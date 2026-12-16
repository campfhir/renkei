/**
 * invariant: each read gives the hash a `component-unchanged` precondition
 * compares on apply (plan.ts).
 *
 * vendor: record types and processes come from the Tooling API's `Metadata`
 * (a one-row query each); a global value set likewise. A standard value
 * set has no whole read anywhere, so it is assembled from the field's
 * describe and, for the sets with flags (stages, statuses, priorities),
 * the status objects that carry them. A custom report type has no Tooling
 * API object at all, so it is read with the Metadata API's SOAP
 * readMetadata, whose envelope (the session goes in it) the delegate
 * writes (apps/worker-delegate/src/salesforce-soap.ts). A report is read
 * the same way, by its folder and developer name.
 */

import {
  isDeveloperName,
  normalizeReport,
  normalizeReportType,
  readMetadataRecords,
  SALESFORCE_API_VERSION,
  soqlString,
  xmlEscape,
  type StandardValueRead,
} from '@renkei/connector-salesforce';
import { refusalTextOf } from '@/lib/grant-refusals';
import {
  rec,
  sfQuery,
  str,
  type SalesforceAccess,
  type SalesforceCallContext,
} from '@/lib/mcp-tools/salesforce/client';
import { describeObject, invalidateDescribe } from '@/lib/mcp-tools/salesforce/schema';
import { fingerprintOf, toolingQuery } from './tooling';

export interface LiveReportType {
  /** invariant: the developer name, without `__c`. */
  name: string;
  /** invariant: as readMetadata gives it, sections and their columns always arrays. */
  metadata: Record<string, unknown>;
  fingerprint: string;
}

export async function readReportType(
  context: SalesforceCallContext,
  access: SalesforceAccess,
  name: string
): Promise<LiveReportType | null | string> {
  const developerName = name.trim().replace(/__c$/i, '');
  if (!isDeveloperName(developerName, 50)) return `${name} is not a report type’s API name.`;
  let response: Response;
  try {
    response = await access.auth(
      `${access.instanceUrl}/services/Soap/m/${SALESFORCE_API_VERSION}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'text/xml; charset=UTF-8' },
        body:
          '<readMetadata xmlns="http://soap.sforce.com/2006/04/metadata">' +
          `<type>ReportType</type><fullNames>${developerName}</fullNames></readMetadata>`,
        signal: AbortSignal.timeout(60_000),
      }
    );
  } catch (error) {
    return `Could not reach Salesforce to read the report type: ${error instanceof Error ? error.message : String(error)}`;
  }
  const refused = refusalTextOf(response, 'Salesforce Admin');
  if (refused) return refused;
  const read = readMetadataRecords(await response.text().catch(() => ''));
  if (!Array.isArray(read)) return `Salesforce would not read the report type: ${read.fault}`;
  const record = read[0];
  if (!record || !record.baseObject) return null;
  const metadata = normalizeReportType(record);
  return { name: developerName, metadata, fingerprint: fingerprintOf(metadata) };
}

export interface LiveMetadata {
  fullName: string;
  /** vendor: as readMetadata gives it: a repeated element is an array, one alone an object. */
  metadata: Record<string, unknown>;
  fingerprint: string;
}

/**
 * why: for the components a deploy replaces whole and the Tooling API does
 * not hand over (a permission set's record types, a profile's login hours
 * and IP ranges).
 */
export async function readWholeMetadata(
  context: SalesforceCallContext,
  access: SalesforceAccess,
  type: 'PermissionSet' | 'Profile',
  fullName: string
): Promise<LiveMetadata | null | string> {
  const what = type === 'Profile' ? 'profile' : 'permission set';
  let response: Response;
  try {
    response = await access.auth(
      `${access.instanceUrl}/services/Soap/m/${SALESFORCE_API_VERSION}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'text/xml; charset=UTF-8' },
        body:
          '<readMetadata xmlns="http://soap.sforce.com/2006/04/metadata">' +
          `<type>${type}</type><fullNames>${xmlEscape(fullName)}</fullNames></readMetadata>`,
        signal: AbortSignal.timeout(60_000),
      }
    );
  } catch (error) {
    return `Could not reach Salesforce to read the ${what}: ${error instanceof Error ? error.message : String(error)}`;
  }
  const refused = refusalTextOf(response, 'Salesforce Admin');
  if (refused) return refused;
  const read = readMetadataRecords(await response.text().catch(() => ''));
  if (!Array.isArray(read)) return `Salesforce would not read the ${what}: ${read.fault}`;
  const record = read[0];
  if (!record) return null;
  return { fullName, metadata: record, fingerprint: fingerprintOf(record) };
}

export interface LiveReport {
  /** example: `Folder/Developer_Name`, as a deploy names it. */
  fullName: string;
  /** invariant: as readMetadata gives it, the lists a change touches always arrays. */
  metadata: Record<string, unknown>;
  fingerprint: string;
}

const REPORT_FULL_NAME = /^[A-Za-z][A-Za-z0-9_]{0,79}\/[A-Za-z][A-Za-z0-9_]{0,79}$/;

/**
 * example: `Program_Reports/Visits_by_Outcome` names a report by its
 * folder's and its own developer name.
 */
export async function readReport(
  context: SalesforceCallContext,
  access: SalesforceAccess,
  fullName: string
): Promise<LiveReport | null | string> {
  if (!REPORT_FULL_NAME.test(fullName)) return `${fullName} is not a report’s folder and API name.`;
  let response: Response;
  try {
    response = await access.auth(
      `${access.instanceUrl}/services/Soap/m/${SALESFORCE_API_VERSION}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'text/xml; charset=UTF-8' },
        body:
          '<readMetadata xmlns="http://soap.sforce.com/2006/04/metadata">' +
          `<type>Report</type><fullNames>${fullName}</fullNames></readMetadata>`,
        signal: AbortSignal.timeout(60_000),
      }
    );
  } catch (error) {
    return `Could not reach Salesforce to read the report: ${error instanceof Error ? error.message : String(error)}`;
  }
  const refused = refusalTextOf(response, 'Salesforce Admin');
  if (refused) return refused;
  const read = readMetadataRecords(await response.text().catch(() => ''));
  if (!Array.isArray(read)) return `Salesforce would not read the report: ${read.fault}`;
  const record = read[0];
  if (!record || !record.reportType) return null;
  const metadata = normalizeReport(record);
  return { fullName, metadata, fingerprint: fingerprintOf(metadata) };
}

export interface RecordTypeRef {
  id: string;
  label: string;
  developerName: string;
  active: boolean;
  businessProcessId: string;
  description: string;
}

/** invariant: not the master. */
export async function listRecordTypes(
  context: SalesforceCallContext,
  access: SalesforceAccess,
  object: string
): Promise<RecordTypeRef[] | string> {
  const found = await sfQuery(
    context,
    access,
    `SELECT Id, Name, DeveloperName, IsActive, BusinessProcessId, Description FROM RecordType WHERE SobjectType = ${soqlString(object)} ORDER BY Name`
  );
  if (!found.ok) return found.error;
  return found.records.map((row) => ({
    id: str(row.Id),
    label: str(row.Name),
    developerName: str(row.DeveloperName),
    active: row.IsActive === true,
    businessProcessId: str(row.BusinessProcessId),
    description: str(row.Description),
  }));
}

export function findRecordType(types: RecordTypeRef[], ref: string): RecordTypeRef | string {
  const wanted = ref.trim().toLowerCase();
  const match = types.find(
    (rt) => rt.developerName.toLowerCase() === wanted || rt.label.toLowerCase() === wanted
  );
  if (match) return match;
  return types.length === 0
    ? 'That object has no record types.'
    : `No record type "${ref}": the object’s are ${types.map((rt) => `${rt.label} (${rt.developerName})`).join(', ')}.`;
}

export interface LiveWhole {
  id: string;
  /**
   * invariant: the member name within its object (a record type's developer name, a process's name).
   */
  name: string;
  metadata: Record<string, unknown>;
  fingerprint: string;
}

async function oneMetadataRow(
  context: SalesforceCallContext,
  access: SalesforceAccess,
  soql: string
): Promise<Record<string, unknown> | null | string> {
  const found = await toolingQuery(context, access, soql);
  if (!found.ok) return found.error;
  return found.records[0] ?? null;
}

export async function readRecordType(
  context: SalesforceCallContext,
  access: SalesforceAccess,
  id: string
): Promise<LiveWhole | null | string> {
  const row = await oneMetadataRow(
    context,
    access,
    `SELECT Id, DeveloperName, FullName, Metadata FROM RecordType WHERE Id = ${soqlString(id)} LIMIT 1`
  );
  if (!row || typeof row === 'string') return row;
  const metadata = rec(row.Metadata);
  return {
    id: str(row.Id),
    name: str(row.DeveloperName) || (str(row.FullName).split('.').pop() ?? ''),
    metadata,
    fingerprint: fingerprintOf(metadata),
  };
}

export async function readBusinessProcess(
  context: SalesforceCallContext,
  access: SalesforceAccess,
  id: string
): Promise<LiveWhole | null | string> {
  const row = await oneMetadataRow(
    context,
    access,
    `SELECT Id, Name, FullName, Metadata FROM BusinessProcess WHERE Id = ${soqlString(id)} LIMIT 1`
  );
  if (!row || typeof row === 'string') return row;
  const metadata = rec(row.Metadata);
  return {
    id: str(row.Id),
    name: str(row.Name) || (str(row.FullName).split('.').pop() ?? ''),
    metadata,
    fingerprint: fingerprintOf(metadata),
  };
}

/** vendor: Opportunity, Lead, Case and Solution are the objects with business processes. */
export async function listBusinessProcesses(
  context: SalesforceCallContext,
  access: SalesforceAccess,
  object: string
): Promise<{ id: string; name: string; active: boolean }[] | string> {
  const found = await sfQuery(
    context,
    access,
    `SELECT Id, Name, IsActive FROM BusinessProcess WHERE TableEnumOrId = ${soqlString(object)} ORDER BY Name`
  );
  if (!found.ok) return found.error;
  return found.records.map((row) => ({
    id: str(row.Id),
    name: str(row.Name),
    active: row.IsActive === true,
  }));
}

export interface LiveGlobalValueSet extends LiveWhole {
  label: string;
}

/** invariant: the member name keeps any namespace. */
export async function readGlobalValueSet(
  context: SalesforceCallContext,
  access: SalesforceAccess,
  name: string
): Promise<LiveGlobalValueSet | null | string> {
  const [namespace, developerName] = name.includes('__') ? name.split('__', 2) : ['', name];
  const row = await oneMetadataRow(
    context,
    access,
    `SELECT Id, DeveloperName, MasterLabel, NamespacePrefix, Metadata FROM GlobalValueSet WHERE DeveloperName = ${soqlString(developerName)}${namespace ? ` AND NamespacePrefix = ${soqlString(namespace)}` : ''} LIMIT 1`
  );
  if (!row || typeof row === 'string') return row;
  const metadata = rec(row.Metadata);
  const prefix = str(row.NamespacePrefix);
  return {
    id: str(row.Id),
    name: prefix ? `${prefix}__${str(row.DeveloperName)}` : str(row.DeveloperName),
    label: str(row.MasterLabel),
    metadata,
    fingerprint: fingerprintOf(metadata),
  };
}

/** vendor: the Metadata API's forecast categories, from the names OpportunityStage reports. */
function forecastCategory(name: string): string {
  switch (name) {
    case 'Best Case':
      return 'BestCase';
    case 'Commit':
      return 'Forecast';
    default:
      return name.replace(/\s+/g, '');
  }
}

/** invariant: the status object carrying a set's flags, with how to read each row's. */
const STATUS_OBJECTS: Record<
  string,
  {
    soql: string;
    flags: (row: Record<string, unknown>) => Record<string, string | number | boolean>;
  }
> = {
  OpportunityStage: {
    soql: 'SELECT ApiName, MasterLabel, IsActive, IsClosed, IsWon, ForecastCategoryName, DefaultProbability, SortOrder FROM OpportunityStage ORDER BY SortOrder',
    flags: (row) => ({
      closed: row.IsClosed === true,
      won: row.IsWon === true,
      forecastCategory: forecastCategory(str(row.ForecastCategoryName)),
      probability: typeof row.DefaultProbability === 'number' ? row.DefaultProbability : 0,
    }),
  },
  LeadStatus: {
    soql: 'SELECT ApiName, MasterLabel, IsConverted, IsDefault, SortOrder FROM LeadStatus ORDER BY SortOrder',
    flags: (row) => ({ converted: row.IsConverted === true }),
  },
  CaseStatus: {
    soql: 'SELECT ApiName, MasterLabel, IsClosed, IsDefault, SortOrder FROM CaseStatus ORDER BY SortOrder',
    flags: (row) => ({ closed: row.IsClosed === true }),
  },
  TaskStatus: {
    soql: 'SELECT ApiName, MasterLabel, IsClosed, IsDefault, SortOrder FROM TaskStatus ORDER BY SortOrder',
    flags: (row) => ({ closed: row.IsClosed === true }),
  },
  TaskPriority: {
    soql: 'SELECT ApiName, MasterLabel, IsHighPriority, IsDefault, SortOrder FROM TaskPriority ORDER BY SortOrder',
    flags: (row) => ({ highPriority: row.IsHighPriority === true }),
  },
};

export interface LiveStandardValueSet {
  set: string;
  values: StandardValueRead[];
  fingerprint: string;
}

/**
 * vendor: the describe gives only a field's active values. Each value's
 * flags come from its status object where the set has them, and the stages
 * come with their inactive ones too.
 */
export async function readStandardValueSet(
  context: SalesforceCallContext,
  access: SalesforceAccess,
  set: string,
  object: string,
  field: string
): Promise<LiveStandardValueSet | string> {
  invalidateDescribe(access, object);
  const describe = await describeObject(context, access, object);
  if (typeof describe === 'string') return describe;
  const described = describe.fields.find((f) => f.name.toLowerCase() === field.toLowerCase());
  if (!described) return `${object} has no field ${field} that you can see.`;
  let values: StandardValueRead[] = (described.picklistValues ?? []).map((entry) => ({
    value: entry.value,
    label: entry.label,
    default: entry.defaultValue === true,
  }));
  const status = STATUS_OBJECTS[set];
  if (status) {
    const found = await sfQuery(context, access, status.soql);
    if (!found.ok) return found.error;
    const rows = found.records;
    const flagsOf = (value: string) => {
      const row = rows.find((r) => str(r.ApiName) === value);
      return row ? status.flags(row) : undefined;
    };
    values = values.map((entry) => {
      const flags = flagsOf(entry.value);
      return flags ? { ...entry, flags } : entry;
    });
    if (set === 'OpportunityStage') {
      // why: the stages the describe leaves out (inactive), so the set keeps them inactive.
      for (const row of rows) {
        if (row.IsActive === false && !values.some((v) => v.value === str(row.ApiName))) {
          values.push({
            value: str(row.ApiName),
            label: str(row.MasterLabel),
            default: false,
            flags: { ...status.flags(row), isActive: false },
          });
        }
      }
    }
  }
  return { set, values, fingerprint: fingerprintOf(values) };
}

/**
 * vendor: a profile's Metadata API file has a full name of its own ("Admin" for System Administrator).
 */
export async function readProfile(
  context: SalesforceCallContext,
  access: SalesforceAccess,
  name: string
): Promise<{ id: string; name: string; fullName: string } | string> {
  const row = await oneMetadataRow(
    context,
    access,
    `SELECT Id, Name, FullName FROM Profile WHERE Name = ${soqlString(name.trim())} LIMIT 1`
  );
  if (typeof row === 'string') return row;
  if (!row) return `No profile "${name}" in this org.`;
  return { id: str(row.Id), name: str(row.Name), fullName: str(row.FullName) || str(row.Name) };
}
