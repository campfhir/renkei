/**
 * What a change request holds, and what has to still be true when it is
 * applied.
 *
 * A proposal stores the exact deployment — `files` (the manifest and the
 * component files) and `members`; empty for a change that is data only —
 * beside a readable `components` list for the review page, the
 * `preconditions` it was built on, and `dataSteps`: what runs after the
 * deploy succeeds, as data rather than metadata — field and object access
 * in permission sets, tab visibility, and permission set assignments. Access is data
 * (FieldPermissions, ObjectPermissions) because a permission set deployed
 * as metadata replaces itself whole and would drop everything the package
 * did not list; each step reads the live row when it runs and updates it
 * or inserts one.
 *
 * Preconditions are re-read live on apply, and any that no longer holds
 * stops the apply before anything deploys: a field or object someone else
 * created in the meantime, a rule, field or layout edited since it was read
 * (by a hash of its metadata), a permission set created under the name.
 */

import { soqlString, type PackageMember } from '@renkei/connector-salesforce';
import {
  rec,
  sfQuery,
  str,
  type SalesforceAccess,
  type SalesforceCallContext,
  type SalesforceResult,
} from '@/lib/mcp-tools/salesforce/client';
import { entityKey, fingerprintOf, toolingQuery } from './tooling';

export { entityKey, fingerprintOf, toolingQuery } from './tooling';

/** One line of a component on the review page: a value, or old → new. */
export interface ViewRow {
  label: string;
  value: string;
  from?: string;
}

export interface ComponentView {
  /** CustomField, ValidationRule, Layout, CustomObject, CustomTab, PermissionSet… */
  type: string;
  /** `Object.Member`, a layout's full name, an object's API name. */
  name: string;
  /** 'delete' takes the component out of the org (a destructive deploy). */
  action: 'create' | 'update' | 'delete';
  rows: ViewRow[];
}

export type Precondition =
  | { kind: 'field-absent'; object: string; field: string }
  | { kind: 'rule-absent'; object: string; rule: string }
  | { kind: 'rule-unchanged'; object: string; rule: string; fingerprint: string }
  | { kind: 'field-unchanged'; object: string; field: string; fingerprint: string }
  | { kind: 'layout-unchanged'; object: string; layout: string; fingerprint: string }
  | { kind: 'layout-absent'; object: string; layout: string }
  | { kind: 'object-absent'; object: string }
  | { kind: 'record-type-absent'; object: string; name: string }
  | {
      kind: 'component-unchanged';
      type: WholeComponent;
      /** The object (record types, processes, a standard set's field). */
      object: string;
      /** The record type's developer name, the process's or global set's name, a standard set's field. */
      name: string;
      fingerprint: string;
    }
  | { kind: 'permission-set-absent'; name: string }
  | { kind: 'profile-absent'; name: string }
  /** A custom report type's developer name, without `__c`. */
  | { kind: 'report-type-absent'; name: string }
  | { kind: 'report-folder-absent'; folder: string }
  /** A report's developer name in a folder (by the folder's developer name). */
  | { kind: 'report-absent'; folder: string; name: string };

/** Components read whole and written back whole, checked by a hash on apply. */
export type WholeComponent =
  | 'RecordType'
  | 'BusinessProcess'
  | 'GlobalValueSet'
  | 'StandardValueSet'
  | 'ReportType'
  | 'Report'
  | 'PermissionSet'
  | 'Profile';

export interface Access {
  read: boolean;
  edit: boolean;
}

export interface ObjectAccess {
  read: boolean;
  create: boolean;
  edit: boolean;
  delete: boolean;
  viewAll: boolean;
  modifyAll: boolean;
}

export type DataStep =
  | ({
      kind: 'field-permission';
      permissionSetId: string;
      permissionSetName: string;
      object: string;
      /** The field's API name, without the object. */
      field: string;
      /**
       * Set when the step takes access away, which a grant never does:
       * 'all' leaves none, 'edit' leaves read. A step without it only adds.
       */
      remove?: 'all' | 'edit';
    } & Access)
  | ({
      kind: 'object-permission';
      permissionSetId: string;
      permissionSetName: string;
      object: string;
      /**
       * Set when the step takes rights away: the rights given are what is
       * left (none of them: the row goes). A step without it only adds.
       */
      remove?: true;
    } & ObjectAccess)
  | {
      kind: 'tab-visibility';
      permissionSetId: string;
      permissionSetName: string;
      /** The tab's name: a custom object's API name for its tab. */
      tab: string;
      /** DefaultOn: in the app's navigation; DefaultOff: on All Tabs only. */
      visibility: 'DefaultOn' | 'DefaultOff';
      /** Set when the step stops showing the tab instead. */
      remove?: true;
    }
  | {
      /** An app the set or profile may open (a SetupEntityAccess row), or no longer may. */
      kind: 'app-visibility';
      permissionSetId: string;
      permissionSetName: string;
      /** The app's id (AppDefinition.DurableId). */
      appId: string;
      app: string;
      remove?: true;
    }
  | {
      /** A permission set's label or description. */
      kind: 'permission-set-details';
      permissionSetId: string;
      permissionSetName: string;
      label?: string;
      description?: string;
    }
  | {
      kind: 'permission-set-delete';
      permissionSetId: string;
      permissionSetName: string;
    }
  | {
      /** A system permission (Permissions… on the set's or profile's own row) turned on or off. */
      kind: 'system-permission';
      permissionSetId: string;
      permissionSetName: string;
      /** The row that carries it: the permission set's, or the profile's. */
      target: 'PermissionSet' | 'Profile';
      targetId: string;
      /** The field's API name: PermissionsViewSetup. */
      permission: string;
      label: string;
      enabled: boolean;
    }
  | {
      /** A permission set put into a permission set group, or taken out of it. */
      kind: 'group-member';
      permissionSetId: string;
      permissionSetName: string;
      groupId: string;
      group: string;
      remove?: true;
    }
  | {
      kind: 'assign';
      permissionSetId: string;
      permissionSetName: string;
      userId: string;
      userName: string;
    }
  | {
      kind: 'unassign';
      permissionSetId: string;
      permissionSetName: string;
      userId: string;
      userName: string;
    };

export interface MetadataPayload {
  /** Empty for a change that is data only (assignments, access on an existing set). */
  files: Record<string, string>;
  members: PackageMember[];
  components: ComponentView[];
  preconditions: Precondition[];
  dataSteps: DataStep[];
}

/** Whether a payload deploys anything, or is data steps alone. */
export function deploys(payload: MetadataPayload): boolean {
  return Boolean(payload.files['package.xml']) && payload.members.length > 0;
}

/**
 * Whether the Reports API's answer for one report type says there is no
 * such type. Salesforce answers 400 BAD_REQUEST ("Specify a valid report
 * type. X__c is not a report type.") rather than 404 for a name that names
 * nothing, so both mean absent; any other failure is a failure.
 */
export function isMissingReportType(result: SalesforceResult): boolean {
  if (result.ok) return false;
  if (result.status === 404) return true;
  return (
    result.status === 400 &&
    result.errors.some(
      (error) =>
        error.errorCode === 'BAD_REQUEST' && /not a (valid )?report type/i.test(error.message)
    )
  );
}

export interface ReportFolder {
  id: string;
  name: string;
  developerName: string;
  accessType: string;
}

/** The org's report folders the person can see, by name (private ones are not folders here). */
export async function listReportFolders(
  context: SalesforceCallContext,
  access: SalesforceAccess,
  match?: string
): Promise<ReportFolder[] | string> {
  const where = match
    ? ` AND (DeveloperName = ${soqlString(match)} OR Name = ${soqlString(match)})`
    : ` AND DeveloperName != null`;
  const found = await sfQuery(
    context,
    access,
    `SELECT Id, Name, DeveloperName, AccessType FROM Folder WHERE Type = 'Report'${where} ORDER BY Name LIMIT 200`
  );
  if (!found.ok) return found.error;
  return found.records.map((row) => ({
    id: str(row.Id),
    name: str(row.Name),
    developerName: str(row.DeveloperName),
    accessType: str(row.AccessType),
  }));
}

export interface ReportRef {
  id: string;
  name: string;
  developerName: string;
  /** The folder it is in: its name, and its developer name for a deploy. */
  folder: ReportFolder;
}

/**
 * The reports of this name or API name in the org's report folders,
 * optionally in one folder (by its name or API name). A report in a
 * person's private folder or in Unfiled Public Reports is in none of them.
 */
export async function findReports(
  context: SalesforceCallContext,
  access: SalesforceAccess,
  report: string,
  folder?: string
): Promise<ReportRef[] | string> {
  const folders = await listReportFolders(context, access, folder);
  if (typeof folders === 'string') return folders;
  if (folders.length === 0) return [];
  const found = await sfQuery(
    context,
    access,
    `SELECT Id, Name, DeveloperName, OwnerId FROM Report WHERE DeveloperName = ${soqlString(report)} OR Name = ${soqlString(report)} ORDER BY Name LIMIT 50`
  );
  if (!found.ok) return found.error;
  return found.records.flatMap((row) => {
    const home = folders.find((f) => f.id === str(row.OwnerId));
    return home
      ? [
          {
            id: str(row.Id),
            name: str(row.Name),
            developerName: str(row.DeveloperName),
            folder: home,
          },
        ]
      : [];
  });
}

export interface LiveRule {
  id: string;
  name: string;
  active: boolean;
  description: string;
  formula: string;
  message: string;
  errorDisplayField: string;
  fingerprint: string;
}

/** One validation rule with its formula, from the Tooling API (Metadata needs a one-row query). */
export async function readValidationRule(
  context: SalesforceCallContext,
  access: SalesforceAccess,
  object: string,
  rule: string
): Promise<LiveRule | null | string> {
  const found = await toolingQuery(
    context,
    access,
    `SELECT Id, ValidationName, Active, Description, ErrorMessage, ErrorDisplayField, Metadata FROM ValidationRule WHERE EntityDefinition.QualifiedApiName = ${soqlString(object)} AND ValidationName = ${soqlString(rule)} LIMIT 1`
  );
  if (!found.ok) return found.error;
  const row = found.records[0];
  if (!row) return null;
  const metadata = rec(row.Metadata);
  return {
    id: str(row.Id),
    name: str(row.ValidationName),
    active: row.Active === true,
    description: str(row.Description),
    formula: str(metadata.errorConditionFormula),
    message: str(row.ErrorMessage) || str(metadata.errorMessage),
    errorDisplayField: str(row.ErrorDisplayField) || str(metadata.errorDisplayField),
    fingerprint: fingerprintOf(metadata),
  };
}

export interface LiveCustomField {
  id: string;
  /** `Object.Field__c`. */
  fullName: string;
  metadata: Record<string, unknown>;
  fingerprint: string;
}

/** A custom field's whole definition, from the Tooling API. */
export async function readCustomField(
  context: SalesforceCallContext,
  access: SalesforceAccess,
  object: string,
  field: string
): Promise<LiveCustomField | null | string> {
  if (!/__c$/i.test(field)) {
    return `${field} is a standard field; this changes custom fields (…__c) only.`;
  }
  const table = await entityKey(context, access, object);
  if (!table) return `There is no object ${object}.`;
  const found = await toolingQuery(
    context,
    access,
    `SELECT Id, FullName, Metadata FROM CustomField WHERE TableEnumOrId = ${soqlString(table)} AND DeveloperName = ${soqlString(field.replace(/__c$/i, ''))} LIMIT 1`
  );
  if (!found.ok) return found.error;
  const row = found.records[0];
  if (!row) return null;
  const metadata = rec(row.Metadata);
  return {
    id: str(row.Id),
    fullName: str(row.FullName) || `${object}.${field}`,
    metadata,
    fingerprint: fingerprintOf(metadata),
  };
}

export interface LayoutRef {
  id: string;
  name: string;
}

/** An object's page layouts, by name. */
export async function listLayouts(
  context: SalesforceCallContext,
  access: SalesforceAccess,
  object: string
): Promise<LayoutRef[] | string> {
  const table = await entityKey(context, access, object);
  if (!table) return `There is no object ${object}.`;
  const found = await toolingQuery(
    context,
    access,
    `SELECT Id, Name FROM Layout WHERE TableEnumOrId = ${soqlString(table)} ORDER BY Name`
  );
  if (!found.ok) return found.error;
  return found.records.map((row) => ({ id: str(row.Id), name: str(row.Name) }));
}

export interface LiveLayout {
  id: string;
  name: string;
  /** `Object-Layout Name`, the member name a deploy uses. */
  fullName: string;
  metadata: Record<string, unknown>;
  fingerprint: string;
}

/** One layout, whole, by its name (or the object's only layout when it has one). */
export async function readLayout(
  context: SalesforceCallContext,
  access: SalesforceAccess,
  object: string,
  name: string | undefined
): Promise<LiveLayout | string> {
  const layouts = await listLayouts(context, access, object);
  if (typeof layouts === 'string') return layouts;
  const wanted = name?.trim().toLowerCase();
  const match = wanted
    ? layouts.find((layout) => layout.name.toLowerCase() === wanted)
    : layouts.length === 1
      ? layouts[0]
      : undefined;
  if (!match) {
    return layouts.length === 0
      ? `${object} has no page layouts.`
      : `Name the layout: ${object}’s layouts are ${layouts.map((l) => `“${l.name}”`).join(', ')}.`;
  }
  const found = await toolingQuery(
    context,
    access,
    `SELECT Id, Name, FullName, Metadata FROM Layout WHERE Id = ${soqlString(match.id)} LIMIT 1`
  );
  if (!found.ok) return found.error;
  const row = found.records[0];
  if (!row) return `The layout “${match.name}” is gone.`;
  const metadata = rec(row.Metadata);
  return {
    id: match.id,
    name: match.name,
    fullName: str(row.FullName) || `${object}-${match.name}`,
    metadata,
    fingerprint: fingerprintOf(metadata),
  };
}

/** A permission set group, as the tools name one: its label and the sets it is made of. */
export interface PermissionSetGroupInfo {
  id: string;
  label: string;
  /**
   * The sets in it, by API name and label. `editable` is false for the
   * ones Salesforce ships with a licence (Type Standard) or a package
   * owns: they are in the group, and nobody changes what they grant.
   */
  sets: { name: string; label: string; editable: boolean }[];
}

/** Why a permission set group cannot take a change, and what can: the sets in it. */
export function groupRefusal(name: string, group: PermissionSetGroupInfo): string {
  const editable = group.sets.filter((set) => set.editable);
  const fixed = group.sets.length - editable.length;
  const named = editable.map((set) => `${set.label} (${set.name})`);
  const others =
    fixed > 0
      ? ` The other ${fixed} in the group ${fixed === 1 ? 'comes' : 'come'} with a Salesforce licence or a package and cannot be changed.`
      : '';
  return (
    `${name} is a permission set group${group.label && group.label !== name ? ` (“${group.label}”)` : ''}, not a permission set: ` +
    'Salesforce works out what a group grants from the permission sets in it, and refuses a change made to the group itself. ' +
    (named.length > 0
      ? `Make the change in ${named.length === 1 ? 'its permission set' : 'one of its permission sets'} ${named.join(', ')}, and everyone with the group gets it.${others} salesforce_admin_list_permission_set_groups reads the group.`
      : `None of the permission sets in it can be changed${fixed > 0 ? ' (they come with Salesforce licences or packages)' : ' (it has none yet)'}: create a permission set for this change and add it to the group in Setup.`)
  );
}

/**
 * A permission set by API name or label.
 *
 * A permission set group has a permission set row of its own, under the
 * group's name, holding what the group grants in total. Salesforce derives
 * it from the sets in the group and refuses any write to it ("its parent
 * is associated with a permission set group"). It reads as a permission
 * set, so it is told apart here and refused, naming the group's own sets
 * and the tools that read and change groups (resolvePermissionSetGroup).
 */
export async function resolvePermissionSet(
  context: SalesforceCallContext,
  access: SalesforceAccess,
  ref: string
): Promise<{ id: string; name: string } | string> {
  const literal = soqlString(ref.trim());
  const found = await sfQuery(
    context,
    access,
    `SELECT Id, Name, Label, Type, PermissionSetGroupId FROM PermissionSet WHERE IsOwnedByProfile = false AND (Name = ${literal} OR Label = ${literal}) LIMIT 3`
  );
  if (!found.ok) return found.error;
  if (found.records.length > 1) {
    return `"${ref}" names more than one permission set: ${found.records.map((r) => str(r.Name)).join(', ')}. Use the API name.`;
  }
  const row = found.records[0];
  if (!row) {
    return `No permission set "${ref}" in this org (a profile is named as profile, not permissionSet).`;
  }
  const set = { id: str(row.Id), name: str(row.Name) };
  const groupId = str(row.PermissionSetGroupId);
  if (!groupId && str(row.Type) !== 'Group') return set;

  const group: PermissionSetGroupInfo = {
    id: groupId,
    label: str(row.Label),
    sets: groupId ? await groupSets(context, access, groupId) : [],
  };
  return groupRefusal(set.name, group);
}

/** The permission sets in a group, and whether each is the org's own to change. */
async function groupSets(
  context: SalesforceCallContext,
  access: SalesforceAccess,
  groupId: string
): Promise<PermissionSetGroupInfo['sets']> {
  const members = await sfQuery(
    context,
    access,
    `SELECT PermissionSet.Name, PermissionSet.Label, PermissionSet.Type, PermissionSet.NamespacePrefix FROM PermissionSetGroupComponent WHERE PermissionSetGroupId = ${soqlString(groupId)} LIMIT 200`
  );
  if (!members.ok) return [];
  return members.records
    .map((member) => rec(member.PermissionSet))
    .filter((member) => str(member.Name))
    .map((member) => ({
      name: str(member.Name),
      label: str(member.Label) || str(member.Name),
      // Regular is the org's own set; anything else is Salesforce's or a package's.
      editable: (str(member.Type) || 'Regular') === 'Regular' && !str(member.NamespacePrefix),
    }))
    .sort((a, b) => Number(b.editable) - Number(a.editable) || a.label.localeCompare(b.label));
}

/** A permission set group by API name or label, with the sets in it and its own total row. */
export async function resolvePermissionSetGroup(
  context: SalesforceCallContext,
  access: SalesforceAccess,
  ref: string
): Promise<
  | (PermissionSetGroupInfo & {
      /** The group's API name. */
      name: string;
      description: string;
      /** Updated, Outdated, Updating or Failed: whether its total is current. */
      status: string;
      /** The permission set row holding what the group grants in total. */
      totalSetId: string;
    })
  | string
> {
  const literal = soqlString(ref.trim());
  const found = await sfQuery(
    context,
    access,
    `SELECT Id, DeveloperName, MasterLabel, Description, Status FROM PermissionSetGroup WHERE DeveloperName = ${literal} OR MasterLabel = ${literal} LIMIT 3`
  );
  if (!found.ok) return found.error;
  if (found.records.length > 1) {
    return `"${ref}" names more than one permission set group: ${found.records.map((r) => str(r.DeveloperName)).join(', ')}. Use the API name.`;
  }
  const row = found.records[0];
  if (!row) {
    return `No permission set group "${ref}" in this org (salesforce_admin_list_permission_set_groups lists them; a permission set is read with salesforce_admin_list_permission_sets).`;
  }
  const id = str(row.Id);
  const total = await sfQuery(
    context,
    access,
    `SELECT Id FROM PermissionSet WHERE PermissionSetGroupId = ${soqlString(id)} LIMIT 1`
  );
  return {
    id,
    name: str(row.DeveloperName),
    label: str(row.MasterLabel) || str(row.DeveloperName),
    description: str(row.Description),
    status: str(row.Status),
    totalSetId: total.ok ? str(total.records[0]?.Id) : '',
    sets: await groupSets(context, access, id),
  };
}

/**
 * A profile's own permission set: the row its field, object and tab access
 * hang from (`IsOwnedByProfile`), so access in a profile is read and written
 * exactly as a permission set's is. Named in steps as "the profile X".
 */
export async function resolveProfileAccess(
  context: SalesforceCallContext,
  access: SalesforceAccess,
  ref: string
): Promise<{ id: string; name: string; profile: string; profileId: string } | string> {
  const found = await sfQuery(
    context,
    access,
    `SELECT Id, ProfileId, Profile.Name FROM PermissionSet WHERE IsOwnedByProfile = true AND Profile.Name = ${soqlString(ref.trim())} LIMIT 2`
  );
  if (!found.ok) return found.error;
  if (found.records.length !== 1) return `No profile "${ref}" in this org.`;
  const profile = str(rec(found.records[0].Profile).Name) || ref.trim();
  return {
    id: str(found.records[0].Id),
    name: `the profile ${profile}`,
    profile,
    profileId: str(found.records[0].ProfileId),
  };
}
