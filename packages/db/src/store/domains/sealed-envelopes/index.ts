import { defineDomain } from '../../domain';
import { postgresSealedEnvelopes } from './postgres';

export const sealedEnvelopes = defineDomain({ postgres: postgresSealedEnvelopes });
export type * from './types';
