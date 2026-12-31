import { ACTIVITY_TABS, currentTab } from './activity.model';

describe('Activity’s tabs', () => {
  it('lists Usage first, then Log', () => {
    expect(ACTIVITY_TABS.map((tab) => tab.label)).toEqual(['Usage', 'Log']);
  });

  it('opens on Usage: the page itself is the Usage tab', () => {
    expect(ACTIVITY_TABS[0].href).toBe('/activity');
    expect(currentTab('/activity')).toBe('usage');
    expect(currentTab('/activity/')).toBe('usage');
  });

  it('is on Log on the log’s page and anything under it', () => {
    expect(currentTab('/activity/log')).toBe('log');
    expect(currentTab('/activity/log/')).toBe('log');
    expect(currentTab('/activity/log/abc')).toBe('log');
  });

  it('does not take a page that only starts like the log for it', () => {
    expect(currentTab('/activity/logbook')).toBe('usage');
  });
});
