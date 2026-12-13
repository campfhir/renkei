/**
 * Permission sets and profiles: reading sets (what one grants, who has it),
 * proposing a new set, more access in an existing set or a profile, field
 * access taken away from one, and who has the sets.
 *
 * A new set deploys as metadata with its access inside it. Access in an
 * existing set is data — one FieldPermissions, ObjectPermissions or tab
 * setting row at a time — because deploying a set replaces everything in
 * it; the proposal reads what the set grants now and adds to it. A
 * profile's access hangs from its own permission set, so it is read and
 * written the same way. Nothing is taken away unless the proposal names it
 * (removeFields), and the review page shows each as its own line.
 * Assignments are data too, behind their own capability (user access),
 * which is off by default.
 */

import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';
import { rightsLabel, soqlString, type ObjectRights } from '@renkei/connector-salesforce';
import type { MCPToolContext } from '../common';
import type { SalesforceAuth } from '../salesforce/salesforce-auth';
import { errText, rec, sfQuery, str, textResult } from '../salesforce/client';
import { resolveObject } from '../salesforce/schema';
import { limitField } from '../salesforce/fields';
import { resolvePermissionSet, resolveProfileAccess } from '@/lib/salesforce-admin/plan';
import { readProfile, readWholeMetadata } from '@/lib/salesforce-admin/whole-components';
import { groupsOf } from './grouped-sets';
import { loginHoursWords, systemPermissions } from './system-permissions';

const rightsOf = (row: Record<string, unknown>): ObjectRights => ({
  read: row.PermissionsRead === true,
  create: row.PermissionsCreate === true,
  edit: row.PermissionsEdit === true,
  delete: row.PermissionsDelete === true,
  viewAll: row.PermissionsViewAllRecords === true,
  modifyAll: row.PermissionsModifyAllRecords === true,
});

const OBJECT_RIGHTS_FIELDS =
  'SobjectType, PermissionsRead, PermissionsCreate, PermissionsEdit, PermissionsDelete, PermissionsViewAllRecords, PermissionsModifyAllRecords';

const inList = (values: readonly string[]) => `(${values.map(soqlString).join(', ')})`;

const many = (value: unknown): Record<string, unknown>[] =>
  (Array.isArray(value) ? value : value === undefined || value === null ? [] : [value]).map(rec);

export function registerAdminPermissionTools(
  server: McpServer,
  context: MCPToolContext,
  auth: SalesforceAuth
): void {
  server.registerTool(
    'salesforce_admin_list_permission_sets',
    {
      title: 'Salesforce Admin · Read — Permission sets',
      description:
        'The org’s permission sets (not permission set groups: those are ' +
        'salesforce_admin_list_permission_set_groups) with how many people have each, or its profiles (profiles: ' +
        'true); with `permissionSet` or `profile`, what that one grants — object access, field ' +
        'access (optionally on one object), tabs, apps — and who has it. Read this before proposing ' +
        'access, taking any away, or assignments.',
      annotations: { readOnlyHint: true },
      inputSchema: z.object({
        search: z.string().optional().describe('Words in the name or label.'),
        permissionSet: z.string().optional().describe('A set’s API name or label, to read it.'),
        profile: z
          .string()
          .optional()
          .describe('A profile’s name ("Standard User"), to read what it grants.'),
        profiles: z.boolean().optional().describe('List the org’s profiles, not its sets.'),
        security: z
          .boolean()
          .optional()
          .describe(
            'With permissionSet or profile: also the system permissions it turns on, and a profile’s login hours and IP ranges.'
          ),
        object: z
          .string()
          .optional()
          .describe('With permissionSet or profile: field access on this object.'),
        limit: limitField(200, 100),
      }),
    },
    async (args) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      if (args.permissionSet && args.profile) {
        return errText('Name a permissionSet or a profile, not both.');
      }
      if (!args.permissionSet && !args.profile && args.profiles) {
        const search = args.search?.trim();
        const [found, counts] = await Promise.all([
          sfQuery(
            context,
            access,
            `SELECT Id, Name, UserLicense.Name FROM Profile${
              search ? ` WHERE Name LIKE ${soqlString(`%${search}%`)}` : ''
            } ORDER BY Name LIMIT ${args.limit ?? 100}`
          ),
          sfQuery(
            context,
            access,
            'SELECT ProfileId, COUNT(Id) n FROM User WHERE IsActive = true GROUP BY ProfileId'
          ),
        ]);
        if (!found.ok) return errText(found.error);
        if (found.records.length === 0) return textResult('No profiles match.');
        return textResult(
          found.records
            .map((row) => {
              const count = counts.ok
                ? Number(counts.records.find((c) => str(c.ProfileId) === str(row.Id))?.n ?? 0)
                : null;
              const license = str(rec(row.UserLicense).Name);
              return [
                `• ${str(row.Name)}`,
                count === null ? '' : ` — ${count} active ${count === 1 ? 'person' : 'people'}`,
                license ? `, ${license} licence` : '',
              ].join('');
            })
            .join('\n')
        );
      }
      if (!args.permissionSet && !args.profile) {
        const search = args.search?.trim();
        const found = await sfQuery(
          context,
          access,
          `SELECT Id, Name, Label, Description, NamespacePrefix, License.Name FROM PermissionSet WHERE IsOwnedByProfile = false AND Type = 'Regular'${
            search
              ? ` AND (Name LIKE ${soqlString(`%${search}%`)} OR Label LIKE ${soqlString(`%${search}%`)})`
              : ''
          } ORDER BY Label LIMIT ${args.limit ?? 100}`
        );
        if (!found.ok) return errText(found.error);
        const counts = await sfQuery(
          context,
          access,
          `SELECT PermissionSetId, COUNT(Id) n FROM PermissionSetAssignment WHERE PermissionSet.IsOwnedByProfile = false AND Assignee.IsActive = true GROUP BY PermissionSetId`
        );
        const countOf = (id: string) =>
          counts.ok
            ? Number(counts.records.find((row) => str(row.PermissionSetId) === id)?.n ?? 0)
            : null;
        if (found.records.length === 0) return textResult('No permission sets match.');
        return textResult(
          found.records
            .map((row) => {
              const count = countOf(str(row.Id));
              const managed = str(row.NamespacePrefix);
              const license = str(rec(row.License).Name);
              return [
                `• ${str(row.Label)} (${str(row.Name)})`,
                count === null ? '' : ` — ${count} ${count === 1 ? 'person' : 'people'}`,
                license ? `, ${license} licence` : '',
                managed ? `, managed (${managed}; cannot be changed)` : '',
                str(row.Description) ? `\n  ${str(row.Description)}` : '',
              ].join('');
            })
            .join('\n')
        );
      }

      const profile = args.profile
        ? await resolveProfileAccess(context, access, args.profile)
        : null;
      if (typeof profile === 'string') return errText(profile);
      const set =
        profile ?? (await resolvePermissionSet(context, access, args.permissionSet ?? ''));
      if (typeof set === 'string') return errText(set);
      const parent = soqlString(set.id);
      const object = args.object ? await resolveObject(context, access, args.object) : null;
      if (typeof object === 'string') return errText(object);
      const [objects, fields, tabs, people] = await Promise.all([
        sfQuery(
          context,
          access,
          `SELECT ${OBJECT_RIGHTS_FIELDS} FROM ObjectPermissions WHERE ParentId = ${parent} ORDER BY SobjectType`
        ),
        object
          ? sfQuery(
              context,
              access,
              `SELECT Field, PermissionsRead, PermissionsEdit FROM FieldPermissions WHERE ParentId = ${parent} AND SobjectType = ${soqlString(object.name)} ORDER BY Field`
            )
          : null,
        sfQuery(
          context,
          access,
          `SELECT Name, Visibility FROM PermissionSetTabSetting WHERE ParentId = ${parent} ORDER BY Name`
        ),
        // A profile's people are the users on it; a set's, its assignments.
        profile
          ? sfQuery(
              context,
              access,
              `SELECT Name, Username FROM User WHERE ProfileId = ${soqlString(profile.profileId)} AND IsActive = true ORDER BY Name LIMIT 200`
            )
          : sfQuery(
              context,
              access,
              `SELECT Assignee.Name, Assignee.Username FROM PermissionSetAssignment WHERE PermissionSetId = ${parent} AND Assignee.IsActive = true ORDER BY Assignee.Name LIMIT 200`
            ),
      ]);
      // The apps it may open: its SetupEntityAccess rows that name an app.
      const appAccess = await sfQuery(
        context,
        access,
        `SELECT SetupEntityId FROM SetupEntityAccess WHERE ParentId = ${parent} AND SetupEntityType = 'TabSet' LIMIT 200`
      );
      const apps =
        appAccess.ok && appAccess.records.length > 0
          ? await sfQuery(
              context,
              access,
              `SELECT DurableId, DeveloperName, Label FROM AppDefinition WHERE DurableId IN ${inList(appAccess.records.map((row) => str(row.SetupEntityId)))} ORDER BY Label`
            )
          : appAccess;
      const lines = [profile ? `Profile ${profile.profile}` : `Permission set ${set.name}`];
      if (!profile) {
        const groups = await groupsOf(context, access, set.id);
        lines.push(
          typeof groups === 'string'
            ? `Permission set groups: could not be read: ${groups}`
            : groups.length > 0
              ? `In the permission set group${groups.length === 1 ? '' : 's'}: ${groups.join(', ')} — a change to this set reaches everyone in ${groups.length === 1 ? 'it' : 'them'}.`
              : 'In no permission set group.'
        );
      }
      lines.push(
        '',
        'Records:',
        ...(objects.ok
          ? objects.records.length
            ? objects.records.map(
                (row) => `• ${str(row.SobjectType)}: ${rightsLabel(rightsOf(row))}`
              )
            : ['• none']
          : [`• could not be read: ${objects.error}`])
      );
      if (fields && object) {
        lines.push(
          '',
          `Fields on ${object.name}:`,
          ...(fields.ok
            ? fields.records.length
              ? fields.records.map(
                  (row) =>
                    `• ${str(row.Field)}: ${row.PermissionsEdit === true ? 'read and edit' : 'read'}`
                )
              : ['• none']
            : [`• could not be read: ${fields.error}`])
        );
      } else {
        lines.push('', 'Field access: name an object to read it.');
      }
      lines.push(
        '',
        'Tabs:',
        ...(tabs.ok
          ? tabs.records.length
            ? tabs.records.map(
                (row) =>
                  `• ${str(row.Name)}${str(row.Visibility) === 'DefaultOn' ? '' : ' (All Tabs only)'}`
              )
            : ['• none']
          : [`• could not be read: ${tabs.error}`]),
        '',
        'Apps:',
        ...(apps.ok
          ? apps.records.length
            ? apps.records.map((row) => `• ${str(row.Label)} (${str(row.DeveloperName)})`)
            : ['• none']
          : [`• could not be read: ${apps.error}`]),
        '',
        'Who has it:',
        ...(people.ok
          ? people.records.length
            ? people.records.map((row) => {
                const person = profile ? row : rec(row.Assignee);
                return `• ${str(person.Name)} (${str(person.Username)})`;
              })
            : ['• nobody']
          : [`• could not be read: ${people.error}`])
      );
      if (args.security) {
        const all = await systemPermissions(context, access);
        if (typeof all === 'string') {
          lines.push('', `System permissions could not be read: ${all}`);
        } else {
          // Every Permissions… checkbox of the row, a hundred fields a query.
          const on: string[] = [];
          let failed = '';
          for (let at = 0; at < all.length && !failed; at += 100) {
            const part = all.slice(at, at + 100);
            const found = await sfQuery(
              context,
              access,
              `SELECT ${part.map((p) => p.field).join(', ')} FROM PermissionSet WHERE Id = ${parent} LIMIT 1`
            );
            if (!found.ok) failed = found.error;
            else
              on.push(
                ...part.filter((p) => found.records[0]?.[p.field] === true).map((p) => p.label)
              );
          }
          lines.push(
            '',
            'System permissions:',
            ...(failed
              ? [`• could not be read: ${failed}`]
              : on.length
                ? on.map((l) => `• ${l}`)
                : ['• none'])
          );
        }
        if (profile) {
          const named = await readProfile(context, access, profile.profile);
          const whole =
            typeof named === 'string'
              ? named
              : await readWholeMetadata(context, access, 'Profile', named.fullName);
          if (typeof whole === 'string' || !whole) {
            lines.push(
              '',
              `Login hours and IP ranges could not be read${whole ? `: ${whole}` : '.'}`
            );
          } else {
            const ranges = many(whole.metadata.loginIpRanges);
            lines.push(
              '',
              `Login hours: ${loginHoursWords(whole.metadata.loginHours)}`,
              'Login IP ranges:',
              ...(ranges.length
                ? ranges.map(
                    (range) =>
                      `• ${str(range.startAddress)}–${str(range.endAddress)}${str(range.description) ? ` (${str(range.description)})` : ''}`
                  )
                : ['• any address'])
            );
          }
        }
      }
      return textResult(lines.join('\n'));
    }
  );
}
