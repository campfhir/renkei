import type { ReactNode } from 'react';
import ConnectorIcon from '@/components/connector-icon';
import { ConnectorShell, ConnectorHeading } from './connector-shell';
import ScopePicker from '@/components/scope-picker';
import AuthorizedPermissions from '@/components/authorized-permissions';
import type { ScopeGroup, ScopeOption } from '@/lib/scope-catalog';
import { productPanel } from './microsoft-product-card.model';
import { badgeClass, insetClass } from '@renkei/ui';

/**
 * vendor: these are several products over one consent, and a re-consent
 * replaces the grant.
 *
 * why: a panel nested inside the Microsoft 365 card. An earlier pass had
 * four sibling cards, each with its own Approve button, and every card
 * needed a sentence explaining that approving there would submit the
 * other cards' selections too, because a per-card URL would have silently
 * revoked everything it omitted.
 *
 * why: a product whose options are all outside the org's ceiling renders
 * nothing. A capability the org withheld is not this person's business,
 * and an empty panel invites a support ticket about a feature they were
 * never going to get.
 */
export default function MicrosoftProductCard({
  capabilityKey,
  logo,
  title,
  summary,
  groups,
  options,
  ceiling,
  connected,
  authorized,
  checked,
  onToggle,
  children,
}: {
  capabilityKey: string;
  /** why: a filename stem, not the key: Outlook and the directory share one key. */
  logo: string;
  title: string;
  summary: string;
  groups: ScopeGroup[];
  /** invariant: only this product's options; the panel never sees the others. */
  options: ScopeOption[];
  /** invariant: the org's allowed scopes, the most a person can grant. */
  ceiling: string[];
  connected: boolean;
  /** invariant: null if scopes were never recorded on the grant. */
  authorized: string[] | null;
  checked: ReadonlySet<string>;
  onToggle: (optionId: string, on: boolean) => void;
  children?: ReactNode;
}) {
  const panel = productPanel({ options, ceiling, authorized, checked, connected });
  if (!panel) return null;
  const { pickable } = panel;

  // why: `panel.pending` is a selection that has not been through Microsoft's
  // consent screen yet. Without the badge the checkboxes look like settings
  // that saved themselves, and the badge tells someone which product they
  // changed when the button is four panels away.
  return (
    <ConnectorShell nested>
      <div className="flex items-center justify-between gap-3">
        <ConnectorHeading nested>
          <ConnectorIcon capabilityKey={capabilityKey} logo={logo} label={title} size={18} />
          {title}
        </ConnectorHeading>
        <div className="flex items-center gap-2">
          {panel.pending && <span className={badgeClass('amber')}>Not approved yet</span>}
          {panel.badge &&
            (panel.badge.kind === 'on' ? (
              <span className={badgeClass('green')}>{panel.badge.text}</span>
            ) : (
              <span className={badgeClass()}>{panel.badge.text}</span>
            ))}
        </div>
      </div>

      <p className="mt-1 text-xs text-gray-600 dark:text-gray-400">{summary}</p>

      {!connected && (
        <details className={`${insetClass()} mt-2 p-2`}>
          <summary className="cursor-pointer text-xs font-medium">{panel.pickerSummary}</summary>
          <div className="mt-3">
            <ScopePicker
              groups={groups}
              options={pickable}
              checked={checked}
              onToggle={onToggle}
              available={ceiling}
              audience="user"
            />
          </div>
        </details>
      )}

      {connected && (
        <AuthorizedPermissions
          options={pickable}
          authorized={authorized}
          connectorLabel="Microsoft 365"
          // security: one product of a connector-wide grant. The other panels' scopes
          // are held but not explainable from here, and must not be counted as
          // sign-in permissions.
          scoped
          emptyLabel={`Nothing granted for ${title}. Tick what you want below, then re-authorize.`}
          changeHint={
            <>
              Adjust what {title} may do, then use <strong>Re-authorize</strong> at the bottom of
              this card — one approval covers every Microsoft product. You do not need to
              disconnect.
            </>
          }
        >
          <ScopePicker
            groups={groups}
            options={pickable}
            checked={checked}
            onToggle={onToggle}
            available={ceiling}
            audience="user"
          />
        </AuthorizedPermissions>
      )}

      {children}
    </ConnectorShell>
  );
}
