import React from 'react';
import { redirect } from 'next/navigation';
import { getOrgSettings } from '@renkei/settings';
import {
  getChatModelPrefs,
  getCodeEditorPrefs,
  getCodeModelPrefs,
  getCodeWatchPrefs,
  getHighRiskPrefs,
  getOrgCodeThemes,
  getThemePrefs,
} from '@renkei/user-prefs';
import { hasCodeHost } from '@/lib/code/access';
import { getSessionFromCookies } from '@/lib/session';
import { signInUrl } from '@/lib/sign-in-url';
import { listChatConnectors } from '@/lib/chat/tool-surface';
import { getDefaultChatTools } from '@/lib/chat/tool-prefs';
import { CODE_SPACE_DEFAULT_CONNECTORS, lockedConnectors } from '@/lib/chat/tool-config';
import { listHighRiskToolGroups } from '@/lib/chat/permission-catalog';
import { listChatModels } from '@/lib/chat/models';
import CodeThemesEditor from '@/components/code-themes-editor';
import { PreferencesSectionBody } from '../section-body';
import CodeEditorForm from '../code-editor-form';
import CodeModelForm from '../code-model-form';
import CodeWatchForm from '../code-watch-form';
import DefaultToolsForm from '../default-tools-form';
import HighRiskForm from '../high-risk-form';
import { chatToolOptions } from '../tool-options';

/**
 * Preferences › Code spaces: the model and tools a code chat starts with,
 * what it does about the pull requests it opens, whether changed files flash in
 * the code pane, what Auto mode still asks
 * about, and, under Appearance, the themes code is
 * drawn in. Someone with neither Bitbucket nor GitHub connected has no
 * code space to set up, and is sent to the section list, which does not
 * offer this page either.
 */
export default async function CodePreferencesPage(): Promise<React.ReactNode> {
  const session = await getSessionFromCookies();
  if (!session) redirect(signInUrl(`/preferences/code`));
  if (!(await hasCodeHost(session.subject).catch(() => false))) redirect(`/preferences`);
  const [
    chatConnectors,
    codeDefault,
    prefs,
    groups,
    org,
    codeModelPrefs,
    chatModelPrefs,
    models,
    theme,
    orgCodeThemes,
    codeWatch,
    codeEditor,
  ] = await Promise.all([
    listChatConnectors(session.subject),
    getDefaultChatTools(session.subject, { fresh: true, kind: 'code' }),
    getHighRiskPrefs(session.subject, 'code', { fresh: true }),
    listHighRiskToolGroups(session.subject, session.roles, 'code'),
    getOrgSettings(),
    getCodeModelPrefs(session.subject, { fresh: true }),
    getChatModelPrefs(session.subject, { fresh: true }),
    // The organization's default first; empty when it has no chat model.
    listChatModels().catch(() => []),
    getThemePrefs(session.subject, { fresh: true }),
    getOrgCodeThemes({ fresh: true }),
    getCodeWatchPrefs(session.subject, { fresh: true }),
    getCodeEditorPrefs(session.subject, { fresh: true }),
  ]);
  return (
    <PreferencesSectionBody
      title="Code spaces"
      description="The model and tools a code chat starts with, what still stops and asks in Auto mode, and the colours code is drawn in."
    >
      {models.length > 0 ? (
        <CodeModelForm
          initial={codeModelPrefs}
          models={models}
          chatModelId={chatModelPrefs.modelId}
        />
      ) : null}
      <DefaultToolsForm
        connectors={chatToolOptions(chatConnectors)}
        initialDefault={codeDefault?.connectors ?? null}
        kind="code"
        baseline={CODE_SPACE_DEFAULT_CONNECTORS}
        locked={lockedConnectors('code')}
      />
      <CodeWatchForm initial={codeWatch} />
      <CodeEditorForm initial={codeEditor} />
      <HighRiskForm
        kind="code"
        groups={groups}
        locked={org.ok ? org.val.lockedHighRiskTools : []}
        initial={prefs}
      />
      <section aria-labelledby="code-appearance-heading" className="space-y-3">
        <h3 id="code-appearance-heading" className="font-semibold">
          Appearance
        </h3>
        <CodeThemesEditor init={{ owner: 'person', person: theme, org: orgCodeThemes }} />
      </section>
    </PreferencesSectionBody>
  );
}
