/**
 * why: a chat turn (lib/chat/start-turn.ts) reads this each turn, so the
 * assistant answers from the project as it stands (asking.ts says what the
 * brief holds).
 *
 * invariant: everyone's chat about a project has these two tools, which
 * need no project id, beside the project tools (lib/mcp-tools/projects),
 * which do on it what the person's role lets them do on its pages. A
 * stakeholder's chat has those and nothing else of theirs.
 */

import { getDataStore } from '@renkei/db';
import { resolveArtifactAccess } from '@/lib/chat/artifact-access';
import { getAttachmentText } from '@/lib/chat/attachments';
import { errorResult, textResult, type LocalTool } from '@/lib/chat/local-tools';
import { getIdentityDisplay } from '@/lib/identity';
import { sendRequest, type ProjectActor } from './acting';
import { askBrief, type ProjectFileView } from './asking';
import { loadProject, projectAccess } from './projects';
import { sharePointFileText } from './sharepoint-folder';

export const PROJECT_REQUEST_TOOL = 'project_send_request';
export const PROJECT_FILE_TOOL = 'project_read_file';

/** why: a model reads a long document in its first part, so a file's text is cut here. */
const FILE_TEXT_MAX_CHARS = 60_000;

export interface ProjectAsk {
  brief: string;
  tools: LocalTool[];
  /**
   * invariant: the asker is a stakeholder: the chat has the project tools and these, nothing else.
   */
  readOnly: boolean;
}

function requestTool(actor: ProjectActor): LocalTool {
  return {
    def: {
      name: PROJECT_REQUEST_TOOL,
      description:
        'Send a request on this project for the person you are talking with: something they want done or changed. It goes to the project manager and product owner, who take it on, answer it or decline it; nothing changes until they do. Use it only when the person has said they want it sent, in their words, short and specific.',
      inputSchema: {
        type: 'object',
        properties: {
          request: {
            type: 'string',
            description: 'What they are asking for, in a sentence or two.',
          },
        },
        required: ['request'],
      },
    },
    async execute(input) {
      const done = await sendRequest(actor, { request: input.request });
      return done.ok
        ? textResult(
            'Sent. The project manager and product owner have been told; the answer will show under Requests on the project.'
          )
        : errorResult(`${done.error} Nothing was sent.`);
    },
  };
}

async function libraryText(subject: string, artifactId: string): Promise<string | null> {
  const access = await resolveArtifactAccess(subject, artifactId);
  return access ? getAttachmentText(artifactId, access.cipher) : null;
}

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
 * invariant: the text as this person may open it, cut to its first part
 * when long; null when it holds no text that can be read here.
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

/** invariant: null when the asker is no longer on the project. */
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
    readOnly: access.role === 'stakeholder',
  };
}
