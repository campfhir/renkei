/**
 * security: the URL a widget's `ui/open-link` hands over is the widget's to
 * choose, and a widget renders provider-sourced text, so a scheme the OS
 * would dispatch to another app is not opened on a click.
 */
const OPENABLE_PROTOCOLS = new Set(['https:', 'mailto:', 'webexteams:']);

/** invariant: the URL as the browser would resolve it; null when its scheme is not allowed. */
export function openableWidgetLink(raw: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  return OPENABLE_PROTOCOLS.has(parsed.protocol) ? parsed.href : null;
}
