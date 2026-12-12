import { defineDomain } from '../../domain';
import { postgresAuditEvents } from './postgres';

export const auditEvents = defineDomain({ postgres: postgresAuditEvents });
export type * from './types';
