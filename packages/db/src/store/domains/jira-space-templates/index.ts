import { defineDomain } from '../../domain';
import { postgresJiraSpaceTemplates } from './postgres';

export const jiraSpaceTemplates = defineDomain({ postgres: postgresJiraSpaceTemplates });
export type * from './types';
