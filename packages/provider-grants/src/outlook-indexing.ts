/**
 * security: scopes alone are not consent. A user grants Mail.Read to use the
 * mail tools, and that must not silently wire their inbox to anything in the
 * background. A category takes effect only where the scope and this preference
 * (`metadata.indexing` on the Microsoft grant) agree. Absent means off, the
 * default for every new and every pre-existing grant.
 *
 * invariant: the key is still called `indexing` for storage compatibility, but
 * nothing in Outlook is indexed any more. `mail` means new mail may wake the
 * user's agents: the inbox subscription publishes the `mail.received` domain
 * event behind the "An email arrives" trigger. Mail is personal and never goes
 * into the org knowledge index; subscribers read a message live under this
 * grant.
 *
 * why: Calendar and To Do tasks used to be categories too. Everything in
 * Outlook is personal and left out of the index (migrations 135 and 137 dropped
 * what had been indexed), and a `calendar` or `tasks` flag still stored on an
 * older grant is ignored rather than honoured.
 *
 * why: lives here so the web UI that writes the preference and the worker that
 * enforces it parse one shape. Two parsers is how they would drift.
 */

export interface OutlookIndexingPrefs {
  mail: boolean;
}

export const OUTLOOK_INDEXING_CATEGORIES = ['mail'] as const;

export function outlookIndexingOf(metadata: Record<string, unknown>): OutlookIndexingPrefs {
  const raw =
    typeof metadata.indexing === 'object' &&
    metadata.indexing !== null &&
    !Array.isArray(metadata.indexing)
      ? metadata.indexing
      : {};
  const prefs: Record<string, unknown> = { ...raw };
  return { mail: prefs.mail === true };
}
