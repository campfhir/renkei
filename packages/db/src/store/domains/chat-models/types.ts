/**
 * security: secrets never leave the table.
 *
 * invariant: a model whose settings name an image surface (`apiSurface`
 * `images` or `flux`) generates images; every other one answers chat.
 */

export interface EnabledModelRecord {
  id: string;
  label: string;
  provider: string;
  model: string;
  isDefault: boolean;
  settings: unknown;
}

export interface ChatModelStore {
  /** invariant: the default first, then by label, ties by id. */
  listChatModels(): Promise<EnabledModelRecord[]>;
  /** invariant: by label, ties by id. */
  listImageModels(): Promise<EnabledModelRecord[]>;
}
