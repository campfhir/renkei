/**
 * why: a key rotation walks the columns sealed under a deployment key
 * (TOKEN_ENCRYPTION_KEY, the content and sandbox keys). It pages through
 * the values not yet under the current key, and swaps a value for its
 * re-sealed form only if nobody changed it meanwhile.
 *
 * security: values are stored and returned sealed. @renkei/user-keys
 * (rewrap.ts) opens and re-seals them.
 */

export type SealedEnvelopeTable =
  | 'connector_configs'
  | 'llm_model_configs'
  | 'oidc_config'
  | 'knowledge_chunks'
  | 'sandbox_env_secrets'
  | 'code_service_image_rules'
  | 'mcp_servers'
  | 'delegate_signing_keys';

/** invariant: `idColumns` identify a row and are in walk order. */
export interface SealedEnvelopeColumn {
  table: SealedEnvelopeTable;
  idColumns: readonly string[];
  column: string;
}

export interface SealedEnvelopeRecord {
  /** invariant: in `idColumns` order, as text. */
  id: string[];
  value: string;
}

export interface SealedEnvelopeStore {
  /**
   * invariant: only rows whose value is set; in id-column order, strictly
   * after `after` (the last id of the previous page; null to start).
   */
  pageNotLike(
    column: SealedEnvelopeColumn,
    notLike: string,
    after: string[] | null,
    limit: number
  ): Promise<SealedEnvelopeRecord[]>;
  /** invariant: written only while the row still holds `stored`; answers how many changed. */
  replaceIfUnchanged(
    column: SealedEnvelopeColumn,
    id: string[],
    stored: string,
    next: string
  ): Promise<number>;
}
