/** invariant: the document is parsed JSON the store does not read (migration 124). */
export interface JiraSpaceTemplateRecord {
  id: string;
  cloudId: string;
  siteUrl: string | null;
  name: string;
  nameKey: string;
  description: string | null;
  sourceSpaceKey: string | null;
  document: unknown;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

/** invariant: unique by (cloudId, nameKey). */
export interface JiraSpaceTemplateStore {
  /**
   * invariant: when (cloudId, nameKey) is taken, `overwrite` replaces the row's
   * name, description, source, site and document and keeps its creation.
   * Without it nothing changes and the answer is null, even when two saves
   * race.
   */
  save(
    input: {
      cloudId: string;
      siteUrl: string | null;
      name: string;
      nameKey: string;
      description: string | null;
      sourceSpaceKey: string | null;
      document: unknown;
      subject: string;
    },
    options: { overwrite: boolean }
  ): Promise<JiraSpaceTemplateRecord | null>;
  /** invariant: this site's first, then by id. Several match only by name: one per site. */
  find(
    cloudId: string,
    reference: { id: string } | { nameKey: string }
  ): Promise<JiraSpaceTemplateRecord[]>;
  /** invariant: by name key (ties by id), at most `limit`. */
  list(limit: number): Promise<JiraSpaceTemplateRecord[]>;
  delete(id: string): Promise<boolean>;
}
