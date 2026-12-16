/**
 * invariant: a machine is a person's own computer, connected to a local code
 * space through the CLI.
 */
export interface CodeMachineRecord {
  id: string;
  spaceId: string;
  subject: string;
  /** invariant: what the CLI calls the machine. */
  label: string;
  /** invariant: the directory the CLI was started in, as that machine spells it. */
  root: string;
  /** invariant: the stream that holds the machine now; connecting again replaces it. */
  connection: string;
  connectedAt: Date;
  seenAt: Date;
  /**
   * why: the CLI's full screen sends its chats' queue when a reply ends;
   * while it is connected the page holds back.
   */
  sendsQueue: boolean;
  /**
   * invariant: null while connected. The row stays when its CLI goes, so the
   * folder is still known.
   */
  disconnectedAt: Date | null;
  /** invariant: null before the CLI ever said the folder changed. */
  filesChangedAt: Date | null;
}

export interface CodeMachineCallRecord {
  id: string;
  machineId: string;
  /**
   * invariant: null for a call the space page made itself, which is sealed
   * under the space's key.
   */
  chatId: string | null;
  tool: string;
  /** security: ciphertext under the chat's key (the space's, for a page's call). */
  input: string;
  /** invariant: sealed as its input is; null until the machine answers. */
  result: string | null;
  isError: boolean;
  createdAt: Date;
  deliveredAt: Date | null;
  answeredAt: Date | null;
  canceledAt: Date | null;
}

/**
 * invariant: who may connect, call or answer is the caller's to decide. Ids
 * arrive from URLs and a malformed one is refused (22P02).
 */
export interface CodeMachineStore {
  /**
   * invariant: a new row, or this person's existing one taken over by this
   * stream. A call the stream before was handed and never answered is handed
   * out again.
   */
  connect(input: {
    spaceId: string;
    subject: string;
    label: string;
    root: string;
    connection: string;
    sendsQueue: boolean;
    now: Date;
  }): Promise<CodeMachineRecord>;
  /** invariant: false when another stream holds the machine, it went, or there is none. */
  touch(id: string, connection: string, now: Date): Promise<boolean>;
  /**
   * invariant: the machine is marked gone and its calls dropped, unless
   * another stream holds it. The row stays, for the folder.
   */
  disconnect(id: string, connection: string, now: Date): Promise<void>;
  /** invariant: only when connected and its stream was seen at or after `since`. */
  getForSpace(spaceId: string, subject: string, since: Date): Promise<CodeMachineRecord | null>;
  /** invariant: as it was last connected, gone or not. */
  getLastForSpace(spaceId: string, subject: string): Promise<CodeMachineRecord | null>;
  /** invariant: false when the machine is gone, or there is none. */
  markFilesChanged(id: string, now: Date): Promise<boolean>;
  get(id: string): Promise<CodeMachineRecord | null>;

  createCall(input: {
    machineId: string;
    chatId: string | null;
    tool: string;
    input: string;
  }): Promise<CodeMachineCallRecord>;
  getCall(id: string): Promise<CodeMachineCallRecord | null>;
  /**
   * invariant: only calls nobody was handed yet and not canceled, marked
   * delivered at `now`; oldest first, ties by id.
   */
  claimCalls(machineId: string, now: Date): Promise<CodeMachineCallRecord[]>;
  /** invariant: only a call not answered or canceled yet; returns how many rows changed. */
  answerCall(input: {
    id: string;
    machineId: string;
    result: string;
    isError: boolean;
    now: Date;
  }): Promise<number>;
  /** invariant: only a call not answered yet; returns how many rows changed. */
  cancelCall(id: string, now: Date): Promise<number>;
  /**
   * invariant: the ids of the machine's canceled calls it had been handed,
   * sorted, for telling it to stop. They are dropped with this, as are
   * canceled calls it never saw.
   */
  takeCanceled(machineId: string): Promise<string[]>;

  deleteCall(id: string): Promise<void>;
}
