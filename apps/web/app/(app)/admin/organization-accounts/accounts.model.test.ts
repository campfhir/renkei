import {
  accountLine,
  accountsByProduct,
  canSave,
  ceilingChangeNote,
  dialogWords,
  init,
  problemText,
  productChoices,
  reducer,
  removalAsked,
  requestOf,
  signInHref,
  type Account,
  type Action,
  type State,
} from './accounts.model';

const desk: Account = {
  id: 'a1',
  product: 'jira',
  connectorKey: null,
  name: 'Service desk',
  ceiling: 'write',
  subjects: ['ada'],
  roleIds: ['Support'],
  connectedAs: 'svc-desk',
};
const wiki: Account = {
  id: 'a2',
  product: 'confluence',
  connectorKey: null,
  name: 'Wiki reader',
  ceiling: 'read',
  subjects: [],
  roleIds: [],
  connectedAs: null,
};
const people = [{ subject: 'ada', email: 'ada@example.com', displayName: 'Ada Lovelace' }];

function after(actions: Action[], start: State = init([desk, wiki])): State {
  return actions.reduce(reducer, start);
}

describe('adding an account', () => {
  it('starts as the careful one: read only, open to nobody, and cannot be saved without a name', () => {
    const { dialog } = after([{ type: 'addOpened' }]);
    expect(dialog).toMatchObject({ ceiling: 'read', subjects: [], roleIds: [], product: 'jira' });
    expect(dialog && canSave(dialog)).toBe(false);
    expect(dialog && dialogWords(dialog)).toEqual({
      title: 'Add an organization account',
      save: 'Add account',
    });
  });

  it('sends the product with what was filled in, the name trimmed', () => {
    const { dialog } = after([
      { type: 'addOpened' },
      { type: 'productPicked', product: 'confluence' },
      { type: 'nameTyped', name: '  Docs robot ' },
      { type: 'ceilingPicked', ceiling: 'write' },
      { type: 'peoplePicked', subjects: ['ada'] },
      { type: 'rolesPicked', roleIds: ['Writers'] },
    ]);
    expect(dialog && requestOf(dialog)).toEqual({
      url: '/api/admin/organization-accounts',
      method: 'POST',
      body: {
        product: 'confluence',
        name: 'Docs robot',
        ceiling: 'write',
        subjects: ['ada'],
        roleIds: ['Writers'],
      },
    });
  });

  it('a saved account joins the list under its product and the dialog closes', () => {
    const added: Account = { ...wiki, id: 'a3', product: 'jira', name: 'Reporting' };
    const state = after([
      { type: 'addOpened' },
      { type: 'nameTyped', name: 'Reporting' },
      { type: 'saveSent' },
      { type: 'saveAnswered', account: added, error: null },
    ]);
    expect(state.dialog).toBe(null);
    expect(
      accountsByProduct(state).map((group) => [group.label, group.accounts.map((a) => a.name)])
    ).toEqual([
      ['Jira', ['Reporting', 'Service desk']],
      ['Confluence', ['Wiki reader']],
    ]);
  });

  it('a refused save keeps what was typed and says why', () => {
    const state = after([
      { type: 'addOpened' },
      { type: 'nameTyped', name: 'Service desk' },
      { type: 'saveSent' },
      {
        type: 'saveAnswered',
        account: null,
        error: 'There is already an account called Service desk.',
      },
    ]);
    expect(state.dialog).toMatchObject({
      name: 'Service desk',
      saving: false,
      error: 'There is already an account called Service desk.',
    });
    expect(state.accounts).toHaveLength(2);
  });

  it('save is off while a request is out, and the dialog does not close under it', () => {
    const state = after([
      { type: 'addOpened' },
      { type: 'nameTyped', name: 'X' },
      { type: 'saveSent' },
      { type: 'dialogClosed' },
    ]);
    expect(state.dialog && canSave(state.dialog)).toBe(false);
    expect(state.dialog && dialogWords(state.dialog).save).toBe('Adding…');
  });
});

describe('changing an account', () => {
  it('opens with what the account has, and its product stays what it is', () => {
    const { dialog } = after([
      { type: 'changeOpened', accountId: 'a1' },
      { type: 'productPicked', product: 'confluence' },
      { type: 'ceilingPicked', ceiling: 'read' },
    ]);
    expect(dialog).toMatchObject({ product: 'jira', name: 'Service desk', ceiling: 'read' });
    expect(dialog && requestOf(dialog)).toEqual({
      url: '/api/admin/organization-accounts/a1',
      method: 'PATCH',
      body: { name: 'Service desk', ceiling: 'read', subjects: ['ada'], roleIds: ['Support'] },
    });
  });

  it('a saved change replaces the row', () => {
    const state = after([
      { type: 'changeOpened', accountId: 'a1' },
      { type: 'saveSent' },
      { type: 'saveAnswered', account: { ...desk, ceiling: 'read' }, error: null },
    ]);
    expect(state.accounts.find((one) => one.id === 'a1')?.ceiling).toBe('read');
    expect(state.accounts).toHaveLength(2);
  });
});

describe('removing an account', () => {
  it('asks first, by name, and removes the row once the server has', () => {
    const asked = after([{ type: 'removeAsked', accountId: 'a1' }]);
    expect(removalAsked(asked)?.name).toBe('Service desk');
    expect(asked.accounts).toHaveLength(2);
    const gone = after(
      [{ type: 'removeSent' }, { type: 'removeAnswered', accountId: 'a1', error: null }],
      asked
    );
    expect(gone.accounts.map((one) => one.id)).toEqual(['a2']);
    expect(removalAsked(gone)).toBe(null);
  });

  it('a refused removal keeps the row and says why; dropping the question changes nothing', () => {
    const refused = after([
      { type: 'removeAsked', accountId: 'a1' },
      { type: 'removeSent' },
      { type: 'removeAnswered', accountId: 'a1', error: 'Could not reach the server.' },
    ]);
    expect(refused.accounts).toHaveLength(2);
    expect(refused.error).toBe('Could not reach the server.');
    const dropped = after([{ type: 'removeAsked', accountId: 'a1' }, { type: 'removeDropped' }]);
    expect(dropped.removing).toBe(null);
    expect(dropped.accounts).toHaveLength(2);
  });
});

describe('what a row says', () => {
  it('names the product, the ceiling and who it is open to', () => {
    expect(accountLine(desk, people, [], [{ id: 'Support', name: 'Support desk' }])).toBe(
      'Jira · May make changes · Ada Lovelace, everyone with Support desk'
    );
    expect(accountLine(wiki, people)).toBe('Confluence · Read only · Nobody yet');
  });

  it('sends the sign-in press to the account’s own authorize route', () => {
    expect(signInHref('a2')).toBe('/api/admin/organization-accounts/a2/authorize');
  });
});

describe('coming back from a sign-in that did not take', () => {
  it('says nothing when there was no problem', () => {
    expect(problemText(null)).toBe(null);
  });

  it('tells an admin who was signed in as themself to sign in as the service account', () => {
    expect(problemText('personal-account')).toContain('sign in as the service account');
  });

  it('has a sentence for any other problem', () => {
    expect(problemText('not-stored')).toContain('could not be saved');
  });
});

describe('an account of a Salesforce org', () => {
  const orgs = [{ key: 'uat', name: 'UAT' }];

  it('is offered only when the organization has an org to be an account of', () => {
    expect(productChoices([]).map((choice) => choice.value)).not.toContain('salesforce');
    expect(productChoices(orgs).map((choice) => choice.value)).toContain('salesforce');
  });

  it('cannot be saved until its org is chosen, and sends the org with the product', () => {
    const named = after([
      { type: 'addOpened' },
      { type: 'productPicked', product: 'salesforce' },
      { type: 'nameTyped', name: 'Sales robot' },
    ]);
    expect(named.dialog && canSave(named.dialog)).toBe(false);
    const picked = after([{ type: 'orgPicked', org: 'uat' }], named);
    expect(picked.dialog && canSave(picked.dialog)).toBe(true);
    expect(picked.dialog && requestOf(picked.dialog).body).toMatchObject({
      product: 'salesforce',
      connectorKey: 'uat',
    });
  });

  it('forgets the org when another product is picked', () => {
    const state = after([
      { type: 'addOpened' },
      { type: 'productPicked', product: 'salesforce' },
      { type: 'orgPicked', org: 'uat' },
      { type: 'productPicked', product: 'jira' },
    ]);
    expect(state.dialog?.org).toBe('');
    expect(state.dialog && requestOf(state.dialog).body).not.toHaveProperty('connectorKey');
  });

  it('says which org on its row', () => {
    const sales: Account = { ...desk, id: 'a3', product: 'salesforce', connectorKey: 'uat' };
    expect(accountLine(sales, people, orgs)).toContain('Salesforce UAT · ');
  });
});

describe('an account of SharePoint', () => {
  const intranet: Account = {
    id: 'a3',
    product: 'sharepoint',
    connectorKey: null,
    name: 'Intranet uploader',
    ceiling: 'write',
    subjects: [],
    roleIds: ['Communications'],
    connectedAs: 'svc-intranet@example.com',
  };

  it('is offered with the other products, and sends no org', () => {
    expect(productChoices([]).map((choice) => choice.value)).toContain('sharepoint');
    const { dialog } = after([
      { type: 'addOpened' },
      { type: 'productPicked', product: 'sharepoint' },
      { type: 'nameTyped', name: 'Intranet uploader' },
      { type: 'ceilingPicked', ceiling: 'write' },
    ]);
    expect(dialog && canSave(dialog)).toBe(true);
    expect(dialog && requestOf(dialog).body).toEqual({
      product: 'sharepoint',
      name: 'Intranet uploader',
      ceiling: 'write',
      subjects: [],
      roleIds: [],
    });
  });

  it('warns before a new ceiling signs its service account out, and only then', () => {
    const start = init([desk, intranet]);
    const opened = after([{ type: 'changeOpened', accountId: 'a3' }], start);
    expect(ceilingChangeNote(opened)).toBeNull();
    const lowered = after([{ type: 'ceilingPicked', ceiling: 'read' }], opened);
    expect(ceilingChangeNote(lowered)).toBe(
      'Saving signs out svc-intranet@example.com: sign the service account in again afterwards, so that Microsoft grants it reading alone.'
    );
    expect(
      ceilingChangeNote(after([{ type: 'ceilingPicked', ceiling: 'write' }], lowered))
    ).toBeNull();
  });

  it('says nothing of signing out for another product, or one not signed in yet', () => {
    const jira = after(
      [
        { type: 'changeOpened', accountId: 'a1' },
        { type: 'ceilingPicked', ceiling: 'read' },
      ],
      init([desk, intranet])
    );
    expect(ceilingChangeNote(jira)).toBeNull();
    const signedOut = after(
      [
        { type: 'changeOpened', accountId: 'a3' },
        { type: 'ceilingPicked', ceiling: 'read' },
      ],
      init([{ ...intranet, connectedAs: null }])
    );
    expect(ceilingChangeNote(signedOut)).toBeNull();
  });
});
