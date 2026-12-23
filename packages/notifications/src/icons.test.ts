import { CODE_CHAT_META, noticeIcon, pushIcon } from './icons';

describe('noticeIcon', () => {
  it('a code chat wears the code mark; any other chat has none of its own', () => {
    expect(noticeIcon('chat_reply', CODE_CHAT_META)).toBe('code');
    expect(noticeIcon('chat_permission', CODE_CHAT_META)).toBe('code');
    expect(noticeIcon('chat_reply', null)).toBeNull();
  });

  it('a deployment says whether it worked', () => {
    expect(noticeIcon('deployment_succeeded', null)).toBe('success');
    expect(noticeIcon('deployment_failed', null)).toBe('failure');
  });

  it('a watched pull request says what happened on it', () => {
    expect(noticeIcon('pr_merged', null)).toBe('merged');
    expect(noticeIcon('pr_pipeline_failed', null)).toBe('failure');
    expect(noticeIcon('pr_commented', null)).toBe('pull-request');
  });
});

describe('pushIcon', () => {
  it('is the picture’s address, or nothing where Renkei’s mark stands', () => {
    expect(pushIcon('deployment_failed', null)).toBe('/notification-icons/failure');
    expect(pushIcon('run_finished', null)).toBeUndefined();
  });
});
