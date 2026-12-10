/**
 * What a chat turn inside a local code project gets: the code_* tools
 * bound to the person's connected machine (tools.ts), and what the system
 * prompt says about it. The counterpart of `codeProjectContext`
 * (lib/code/turn.ts), with nothing to clone or wait for: the machine is
 * connected when the turn starts, or the turn has no code tools and says
 * so.
 *
 * The machine is the chatting person's own. A project shared with
 * someone else gives them its chats to read; a turn of theirs works on a
 * machine of theirs, connected by their CLI, never on the owner's.
 */

import { getProjectRow, type ProjectRow } from '@/lib/chat/projects';
import type { CodeTurnContext } from '@/lib/code/turn';
import { connectedMachine } from './machine';
import { machineTools } from './tools';

const NOT_CONNECTED =
  'No code_* tool can run in this turn: no machine is connected to this project. Do not call ' +
  'another; tell the person to start the Renkei CLI in the project’s folder, and the next message tries again.';

/** Every code_* call refused, for a turn that started with no machine connected. */
export function machineToolsRefusal(): Pick<ReadonlyMap<string, string>, 'has' | 'get'> {
  const isCodeTool = (name: string) => name.startsWith('code_');
  return { has: isCodeTool, get: (name) => (isCodeTool(name) ? NOT_CONNECTED : undefined) };
}

/**
 * Whether a turn may start in a chat of this project: any project but a
 * local code project, and a local one only while the person's own
 * machine is connected (start-turn.ts refuses it otherwise).
 */
export async function localMachineReady(projectId: string, subject: string): Promise<boolean> {
  const project = await getProjectRow(projectId);
  if (!project?.local) return true;
  return (await connectedMachine(project.id, subject)) !== null;
}

export async function localCodeContext(
  project: ProjectRow,
  subject: string
): Promise<CodeTurnContext> {
  const machine = await connectedMachine(project.id, subject);
  return {
    tools: machine ? machineTools(machine) : [],
    prompt: {
      repoFullName: '',
      branch: '',
      ready: machine !== null,
      notReady: machine ? null : 'no machine is connected',
      starting: false,
      envNames: [],
      clonedNow: false,
      servicesEnabled: false,
      watchPullRequests: false,
      machine: machine ? { label: machine.label, root: machine.root } : null,
    },
    prelude: null,
  };
}
