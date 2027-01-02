/** Which page a logo is drawn on. */
export type SignInLogoTheme = 'light' | 'dark';

export interface SignInLogoSummary {
  theme: SignInLogoTheme;
  contentType: string;
  updatedAt: Date;
}

export interface SignInLogo extends SignInLogoSummary {
  /** The picture's bytes, base64. */
  data: string;
}

export interface SignInLogoStore {
  /** Which logos there are, light first, without the pictures themselves. */
  list(): Promise<SignInLogoSummary[]>;
  get(theme: SignInLogoTheme): Promise<SignInLogo | null>;
  /** Keep a logo, in place of the one the theme had. */
  set(logo: SignInLogo): Promise<void>;
  /** False when the theme had none. */
  remove(theme: SignInLogoTheme): Promise<boolean>;
}
