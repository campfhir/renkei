import { badgeClass } from '@renkei/ui';

/**
 * The "Connected" / "Not connected" pill every connector card shows next to
 * its heading. Pure presentation over a server-known boolean — no client
 * needed, so cards that render nothing else interactive can stay server
 * components entirely.
 */
export default function ConnectorStatusBadge({ connected }: { connected: boolean }) {
  return connected ? (
    <span className={badgeClass('green')}>Connected</span>
  ) : (
    <span className={badgeClass('yellow')}>Not connected</span>
  );
}
