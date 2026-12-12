# Organization accounts

A connection to Jira, Jira Service Management, Confluence or Salesforce is
normally one person's own: they sign in, and their bots act as them. An
**organization account** is a connection that is the organization's
instead: a service account an admin signs in once, for the people and
groups the admin names. It is for bots whose owner has not connected the
product themselves, and for organization bots, which have no owner to act
as.

Webex, Outlook and the other products whose work is a person's own stay
individual; there is no organization account of them.

## What an admin decides

Organization → Organization accounts (`/admin/organization-accounts`)
lists the accounts by product. For each one an admin gives:

- **A name**, as people and bots will see it ("Service desk robot"). Two
  accounts of one product cannot share a name.
- **The most a bot can do through it**: _Read only_, or _May make
  changes_. This is a ceiling, not a permission: a bot allowed to change
  things does not change anything through a read-only account, and a bot
  that only reads stays that way through one that may make changes.
- **Who can use it**: people by name, and groups as the identity provider
  names them at sign-in. Nobody named is nobody — an admin too, unless
  they are on the list.

A product may have several accounts, so that one reads and another may
change things, each open to the people who should have that much.

The account then needs its service account signed in: "Sign in" sends the
admin to the product through the organization's own app for it
(Organization → Connectors), and whoever signs in there is who the account
acts as. Sign in as the service account, not as yourself: an account a
person has already connected as their own is refused, so that one person's
access never becomes everyone's by accident.

## Which connection a task uses

1. **The person's own connection, when they have one.** An organization
   account is never used in place of it.
2. **Otherwise an organization account open to them**: the one the bot
   names when it is open to that person, else the first by name.
3. **Otherwise nothing**: the product's tools are not offered.

The person is whoever the task is for. A bot shared with someone who is
not on an account's list does not use that account for their tasks,
whoever owns the bot — otherwise sharing a bot would be a way around the
list. The ceiling holds for the same reason: a bot cannot do through the
organization's account what the admin did not allow through it.

## How it is kept

An account is a row in `organization_accounts` and, once signed in, a
grant in `provider_grants` held by `org:accounts` instead of a person.
Its tokens are sealed under the organization's key
(`docs/delegate-key-design.md`, "The organization's key"), which every
admin holds and which opens while any admin has a live sign-in or is
within their background window. When no admin is, work through an
organization account waits and says it needs an admin to sign in.

Removing an account signs its service account out of Renkei, unless
another account is signed in as the same one.

## Where the code is

- `packages/db/src/store/domains/organization-accounts/` — the store.
- `apps/web/lib/organization-accounts/rules.ts` — who may use an account,
  which one is chosen, what the ceiling allows; pure, with its tests.
- `apps/web/lib/organization-accounts/accounts.ts` — what the console's
  routes do (`app/api/admin/organization-accounts/`).
- `app/(app)/admin/organization-accounts/accounts.model.ts` — the page.
- `handleOrganizationAccountCallback` in `app/api/oauth/callback/route.ts`
  — the sign-in coming back.

## Not built yet

- The tool surface does not use an account yet: steps 2 and 3 above are
  the rule the store and `rules.ts` are ready for.
- Salesforce accounts (the sign-in through an org's connected app).
- Restrictions finer than the ceiling (which tools, which projects).
- Changing the organization's key by hand.
