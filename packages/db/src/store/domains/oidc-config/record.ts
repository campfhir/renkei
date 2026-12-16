import type { OidcConfigInput, OidcConfigRecord } from './types';

export function oidcConfigFromRow(row: {
  issuer: string;
  client_id: string;
  client_secret: string;
  role_claim: string | null;
  operator_idp_value: string | null;
  user_idp_value: string | null;
  groups_claim: string | null;
}): OidcConfigRecord {
  return {
    issuer: row.issuer,
    clientId: row.client_id,
    clientSecret: row.client_secret,
    roleClaim: row.role_claim,
    operatorIdpValue: row.operator_idp_value,
    userIdpValue: row.user_idp_value,
    groupsClaim: row.groups_claim,
  };
}

/** invariant: on an existing row a save leaves an undefined column alone. */
export function oidcConfigPatch(config: OidcConfigInput) {
  return {
    issuer: config.issuer,
    client_id: config.clientId,
    client_secret: config.clientSecret,
    role_claim: config.roleClaim,
    operator_idp_value: config.operatorIdpValue,
    user_idp_value: config.userIdpValue,
    groups_claim: config.groupsClaim,
  };
}

export function oidcConfigValues(config: OidcConfigInput) {
  return { id: config.id, ...oidcConfigPatch(config) };
}
