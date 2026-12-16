/**
 * security: a classifier may suggest labels upstream, but once labels are
 * attached this module only evaluates the org-admins' policy as data, on
 * every egress path: no model reasons about, waives or reinterprets a
 * handling rule (RENKEI.md Decisions #15 and #16). A label the policy does
 * not know gets the most restrictive decision, because an unrecognized
 * classification is exactly the case that must not slip through.
 */

export type DisclosureDecision =
  | 'allow'
  | 'redact'
  | 'anonymize'
  | 'escalate' // invariant: released only after a human explicitly approves
  | 'block';

/**
 * why: escalate ranks below block. Block is a final no; escalate still
 * admits release after a human says yes.
 */
const RESTRICTIVENESS: Record<DisclosureDecision, number> = {
  allow: 0,
  redact: 1,
  anonymize: 2,
  escalate: 3,
  block: 4,
};

export function moreRestrictive(a: DisclosureDecision, b: DisclosureDecision): DisclosureDecision {
  return RESTRICTIVENESS[a] >= RESTRICTIVENESS[b] ? a : b;
}

/**
 * invariant: `channel` is an egress channel ('mcp', 'model-api', 'email',
 * 'webex-card', …). A channel-specific rule overrides the label's
 * channel-less rule for that channel.
 */
export interface DisclosureRule {
  label: string;
  channel?: string;
  decision: DisclosureDecision;
}

export interface DisclosurePolicy {
  rules: readonly DisclosureRule[];
  /**
   * why: explicit rather than defaulted in code. Whether content with no
   * labels may leave is an org policy choice, not an implementation detail.
   */
  unlabeled: DisclosureDecision;
}

export interface DisclosureVerdict {
  decision: DisclosureDecision;
  /** invariant: null when the content carried no labels. Kept for the audit trail. */
  decidingLabel: string | null;
}

export function evaluateDisclosure(
  labels: readonly string[],
  channel: string,
  policy: DisclosurePolicy
): DisclosureVerdict {
  if (labels.length === 0) {
    return { decision: policy.unlabeled, decidingLabel: null };
  }

  let decision: DisclosureDecision | null = null;
  let decidingLabel: string | null = null;

  for (const label of labels) {
    const channelRule = policy.rules.find((r) => r.label === label && r.channel === channel);
    const generalRule = policy.rules.find((r) => r.label === label && r.channel === undefined);
    // security: a label with no applicable rule gets the most restrictive
    // handling (Decision #16).
    const resolved = (channelRule ?? generalRule)?.decision ?? 'block';

    if (decision === null || moreRestrictive(resolved, decision) === resolved) {
      decision = resolved;
      decidingLabel = label;
    }
  }

  // invariant: labels.length > 0 guarantees the loop assigned both.
  return { decision: decision ?? 'block', decidingLabel };
}
