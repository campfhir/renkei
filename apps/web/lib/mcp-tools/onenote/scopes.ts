/**
 * vendor: the Notes scopes split on whose notebook, the way the Files
 * scopes split on whose drive (onedrive/scopes.ts has the full argument).
 * Notes.Read / Notes.ReadWrite cover the caller's own notebooks;
 * Notes.Read.All / Notes.ReadWrite.All cover notebooks on sites and in
 * groups too.
 *
 * why: that is a per-call distinction (the same onenote_list_pages reads
 * the caller's notebook or a team's, depending on the `site`/`groupId` it
 * was given) and registration gating is per-tool, so the tools gate on the
 * narrow scope, the common case. A shared notebook without the broad scope
 * surfaces as a Graph 403 whose message says a scope is likely missing. The
 * catalog's "Write in shared notebooks" option bundles all four, so one box
 * satisfies every gate and lets Graph permit the rest.
 *
 * invariant: the preview/confirm twins the generic act-preview layer
 * generates for each write stand on the write's own scope.
 */
export function onenoteScopeFor(toolName: string): string[] {
  switch (toolName) {
    case 'onenote_create_section':
    case 'onenote_create_page':
    case 'onenote_append_to_page':
    case 'onenote_delete_page':
    case 'onenote_create_section_preview':
    case 'onenote_create_section_confirm':
    case 'onenote_create_page_preview':
    case 'onenote_create_page_confirm':
    case 'onenote_append_to_page_preview':
    case 'onenote_append_to_page_confirm':
    case 'onenote_delete_page_preview':
    case 'onenote_delete_page_confirm':
      return ['Notes.ReadWrite'];

    default:
      return ['Notes.Read'];
  }
}
