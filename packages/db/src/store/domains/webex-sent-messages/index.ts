import { defineDomain } from '../../domain';
import { postgresWebexSentMessages } from './postgres';

export const webexSentMessages = defineDomain({ postgres: postgresWebexSentMessages });
export type * from './types';
