/**
 * The admin-managed catalog behind the new code space form's picker:
 * space instruction templates (code_space_templates). A duplicate
 * name is refused with 23505, as the unique index refuses it.
 */

export interface CodeSpaceTemplateRecord {
  id: string;
  name: string;
  description: string | null;
  instructions: string;
}

export interface CodeTemplateStore {
  /** Every space template, by name (ties by id). */
  listSpaceTemplates(): Promise<CodeSpaceTemplateRecord[]>;
  createSpaceTemplate(input: Omit<CodeSpaceTemplateRecord, 'id'>): Promise<string>;
  /** False when there is no such template. */
  updateSpaceTemplate(id: string, input: Omit<CodeSpaceTemplateRecord, 'id'>): Promise<boolean>;
  deleteSpaceTemplate(id: string): Promise<boolean>;
}
