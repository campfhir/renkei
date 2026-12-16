/**
 * why: a filter on `roomId` is useless if a person has to find the id
 * themselves, and a typo produces a filter that silently never matches. So this
 * lists what they can see, and the picker stores the id behind the title.
 *
 * vendor: a WebEx room id is base64 of a URN and appears nowhere in the WebEx
 * UI. The Rooms API takes `max` and `sortBy` and no query parameter, so a
 * search is a bounded list (the client walks WebEx's 100-room pages up to
 * LIST_MAX) filtered by title here. Someone in more than LIST_MAX spaces may
 * not find a long-dormant one, which is why the field also accepts a pasted id.
 *
 * why: not cached. Which spaces someone is in changes without Renkei being
 * told, and a stale list here is a filter they cannot express.
 */

import { NextRequest, NextResponse } from 'next/server';
import { WebexClient } from '@renkei/connector-webex';
import { getSessionFromRequest } from '@/lib/session';
import { resolveWebexUserAccess } from '@/lib/webex-user-access';

/**
 * why: WebEx sorts by last activity, so this is the 400 most recently active
 * spaces: generous for a picker, and bounded so one person's membership cannot
 * make this route slow for everyone.
 */
const LIST_MAX = 400;

/** why: more than this is a list nobody reads. */
const RESULT_MAX = 50;

export interface RoomOption {
  /** invariant: the opaque room id, which the filter stores and compares. */
  key: string;
  label: string;
  hint: string;
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  const access = await resolveWebexUserAccess(session.subject);
  if (!access) {
    return NextResponse.json(
      { error: 'Connect WebEx first, then your spaces can be listed here.' },
      { status: 409 }
    );
  }

  const rooms = await new WebexClient(access.auth).listRooms(LIST_MAX);
  if (!rooms.ok) {
    return NextResponse.json(
      { error: 'WebEx could not list your spaces. Try again, or paste a space id.' },
      { status: 400 }
    );
  }

  const query = (request.nextUrl.searchParams.get('q') ?? '').trim().toLowerCase();
  const options: RoomOption[] = rooms.val
    .map((room) => ({
      key: room.id,
      // why: a direct message has no title of its own; naming it by the space
      // it is rather than dropping it keeps it selectable.
      label: room.title ?? (room.type === 'direct' ? 'Direct message' : 'Untitled space'),
      hint: room.type === 'direct' ? 'direct message' : 'group space',
    }))
    .filter((option) => !query || option.label.toLowerCase().includes(query))
    .slice(0, RESULT_MAX);

  return NextResponse.json({ options });
}
