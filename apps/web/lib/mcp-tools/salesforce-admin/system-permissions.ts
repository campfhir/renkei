/**
 * What decides who can administer the org and who can sign in, read as it
 * is: the system permissions a permission set carries, and a profile's
 * login hours in words.
 */

import type { MCPToolContext } from '../common';
import { rec, type SalesforceAccess } from '../salesforce/client';
import { describeObject } from '../salesforce/schema';

export interface SystemPermission {
  /** The field: PermissionsViewSetup. */
  field: string;
  /** What Setup calls it: View Setup and Configuration. */
  label: string;
}

/** The org's system permissions: the Permissions… checkboxes a permission set carries. */
export async function systemPermissions(
  context: MCPToolContext,
  access: SalesforceAccess
): Promise<SystemPermission[] | string> {
  const describe = await describeObject(context, access, 'PermissionSet');
  if (typeof describe === 'string') return describe;
  return describe.fields
    .filter((field) => field.type === 'boolean' && /^Permissions[A-Za-z0-9]+$/.test(field.name))
    .map((field) => ({ field: field.name, label: field.label }));
}

const DAYS = [
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
] as const;

const timeOf = (minutes: unknown): string => {
  const value = Number(minutes);
  if (!Number.isFinite(value)) return '?';
  return `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`;
};

/** A profile's login hours as read, in words: "Mon 08:00–18:00, …", or none. */
export function loginHoursWords(hours: unknown): string {
  const entry = rec(hours);
  const days = DAYS.filter((day) => entry[`${day}Start`] !== undefined);
  if (days.length === 0) return 'any time';
  return days
    .map(
      (day) =>
        `${day.slice(0, 1).toUpperCase()}${day.slice(1, 3)} ${timeOf(entry[`${day}Start`])}–${timeOf(entry[`${day}End`])}`
    )
    .join(', ');
}
