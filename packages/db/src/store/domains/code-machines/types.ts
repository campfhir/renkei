/** A person's own computer, connected to a local code space through the CLI. */
export interface CodeMachineRecord {
  id: string;
  spaceId: string;
  subject: string;
  /** What the CLI calls the machine. */
  label: string;
  /** The directory the CLI was started in, as that machine spells it. */
  root: string;
  /** The stream that holds the machine now; connecting again replaces it. */
  connection: string;
  connectedAt: Date;
  seenAt: Date;
  /**
   * The CLI's full screen sends its chats' queue when a reply ends; while
   * it is connected the page holds back (migration 223).
   */
  sendsQueue: boolean;
  /** When its CLI went; null while connected (migration 224). The row stays, so the folder is still known. */
  disconnectedAt: Date | null;
  /** When the CLI last said the folder changed; null before it ever did. */
  filesChangedAt: Date | null;
}

/** One tool call a chat turn handed to a machine. */
export interface CodeMachineCallRecord {
  id: string;
  machineId: string;
  /** Null for a call the space page made itself: then sealed under the space's key. */
  chatId: string | null;
  tool: string;
  /** Ciphertext under the chat's key (the space's, for a page's call). */
  input: string;
  /** The machine's answer, sealed as its input is; null until it answers. */
  result: string | null;
  isError: boolean;
  createdAt: Date;
  deliveredAt: Date | null;
  answeredAt: Date | null;
  canceledAt: Date | null;
}

/**
 * Connected machines and the calls in flight to them (migration 220).
 * Who may connect, call or answer is the caller's to decide; ids arrive
 * from URLs and a malformed one is refused (22P02).
 */
export interface CodeMachineStore {
  /**
   * This person's machine for the space, held by `connection` from
   * `now`: a new row, or theirs taken over by this stream. A call the
   * stream before was handed and never answered is handed out again.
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
  /** The stream is still there at `now`; false when another holds the machine, it went, or none. */
  touch(id: string, connection: string, now: Date): Promise<boolean>;
  /**
   * The stream closed at `now`: the machine is marked gone and its calls
   * dropped, unless another stream holds it. The row stays, for the folder.
   */
  disconnect(id: string, connection: string, now: Date): Promise<void>;
  /** This person's machine for the space, when connected and its stream seen at or after `since`. */
  getForSpace(spaceId: string, subject: string, since: Date): Promise<CodeMachineRecord | null>;
  /** This person's machine for the space as it was last connected, gone or not. */
  getLastForSpace(spaceId: string, subject: string): Promise<CodeMachineRecord | null>;
  /**
   * The person's machine last connected from this folder of this machine
   * (`label` and `root` as the CLI said them), in a local code space that
   * is still there: the space a CLI that lost its own note of it was
   * using. Gone or not; the newest connection wins, ties by id.
   */
  getLastForFolder(subject: string, label: string, root: string): Promise<CodeMachineRecord | null>;
  /** Its CLI said the folder changed at `now`; false when the machine is gone, or none. */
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
   * Hand out the machine's calls nobody was handed yet (not canceled),
   * marking them delivered at `now`; oldest first, ties by id.
   */
  claimCalls(machineId: string, now: Date): Promise<CodeMachineCallRecord[]>;
  /** The machine's answer to one of its calls not answered or canceled yet; how many rows changed. */
  answerCall(input: {
    id: string;
    machineId: string;
    result: string;
    isError: boolean;
    now: Date;
  }): Promise<number>;
  /** The turn gave up on a call not answered yet; how many rows changed. */
  cancelCall(id: string, now: Date): Promise<number>;
  /**
   * The ids of the machine's canceled calls it had been handed, for
   * telling it to stop; they are dropped with this, as are canceled calls
   * it never saw. Sorted.
   */
  takeCanceled(machineId: string): Promise<string[]>;
  /** Drop a call the turn has read. */
  deleteCall(id: string): Promise<void>;
}
