# Organization bots

A bot is normally one person's: it works as them, on their accounts, and
they share it person by person. An **organization bot** belongs to the
organization instead. Nobody is its owner, any admin can change it, and
the admins say who may ask it. It does not stop when the person who made
it leaves.

In the data it is a bot whose `owner_subject` is `org:bots`
(`ORGANIZATION_BOT_SUBJECT`); the rules that follow from that are in
`packages/agents/src/organization-bot.ts`, pure and tested.

## What an admin decides

Bots → _New bot for the organization_ opens the builder with what the
organization has (its connector accounts, its other bots) rather than
what the admin has. Once saved, the bot's page has an **Open to** tab in
place of sharing: people by name, and groups as the identity provider
names them at sign-in. Nobody named is nobody but the admins.

An admin, here, is a person who holds the organization's key
(`docs/delegate-key-design.md`): it is wrapped for an admin at their
sign-in and taken from a person who is one no longer at theirs. That is
the same list as who can open what the bot keeps.

A person the bot is open to can message it and bring it into their chats.
It is among their bots, marked as the organization's, and they see
nothing of how it is set up.

## Who a task is for

| It was started by              | It works for | Tokens count for       | A change it prepares waits for |
| ------------------------------ | ------------ | ---------------------- | ------------------------------ |
| a person, by hand or in a chat | that person  | that person            | that person                    |
| a person's bot handing work on | that person  | that person            | that person                    |
| a schedule, or another system  | nobody       | the organization alone | any admin                      |

"Works for" decides the accounts too. The bot goes through the
organization's connector accounts (`docs/organization-accounts.md`) and
nothing else: with a person, the accounts open to that person; with
nobody, any account the admins made, among those the bot is kept to. It
never uses a person's own connection, so it has no mailbox, calendar or
messages of anybody's: no Outlook, no Webex.

A card that waits on any admin is owned by `org:bots`; every admin sees
it among their own, and the first to decide has decided.

## What it cannot do

- **Be started by an event.** An event (a new mail, a finished job)
  starts the bots of the person it belongs to, and this bot is nobody's.
  It runs on a schedule, when asked, or through a key for another system.
- **Put a person's bot to work on its own.** It hands work to the
  organization's other bots freely. It hands work to a person's bot only
  when its own task came from that person's bot, and then only to that
  person's bots. Set going by a schedule, or by a person asking it
  directly, it never turns round and asks a person's bot.

A person's bot may have an organization bot as a teammate when it is open
to them. For a bot shared with a colleague, it must be open to the owner
and to the colleague who asked.

## What it keeps

Nothing of its own accord. A person's bot writes down what its next run
needs (`remember`) and may be handed knowledge notes from a chat; an
organization's bot works for one person now and another next, so a note
taken for one would be read back to the other. It is not offered
`remember`, `appendAgentMemory` writes nothing for it, and
`agent_knowledge_write` and `agent_knowledge_update` refuse it
(`keepsItsOwnNotes`, `packages/agents/src/organization-bot.ts`). What it
knows from one task to the next is what an admin wrote under Knowledge on
its page.

## The key

What is stored for the bot (its turns) is sealed under the
organization's key, which opens through whichever admin's key is held.
With none held, a task is parked, "needs an admin to sign in", and the
next admin's sign-in puts it back on the queue.

## Not built yet

- Starting on an event of the organization's own (a ticket created in a
  service account's project).
- A page of its own for the organization's bots; they are listed on Bots.
- Telling the admins by mail when a scheduled task fails: it is in the
  feed of whoever it worked for, and on the bot's page.
