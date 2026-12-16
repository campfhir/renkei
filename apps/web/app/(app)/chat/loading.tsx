import { ThreadSkeleton } from './_components/frame-skeleton';

/** why: the thread's own shape, since /chat, /chat/new and /chat/[chatId] all end in one. */
export default function ChatLoading() {
  return <ThreadSkeleton />;
}
