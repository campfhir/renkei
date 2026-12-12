import { defineDomain } from '../../domain';
import { postgresConnectorConfigs } from './postgres';

export const connectorConfigs = defineDomain({ postgres: postgresConnectorConfigs });
export type * from './types';
