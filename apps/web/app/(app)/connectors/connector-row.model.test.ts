import { rowShowsDetails } from './connector-row.model';

describe('a connector row and its details', () => {
  const row = { chosen: null, needsSetup: false, addressed: false, touring: false };

  it('a connected row is one line until it is opened', () => {
    expect(rowShowsDetails(row)).toBe(false);
    expect(rowShowsDetails({ ...row, chosen: true })).toBe(true);
  });

  it('a row that needs setup, or that a link led to, starts open', () => {
    expect(rowShowsDetails({ ...row, needsSetup: true })).toBe(true);
    expect(rowShowsDetails({ ...row, addressed: true })).toBe(true);
  });

  it('closing a row that needs setup keeps it closed', () => {
    expect(rowShowsDetails({ ...row, needsSetup: true, chosen: false })).toBe(false);
  });

  it('a tour opens every row, closed by hand or not', () => {
    expect(rowShowsDetails({ ...row, touring: true })).toBe(true);
    expect(rowShowsDetails({ ...row, chosen: false, touring: true })).toBe(true);
  });
});
