/**
 * @renkei/crypto — authenticated encryption for secrets held at rest.
 *
 * The secretbox seals provider tokens and OIDC client secrets with the
 * deployment key; every process that touches a grant comes through here.
 */

export {
  encrypt,
  decrypt,
  parseEncryptionKey,
  parseKeyring,
  loadKeyring,
  keyringKeys,
  keyId,
  isKeyring,
  envelopeKeyId,
  isBoundEnvelope,
  aadFor,
  AAD_PURPOSE,
  decryptBound,
  decryptBoundValue,
  requireBoundEnvelopes,
  safeEqual,
  DecryptionError,
  type Keyring,
} from './secretbox';
export { sha256Hex, generateSecret } from './tokens';
export {
  contentEncryptionKey,
  encryptContent,
  decryptContent,
  isEncryptedContent,
  revealContent,
  CONTENT_ENVELOPE_PREFIX,
  CONTENT_AAD_PURPOSE,
} from './content';
export {
  userKeyMaster,
  generateDataKey,
  generateUserKeySalt,
  deriveUserKek,
  wrapKey,
  unwrapKey,
  encryptWithResourceKey,
  decryptWithResourceKey,
  parseResourceEnvelope,
  isResourceEncrypted,
  sealBytesWithResourceKey,
  openBytesWithResourceKey,
  parseResourceBytesEnvelope,
  isResourceSealedBytes,
  RESOURCE_BYTES_MAGIC,
  sealForUser,
  openForUser,
  isUserSealed,
  RESOURCE_ENVELOPE_PREFIX,
  USER_ENVELOPE_PREFIX,
  DATA_KEY_BYTES,
  deriveOwnKek,
  deriveUnlockKey,
  kekVerifier,
  verifierMatches,
  OWN_KEY_PASSPHRASE_MIN_CHARS,
  OWN_KEY_PASSPHRASE_MAX_CHARS,
} from './keys';
export {
  isSealedFile,
  newSealedFileHeader,
  parseSealedFileHeader,
  sealedFileHeaderLength,
  sealedFileChunkCount,
  sealedFileLength,
  plainFileLength,
  sealedFileKey,
  sealFileChunk,
  openFileChunk,
  sealFileStream,
  sealFileChunks,
  openFileStream,
  sealedFileSpan,
  openFileChunks,
  SEALED_FILE_HEADER_MAX_BYTES,
  SEALED_FILE_MAGIC,
  SEALED_FILE_CHUNK_BYTES,
  type SealedFileHeader,
  type SealedFileSpan,
} from './sealed-file';
export {
  generateX25519KeyPair,
  x25519PublicKeyOf,
  x25519KeyPairFromSecret,
  sealToPublicKey,
  openSealedBox,
  isSealedBox,
  SEALED_BOX_PREFIX,
  type X25519KeyPair,
} from './sealed-box';
export {
  formatUserKey,
  parseUserKey,
  deviceCodeFromDigest,
  normalizeDeviceCode,
  DEVICE_CODE_CHARS,
  USER_KEY_BYTES,
} from './browser/key-display';
export { deviceCodeOf } from './device-code';
export {
  generateEd25519KeyPair,
  ed25519PublicKeyOf,
  signEd25519,
  verifyEd25519,
  type Ed25519KeyPair,
} from './signing';
export {
  instanceListMessage,
  INSTANCE_LIST_TAG,
  type SignedInstance,
} from './browser/instance-list';
