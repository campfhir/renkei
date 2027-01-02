/**
 * The organization's logo on the sign-in page, for a light page or a
 * dark one. Public: it is drawn before anyone has signed in.
 *
 * A logo may be an SVG an administrator uploaded, which can carry
 * script. Drawn by an <img> it cannot run; opened at this address it
 * would, so the answer is sandboxed and may load nothing: here, and again
 * in lib/security-headers.ts, whose headers are the ones a browser is sent.
 */

import { NextResponse } from 'next/server';
import { UPLOADED_PICTURE_POLICY } from '@/lib/security-headers';
import { isLogoTheme, readLogo } from '@/lib/sign-in/branding';

export const dynamic = 'force-dynamic';

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ theme: string }> }
): Promise<Response> {
  const { theme } = await params;
  if (!isLogoTheme(theme)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const logo = await readLogo(theme).catch(() => null);
  if (!logo) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  return new Response(Buffer.from(logo.bytes), {
    headers: {
      'Content-Type': logo.contentType,
      'Content-Security-Policy': UPLOADED_PICTURE_POLICY,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'public, max-age=300',
    },
  });
}
