/**
 * why: the numbered files beside this one are payloads, not modules. An admin
 * pastes each one verbatim into Admin → Email sanitizer → Cleaner scripts,
 * where the sandbox evaluates it as `const __fn = ( <file> );`, so they cannot
 * carry an import. Without this file `tsc` reads `email: CleanerMessage` as a
 * name that does not exist and the package fails to typecheck, as it did
 * between `06f72a2` and this file existing.
 *
 * invariant: this is the third rendering of one shape, beside the JSON literal
 * in `src/scripts/run.ts` (what the guest is really handed, the source of
 * truth) and `CLEANER_TYPES` in
 * `apps/web/lib/email-sanitizer/cleaner-types.ts` (what the editor
 * autocompletes). All three stay identical: a field declared here but never
 * marshalled reads `undefined` in a script, a script error is a recorded
 * no-op, so the message indexes uncleaned and nothing in the UI says so.
 * `cleaner-types.test.ts` fails if they drift.
 *
 * invariant: nothing here is emitted or shipped.
 */

interface CleanerItemBase {
  /**
   * invariant: the body as cleaned so far, links already decoded and whitespace
   * tidied.
   */
  text: string;

  subject: string;
  fromAddress: string;
  fromName: string;

  /** invariant: the authenticated sender, when it differs from the visible From. */
  senderAddress: string | null;
  replyToAddress: string | null;
  /** vendor: system relays often tag the RFC Message-ID distinctively. */
  messageId: string | null;
  receivedAt: string | null;
}

interface CleanerMessage extends CleanerItemBase {
  kind: 'msg';
}

/**
 * why: the extra fields are the reason to narrow. An invite's boilerplate is
 * anchored to its structure, and a script that knows the meeting is online can
 * be far more confident about what is conferencing chrome and what is the
 * agenda.
 */
interface CleanerEvent extends CleanerItemBase {
  kind: 'evt';
  organizer: string | null;
  attendees: string[];
  location: string | null;
  startsAt: string | null;
  endsAt: string | null;
  isOnline: boolean;
}

/** invariant: a to-do item from Microsoft To Do or Planner. Bodies are short. */
interface CleanerTask extends CleanerItemBase {
  kind: 'task';
}

type CleanerItem = CleanerMessage | CleanerEvent | CleanerTask;

/**
 * invariant: the shape the sandbox literally passes, with the calendar fields
 * null or empty for a message or a task.
 *
 * why: this looser type stays because it is honest about the runtime and
 * because scripts already written against it keep working. The narrower types
 * say what is really available and stop a script reading an attendee list off
 * an email.
 */
interface CleanerEmail extends CleanerItemBase {
  kind: 'msg' | 'evt' | 'task';
  organizer: string | null;
  attendees: string[];
  location: string | null;
  startsAt: string | null;
  endsAt: string | null;
  isOnline: boolean;
}

/** invariant: a script returns the text to index, unchanged when nothing applies. */
declare type CleanerScript = (email: CleanerEmail) => string;

/** why: the same object under a name that does not lie when it is a meeting. */
declare const item: CleanerEmail;
