'use client';

/**
 * A tool call's input or result as a coloured pane. The input is JSON by
 * construction, and it is coloured as such even while it streams in; a
 * result is coloured only when it parses as JSON (most tools answer with
 * it) and left plain otherwise — see guessPaneLanguage. The tokens come
 * from components/code-tokens.tsx, so the pane is drawn in the same
 * theme as the chat's code blocks.
 */

import { useMemo } from 'react';
import { codeText, useCodeTokens } from '@/components/code-tokens';
import { guessPaneLanguage, languageExtensions } from '@/lib/chat/code-languages';

export default function CodePane({
  text,
  language,
  className = 'chat-pre',
}: {
  text: string;
  /** Known up front (a tool's JSON input), or guessed from the text when omitted. */
  language?: string;
  className?: string;
}) {
  const shown = language ?? guessPaneLanguage(text);
  const extensions = useMemo(() => languageExtensions(shown), [shown]);
  const drawn = useCodeTokens(text, shown, extensions);
  return (
    <pre
      {...drawn.surface}
      className={[className, drawn.surface.className].filter(Boolean).join(' ')}
    >
      {codeText(drawn, text)}
    </pre>
  );
}
