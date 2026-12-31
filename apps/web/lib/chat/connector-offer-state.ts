/**
 * Where each connector stands for one chat (connector-offer.ts), and the
 * switch that puts one on: read by the two tools, by the card's route and
 * by the end of a connect that started from a card.
 *
 * Switching one on from a chat puts it in the person's default for new
 * chats as well as in this one: someone who connects their mail because a
 * chat needed it wants it in the next chat too, and can take it back out
 * in the Tools dialog. A code space's chats follow the space, so there
 * only the chat changes.
 */

import { getDataStore } from '@renkei/db';
import { CONNECTOR_CATALOG } from '@/lib/connector-catalog';
import { benefitOf } from '@/lib/connector-benefits';
import { usableAtlassianCeiling } from '@/lib/atlassian-scopes';
import { resolveAudienceAllows } from '@/lib/connectors/audience';
import { productOfKey } from '@/lib/connectors/instance-keys';
import { resolveUserCatalog } from '@/lib/connectors/user-catalog';
import {
  rowOf,
  signInOf,
  storedScopes,
} from '@/app/(app)/preferences/connectors/connectors-page.model';
import type { ConnectorOffer } from './connector-offer';
import { getSpaceRow } from './spaces';
import { getChatForOwner, updateChat, type ChatRow } from './store';
import {
  defaultToolConfig,
  effectiveToolConfig,
  lockedConnectors,
  type ChatToolConfig,
} from './tool-config';
import { getDefaultChatTools, setDefaultChatTools } from './tool-prefs';
import { listChatConnectors, type ConnectorOption } from './tool-surface';

/** One chat's toolset as its next turn runs with it, and where it comes from. */
export interface ChatToolset {
  /** The connectors the person has, with their tools. */
  options: ConnectorOption[];
  effective: ChatToolConfig;
  /** The chat's space's kind, or null outside a space. */
  spaceKind: 'chat' | 'code' | null;
  /** Neither the chat nor its space has a toolset: the person's default decides. */
  followsDefault: boolean;
}

export async function chatToolset(subject: string, chat: ChatRow): Promise<ChatToolset> {
  const space = chat.spaceId ? await getSpaceRow(chat.spaceId) : null;
  const kind = space?.kind === 'code' ? 'code' : 'chat';
  const followsDefault = !chat.toolConfig && !space?.toolConfig;
  const [options, userDefault] = await Promise.all([
    listChatConnectors(subject),
    followsDefault ? getDefaultChatTools(subject, { fresh: true, kind }) : null,
  ]);
  return {
    options,
    effective: effectiveToolConfig(chat.toolConfig, space?.toolConfig ?? null, userDefault, kind),
    spaceKind: space?.kind ?? null,
    followsDefault,
  };
}

/**
 * Every connector this chat could have and where it stands: what the
 * person has connected (on here, or off) and what their organization
 * offers them and they have not connected. A server or an org of a
 * product (`mirth:<id>`) is its product's to offer, not a line of its own.
 */
export async function connectorOffers(subject: string, chat: ChatRow): Promise<ConnectorOffer[]> {
  const [toolset, catalog, configs] = await Promise.all([
    chatToolset(subject, chat),
    resolveUserCatalog(subject, {
      audienceAllows: await resolveAudienceAllows(subject),
      fresh: true,
    }),
    getDataStore().connectorConfigs.list({ enabledOnly: true }),
  ]);
  const consent = {
    jiraEnabled: configs.some((config) => config.connector === 'atlassian'),
    jiraCeiling: usableAtlassianCeiling(
      storedScopes(configs.find((config) => config.connector === 'atlassian')?.settings)
    ),
  };
  const on = new Set([
    ...toolset.effective.connectors.map(productOfKey),
    ...lockedConnectors(toolset.spaceKind),
  ]);
  const offers = new Map<string, ConnectorOffer>();
  // What they have: its tools are registered, so it is theirs to switch.
  for (const option of toolset.options) {
    const entry = CONNECTOR_CATALOG.find((each) => each.capabilityKey === option.key);
    const offered = catalog.available.find((each) => each.capabilityKey === option.key);
    const named = offered ?? entry;
    offers.set(option.key, {
      key: option.key,
      label: option.label ?? named?.label ?? option.key,
      benefit: named ? benefitOf(named) : '',
      state: on.has(option.key) ? 'on' : 'off',
      signIn: null,
      row: rowOf(option.key),
    });
  }
  // What they could have: offered to them, with nothing connected.
  for (const entry of catalog.available) {
    const key = entry.capabilityKey;
    if (offers.has(key) || key.includes(':')) continue;
    if (catalog.connected.has(key)) {
      // Connected, and its tools not listed yet: on is the chat's to say.
      offers.set(key, {
        key,
        label: entry.label,
        benefit: benefitOf(entry),
        state: on.has(key) ? 'on' : 'off',
        signIn: null,
        row: rowOf(key),
      });
      continue;
    }
    offers.set(key, {
      key,
      label: entry.label,
      benefit: benefitOf(entry),
      state: 'connect',
      signIn: signInOf(key, consent),
      row: rowOf(key),
    });
  }
  return [...offers.values()].sort(
    (a, b) => a.label.localeCompare(b.label) || a.key.localeCompare(b.key)
  );
}

export type SwitchedOn =
  | {
      ok: true;
      /** The chat's own toolset now, or null while it follows the default. */ connectors:
        string[] | null;
    }
  | { ok: false; reason: 'unknown' | 'not-connected' | 'not-saved' };

/**
 * Put connectors the person has connected on in this chat and, outside a
 * code space, in their default for new chats. One that is on already is
 * left as it is; one they have not connected is refused.
 */
export async function switchOnFromChat(
  subject: string,
  chat: ChatRow,
  keys: readonly string[]
): Promise<SwitchedOn> {
  const [toolset, offers] = await Promise.all([
    chatToolset(subject, chat),
    connectorOffers(subject, chat),
  ]);
  const known = new Map(offers.map((offer) => [offer.key, offer]));
  for (const key of keys) {
    const offer = known.get(key);
    if (!offer) return { ok: false, reason: 'unknown' };
    if (offer.state === 'connect') return { ok: false, reason: 'not-connected' };
  }
  const withKeys = (config: ChatToolConfig): ChatToolConfig => ({
    connectors: [...new Set([...config.connectors, ...keys])].sort(),
  });
  if (toolset.spaceKind !== 'code') {
    const current =
      (await getDefaultChatTools(subject, { fresh: true })) ?? defaultToolConfig('chat');
    const saved = await setDefaultChatTools(subject, withKeys(current));
    if (!saved.ok) return { ok: false, reason: 'not-saved' };
    // The chat reads the default it was just given.
    if (toolset.followsDefault) return { ok: true, connectors: null };
  }
  const next = withKeys(toolset.effective);
  if (!(await updateChat(subject, chat.id, { toolConfig: next }))) {
    return { ok: false, reason: 'not-saved' };
  }
  return { ok: true, connectors: next.connectors };
}

/**
 * The end of a connect that a chat's card started: of what the card
 * offered, whatever is connected now goes on in that chat. The rest (a
 * second product the person has yet to sign in to) stays offered.
 */
export async function switchOnAfterConnect(
  subject: string,
  chatId: string,
  offered: readonly string[]
): Promise<void> {
  const chat = await getChatForOwner(subject, chatId);
  if (!chat) return;
  const offers = await connectorOffers(subject, chat);
  const keys = offers
    .filter((offer) => offered.includes(offer.key) && offer.state === 'off')
    .map((offer) => offer.key);
  if (keys.length > 0) await switchOnFromChat(subject, chat, keys);
}
