import { originalChanged } from './artifact-save-back';

jest.mock('@renkei/db', () => ({}));
jest.mock('@renkei/blob-store', () => ({}));
jest.mock('@renkei/connector-microsoft', () => ({}));
jest.mock('./artifact-library', () => ({}));
jest.mock('./artifact-access', () => ({}));
jest.mock('./outbound-redaction', () => ({}));
jest.mock('@renkei/settings', () => ({}));
jest.mock('./attachments', () => ({}));
jest.mock('./artifact-versions', () => ({}));
jest.mock('@/lib/upload-executors', () => ({}));
jest.mock('@/lib/mcp-tools/graph/client', () => ({}));

describe('whether the original moved on since this file last matched it', () => {
  it('says so only when both tags are known and differ', () => {
    expect(originalChanged('c:1', 'c:2')).toBe(true);
    expect(originalChanged('c:1', 'c:1')).toBe(false);
  });

  it('cannot tell for a copy with no tag kept, or an original that gives none', () => {
    expect(originalChanged(null, 'c:2')).toBe(false);
    expect(originalChanged('c:1', null)).toBe(false);
  });
});
