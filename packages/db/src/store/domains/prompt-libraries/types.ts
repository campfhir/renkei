/** invariant: prompts are plaintext templates people share. */

/**
 * invariant: where a library's prompts are offered: every chat's picker, or a
 * code space's chat only.
 */
export type PromptLibraryScope = 'any' | 'code';

export interface PromptLibraryRecord {
  id: string;
  ownerSubject: string;
  name: string;
  description: string | null;
  scope: PromptLibraryScope;
  createdAt: Date;
  updatedAt: Date;
}

export interface PromptRecord {
  id: string;
  libraryId: string;
  title: string;
  body: string;
  position: number;
  createdBySubject: string;
  updatedBySubject: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface PromptLibraryStore {
  get(libraryId: string): Promise<PromptLibraryRecord | null>;
  /** invariant: most recently updated first (ties by id). */
  listOwned(ownerSubject: string): Promise<PromptLibraryRecord[]>;
  /** invariant: unknown ids are left out; most recently updated first (ties by id). */
  listByIds(libraryIds: string[]): Promise<PromptLibraryRecord[]>;
  create(library: {
    ownerSubject: string;
    name: string;
    description: string | null;
    /** invariant: defaults to 'any'. */
    scope?: PromptLibraryScope;
  }): Promise<string>;
  /** invariant: bumps `updatedAt`; false when there is none. */
  update(
    libraryId: string,
    patch: { name?: string; description?: string | null; scope?: PromptLibraryScope }
  ): Promise<boolean>;
  /** invariant: only one of the owner's libraries; its prompts cascade. */
  delete(ownerSubject: string, libraryId: string): Promise<boolean>;
  /** invariant: by position, then age, then id. */
  listPrompts(libraryId: string): Promise<PromptRecord[]>;
  /** invariant: by library id, then position, then id. */
  listPromptsIn(libraryIds: string[]): Promise<PromptRecord[]>;
  /** invariant: goes after the library's last (position max + 1) and bumps the library. */
  createPrompt(prompt: {
    libraryId: string;
    title: string;
    body: string;
    subject: string;
  }): Promise<string>;
  /** invariant: bumps it and the library. False when it is not there. */
  updatePrompt(
    libraryId: string,
    promptId: string,
    patch: { title?: string; body?: string; position?: number },
    subject: string
  ): Promise<boolean>;
  /** invariant: bumps the library. */
  deletePrompt(libraryId: string, promptId: string): Promise<boolean>;
}
