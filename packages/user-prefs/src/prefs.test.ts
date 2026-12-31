/**
 * The precedence table, and the parser that has to survive whatever jsonb
 * hands back. Both matter for the same reason: preferences are applied at
 * WRITE time, so getting one wrong does not hide a notification — it means
 * the notification never existed and cannot be recovered by fixing the bug.
 */

import {
  parseNotificationPatch,
  parseThemePatch,
  parseVoicePatch,
  parseChatModelPatch,
  parseChatModelPrefs,
  parseCodeModelPatch,
  parseCodeModelPrefs,
  parseImagePatch,
  parseCoachMarkPatch,
  parseSuggestionPatch,
  parseSuggestionPrefs,
  parseChatArchivePatch,
  parseCodeEditorPatch,
  parseCodeEditorPrefs,
  parseCodeWatchPatch,
  parseCodeWatchPrefs,
  DEFAULT_CODE_WATCH_PREFS,
  BATCH_EVENTS,
  DEFAULT_NOTIFICATION_PREFS,
  batchEventForStatus,
  defaultForCategory,
  deliveryForCategory,
  effectiveDelivery,
  effectivePauseDelivery,
  parseNotificationPrefs,
  wantsAct,
  parseConnectorPrefs,
  DEFAULT_CONNECTOR_PREFS,
  parseThemePrefs,
  DEFAULT_THEME_PREFS,
  parseVoiceId,
  parseVoicePrefs,
  DEFAULT_VOICE_PREFS,
  parseCoachMarkPrefs,
  DEFAULT_COACH_MARK_PREFS,
  type NotificationPrefs,
  type DeliveryPrefs,
  DEFAULT_IMAGE_PREFS,
  parseImagePrefs,
  DEFAULT_CHAT_ARCHIVE_PREFS,
  effectiveArchiveDays,
  isChatArchiveDays,
  parseChatArchivePrefs,
  CHAT_ARCHIVE_MAX_DAYS,
} from './prefs';

const prefs = (over: Partial<NotificationPrefs> = {}): NotificationPrefs => ({
  ...DEFAULT_NOTIFICATION_PREFS,
  ...over,
});

const delivery = (over: Partial<DeliveryPrefs>): DeliveryPrefs => ({
  app: false,
  email: false,
  webex: false,
  ...over,
});

describe('defaults', () => {
  it('says yes to the five curated categories on App', () => {
    for (const category of ['created', 'sent', 'updated', 'deleted', 'scheduled']) {
      expect(defaultForCategory(category)).toBe(true);
    }
  });

  it('says no to "other" — the uncurated majority', () => {
    // Every act tool with no declared outcome lands here. On by default it
    // would bury the categories that carry a real sentence.
    expect(defaultForCategory('other')).toBe(false);
  });

  it('does not announce a run starting', () => {
    expect(DEFAULT_NOTIFICATION_PREFS.runStarted).toEqual({
      app: false,
      email: false,
      webex: false,
    });
    expect(DEFAULT_NOTIFICATION_PREFS.runFinished).toEqual({
      app: true,
      email: false,
      webex: false,
    });
    expect(DEFAULT_NOTIFICATION_PREFS.runFailed).toEqual({
      app: true,
      email: false,
      webex: false,
    });
    expect(DEFAULT_NOTIFICATION_PREFS.agentEditedByOthers).toEqual({
      app: true,
      email: false,
      webex: false,
    });
  });

  it('opens a system notification in its source application until told otherwise', () => {
    expect(DEFAULT_NOTIFICATION_PREFS.openInSourceApp).toBe(true);
    expect(parseNotificationPrefs({ openInSourceApp: false }).openInSourceApp).toBe(false);
    // Anything that is not a boolean was never a choice — the default holds.
    expect(parseNotificationPrefs({ openInSourceApp: 'no' }).openInSourceApp).toBe(true);
  });

  it('starts email and WebEx off for approvals and questions', () => {
    expect(DEFAULT_NOTIFICATION_PREFS.approvalNeeded).toEqual({ email: false, webex: false });
    expect(DEFAULT_NOTIFICATION_PREFS.questionAsked).toEqual({ email: false, webex: false });
  });
});

describe('deliveryForCategory / wantsAct', () => {
  it('falls back to the category default on App, and off on Email/WebEx', () => {
    expect(deliveryForCategory(prefs(), 'jira', 'created')).toEqual(delivery({ app: true }));
    expect(deliveryForCategory(prefs(), 'jira', 'other')).toEqual(delivery({ app: false }));
    expect(wantsAct(prefs(), 'jira', 'created', 'app')).toBe(true);
    expect(wantsAct(prefs(), 'jira', 'created', 'email')).toBe(false);
    expect(wantsAct(prefs(), 'jira', 'created', 'webex')).toBe(false);
  });

  it('lets a stored entry override all three channels at once', () => {
    const p = prefs({ acts: { jira: { created: delivery({ app: false, email: true }) } } });
    expect(wantsAct(p, 'jira', 'created', 'app')).toBe(false);
    expect(wantsAct(p, 'jira', 'created', 'email')).toBe(true);
    expect(wantsAct(p, 'jira', 'created', 'webex')).toBe(false);
  });

  it('scopes the grid to its own connector', () => {
    const p = prefs({ acts: { jira: { created: delivery({ app: false }) } } });
    expect(wantsAct(p, 'jira', 'created', 'app')).toBe(false);
    expect(wantsAct(p, 'microsoft', 'created', 'app')).toBe(true);
  });

  it('only applies a layer where it was actually set', () => {
    // A grid entry for a DIFFERENT category must not shadow this one.
    const p = prefs({ acts: { jira: { deleted: delivery({ app: false }) } } });
    expect(wantsAct(p, 'jira', 'created', 'app')).toBe(true);
  });

  it('handles an act with no connector attribution', () => {
    expect(wantsAct(prefs(), null, 'created', 'app')).toBe(true);
    expect(
      wantsAct(
        prefs({ acts: { jira: { created: delivery({ app: false }) } } }),
        null,
        'created',
        'app'
      )
    ).toBe(true);
  });
});

describe('parseNotificationPrefs', () => {
  it('fills every default from an empty object', () => {
    expect(parseNotificationPrefs({})).toEqual(DEFAULT_NOTIFICATION_PREFS);
  });

  it.each([
    ['null', null],
    ['a string', 'nope'],
    ['an array', ['nope']],
    ['a number', 42],
  ])('falls back to the defaults for %s', (_label, stored) => {
    expect(parseNotificationPrefs(stored)).toEqual(DEFAULT_NOTIFICATION_PREFS);
  });

  it('keeps what it recognises and drops what it does not', () => {
    const parsed = parseNotificationPrefs({
      runStarted: true,
      runFinished: 'yes',
      approvalNeeded: { email: true, webex: 'nope' },
      acts: {
        jira: { created: { app: false, email: true, webex: 'nope' }, bogus: 'x' },
        empty: {},
      },
      toastCorner: 'top-left',
      // A key from a build that still stored this — ignored, same as any
      // other unrecognised property.
      tools: { jira_create_issue: true },
      unknownKey: 'ignored',
    });
    // A bare boolean migrates to the App channel alone (see the dedicated
    // migration test below).
    expect(parsed.runStarted).toEqual({ app: true, email: false, webex: false });
    // A non-boolean, non-object value is not a preference; the default stands.
    expect(parsed.runFinished).toEqual({ app: true, email: false, webex: false });
    expect(parsed.approvalNeeded).toEqual({ email: true, webex: false });
    // "bogus" isn't a valid {app,email,webex} triple, so it's dropped
    // rather than invented as a default-valued entry.
    expect(parsed.acts).toEqual({
      jira: { created: { app: false, email: true, webex: false } },
    });
    // Only two corners exist; anything else means the default one.
    expect(parsed.toastCorner).toBe('bottom-right');
    // 'tools' is gone from the type entirely now — nothing to assert beyond
    // that the object above type-checks without it.
  });

  it('reads a pre-migration plain boolean as the App channel alone, not the default', () => {
    // runFailed and every acts[connector][category] entry used to BE a
    // plain boolean. Someone's saved "off" from before this shape existed
    // must still read as off — not silently reset to the (on) default the
    // next time this loads, which is what treating it as "unrecognised"
    // would do.
    const parsed = parseNotificationPrefs({
      runFailed: false,
      acts: { jira: { created: false, other: true } },
    });
    expect(parsed.runFailed).toEqual({ app: false, email: false, webex: false });
    expect(parsed.acts).toEqual({
      jira: {
        created: { app: false, email: false, webex: false },
        other: { app: true, email: false, webex: false },
      },
    });
  });

  it('accepts the other corner', () => {
    expect(parseNotificationPrefs({ toastCorner: 'bottom-left' }).toastCorner).toBe('bottom-left');
  });

  it('round-trips its own output', () => {
    const once = parseNotificationPrefs({
      runStarted: true,
      acts: { webex: { sent: { app: false, email: false, webex: true } } },
      approvalNeeded: { email: true, webex: false },
      toastCorner: 'bottom-left',
      toastsEnabled: false,
      agentOverrides: {
        'agent-1': { runFailed: { app: true, email: true, webex: false } },
      },
    });
    expect(parseNotificationPrefs(JSON.parse(JSON.stringify(once)))).toEqual(once);
  });

  describe('agentOverrides', () => {
    it('defaults to no overrides', () => {
      expect(parseNotificationPrefs({}).agentOverrides).toEqual({});
    });

    it('keeps a valid override, migrating a bare boolean the same as the general prefs', () => {
      const parsed = parseNotificationPrefs({
        agentOverrides: {
          'agent-1': {
            runFailed: true,
            approvalNeeded: { email: true, webex: false },
            bogusKey: 'ignored',
          },
        },
      });
      expect(parsed.agentOverrides).toEqual({
        'agent-1': {
          runFailed: { app: true, email: false, webex: false },
          approvalNeeded: { email: true, webex: false },
        },
      });
    });

    it('drops a bot id whose entry has nothing usable', () => {
      const parsed = parseNotificationPrefs({
        agentOverrides: {
          'agent-1': { bogusKey: 'nope' },
          'agent-2': 'not an object',
        },
      });
      expect(parsed.agentOverrides).toEqual({});
    });

    it('ignores a non-object agentOverrides value', () => {
      expect(parseNotificationPrefs({ agentOverrides: 'nope' }).agentOverrides).toEqual({});
      expect(parseNotificationPrefs({ agentOverrides: ['nope'] }).agentOverrides).toEqual({});
    });
  });
});

describe('effectiveDelivery / effectivePauseDelivery', () => {
  it('falls back to the general preference when there is no bot id', () => {
    const p = prefs({
      agentOverrides: { 'agent-1': { runFailed: delivery({ email: true }) } },
    });
    expect(effectiveDelivery(p, null, 'runFailed')).toEqual(p.runFailed);
    expect(effectiveDelivery(p, undefined, 'runFailed')).toEqual(p.runFailed);
  });

  it('falls back to the general preference when the bot has no override for this key', () => {
    const p = prefs({
      agentOverrides: { 'agent-1': { runFinished: delivery({ email: true }) } },
    });
    expect(effectiveDelivery(p, 'agent-1', 'runFailed')).toEqual(p.runFailed);
    expect(effectiveDelivery(p, 'agent-2', 'runFinished')).toEqual(p.runFinished);
  });

  it('uses the bot override when one is set for this key', () => {
    const override = delivery({ app: false, email: true, webex: true });
    const p = prefs({ agentOverrides: { 'agent-1': { runFailed: override } } });
    expect(effectiveDelivery(p, 'agent-1', 'runFailed')).toEqual(override);
  });

  it('does the same for the pause events', () => {
    const override = { email: true, webex: true };
    const p = prefs({ agentOverrides: { 'agent-1': { approvalNeeded: override } } });
    expect(effectivePauseDelivery(p, 'agent-1', 'approvalNeeded')).toEqual(override);
    expect(effectivePauseDelivery(p, 'agent-1', 'questionAsked')).toEqual(p.questionAsked);
    expect(effectivePauseDelivery(p, null, 'approvalNeeded')).toEqual(p.approvalNeeded);
  });
});

describe('batch events', () => {
  it('defaults like the run events: started off, finished and failed on in the app only', () => {
    expect(DEFAULT_NOTIFICATION_PREFS.batchStarted).toEqual(delivery({}));
    expect(DEFAULT_NOTIFICATION_PREFS.batchFinished).toEqual(delivery({ app: true }));
    expect(DEFAULT_NOTIFICATION_PREFS.batchFailed).toEqual(delivery({ app: true }));
  });

  it('parses stored choices and fills the rest', () => {
    const parsed = parseNotificationPrefs({
      batchStarted: { app: true },
      batchFailed: { email: true, webex: true },
    });
    expect(parsed.batchStarted).toEqual(delivery({ app: true }));
    expect(parsed.batchFinished).toEqual(DEFAULT_NOTIFICATION_PREFS.batchFinished);
    expect(parsed.batchFailed).toEqual(delivery({ app: true, email: true, webex: true }));
  });

  it('routes a terminal status to its event — partial is a finish, not a failure', () => {
    expect(batchEventForStatus('succeeded')).toBe('batchFinished');
    expect(batchEventForStatus('partial')).toBe('batchFinished');
    expect(batchEventForStatus('failed')).toBe('batchFailed');
  });

  it('lists the three events in the order a page shows them', () => {
    expect(BATCH_EVENTS).toEqual(['batchStarted', 'batchFinished', 'batchFailed']);
  });
});

describe('parseConnectorPrefs', () => {
  it('defaults an absent or malformed row to nothing added', () => {
    expect(parseConnectorPrefs(undefined)).toEqual(DEFAULT_CONNECTOR_PREFS);
    expect(parseConnectorPrefs('jira')).toEqual(DEFAULT_CONNECTOR_PREFS);
    expect(parseConnectorPrefs({ added: 'jira' })).toEqual(DEFAULT_CONNECTOR_PREFS);
  });

  it('keeps only non-empty strings, once each', () => {
    expect(parseConnectorPrefs({ added: ['jira', 3, '', 'jira', 'zoom'] })).toEqual({
      added: ['jira', 'zoom'],
    });
  });
});

describe('parseThemePrefs', () => {
  it('defaults an absent or malformed row to auto', () => {
    expect(parseThemePrefs(undefined)).toEqual(DEFAULT_THEME_PREFS);
    expect(parseThemePrefs(null)).toEqual(DEFAULT_THEME_PREFS);
    expect(parseThemePrefs('dark')).toEqual(DEFAULT_THEME_PREFS);
    expect(parseThemePrefs(['dark'])).toEqual(DEFAULT_THEME_PREFS);
    expect(parseThemePrefs({})).toEqual(DEFAULT_THEME_PREFS);
  });

  it('keeps a valid mode', () => {
    expect(parseThemePrefs({ mode: 'light' })).toEqual({ ...DEFAULT_THEME_PREFS, mode: 'light' });
    expect(parseThemePrefs({ mode: 'dark' })).toEqual({ ...DEFAULT_THEME_PREFS, mode: 'dark' });
    expect(parseThemePrefs({ mode: 'auto' })).toEqual({ ...DEFAULT_THEME_PREFS, mode: 'auto' });
  });

  it('keeps a valid codeLineNumbers alongside the mode', () => {
    expect(parseThemePrefs({ mode: 'dark', codeLineNumbers: true })).toEqual({
      ...DEFAULT_THEME_PREFS,
      mode: 'dark',
      codeLineNumbers: true,
    });
    expect(parseThemePrefs({ mode: 'dark', codeLineNumbers: 'yes' })).toEqual({
      ...DEFAULT_THEME_PREFS,
      mode: 'dark',
    });
  });

  it('keeps the themes the person imported and a pick for each scheme', () => {
    const dusk = {
      id: 'dusk',
      name: 'Dusk',
      scheme: 'dark',
      theme: {
        type: 'dark',
        colors: { 'editor.background': '#101010' },
        tokenColors: [{ scope: 'comment', settings: { foreground: '#888888' } }],
        semanticTokenColors: {},
      },
    };
    // A theme from before themes were VS Code themes is not one any more.
    const old = { id: 'old', name: 'Old', scheme: 'dark', colors: { comments: '#888888' } };
    expect(
      parseThemePrefs({
        codeThemes: [dusk, old, 'junk'],
        lightCodeTheme: 'builtin:github-light',
        darkCodeTheme: 'own:dusk',
      })
    ).toEqual({
      ...DEFAULT_THEME_PREFS,
      codeThemes: [dusk],
      lightCodeTheme: 'builtin:github-light',
      darkCodeTheme: 'own:dusk',
    });
    // Rules by extension are kept; one with no usable extension is dropped.
    expect(
      parseThemePrefs({
        codeThemeRules: [
          { extensions: ['.SQL'], light: null, dark: 'own:dusk' },
          { extensions: [] },
        ],
      }).codeThemeRules
    ).toEqual([{ extensions: ['sql'], light: null, dark: 'own:dusk' }]);
    // A pick that is not `builtin:<id>`, `org:<id>` or `own:<id>` follows the organization.
    expect(parseThemePrefs({ lightCodeTheme: 'dusk', darkCodeTheme: 3 })).toEqual(
      DEFAULT_THEME_PREFS
    );
  });

  it('falls back to auto for an unrecognised mode', () => {
    expect(parseThemePrefs({ mode: 'darkest' })).toEqual(DEFAULT_THEME_PREFS);
    expect(parseThemePrefs({ mode: 42 })).toEqual(DEFAULT_THEME_PREFS);
  });
});

describe('parseVoicePrefs', () => {
  it('defaults an absent or malformed row to silence at natural pace', () => {
    expect(parseVoicePrefs(undefined)).toEqual(DEFAULT_VOICE_PREFS);
    expect(parseVoicePrefs(null)).toEqual(DEFAULT_VOICE_PREFS);
    expect(parseVoicePrefs('loud')).toEqual(DEFAULT_VOICE_PREFS);
    expect(parseVoicePrefs({})).toEqual(DEFAULT_VOICE_PREFS);
    expect(DEFAULT_VOICE_PREFS.autoPlay).toBe(false);
    expect(DEFAULT_VOICE_PREFS.pushToTalk).toBe(false);
  });

  it('keeps an HD voice, whose id carries a colon', () => {
    const id = 'en-US-Adam:DragonHDLatestNeural';
    expect(parseVoicePrefs({ voice: id }).voice).toBe(id);
    expect(parseVoiceId(id)).toBe(id);
    expect(parseVoiceId('')).toBeNull();
    expect(parseVoiceId('a"/><b')).toBeNull();
    expect(parseVoiceId('a'.repeat(121))).toBeNull();
  });

  it('keeps a plausible voice id, pace, auto-play and locale', () => {
    expect(
      parseVoicePrefs({
        voice: 'en-GB-SoniaNeural',
        rate: 1.25,
        autoPlay: true,
        locale: 'en_gb',
        detectLanguage: false,
        pushToTalk: true,
        accent: 'violet',
        userAccent: 'amber',
      })
    ).toEqual({
      voice: 'en-GB-SoniaNeural',
      rate: 1.25,
      autoPlay: true,
      locale: 'en-GB',
      detectLanguage: false,
      pushToTalk: true,
      accent: 'violet',
      userAccent: 'amber',
    });
  });

  it('detects the language unless told not to', () => {
    expect(DEFAULT_VOICE_PREFS.detectLanguage).toBe(true);
    expect(parseVoicePrefs({ locale: 'fr-FR' }).detectLanguage).toBe(true);
    expect(parseVoicePrefs({ detectLanguage: false }).detectLanguage).toBe(false);
    expect(parseVoicePrefs({ detectLanguage: 'no' }).detectLanguage).toBe(true);
  });

  it('clamps the pace and drops what it cannot use', () => {
    expect(parseVoicePrefs({ rate: 9 }).rate).toBe(2);
    expect(parseVoicePrefs({ rate: 0 }).rate).toBe(0.5);
    expect(parseVoicePrefs({ rate: 'fast' }).rate).toBe(1);
    expect(parseVoicePrefs({ voice: '<script>' }).voice).toBeNull();
    expect(parseVoicePrefs({ voice: 42 }).voice).toBeNull();
    expect(parseVoicePrefs({ locale: 'english' }).locale).toBeNull();
    expect(parseVoicePrefs({ autoPlay: 'yes' }).autoPlay).toBe(false);
    expect(parseVoicePrefs({ pushToTalk: true }).pushToTalk).toBe(true);
    expect(parseVoicePrefs({ pushToTalk: 'yes' }).pushToTalk).toBe(false);
    expect(parseVoicePrefs({ accent: 'plaid' }).accent).toBe('rainbow');
    expect(parseVoicePrefs({ userAccent: 'plaid' }).userAccent).toBe('emerald');
  });
});

describe('parseImagePrefs', () => {
  const id = '3f2b8c1e-9d4a-4e7b-8a21-5c6d7e8f9a0b';

  it('keeps a model id, normalised to lower case', () => {
    expect(parseImagePrefs({ modelId: id })).toEqual({ modelId: id });
    expect(parseImagePrefs({ modelId: id.toUpperCase() })).toEqual({ modelId: id });
  });

  it('reads anything it does not recognise as no preference', () => {
    for (const stored of [
      undefined,
      null,
      'x',
      [],
      {},
      { modelId: null },
      { modelId: 42 },
      { modelId: 'not-a-uuid' },
      { modelId: `${id}; drop table` },
    ]) {
      expect(parseImagePrefs(stored)).toEqual(DEFAULT_IMAGE_PREFS);
    }
  });

  it('is no preference by default', () => {
    expect(DEFAULT_IMAGE_PREFS).toEqual({ modelId: null });
  });
});

describe('parseSuggestionPrefs', () => {
  it('is on unless it was turned off', () => {
    expect(parseSuggestionPrefs(undefined)).toEqual({ enabled: true });
    expect(parseSuggestionPrefs({})).toEqual({ enabled: true });
    expect(parseSuggestionPrefs({ enabled: 'no' })).toEqual({ enabled: true });
    expect(parseSuggestionPrefs({ enabled: false })).toEqual({ enabled: false });
  });

  it('a patch changes the switch and refuses an empty one', () => {
    expect(parseSuggestionPatch({ enabled: false })).toEqual({
      ok: true,
      patch: { enabled: false },
    });
    expect(parseSuggestionPatch({})).toEqual({ ok: false, error: 'Nothing to change.' });
  });
});

describe('parseCoachMarkPrefs', () => {
  it('defaults an absent or malformed row to auto-start on', () => {
    expect(parseCoachMarkPrefs(undefined)).toEqual(DEFAULT_COACH_MARK_PREFS);
    expect(parseCoachMarkPrefs(null)).toEqual(DEFAULT_COACH_MARK_PREFS);
    expect(parseCoachMarkPrefs(false)).toEqual(DEFAULT_COACH_MARK_PREFS);
    expect(parseCoachMarkPrefs([false]).autoStart).toBe(true);
    expect(parseCoachMarkPrefs({}).autoStart).toBe(true);
  });

  it('keeps a real choice, and only a boolean counts as one', () => {
    expect(parseCoachMarkPrefs({ autoStart: false })).toEqual({ autoStart: false });
    expect(parseCoachMarkPrefs({ autoStart: true })).toEqual({ autoStart: true });
    expect(parseCoachMarkPrefs({ autoStart: 'no' })).toEqual({ autoStart: true });
  });
});

describe('parseCodeWatchPrefs', () => {
  it('watches and does not fix until somebody says otherwise', () => {
    expect(DEFAULT_CODE_WATCH_PREFS).toEqual({ watchPipelines: true, fixFailures: false });
    expect(parseCodeWatchPrefs(undefined)).toEqual(DEFAULT_CODE_WATCH_PREFS);
    expect(parseCodeWatchPrefs([true])).toEqual(DEFAULT_CODE_WATCH_PREFS);
    expect(parseCodeWatchPrefs({})).toEqual(DEFAULT_CODE_WATCH_PREFS);
  });

  it('keeps a real choice, and only a boolean counts as one', () => {
    expect(parseCodeWatchPrefs({ watchPipelines: false, fixFailures: true })).toEqual({
      watchPipelines: false,
      fixFailures: true,
    });
    expect(parseCodeWatchPrefs({ watchPipelines: 'no', fixFailures: 1 })).toEqual(
      DEFAULT_CODE_WATCH_PREFS
    );
  });

  it('a patch carries only the fields it names', () => {
    expect(parseCodeWatchPatch({ fixFailures: true })).toEqual({
      ok: true,
      patch: { fixFailures: true },
    });
    expect(parseCodeWatchPatch({ nonsense: true }).ok).toBe(false);
  });
});

describe('parseCodeEditorPrefs', () => {
  it('files flash until somebody turns it off, and only a boolean counts', () => {
    expect(parseCodeEditorPrefs(undefined)).toEqual({ flashChanges: true });
    expect(parseCodeEditorPrefs({ flashChanges: 'no' })).toEqual({ flashChanges: true });
    expect(parseCodeEditorPrefs({ flashChanges: false })).toEqual({ flashChanges: false });
  });

  it('a patch names a field it has', () => {
    expect(parseCodeEditorPatch({ flashChanges: false })).toEqual({
      ok: true,
      patch: { flashChanges: false },
    });
    expect(parseCodeEditorPatch({ nonsense: true }).ok).toBe(false);
  });
});

describe('parseChatArchivePrefs', () => {
  it('defaults to never archiving', () => {
    expect(DEFAULT_CHAT_ARCHIVE_PREFS).toEqual({ afterDays: null });
    expect(parseChatArchivePrefs(undefined)).toEqual({ afterDays: null });
    expect(parseChatArchivePrefs(null)).toEqual({ afterDays: null });
  });

  it('keeps a whole number of days from 1 up to the ceiling', () => {
    expect(parseChatArchivePrefs({ afterDays: 30 })).toEqual({ afterDays: 30 });
    expect(parseChatArchivePrefs({ afterDays: 1 })).toEqual({ afterDays: 1 });
    expect(parseChatArchivePrefs({ afterDays: CHAT_ARCHIVE_MAX_DAYS })).toEqual({
      afterDays: CHAT_ARCHIVE_MAX_DAYS,
    });
  });

  it('reads anything else as never rather than inventing a window', () => {
    for (const afterDays of [0, -3, 2.5, '30', CHAT_ARCHIVE_MAX_DAYS + 1, null, NaN]) {
      expect(parseChatArchivePrefs({ afterDays })).toEqual({ afterDays: null });
    }
  });
});

describe('isChatArchiveDays', () => {
  it('accepts exactly the whole days the field allows', () => {
    expect(isChatArchiveDays(1)).toBe(true);
    expect(isChatArchiveDays(CHAT_ARCHIVE_MAX_DAYS)).toBe(true);
    expect(isChatArchiveDays(0)).toBe(false);
    expect(isChatArchiveDays(CHAT_ARCHIVE_MAX_DAYS + 1)).toBe(false);
    expect(isChatArchiveDays(7.5)).toBe(false);
    expect(isChatArchiveDays(null)).toBe(false);
  });
});

describe('effectiveArchiveDays', () => {
  it('is off when the person has not chosen a window', () => {
    expect(effectiveArchiveDays({ afterDays: null }, 365)).toBeNull();
    expect(effectiveArchiveDays({ afterDays: null }, 0)).toBeNull();
  });

  it('caps the window at the org retention, so archiving comes before pruning', () => {
    expect(effectiveArchiveDays({ afterDays: 400 }, 365)).toBe(365);
    expect(effectiveArchiveDays({ afterDays: 30 }, 365)).toBe(30);
    expect(effectiveArchiveDays({ afterDays: 365 }, 365)).toBe(365);
  });

  it('caps nothing when the org keeps every chat', () => {
    expect(effectiveArchiveDays({ afterDays: 3_000 }, 0)).toBe(3_000);
  });

  it('follows a lowered org retention without touching the preference', () => {
    const prefs = { afterDays: 200 };
    expect(effectiveArchiveDays(prefs, 365)).toBe(200);
    expect(effectiveArchiveDays(prefs, 90)).toBe(90);
    expect(prefs).toEqual({ afterDays: 200 });
  });
});

describe('parseNotificationPatch', () => {
  it('keeps only the fields sent, each normalised like a whole document', () => {
    expect(
      parseNotificationPatch({
        toastCorner: 'bottom-left',
        runStarted: { app: true, email: 'yes' },
      })
    ).toEqual({
      ok: true,
      patch: { toastCorner: 'bottom-left', runStarted: { app: true, email: false, webex: false } },
    });
  });

  it('refuses a field the preferences do not have, naming it', () => {
    expect(parseNotificationPatch({ toastsEnabled: false, colour: 'red' })).toEqual({
      ok: false,
      error: 'Not a notification preference: colour.',
    });
  });

  it('refuses an empty patch and anything that is not an object', () => {
    expect(parseNotificationPatch({})).toEqual({ ok: false, error: 'Nothing to change.' });
    expect(parseNotificationPatch([]).ok).toBe(false);
    expect(parseNotificationPatch(null).ok).toBe(false);
  });

  it('refuses an inherited name rather than reading it as a field', () => {
    expect(parseNotificationPatch(JSON.parse('{"toString": 1}')).ok).toBe(false);
  });
});

describe('the other documents patch the same way', () => {
  it('theme: keeps the fields sent, normalised; refuses one it does not have', () => {
    expect(parseThemePatch({ mode: 'neon' })).toEqual({ ok: true, patch: { mode: 'auto' } });
    expect(parseThemePatch({ codeLineNumbers: true })).toEqual({
      ok: true,
      patch: { codeLineNumbers: true },
    });
    expect(parseThemePatch({ font: 'serif' })).toEqual({
      ok: false,
      error: 'Not a theme preference: font.',
    });
  });

  it('voice: a rate is clamped and a locale canonicalised, the rest left out', () => {
    expect(parseVoicePatch({ rate: 9, locale: 'en_us' })).toEqual({
      ok: true,
      patch: { rate: 2, locale: 'en-US' },
    });
  });

  it('image and tours: one field each, empty refused', () => {
    expect(parseImagePatch({ modelId: null })).toEqual({ ok: true, patch: { modelId: null } });
    expect(parseCoachMarkPatch({ autoStart: false })).toEqual({
      ok: true,
      patch: { autoStart: false },
    });
    expect(parseCoachMarkPatch({})).toEqual({ ok: false, error: 'Nothing to change.' });
  });

  it('chat archive: a whole number of days or null; anything else refused, not parsed down', () => {
    expect(parseChatArchivePatch({ afterDays: 30 })).toEqual({
      ok: true,
      patch: { afterDays: 30 },
    });
    expect(parseChatArchivePatch({ afterDays: null })).toEqual({
      ok: true,
      patch: { afterDays: null },
    });
    expect(parseChatArchivePatch({ afterDays: 2.5 }).ok).toBe(false);
    expect(parseChatArchivePatch({ afterDays: 0 }).ok).toBe(false);
  });
});

describe('the chat model preference', () => {
  const id = '3f2b8c1e-9d4a-4e7b-8a21-5c6d7e8f9a0b';

  it('keeps a model id, and reads anything else as no preference', () => {
    expect(parseChatModelPrefs({ modelId: id.toUpperCase() })).toEqual({ modelId: id });
    for (const stored of [undefined, null, 'x', {}, { modelId: 'claude' }]) {
      expect(parseChatModelPrefs(stored)).toEqual({ modelId: null });
    }
  });

  it('a patch names the model or clears it, and nothing else', () => {
    expect(parseChatModelPatch({ modelId: id })).toEqual({ ok: true, patch: { modelId: id } });
    expect(parseChatModelPatch({ modelId: null })).toEqual({ ok: true, patch: { modelId: null } });
    expect(parseChatModelPatch({ model: id }).ok).toBe(false);
  });
});

describe('the code space model preference', () => {
  const id = '3f2b8c1e-9d4a-4e7b-8a21-5c6d7e8f9a0b';

  it('keeps a model id, and reads anything else as no preference', () => {
    expect(parseCodeModelPrefs({ modelId: id.toUpperCase() })).toEqual({ modelId: id });
    for (const stored of [undefined, null, 'x', {}, { modelId: 'claude' }]) {
      expect(parseCodeModelPrefs(stored)).toEqual({ modelId: null });
    }
  });

  it('a patch names the model or clears it, and nothing else', () => {
    expect(parseCodeModelPatch({ modelId: id })).toEqual({ ok: true, patch: { modelId: id } });
    expect(parseCodeModelPatch({ modelId: null })).toEqual({ ok: true, patch: { modelId: null } });
    expect(parseCodeModelPatch({ model: id }).ok).toBe(false);
  });
});
