import { defineDomain } from '../../domain';
import { postgresCiAssistantJobs } from './postgres';

export const ciAssistantJobs = defineDomain({ postgres: postgresCiAssistantJobs });
export type * from './types';
