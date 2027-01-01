/** What Settings › General shows of the mail setup: the settings, the key set's address, the keys. */

import { KEY_SET_PATH, listSigningKeys } from './keys';
import { getMessageServiceSettings, type MailSetup } from './settings';

export async function mailSetup(origin: string): Promise<MailSetup> {
  const [settings, keys] = await Promise.all([
    getMessageServiceSettings({ fresh: true }),
    listSigningKeys(),
  ]);
  return {
    settings,
    keySetUrl: `${origin}${KEY_SET_PATH}`,
    keys: keys.map((key) => ({ ...key, createdAt: key.createdAt.toISOString() })),
  };
}
