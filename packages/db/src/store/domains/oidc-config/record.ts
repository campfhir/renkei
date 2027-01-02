import type { OidcConfigInput, OidcConfigRecord } from './types';

/** The organization's own provider among the sign-in providers. */
export const ORGANIZATION = 'organization';

export function oidcConfigFromRow(row: {
  issuer: string | null;
  client_id: string;
  client_secret: string;
  groups_claim: string | null;
}): OidcConfigRecord {
  return {
    // Never null on the organization's row (a check constraint holds it).
    issuer: row.issuer ?? '',
    clientId: row.client_id,
    clientSecret: row.client_secret,
    groupsClaim: row.groups_claim,
  };
}

/** The columns a save replaces on an existing row. */
export function oidcConfigPatch(config: OidcConfigInput) {
  return {
    issuer: config.issuer,
    client_id: config.clientId,
    client_secret: config.clientSecret,
    groups_claim: config.groupsClaim,
  };
}

export function oidcConfigValues(config: OidcConfigInput) {
  return { provider: ORGANIZATION, enabled: true, ...oidcConfigPatch(config) };
}
