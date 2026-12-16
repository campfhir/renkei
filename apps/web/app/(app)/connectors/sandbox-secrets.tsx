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
