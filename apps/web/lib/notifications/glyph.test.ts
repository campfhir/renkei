import { notificationGlyph } from './glyph';

const glyph = (kind: string, meta: unknown = null) => notificationGlyph({ kind, meta });

it('a reply in a code chat wears the code mark, in any other chat the speech bubble', () => {
  expect(glyph('chat_reply', { code: true })?.icon).toBe('code');
  expect(glyph('chat_reply')?.icon).toBe('chat');
});

it('a code chat waiting for permission still says it needs an answer', () => {
  expect(glyph('chat_permission', { code: true })).toMatchObject({
    icon: 'approval',
    tone: 'amber',
  });
});

it('a deployment shows whether it worked, not Renkei’s mark', () => {
  expect(glyph('deployment_succeeded')).toMatchObject({ icon: 'approval', tone: 'green' });
  expect(glyph('deployment_failed')).toMatchObject({ icon: 'failed', tone: 'red' });
  expect(glyph('app_unhealthy')).toMatchObject({ icon: 'warning', tone: 'amber' });
});

it('a watched pull request shows what happened on it', () => {
  expect(glyph('pr_merged')).toMatchObject({ icon: 'gitMerge', title: 'Pull request' });
  expect(glyph('pr_pipeline_failed')).toMatchObject({ icon: 'failed', tone: 'red' });
});

it('a failed batch is red and names its kind of job', () => {
  expect(glyph('batch_failed', { batchId: 'b1', kindLabel: 'Document OCR pipeline' })).toEqual({
    icon: 'fileText',
    tone: 'red',
    title: 'Document OCR pipeline',
  });
});

it('an act in a connector wears that connector’s mark', () => {
  expect(glyph('act')).toBeNull();
});
