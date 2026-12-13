/* eslint-disable @typescript-eslint/consistent-type-assertions */
/**
 * The salesforce_admin_ read tools against a fake org: which tools a
 * connection's capabilities register (none without any), and what each
 * read says of fields, layouts, permission sets, picklists and reports.
 */

jest.mock('@/lib/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
  secure: (value: unknown) => value,
}));
jest.mock('@renkei/provider-grants', () => ({
  SALESFORCE: 'salesforce',
  SALESFORCE_ADMIN: 'salesforce-admin',
  readSalesforceMetadata: (metadata: Record<string, unknown>) => metadata,
}));
jest.mock('@/lib/salesforce-app', () => ({ listSalesforceConnectors: jest.fn() }));
import type { McpServer } from '@modelcontextprotocol/server';
import { authedFetch } from '@renkei/delegate-client';
import { EMPTY_POLICY, type SalesforceOrg } from '@renkei/connector-salesforce';
import type { MCPToolContext } from '../common';
import type { SalesforceAuth } from '../salesforce/salesforce-auth';
import { invalidateDescribe, invalidateOrgDescribes } from '../salesforce/schema';
import { resetApiUsage } from '../salesforce/client';
import { ALL_SALESFORCE_ADMIN_SCOPES } from '@/lib/salesforce-admin-scopes';
import { registerSalesforceAdminTools } from './index';
import { isMissingReportType } from '@/lib/salesforce-admin/plan';

const app = jest.requireMock<{ listSalesforceConnectors: jest.Mock }>('@/lib/salesforce-app');

type ToolResult = { content: { type: string; text?: string }[]; isError?: boolean };
type ToolHandler = (args: Record<string, unknown>) => Promise<ToolResult>;

const UAT = 'https://acme--uat.sandbox.my.salesforce.com';
const V = '/services/data/v68.0';
const DEPLOY = '0Af000000000001AAA';

const org = (key: string, sandbox: boolean): SalesforceOrg => ({
  key,
  name: key.toUpperCase(),
  myDomain: UAT,
  host: new URL(UAT).host,
  sandbox,
  enabled: true,
  clientId: `${key}-client`,
  scopes: ALL_SALESFORCE_ADMIN_SCOPES,
  policy: EMPTY_POLICY,
  disabledTools: [],
});

let connector: SalesforceOrg;

const stubAuth: SalesforceAuth = {
  kind: 'oauth',
  resolve: async () => ({
    auth: authedFetch((url, init) => fetch(url, init), 'salesforce-admin:00D/005'),
    accountId: '00D000000000062EAA/005000000000001AAA',
    orgId: '00D000000000062EAA',
    userId: '005000000000001AAA',
    instanceUrl: UAT,
    username: 'ada@acme.org',
    connector: connector.key,
    connectorName: connector.name,
    sandbox: connector.sandbox,
    policy: EMPTY_POLICY,
  }),
};

const SITE_VISIT = {
  name: 'Site_Visit__c',
  label: 'Site Visit',
  labelPlural: 'Site Visits',
  custom: true,
  fields: [
    { name: 'Id', label: 'Record ID', type: 'id' },
    { name: 'Name', label: 'Visit Number', type: 'string', nameField: true },
    {
      name: 'Stage__c',
      label: 'Stage',
      type: 'picklist',
      custom: true,
      nillable: true,
      picklistValues: [
        { value: 'Draft', label: 'Draft', active: true, defaultValue: true },
        { value: 'Done', label: 'Done', active: true, defaultValue: false },
      ],
    },
    {
      name: 'Region__c',
      label: 'Region',
      type: 'picklist',
      custom: true,
      nillable: true,
      picklistValues: [{ value: 'North', label: 'North', active: true, defaultValue: false }],
    },
    { name: 'Visit_Date__c', label: 'Visit Date', type: 'date', custom: true },
  ],
  childRelationships: [],
  recordTypeInfos: [],
};

let requests: { method: string; path: string; query: string; body: unknown }[];
let checkOnlyAnswer: Record<string, unknown>;
let existingRule: Record<string, unknown> | null;
let layoutMetadata: Record<string, unknown>;
let fieldMetadata: Record<string, Record<string, unknown>>;
let objectRows: Record<string, unknown>[];
let assigned: string[];
/** The field access the set or profile being changed holds now. */
let fieldAccessRows: Record<string, unknown>[];
/** Whether a profile sees the layout. */
let layoutUsed: boolean;
/** Whether the set being changed may open the Sales app. */
let opensApp: boolean;
/** The system permissions the set or profile being changed has on. */
let systemOn: string[];
/** The permission set groups the set being changed belongs to. */
let inGroups: string[];
/** Whether the name resolves to a permission set group's own row. */
let isGroup: boolean;
/** How many field and object grants the org says the set has. */
let grantRows: { fields: number; objects: number };
/** The tabs it shows now. */
let tabRows: Record<string, unknown>[];
/** Fields the org gained after the describe was first read. */
let deployedSince: Record<string, unknown>[];

const ENTITY = '01I000000000001AAA';
const HOME_VISIT = '012000000000001AAA';
const GRANT = '012000000000002AAA';
const GRANT_PROCESS = '019000000000001AAA';
let homeVisitMetadata: Record<string, unknown>;

const LEAD = {
  name: 'Lead',
  label: 'Lead',
  labelPlural: 'Leads',
  fields: [
    { name: 'Id', label: 'Lead ID', type: 'id' },
    {
      name: 'LeadSource',
      label: 'Lead Source',
      type: 'picklist',
      nillable: true,
      picklistValues: [
        { value: 'Web', label: 'Web', active: true, defaultValue: false },
        { value: 'Referral', label: 'Referral', active: true, defaultValue: false },
      ],
    },
  ],
  childRelationships: [],
  recordTypeInfos: [],
};

const OPPORTUNITY = {
  name: 'Opportunity',
  label: 'Opportunity',
  labelPlural: 'Opportunities',
  fields: [
    { name: 'Id', label: 'Opportunity ID', type: 'id' },
    {
      name: 'StageName',
      label: 'Stage',
      type: 'picklist',
      picklistValues: [
        { value: 'Prospecting', label: 'Prospecting', active: true, defaultValue: true },
      ],
    },
  ],
  childRelationships: [],
  recordTypeInfos: [],
};
const LAYOUT_ID = '00h000000000001AAA';
const PROFILE_SET = '0PS000000000009AAA';
const APP = '0H4000000000001AAA';

const VISIT_NOTE = {
  name: 'Visit_Note__c',
  label: 'Visit Note',
  labelPlural: 'Visit Notes',
  custom: true,
  fields: [
    { name: 'Id', label: 'Record ID', type: 'id' },
    { name: 'Name', label: 'Note Number', type: 'string', nameField: true },
    { name: 'Body__c', label: 'Body', type: 'textarea', custom: true },
  ],
  childRelationships: [],
  recordTypeInfos: [],
};

function answer(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/** The body of the request being answered (the last one recorded). */
const lastBody = () => {
  const body = requests.at(-1)?.body;
  return typeof body === 'string' ? body : '';
};

function fakeOrg(method: string, path: string, query: string): Response {
  const q = new URLSearchParams(query).get('q') ?? '';
  if (method === 'GET' && path === `${V}/sobjects`) {
    return answer(200, {
      sobjects: [
        {
          name: 'Site_Visit__c',
          label: 'Site Visit',
          keyPrefix: 'a01',
          custom: true,
          queryable: true,
        },
        { name: 'Contact', label: 'Contact', keyPrefix: '003', queryable: true },
        { name: 'Lead', label: 'Lead', keyPrefix: '00Q', queryable: true },
        { name: 'Opportunity', label: 'Opportunity', keyPrefix: '006', queryable: true },
      ],
    });
  }
  if (method === 'GET' && path === `${V}/sobjects/Lead/describe`) return answer(200, LEAD);
  if (method === 'GET' && path === `${V}/sobjects/Opportunity/describe`)
    return answer(200, OPPORTUNITY);
  if (method === 'GET' && path === `${V}/query` && /FROM RecordType WHERE SobjectType/.test(q)) {
    const rows = /'Site_Visit__c'/.test(q)
      ? [
          {
            Id: HOME_VISIT,
            Name: 'Home Visit',
            DeveloperName: 'Home_Visit',
            IsActive: true,
            BusinessProcessId: null,
          },
        ]
      : /'Opportunity'/.test(q)
        ? [
            {
              Id: GRANT,
              Name: 'Grant',
              DeveloperName: 'Grant',
              IsActive: true,
              BusinessProcessId: GRANT_PROCESS,
            },
          ]
        : [];
    return answer(200, { totalSize: rows.length, done: true, records: rows });
  }
  if (method === 'GET' && path === `${V}/tooling/query` && /FROM RecordType WHERE Id/.test(q)) {
    const home = q.includes(HOME_VISIT);
    return answer(200, {
      totalSize: 1,
      done: true,
      records: [
        home
          ? {
              Id: HOME_VISIT,
              DeveloperName: 'Home_Visit',
              FullName: 'Site_Visit__c.Home_Visit',
              Metadata: homeVisitMetadata,
            }
          : {
              Id: GRANT,
              DeveloperName: 'Grant',
              FullName: 'Opportunity.Grant',
              Metadata: {
                label: 'Grant',
                active: true,
                businessProcess: 'Grants',
                picklistValues: [],
              },
            },
      ],
    });
  }
  if (
    method === 'GET' &&
    path === `${V}/query` &&
    /FROM BusinessProcess WHERE TableEnumOrId/.test(q)
  ) {
    return answer(200, {
      totalSize: 1,
      done: true,
      records: [{ Id: GRANT_PROCESS, Name: 'Grants', IsActive: true }],
    });
  }
  if (
    method === 'GET' &&
    path === `${V}/tooling/query` &&
    /FROM BusinessProcess WHERE Id/.test(q)
  ) {
    return answer(200, {
      totalSize: 1,
      done: true,
      records: [
        {
          Id: GRANT_PROCESS,
          Name: 'Grants',
          FullName: 'Opportunity.Grants',
          Metadata: { isActive: true, values: [{ fullName: 'Prospecting', default: true }] },
        },
      ],
    });
  }
  if (method === 'GET' && path === `${V}/tooling/query` && /FROM GlobalValueSet/.test(q)) {
    return answer(200, {
      totalSize: 1,
      done: true,
      records: [
        {
          Id: '0Nt000000000001AAA',
          DeveloperName: 'Regions',
          MasterLabel: 'Regions',
          NamespacePrefix: null,
          Metadata: {
            masterLabel: 'Regions',
            sorted: false,
            customValue: [{ fullName: 'North', default: false, label: 'North' }],
            urls: null,
          },
        },
      ],
    });
  }
  if (
    method === 'GET' &&
    path === `${V}/tooling/query` &&
    /FROM MetadataComponentDependency/.test(q)
  ) {
    return answer(200, {
      totalSize: 2,
      done: true,
      records: [
        { MetadataComponentName: 'Site_Visit__c.Region__c', MetadataComponentType: 'CustomField' },
        { MetadataComponentName: 'Account.Region__c', MetadataComponentType: 'CustomField' },
      ],
    });
  }
  if (method === 'GET' && path === `${V}/query` && /FROM OpportunityStage/.test(q)) {
    return answer(200, {
      totalSize: 2,
      done: true,
      records: [
        {
          ApiName: 'Prospecting',
          MasterLabel: 'Prospecting',
          IsActive: true,
          IsClosed: false,
          IsWon: false,
          ForecastCategoryName: 'Pipeline',
          DefaultProbability: 10,
        },
        {
          ApiName: 'Old Stage',
          MasterLabel: 'Old Stage',
          IsActive: false,
          IsClosed: false,
          IsWon: false,
          ForecastCategoryName: 'Best Case',
          DefaultProbability: 50,
        },
      ],
    });
  }
  if (method === 'GET' && path === `${V}/tooling/query` && /FROM Profile WHERE Name/.test(q)) {
    return answer(200, {
      totalSize: 1,
      done: true,
      records: [{ Id: '00e000000000001AAA', Name: 'Standard User', FullName: 'Standard' }],
    });
  }
  if (method === 'GET' && path === `${V}/sobjects/Site_Visit__c/describe`)
    return answer(200, {
      ...SITE_VISIT,
      fields: [...SITE_VISIT.fields, ...deployedSince],
      childRelationships: [
        { relationshipName: 'Visit_Notes__r', childSObject: 'Visit_Note__c', field: 'Visit__c' },
      ],
    });
  if (method === 'GET' && path === `${V}/sobjects/Visit_Note__c/describe`)
    return answer(200, VISIT_NOTE);
  if (method === 'GET' && path === `${V}/analytics/reportTypes`) {
    return answer(200, [
      {
        label: 'Opportunities',
        reportTypes: [{ label: 'Opportunities', type: 'Opportunity' }],
      },
      {
        label: 'Other Reports',
        reportTypes: [{ label: 'Site Visits', type: 'Site_Visits__c' }],
      },
    ]);
  }
  if (method === 'GET' && path === `${V}/analytics/reportTypes/Opportunity`) {
    return answer(200, {
      reportMetadata: { reportType: { type: 'Opportunity', label: 'Opportunities' } },
      reportTypeMetadata: {
        scopeInfo: {
          defaultValue: 'user',
          values: [
            { value: 'user', label: 'My opportunities' },
            { value: 'organization', label: 'All opportunities' },
          ],
        },
        categories: [
          {
            label: 'Opportunity Information',
            columns: {
              OPPORTUNITY_NAME: { label: 'Opportunity Name', dataType: 'string' },
              AMOUNT: { label: 'Amount', dataType: 'currency' },
              STAGE_NAME: { label: 'Stage', dataType: 'picklist' },
              CLOSE_DATE: { label: 'Close Date', dataType: 'date' },
            },
          },
        ],
      },
    });
  }
  if (method === 'GET' && path === `${V}/analytics/reportTypes/Site_Visits__c`) {
    return answer(200, {
      reportMetadata: { reportType: { type: 'Site_Visits__c', label: 'Site Visits' } },
      reportTypeMetadata: {
        categories: [
          {
            label: 'Site Visits',
            columns: {
              'Site_Visit__c.Name': { label: 'Visit Number', dataType: 'string' },
              'Site_Visit__c.Owner.Email': { label: 'Owner: Email', dataType: 'email' },
              'Site_Visit__c.Owner.Name': { label: 'Owner: Full Name', dataType: 'string' },
            },
          },
          {
            label: 'Visit Notes',
            // A joined table's columns go by its object, not the join path.
            columns: {
              'Visit_Note__c.Body__c': { label: 'Body', dataType: 'textarea' },
            },
          },
        ],
      },
    });
  }
  if (method === 'GET' && path === `${V}/query` && /FROM Folder WHERE Type = 'Report'/.test(q)) {
    const all = [
      {
        Id: '00l000000000001AAA',
        Name: 'Program Reports',
        DeveloperName: 'Program_Reports',
        AccessType: 'Public',
      },
    ];
    const match = /DeveloperName = '([^']*)' OR Name = '([^']*)'/.exec(q);
    const rows = match
      ? all.filter((f) => f.DeveloperName === match[1] || f.Name === match[2])
      : all;
    return answer(200, { totalSize: rows.length, done: true, records: rows });
  }
  if (method === 'GET' && path === `${V}/query` && /FROM Report WHERE DeveloperName/.test(q)) {
    const rows = /'(Pipeline|Open Pipeline)'/.test(q)
      ? [
          {
            Id: '00O000000000001AAA',
            Name: 'Open Pipeline',
            DeveloperName: 'Pipeline',
            OwnerId: '00l000000000001AAA',
          },
        ]
      : [];
    return answer(200, { totalSize: rows.length, done: true, records: rows });
  }
  if (method === 'GET' && path === `${V}/query` && /FROM Report WHERE OwnerId/.test(q)) {
    const rows = /DeveloperName = 'Pipeline'/.test(q) ? [{ Id: '00O000000000001AAA' }] : [];
    return answer(200, { totalSize: rows.length, done: true, records: rows });
  }
  if (method === 'GET' && path === `${V}/query` && /FROM FieldDefinition/.test(q)) {
    // Every field, including one the person's field-level access hides from the describe.
    // A query for one field answers with that field, or nothing.
    const one = /AND QualifiedApiName = '([^']+)'/.exec(q)?.[1];
    const records = ['Id', 'Name', 'Stage__c', 'Visit_Date__c', 'Hidden_Score__c']
      .filter((n) => !one || n === one)
      .map((n) => ({ QualifiedApiName: n, IsNillable: n.endsWith('__c'), DataType: 'Text' }));
    return answer(200, { totalSize: records.length, done: true, records });
  }
  if (method === 'GET' && path === `${V}/query` && /FROM EntityDefinition/.test(q)) {
    const known = /'(Site_Visit__c|Contact)'/.exec(q);
    return answer(200, {
      totalSize: known ? 1 : 0,
      done: true,
      records: known ? [{ QualifiedApiName: known[1], DurableId: ENTITY }] : [],
    });
  }
  if (
    method === 'GET' &&
    path === `${V}/tooling/query` &&
    /FROM Layout WHERE TableEnumOrId/.test(q)
  ) {
    return answer(200, {
      totalSize: 1,
      done: true,
      records: [{ Id: LAYOUT_ID, Name: 'Site Visit Layout' }],
    });
  }
  if (method === 'GET' && path === `${V}/tooling/query` && /FROM Layout WHERE Id/.test(q)) {
    return answer(200, {
      totalSize: 1,
      done: true,
      records: [
        {
          Id: LAYOUT_ID,
          Name: 'Site Visit Layout',
          FullName: 'Site_Visit__c-Site Visit Layout',
          Metadata: layoutMetadata,
        },
      ],
    });
  }
  if (method === 'GET' && path === `${V}/tooling/query` && /FROM ProfileLayout/.test(q)) {
    return answer(200, {
      totalSize: layoutUsed ? 1 : 0,
      done: true,
      records: layoutUsed
        ? [{ LayoutId: LAYOUT_ID, Profile: { Name: 'Standard User' }, RecordType: null }]
        : [],
    });
  }
  if (method === 'GET' && path === `${V}/tooling/query` && /FROM CustomField/.test(q)) {
    // SOQL compares names without regard to case; no name asked for is every field.
    const asked = /DeveloperName = '([^']+)'/.exec(q)?.[1];
    const rows = Object.entries(fieldMetadata)
      .filter(([name]) => !asked || name.toLowerCase() === `${asked}__c`.toLowerCase())
      .map(([name, metadata]) => ({
        Id: '00N000000000001AAA',
        DeveloperName: name.replace(/__c$/, ''),
        FullName: `Site_Visit__c.${name}`,
        Metadata: metadata,
      }));
    return answer(200, { totalSize: rows.length, done: true, records: rows });
  }
  if (
    method === 'GET' &&
    path === `${V}/query` &&
    /COUNT\(Id\) n FROM (FieldPermissions|ObjectPermissions)/.test(q)
  ) {
    // The org's own count of what the set grants.
    const fields = /FROM FieldPermissions/.test(q);
    return answer(200, {
      totalSize: 1,
      done: true,
      records: [{ n: fields ? grantRows.fields : grantRows.objects }],
    });
  }
  if (method === 'GET' && path === `${V}/query` && /FROM ObjectPermissions/.test(q)) {
    return answer(200, { totalSize: objectRows.length, done: true, records: objectRows });
  }
  if (method === 'GET' && path === `${V}/query` && /FROM FieldPermissions/.test(q)) {
    return answer(200, {
      totalSize: fieldAccessRows.length,
      done: true,
      records: fieldAccessRows,
    });
  }
  if (method === 'GET' && path === `${V}/query` && /FROM PermissionSetTabSetting/.test(q)) {
    return answer(200, { totalSize: tabRows.length, done: true, records: tabRows });
  }
  if (method === 'GET' && path === `${V}/sobjects/PermissionSet/describe`) {
    return answer(200, {
      name: 'PermissionSet',
      label: 'Permission Set',
      fields: [
        { name: 'Id', label: 'ID', type: 'id' },
        { name: 'PermissionsViewSetup', label: 'View Setup and Configuration', type: 'boolean' },
        { name: 'PermissionsManageUsers', label: 'Manage Users', type: 'boolean' },
        { name: 'PermissionsModifyAllData', label: 'Modify All Data', type: 'boolean' },
      ],
    });
  }
  if (method === 'GET' && path === `${V}/query` && /FROM UserLicense/.test(q)) {
    const known = /'Salesforce'/.test(q);
    return answer(200, {
      totalSize: known ? 1 : 0,
      done: true,
      records: known ? [{ Name: 'Salesforce' }] : [],
    });
  }
  if (
    method === 'GET' &&
    path === `${V}/query` &&
    /FROM Profile WHERE Name = '/.test(q) &&
    !/'Standard User'/.test(q)
  ) {
    return answer(200, { totalSize: 0, done: true, records: [] });
  }
  if (method === 'GET' && path === `${V}/query` && /FROM Profile( |$)/.test(q)) {
    return answer(200, {
      totalSize: 1,
      done: true,
      records: [
        { Id: '00e000000000001AAA', Name: 'Standard User', UserLicense: { Name: 'Salesforce' } },
      ],
    });
  }
  if (method === 'GET' && path === `${V}/query` && /FROM User WHERE (ProfileId|IsActive)/.test(q)) {
    const grouped = /GROUP BY ProfileId/.test(q);
    return answer(200, {
      totalSize: 1,
      done: true,
      records: grouped
        ? [{ ProfileId: '00e000000000001AAA', n: 4 }]
        : [{ Name: 'Grace Hopper', Username: 'grace@acme.org' }],
    });
  }
  if (
    method === 'GET' &&
    path === `${V}/query` &&
    /FROM PermissionSet WHERE IsOwnedByProfile = true/.test(q)
  ) {
    // A profile's own permission set, which its access hangs from.
    const known = /Profile\.Name = 'Standard User'/.test(q);
    return answer(200, {
      totalSize: known ? 1 : 0,
      done: true,
      records: known
        ? [{ Id: PROFILE_SET, ProfileId: '00e000000000001AAA', Profile: { Name: 'Standard User' } }]
        : [],
    });
  }
  if (method === 'GET' && path === `${V}/query` && /FROM PermissionSetGroup( |$)/.test(q)) {
    return answer(200, {
      totalSize: 1,
      done: true,
      records: [
        {
          Id: '0PG000000000001AAA',
          DeveloperName: 'PACE_Staff',
          MasterLabel: 'PACE Staff',
          Status: 'Updated',
        },
      ],
    });
  }
  if (
    method === 'GET' &&
    path === `${V}/query` &&
    /FROM PermissionSetGroupComponent WHERE PermissionSetGroupId/.test(q)
  ) {
    // The sets a group is made of.
    return answer(200, {
      totalSize: 2,
      done: true,
      records: [
        { PermissionSet: { Name: 'ActionPlans', Label: 'Action Plans', Type: 'Standard' } },
        { PermissionSet: { Name: 'Visit_Objects', Label: 'Visit Objects', Type: 'Regular' } },
      ],
    });
  }
  if (method === 'GET' && path === `${V}/query` && /FROM PermissionSetGroupComponent/.test(q)) {
    return answer(200, {
      totalSize: inGroups.length,
      done: true,
      records: inGroups.map((label) => ({ PermissionSetGroup: { MasterLabel: label } })),
    });
  }
  if (
    method === 'GET' &&
    path === `${V}/query` &&
    /COUNT\(Id\) n FROM PermissionSetAssignment WHERE PermissionSetId/.test(q)
  ) {
    return answer(200, { totalSize: 1, done: true, records: [{ n: assigned.length }] });
  }
  if (method === 'GET' && path === `${V}/query` && /FROM AppDefinition/.test(q)) {
    const known = /'(Sales|0H4000000000001AAA)'/.test(q);
    return answer(200, {
      totalSize: known ? 1 : 0,
      done: true,
      records: known ? [{ DurableId: APP, DeveloperName: 'Sales', Label: 'Sales' }] : [],
    });
  }
  if (method === 'GET' && path === `${V}/query` && /FROM SetupEntityAccess/.test(q)) {
    return answer(200, {
      totalSize: opensApp ? 1 : 0,
      done: true,
      records: opensApp ? [{ SetupEntityId: APP }] : [],
    });
  }
  if (method === 'GET' && path === `${V}/query` && /FROM PermissionSetAssignment/.test(q)) {
    return answer(200, {
      totalSize: assigned.length,
      done: true,
      records: assigned.map((id) => ({ AssigneeId: id })),
    });
  }
  if (method === 'GET' && path === `${V}/query` && /FROM User /.test(q)) {
    const people = [
      {
        Id: '005000000000002AAA',
        Name: 'Grace Hopper',
        Username: 'grace@acme.org',
        IsActive: true,
      },
      { Id: '005000000000003AAA', Name: 'Alan Turing', Username: 'alan@acme.org', IsActive: true },
    ].filter((p) => q.includes(`'${p.Username}'`) || q.includes(`'${p.Name}'`));
    return answer(200, { totalSize: people.length, done: true, records: people });
  }
  if (method === 'GET' && path === `${V}/query` && /FROM PermissionSet WHERE Label/.test(q)) {
    // A new set's name: nothing takes it.
    return answer(200, { totalSize: 0, done: true, records: [] });
  }
  if (
    method === 'GET' &&
    path === `${V}/query` &&
    /FROM PermissionSet WHERE Name = 'Site_Visit/.test(q)
  ) {
    return answer(200, { totalSize: 0, done: true, records: [] });
  }
  if (method === 'GET' && path === `${V}/query` && /FROM PermissionSet/.test(q)) {
    return answer(200, {
      totalSize: 1,
      done: true,
      records: [
        {
          Id: '0PS000000000001AAA',
          Name: 'Program_Staff',
          Label: 'Program Staff',
          ...(isGroup ? { Type: 'Group', PermissionSetGroupId: '0PG000000000001AAA' } : {}),
          // The system permissions it has on, for a query that asks for them.
          ...Object.fromEntries(systemOn.map((field) => [field, true])),
        },
      ],
    });
  }
  if (method === 'GET' && path === `${V}/tooling/query` && /FROM ValidationRule/.test(q)) {
    return answer(200, {
      totalSize: existingRule ? 1 : 0,
      done: true,
      records: existingRule ? [existingRule] : [],
    });
  }
  if (method === 'POST' && path === `${V}/metadata/deployRequest`) {
    return answer(201, {
      id: DEPLOY,
      deployResult: { id: DEPLOY, done: false, status: 'Pending' },
    });
  }
  if (method === 'GET' && path === `${V}/metadata/deployRequest/${DEPLOY}`) {
    return answer(200, { id: DEPLOY, deployResult: { id: DEPLOY, ...checkOnlyAnswer } });
  }
  // readMetadata, through the delegate's SOAP envelope (here, straight to the org).
  if (method === 'POST' && path === '/services/Soap/m/68.0') {
    const known = /<fullNames>Site_Visits<\/fullNames>/.test(lastBody());
    const record = /<type>Report<\/type><fullNames>Program_Reports\/Pipeline<\/fullNames>/.test(
      lastBody()
    )
      ? '<records xsi:type="Report"><fullName>Program_Reports/Pipeline</fullName><chart><chartType>HorizontalBar</chartType></chart><columns><field>OPPORTUNITY_NAME</field></columns><columns><aggregateTypes>Sum</aggregateTypes><field>AMOUNT</field></columns><filter><criteriaItems><column>STAGE_NAME</column><columnToColumn>false</columnToColumn><isUnlocked>true</isUnlocked><operator>notEqual</operator><value>Closed Lost</value></criteriaItems></filter><format>Tabular</format><name>Open Pipeline</name><reportType>Opportunity</reportType><scope>organization</scope><showDetails>true</showDetails><timeFrameFilter><dateColumn>CLOSE_DATE</dateColumn><interval>INTERVAL_CUSTOM</interval><startDate>2025-11-11</startDate></timeFrameFilter></records>'
      : /<type>Profile<\/type><fullNames>Standard<\/fullNames>/.test(lastBody())
        ? '<records xsi:type="Profile"><fullName>Standard</fullName><custom>false</custom><loginHours><mondayEnd>1080</mondayEnd><mondayStart>480</mondayStart></loginHours><loginIpRanges><description>Office</description><endAddress>203.0.113.255</endAddress><startAddress>203.0.113.0</startAddress></loginIpRanges><objectPermissions><allowRead>true</allowRead><object>Site_Visit__c</object></objectPermissions><userLicense>Salesforce</userLicense></records>'
        : /<type>PermissionSet<\/type><fullNames>Program_Staff<\/fullNames>/.test(lastBody())
          ? '<records xsi:type="PermissionSet"><fullName>Program_Staff</fullName><hasActivationRequired>false</hasActivationRequired><label>Program Staff</label><objectPermissions><allowCreate>false</allowCreate><allowRead>true</allowRead><object>Site_Visit__c</object></objectPermissions><recordTypeVisibilities><recordType>Opportunity.Grant</recordType><visible>true</visible></recordTypeVisibilities><userPermissions><enabled>true</enabled><name>ViewSetup</name></userPermissions></records>'
          : known
            ? `<records xsi:type="ReportType"><fullName>Site_Visits</fullName><baseObject>Site_Visit__c</baseObject><category>other</category><deployed>true</deployed><description>Visits</description><label>Site Visits</label><sections><columns><checkedByDefault>true</checkedByDefault><field>Name</field><table>Site_Visit__c</table></columns><columns><checkedByDefault>false</checkedByDefault><displayNameOverride>Visit Stage</displayNameOverride><field>Stage__c</field><table>Site_Visit__c</table></columns><columns><checkedByDefault>false</checkedByDefault><field>Owner</field><table>Site_Visit__c</table></columns><masterLabel>Visits</masterLabel></sections><join><outerJoin>false</outerJoin><relationship>Visit_Notes__r</relationship></join><sections><columns><checkedByDefault>true</checkedByDefault><field>Body__c</field><table>Site_Visit__c.Visit_Notes__r</table></columns><masterLabel>Visit Notes</masterLabel></sections></records>`
            : '<records xsi:nil="true"/>';
    return new Response(
      `<?xml version="1.0"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns="http://soap.sforce.com/2006/04/metadata" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><soapenv:Body><readMetadataResponse><result>${record}</result></readMetadataResponse></soapenv:Body></soapenv:Envelope>`,
      { status: 200, headers: { 'content-type': 'text/xml' } }
    );
  }
  // A name that names no report type: Salesforce answers 400, not 404.
  if (method === 'GET' && path.startsWith(`${V}/analytics/reportTypes/`)) {
    const type = decodeURIComponent(path.slice(`${V}/analytics/reportTypes/`.length));
    return answer(400, [
      {
        errorCode: 'BAD_REQUEST',
        message: `Specify a valid report type. ${type} is not a report type.`,
      },
    ]);
  }
  return answer(404, [{ errorCode: 'NOT_FOUND', message: `no stub for ${method} ${path}` }]);
}

const fetchSpy = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(
    typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
  );
  const method = init?.method ?? 'GET';
  requests.push({ method, path: url.pathname, query: url.search.slice(1), body: init?.body });
  expect(url.origin).toBe(UAT);
  return fakeOrg(method, url.pathname, url.search.slice(1));
});

async function tools(scopes: string[] | null = ALL_SALESFORCE_ADMIN_SCOPES, roles?: string[]) {
  const handlers = new Map<string, ToolHandler>();
  const server = {
    registerTool: (name: string, _config: unknown, handler: ToolHandler) => {
      handlers.set(name, handler);
    },
  } as unknown as McpServer;
  registerSalesforceAdminTools(
    server,
    {
      subject: 'subject-1',
      origin: 'https://renkei.example',
      db: {},
      salesforceAdminScopes: scopes ?? undefined,
      ...(roles ? { roles } : {}),
    } as unknown as MCPToolContext,
    stubAuth
  );
  return handlers;
}

async function call(
  name: string,
  args: Record<string, unknown>,
  roles?: string[]
): Promise<ToolResult> {
  const handler = (await tools(ALL_SALESFORCE_ADMIN_SCOPES, roles)).get(name);
  if (!handler) throw new Error(`${name} is not registered`);
  return handler(args);
}

const text = (result: ToolResult) => result.content[0]?.text ?? '';

beforeEach(() => {
  jest.clearAllMocks();
  requests = [];
  existingRule = null;
  objectRows = [];
  assigned = [];
  fieldAccessRows = [];
  layoutUsed = true;
  opensApp = false;
  systemOn = [];
  inGroups = [];
  isGroup = false;
  grantRows = { fields: 0, objects: 1 };
  tabRows = [];
  deployedSince = [];
  layoutMetadata = {
    layoutSections: [
      {
        label: 'Information',
        style: 'TwoColumnsTopToBottom',
        layoutColumns: [
          { layoutItems: [{ behavior: 'Required', field: 'Name' }] },
          { layoutItems: [{ behavior: 'Edit', field: 'Stage__c' }] },
        ],
      },
      { label: 'System Information', layoutColumns: [{ layoutItems: [] }] },
    ],
    showHighlightsPanel: true,
    urls: null,
  };
  homeVisitMetadata = {
    label: 'Home Visit',
    active: true,
    picklistValues: [
      {
        picklist: 'Stage__c',
        values: [
          { fullName: 'Draft', default: true },
          { fullName: 'Done', default: false },
        ],
      },
    ],
    urls: null,
  };
  fieldMetadata = {
    Region__c: {
      label: 'Region',
      type: 'Picklist',
      valueSet: { restricted: true, valueSetName: 'Regions' },
    },
    Visit_Date__c: { label: 'Visit Date', type: 'Date', required: false, inlineHelpText: null },
    Stage__c: {
      label: 'Stage',
      type: 'Picklist',
      valueSet: {
        restricted: true,
        valueSetName: null,
        valueSetDefinition: {
          sorted: false,
          value: [
            { fullName: 'Draft', default: true, label: 'Draft' },
            { fullName: 'Done', default: false, label: 'Done' },
          ],
        },
      },
    },
  };
  connector = org('uat', true);
  checkOnlyAnswer = { done: true, success: true, status: 'Succeeded', checkOnly: true };
  app.listSalesforceConnectors.mockImplementation(async () => [connector]);
  resetApiUsage();
  invalidateDescribe();
  global.fetch = fetchSpy as unknown as typeof fetch;
});

describe('a field deployed since the describe was read', () => {
  it('shows in the next describe once a deploy in that org says the schema moved', async () => {
    await call('salesforce_admin_describe_object', { object: 'Site_Visit__c' });
    deployedSince = [
      { name: 'Years_Enrolled__c', label: 'Years Enrolled', type: 'double', custom: true },
    ];
    const stale = await call('salesforce_admin_describe_object', { object: 'Site_Visit__c' });
    expect(text(stale)).not.toContain('Years_Enrolled__c');
    invalidateOrgDescribes('another-org');
    const access = await stubAuth.resolve();
    if (typeof access === 'string') throw new Error(access);
    invalidateOrgDescribes(access.orgId);
    const fresh = await call('salesforce_admin_describe_object', { object: 'Site_Visit__c' });
    expect(text(fresh)).toContain('Years_Enrolled__c');
  });
});

describe('salesforce_admin_get_layout', () => {
  it('lists the layouts with who uses them, and reads one by section', async () => {
    const list = await call('salesforce_admin_get_layout', { object: 'Site_Visit__c' });
    expect(text(list)).toContain('• Site Visit Layout\n  Used by: Standard User');
    const one = await call('salesforce_admin_get_layout', {
      object: 'Site_Visit__c',
      layout: 'site visit layout',
    });
    expect(text(one)).toContain('1. Information — 2 columns');
    expect(text(one)).toContain('Column 2: Stage__c');
    expect(text(one)).toContain('2. System Information — 1 column\n   Column 1: (empty)');
  });
});

describe('salesforce_admin_get_layout, beyond the fields', () => {
  it('marks a field required on the layout, and lists the related lists', async () => {
    layoutMetadata.relatedLists = [{ fields: ['FULL_NAME'], relatedList: 'RelatedContactList' }];
    const result = await call('salesforce_admin_get_layout', {
      object: 'Site_Visit__c',
      layout: 'Site Visit Layout',
    });
    expect(text(result)).toContain('Column 1: Name (required)');
    expect(text(result)).toContain('• RelatedContactList — FULL_NAME');
  });
});

describe('salesforce_admin_list_permission_sets, for profiles', () => {
  it('lists the org’s profiles with how many people are on each', async () => {
    const result = await call('salesforce_admin_list_permission_sets', { profiles: true });
    expect(text(result)).toBe('• Standard User — 4 active people, Salesforce licence');
  });

  it('reads what a profile grants — records, fields on an object, tabs — and who is on it', async () => {
    objectRows = [{ SobjectType: 'Site_Visit__c', PermissionsRead: true, PermissionsEdit: true }];
    fieldAccessRows = [
      { Field: 'Site_Visit__c.Stage__c', PermissionsRead: true, PermissionsEdit: true },
    ];
    tabRows = [{ Name: 'Site_Visit__c', Visibility: 'DefaultOn' }];
    const result = await call('salesforce_admin_list_permission_sets', {
      profile: 'Standard User',
      object: 'Site_Visit__c',
    });
    expect(result.isError).toBeUndefined();
    expect(text(result)).toContain('Profile Standard User');
    expect(text(result)).toContain('• Site_Visit__c: read, edit');
    expect(text(result)).toContain('• Site_Visit__c.Stage__c: read and edit');
    expect(text(result)).toContain('• Grace Hopper (grace@acme.org)');
    // Its access is read from the profile's own permission set.
    expect(
      requests.some((r) => decodeURIComponent(r.query).includes(`ParentId = '${PROFILE_SET}'`))
    ).toBe(true);
  });
});

describe('salesforce_admin_list_permission_sets, with security', () => {
  it('lists a profile’s system permissions, login hours and IP ranges', async () => {
    systemOn = ['PermissionsViewSetup'];
    const result = await call('salesforce_admin_list_permission_sets', {
      profile: 'Standard User',
      security: true,
    });
    expect(text(result)).toContain('System permissions:\n• View Setup and Configuration');
    expect(text(result)).toContain('Login hours: Mon 08:00–18:00');
    expect(text(result)).toContain('• 203.0.113.0–203.0.113.255 (Office)');
  });
});

describe('a permission set in a permission set group', () => {
  beforeEach(() => {
    inGroups = ['PACE Staff'];
  });

  it('is named with its groups when the set is read', async () => {
    const result = await call('salesforce_admin_list_permission_sets', {
      permissionSet: 'Program Staff',
    });
    expect(text(result)).toContain('In the permission set group: PACE Staff');
  });
});

describe('a permission set group, named where a permission set is asked for', () => {
  beforeEach(() => {
    // The group's own row: what it grants in total, which Salesforce derives.
    isGroup = true;
  });

  it('is refused when read as a permission set too, pointing at the tool that reads groups', async () => {
    const result = await call('salesforce_admin_list_permission_sets', {
      permissionSet: 'Program Staff',
    });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('is a permission set group');
    expect(text(result)).toContain('salesforce_admin_list_permission_set_groups reads the group');
  });
});

describe('salesforce_admin_list_permission_set_groups', () => {
  it('lists the groups, apart from the permission sets', async () => {
    const groups = await call('salesforce_admin_list_permission_set_groups', {});
    expect(text(groups)).toContain('• PACE Staff (PACE_Staff)');
    const sets = await call('salesforce_admin_list_permission_sets', {});
    expect(text(sets)).not.toContain('PACE Staff');
  });

  it('reads one: the sets that can be changed, the ones that cannot, its total and who has it', async () => {
    objectRows = [{ SobjectType: 'Site_Visit__c', PermissionsRead: true, PermissionsEdit: true }];
    const result = await call('salesforce_admin_list_permission_set_groups', {
      group: 'PACE Staff',
    });
    expect(result.isError).toBeUndefined();
    const lines = text(result).split('\n');
    expect(lines[0]).toBe('Permission set group PACE Staff (PACE_Staff)');
    // The org's own set first, the licence's apart.
    expect(lines.indexOf('• Visit Objects (Visit_Objects)')).toBeLessThan(
      lines.indexOf('• Action Plans (ActionPlans)')
    );
    expect(text(result)).toContain('from a Salesforce licence or a package (not changeable)');
    expect(text(result)).toContain('• Site_Visit__c: read, edit');
    expect(text(result)).toContain('Who has the group:');
  });
});

describe('picklists beyond a field’s own values', () => {
  it('reads a picklist’s values and what each record type offers', async () => {
    const result = await call('salesforce_admin_get_picklist', {
      object: 'Site_Visit__c',
      field: 'Stage__c',
    });
    expect(text(result)).toContain('Site_Visit__c.Stage__c has its own values.');
    expect(text(result)).toContain('• Draft (default)');
    expect(text(result)).toContain('• Home Visit (Home_Visit): Draft (default), Done');
  });
});

describe('report reads', () => {
  it('lists report types, one type’s columns and scopes, and the folders', async () => {
    const list = await call('salesforce_admin_list_report_types', { search: 'visit' });
    expect(text(list)).toBe('Other Reports:\n  Site Visits — Site_Visits__c');
    const one = await call('salesforce_admin_list_report_types', { type: 'Opportunity' });
    expect(text(one)).toContain('AMOUNT — Amount (currency)');
    expect(text(one)).toContain('organization — All opportunities');
    const folders = await call('salesforce_admin_list_report_folders', {});
    expect(text(folders)).toBe('Program Reports — Program_Reports (Public)');
  });
});

describe('isMissingReportType', () => {
  it('reads a 404 and Salesforce’s 400 "not a report type" as absent, and nothing else', () => {
    const failed = (status: number, errorCode: string, message: string) => ({
      ok: false as const,
      status,
      error: message,
      errors: [{ errorCode, message, fields: [] }],
    });
    expect(
      isMissingReportType(
        failed(
          400,
          'BAD_REQUEST',
          'Specify a valid report type. Accounts_with_Referrals__c is not a report type.'
        )
      )
    ).toBe(true);
    expect(isMissingReportType(failed(404, 'NOT_FOUND', 'Not found'))).toBe(true);
    expect(isMissingReportType(failed(400, 'BAD_REQUEST', 'Something else went wrong'))).toBe(
      false
    );
    expect(isMissingReportType(failed(403, 'INSUFFICIENT_ACCESS', 'No access'))).toBe(false);
    expect(isMissingReportType({ ok: true, status: 200, body: {} })).toBe(false);
  });
});
