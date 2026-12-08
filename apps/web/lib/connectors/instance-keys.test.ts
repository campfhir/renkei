import {
  instanceKey,
  parseInstanceKey,
  productOfKey,
  withProductsAsInstances,
  instanceOn,
  toggledInstances,
  withinInstances,
  withoutInstances,
} from './instance-keys';

describe('a run kept to some servers and orgs', () => {
  it('reaches every one when it names none', () => {
    expect(withinInstances('mirth:prod', undefined)).toBe(true);
  });

  it('reaches only the ones it names', () => {
    expect(withinInstances('mirth:test', ['mirth:test'])).toBe(true);
    expect(withinInstances('mirth:prod', ['mirth:test'])).toBe(false);
  });

  it('leaves a product whole when it names none of its servers', () => {
    expect(withinInstances('salesforce:uat', ['mirth:test'])).toBe(true);
    expect(withinInstances('mirth:prod', [])).toBe(true);
  });

  it('never closes a product, which is not a server', () => {
    expect(withinInstances('jira', ['mirth:test'])).toBe(true);
    expect(withinInstances('mirth', [])).toBe(true);
  });
});

describe('a server as a connector of its own', () => {
  it('its key names the product and the server', () => {
    expect(instanceKey('mirth', 'abc')).toBe('mirth:abc');
    expect(parseInstanceKey('mirth:abc')).toEqual({ product: 'mirth', instanceId: 'abc' });
    expect(productOfKey('admanager:x1')).toBe('admanager');
  });

  it('any other connector’s key is its own product', () => {
    expect(parseInstanceKey('jira')).toBeNull();
    expect(parseInstanceKey('mirth')).toBeNull();
    expect(parseInstanceKey('mirth:')).toBeNull();
    expect(parseInstanceKey('mcp-mirth:abc')).toBeNull();
    expect(productOfKey('jira')).toBe('jira');
  });
});

describe('what someone had added before servers were connectors of their own', () => {
  const servers = {
    mirth: ['prod', 'test'],
    admanager: [],
    salesforce: ['uat'],
    'salesforce-admin': [],
  };

  it('a product reads as every server of it', () => {
    expect(withProductsAsInstances(['jira', 'mirth'], servers)).toEqual([
      'jira',
      'mirth:prod',
      'mirth:test',
    ]);
  });

  it('a server added on its own stays the only one', () => {
    expect(withProductsAsInstances(['mirth:test'], servers)).toEqual(['mirth:test']);
  });

  it('a product with no server registered adds nothing, and nothing is listed twice', () => {
    expect(withProductsAsInstances(['admanager', 'mirth', 'mirth:prod'], servers)).toEqual([
      'mirth:prod',
      'mirth:test',
    ]);
  });

  it('Salesforce reads as each of its orgs, and the admin connector as each of its own', () => {
    expect(withProductsAsInstances(['salesforce', 'salesforce-admin'], servers)).toEqual([
      'salesforce:uat',
    ]);
    expect(parseInstanceKey('salesforce-admin:uat')).toEqual({
      product: 'salesforce-admin',
      instanceId: 'uat',
    });
    expect(parseInstanceKey('salesforce:uat')).toEqual({
      product: 'salesforce',
      instanceId: 'uat',
    });
  });
});

describe('choosing among a product’s servers', () => {
  const all = ['mirth:prod', 'mirth:test'];

  it('has every one on until one is unticked, then only those named', () => {
    expect(instanceOn(['jira'], all, 'mirth:prod')).toBe(true);
    expect(instanceOn(['mirth:test'], all, 'mirth:prod')).toBe(false);
    expect(instanceOn(['mirth:test'], all, 'mirth:test')).toBe(true);
  });

  it('unticking one names the rest, beside whatever else the list holds', () => {
    expect(toggledInstances(['salesforce:uat'], all, 'mirth:prod', false)).toEqual([
      'mirth:test',
      'salesforce:uat',
    ]);
  });

  it('ticking the last one back names none', () => {
    expect(toggledInstances(['mirth:test'], all, 'mirth:prod', true)).toEqual([]);
  });

  it('keeps the last one ticked', () => {
    expect(toggledInstances(['mirth:test'], all, 'mirth:test', false)).toEqual(['mirth:test']);
  });
});

describe('taking servers away from a run without a person', () => {
  const byProduct = { mirth: ['mirth:dev', 'mirth:prod', 'mirth:test'] };

  it('names the rest when none was named, and narrows what was', () => {
    expect(withoutInstances([], byProduct, ['mirth:prod'])).toEqual({
      ok: true,
      named: ['mirth:dev', 'mirth:test'],
    });
    expect(withoutInstances(['mirth:dev', 'mirth:test'], byProduct, ['mirth:dev'])).toEqual({
      ok: true,
      named: ['mirth:test'],
    });
  });

  it('refuses a server it does not know, one already off, and the last one on', () => {
    expect(withoutInstances([], byProduct, ['mirth:nope'])).toEqual({
      ok: false,
      key: 'mirth:nope',
      why: 'unknown',
    });
    expect(withoutInstances(['mirth:test'], byProduct, ['mirth:prod'])).toEqual({
      ok: false,
      key: 'mirth:prod',
      why: 'off',
    });
    expect(withoutInstances(['mirth:test'], byProduct, ['mirth:test'])).toEqual({
      ok: false,
      key: 'mirth:test',
      why: 'last',
    });
  });
});
