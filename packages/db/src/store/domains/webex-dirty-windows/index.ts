import { defineDomain } from '../../domain';
import { postgresWebexDirtyWindows } from './postgres';

export const webexDirtyWindows = defineDomain({ postgres: postgresWebexDirtyWindows });
export type * from './types';
