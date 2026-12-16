/**
 * security: a string over 40 chars could be text a person or a tool wrote,
 * so it becomes its length, one level of nested object included (a
 * document/image block's `source.data`). Short structural strings
 * (`type`, `role`, `call_id`) survive.
 *
 * vendor: a chat-completions content part and a Responses API input item
 * differ in their field names (`text`/`image_url` vs.
 * `arguments`/`output`), so the rule goes by length, not by field name.
 */
function redactBlock(block: unknown): Record<string, unknown> {
  const shape: Record<string, unknown> =
    typeof block === 'object' && block !== null ? { ...block } : {};
  for (const [field, fieldValue] of Object.entries(shape)) {
    if (typeof fieldValue === 'string' && fieldValue.length > 40) {
      shape[field] = `<${fieldValue.length} chars>`;
    } else if (
      typeof fieldValue === 'object' &&
      fieldValue !== null &&
      !Array.isArray(fieldValue)
    ) {
      const nested: Record<string, unknown> = { ...fieldValue };
      for (const [innerField, innerValue] of Object.entries(nested)) {
        if (typeof innerValue === 'string' && innerValue.length > 40) {
          nested[innerField] = `<${innerValue.length} chars>`;
        }
      }
      shape[field] = nested;
    }
  }
  return shape;
}

/**
 * why: a rejection is about a field name or a structural value (model,
 * token-limit field and value, temperature, reasoning_effort, tool_choice,
 * message roles and ordering, the URL), so those stay visible: "it sent
 * max_tokens instead of max_completion_tokens", "the system prompt was
 * 41,000 chars".
 *
 * security: content is replaced by lengths. What the user wrote must not
 * reach a log, and the summary is handed back to the person whose click
 * sent it.
 */
export function summarizeWireRequest(url: string, body: Record<string, unknown>): string {
  const redacted: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(body)) {
    if ((key === 'system' || key === 'instructions') && typeof value === 'string') {
      redacted[key] = `<${value.length} chars>`;
    } else if (key === 'messages' && Array.isArray(value)) {
      redacted[key] = value.map((message) => {
        const entry: { role?: unknown; content?: unknown } =
          typeof message === 'object' && message !== null ? message : {};
        if (typeof entry.content === 'string') {
          return { role: entry.role, content: `<${entry.content.length} chars>` };
        }
        if (Array.isArray(entry.content)) {
          return { role: entry.role, content: entry.content.map(redactBlock) };
        }
        return { role: entry.role };
      });
    } else if (key === 'input' && Array.isArray(value)) {
      // vendor: a Responses API item is flatter than a chat message. A
      // function_call's `arguments` and a function_call_output's `output` sit
      // at the item's own top level, not under `content`.
      redacted[key] = value.map((item) => {
        const entry: { role?: unknown; content?: unknown } =
          typeof item === 'object' && item !== null ? item : {};
        if (Array.isArray(entry.content)) {
          return { ...redactBlock(item), content: entry.content.map(redactBlock) };
        }
        return redactBlock(item);
      });
    } else if (key === 'tools' && Array.isArray(value)) {
      redacted[key] = `<${value.length} tool defs>`;
    } else {
      redacted[key] = value;
    }
  }
  return `POST ${url}\n${JSON.stringify(redacted, null, 1)}`.slice(0, 4_000);
}
