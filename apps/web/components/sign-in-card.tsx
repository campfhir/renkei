/**
 * The card a signed-out person picks how to sign in on: the app's mark and name,
 * the organization's logo where it has one, its button, each other
 * provider it offers, and a username and password where it keeps those.
 * The sign-in page draws it, and Organization › Sign-in draws the same
 * one as its preview, so what an administrator sees is what people get.
 */

import type { ReactNode } from 'react';
import { buttonClass, cardClass, Notice } from '@renkei/ui';
import RenkeiMark from '@/components/renkei-mark';
import SignInProviderIcon from '@/components/sign-in-provider-icon';
import { buttonLabel, logoFor, type SignInBranding } from '@/lib/sign-in/branding-rules';
import { PROVIDER_LABELS, type ExternalProvider } from '@/lib/sign-in/providers';

/** A button's mark and name, side by side. */
const ROW = 'flex items-center justify-center gap-2';
const LOGO = 'mx-auto mb-4 max-h-16 max-w-full object-contain';

/** The organization's logo: the light page's, and the dark page's where it differs. */
export function SignInLogo({ logos }: { logos: SignInBranding['logos'] }) {
  const logo = logoFor(logos);
  if (!logo) return null;
  // Plain <img>: a small picture served by the app's own route.
  if (logo.light === logo.dark) {
    return <img src={logo.light} alt="" className={LOGO} data-testid="sign-in-logo" />;
  }
  return (
    <>
      <img src={logo.light} alt="" className={`${LOGO} dark:hidden`} data-testid="sign-in-logo" />
      <img
        src={logo.dark}
        alt=""
        className={`${LOGO} hidden dark:block`}
        data-testid="sign-in-logo-dark"
      />
    </>
  );
}

export default function SignInCard({
  branding,
  organizationHref,
  providers,
  problem,
  children,
}: {
  branding: SignInBranding;
  organizationHref: string;
  /** Each other provider the organization offers, and where its button goes. */
  providers: readonly { provider: ExternalProvider; href: string }[];
  /** What went wrong the last time, said above the buttons. */
  problem?: string | null;
  /** The username and password form, where the organization keeps passwords. */
  children?: ReactNode;
}) {
  return (
    <div className={`${cardClass()} w-full max-w-sm`}>
      <h1 className="mb-4 flex items-center gap-2 text-xl font-semibold">
        <RenkeiMark className="h-7 w-7 shrink-0" />
        Sign in to Renkei
      </h1>
      <SignInLogo logos={branding.logos} />
      {problem && (
        <Notice tone="error" className="mb-4">
          {problem}
        </Notice>
      )}
      <div className="flex flex-col gap-2">
        <a className={`${buttonClass('primary', 'lg')} ${ROW}`} href={organizationHref}>
          <SignInProviderIcon provider="organization" />
          {buttonLabel(branding.buttonText)}
        </a>
        {providers.map(({ provider, href }) => (
          <a key={provider} className={`${buttonClass('secondary', 'lg')} ${ROW}`} href={href}>
            <SignInProviderIcon provider={provider} />
            {PROVIDER_LABELS[provider]}
          </a>
        ))}
      </div>
      {children && (
        <div className="mt-4 border-t border-gray-200 pt-4 dark:border-gray-800">{children}</div>
      )}
    </div>
  );
}
