# Projects — design

Written 2026-12-13, with stage 2. Stages 1 and 2 are code; the rest is the
agreed direction.

## What a project is

A project is a piece of work with an end: a plan of milestones, the
deliverables under each, and the people working through it — some of whom,
later, bring bots in to help. It is the place where that work is tracked:
who has what, what is next, what is late, and what the people around the
project were told.

It is not a space. A **space** (what used to be called a chat project, or a
code project) is shared context for chats: instructions, files and memory.
A **project** is a plan and the people on it. Stage 1 renamed the old
"projects" to spaces everywhere — tables, routes, tool names, the sandbox's
keys, the audit trail — so the word was free for this.

It is not Jira either. A team whose work lives in Jira keeps it there, and
the Jira Admin connector (`docs/project-management-design.md`) takes the
legwork around it. Projects are for work with no Jira space, and for the
people around a project — a sponsor, a client lead — who would never open
one.

## Roles

Four, one per person per project (`apps/web/lib/projects/roles.ts`; the
routes refuse by these rules and the screens offer by them):

|                                           | Stakeholder | Contributor | Product owner | Project manager |
| ----------------------------------------- | ----------- | ----------- | ------------- | --------------- |
| See the plan and who is on it             | ✓           | ✓           | ✓             | ✓               |
| Keep their own deliverables up to date    |             | ✓           | ✓             | ✓               |
| Take a deliverable nobody has             |             | ✓           | ✓             | ✓               |
| Change milestones, dates and who has what |             |             | ✓             | ✓               |
| Add people and change roles               |             |             |               | ✓               |

- Whoever starts a project is its project manager. A project always has
  one: the last cannot leave or step down until someone else is one.
- Anyone may leave. Their deliverables go back to being nobody's.
- A stakeholder follows along and changes nothing. From stage 5 they can
  ask about the project and send a _request_; they never hand out work.
  A sponsor is a stakeholder who approves the charter, not a fifth role.
- People are the organization's own: someone is added from the directory,
  so nobody is on a project who cannot sign in to see it.
- A bot has no role (stage 4). It comes in with a person, can do no more
  than that person can, and leaves when they do.

## What is stored, and what is read off the plan

Migration 239, behind `getDataStore().projects`:

- `projects` — name, goal, the day it needs to be done, who started it.
- `project_members` — who, in which role, a few words on what they are
  there for, and who added them.
- `project_milestones` — the plan's steps in order, each with a day and
  the moment it was marked done.
- `project_deliverables` — the work under a milestone: whose it is, when
  it is due (its milestone's day when it has none of its own), and one of
  not started, in progress, in review, done.

How a project is going is **not** stored. Planning, on track, needs
attention or done; which milestone is next; how far along it is; the
sentences under "Where things stand"; and what "Needs attention" lists are
all worked out from the plan against today, each time it is shown
(`apps/web/lib/projects/plan.ts`). A status nobody has to remember to
update cannot be out of date.

Days are calendar days, stored as `YYYY-MM-DD` text, so a due day is the
same day in every zone.

Names, goals and dates are plain, as a space's name is. What a project
will hold that is sealed — its charter, its files, its chats — comes with
a key of its own, wrapped to the people on it the way a space's is
(`docs/delegate-key-design.md`); that arrives with the first sealed
content, in stage 3.

## Screens

`/projects` lists the projects a person is on. `/projects/new` starts one:
a name, what it is for, when, who, and a starter plan or a blank one.
`/projects/[id]` has a tab each for the Overview, the Plan and the People.
Behaviour is in the models beside the components
(`new-project.model.ts`, `project-screen.model.ts`); `e2e/projects.spec.ts`
walks the path end to end, a stakeholder's read-only view included.

Projects is a row in the menu (a flag), above Spaces (a ringed planet).
Alt+P opens Projects; Spaces moved to Alt+S.

## Stages

1. **Spaces.** The old projects renamed, inside and out. _Done._
2. **Foundation.** Projects, the four roles, milestones and deliverables;
   the list, start, Overview, Plan and People screens. _Done._
3. **Charter and sign-off.** A charter the sponsor approves; a deliverable
   handed in for review and signed off by the product owner (until then
   whoever changes the plan, or its owner, marks it done); notifications
   for what waits on someone. The project key.
4. **Bots as contributors.** A contributor brings in their own bot and
   puts it on a deliverable; the person stays answerable for it.
5. **Stakeholders ask.** A project assistant that answers from the plan; a
   stakeholder's instruction becomes a request the project manager
   answers. A project's own files and chats.
6. **Updates.** A weekly update drafted from the plan and the week's work,
   posted by a person.

## Decided

- Projects are encrypted under a project key like spaces, once they hold
  something to seal.
- Stakeholders are people in the organization, for now.
- A project has its own files and chats; it does not borrow a space's.
- The rename to spaces was a clean break: no redirects from the old
  addresses, no old tool names kept working.
