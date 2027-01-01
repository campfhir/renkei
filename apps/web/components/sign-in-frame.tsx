import type { ReactNode } from 'react';
import { cardClass } from '@renkei/ui';
import SignInReady from './sign-in-ready';

/** The one card in the middle of the page that every step of signing in is drawn in. */
export default function SignInFrame({
  children,
  className = '',
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className="flex min-h-screen items-start justify-center bg-gray-50 px-4 py-16 dark:bg-black">
      <main className={`${cardClass()} w-full max-w-sm ${className}`}>{children}</main>
      <SignInReady />
    </div>
  );
}
