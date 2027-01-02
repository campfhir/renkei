import {
  accountKey,
  accountsOpenTo,
  audienceLine,
  ceilingAllowsChanges,
  chooseAccount,
  grantsSharePoint,
  keptToAccounts,
  mayUse,
  mostCapableFirst,
  sharepointAccountScopes,
  type AccountAccess,
  type AccountUser,
} from './rules';

function account(patch: Partial<AccountAccess> & { id: string }): AccountAccess {
  return {
    product: 'jira',
    connectorKey: null,
    name: patch.id,
    ceiling: 'read',
    subjects: [],
    roleIds: [],
    provider: 'atlassian',
    providerAccountId: 'svc',
    ...patch,
  };
}

const ada = { subject: 'ada', roleIds: ['Support'] };

describe('who may use an organization account', () => {
  it('is the people named and whoever holds a role named', () => {
    expect(mayUse(account({ id: 'a', subjects: ['ada'] }), ada)).toBe(true);
    expect(mayUse(account({ id: 'a', roleIds: ['Support'] }), ada)).toBe(true);
    expect(mayUse(account({ id: 'a', subjects: ['grace'], roleIds: ['Sales'] }), ada)).toBe(false);
  });

  it('is the organization’s own bot with nobody asking it, whoever is named', () => {
    const itself: AccountUser = { subject: 'org:bots', roleIds: [], organization: true };
    expect(mayUse(account({ id: 'a', subjects: ['grace'] }), itself)).toBe(true);
    expect(mayUse(account({ id: 'a' }), itself)).toBe(true);
  });

  it('is nobody when the admin has named nobody', () => {
    expect(mayUse(account({ id: 'a' }), ada)).toBe(false);
  });
});

describe('which account a person’s work goes through', () => {
  const accounts = [
    account({ id: 'writer', name: 'Service desk', ceiling: 'write', roleIds: ['Support'] }),
    account({ id: 'reader', name: 'reporting', subjects: ['ada'] }),
    account({ id: 'sales', name: 'A sales account', subjects: ['grace'] }),
    account({ id: 'wiki', product: 'confluence', name: 'Wiki', subjects: ['ada'] }),
  ];

  it('is one that may make changes before one that only reads, and does not move between tasks', () => {
    expect(chooseAccount(accounts, 'jira', [ada])?.id).toBe('writer');
    expect(accountsOpenTo(accounts, 'jira', ada).map((one) => one.id)).toEqual([
      'reader',
      'writer',
    ]);
  });

  it('is the one a bot is kept to, when that one is open to the person', () => {
    expect(chooseAccount(accounts, 'jira', [ada], ['jira:reader'])?.id).toBe('reader');
  });

  it('is never one closed to the person, even when a bot names it', () => {
    expect(chooseAccount(accounts, 'jira', [ada], ['jira:sales'])).toBe(null);
    expect(chooseAccount(accounts, 'jira', [{ subject: 'linus', roleIds: [] }])).toBe(null);
  });

  it('is open to whoever asked a shared bot as well as to its owner', () => {
    const grace = { subject: 'grace', roleIds: ['Support'] };
    expect(chooseAccount(accounts, 'jira', [ada, grace])?.id).toBe('writer');
    expect(chooseAccount(accounts, 'jira', [ada, { subject: 'linus', roleIds: [] }])).toBe(null);
  });

  it('is never one whose service account has not been signed in', () => {
    const pending = [
      account({ id: 'new', subjects: ['ada'], provider: null, providerAccountId: null }),
    ];
    expect(chooseAccount(pending, 'jira', [ada])).toBe(null);
  });

  it('keeps to the product, and to the Salesforce org asked for', () => {
    expect(chooseAccount(accounts, 'confluence', [ada])?.id).toBe('wiki');
    expect(chooseAccount(accounts, 'jsm', [ada])).toBe(null);
    const orgs = [
      account({ id: 'uat', product: 'salesforce', connectorKey: 'uat', subjects: ['ada'] }),
      account({ id: 'prod', product: 'salesforce', connectorKey: 'production', subjects: ['ada'] }),
    ];
    expect(chooseAccount(orgs, 'salesforce', [ada], undefined, 'production')?.id).toBe('prod');
  });
});

describe('the ceiling', () => {
  it('lets changes through only on an account that may make them', () => {
    expect(ceilingAllowsChanges('read')).toBe(false);
    expect(ceilingAllowsChanges('write')).toBe(true);
  });
});

describe('the line saying who an account is open to', () => {
  const name = (subject: string) => subject.toUpperCase();
  const role = (roleId: string) => (roleId === 'gone' ? undefined : roleId);

  it('names people and roles, and says so when there is nobody', () => {
    expect(audienceLine({ subjects: [], roleIds: [] }, name, role)).toBe('Nobody yet');
    expect(audienceLine({ subjects: ['ada'], roleIds: ['Support'] }, name, role)).toBe(
      'ADA, everyone with Support'
    );
  });

  it('leaves out a role that is gone', () => {
    expect(audienceLine({ subjects: ['ada'], roleIds: ['gone'] }, name, role)).toBe('ADA');
  });

  it('counts the rest past three', () => {
    expect(audienceLine({ subjects: ['a', 'b', 'c'], roleIds: ['G'] }, name, role)).toBe(
      'A, B and 2 more'
    );
  });
});

describe('the accounts a bot is kept to', () => {
  const reader = account({ id: 'reader' });
  const writer = account({ id: 'writer', ceiling: 'write' });
  const both = [reader, writer];

  it('is every one until its owner names some of the product', () => {
    expect(keptToAccounts(both, 'jira', undefined)).toEqual(both);
    expect(keptToAccounts(both, 'jira', ['mirth:test', 'atlassian-confluence:reader'])).toEqual(
      both
    );
  });

  it('is only those named, once one is', () => {
    expect(accountKey('jira', 'reader')).toBe('jira:reader');
    expect(keptToAccounts(both, 'jira', ['jira:reader'])).toEqual([reader]);
  });

  it('goes through one that may make changes before one that only reads', () => {
    expect(mostCapableFirst(both)).toEqual([writer, reader]);
    expect(mostCapableFirst([reader])).toEqual([reader]);
  });

  it('never falls back to one it was kept away from when the named one is gone', () => {
    expect(keptToAccounts([writer], 'jira', ['jira:reader'])).toEqual([]);
  });
});

describe('a SharePoint account’s sign-in', () => {
  const everything = [
    'openid',
    'Mail.Read',
    'Files.ReadWrite.All',
    'Sites.Read.All',
    'Sites.ReadWrite.All',
    'Sites.Manage.All',
  ];

  it('asks for reading SharePoint alone when the account only reads', () => {
    expect(sharepointAccountScopes('read', everything)).toEqual(['Sites.Read.All']);
  });

  it('asks for writing and a list’s shape too when it may make changes, and never for mail or files', () => {
    expect(sharepointAccountScopes('write', everything)).toEqual([
      'Sites.Read.All',
      'Sites.ReadWrite.All',
      'Sites.Manage.All',
    ]);
  });

  it('never asks for more than the organization’s app allows', () => {
    expect(sharepointAccountScopes('write', ['Sites.Read.All', 'Sites.ReadWrite.All'])).toEqual([
      'Sites.Read.All',
      'Sites.ReadWrite.All',
    ]);
    expect(sharepointAccountScopes('read', ['Mail.Read'])).toEqual([]);
  });

  it('counts a person’s Microsoft connection as SharePoint only when it carries a Sites scope', () => {
    expect(grantsSharePoint(['Mail.Read', 'Files.Read'])).toBe(false);
    expect(grantsSharePoint(['Mail.Read', 'Sites.Read.All'])).toBe(true);
  });
});
