import { defineDomain } from '../../domain';
import { postgresCodeMachines } from './postgres';

export const codeMachines = defineDomain({ postgres: postgresCodeMachines });
export type * from './types';
