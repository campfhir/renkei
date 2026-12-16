import { badgeClass } from '@renkei/ui';

/**
 * why: pure presentation over a server-known boolean, with no client code,
 * so cards that render nothing else interactive can stay server components
 * entirely.
 */
export default function ConnectorStatusBadge({ connected }: { connected: boolean }) {
  return connected ? (
    <span className={badgeClass('green')}>Connected</span>
  ) : (
    <span className={badgeClass('amber')}>Not connected</span>
  );
}
