/**
 * A permission set and the permission set groups it is in, and the one
 * change that has no access row to write: record types.
 *
 * Access in an existing set is data — one FieldPermissions,
 * ObjectPermissions or tab-setting row per step — whether or not the set is
 * in a group; a set in a group is changed like any other, and the group
 * picks the change up. (The group itself is not: it has a permission set
 * row of its own that Salesforce derives and will not let anyone write —
 * resolvePermissionSet tells it apart and names the group's sets.)
 *
 * Record types have no row, so for those the set deploys whole: read with
 * readMetadata, the record types added, deployed, and refused on apply if
 * the set moved since. A whole deploy replaces the set, so it is only as
 * safe as the read: the definition read is checked against the access rows
 * the set has, and a read that holds fewer grants than the org does is not
 * deployed.
 */

import { soqlString } from '@renkei/connector-salesforce';
import type { MCPToolContext } from '../common';
import { rec, sfQuery, str, type SalesforceAccess } from '../salesforce/client';

/** The permission set groups a set belongs to, by label; empty when it is in none. */
export async function groupsOf(
  context: MCPToolContext,
  access: SalesforceAccess,
  permissionSetId: string
): Promise<string[] | string> {
  const found = await sfQuery(
    context,
    access,
    `SELECT PermissionSetGroup.MasterLabel, PermissionSetGroup.DeveloperName FROM PermissionSetGroupComponent WHERE PermissionSetId = ${soqlString(permissionSetId)} LIMIT 50`
  );
  if (!found.ok) return found.error;
  return found.records.map((row) => {
    const group = rec(row.PermissionSetGroup);
    return str(group.MasterLabel) || str(group.DeveloperName) || 'a permission set group';
  });
}
