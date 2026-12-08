import { defineDomain } from '../../domain';
import { memoryCodeMachines } from './memory';
import { postgresCodeMachines } from './postgres';

export const codeMachines = defineDomain({
  postgres: postgresCodeMachines,
  memory: memoryCodeMachines,
});
export type * from './types';
