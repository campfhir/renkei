import { defineDomain } from '../../domain';
import { postgresAgentTriggerFirings } from './postgres';

export const agentTriggerFirings = defineDomain({ postgres: postgresAgentTriggerFirings });
export type * from './types';
