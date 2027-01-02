/**
 * An ask for more access for one person inside a project or a space
 * (access_requests): whoever runs it wants the person to do something
 * there that the person's roles do not allow. Open until decided.
 */
export interface AccessRequestRecord {
  id: string;
  /** Whom it is for. */
  subject: string;
  requestedBy: string;
  kind: 'project' | 'space';
  resourceId: string;
  /** The project's or space's name when it was asked, for whoever answers. */
  resourceName: string;
  /** What the person should be able to do there: permission ids. */
  permissions: string[];
  note: string | null;
  createdAt: Date;
  decidedBy: string | null;
  decidedAt: Date | null;
  decision: 'granted' | 'declined' | null;
}

export interface NewAccessRequest {
  id: string;
  subject: string;
  requestedBy: string;
  kind: 'project' | 'space';
  resourceId: string;
  resourceName: string;
  permissions: string[];
  note: string | null;
  at: Date;
}

export interface AccessRequestStore {
  create(request: NewAccessRequest): Promise<AccessRequestRecord>;
  get(id: string): Promise<AccessRequestRecord | null>;
  /** Every open ask, oldest first (ties by id). */
  listOpen(): Promise<AccessRequestRecord[]>;
  /** The open asks for people in one project or space, oldest first (ties by id). */
  listOpenFor(kind: 'project' | 'space', resourceId: string): Promise<AccessRequestRecord[]>;
  /** Answer an open ask; false when it was not open. */
  decide(id: string, by: string, decision: 'granted' | 'declined', at: Date): Promise<boolean>;
}
