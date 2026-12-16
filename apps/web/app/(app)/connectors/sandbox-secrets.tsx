/**
 * why: this file owns only the card's outer chrome and coach-mark anchor.
 * `SandboxSecretsBody` (a client island) owns the header row too, since the
 * "Add secret" button depends on live state.
 */

import { ConnectorShell } from './connector-shell';
import SandboxSecretsBody, { type SecretView } from './sandbox-secrets-body';

export type { SecretView } from './sandbox-secrets-body';

export default function SandboxSecrets({ secrets }: { secrets: SecretView[] }) {
  return (
    <ConnectorShell anchor="card-secrets">
      <SandboxSecretsBody secrets={secrets} />
    </ConnectorShell>
  );
}
