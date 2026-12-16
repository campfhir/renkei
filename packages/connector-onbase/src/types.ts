/**
 * invariant: every shape mirrors the OpenAPI spec for the OnBase Document API
 * (Foundation 26.1) in docs/onbase-rest-api-openapi-spec.json, kept to the
 * fields Renkei reads. What the spec marks optional stays optional here and is
 * not defaulted, so a server that omits a field is visible as such.
 */

export interface OnBaseKeywordType {
  id: string;
  /** invariant: the localized display name. */
  name?: string;
  /** invariant: the untranslated name; matched second during name resolution. */
  systemName?: string;
  dataType?: string;
}

export interface OnBaseDocumentType {
  id: string;
  name?: string;
  systemName?: string;
  documentTypeGroupId?: string;
}

export interface OnBaseDocumentTypeGroup {
  id: string;
  name?: string;
  systemName?: string;
}

export interface OnBaseCustomQuery {
  id: string;
  name?: string;
  systemName?: string;
  /** invariant: usage and purpose prose configured by the OnBase admin. */
  instructions?: string;
  queryType?: string;
}

/**
 * vendor: the API represents values as strings whatever the keyword's data
 * type. A blank keyword is an empty `values` list, never an empty string.
 */
export interface OnBaseKeywordValue {
  value?: string;
  /** vendor: response-only: the locale- and mask-formatted rendering. */
  formattedValue?: string;
}

export interface OnBaseKeywordEntry {
  typeId?: string;
  values?: OnBaseKeywordValue[];
}

export interface OnBaseKeywordGroup {
  typeGroupId?: string;
  groupId?: string;
  instanceId?: string;
  keywords: OnBaseKeywordEntry[];
}

/**
 * vendor: `keywordGuid` guards restricted keyword integrity: the PUT must echo
 * the value the GET (or the default-keywords endpoint) handed out.
 */
export interface OnBaseKeywordCollection {
  keywordGuid: string;
  items: OnBaseKeywordGroup[];
}

export interface KeywordUpdate {
  typeId: string;
  /** invariant: the complete new value list for this type; [] blanks the keyword. */
  values: string[];
}

export type QueryOperator =
  | 'Equal'
  | 'LessThan'
  | 'GreaterThan'
  | 'LessThanEqual'
  | 'GreaterThanEqual'
  | 'NotEqual'
  | 'Literal';

export type QueryRelation = 'And' | 'Or' | 'To';

export interface OnBaseQueryKeyword {
  typeId: string;
  value: string;
  operator?: QueryOperator;
  relation?: QueryRelation;
}

export type QueryTargetKind = 'DocumentType' | 'DocumentTypeGroup' | 'CustomQuery';

export type DisplayColumnType =
  | 'Keyword'
  | 'DocumentId'
  | 'DocumentName'
  | 'DocumentDate'
  | 'ArchivalDate'
  | 'AuthorId'
  | 'Batch'
  | 'DocumentTypeGroup'
  | 'DocumentTypeName';

export interface OnBaseQueryInformation {
  queryType: { type: QueryTargetKind; ids: string[] }[];
  maxResults?: number;
  queryKeywordCollection?: OnBaseQueryKeyword[];
  documentDateRangeCollection?: { start?: string; end?: string }[];
  /** why: overrides any preconfigured columns, making the result shape predictable. */
  userDisplayColumns?: { keywordTypeId?: string; displayColumnType: DisplayColumnType }[];
}

export interface OnBaseIdpEndpoints {
  issuer: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  revocationEndpoint?: string;
}
