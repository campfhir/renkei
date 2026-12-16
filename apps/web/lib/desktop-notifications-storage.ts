/**
 * why: "show system notifications" used to be a synced `NotificationPrefs`
 * field, but it is kept in this browser's localStorage instead of the database.
 *
 * vendor: `Notification.permission` is per-origin AND per-browser. A database
 * row can't make a phone's browser agree to something a laptop's browser
 * granted, so syncing "on" across devices was already claiming more than it
 * could deliver.
 */
function storageKey(): string {
  return 'renkei:desktop-notifications-enabled';
}

export function getDesktopNotificationsEnabled(): boolean {
  try {
    return window.localStorage.getItem(storageKey()) === '1';
  } catch {
    // why: no storage, no memory of an earlier opt-in. Off is the safe default.
    return false;
  }
}

export function setDesktopNotificationsEnabled(enabled: boolean): void {
  try {
    window.localStorage.setItem(storageKey(), enabled ? '1' : '0');
  } catch {
    // why: the preference just won't stick in this browser.
  }
}
