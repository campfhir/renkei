import { batchJobsOpenTo } from './access';

describe('who sees Batch jobs', () => {
  it('an administrator always does', () => {
    expect(batchJobsOpenTo({ isOperator: true, audience: [], roleIds: [] })).toBe(true);
    expect(batchJobsOpenTo({ isOperator: true, audience: ['records'], roleIds: [] })).toBe(true);
  });

  it('with no role named, nobody else does', () => {
    expect(batchJobsOpenTo({ isOperator: false, audience: [], roleIds: ['records'] })).toBe(false);
  });

  it('a person holding a named role does', () => {
    expect(
      batchJobsOpenTo({ isOperator: false, audience: ['records', 'it'], roleIds: ['sales', 'it'] })
    ).toBe(true);
  });

  it('a person holding none of the named roles does not', () => {
    expect(batchJobsOpenTo({ isOperator: false, audience: ['records'], roleIds: ['sales'] })).toBe(
      false
    );
  });
});
