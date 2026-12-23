/** What a person reads when something happens on a pull request their chat watches. */
import { prNotice, type PrArrival } from './pr-notice';

const watch = { repoFullName: 'acme/site', prNumber: 42 };
const notice = (kind: PrArrival['kind'], conclusion: string, over: Partial<PrArrival> = {}) =>
  prNotice(watch, { kind, conclusion, actionTaken: null, detail: {}, ...over });

it('a pipeline that ended, naming it; one still going is nobody’s news', () => {
  expect(notice('pipeline', 'failure', { detail: { workflow: 'CI' } })).toEqual({
    kind: 'pr_pipeline_failed',
    headline: 'Pull request #42 failed its pipeline',
    body: 'CI · acme/site',
  });
  expect(notice('pipeline', 'success')?.kind).toBe('pr_pipeline_passed');
  expect(notice('pipeline', 'running')).toBeNull();
});

it('a merge the watch made on green, or could not make', () => {
  expect(notice('pipeline', 'success', { actionTaken: 'merged' })).toMatchObject({
    kind: 'pr_merged',
    headline: 'Pull request #42 passed its pipeline and was merged',
  });
  expect(notice('pipeline', 'success', { actionTaken: 'merge_failed' })?.kind).toBe(
    'pr_merge_failed'
  );
});

it('merged or declined on the host, and by whom when it says', () => {
  expect(notice('closed', 'merged', { detail: { by: 'Dana' } })?.headline).toBe(
    'Pull request #42 was merged by Dana'
  );
  expect(notice('closed', 'declined')).toMatchObject({
    kind: 'pr_declined',
    headline: 'Pull request #42 was declined',
  });
});

it('a review by its outcome; a dismissed one is not told', () => {
  const detail = { reviewer: 'Erin' };
  expect(notice('review', 'approved', { detail })?.headline).toBe('Erin approved pull request #42');
  expect(notice('review', 'changes_requested', { detail })?.headline).toBe(
    'Erin requested changes on pull request #42'
  );
  expect(notice('review', 'dismissed', { detail })).toBeNull();
});

it('the pipeline the merge started, by the branch it ran on', () => {
  expect(
    notice('merge_pipeline', 'failure', { detail: { branch: 'main', workflow: 'Deploy' } })
  ).toEqual({
    kind: 'pr_pipeline_failed',
    headline: 'The pipeline on main after merging pull request #42 failed',
    body: 'Deploy · acme/site',
  });
});
