/**
 * security: a signed-in user's own mail classification history, never another
 * user's. The caller's email is resolved from their session (getIdentityEmail)
 * and every downstream query filters on it; no parameter can widen this to
 * someone else's mail. packages/email-sanitizer/src/persistence/log.ts enforces
 * it.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getSessionFromRequest } from '@/lib/session';
import { getIdentityEmail } from '@/lib/identity';
import { isEmailCategory } from '@/lib/email-sanitizer-guards';
import { listForOwner, countByCategoryForOwner } from '@renkei/email-sanitizer';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';

/**
 * why: a spot check, not a browsable archive. With good classification there is
 * rarely anything to review, so only a handful show at a time.
 */
const MAX_PAGE_SIZE = 5;

export async function GET(request: NextRequest): Promise<NextResponse> {
  const session = await getSessionFromRequest(request);
  if (!session) {
    return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
  }

  const emailResult = await getIdentityEmail(session.subject);
  const userEmail = emailResult.ok ? emailResult.val : null;
  if (!userEmail) {
    return NextResponse.json(
      { error: 'No email on record for your identity — sign out and back in to refresh it' },
      { status: 400 }
    );
  }

  const searchParams = request.nextUrl.searchParams;
  const categoryParam = searchParams.get('category') ?? 'human';
  if (!isEmailCategory(categoryParam)) {
    return NextResponse.json(
      { error: 'category must be one of human, system_notification, marketing' },
      { status: 400 }
    );
  }
  const pageParam = Number(searchParams.get('page') ?? '1');
  const page = Number.isFinite(pageParam) && pageParam >= 1 ? Math.trunc(pageParam) : 1;
  const pageSizeParam = Number(searchParams.get('pageSize') ?? String(MAX_PAGE_SIZE));
  const pageSize =
    Number.isFinite(pageSizeParam) && pageSizeParam >= 1
      ? Math.min(Math.trunc(pageSizeParam), MAX_PAGE_SIZE)
      : MAX_PAGE_SIZE;

  const [pageResult, countsResult] = await Promise.all([
    listForOwner(userEmail, {
      category: categoryParam,
      limit: pageSize,
      offset: (page - 1) * pageSize,
    }),
    countByCategoryForOwner(userEmail),
  ]);
  if (!pageResult.ok) {
    logger.error(
      '{actor} opened their mail review queue ({category}, page {page}), but it could not be read; the page showed an error: {error}',
      {
        component: 'api/mail-review',
        ...who(session),
        category: categoryParam,
        page,
        error: pageResult.err.message ?? pageResult.err.type,
      }
    );
    return NextResponse.json({ error: 'Could not read your mail review queue' }, { status: 500 });
  }

  return NextResponse.json({
    items: pageResult.val.items,
    totalCount: pageResult.val.totalCount,
    page,
    pageSize,
    counts: countsResult.ok ? countsResult.val : { human: 0, system_notification: 0, marketing: 0 },
  });
}
