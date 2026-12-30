'use client';

import { chatClient } from './client';
import { officeScheme, officeUri } from './office-app';

/**
 * Hands a file to the desktop app that opens its kind (office-app.ts): asks
 * for a link the app can fetch, then sends the browser to the app's
 * address. The page stays where it is. A file that cannot be opened this
 * way is saved instead, as Download saves it.
 */
export async function openInApp(artifact: { id: string; filename: string }): Promise<void> {
  const scheme = officeScheme(artifact.filename);
  const link = scheme ? await chatClient.artifactOpenLink(artifact.id) : null;
  const path = link?.data?.path;
  window.location.assign(
    scheme && path
      ? officeUri(scheme, `${window.location.origin}${path}`)
      : chatClient.attachmentUrl(artifact.id)
  );
}
