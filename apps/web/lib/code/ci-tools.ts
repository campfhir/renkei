/**
 * The code_ci_* tools: how a chat in a code space builds its pipeline
 * out of the organization's CI building blocks — the same blocks, rules
 * and saved pipeline as the Pipeline tab of the space's Environments
 * page (lib/ci/pipeline-builder.ts), so what a chat proposes is what the
 * person sees there, reviews, and opens the pull request for.
 *
 * - code_ci_blocks lists the published blocks (or one in full): what each
 *   does, where it runs, the inputs a step fills and the variables it
 *   reads, secrets marked.
 * - code_pipeline_propose saves a branch's pipeline to the builder, read
 *   with the builder assistant's own reader (lib/ci/pipeline-assistant.ts's
 *   readPipelineProposal), so one that does not read comes back with what
 *   to fix. Nothing reaches the repository: the person opens the pull
 *   request from the page. The answer names the secrets the pipeline reads,
 *   for code_pipeline_request_secrets to ask the person for.
 * - code_pipeline_write writes the file for a branch's saved pipeline into
 *   the chat's checkout, uncommitted: it goes with the chat's other changes
 *   on its working branch, and is committed and pushed only when the chat
 *   is told to, instead of on a branch and pull request of its own.
 * - code_ci_block_draft (operators only) saves a block for every space as
 *   a draft in the catalogue, for an operator to review and publish — never
 *   published from a chat.
 */

import type { BlockDefinition, Host, PipelineSpec } from '@renkei/ci-blocks';
import type { McpToolResult } from '@renkei/mcp-client';
import { errorResult, textResult, type LocalTool } from '@/lib/chat/local-tools';
import { ROLE_OPERATOR } from '@/lib/access';
import { getSpaceRow } from '@/lib/chat/spaces';
import { recordAuditEvent } from '@/lib/audit-events';
import { logger } from '@/lib/logger';
import { whoIs } from '@/lib/log-actor';
import { spaceEnvironments } from '@/lib/ci/environments';
import { repositoryRefusal } from '@/lib/ci/repository';
import { environmentOfBranch } from '@/lib/ci/environment-rules';
import { createBlock, listBlocks } from '@/lib/ci/blocks';
import { readBuildingBlockProposal, readPipelineProposal } from '@/lib/ci/pipeline-assistant';
import {
  builderBlocks,
  builderTargets,
  builtPipelineFile,
  hostOf,
  markPipelineWritten,
  onBranch,
  savePipeline,
  type BuilderBlock,
} from '@/lib/ci/pipeline-builder';

export interface CiToolDeps {
  repoProvider: string;
  repoFullName: string;
  origin: string;
  /**
   * Write one file into the chat's checkout: what it says of the write (the
   * file's diff), or the failure as the chat reads it. Without it there is
   * no code_pipeline_write.
   */
  writeFile?: (
    path: string,
    content: string
  ) => Promise<{ ok: true; said: string } | { ok: false; result: McpToolResult }>;
}

export const CI_TOOL_NAMES = {
  blocks: 'code_ci_blocks',
  propose: 'code_pipeline_propose',
  write: 'code_pipeline_write',
  draftBlock: 'code_ci_block_draft',
} as const;

const stepSchema = {
  type: 'object',
  properties: {
    block: { type: 'string', description: 'A block’s key.' },
    version: { type: 'number', description: 'The block’s version.' },
    inputs: { type: 'object', additionalProperties: { type: 'string' } },
    target: { type: 'string', description: 'The target’s name, for a block that runs on one.' },
  },
  required: ['block', 'version'],
};

const definitionSchema = {
  type: 'object',
  description:
    'A block definition: kind (check, build or deploy), runsOn ({type:"hosted", image} or ' +
    '{type:"target"}), inputs [{name, default?, description?}], variables [{name, secured, ' +
    'optional?, description?}], consumes, produces [{name, paths}], caches [{name, path, ' +
    'keyFiles}], commands (a shell script reading inputs and variables as $NAME).',
};

/** One block, as a chat reads it in a list. */
export function blockLine(block: BuilderBlock): string {
  const { definition } = block;
  const where =
    definition.runsOn.type === 'hosted' ? `image ${definition.runsOn.image}` : 'a target';
  const inputs = definition.inputs.map(
    (input) => `${input.name}${input.default === undefined ? ' (required)' : ''}`
  );
  const variables = definition.variables.map(
    (variable) =>
      `${variable.name}${variable.secured ? ' (secret)' : ''}${variable.optional ? ' (optional)' : ''}`
  );
  return [
    `${block.key} v${block.version} — ${block.name} [${definition.kind}, runs on ${where}]`,
    block.description ? `  ${block.description}` : '',
    inputs.length ? `  Inputs: ${inputs.join(', ')}` : '',
    variables.length ? `  Reads: ${variables.join(', ')}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

/** The secrets a pipeline's steps read, by name, from the blocks it uses (its own first). */
export function secretsOf(spec: PipelineSpec, blocks: BuilderBlock[]): string[] {
  const definitionOf = (key: string, version: number): BlockDefinition | null =>
    spec.blocks?.find((own) => own.key === key)?.definition ??
    blocks.find((block) => block.key === key && block.version === version)?.definition ??
    null;
  const names = new Set<string>();
  for (const step of [...spec.checks, ...spec.environments.flatMap((e) => e.steps)]) {
    for (const variable of definitionOf(step.block, step.version)?.variables ?? []) {
      if (variable.secured && !variable.optional) names.add(variable.name);
    }
  }
  return [...names].sort();
}

/**
 * What a chat must know of a branch with more than one deploy step, as its
 * host has it (pipeline.ts's bitbucketStage; GitHub has no stages): said in
 * code_pipeline_propose, so a chat does not turn a deploy block into a
 * plain step to keep an environment from being named twice.
 */
export const SEVERAL_DEPLOYS: Record<Host, string> = {
  bitbucket:
    'A branch may have several deploy steps. Bitbucket takes an environment once in a ' +
    'pipeline, so the file then holds all of the branch’s steps in one stage that names it, ' +
    'and every step in that stage gets the environment’s variables; with one deploy step ' +
    'only that step does, and the others get the repository’s. Never make a deploy block a ' +
    'plain step to get around this. ',
  github:
    'A branch may have several deploy steps: on GitHub each is a job of its own that names ' +
    'the environment and gets its variables and secrets, and a step that does not deploy ' +
    'gets only the repository’s. ',
};

export function ciTools(deps: CiToolDeps): LocalTool[] {
  const host = hostOf(deps.repoProvider);
  if (!host) return [];
  const { writeFile } = deps;
  const write: LocalTool[] = writeFile
    ? [
        {
          def: {
            name: CI_TOOL_NAMES.write,
            description:
              'Write the file for a branch’s saved pipeline (code_pipeline_propose) into this ' +
              'checkout: bitbucket-pipelines.yml, or the GitHub Actions workflow. Use it when the ' +
              'pipeline should go with this chat’s other changes on its working branch instead ' +
              'of a branch and pull request of its own from the Pipeline tab. It commits and ' +
              'pushes nothing: commit it with the rest of the work, and push only when the ' +
              'person says so. Do not edit the file by hand; change the pipeline with ' +
              'code_pipeline_propose and write it again.',
            inputSchema: {
              type: 'object',
              properties: {
                branch: {
                  type: 'string',
                  description:
                    'The branch whose pipeline this is: the one the work will merge into, not this chat’s working branch.',
                },
              },
              required: ['branch'],
            },
          },
          async execute(input, context) {
            if (context.readOnly) return errorResult('The organization is in read-only mode.');
            if (!context.spaceId) return errorResult('This chat is not in a code space.');
            const branch = typeof input.branch === 'string' ? input.branch.trim() : '';
            if (!branch) return errorResult('Name the branch whose pipeline this is.');
            const space = await getSpaceRow(context.spaceId);
            if (!space?.repo) return errorResult('This space has no repository.');
            const refused = await repositoryRefusal(context.subject, space);
            if (refused) return errorResult(refused);
            const caller = { subject: context.subject, origin: deps.origin };
            const repoSpace = onBranch({ ...space, repo: space.repo }, branch);
            const built = await builtPipelineFile(caller, repoSpace);
            if (!built.ok) {
              return errorResult(
                [built.error, ...(built.problems ?? []).map((problem) => `- ${problem}`)].join(
                  '\n'
                ) + '\nNothing was written. Save the pipeline with code_pipeline_propose first.'
              );
            }
            const written = await writeFile(built.path, built.text);
            if (!written.ok) return written.result;
            await markPipelineWritten(caller, repoSpace, built.text);
            recordAuditEvent({
              actorSubject: context.subject,
              action: 'ci.pipeline_written',
              targetKind: 'code_space',
              targetLabel: space.name,
              details: {
                spaceId: context.spaceId,
                repository: deps.repoFullName,
                branch,
                file: built.path,
                via: 'chat',
              },
            });
            return textResult(
              `Wrote ${branch}’s pipeline to ${built.path} in this checkout. It is not committed or pushed: commit it with the rest of the work, and push when the person says so. It takes effect once it is merged into ${branch}.` +
                written.said
            );
          },
        },
      ]
    : [];
  return [
    ...write,
    {
      def: {
        name: CI_TOOL_NAMES.blocks,
        description:
          'The organization’s CI building blocks a pipeline is made of: for each, what it does, ' +
          'where it runs, the inputs a step fills and the variables it reads (secrets marked). ' +
          'Pass key for one block in full, its commands included. Read it before ' +
          'code_pipeline_propose.',
        inputSchema: {
          type: 'object',
          properties: { key: { type: 'string', description: 'One block’s key.' } },
        },
      },
      readOnly: true,
      async execute(input) {
        const blocks = await builderBlocks(null);
        const key = typeof input.key === 'string' ? input.key.trim() : '';
        if (!key) {
          if (blocks.length === 0) {
            return textResult(
              'The organization has no published building blocks. A pipeline can still use blocks of the space’s own (code_pipeline_propose’s blocks).'
            );
          }
          return textResult(blocks.map(blockLine).join('\n\n'));
        }
        const block = blocks.find((entry) => entry.key === key);
        if (!block) return errorResult(`No published block is keyed ${key}.`);
        return textResult(`${blockLine(block)}\n\n${JSON.stringify(block.definition, null, 2)}`);
      },
    },
    {
      def: {
        name: CI_TOOL_NAMES.propose,
        description:
          'Save a branch’s pipeline to this space’s pipeline builder (the Pipeline tab of its ' +
          'Environments page): the checks every pull request into the branch runs, and the steps ' +
          'that deploy the environment the branch is assigned to when it merges. Each step names ' +
          'a block (code_ci_blocks, or one of the space’s own given in blocks) at a version, ' +
          'with its inputs. It replaces what the builder had for the branch and reaches nothing ' +
          'else: the person reviews it there and opens the pull request that commits the file. ' +
          SEVERAL_DEPLOYS[host] +
          'A pipeline that does not read comes back with what to fix. The answer names the ' +
          'secrets it reads; ask for the missing ones with code_pipeline_request_secrets.',
        inputSchema: {
          type: 'object',
          properties: {
            branch: { type: 'string', description: 'The branch whose pipeline this is.' },
            summary: { type: 'string', description: 'One or two sentences: what it does.' },
            checks: { type: 'array', items: stepSchema },
            steps: {
              type: 'array',
              items: stepSchema,
              description: 'What deploys the branch’s environment.',
            },
            blocks: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  key: { type: 'string' },
                  name: { type: 'string' },
                  description: { type: 'string' },
                  version: { type: 'number' },
                  definition: definitionSchema,
                },
              },
              description: 'Blocks of the space’s own, written for its source.',
            },
          },
          required: ['branch', 'checks', 'steps'],
        },
      },
      async execute(input, context) {
        if (context.readOnly) return errorResult('The organization is in read-only mode.');
        if (!context.spaceId) return errorResult('This chat is not in a code space.');
        const branch = typeof input.branch === 'string' ? input.branch.trim() : '';
        if (!branch) return errorResult('Name the branch whose pipeline this is.');
        const space = await getSpaceRow(context.spaceId);
        if (!space?.repo) return errorResult('This space has no repository.');
        const refused = await repositoryRefusal(context.subject, space);
        if (refused) return errorResult(refused);
        const environment = environmentOfBranch(await spaceEnvironments(context.spaceId), branch);
        if (!environment) {
          return errorResult(
            `${branch} is not assigned to an environment; the person assigns it on the space’s Environments page first.`
          );
        }
        const [blocks, targets] = await Promise.all([builderBlocks(null), builderTargets()]);
        const proposal = readPipelineProposal(
          {
            summary: input.summary,
            checks: input.checks,
            environments: [{ name: environment.name, branch, steps: input.steps }],
            blocks: input.blocks,
          },
          { host, blocks, targets, environment: environment.name, branch }
        );
        if ('problems' in proposal) {
          return errorResult(
            `The pipeline does not read yet:\n- ${proposal.problems.join('\n- ')}`
          );
        }
        const repoSpace = onBranch({ ...space, repo: space.repo }, branch);
        await savePipeline(repoSpace, proposal.spec, context.subject);
        recordAuditEvent({
          actorSubject: context.subject,
          action: 'ci.pipeline_saved',
          targetKind: 'code_space',
          targetLabel: space.name,
          details: {
            spaceId: context.spaceId,
            repository: deps.repoFullName,
            environments: [`${environment.name} ← ${branch}`],
            via: 'chat',
          },
        });
        const secrets = secretsOf(proposal.spec, blocks);
        return textResult(
          [
            `Saved ${branch}’s pipeline to the builder: ${proposal.summary}`,
            proposal.unfinished.length > 0
              ? `Before its file can be written:\n- ${proposal.unfinished.join('\n- ')}`
              : '',
            secrets.length > 0
              ? `It reads these secrets: ${secrets.join(', ')}. Check code_pipeline_variables (environment ${environment.name}) and ask for the missing ones with code_pipeline_request_secrets.`
              : '',
            `The person reviews it and opens the pull request on the Pipeline tab of ${deps.origin}/code/${context.spaceId}/environments (branch ${branch}).` +
              (writeFile
                ? ` Or, to carry it with this chat’s other changes, write its file into this checkout with ${CI_TOOL_NAMES.write}.`
                : ''),
          ]
            .filter(Boolean)
            .join('\n\n')
        );
      },
    },
    {
      def: {
        name: CI_TOOL_NAMES.draftBlock,
        description:
          'Save a building block for every space into the organization’s catalogue, as a ' +
          'draft an operator reviews and publishes on the Building blocks page — usually one ' +
          'of this space’s own blocks made general, its space-specific values turned into ' +
          'inputs. Operators only; never published from here.',
        inputSchema: {
          type: 'object',
          properties: {
            key: { type: 'string', description: 'Lower case letters, digits and -.' },
            name: { type: 'string' },
            description: { type: 'string' },
            definition: definitionSchema,
          },
          required: ['key', 'name', 'description', 'definition'],
        },
      },
      async execute(input, context) {
        if (context.readOnly) return errorResult('The organization is in read-only mode.');
        if (!(context.roles ?? []).includes(ROLE_OPERATOR)) {
          return errorResult('Only an operator adds blocks to the organization’s catalogue.');
        }
        const keys = (await listBlocks()).map((block) => block.key);
        const proposal = readBuildingBlockProposal(input, keys);
        if ('problems' in proposal) {
          return errorResult(`The block does not read yet:\n- ${proposal.problems.join('\n- ')}`);
        }
        const created = await createBlock(
          {
            key: proposal.key,
            name: proposal.name,
            description: proposal.description,
            kind: proposal.kind,
            definition: proposal.definition,
          },
          context.subject
        );
        if (!created.ok) return errorResult(`The organization has a block keyed ${proposal.key}.`);
        logger.info('{actor} drafted the building block "{block}" from a code chat', {
          component: 'code/ci-tools',
          ...(context.actor ?? (await whoIs(context.subject))),
          block: proposal.name,
          blockId: created.id,
          chatId: context.chatId,
        });
        return textResult(
          `Saved “${proposal.name}” (${proposal.key}) as a draft on the Building blocks page; an operator publishes it there before any pipeline can use it.`
        );
      },
    },
  ];
}
