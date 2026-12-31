import { field, send, type CrawlPage, type CrawlStage } from './types';

/**
 * Chat and code pages. Chats, spaces, prompt libraries and memory notes
 * are made through the chat's own routes — sealed under keys the
 * in-process delegate holds, so each page reads them back in the clear.
 * Artifacts come from uploads and chat turns, and a code space needs a
 * GitHub or Bitbucket connection (a vendor's OAuth): those pages show
 * their empty states, and a code space's own pages are not crawled.
 */

/** A chat space of the crawl's person, with one chat in it named "Crawl chat". */
async function chatInSpace({ api }: CrawlStage): Promise<{ spaceId: string; chatId: string }> {
  const spaceId = field(
    await send(api, 'post', '/api/spaces', {
      name: 'Crawl chat space',
      description: 'A space the crawl staged',
    }),
    'spaceId'
  );
  const chatId = field(await send(api, 'post', '/api/chat/chats', { spaceId }), 'chatId');
  await send(api, 'patch', `/api/chat/chats/${chatId}`, { title: 'Crawl chat' });
  return { spaceId, chatId };
}

async function library({ api }: CrawlStage): Promise<string> {
  const libraryId = field(
    await send(api, 'post', '/api/chat/prompt-libraries', { name: 'Crawl library' }),
    'libraryId'
  );
  await send(api, 'post', `/api/chat/prompt-libraries/${libraryId}/prompts`, {
    title: 'Crawl prompt',
    body: 'Say hello to the crawl.',
  });
  return libraryId;
}

export const chatCodePages: CrawlPage[] = [
  // A new chat is made and opened.

  {
    path: '/spaces',
    stage: async (stage) => {
      await chatInSpace(stage);
    },
    expectText: 'Crawl chat space',
  },
  {
    path: '/preferences/prompts',
    stage: async (stage) => {
      await library(stage);
    },
    expectText: 'Crawl library',
  },
  {
    path: '/preferences/prompts/[libraryId]',
    stage: async (stage) => `/preferences/prompts/${await library(stage)}`,
    expectText: 'Crawl prompt',
  },
  {
    path: '/preferences/memory',
    stage: async ({ api }) => {
      await send(api, 'post', '/api/chat/memory', { content: 'Crawl memory note' });
    },
    expectText: 'Crawl memory note',
  },
  { path: '/files', expectText: 'Files' },
];
