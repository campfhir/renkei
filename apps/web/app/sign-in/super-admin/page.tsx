import { notFound } from 'next/navigation';
import { Button, cardClass, Input, Notice } from '@renkei/ui';
import { superAdminOffered } from '@/lib/super-admin';

export const dynamic = 'force-dynamic';

const PROBLEMS: Record<string, string> = {
  refused: 'That is not the secret.',
  wait: 'Too many attempts. Wait a minute and try again.',
  failed: 'Could not sign in. Try again.',
};

const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/**
 * Where whoever runs the deployment signs in with SUPER_ADMIN_SECRET
 * (lib/super-admin.ts). No link leads here, and without the secret set
 * there is no such page. A plain form post: nothing here needs a script.
 */
export default async function SuperAdminSignInPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!superAdminOffered()) notFound();
  const problem = PROBLEMS[one((await searchParams).problem) ?? ''];
  return (
    <div className="flex min-h-screen items-start justify-center bg-gray-50 px-4 py-16 dark:bg-black">
      <main className={`${cardClass('lg')} w-full max-w-sm`}>
        <h1 className="mb-4 text-xl font-semibold">Super admin</h1>
        {problem && (
          <Notice tone="error" className="mb-4">
            {problem}
          </Notice>
        )}
        <form method="post" action="/api/auth/super-admin" className="flex flex-col gap-3">
          <label className="flex flex-col gap-1 text-sm font-medium">
            Secret
            <Input type="password" name="secret" autoComplete="off" required autoFocus />
          </label>
          <Button type="submit" variant="primary" size="lg">
            Sign in
          </Button>
        </form>
      </main>
    </div>
  );
}
