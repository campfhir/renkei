import { defineDomain } from '../../domain';
import { postgresJiraChanges } from './postgres';

export const jiraChanges = defineDomain({ postgres: postgresJiraChanges });
export type * from './types';
