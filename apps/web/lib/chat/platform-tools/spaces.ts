/**
 * renkei_create_space and renkei_create_code_space — a space
 * made from a chat, for the person in it, the way the Spaces and Code
 * pages make one.
 *
 * renkei_list_spaces is the look before either: every chat space and
 * code space the person can open — their own and the ones shared with
 * them, never the chats inside — with each code space's repository, so
 * the model can see a space is already there instead of making a second
 * one. The create tools hold the same line themselves: a code space on a
 * repository the person already has one on, or a chat space under a name
 * they already use, is refused with the existing space's link unless the
 * call says `allowDuplicate` — which is for the person asking for a second
 * one on purpose, not for retrying.
 *
 * Both create tools go through the functions those pages' routes call
 * (spaces.ts's createSpace, lib/code/create-space.ts), so a space
 * made here is owned by the person, sealed under its own key and audited
 * exactly as one made by hand. Both act, so the chat asks first.
 *
 * The code space tool exists only where it can work (index.ts): the
 * deployment runs code workspaces AND the person has a Bitbucket or GitHub
 * connection that can clone, push and open pull requests
 * (lib/code/access.ts) — the bar the Code page holds "New code space"
 * to. Its `provider` is one of the hosts that clear it. A `.env` is never
 * taken here: secrets do not belong in a chat, and the space's page has
 * the field for it.
 */

import { getDataStore } from '@renkei/db';
import { CODE_HOSTS, createCodeSpace } from '@/lib/code/create-space';
import { logger } from '@/lib/logger';
import { whoIs } from '@/lib/log-actor';
import { listAccessibleSpaceIds } from '../access';
import { errorResult, textResult, type LocalTool, type LocalToolContext } from '../local-tools';
import {
  createSpace,
  listSpacesById,
  SPACE_INSTRUCTIONS_MAX_CHARS,
  SPACE_NAME_MAX_CHARS,
  type SpaceRow,
} from '../spaces';
import { optionalString } from '../route-support';
import { markdownLink } from './shared';

export const CREATE_SPACE_TOOL = 'renkei_create_space';
export const CREATE_CODE_SPACE_TOOL = 'renkei_create_code_space';
export const LIST_SPACES_TOOL = 'renkei_list_spaces';

/** A space the person can open, with who shares it when it is not theirs. */
export interface OpenSpace {
  space: SpaceRow;
  /** Null when the space is the person's own; else its owner's name, or their subject. */
  sharedBy: string | null;
}

/**
 * Every chat space and code space this person can open — the ones
 * they own and the ones shared with them — by name. Spaces only: no
 * chat is read.
 */
export async function listOpenSpaces(subject: string): Promise<OpenSpace[]> {
  const spaces = await listSpacesById(await listAccessibleSpaceIds(subject), {
    orderBy: 'name',
  });
  const others = [
    ...new Set(spaces.map((space) => space.ownerSubject).filter((owner) => owner !== subject)),
  ];
  const identities =
    others.length > 0 ? await getDataStore().identities.listBySubjects(others) : [];
  const names = new Map(
    identities.map((row) => [row.subject, row.displayName ?? row.email ?? row.subject])
  );
  return spaces.map((space) => ({
    space,
    sharedBy:
      space.ownerSubject === subject ? null : (names.get(space.ownerSubject) ?? space.ownerSubject),
  }));
}

const spacePath = (space: SpaceRow) =>
  space.kind === 'code' ? `/code/${space.id}` : `/spaces/${space.id}`;

const hostLabel = (provider: string) =>
  CODE_HOSTS.find((host) => host.provider === provider)?.label ?? provider;

/** `workspace/repo`, compared the way the hosts do: without regard to case. */
const sameRepo = (left: string, right: string) =>
  left.trim().toLowerCase() === right.trim().toLowerCase();

function spaceLine(context: LocalToolContext, { space, sharedBy }: OpenSpace): string {
  const repo = space.repo
    ? ` on ${space.repo.fullName} (${hostLabel(space.repo.provider)}${space.repo.branch ? `, branch ${space.repo.branch}` : ''})`
    : '';
  return (
    `- ${markdownLink(context, space.name, spacePath(space))}: ` +
    `${space.kind === 'code' ? 'code space' : 'chat space'}${repo}; ` +
    `${sharedBy ? `shared by ${sharedBy}` : 'theirs'}` +
    `${space.description ? `; ${space.description}` : ''}`
  );
}

async function listSpaces(input: Record<string, unknown>, context: LocalToolContext) {
  const kind = input.kind === 'chat' || input.kind === 'code' ? input.kind : null;
  const terms =
    typeof input.query === 'string' ? input.query.toLowerCase().split(/\s+/).filter(Boolean) : [];
  const all = await listOpenSpaces(context.subject);
  const shown = all.filter(({ space }) => {
    if (kind && space.kind !== kind) return false;
    const haystack =
      `${space.name} ${space.repo?.fullName ?? ''} ${space.description ?? ''}`.toLowerCase();
    return terms.every((term) => haystack.includes(term));
  });
  const what = kind === 'code' ? 'code space' : kind === 'chat' ? 'chat space' : 'space';
  if (shown.length === 0) {
    return textResult(
      terms.length > 0
        ? `No ${what} this person can open matches "${terms.join(' ')}" (of ${all.length} in all).`
        : `This person has no ${what}s yet, their own or shared with them.`
    );
  }
  return textResult(
    `${shown.length} ${what}(s) this person can open, their own and those shared with them:\n` +
      shown.map((entry) => spaceLine(context, entry)).join('\n')
  );
}

/** The duplicate a create would make, said with where the existing one is. */
function alreadyThere(context: LocalToolContext, existing: OpenSpace, what: string): string {
  const { space, sharedBy } = existing;
  return (
    `${what}: ${markdownLink(context, space.name, spacePath(space))}` +
    `${sharedBy ? `, shared by ${sharedBy}` : ''}. Nothing was made. ` +
    'Point the person to that one; pass allowDuplicate only if they asked for a second one on purpose.'
  );
}

const ALLOW_DUPLICATE = {
  type: 'boolean',
  description:
    'Make it even though the person already has one like it. Only when they asked for a second one on purpose.',
};

async function createChatSpace(input: Record<string, unknown>, context: LocalToolContext) {
  const name = optionalString(input.name, SPACE_NAME_MAX_CHARS);
  if (!name) return errorResult('Give the space a name. Nothing was made.');
  if (input.allowDuplicate !== true) {
    const existing = (await listOpenSpaces(context.subject)).find(
      ({ space }) => space.kind === 'chat' && space.name.trim().toLowerCase() === name.toLowerCase()
    );
    if (existing) {
      return errorResult(
        alreadyThere(context, existing, `This person already has a chat space called "${name}"`)
      );
    }
  }
  const description = optionalString(input.description, 2_000) || null;
  const instructions = optionalString(input.instructions, SPACE_INSTRUCTIONS_MAX_CHARS) || null;
  const spaceId = await createSpace({
    ownerSubject: context.subject,
    name,
    description,
    instructions,
    toolConfig: null,
  });
  if (!spaceId) {
    logger.error(
      '{actor} asked a chat to make the space "{name}", but the content encryption key is not configured; the space was not saved',
      {
        component: 'chat/platform-tools',
        ...(context.actor ?? (await whoIs(context.subject))),
        chatId: context.chatId,
        name,
      }
    );
    return errorResult(
      'The space was not made: the content encryption key is not configured on this deployment. Tell the person it failed.'
    );
  }
  return textResult(
    `Made the chat space "${name}"${instructions ? ', with its instructions' : ''}. ` +
      `It is theirs alone until they share it. Open it: ${markdownLink(context, name, `/spaces/${spaceId}`)}. ` +
      'This chat stays where it is; a chat is started in or moved into the space from its page.'
  );
}

/** One host that clears the Code page's bar for this person. */
export interface CodeHost {
  provider: string;
  label: string;
}

export function spaceTool(): LocalTool {
  return {
    deferred: true,
    def: {
      name: CREATE_SPACE_TOOL,
      description: `Make a chat space for this person: a shared workspace with its own instructions, memory and files that the chats inside it follow. Use it when they ask for a space to be set up. One under a name they already use is refused; ${LIST_SPACES_TOOL} shows what they have. Returns the link to open it.`,
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'What the space is called.' },
          description: { type: 'string', description: 'A line saying what it is for.' },
          instructions: {
            type: 'string',
            description:
              'Standing instructions every chat in the space follows. Leave out for none.',
          },
          allowDuplicate: ALLOW_DUPLICATE,
        },
        required: ['name'],
      },
    },
    execute: createChatSpace,
  };
}

/** `hosts` are the git hosts this person's connections can make a code space on; never empty. */
export function codeSpaceTool(hosts: readonly CodeHost[]): LocalTool {
  const labels = hosts.map((host) => host.label).join(' or ');
  return {
    deferred: true,
    def: {
      name: CREATE_CODE_SPACE_TOOL,
      description: `Make a code space for this person on a ${labels} repository they can reach: a space whose chats work in a checkout of the repository, commit, push and open pull requests. Nothing is cloned until its first chat starts. Use it when they ask for a repository to be set up to work in; look the repository up first if they gave only part of its name. A repository they already have a code space on is refused, with that space's link; ${LIST_SPACES_TOOL} shows what they have, so check it first when setting up several. A .env is not taken here — they add it on the space's page. Returns the link to open it.`,
      inputSchema: {
        type: 'object',
        properties: {
          provider: {
            type: 'string',
            enum: hosts.map((host) => host.provider),
            description: `The git host: ${hosts.map((host) => `${host.provider} (${host.label})`).join(', ')}.`,
          },
          repository: {
            type: 'string',
            description: 'The repository as the host names it: workspace/repo or owner/repo.',
          },
          branch: {
            type: 'string',
            description: "The branch to work from. Leave out for the repository's default.",
          },
          name: {
            type: 'string',
            description: "The space's name. Leave out to use the repository's.",
          },
          description: { type: 'string', description: 'A line saying what it is for.' },
          instructions: {
            type: 'string',
            description:
              "Standing instructions for the space's chats. Leave out for the standard developer's brief.",
          },
          allowDuplicate: ALLOW_DUPLICATE,
        },
        required: ['provider', 'repository'],
      },
    },
    async execute(input, context) {
      const host = hosts.find((entry) => entry.provider === input.provider);
      if (!host) {
        return errorResult(
          `provider must be one of: ${hosts.map((entry) => entry.provider).join(', ')}. Nothing was made.`
        );
      }
      if (input.allowDuplicate !== true && typeof input.repository === 'string') {
        const repository = input.repository;
        const existing = (await listOpenSpaces(context.subject)).find(
          ({ space }) =>
            space.repo !== null &&
            space.repo.provider === host.provider &&
            sameRepo(space.repo.fullName, repository)
        );
        if (existing) {
          return errorResult(
            alreadyThere(
              context,
              existing,
              `This person already has a code space on ${existing.space.repo?.fullName ?? repository}`
            )
          );
        }
      }
      // Only what this tool's schema names reaches the creator: no .env, no toolset.
      const body: Record<string, unknown> = {
        provider: host.provider,
        repository: input.repository,
      };
      for (const key of ['branch', 'name', 'description', 'instructions'] as const) {
        if (typeof input[key] === 'string' && input[key].trim()) body[key] = input[key];
      }
      const created = await createCodeSpace(
        context.subject,
        context.actor ?? (await whoIs(context.subject)),
        body
      );
      if (!created.ok) return errorResult(`${created.message} Nothing was made.`);
      return textResult(
        `Made the code space "${created.name}" on ${created.repository} (${host.label}). ` +
          `The repository is cloned when its first chat starts. Open it: ${markdownLink(context, created.name, `/code/${created.spaceId}`)}`
      );
    },
  };
}

/** Found through find_tools, beside the tools that make a space. */
export function listSpacesTool(): LocalTool {
  return {
    readOnly: true,
    deferred: true,
    def: {
      name: LIST_SPACES_TOOL,
      description:
        "This person's spaces in Renkei: every chat space and code space they can open, their own and the ones shared with them, each with its link and, for a code space, its repository and branch. Spaces only, not the chats inside. Call it before making a space, to see whether one is already there, and to answer what spaces they have. `kind` narrows to chat or code spaces; `query` to a name or repository.",
      inputSchema: {
        type: 'object',
        properties: {
          kind: {
            type: 'string',
            enum: ['chat', 'code'],
            description: 'Only chat spaces, or only code spaces. Leave out for both.',
          },
          query: {
            type: 'string',
            description: 'Words in the space name, its repository or its description.',
          },
        },
      },
    },
    execute: listSpaces,
  };
}
