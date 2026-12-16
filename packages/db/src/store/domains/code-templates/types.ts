/** invariant: a duplicate name is refused with 23505, as the unique index refuses it. */

export interface CodeSpaceTemplateRecord {
  id: string;
  name: string;
  description: string | null;
  instructions: string;
}

export interface CodeTemplateStore {
  /** invariant: by name (ties by id). */
  listSpaceTemplates(): Promise<CodeSpaceTemplateRecord[]>;
  createSpaceTemplate(input: Omit<CodeSpaceTemplateRecord, 'id'>): Promise<string>;
  /** invariant: false when there is no such template. */
  updateSpaceTemplate(id: string, input: Omit<CodeSpaceTemplateRecord, 'id'>): Promise<boolean>;
  deleteSpaceTemplate(id: string): Promise<boolean>;
}
