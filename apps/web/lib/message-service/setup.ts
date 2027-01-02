/** What Organization › Mail shows of the mail setup: the settings, the key set's address, the keys. */

import { KEY_SET_PATH, listSigningKeys, rotateSigningKeys } from './keys';
import { configured, getMessageServiceSettings, type MailSetup } from './settings';

export async function mailSetup(origin: string): Promise<MailSetup> {
  const settings = await getMessageServiceSettings({ fresh: true });
  // Opening the setup is a moment to turn the keys over, where there is a service to sign for.
  if (configured(settings)) await rotateSigningKeys().catch(() => undefined);
  const keys = await listSigningKeys();
  return {
    settings,
    keySetUrl: `${origin}${KEY_SET_PATH}`,
    keys: keys.map((key) => ({
      kid: key.kid,
      createdAt: key.createdAt.toISOString(),
      signsFrom: key.signsFrom.toISOString(),
      expiresAt: key.expiresAt.toISOString(),
      signs: key.signs,
    })),
  };
}
