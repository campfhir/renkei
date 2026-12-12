import { defineDomain } from '../../domain';
import { postgresToolSurface } from './postgres';

export const toolSurface = defineDomain({ postgres: postgresToolSurface });
export type * from './types';
