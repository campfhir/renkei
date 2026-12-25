/**
 * A chat about a project, server side: what its assistant is told and
 * the two things it can do there for anyone. asking.ts says what the
 * brief holds; a chat turn (lib/chat/start-turn.ts) reads this each
 * turn, so the assistant answers from the project as it stands.
 *
 * Everyone's chat about a project has these two, which need no project
 * id, beside the project tools (lib/mcp-tools/projects), which do on it
 * what the person's role lets them do on its pages. The chat of someone
 * who reads along (a stakeholder or follower) has those and nothing
 * else of theirs.
 */

import { getDataStore } from '@renkei/db';
import { resolveArtifactAccess } from '@/lib/chat/artifact-access';
import { getAttachmentText } from '@/lib/chat/attachments';
import { errorResult, textResult, type LocalTool } from '@/lib/chat/local-tools';
import { getIdentityDisplay } from '@/lib/identity';
import { sendRequest, type ProjectActor } from './acting';
import { askBrief, type ProjectFileView } from './asking';
import { loadProject, projectAccess } from './projects';
import { readsAlong } from './roles';
import { sharePointFileText } from './sharepoint-folder';

export const PROJECT_REQUEST_TOOL = 'project_send_request';
export const PROJECT_FILE_TOOL = 'project_read_file';

/** A file's text is cut here: a model reads a long document in its first part. */
const FILE_TEXT_MAX_CHARS = 60_000;

export interface ProjectAsk {
  /** What the assistant is told about the project. */
  brief: string;
  tools: LocalTool[];
  /** The asker is a stakeholder: the chat has the project tools and these, nothing else. */
  readOnly: boolean;
}

function requestTool(actor: ProjectActor): LocalTool {
  return {
    def: {
      name: PROJECT_REQUEST_TOOL,
      description:
        'Raise an ask on this project for the person you are talking with: a question the project does not answer, or a request for something to be done or changed. It goes to the project team under Asks; the project manager or product owner takes it on, answers it, declines it or puts it to a decision, and nothing changes until they do. Use it only once the ask is specific and the person has said yes to raising it.',
      inputSchema: {
        type: 'object',
        properties: {
          kind: {
            type: 'string',
            enum: ['question', 'request'],
            description: 'A question to be answered, or a request for something to be done.',
          },
          title: { type: 'string', description: 'What it is about, in a few words.' },
          request: {
            type: 'string',
            description:
              'The ask in their words, with what the team needs to weigh it: what exactly, why, and by when.',
          },
        },
        required: ['kind', 'title', 'request'],
      },
    },
    async execute(input) {
      const done = await sendRequest(actor, input);
      return done.ok
        ? textResult(
            'Raised. The project manager and product owner have been told; it shows under Asks on the project, where the answer will too.'
          )
        : errorResult(`${done.error} Nothing was sent.`);
    },
  };
}

/** A library file's text, as the asker may open it. */
async function libraryText(subject: string, artifactId: string): Promise<string | null> {
  const access = await resolveArtifactAccess(subject, artifactId);
  return access ? getAttachmentText(artifactId, access.cipher) : null;
}

/** The text of a file the project keeps in SharePoint, as the asker may open it there. */
async function sharePointText(
  subject: string,
  projectId: string,
  fileId: string
): Promise<string | null> {
  const files = await getDataStore().projects.listSharePointFiles([projectId]);
  const file = files.find((row) => row.id === fileId);
  return file ? sharePointFileText(subject, file) : null;
}

/**
 * A project file's text as this person may open it — from their library
 * or the project's SharePoint folder — cut to its first part when long;
 * null when it holds no text that can be read here.
 */
export async function projectFileText(
  subject: string,
  projectId: string,
  file: Pick<ProjectFileView, 'id' | 'keptIn'>
): Promise<string | null> {
  const text =
    file.keptIn === 'sharepoint'
      ? await sharePointText(subject, projectId, file.id)
      : await libraryText(subject, file.id);
  if (!text) return null;
  return text.length > FILE_TEXT_MAX_CHARS
    ? `${text.slice(0, FILE_TEXT_MAX_CHARS)}\n\n[The file goes on; this is its first part.]`
    : text;
}

function fileTool(
  subject: string,
  projectId: string,
  files: readonly ProjectFileView[]
): LocalTool {
  return {
    readOnly: true,
    def: {
      name: PROJECT_FILE_TOOL,
      description:
        'Read one of the project’s files by its name, as listed under Files. Returns its text.',
      inputSchema: {
        type: 'object',
        properties: { file: { type: 'string', description: 'The file’s name.' } },
        required: ['file'],
      },
    },
    async execute(input) {
      const wanted = typeof input.file === 'string' ? input.file.trim().toLowerCase() : '';
      const file = files.find((item) => item.filename.toLowerCase() === wanted);
      if (!file) return errorResult('The project has no file of that name.');
      const text = await projectFileText(subject, projectId, file);
      return text
        ? textResult(text)
        : errorResult(`“${file.filename}” has no text that can be read here.`);
    },
  };
}

/** The project a chat is about, as its asker has it; null when they are no longer on it. */
export async function projectAsk(projectId: string, subject: string): Promise<ProjectAsk | null> {
  const [access, project, person] = await Promise.all([
    projectAccess(subject, projectId),
    loadProject(subject, projectId),
    getIdentityDisplay(subject),
  ]);
  if (!access || !project) return null;
  const actor: ProjectActor = { subject, role: access.role, project: access.project, bot: null };
  return {
    brief: askBrief(project, {
      subject,
      name: person?.displayName ?? person?.email ?? 'someone on the project',
    }),
    tools: [
      requestTool(actor),
      ...(project.files.length > 0 ? [fileTool(subject, project.id, project.files)] : []),
    ],
    readOnly: readsAlong(access.role),
  };
}
