import { defineDomain } from '../../domain';
import { postgresWebhookSubscriptions } from './postgres';

export const webhookSubscriptions = defineDomain({ postgres: postgresWebhookSubscriptions });
export type * from './types';
