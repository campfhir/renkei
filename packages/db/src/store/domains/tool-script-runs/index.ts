import { defineDomain } from '../../domain';
import { postgresToolScriptRuns } from './postgres';

export const toolScriptRuns = defineDomain({ postgres: postgresToolScriptRuns });
export type * from './types';
