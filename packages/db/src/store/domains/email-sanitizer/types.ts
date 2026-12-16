/**
 * invariant: org-wide and content-free. Category, match type, status and
 * kinds are the stored strings; @renkei/email-sanitizer narrows them.
 */
export interface ClassifierRuleRecord {
  id: string;
  category: string;
  matchType: string;
  matchValue: string;
  senderKey: string | null;
  priority: number;
  enabled: boolean;
}

export interface ExtractionTemplateRecord {
  id: string;
  senderKey: string;
  version: number;
  status: string;
  /** invariant: the template's segments, parsed. */
  spec: unknown;
  matchThreshold: number;
}

export interface CleanerScriptRecord {
  id: string;
  name: string;
  script: string;
  compiled: string | null;
  enabled: boolean;
  appliesTo: string[];
  lastError: string | null;
}

export interface EmailSanitizerStore {
  /** invariant: by priority (ties by id). */
  listRules(): Promise<ClassifierRuleRecord[]>;

  upsertRule(rule: ClassifierRuleRecord): Promise<void>;
  /** invariant: all or none. */
  insertRules(rules: ClassifierRuleRecord[]): Promise<void>;
  deleteRule(id: string): Promise<number>;
  /** invariant: only active templates, by sender key (ties by id). */
  listActiveTemplates(): Promise<ExtractionTemplateRecord[]>;
  /**
   * invariant: supersedes the sender's active version; returns the version it
   * was given (one past the superseded one, or 1).
   */
  saveTemplateVersion(template: {
    id: string;
    senderKey: string;
    spec: unknown;
    matchThreshold: number;
    derivedByUpn: string;
  }): Promise<number>;
  /** invariant: in creation order (ties by id). */
  listScripts(): Promise<CleanerScriptRecord[]>;
  insertScript(script: Omit<CleanerScriptRecord, 'lastError'>): Promise<void>;
  /** invariant: clears the script's last error; returns rows changed. */
  updateScript(script: Omit<CleanerScriptRecord, 'lastError'>): Promise<number>;
  deleteScript(id: string): Promise<number>;
  /** invariant: null clears the error; returns rows changed. */
  setScriptError(id: string, error: string | null): Promise<number>;
  /**
   * invariant: chat means not images (settings.apiSurface 'images' or
   * 'flux').
   *
   * why: the sanitizer's suggestions need a chat model; its admin page offers
   * them only then.
   */
  hasEnabledChatModel(): Promise<boolean>;
}
