/**
 * vendor: a set in a group is changed like any other, and the group picks
 * the change up. The group itself is not: it has a permission set row of
 * its own that Salesforce derives and will not let anyone write.
 */

import { soqlString } from '@renkei/connector-salesforce';
import type { MCPToolContext } from '../common';
import { rec, sfQuery, str, type SalesforceAccess } from '../salesforce/client';

/** invariant: the groups are named by label; empty when the set is in none. */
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
