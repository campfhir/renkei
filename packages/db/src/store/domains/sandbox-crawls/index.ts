import { defineDomain } from '../../domain';
import { postgresSandboxCrawls } from './postgres';

export const sandboxCrawls = defineDomain({ postgres: postgresSandboxCrawls });
export type * from './types';
