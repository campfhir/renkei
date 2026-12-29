import { batchJobsOpenTo } from './access';

describe('who sees Batch jobs', () => {
  it('an administrator always does', () => {
    expect(batchJobsOpenTo({ isOperator: true, audience: [], groups: [] })).toBe(true);
    expect(batchJobsOpenTo({ isOperator: true, audience: ['records'], groups: [] })).toBe(true);
  });

  it('with no group named, nobody else does', () => {
    expect(batchJobsOpenTo({ isOperator: false, audience: [], groups: ['records'] })).toBe(false);
  });

  it('a person in a named group does', () => {
    expect(
      batchJobsOpenTo({ isOperator: false, audience: ['records', 'it'], groups: ['sales', 'it'] })
    ).toBe(true);
  });

  it('a person in none of the named groups does not', () => {
    expect(batchJobsOpenTo({ isOperator: false, audience: ['records'], groups: ['sales'] })).toBe(
      false
    );
  });
});
