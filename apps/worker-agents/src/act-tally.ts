/**
 * why: an act that is itself a batch (a bulk mail job over five hundred
 * messages, a bulk Jira transition) is reported once per run and headline
 * (`ActOutcomeDescriptor.coalesce: 'run'`), and every repeat bumps a count on
 * that same row ("Started archiving a batch of email ×13"). The toast pile and
 * the push already collapsed repeats per run and tool; the feed page did not,
 * and a weekday sweep over thirteen senders was twenty-six cards saying nothing
 * new after the first.
 *
 * why: the bookkeeping is its own module because the engine fires
 * `notifier.act()` without awaiting it, so a loop's calls overlap: the second
 * can arrive before the first row is inserted. That is the whole difficulty,
 * and it is testable with a pair of fakes and no database, so it does not live
 * inside the notifier.
 *
 * invariant: the claim is synchronous: the key is taken, and the row's id
 * chosen, before any I/O. The writes for one key are chained, so the count a
 * row carries only ever goes up and the insert always lands before the first
 * update.
 *
 * invariant: the tally is per notifier, which is per run, and so per agent,
 * since a run has exactly one. Two agents sweeping the same mailbox at once
 * never share a notifier, so they never share a row; a fresh run of the same
 * agent starts its count at one.
 */

export interface TallyWrites {
  /** invariant: resolves whether the row exists. */
  insert(id: string): Promise<boolean>;
  /** invariant: only called after a successful insert. */
  update(id: string, count: number): Promise<void>;
}

export interface TallyOutcome {
  /**
   * invariant: true for the call that inserted the row, the one worth a push or
   * an email.
   */
  first: boolean;
  /**
   * invariant: how many times this key has been claimed in the run, this call
   * included.
   */
  count: number;
}

interface Tally {
  id: string;
  count: number;
  /**
   * invariant: every write for this key, in order; resolves whether the row
   * exists.
   */
  chain: Promise<boolean>;
}

export interface RunTally {
  /**
   * invariant: resolves once this call's write has settled (the insert for the
   * first, the tallied headline for a repeat), so a caller awaiting it sees the
   * row as it stands after the call.
   */
  record(key: string, id: string, writes: TallyWrites): Promise<TallyOutcome>;
}

export function createRunTally(): RunTally {
  const tallies = new Map<string, Tally>();
  return {
    async record(key, id, writes) {
      const existing = tallies.get(key);
      if (!existing) {
        const tally: Tally = { id, count: 1, chain: writes.insert(id) };
        tallies.set(key, tally);
        // why: a failed insert is the notifier's WARN, not ours. The tally
        // keeps the key so the repeats stay quiet rather than each trying
        // afresh and each writing a row of its own.
        await tally.chain.catch(() => false);
        return { first: true, count: 1 };
      }
      existing.count += 1;
      const count = existing.count;
      existing.chain = existing.chain.then(async (exists) => {
        if (!exists) return false;
        await writes.update(existing.id, count);
        return true;
      });
      await existing.chain.catch(() => false);
      return { first: false, count };
    },
  };
}

/**
 * example: "Started archiving a batch of email" → "Started archiving a batch of
 * email ×13".
 */
export function talliedHeadline(headline: string, count: number): string {
  return count > 1 ? `${headline} ×${count}` : headline;
}
