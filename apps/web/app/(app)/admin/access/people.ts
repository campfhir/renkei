/**
 * Everyone Access lists, as its two pages read them: the list
 * (page.tsx) and a person's own page ([subject]/page.tsx).
 *
 * People are unioned from the identity spine (anyone who signed in) and
 * grant owners, not read from one: a grant can outlive its owner's last
 * sign-in, and someone who signed in but linked nothing still belongs in
 * the answer to "who has access".
 */

import { getDataStore } from '@renkei/db';

export interface PersonGrant {
  provider: string;
  accountId: string;
  displayName: string | null;
  expiresAt: Date;
  expired: boolean;
}

export interface AccessPerson {
  subject: string;
  name: string;
  email: string | null;
  lastActive: Date | null;
  /** The roles they hold, by id. */
  given: string[];
  /** The permissions given to them alone, beside their roles'. */
  permissions: string[];
  external: boolean;
  /** Their email is not proven theirs: they reach only their preferences. */
  unverified: boolean;
  /** An administrator deactivated them: no sign-in, no permissions, offered to nobody. */
  deactivated: boolean;
  /** Their webhooks are stopped until they next sign in. */
  webhooksStopped: boolean;
  hasPassword: boolean;
  /** They hold an encryption key, which an operator may remove for someone gone for good. */
  hasKey: boolean;
  grants: PersonGrant[];
}

export interface AccessPeople {
  people: AccessPerson[];
  roles: { id: string; name: string; permissions: string[] }[];
}

/** Everyone, by name, and every role in the order Organization › Roles lists them. */
export async function loadAccessPeople(now: Date): Promise<AccessPeople> {
  const store = getDataStore();
  const [
    identities,
    grants,
    activity,
    keyRows,
    roles,
    personRoles,
    own,
    externals,
    passwords,
    unproven,
    deactivated,
    stopped,
    seen,
  ] = await Promise.all([
    store.identities.list(),
    store.orgAccess.listGrants(),
    store.sessions.lastUsedBySubject(),
    store.orgAccess.listKeyHolders(),
    store.roles.list(),
    store.roles.listPeople(),
    store.roles.listPersonPermissions(),
    store.identities.externalSubjects(),
    store.passwordLogins.subjectsWithPassword(),
    store.identities.unverifiedSubjects(),
    store.identities.deactivatedSubjects(),
    store.identities.webhooksStoppedSubjects(),
    store.identities.lastSeen(),
  ]);
  const gone = new Set(deactivated);
  const withoutWebhooks = new Set(stopped);
  const external = new Set(externals);
  const withPassword = new Set(passwords);
  const unverified = new Set(unproven);
  const withKey = new Set(keyRows.map((row) => row.subject));

  const people = new Map<string, AccessPerson>();
  const personFor = (subject: string): AccessPerson => {
    let person = people.get(subject);
    if (!person) {
      person = {
        subject,
        name: subject,
        email: null,
        lastActive: null,
        given: [],
        permissions: [],
        external: external.has(subject),
        unverified: unverified.has(subject),
        deactivated: gone.has(subject),
        webhooksStopped: withoutWebhooks.has(subject),
        hasPassword: withPassword.has(subject),
        hasKey: withKey.has(subject),
        grants: [],
      };
      people.set(subject, person);
    }
    return person;
  };
  for (const identity of identities) {
    const person = personFor(identity.subject);
    person.name = identity.displayName || identity.email;
    person.email = identity.email;
  }
  for (const grant of grants) {
    if (!grant.subject) continue;
    const person = personFor(grant.subject);
    // A grant's display name beats a bare subject when no identity exists.
    if (person.name === person.subject && grant.displayName) person.name = grant.displayName;
    person.grants.push({
      provider: grant.provider,
      accountId: grant.accountId,
      displayName: grant.displayName,
      expiresAt: grant.expiresAt,
      expired: grant.expiresAt.getTime() < now.getTime(),
    });
  }
  for (const row of activity) {
    const person = people.get(row.subject);
    if (person) person.lastActive = row.lastUsedAt;
  }
  // A session's row goes when it expires; the identity remembers past it.
  for (const row of seen) {
    const person = people.get(row.subject);
    if (person && row.lastSeenAt && (!person.lastActive || row.lastSeenAt > person.lastActive)) {
      person.lastActive = row.lastSeenAt;
    }
  }
  for (const row of personRoles) {
    const person = people.get(row.subject);
    if (person) person.given.push(row.roleId);
  }
  for (const row of own) {
    people.get(row.subject)?.permissions.push(row.permission);
  }
  return {
    people: [...people.values()].sort(
      (a, b) => a.name.localeCompare(b.name) || a.subject.localeCompare(b.subject)
    ),
    roles: roles.map(({ id, name, permissions }) => ({ id, name, permissions })),
  };
}
