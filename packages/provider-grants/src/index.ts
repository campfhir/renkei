/**
 * why: the per-user OAuth grant lifecycle sits behind a provider interface
 * (RENKEI.md Decision #9), so adding a provider means a new adapter and new
 * rows, never new bespoke plumbing. The generic parts are the encrypted
 * subject-bound grant store and cross-process token refresh with distributed
 * locking and revoked-grant cleanup. The provider-specific part is the
 * ProviderAdapter each connector implements.
 */

export type {
  ProviderGrant,
  NewProviderGrant,
  ProviderAdapter,
  RefreshedTokens,
  RefreshError,
  GrantLogger,
} from './types';
export { silentLogger } from './types';
export { getGrant, setGrant, deleteGrant } from './store';
export { refreshGrantTokens } from './refresh';
export { scopesFromAccessToken, tokenNamesScopes } from './token-claims';
export {
  ATLASSIAN,
  ATLASSIAN_JSM,
  ATLASSIAN_CONFLUENCE,
  ATLASSIAN_ADMIN,
  ATLASSIAN_ADMIN_TOKEN,
  AtlassianAdapter,
  readAtlassianMetadata,
  readAtlassianTokenMetadata,
} from './atlassian';
export { ATLASSIAN_BITBUCKET, BitbucketAdapter, readBitbucketMetadata } from './bitbucket';
export { GITHUB, GitHubAdapter, readGitHubMetadata } from './github';
export { WEBEX_USER, WebexUserAdapter } from './webex';
export { ZOOM, ZoomAdapter } from './zoom';
export {
  ONBASE,
  OnBaseAdapter,
  ONBASE_ADMIN,
  OnBaseAdminAdapter,
  type OnBaseRefresh,
} from './onbase';
export { GenericOAuthAdapter } from './generic-oauth';
export { MICROSOFT, ENTRA_DEVELOPER, FABRIC, POWERBI, MicrosoftAdapter } from './microsoft';
export {
  SALESFORCE,
  SALESFORCE_ADMIN,
  SALESFORCE_SESSION_SECONDS,
  SalesforceAdapter,
  readSalesforceMetadata,
  salesforceTokenEndpoint,
  salesforceRevokeEndpoint,
} from './salesforce';
export {
  outlookIndexingOf,
  OUTLOOK_INDEXING_CATEGORIES,
  type OutlookIndexingPrefs,
} from './outlook-indexing';
export {
  fakeOAuthActive,
  fakeOAuthFor,
  fakeAuthorizationCode,
  readFakeAuthorizationCode,
  fakeAccount,
  fakeAtlassianSite,
  fakeOrganization,
  fakeTokenAnswer,
  fakeRefreshedTokens,
  fakeIdentityAnswer,
  FakeOAuthAdapter,
  type FakeAccount,
  type FakeAnswer,
  type FakeConsent,
  type FakeExchangeContext,
} from './fake-oauth';
