/**
 * why: generic where the email card is specific. Issue-shaped writes
 * (Jira issues, JSM requests) differ only in their field list and which
 * confirm tool they run, so the preview tool ships the whole contract in
 * structuredContent and this one card serves create, update and JSM
 * request alike.
 *
 * example:
 *   { kind: 'issue', title, subtitle?,
 *     confirmTool, confirmLabel, confirmOutcome?,
 *     cancelTool?, cancelLabel?, cancelOutcome?,
 *     confirmArgs,                    // passed through verbatim on confirm
 *     editable?: { summaryKey?, descriptionKey? },   // keys into confirmArgs
 *     fields: [{ label, value, oldValue?, editable?, link? }] }   // display rows
 *
 * invariant: an update's rows carry oldValue so the user sees what
 * changes, not just the end state. Summary and description are editable
 * through the top-level `editable` keys; any other row only when the
 * preview tool resolved enough about it to say so: `row.editable` names
 * the path into `confirmArgs` to write back to, the kind of control, and
 * (for a picklist, checkbox or chips row) the options. `chips` is for a
 * multi-select with many options (a desk's components).
 *
 * security: a row with no `editable` stays a plain value. Project and type
 * never carry one, so the card cannot be used to redirect the write
 * structurally.
 *
 * why: Cancel is local-only (nothing was written, so there is nothing to
 * tell a host) unless the preview sets `cancelTool`. Then Cancel is a
 * second confirm-shaped button: the same field edits gathered,
 * `cancelTool` called instead of `confirmTool`. That lets a host outside
 * chat (an agent's approval card; chat's own preview tools never set it)
 * reuse Cancel as its decline, instead of a second, redundant "no" control.
 *
 * invariant: `confirmLabel`/`cancelLabel` are the button text, free to
 * read naturally in whatever surface hosts the card. `confirmOutcome`/
 * `cancelOutcome` are a separate, optional semantic tag ("approved"/
 * "declined") that a decision-shaped host reads to tell the two buttons
 * apart without knowing Jira- or email-specific tool names.
 */

import { WidgetBridge, type ToolResult } from './bridge';
import {
  cardActions,
  checkboxGroupField,
  chipsField,
  el,
  injectStyle,
  inputField,
  numberField,
  recallDone,
  rememberDone,
  renderDone,
  selectField,
  str,
  textField,
  type DoneState,
} from './ui';
import {
  descriptionValue,
  issueCardOf,
  planPress,
  settle,
  summaryValue,
  type FieldEdit,
  type IssueInputs,
  type Press,
} from './issue-preview.model';

function render(bridge: WidgetBridge, result: ToolResult): void {
  const root = document.getElementById('root');
  if (!root) return;
  root.textContent = '';

  const shown = issueCardOf(result, recallDone);
  if (shown.kind === 'error') {
    const card = el('div', 'card');
    card.append(el('div', 'card-title', shown.title), el('div', 'status error', shown.message));
    root.append(card);
    return;
  }
  if (shown.kind === 'receipt') {
    renderDone(root, shown.state);
    return;
  }
  const preview = shown.preview;
  const { stateKey } = preview;
  const finishDone = (state: DoneState) => {
    if (stateKey) {
      rememberDone(stateKey, state);
      bridge.reportDecision(stateKey, state);
    }
    renderDone(root, state);
  };

  const card = el('div', 'card');
  card.append(el('div', 'card-title', preview.title));
  if (preview.subtitle) card.append(el('div', 'card-subtitle', preview.subtitle));
  card.append(el('div', 'card-subtitle', 'Review — nothing is written until you confirm.'));

  const summary = summaryValue(preview);
  const summaryInput = summary !== null ? inputField('Summary', summary) : null;
  if (summaryInput) card.append(summaryInput.field);

  // why: one read() per editable row, gathered on a press rather than per
  // keystroke: the control is the state, this just knows how to read it.
  const fieldReads: { edit: FieldEdit; read: () => string | string[] }[] = [];
  for (const row of preview.rows) {
    if (!row.editable) {
      const field = el('div', 'field');
      field.append(el('div', 'field-label', row.label));
      field.append(el('div', 'field-value', row.value));
      if (row.oldValue) field.append(el('div', 'card-subtitle', `was: ${row.oldValue}`));
      if (row.link) {
        const { href, label } = row.link;
        const open = el('button', 'link', label);
        open.type = 'button';
        open.addEventListener('click', () => bridge.openLink(href));
        field.append(open);
      }
      card.append(field);
      continue;
    }
    const edit = row.editable;
    const list = Array.isArray(edit.value) ? edit.value : [];
    let built: { field: HTMLElement };
    if (edit.kind === 'select') {
      const control = selectField(row.label, str(edit.value), edit.options);
      built = control;
      fieldReads.push({ edit, read: () => control.input.value });
    } else if (edit.kind === 'checkboxes') {
      const control = checkboxGroupField(row.label, list, edit.options);
      built = control;
      fieldReads.push({ edit, read: () => control.getValues() });
    } else if (edit.kind === 'chips') {
      const control = chipsField(row.label, list, edit.options);
      built = control;
      fieldReads.push({ edit, read: () => control.getValues() });
    } else if (edit.kind === 'number') {
      const control = numberField(row.label, str(edit.value));
      built = control;
      fieldReads.push({ edit, read: () => control.input.value });
    } else {
      const control = inputField(row.label, str(edit.value));
      built = control;
      fieldReads.push({ edit, read: () => control.input.value });
    }
    if (row.oldValue) built.field.append(el('div', 'card-subtitle', `was: ${row.oldValue}`));
    card.append(built.field);
  }

  const description = descriptionValue(preview);
  const descriptionInput =
    description !== null ? textField('Description (markdown)', description) : null;
  if (descriptionInput) card.append(descriptionInput.field);

  const cancelButton = el('button', undefined, preview.cancelLabel);
  const confirmButton = el('button', 'primary', preview.confirmLabel);
  const footer = cardActions([cancelButton, confirmButton]);
  card.append(footer.actions);
  root.append(card);

  const inputs = (): IssueInputs => ({
    summary: summaryInput ? summaryInput.input.value : null,
    description: descriptionInput ? descriptionInput.input.value : null,
    fields: fieldReads.map(({ edit, read }) => ({ edit, raw: read() })),
  });

  const press = async (which: Press) => {
    const plan = planPress(preview, which, inputs());
    let outcome;
    if (plan.kind === 'local') {
      outcome = plan;
    } else {
      // invariant: a refusal from the host (another device already decided this
      // card) rejects here, and cardActions shows its words.
      const answered = settle(
        preview,
        which,
        await bridge.callTool(plan.name, plan.args, stateKey)
      );
      if (!answered.ok) throw new Error(answered.error);
      outcome = answered;
    }
    finishDone(outcome.receipt);
    bridge.updateModelContext(outcome.context, stateKey);
  };
  footer.run(confirmButton, () => press('confirm'));
  footer.run(cancelButton, () => press('cancel'));
}

const bridge = new WidgetBridge('renkei-issue-preview');
injectStyle();
bridge.toolResult((result) => render(bridge, result));
void bridge.connect();
