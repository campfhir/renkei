import type { MetadataRoute } from 'next';
import { buildManifest } from '@/lib/app-manifest';

/**
 * vendor: without this file iOS has no Web App Manifest to install from: "Add
 * to Home Screen" makes an ordinary bookmark that opens in Safari rather than
 * the standalone, chrome-less app the icon and the app-shell layout expect.
 * Voice mode's audio-session handling (lib/voice/audio-session.ts) only exists
 * for a page iOS has put in its standalone runtime, and `display: 'standalone'`
 * is what asks for that runtime.
 *
 * why: this is the fallback manifest, with `start_url: '/'`, the home-realm
 * sign-in page, correct only when installed from there. The app's pages link a
 * tenant-scoped manifest instead (app/(app)/layout.tsx's generateMetadata), so
 * an icon added from inside a tenant launches back into that tenant. Landing on
 * "/" skips the layout where a session cookie is checked, so a still-signed-in
 * person opening the installed icon always saw the sign-in form and looked
 * signed out.
 */
export default function manifest(): MetadataRoute.Manifest {
  return buildManifest('/');
}
