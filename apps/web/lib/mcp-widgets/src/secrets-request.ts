/**
 * Pipeline-secrets card.
 *
 * Rendered by code_pipeline_request_secrets: a chat drafting a pipeline
 * names the secrets it needs (a deploy token, an API key) and this card
 * asks the person for their values. Save runs the app-only
 * code_pipeline_secrets_confirm, which writes them to the host as secrets
 * — sealed for GitHub, secured for Bitbucket — so a value goes from this
 * card to the host and is never in the chat's transcript or a model's
 * context; the chat is told which names were set.
 *
 * What the card shows, what Save sends and what each answer leaves are
 * decided in secrets-request.model.ts (tested beside it); this file draws
 * that, reads the fields and makes the call.
 */

import { WidgetBridge, resultText, type ToolResult } from './bridge';
import {
  cardActions,
  el,
  injectStyle,
  inputField,
  recallDone,
  rememberDone,
  renderDone,
  type DoneState,
} from './ui';
import {
  SECRETS_CONFIRM_TOOL,
  destination,
  dismissOutcome,
  planSave,
  readRequest,
  saveOutcome,
} from './secrets-request.model';

function render(bridge: WidgetBridge, result: ToolResult): void {
  const root = document.getElementById('root');
  if (!root) return;
  root.textContent = '';

  const read = readRequest(result.structuredContent, Boolean(result.isError), resultText(result));
  const card = el('div', 'card');
  if (!read.ok) {
    card.append(el('div', 'card-title', 'Pipeline secrets'), el('div', 'status error', read.error));
    root.append(card);
    return;
  }
  const { request } = read;
  const { stateKey } = request;
  const remembered = request.resolved ?? recallDone(stateKey);
  if (remembered) {
    renderDone(root, remembered);
    return;
  }
  const finishDone = (state: DoneState) => {
    rememberDone(stateKey, state);
    bridge.reportDecision(stateKey, state);
    renderDone(root, state);
  };

  card.append(
    el('div', 'card-title', 'Pipeline secrets'),
    el(
      'div',
      'card-subtitle',
      `For ${destination(request)} on ${request.hostLabel}. What you type goes straight to ` +
        `${request.hostLabel} as a secret — the chat never sees it. Leave a field empty to skip it.`
    )
  );
  const inputs = request.secrets.map((secret) => {
    const field = inputField(
      secret.exists ? `${secret.key} (replaces the one set)` : secret.key,
      ''
    );
    field.input.type = 'password';
    field.input.autocomplete = 'off';
    field.input.spellcheck = false;
    card.append(field.field);
    if (secret.why) card.append(el('div', 'card-subtitle', secret.why));
    return { key: secret.key, input: field.input };
  });

  const dismissButton = el('button', undefined, 'Not now');
  const saveButton = el('button', 'primary', 'Save secrets');
  const footer = cardActions([dismissButton, saveButton]);
  card.append(footer.actions);
  root.append(card);

  footer.run(saveButton, async () => {
    const values = Object.fromEntries(inputs.map(({ key, input }) => [key, input.value]));
    const plan = planSave(request, values);
    if (!plan.ok) throw new Error(plan.error);
    const saved = await bridge.callTool(SECRETS_CONFIRM_TOOL, plan.args, stateKey);
    const outcome = saveOutcome(request, plan, {
      isError: Boolean(saved.isError),
      text: resultText(saved),
    });
    if (!outcome.ok) throw new Error(outcome.error);
    for (const { input } of inputs) input.value = '';
    finishDone(outcome.done);
    bridge.updateModelContext(outcome.context, stateKey);
  });

  footer.run(dismissButton, async () => {
    const outcome = dismissOutcome(request);
    finishDone(outcome.done);
    bridge.updateModelContext(outcome.context, stateKey);
  });
}

const bridge = new WidgetBridge('renkei-secrets-request');
injectStyle();
bridge.toolResult((result) => render(bridge, result));
void bridge.connect();
