/**
 * invariant: nothing here is authored ahead of time. The form is built by
 * the model's own reasoning at run time and validated the moment it calls
 * the tool (see apps/worker-agents/src/engine.ts).
 *
 * why: `QuestionField` is the answerable control, reused verbatim: a
 * question's field types and validation rules do not change depending on
 * whether they were planned ahead of time or built on the fly.
 *
 * why: `FormNode` adds the two primitives a form needs to read clearly
 * once a run can raise several questions at once: `paragraph` for context
 * with nothing to answer, and one level of `group` to cluster related
 * fields under a heading. That is what a "batch of pending decisions, one
 * card" author needs instead of a loop of single-question approvals (see
 * docs/approval-and-questions-design.md).
 */

import { isQuestionField, MAX_QUESTION_FIELDS, type QuestionField } from './question-field';

export type FormNode =
  | ({ kind: 'field' } & QuestionField)
  | { kind: 'paragraph'; text: string }
  | { kind: 'group'; label: string; nodes: FormNode[] };

/** invariant: counts fields, paragraphs and group members. */
export const MAX_FORM_NODES = 40;
/** why: a group is a cluster, not a form. */
export const MAX_FORM_GROUP_NODES = MAX_QUESTION_FIELDS;
export const MAX_FORM_PARAGRAPH_CHARS = 2_000;
export const MAX_FORM_GROUP_LABEL_CHARS = 200;
/**
 * why: groups do not nest. One level clusters fields; a second would only
 * reproduce the readability problem groups exist to fix.
 */
export const MAX_FORM_GROUP_DEPTH = 1;

function isFormFieldNode(value: unknown): value is Extract<FormNode, { kind: 'field' }> {
  if (typeof value !== 'object' || value === null) return false;
  const node: { kind?: unknown } = value;
  return node.kind === 'field' && isQuestionField(value);
}

function isParagraphNode(value: unknown): value is Extract<FormNode, { kind: 'paragraph' }> {
  if (typeof value !== 'object' || value === null) return false;
  const node: { kind?: unknown; text?: unknown } = value;
  return node.kind === 'paragraph' && typeof node.text === 'string';
}

function isGroupNode(
  value: unknown,
  allowNesting: boolean
): value is Extract<FormNode, { kind: 'group' }> {
  if (typeof value !== 'object' || value === null) return false;
  const node: { kind?: unknown; label?: unknown; nodes?: unknown } = value;
  if (node.kind !== 'group') return false;
  if (typeof node.label !== 'string') return false;
  if (!allowNesting) return false;
  return Array.isArray(node.nodes) && node.nodes.every((child) => isFormNodeShape(child, false));
}

function isFormNodeShape(value: unknown, allowGroups: boolean): value is FormNode {
  return isFormFieldNode(value) || isParagraphNode(value) || isGroupNode(value, allowGroups);
}

/** invariant: a top-level entry, so groups are allowed. */
export function isFormNode(value: unknown): value is FormNode {
  return isFormNodeShape(value, true);
}

/**
 * why: anything malformed is dropped rather than thrown on, the same
 * policy `parseQuestionFields` uses. A card whose spec cannot be fully
 * read still has to render as something a person can answer, not a blank
 * crash.
 */
export function parseFormNodes(value: unknown): FormNode[] {
  if (!Array.isArray(value)) return [];
  return value.filter(isFormNode).slice(0, MAX_FORM_NODES);
}

export function flattenFormFields(nodes: FormNode[]): QuestionField[] {
  const out: QuestionField[] = [];
  for (const node of nodes) {
    if (node.kind === 'field') {
      const { kind: _kind, ...field } = node;
      out.push(field);
    } else if (node.kind === 'group') {
      for (const child of node.nodes) {
        if (child.kind === 'field') {
          const { kind: _kind, ...field } = child;
          out.push(field);
        }
      }
    }
  }
  return out;
}

export function countFormNodes(nodes: FormNode[]): number {
  let count = 0;
  for (const node of nodes) {
    count += 1;
    if (node.kind === 'group') count += node.nodes.length;
  }
  return count;
}
