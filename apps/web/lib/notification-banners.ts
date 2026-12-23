/**
 * Take down the OS banners this device is still showing for one page of
 * Renkei, once the person is looking at that page: a chat that replied and
 * then had its pull request merged has raised two. What a banner is about
 * is the `appUrl` public/sw.js keeps on it.
 */

import { isRecord } from '@renkei/guards';

export async function closeBannersFor(appPath: string): Promise<void> {
  if (!('serviceWorker' in navigator)) return;
  try {
    const registration = await navigator.serviceWorker.getRegistration();
    const shown = (await registration?.getNotifications?.()) ?? [];
    for (const banner of shown) {
      const data: unknown = banner.data;
      if (isRecord(data) && data.appUrl === appPath) banner.close();
    }
  } catch {
    // A browser that will not list its banners keeps them; the row is read either way.
  }
}
