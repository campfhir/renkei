import { openOrgs } from './open-orgs';

const orgs = [{ key: 'prod' }, { key: 'uat' }];

describe('the Salesforce orgs a call may reach', () => {
  it('is every org when none is kept to an audience', () => {
    expect(openOrgs(orgs, { key: 'salesforce' }, () => true)).toEqual(orgs);
  });

  it('leaves out an org kept to an audience the caller is not in', () => {
    const allows = (key: string) => key !== 'salesforce:prod';
    expect(openOrgs(orgs, { key: 'salesforce' }, allows).map((o) => o.key)).toEqual(['uat']);
  });

  it('asks about the org under its own connector type', () => {
    const allows = (key: string) => key !== 'salesforce:prod';
    expect(openOrgs(orgs, { key: 'salesforce-admin' }, allows)).toEqual(orgs);
  });
});
