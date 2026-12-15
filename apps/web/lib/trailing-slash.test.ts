import { PREVIEW_ENTER_PATH, PREVIEW_HOST_PREFIX } from './code/preview-host';
import { isPreviewRelayPath, withoutTrailingSlash } from './trailing-slash';

describe('the trailing slash', () => {
  it('comes off every path of the app’s own', () => {
    expect(withoutTrailingSlash('/admin/settings/')).toBe('/admin/settings');
    expect(withoutTrailingSlash('/api/agents/')).toBe('/api/agents');
    expect(withoutTrailingSlash('/code//')).toBe('/code');
  });

  it('leaves a path without one, and the root, alone', () => {
    expect(withoutTrailingSlash('/admin/settings')).toBeNull();
    expect(withoutTrailingSlash('/')).toBeNull();
  });

  it('never redirects off this host', () => {
    expect(withoutTrailingSlash('//elsewhere.example/')).toBeNull();
  });

  it('stays on a preview’s address: a share link, a member’s preview, a named port', () => {
    for (const path of [
      `${PREVIEW_HOST_PREFIX}/t/tok/`,
      `${PREVIEW_HOST_PREFIX}/p/space/c/chat/web/app/docs/`,
      '/api/code/preview/tok/',
      '/api/code/preview/tok/docs/',
      '/api/code/spaces/s1/previews/web/app/',
      '/api/code/spaces/s1/chats/c1/previews/web/app/docs/',
      '/api/code/spaces/s1/previews/web/ports/api/',
    ]) {
      expect(isPreviewRelayPath(path)).toBe(true);
      expect(withoutTrailingSlash(path)).toBeNull();
    }
  });

  it('comes off the routes beside a preview’s address, which are the app’s own', () => {
    expect(withoutTrailingSlash('/api/code/spaces/s1/previews/')).toBe(
      '/api/code/spaces/s1/previews'
    );
    expect(withoutTrailingSlash('/api/code/spaces/s1/previews/web/')).toBe(
      '/api/code/spaces/s1/previews/web'
    );
    expect(withoutTrailingSlash('/api/code/spaces/s1/previews/web/open/')).toBe(
      '/api/code/spaces/s1/previews/web/open'
    );
    expect(withoutTrailingSlash(`${PREVIEW_ENTER_PATH}/`)).toBe(PREVIEW_ENTER_PATH);
  });
});
