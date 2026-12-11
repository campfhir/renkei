'use client';

/**
 * The Shared with tab of a bot's page, its owner's only: who has access,
 * under the button that opens the sharing dialog. The list reads who has
 * access when it is first drawn, so it is drawn afresh each time the
 * dialog shuts: what was granted or taken away there shows here.
 */

import { useState } from 'react';
import { cardClass } from '@renkei/ui';
import ShareAgentButton from './share-agent';
import SharedWithPanel from './shared-with-panel';

export default function SharedWithTab({ agentId }: { agentId: string }) {
  const [reads, setReads] = useState(0);
  return (
    <section aria-labelledby="bot-shared-with" className={cardClass()}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id="bot-shared-with" className="text-sm font-semibold">
          Shared with
        </h2>
        <ShareAgentButton agentId={agentId} onClosed={() => setReads((count) => count + 1)} />
      </div>
      <SharedWithPanel key={reads} agentId={agentId} />
    </section>
  );
}
