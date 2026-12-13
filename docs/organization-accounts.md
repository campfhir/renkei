# Organization accounts

A connection to Jira, Jira Service Management, Confluence, Salesforce or
SharePoint is normally one person's own: they sign in, and their bots act as them. An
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
2. **Otherwise an organization account open to them.** When several are,
   one that may make changes before one that only reads, then by name. A
   bot's owner can keep the bot to some of them in the builder ("Servers,
   orgs and accounts"): a bot that should only read is kept to the
   read-only account. The choice is stored with the bot's servers and
   orgs (`agents.connector_instances`, as `jira:<account id>`).
3. **Otherwise nothing**: the product's tools are not offered.

The person is whoever the bot works as: its owner, or in a chat the person
chatting. When a colleague asks a bot that was shared with them, the
account must be open to **both** the owner and the colleague — otherwise
sharing a bot would be a way around the list, and a bot's owner could
have it do for a colleague what the owner may not do themselves. The run's
token says who the task is for (`oauth_access_tokens.asked_by`,
`otherAsker` in `packages/agents/src/asked-by.ts`).

The ceiling holds for the same reason. Through a read-only account no
tool that changes something is offered at all, previews included — the
bot does not see them, so it cannot stage a change for someone to approve
either. Service Management's tools run on the Jira connection when it has
none of its own, and are read only when that one is.

An upload (a Confluence attachment, a SharePoint document) goes out on
the account it was asked through. Its file arrives after the tool
answered, so the slot remembers the account and who the work was for
(`throughAccount`, `lib/mcp-tools/upload-slots.ts`); when the file comes,
it is sent only if that account is still open to all of them and may still
make changes, and the person has not since connected the product
themselves (`organizationAccountMayChange`). Otherwise nothing is sent and
the upload says why.

All of it is decided where the tool list is built, the same way for the
MCP endpoint and for the lists the app shows
(`resolveConnectorAvailability`, `lib/mcp-tools/registry.ts`): the pages
and the endpoint cannot disagree about what a person has.

## Salesforce

Salesforce is one connector per org (production, each sandbox), and an
organization account of Salesforce is an account of one org, chosen when
it is added. It stands where a person's own connection to that org would:
a person connected to production themselves and to no sandbox works in
production as themselves and in the sandbox through the organization's
account for it (`lib/organization-accounts/salesforce.ts`).

Its ceiling is said in the connection's capabilities: a read-only
account's connection carries the reading ones alone (read records, run
reports), so a change through it is refused by the check every Salesforce
call already makes against its connection. A bot is kept to orgs, as
before, not to accounts of an org; with several accounts of one org open,
it is the one that can do the most. The admin connector (building in an
org) is never the organization's account: those changes stay a named
administrator's.

The sign-in asks Salesforce for its login page even when the admin is
signed in to the org, so that they sign in as the service account.

## SharePoint

SharePoint rides the one Microsoft sign-in a person makes for Outlook,
OneDrive, Teams and OneNote, and those stay individual. So:

- **A person has SharePoint of their own** only when their Microsoft
  sign-in carries SharePoint's scopes (`Sites.*`). Someone who connected
  Microsoft for mail alone goes through an organization account for
  SharePoint, and through nothing for the rest.
- **The service account signs in for SharePoint alone**, and for no more
  of it than the ceiling: _Read only_ asks Microsoft for `Sites.Read.All`;
  _May make changes_ for `Sites.ReadWrite.All` and `Sites.Manage.All` too,
  as far as the organization's Microsoft app allows
  (`sharepointAccountScopes`, `lib/organization-accounts/rules.ts`). Never
  mail, files, chats or notes. Microsoft may still put every scope the
  tenant consented to into the token, so the grant is taken to carry only
  what was asked for and granted, and of that no more than the ceiling.
- **A new ceiling signs the service account out.** Its sign-in carries the
  old ceiling, so a SharePoint account whose ceiling changes is signed out
  by the save (the dialog says so first), and an admin signs it in again.
- **Never indexed.** No Graph subscriptions are made for the
  organization's Microsoft sign-in, and the worker's subscription sweep
  passes over it; the tools that watch a library into the Library are not
  offered through it, nor is the "what changed in SharePoint" summary.
- **Organization bots may use it**, as they may the other products' accounts.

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
- `apps/web/lib/organization-accounts/connection.ts` — the rows behind
  those rules: a person's own grant first, else the account open to them.
- `apps/web/lib/organization-accounts/accounts.ts` — what the console's
  routes do (`app/api/admin/organization-accounts/`).
- `app/(app)/admin/organization-accounts/accounts.model.ts` — the page.
- `handleOrganizationAccountCallback` in `app/api/oauth/callback/route.ts`
  — the sign-in coming back (`organizationSharePointCallback` for
  SharePoint).
- `organizationGraphAuth` in `lib/mcp-tools/graph/graph-auth.ts` — the
  SharePoint tools' calls on the organization's Microsoft sign-in.

## Not built yet

- Restrictions finer than the ceiling (which tools, which spaces).
- Changing the organization's key by hand.
- The Connectors page does not say yet that a product is reached through
  the organization's account, and Jira's approval-field and site lookups
  outside the tool list still ask for a person's own connection.
