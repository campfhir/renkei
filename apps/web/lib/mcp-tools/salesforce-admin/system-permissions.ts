import type { MCPToolContext } from '../common';
import { rec, type SalesforceAccess } from '../salesforce/client';
import { describeObject } from '../salesforce/schema';

export interface SystemPermission {
  /** example: PermissionsViewSetup. */
  field: string;
  /** example: View Setup and Configuration, as Setup calls it. */
  label: string;
}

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

/** example: "Mon 08:00–18:00, Tue 08:00–18:00". */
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
