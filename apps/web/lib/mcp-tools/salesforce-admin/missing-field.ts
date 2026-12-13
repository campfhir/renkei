import type { MCPToolContext } from '../common';
import type { SalesforceAccess } from '../salesforce/client';
import { readCustomField } from '@/lib/salesforce-admin/plan';

/** Why a field the person named cannot be read, in a sentence. */
export async function missingFieldReason(
  context: MCPToolContext,
  access: SalesforceAccess,
  object: string,
  field: string
): Promise<string> {
  const none = `${object} has no field ${field}.`;
  if (!/__c$/i.test(field)) return none;
  const hidden = await readCustomField(context, access, object, field);
  if (typeof hidden !== 'object' || hidden === null) return none;
  return (
    `${object}.${field} exists, but your Salesforce user has no field-level access to it, so ` +
    'it cannot be used here: no permission set or profile you hold grants it (a new field is ' +
    'invisible until one does).'
  );
}
