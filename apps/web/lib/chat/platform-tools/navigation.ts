/**
 * renkei_link — where things are in the app, as links the person can
 * follow: the pages of the menu, a setting or connector down to the element
 * that holds it (lib/app-places.ts, the top-bar search's own index), and the
 * person's own spaces, code spaces and prompt libraries by name.
 *
 * Every link is absolute, built on the address the person reached the app
 * at (shared.ts's linkTo): the app stands behind a proxy, and a model left
 * to guess a host would invent one. The organization's pages are listed
 * for operators only, the same rule the search applies.
 */

import { matchPlaceEntries, withFind } from '@/lib/app-places';
import { withBack } from '@/lib/connectors/connect-return';
import { errorResult, textResult, type LocalTool, type LocalToolContext } from '../local-tools';
import { loadChatSidebar } from '../sidebar';
import { listAccessibleLibraries } from '../prompts';
import { isOperator, markdownLink } from './shared';
import { canSeeBatchJobs } from '@/lib/batch-jobs/access';

export const LINK_TOOL = 'renkei_link';

export interface AppPage {
  title: string;
  href: string;
  /** What the page is for, in a line the model can repeat. */
  about: string;
  keywords: string;
  operatorOnly?: boolean;
}

/** The pages of the menu (app/(app)/nav.tsx) and the doors beside them. */
export const APP_PAGES: readonly AppPage[] = [
  {
    title: 'Home',
    href: '/',
    about: 'What needs attention: approvals, questions, recent runs.',
    keywords: 'dashboard start feed inbox',
  },
  {
    title: 'Bots',
    href: '/agents',
    about: 'The bots this person owns or can use.',
    keywords: 'automation runs schedule',
  },
  {
    title: 'Library',
    href: '/library',
    about:
      'One search over what is indexed for this person and their connected tools, and its sources.',
    keywords: 'knowledge search index sources documents tickets pages',
  },
  {
    title: 'Artifacts',
    href: '/chat/artifacts',
    about: 'Files uploaded to chats and files chats made.',
    keywords: 'files uploads documents generated',
  },
  {
    title: 'Files',
    href: '/files',
    about: 'The file shares this person can browse.',
    keywords: 'shares folders network drive',
  },
  {
    title: 'Chat',
    href: '/chat',
    about: 'Every chat this person can open.',
    keywords: 'chats conversations history',
  },
  {
    title: 'New chat',
    href: '/chat/new',
    about: 'Start a new chat.',
    keywords: 'start conversation',
  },
  {
    title: 'Projects',
    href: '/projects',
    about: 'Projects: a plan with milestones and deliverables, and the people working through it.',
    keywords: 'project plan milestones deliverables stakeholders roadmap',
  },
  {
    title: 'Spaces',
    href: '/spaces',
    about: 'Chat spaces: shared instructions, memory and files.',
    keywords: 'chat spaces workspace',
  },
  {
    title: 'Teams',
    href: '/preferences/teams',
    about:
      'Teams of people: form a team, ask people to join, answer an invitation, leave, and (a leader) write the team’s context that its members’ chats and bots carry.',
    keywords: 'team teams people members leaders invite invitation join leave team context group',
  },
  {
    title: 'Code',
    href: '/code',
    about:
      'Code spaces: a repository to work in. Each has an Environments page: the environments it deploys to, the branches assigned to them, and each branch’s pipeline, runs and variables.',
    keywords:
      'code spaces repository repositories git deploys deployments environments production pipeline variables secrets',
  },
  {
    title: 'New code space',
    href: '/code/new',
    about: 'Make a code space on a Bitbucket or GitHub repository.',
    keywords: 'create repository clone',
  },
  {
    title: 'Prompt libraries',
    href: '/preferences/prompts',
    about: 'Reusable prompts, kept in libraries that can be shared.',
    keywords: 'prompts templates library',
  },
  {
    title: 'Memory',
    href: '/preferences/memory',
    about: 'What chats remember about this person.',
    keywords: 'memories remember notes',
  },
  {
    title: 'Notifications',
    href: '/notifications',
    about: 'Everything this person was notified about.',
    keywords: 'alerts unread',
  },
  {
    title: 'Preferences',
    href: '/preferences',
    about:
      'Appearance, voice, models, chats, prompt libraries, connectors, tool permissions, high-risk tools for bots and code spaces, notifications, memory, security and your data — one section each.',
    keywords: 'settings options theme',
  },
  {
    title: 'Connectors',
    href: '/preferences/connectors',
    about: 'Connect or disconnect the systems tools act in.',
    keywords: 'connections integrations oauth sign in',
  },
  {
    title: 'Tutorials',
    href: '/tutorials',
    about: 'Replay a guided tour.',
    keywords: 'tours help guide walkthrough',
  },
  {
    title: 'Batch jobs',
    href: '/batch-jobs',
    about: 'Batch jobs and their schedules.',
    keywords: 'bulk schedule jobs',
  },
  {
    title: 'Usage',
    href: '/activity',
    about: "This person's own tokens, runs and tool calls: the first tab of Activity.",
    keywords: 'my usage tokens spend utilization statistics tools calls errors failing',
  },
  {
    title: 'Activity log',
    href: '/activity/log',
    about: 'The log of what was done as this person: the second tab of Activity.',
    keywords: 'logs audit history events',
  },
  {
    title: 'Organization',
    href: '/admin',
    about: 'The organization console.',
    keywords: 'admin administration operators',
    operatorOnly: true,
  },
  {
    title: 'Organization usage',
    href: '/admin/usage',
    about: "The whole organization's tokens, runs and tool calls.",
    keywords: 'admin usage tokens spend people statistics',
    operatorOnly: true,
  },
  {
    title: 'Models',
    href: '/admin/llm-models',
    about: 'The models the organization offers.',
    keywords: 'llm models roster providers',
    operatorOnly: true,
  },
  {
    title: 'About',
    href: '/about',
    about: 'Version and what changed.',
    keywords: 'version changelog release notes',
  },
];

const MAX_LINKS = 10;

interface Destination {
  label: string;
  href: string;
  detail: string;
  /** What a query is matched against, lower-cased. */
  haystack: string;
  title: string;
}

function pageDestinations(operator: boolean, seesBatchJobs: boolean): Destination[] {
  return APP_PAGES.filter(
    (page) =>
      (operator || page.operatorOnly !== true) && (seesBatchJobs || page.href !== '/batch-jobs')
  ).map((page) => ({
    label: page.title,
    href: page.href,
    detail: page.about,
    title: page.title.toLowerCase(),
    haystack: `${page.title} ${page.about} ${page.keywords}`.toLowerCase(),
  }));
}

/** The person's own spaces, code spaces and prompt libraries, by name. */
async function ownDestinations(subject: string): Promise<Destination[]> {
  const [sidebar, libraries] = await Promise.all([
    loadChatSidebar(subject).catch(() => null),
    listAccessibleLibraries(subject).catch(() => []),
  ]);
  const named = (label: string, href: string, kind: string, extra = ''): Destination => ({
    label,
    href,
    detail: kind,
    title: label.toLowerCase(),
    haystack: `${label} ${kind} ${extra}`.toLowerCase(),
  });
  return [
    ...(sidebar?.spaces ?? []).map((space) =>
      named(space.name, `/spaces/${space.id}`, 'Chat space')
    ),
    ...(sidebar?.code.spaces ?? []).map((space) =>
      named(
        space.name,
        `/code/${space.id}`,
        `Code space${space.repoFullName ? ` on ${space.repoFullName}` : ''}`,
        'repository'
      )
    ),
    ...libraries.map(({ library }) =>
      named(library.name, `/preferences/prompts/${library.id}`, 'Prompt library', 'prompts')
    ),
  ];
}

/**
 * The destinations every word of the query appears in: title matches
 * first, then the rest, pages before settings before the person's own
 * things within each.
 */
export function matchDestinations(query: string, candidates: Destination[]): Destination[] {
  const needle = query.trim().toLowerCase();
  const terms = needle.split(/\s+/).filter(Boolean);
  if (terms.length === 0) return [];
  const matched = candidates.filter((entry) =>
    terms.every((term) => entry.haystack.includes(term))
  );
  const titled = (entry: Destination) => entry.title.includes(needle);
  return [...matched.filter(titled), ...matched.filter((entry) => !titled(entry))];
}

function linesOf(context: LocalToolContext, destinations: Destination[]): string {
  return destinations
    .map((entry) => `- ${markdownLink(context, entry.label, entry.href)}: ${entry.detail}`)
    .join('\n');
}

export function navigationTools(): LocalTool[] {
  return [
    {
      readOnly: true,
      def: {
        name: LINK_TOOL,
        description:
          'Links to places in Renkei itself: a page (Preferences, Connectors, Usage, Code, Prompt libraries, …), a specific setting or connector card (e.g. "dark mode", "notifications", "github"), or one of this person\'s own spaces, code spaces or prompt libraries by name. Call it whenever a reply should point the person somewhere in the app — never write a Renkei address from memory, the host is only known here. Give `to` (a few words); omit it to list the main pages. Hand the links over as the Markdown links returned.',
        inputSchema: {
          type: 'object',
          properties: {
            to: {
              type: 'string',
              description:
                'What the person wants to reach: a page, a setting, a connector, or the name of a space or prompt library. Omit to list the main pages.',
            },
          },
        },
      },
      async execute(input, context) {
        const operator = isOperator(context);
        // Batch jobs is a page most people are not shown (lib/batch-jobs/access.ts).
        const seesBatchJobs = await canSeeBatchJobs({
          subject: context.subject,
          roles: [...(context.roles ?? [])],
        }).catch(() => false);
        const pages = pageDestinations(operator, seesBatchJobs);
        const query = typeof input.to === 'string' ? input.to.trim() : '';
        if (!query) {
          return textResult(`The main pages of Renkei:\n${linesOf(context, pages)}`);
        }
        const places: Destination[] = matchPlaceEntries(query.toLowerCase(), operator).map(
          (place) => ({
            label: place.title,
            // A connector this person has not added has no row to land on:
            // the words let the page show what to connect instead.
            // Once it is connected they are brought back to this chat.
            href:
              place.section === 'Connectors'
                ? withBack(withFind(place.href, query), `/chat/${context.chatId}`)
                : place.href,
            detail: place.where,
            title: place.title.toLowerCase(),
            haystack: '',
          })
        );
        const found = [
          ...matchDestinations(query, pages),
          ...places,
          ...matchDestinations(query, await ownDestinations(context.subject)),
        ];
        // A place can be reached two ways (a page and its own setting): once each.
        const seen = new Set<string>();
        const unique = found.filter((entry) =>
          seen.has(entry.href) ? false : (seen.add(entry.href), true)
        );
        if (unique.length === 0) {
          return errorResult(
            `Nothing in Renkei matched "${query}". Try fewer or different words, or call ${LINK_TOOL} with no input to list the main pages. To see every space this person has, find renkei_list_spaces with find_tools rather than trying names one by one.`
          );
        }
        return textResult(
          `Found ${Math.min(unique.length, MAX_LINKS)} place(s) for "${query}":\n${linesOf(context, unique.slice(0, MAX_LINKS))}`
        );
      },
    },
  ];
}
