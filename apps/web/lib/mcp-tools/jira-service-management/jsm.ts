/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/consistent-type-assertions */

import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';
import type { MCPToolContext } from '../common';
import { actMeta } from '@renkei/tool-outcomes';
import { JiraApiError, issueUrl, requestUrl, withPresentationHint, callerFields } from '../common';
import { logger } from '@/lib/logger';
import {
  APP_ONLY_META,
  ISSUE_PREVIEW_URI,
  RESULTS_LIST_URI,
  confirmGuard,
  previewToolMeta,
  newPreviewId,
} from '../widgets';
import { serviceDeskScopes, describeJsmAuthFailure, type JsmAuth } from './jsm-auth';
import {
  describeComponents,
  fieldOptionsOf,
  loadProjectComponents,
  loadRequestTypeComponents,
  loadRequestTypeForm,
  matchComponents,
  resolveRequestType,
  resolveServiceDesk,
} from './components';
import {
  describeForm,
  describeMissing,
  formCardRows,
  formFieldOf,
  isFilled,
  missingRequired,
  shapeFormValue,
} from './request-form';
import { previewUserLabel } from '../jira/user-label';
import { resolveUserId } from '../jira/resolve-user';
import { collectExtraFields, extraFieldSchema } from '../jira/write';
import { writeWithFieldFallback } from '../jira/field-write';
import { markdownToAdf } from '../jira/markdown';

/**
 * why: the servicedeskapi has no way to express the post-create edit below
 * (assignee, and priority when the request form cannot carry it), so the JSM
 * app carries one Jira-API write scope, as it does read:project.component:jira.
 * A grant minted before it was added gets a denial that names the fix.
 */
const ISSUE_EDIT_WRITE = 'write:issue:jira';

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function errText(value: string) {
  return { content: [{ type: 'text' as const, text: value }], isError: true };
}

export async function registerJsmTools(
  server: McpServer,
  context: MCPToolContext,
  auth: JsmAuth
): Promise<void> {
  server.registerTool(
    'jsm_list_service_desks',
    {
      title: 'JSM · Read — List Jira Service Management service desks',
      description:
        'List all Jira Service Management service desks. Call this before jira_create_issue ' +
        "whenever you're not already sure a target project is a plain project rather than a " +
        "service desk — cross-reference the project key against this list's `key` field.",
      annotations: { readOnlyHint: true },
      inputSchema: z.object({
        maxResults: z.number().describe('Maximum results (1-100, default 25)').optional(),
      }),
    },
    async (args: Record<string, any>) => {
      logger.debug('{caller} called jsm_list_service_desks', {
        component: 'mcp/tool',
        ...callerFields(context),
        tool: 'jsm_list_service_desks',
      });
      try {
        const maxResults = Math.min(args.maxResults || 25, 100);

        const response = await auth.fetch(
          serviceDeskScopes('jsm_list_service_desks', true),
          `/rest/servicedeskapi/servicedesk?limit=${maxResults}`
        );
        if (!response.ok) return errText(await describeJsmAuthFailure(response));

        const data = (await response.json()) as any;
        const desks = (data.values || []).map((desk: any) => ({
          id: desk.id,
          name: desk.projectName,
          key: desk.projectKey,
        }));

        const lines = [
          `Found ${data.size ?? 0} service desks (showing ${desks.length}):`,
          ...desks.map((d: any) => `• ${d.name} (${d.key}) — serviceDeskId: ${d.id}`),
        ];
        const text = lines.join('\n');

        return {
          content: [
            {
              type: 'text' as const,
              text:
                desks.length === 0
                  ? text
                  : withPresentationHint(
                      text,
                      'a table (Service desk, Project key, id) usually scans faster than this flat list.'
                    ),
            },
          ],
        };
      } catch (error) {
        return {
          content: [
            { type: 'text' as const, text: error instanceof Error ? error.message : String(error) },
          ],
          isError: true,
        };
      }
    }
  );

  server.registerTool(
    'jsm_list_request_types',
    {
      title: 'JSM · Read — List all request types for a service desk',
      description: 'List request types available on a service desk.',
      annotations: { readOnlyHint: true },
      inputSchema: z.object({
        serviceDeskId: z.string().describe('Service desk ID'),
      }),
    },
    async (args: Record<string, any>) => {
      logger.debug('{caller} called jsm_list_request_types', {
        component: 'mcp/tool',
        ...callerFields(context),
        tool: 'jsm_list_request_types',
      });
      try {
        const { serviceDeskId } = args;

        if (!serviceDeskId) {
          return {
            content: [{ type: 'text' as const, text: 'serviceDeskId is required' }],
            isError: true,
          };
        }

        const response = await auth.fetch(
          serviceDeskScopes('jsm_list_request_types', true),
          `/rest/servicedeskapi/servicedesk/${serviceDeskId}/requesttype`
        );
        if (!response.ok) return errText(await describeJsmAuthFailure(response));

        const data = (await response.json()) as any;
        const types = (data.values || []).map((type: any) => ({
          id: type.id,
          name: type.name,
          // why: choosing between "Report a problem" and "Request something"
          // off the names alone is a guess the response was already answering.
          description: typeof type.description === 'string' ? type.description.trim() : '',
          helpText: typeof type.helpText === 'string' ? type.helpText.trim() : '',
        }));

        const lines = [
          `Service desk has ${types.length} request types:`,
          ...types.flatMap((t: any) => [
            `• ${t.name} (ID: ${t.id})${t.description ? ` — ${t.description}` : ''}`,
            ...(t.helpText ? [`    ${t.helpText}`] : []),
          ]),
        ];
        const text = lines.join('\n');

        return {
          content: [
            {
              type: 'text' as const,
              text:
                types.length === 0
                  ? text
                  : withPresentationHint(
                      text,
                      'a table (Request type, Service desk, id) usually scans faster than this flat list.'
                    ),
            },
          ],
        };
      } catch (error) {
        return {
          content: [
            { type: 'text' as const, text: error instanceof Error ? error.message : String(error) },
          ],
          isError: true,
        };
      }
    }
  );

  server.registerTool(
    'jsm_list_requests',
    {
      title: 'JSM · Read — List Jira Service Management customer requests',
      description: 'List customer requests in a service desk.',
      annotations: { readOnlyHint: true },
      inputSchema: z.object({
        serviceDeskId: z.string().describe('Service desk ID (optional)').optional(),
        maxResults: z.number().describe('Maximum results (1-100, default 25)').optional(),
      }),
    },
    async (args: Record<string, any>) => {
      logger.debug('{caller} called jsm_list_requests', {
        component: 'mcp/tool',
        ...callerFields(context),
        tool: 'jsm_list_requests',
      });
      try {
        const maxResults = Math.min(args.maxResults || 25, 100);
        const query = new URLSearchParams({ limit: String(maxResults) });

        if (args.serviceDeskId) {
          query.append('serviceDeskId', args.serviceDeskId);
        }

        const response = await auth.fetch(
          serviceDeskScopes('jsm_list_requests', true),
          `/rest/servicedeskapi/request?${query}`
        );
        if (!response.ok) return errText(await describeJsmAuthFailure(response));

        const data = (await response.json()) as any;
        const requests = (data.values || []).map((req: any) => ({
          key: req.issueKey,
          summary: req.summary,
          // vendor: the field is currentStatus.status. `.name` does not exist
          // on this DTO.
          status: req.currentStatus?.status || 'Unknown',
          reporter: req.reporter?.displayName || '',
        }));

        const lines = [
          `Found ${data.size ?? 0} requests (showing ${requests.length}):`,
          ...requests.map(
            (r: any) =>
              `• ${r.key}: ${r.summary} [${r.status}]` +
              (r.reporter ? ` reported by ${r.reporter}` : '')
          ),
        ];
        const text = lines.join('\n');

        return {
          content: [
            {
              type: 'text' as const,
              text:
                requests.length === 0
                  ? text
                  : withPresentationHint(
                      text,
                      'a table (Key, Summary, Status, Requester) usually scans faster than this flat ' +
                        'list, especially with more than a handful of results.'
                    ),
            },
          ],
        };
      } catch (error) {
        return {
          content: [
            { type: 'text' as const, text: error instanceof Error ? error.message : String(error) },
          ],
          isError: true,
        };
      }
    }
  );

  // why: each request carries both of its lives, the agent view (the Jira
  // issue) and the customer portal view. Different URLs, different audiences,
  // one click each.
  server.registerTool(
    'jsm_list_requests_preview',
    {
      title: 'JSM · Read — List requests, rendered as a card',
      description:
        'List customer requests and render them as an interactive card where each request has ' +
        'an "Bot view" link (the Jira issue) and a "Customer portal" link. Prefer this over ' +
        'jsm_list_requests when the user wants to SEE the queue; use jsm_list_requests when ' +
        'you need the rows to reason over. After calling, do not repeat the rows in your ' +
        'reply — reference request keys only.',
      annotations: { readOnlyHint: true },
      _meta: previewToolMeta(RESULTS_LIST_URI, 'display'),
      inputSchema: z.object({
        serviceDeskId: z.string().describe('Service desk ID (optional)').optional(),
        maxResults: z.number().describe('Maximum results (1-100, default 25)').optional(),
      }),
    },
    async (args: Record<string, any>) => {
      try {
        const maxResults = Math.min(args.maxResults || 25, 100);
        const query = new URLSearchParams({ limit: String(maxResults) });
        if (args.serviceDeskId) query.append('serviceDeskId', args.serviceDeskId);

        const response = await auth.fetch(
          serviceDeskScopes('jsm_list_requests', true),
          `/rest/servicedeskapi/request?${query}`
        );
        if (!response.ok) return errText(await describeJsmAuthFailure(response));

        const data = (await response.json()) as any;
        const requests: any[] = Array.isArray(data.values) ? data.values : [];
        // vendor: the servicedeskapi DTO carries no status category, so group
        // chips stay neutral-toned.
        const grouped = new Map<string, any[]>();
        for (const req of requests) {
          const key = str(req.issueKey);
          const status = str(req.currentStatus?.status) || 'Unknown';
          const reporterName = str(req.reporter?.displayName);
          const avatarUrl = str(
            req.reporter?.avatarUrls?.['24x24'] ?? req.reporter?.avatarUrls?.['48x48']
          );
          const row = {
            key,
            title: `${key} — ${str(req.summary)}`,
            meta: str(req.requestType?.name),
            people: reporterName
              ? [{ name: reporterName, ...(avatarUrl ? { avatarUrl } : {}), role: 'reporter' }]
              : [],
            links: [
              { label: 'Bot view', url: issueUrl(context.siteUrl, key) },
              { label: 'Customer portal', url: requestUrl(context.siteUrl, key) },
            ],
          };
          grouped.set(status, [...(grouped.get(status) ?? []), row]);
        }
        const groups = [...grouped.entries()].map(([label, rows]) => ({
          label,
          chip: { label, tone: 'neutral' },
          rows: rows.map(({ key: _key, ...row }) => row),
        }));

        const keys = requests.map((req: any) => str(req.issueKey));
        return {
          content: [
            {
              type: 'text' as const,
              text:
                `${keys.length} request${keys.length === 1 ? '' : 's'} rendered on the card, ` +
                `grouped by status` +
                (keys.length > 0 ? `: ${keys.join(', ')}` : '.') +
                ' Do not repeat the rows; the user sees them on the card.',
            },
          ],
          structuredContent: {
            kind: 'results',
            title: 'Service desk requests',
            groups,
            // why: a flat duplicate for hosts still holding a pre-`groups`
            // template. See the identical note in jira_search_issues_preview.
            rows: groups.flatMap((group) => group.rows),
          },
        };
      } catch (error) {
        return errText(error instanceof Error ? error.message : String(error));
      }
    }
  );

  server.registerTool(
    'jsm_get_request',
    {
      title: 'JSM · Read — Read a customer request',
      description: 'Get details for a customer request.',
      annotations: { readOnlyHint: true },
      inputSchema: z.object({
        issueKey: z.string().describe('Request key, e.g. SUP-1'),
      }),
    },
    async (args: Record<string, any>) => {
      logger.debug('{caller} called jsm_get_request', {
        component: 'mcp/tool',
        ...callerFields(context),
        tool: 'jsm_get_request',
      });
      try {
        const { issueKey } = args;

        if (!issueKey) {
          return {
            content: [{ type: 'text' as const, text: 'issueKey is required' }],
            isError: true,
          };
        }

        const response = await auth.fetch(
          serviceDeskScopes('jsm_get_request', true),
          `/rest/servicedeskapi/request/${issueKey}?expand=requestType,serviceDesk`
        );
        if (!response.ok) return errText(await describeJsmAuthFailure(response));

        const request = (await response.json()) as any;

        const lines = [
          `${issueKey}: ${request.summary}`,
          `Status: ${request.currentStatus?.status || 'Unknown'}`,
          `Request Type: ${request.requestType?.name || 'Unknown'}`,
          // vendor: dates are DateDTO objects. There is no top-level
          // created/updated, and the payload carries no updated date at all.
          `Created: ${request.createdDate?.friendly ?? request.createdDate?.iso8601 ?? 'Unknown'}`,
          `Reporter: ${request.reporter?.displayName ?? 'Unknown'}`,
        ];

        if (request.description) {
          lines.push(`\nDescription:\n${request.description}`);
        }

        return { content: [{ type: 'text' as const, text: lines.join('\n') }] };
      } catch (error) {
        return {
          content: [
            { type: 'text' as const, text: error instanceof Error ? error.message : String(error) },
          ],
          isError: true,
        };
      }
    }
  );

  server.registerTool(
    'jsm_list_components',
    {
      title: 'JSM · Read — List the components on a service desk',
      description:
        "List a service desk's components, so a request can be filed under the right one. " +
        'Pass requestTypeId to get the components THAT request type can actually set — a ' +
        'request form does not always carry the components field, and when it does its list ' +
        'is what jsm_create_request accepts. Without it you get every component on the ' +
        "desk's project, which needs the Jira project-component scope on this connection.",
      annotations: { readOnlyHint: true },
      inputSchema: z.object({
        serviceDeskId: z.string().describe('Service desk id, or the project key'),
        requestTypeId: z
          .string()
          .describe(
            'Limit to what this request type accepts — its id or its name, as ' +
              'jsm_list_request_types shows them'
          )
          .optional(),
      }),
    },
    async (args: Record<string, any>) => {
      logger.debug('{caller} called jsm_list_components', {
        component: 'mcp/tool',
        ...callerFields(context),
        tool: 'jsm_list_components',
      });
      try {
        const desk = await resolveServiceDesk(auth, str(args.serviceDeskId));
        if (!desk.ok) return errText(desk.message);

        if (str(args.requestTypeId)) {
          const type = await resolveRequestType(auth, desk.desk.id, str(args.requestTypeId));
          if (!type.ok) return errText(type.message);
          const requestTypeId = type.requestType.id;
          const found = await loadRequestTypeComponents(auth, desk.desk.id, requestTypeId);
          if (!found.ok) return errText(found.message);
          if (!found.components.present) {
            // why: not an error. A form without the field is a normal answer:
            // nothing can set a component on this request type, so a caller
            // should stop trying rather than retry with a different name.
            return {
              content: [
                {
                  type: 'text' as const,
                  text:
                    `Request type ${requestTypeId} has no components field on its form, so ` +
                    `a request of this type cannot carry one. Set it on the issue afterwards ` +
                    `with jira_update_issue if it needs one.`,
                },
              ],
            };
          }
          const lines = [
            `Request type ${requestTypeId} accepts ${found.components.options.length} components:`,
            ...found.components.options.map((option) => `• ${option.name} (id ${option.id})`),
          ];
          return { content: [{ type: 'text' as const, text: lines.join('\n') }] };
        }

        const all = await loadProjectComponents(auth, desk.desk.projectKey);
        if (!all.ok) return errText(all.message);
        const lines = [
          `Project ${desk.desk.projectKey} has ${all.options.length} components:`,
          ...all.options.map((option) => `• ${option.name} (id ${option.id})`),
          '',
          'Whether a given request type can SET one depends on its form — pass requestTypeId.',
        ];
        return { content: [{ type: 'text' as const, text: lines.join('\n') }] };
      } catch (error) {
        return errText(error instanceof Error ? error.message : String(error));
      }
    }
  );

  // invariant: schema and handler are shared with the card-invoked
  // jsm_create_request_confirm below, so the confirm path is the create path.
  const createRequestSchema = z.object({
    serviceDeskId: z.string().describe('Service desk id, or the project key'),
    requestTypeId: z
      .string()
      .describe(
        'Request type id, or its name as jsm_list_request_types shows it (e.g. ' +
          '"Application Error"). Names are matched case-insensitively.'
      ),
    summary: z.string().describe('Request summary/title'),
    description: z.string().describe('Request description (optional)').optional(),
    reporter: z
      .string()
      .describe(
        'Who the request is FOR — their email or accountId. Becomes the reporter (raised on ' +
          'their behalf). Always set this when the request originates from someone else (a ' +
          'message, a thread, a call); omitted, the request is reported by YOU. ' +
          'jira_search_users or jsm_list_customers finds the address.'
      )
      .optional(),
    assignee: z
      .string()
      .describe(
        'Email or accountId of the person to assign the issue to. Set right after creation ' +
          '(the request form cannot carry it); if it cannot be set the request is still ' +
          'created and the reply says so. Omit to leave unassigned.'
      )
      .optional(),
    priority: z
      .string()
      .describe(
        'Priority name (e.g. "High") or id. Set through the request form when this request ' +
          'type carries a priority field, otherwise right after creation; if it cannot be ' +
          'set the request is still created and the reply says so.'
      )
      .optional(),
    // why: the request form cannot carry story points, the original estimate or
    // custom fields, so they are finished with one platform edit right after
    // the create.
    //
    // invariant: spread first, so the JSM-specific components definition below
    // wins.
    ...extraFieldSchema,
    components: z
      .array(z.string())
      .describe(
        'Component names (or ids) to file the request under — jsm_list_components shows what ' +
          'this request type accepts. Names are matched case-insensitively.'
      )
      .optional(),
    requestParticipants: z
      .array(z.string())
      .describe(
        'Emails or accountIds of people to add as request participants at creation. ' +
          'Dropped with a note if Jira refuses them.'
      )
      .optional(),
    formFields: z
      .record(z.string(), z.unknown())
      .describe(
        "The request type's OTHER form fields, keyed by field id as jsm_get_request_type_fields " +
          'shows them (e.g. {"customfield_10010": "High impact"}). Required fields of the form ' +
          'MUST be set here or the request is refused. For a pick-list field pass the option ' +
          'label or id (an array for a multi-select); for a person pass an email or accountId.'
      )
      .optional(),
  });
  const createRequestHandler = async (args: Record<string, any>) => {
    logger.debug('{caller} called jsm_create_request', {
      component: 'mcp/tool',
      ...callerFields(context),
      tool: 'jsm_create_request',
    });
    try {
      const { serviceDeskId, requestTypeId, summary, description, components } = args;
      const reporter = str(args.reporter).trim();
      const assignee = str(args.assignee).trim();
      const priorityWanted = str(args.priority).trim();

      if (!serviceDeskId || !requestTypeId || !summary) {
        return {
          content: [
            {
              type: 'text' as const,
              text: 'serviceDeskId, requestTypeId, and summary are required',
            },
          ],
          isError: true,
        };
      }

      // vendor: the GET endpoints take the project key in their URL path, but
      // POST /request wants the numeric id in the body and answers a bare 400
      // for a key.
      //
      // why: models that just used "CAS" for jsm_get_request_type_fields pass
      // it here too. Resolve rather than reject: the desk lookup accepts the
      // key and echoes its id.
      let deskId = String(serviceDeskId).trim();
      if (!/^\d+$/.test(deskId)) {
        const desk = await resolveServiceDesk(auth, deskId);
        if (!desk.ok) return errText(desk.message);
        deskId = desk.desk.id;
      }
      // vendor: every request-type endpoint, the form lookup below first,
      // answers a name with "Failed to convert 'requestTypeId'".
      //
      // why: jsm_list_request_types shows "Application Error (ID: 42)" and a
      // model passes the name it read, so the name must become the id before
      // anything is fetched with it.
      const type = await resolveRequestType(auth, deskId, String(requestTypeId));
      if (!type.ok) return errText(type.message);
      const typeId = type.requestType.id;

      /*
       * vendor: the servicedeskapi rejects the whole payload for a field the
       * form does not declare, and for a name that is off by a case or a space.
       * Sending components or priority blindly would turn "the field did not
       * stick" into "the request was never created".
       *
       * invariant: both are checked against the request type's own form, not
       * the project at large, and neither costs the request. An unusable value
       * becomes a note on an otherwise successful create, the posture
       * jira_create_issue takes with a field it could not write. A priority the
       * form cannot carry still has the post-create platform edit below.
       */
      const wanted = Array.isArray(components) ? components.map((c: unknown) => String(c)) : [];
      let componentValues: { id: string }[] = [];
      let priorityValue: { id: string } | null = null;
      let priorityViaEdit = false;
      const notes: string[] = [];
      const formFields: Record<string, unknown> =
        typeof args.formFields === 'object' && args.formFields !== null
          ? (args.formFields as Record<string, unknown>)
          : {};
      const participants: string[] = [];
      for (const raw of Array.isArray(args.requestParticipants) ? args.requestParticipants : []) {
        const person = String(raw).trim();
        if (!person) continue;
        // vendor: the API wants accountIds.
        //
        // invariant: an email that cannot be found costs that participant, not
        // the request.
        const resolved = await resolveUserId(auth, person);
        if (resolved.ok) participants.push(resolved.id);
        else notes.push(`Participant "${person}" was not added — ${resolved.reason}.`);
      }
      const extraValues: Record<string, unknown> = {};
      // why: the form is always read. Its required fields decide whether this
      // create can succeed at all, and a refusal that names them beats the
      // API's bare 400.
      const form = await loadRequestTypeForm(auth, deskId, typeId);
      {
        if (!form.ok) {
          if (wanted.length > 0) notes.push(`Components were not set — ${form.message}`);
          // why: an unreadable form does not decide whether priority can be set
          // at all. The platform edit still can.
          if (priorityWanted) priorityViaEdit = true;
        } else {
          if (wanted.length > 0) {
            const found = fieldOptionsOf(form.fields, 'components');
            if (!found.present) {
              notes.push(
                `Components were not set: request type ${requestTypeId} has no components field ` +
                  `on its form. Set them on the issue afterwards with jira_update_issue.`
              );
            } else {
              const matched = matchComponents(wanted, found.options);
              componentValues = matched.resolved.map((option) => ({ id: option.id }));
              if (matched.missing.length > 0) {
                notes.push(
                  `Not set: ${matched.missing.map((name) => `"${name}"`).join(', ')} — ` +
                    `this request type accepts ${describeComponents(found.options)}.`
                );
              }
            }
          }
          if (priorityWanted) {
            const found = fieldOptionsOf(form.fields, 'priority');
            if (!found.present) {
              priorityViaEdit = true;
            } else {
              const matched = matchComponents([priorityWanted], found.options);
              if (matched.resolved.length > 0) {
                priorityValue = { id: matched.resolved[0].id };
              } else {
                notes.push(
                  `Priority was not set: "${priorityWanted}" is not one this request type ` +
                    `accepts — it accepts ` +
                    `${found.options.map((option) => `${option.name} (${option.id})`).join(', ')}.`
                );
              }
            }
          }

          // invariant: a value the form cannot take is a note unless the field
          // is required. Then the request would be refused, so say so here.
          const described = describeForm(form.fields);
          const supplied = new Set<string>();
          for (const [fieldId, value] of Object.entries(formFields)) {
            if (!isFilled(value)) continue;
            const field = formFieldOf(described, fieldId);
            if (!field) {
              notes.push(`${fieldId} was not set — this request type's form has no such field.`);
              continue;
            }
            const shaped = await shapeFormValue(field, value, (raw) => resolveUserId(auth, raw));
            if (shaped.ok) {
              extraValues[fieldId] = shaped.value;
              supplied.add(fieldId);
            } else {
              notes.push(`${field.name} was not set — ${shaped.reason}.`);
            }
          }
          const missing = missingRequired(described, formFields, supplied);
          if (missing.length > 0) {
            return errText(
              `Nothing was created: this request type requires ${describeMissing(missing)}. ` +
                `Pass them in formFields (keyed by field id), then try again.`
            );
          }
        }
      }

      // vendor: the servicedeskapi wants issue fields nested under
      // requestFieldValues. A top-level summary (platform-API style) is
      // "Invalid request payload".
      //
      // why: the 401 scope gate used to fire before payload validation, which
      // is why this never surfaced until the JSM app's scopes landed.
      const postCreate = async (withReporter: boolean): Promise<Response> => {
        const body: any = {
          serviceDeskId: deskId,
          requestTypeId: typeId,
          // vendor: raiseOnBehalfOf is how the servicedeskapi sets the
          // reporter. The request is raised for that customer (email or
          // accountId).
          ...(withReporter && reporter ? { raiseOnBehalfOf: reporter } : {}),
          // vendor: a plain description string is read as wiki markup, where a
          // leading #/## means a (nested) numbered list, so model-written
          // markdown headings render as "1. / 1. Summary". isAdfRequest lets
          // the description travel as real ADF instead.
          ...(description ? { isAdfRequest: true } : {}),
          requestFieldValues: {
            summary,
            ...(description ? { description: markdownToAdf(description) } : {}),
            ...(componentValues.length > 0 ? { components: componentValues } : {}),
            ...(priorityValue ? { priority: priorityValue } : {}),
            ...extraValues,
          },
          ...(participants.length > 0 ? { requestParticipants: participants } : {}),
        };
        return auth.fetch(
          serviceDeskScopes('jsm_create_request', false),
          '/rest/servicedeskapi/request',
          {
            method: 'POST',
            body: JSON.stringify(body),
          }
        );
      };

      // vendor: a reporter Jira does not recognize (not a customer of this
      // desk, a typo, a hidden account) rejects the whole payload.
      //
      // invariant: that costs the reporter, not the request. Retry once as the
      // caller and say so.
      let reporterSet = Boolean(reporter);
      let response: Response;
      try {
        response = await postCreate(true);
      } catch (error) {
        if (
          reporter &&
          error instanceof JiraApiError &&
          (error.status === 400 || error.status === 404)
        ) {
          reporterSet = false;
          notes.push(
            `Reporter was not set — Jira rejected raising the request on behalf of ` +
              `"${reporter}" (${error.message}). It was created with you as the reporter; ` +
              `check the address with jira_search_users or jsm_list_customers, then fix it ` +
              `with jira_update_issue.`
          );
          response = await postCreate(false);
        } else {
          throw error;
        }
      }
      if (!response.ok) return errText(await describeJsmAuthFailure(response));

      const result = (await response.json()) as any;

      const realKey = str(result.issueKey);
      const key = realKey || '(no key in response)';

      // why: the response carries the request's actual reporter, trusted over
      // the input. A raiseOnBehalfOf value Jira quietly dropped (leaving the
      // caller as reporter) would otherwise read as success forever. When it
      // did land, the resolved name reads as confirmation where the raw
      // accountId the caller sent reads as a mistake.
      let reporterShown = reporter;
      if (reporter && reporterSet) {
        const actual = result.reporter as
          { accountId?: string; emailAddress?: string; displayName?: string } | undefined;
        if (actual && (actual.accountId || actual.emailAddress)) {
          const wanted = reporter.toLowerCase();
          const matches =
            str(actual.accountId).toLowerCase() === wanted ||
            str(actual.emailAddress).toLowerCase() === wanted;
          if (!matches) {
            reporterSet = false;
            const who =
              str(actual.displayName) || str(actual.emailAddress) || str(actual.accountId);
            notes.push(
              `Reporter was not set — Jira left the request reported by ${who}, not ` +
                `"${reporter}". Check the address with jira_search_users or ` +
                `jsm_list_customers, then fix it with jira_update_issue.`
            );
          } else if (actual.displayName) {
            reporterShown = actual.emailAddress
              ? `${actual.displayName} (${actual.emailAddress})`
              : actual.displayName;
          }
        }
      }

      // vendor: assignee and priority live on the platform API. The request
      // form has no field for assignee, and not always one for priority.
      //
      // invariant: each is best-effort after the create. A value that cannot
      // land costs itself and a note, never the request.
      let assigneeSet = false;
      if (assignee && realKey) {
        const resolved = await resolveUserId(auth, assignee);
        if (!resolved.ok) {
          notes.push(`Assignee was not set — ${resolved.reason}. Set it with jira_update_issue.`);
        } else {
          try {
            const put = await auth.fetch(
              [ISSUE_EDIT_WRITE],
              `/rest/api/3/issue/${encodeURIComponent(realKey)}/assignee`,
              { method: 'PUT', body: JSON.stringify({ accountId: resolved.id }) }
            );
            if (!put.ok) {
              notes.push(`Assignee was not set — ${await describeJsmAuthFailure(put)}`);
            } else {
              assigneeSet = true;
            }
          } catch (error) {
            notes.push(
              `Assignee was not set — ${error instanceof Error ? error.message : String(error)}. ` +
                `Set it with jira_update_issue.`
            );
          }
        }
      }

      // invariant: refusals drop field by field with a note, never the request.
      // A grant that cannot read the field schema costs a note too.
      const extrasApplied: string[] = [];
      const wantsExtras =
        args.storyPoints !== undefined ||
        typeof args.originalEstimate === 'string' ||
        (typeof args.fields === 'object' &&
          args.fields !== null &&
          Object.keys(args.fields).length > 0);
      if (wantsExtras && realKey) {
        try {
          const extra = await collectExtraFields(
            context,
            auth,
            // invariant: components are absent on purpose. The request form
            // already carried them above, and this map must not write them
            // twice.
            {
              storyPoints: args.storyPoints,
              originalEstimate: args.originalEstimate,
              fields: args.fields,
            },
            { issueKey: realKey }
          );
          for (const entry of extra.unwritten) {
            notes.push(`${entry.label} was not set — ${entry.reason}`);
          }
          if (Object.keys(extra.fields).length > 0) {
            const outcome = await writeWithFieldFallback(
              { required: {}, optional: extra.fields, labels: extra.labels, hints: extra.hints },
              async (fields) => {
                const put = await auth.fetch(
                  [ISSUE_EDIT_WRITE],
                  `/rest/api/3/issue/${encodeURIComponent(realKey)}`,
                  { method: 'PUT', body: JSON.stringify({ fields }) }
                );
                if (!put.ok) throw new Error(await describeJsmAuthFailure(put));
                return null;
              }
            );
            for (const entry of outcome.dropped) {
              notes.push(`${entry.label} was not set — ${entry.reason}`);
            }
            if (outcome.sent) {
              const droppedLabels = new Set(outcome.dropped.map((entry) => entry.label));
              for (const label of Object.values(extra.labels)) {
                if (!droppedLabels.has(label)) extrasApplied.push(label);
              }
            }
          }
        } catch (error) {
          notes.push(
            `Extra fields were not set — ${error instanceof Error ? error.message : String(error)}. ` +
              `Set them with jira_update_issue.`
          );
        }
      }

      let prioritySet = priorityValue !== null;
      if (priorityWanted && priorityViaEdit && realKey) {
        const value = /^\d+$/.test(priorityWanted)
          ? { id: priorityWanted }
          : { name: priorityWanted };
        try {
          const put = await auth.fetch(
            [ISSUE_EDIT_WRITE],
            `/rest/api/3/issue/${encodeURIComponent(realKey)}`,
            { method: 'PUT', body: JSON.stringify({ fields: { priority: value } }) }
          );
          if (!put.ok) {
            notes.push(`Priority was not set — ${await describeJsmAuthFailure(put)}`);
          } else {
            prioritySet = true;
          }
        } catch (error) {
          notes.push(
            `Priority was not set — ${error instanceof Error ? error.message : String(error)}. ` +
              `Set it with jira_update_issue.`
          );
        }
      }

      return {
        content: [
          {
            type: 'text' as const,
            // why: both views. Whoever works it needs the Jira issue, whoever
            // reported it can only open the portal.
            text:
              `Created request ${key}` +
              (reporter && reporterSet ? `\nReporter: raised on behalf of ${reporterShown}` : '') +
              (assigneeSet ? `\nAssignee: set` : '') +
              (prioritySet ? `\nPriority: set` : '') +
              (componentValues.length > 0 ? `\nComponents: ${componentValues.length} set` : '') +
              (extrasApplied.length > 0
                ? `\n${extrasApplied.map((label) => `• ${label}`).join('\n')}`
                : '') +
              // why: a field that did not land is said out loud. That failure
              // being invisible is what this posture exists to stop.
              (notes.length > 0 ? `\n\n${notes.join('\n')}` : '') +
              `\n\n[Open in Jira](${issueUrl(context.siteUrl, key)}) · ` +
              `[Customer portal](${requestUrl(context.siteUrl, key)})`,
          },
        ],
        // why: the receipt turns the owner's notification from "Raised a
        // service request" into "Raised a service request CAS-101", with a link
        // to the issue. Only the handler ever sees the key, so it has to be
        // attached here.
        ...(realKey
          ? {
              _meta: actMeta({
                id: realKey,
                ...(context.siteUrl ? { url: issueUrl(context.siteUrl, realKey) } : {}),
              }),
            }
          : {}),
      };
    } catch (error) {
      return {
        content: [
          { type: 'text' as const, text: error instanceof Error ? error.message : String(error) },
        ],
        isError: true,
      };
    }
  };
  server.registerTool(
    'jsm_create_request',
    {
      title: 'JSM · Act — Create a customer or internal request',
      description:
        'Create a customer request in a service desk. Prefer this over jira_create_issue ' +
        'whenever the target project is a service desk (see jsm_list_service_desks) — a plain ' +
        'issue in a service desk project skips its request types and SLAs. Reporter, assignee, ' +
        'priority, components, and requestParticipants are their own inputs here — pass them as ' +
        'fields, never as lines inside the description text. The request type may REQUIRE ' +
        'other form fields (see jsm_get_request_type_fields, marked [REQUIRED]); set them in ' +
        'formFields by field id, using option labels or ids — a create missing one is refused ' +
        'with the list of what it accepts.',
      annotations: { readOnlyHint: false },
      inputSchema: createRequestSchema,
    },
    createRequestHandler
  );

  // invariant: nothing is created at preview time. The card holds the request,
  // and its Create button runs the app-only confirm twin, which is
  // jsm_create_request's handler.

  server.registerTool(
    'jsm_create_request_preview',
    {
      title: 'JSM · Act — Preview a request before creating it',
      description:
        'Show the user an interactive preview card of a new service desk request to create or ' +
        'cancel. Prefer this over jsm_create_request whenever the user should review first — ' +
        'the card does the creating.',
      annotations: { readOnlyHint: false },
      _meta: previewToolMeta(ISSUE_PREVIEW_URI),
      inputSchema: createRequestSchema,
    },
    async (args: Record<string, any>) => {
      const serviceDeskId = str(args.serviceDeskId);
      const requestTypeId = str(args.requestTypeId);
      const summary = str(args.summary);
      if (!serviceDeskId || !requestTypeId || !summary) {
        return errText('serviceDeskId, requestTypeId, and summary are required');
      }

      // why: a request type typed as a name is its own label. An id is not
      // wording.
      const typeLabel = /^\d+$/.test(requestTypeId) ? 'The selected request type' : requestTypeId;
      const readUser = async (accountId: string): Promise<unknown> => {
        const response = await auth.fetch(
          serviceDeskScopes('jsm_list_service_desks', true),
          `/rest/api/3/user?accountId=${encodeURIComponent(accountId)}`
        );
        return response.ok ? response.json() : null;
      };
      const reporter = str(args.reporter)
        ? await previewUserLabel(readUser, str(args.reporter), 'The selected person')
        : '';
      const assignee = str(args.assignee)
        ? await previewUserLabel(readUser, str(args.assignee), 'The selected person')
        : '';

      // why: best-effort. The desk and request type are named like the portal
      // would, and a failed read costs the labels only.
      let deskName = '';
      let typeName = '';
      let formRows: ReturnType<typeof formCardRows> = [];
      try {
        const deskResponse = await auth.fetch(
          serviceDeskScopes('jsm_list_service_desks', true),
          `/rest/servicedeskapi/servicedesk/${encodeURIComponent(serviceDeskId)}`
        );
        // vendor: the desk lookup takes a key or an id. Either way its answer
        // carries the numeric id the request-type lookup needs.
        let deskId = serviceDeskId;
        if (deskResponse.ok) {
          const desk = (await deskResponse.json().catch(() => null)) as any;
          deskName = str(desk?.projectName);
          deskId = str(desk?.id) || deskId;
        }
        // why: a request type given by name is already its own label, so only
        // an id needs the lookup. The confirm twin resolves the name again on
        // its own, so the card can carry it as given.
        const type = await resolveRequestType(auth, deskId, requestTypeId);
        if (type.ok && type.requestType.name) {
          typeName = type.requestType.name;
        } else if (type.ok) {
          const typeResponse = await auth.fetch(
            serviceDeskScopes('jsm_list_request_types', true),
            `/rest/servicedeskapi/servicedesk/${encodeURIComponent(deskId)}` +
              `/requesttype/${encodeURIComponent(type.requestType.id)}`
          );
          if (typeResponse.ok) {
            const requestType = (await typeResponse.json().catch(() => null)) as any;
            typeName = str(requestType?.name);
          }
        }
        // invariant: ids stay in confirmArgs. The card shows labels.
        if (type.ok) {
          const form = await loadRequestTypeForm(auth, deskId, type.requestType.id);
          if (form.ok) formRows = formCardRows(describeForm(form.fields), args);
        }
      } catch {
        // why: a failed read costs the labels only.
      }
      const shownPeople = async (values: unknown): Promise<string> => {
        const list = Array.isArray(values) ? values.map(String).filter(Boolean) : [];
        const labels = await Promise.all(
          list.map((value) => previewUserLabel(readUser, value, 'The selected person'))
        );
        return labels.join(', ');
      };
      const participantsLabel = await shownPeople(args.requestParticipants);
      const formHas = new Set(formRows.map((row) => row.editable?.path[0]));

      return {
        content: [
          {
            type: 'text' as const,
            text:
              `The request "${summary}" is awaiting the user's decision on the preview card. ` +
              `Do not create it another way and do not repeat its contents in your reply; the ` +
              `user confirms or cancels from the card. If no card appeared in this client, ask ` +
              `the user how to proceed.`,
          },
        ],
        structuredContent: {
          kind: 'issue',
          previewId: newPreviewId(),
          title: 'Create service desk request',
          subtitle: `${deskName || 'Service desk'} · ${typeName || typeLabel}`,
          confirmTool: 'jsm_create_request_confirm',
          confirmLabel: 'Create request',
          confirmArgs: args,
          editable: { summaryKey: 'summary', descriptionKey: 'description' },
          fields: [
            { label: 'Service desk', value: deskName || 'The selected service desk' },
            { label: 'Request type', value: typeName || typeLabel },
            // why: only when asked for. A card row reading "Components: —" on
            // every request would be noise. These are shown so that somebody
            // approving the card can see who it is for, who gets it, and where
            // it will be filed.
            ...(reporter ? [{ label: 'Reporter', value: reporter }] : []),
            ...(assignee ? [{ label: 'Assignee', value: assignee }] : []),
            ...(participantsLabel
              ? [{ label: 'Request participants', value: participantsLabel }]
              : []),
            // why: the form's own rows (pick lists with labels, required
            // fields) win. The plain rows below cover a form that could not be
            // read.
            ...formRows,
            ...(!formHas.has('priority') && str(args.priority)
              ? [{ label: 'Priority', value: str(args.priority) }]
              : []),
            ...(!formHas.has('components') &&
            Array.isArray(args.components) &&
            args.components.length > 0
              ? [{ label: 'Components', value: args.components.map(String).join(', ') }]
              : []),
          ],
        },
      };
    }
  );

  server.registerTool(
    'jsm_create_request_confirm',
    {
      title: 'JSM · Act — Create a previewed request (card only)',
      description:
        'Create a service desk request the user approved on a preview card.' +
        confirmGuard('jsm_create_request_preview'),
      annotations: { readOnlyHint: false },
      _meta: APP_ONLY_META,
      inputSchema: createRequestSchema,
    },
    createRequestHandler
  );

  server.registerTool(
    'jsm_add_request_comment',
    {
      title: 'JSM · Act — Comment on a customer request',
      description: 'Add a comment to a customer request.',
      annotations: { readOnlyHint: false },
      inputSchema: z.object({
        issueKey: z.string().describe('Request key, e.g. SUP-1'),
        comment: z.string().describe('Comment text'),
        isInternal: z
          .boolean()
          .describe('Is this internal only (not visible to customer)?')
          .optional(),
      }),
    },
    async (args: Record<string, any>) => {
      logger.debug('{caller} called jsm_add_request_comment', {
        component: 'mcp/tool',
        ...callerFields(context),
        tool: 'jsm_add_request_comment',
      });
      try {
        const { issueKey, comment, isInternal = false } = args;

        if (!issueKey || !comment) {
          return {
            content: [{ type: 'text' as const, text: 'issueKey and comment are required' }],
            isError: true,
          };
        }

        const response = await auth.fetch(
          serviceDeskScopes('jsm_add_request_comment', false),
          `/rest/servicedeskapi/request/${issueKey}/comment`,
          {
            method: 'POST',
            body: JSON.stringify({
              body: comment,
              // vendor: CommentCreateDTO has exactly {body, public}. `internal`
              // is not a key this API knows, and the sense is inverted.
              public: !isInternal,
            }),
          }
        );
        if (!response.ok) return errText(await describeJsmAuthFailure(response));

        return {
          content: [
            {
              type: 'text' as const,
              text: `Comment added to ${issueKey}${isInternal ? ' (internal)' : ''}`,
            },
          ],
          _meta: actMeta({
            id: String(issueKey),
            ...(context.siteUrl ? { url: issueUrl(context.siteUrl, String(issueKey)) } : {}),
          }),
        };
      } catch (error) {
        return {
          content: [
            { type: 'text' as const, text: error instanceof Error ? error.message : String(error) },
          ],
          isError: true,
        };
      }
    }
  );

  server.registerTool(
    'jsm_list_request_transitions',
    {
      title: 'JSM · Read — List customer transitions on a request',
      description: 'List available transitions for a customer request.',
      annotations: { readOnlyHint: true },
      inputSchema: z.object({
        issueKey: z.string().describe('Request key, e.g. SUP-1'),
      }),
    },
    async (args: Record<string, any>) => {
      logger.debug('{caller} called jsm_list_request_transitions', {
        component: 'mcp/tool',
        ...callerFields(context),
        tool: 'jsm_list_request_transitions',
      });
      try {
        const { issueKey } = args;

        if (!issueKey) {
          return {
            content: [{ type: 'text' as const, text: 'issueKey is required' }],
            isError: true,
          };
        }

        const response = await auth.fetch(
          serviceDeskScopes('jsm_list_request_transitions', true),
          `/rest/servicedeskapi/request/${issueKey}/transition`
        );
        if (!response.ok) return errText(await describeJsmAuthFailure(response));

        const data = (await response.json()) as any;
        const transitions = (data.values || []).map((t: any) => t.name);

        const lines = [
          `${issueKey} has ${transitions.length} available transitions:`,
          ...transitions.map((t: string) => `• ${t}`),
        ];

        return { content: [{ type: 'text' as const, text: lines.join('\n') }] };
      } catch (error) {
        return {
          content: [
            { type: 'text' as const, text: error instanceof Error ? error.message : String(error) },
          ],
          isError: true,
        };
      }
    }
  );

  server.registerTool(
    'jsm_transition_request',
    {
      title: 'JSM · Act — Transition a customer request',
      description: 'Transition a customer request to a new status.',
      annotations: { readOnlyHint: false },
      inputSchema: z.object({
        issueKey: z.string().describe('Request key, e.g. SUP-1'),
        transitionName: z.string().describe('Transition name'),
      }),
    },
    async (args: Record<string, any>) => {
      logger.debug('{caller} called jsm_transition_request', {
        component: 'mcp/tool',
        ...callerFields(context),
        tool: 'jsm_transition_request',
      });
      try {
        const { issueKey, transitionName } = args;

        if (!issueKey || !transitionName) {
          return {
            content: [{ type: 'text' as const, text: 'issueKey and transitionName are required' }],
            isError: true,
          };
        }

        const transResponse = await auth.fetch(
          serviceDeskScopes('jsm_transition_request', false),
          `/rest/servicedeskapi/request/${issueKey}/transition`
        );
        if (!transResponse.ok) return errText(await describeJsmAuthFailure(transResponse));
        const transData = (await transResponse.json()) as any;

        const transition = transData.values?.find(
          (t: any) => t.name.toLowerCase() === transitionName.toLowerCase()
        );

        if (!transition) {
          return {
            content: [
              {
                type: 'text' as const,
                text: `Transition "${transitionName}" not found. Available: ${transData.values?.map((t: any) => t.name).join(', ') || 'none'}`,
              },
            ],
            isError: true,
          };
        }

        const execResponse = await auth.fetch(
          serviceDeskScopes('jsm_transition_request', false),
          `/rest/servicedeskapi/request/${issueKey}/transition`,
          {
            method: 'POST',
            // vendor: CustomerTransitionExecutionDTO is {id,
            // additionalComment}. The platform-style {transition:{id}} wrapper
            // 400s here. The id is a string in this API even when it looks
            // numeric.
            body: JSON.stringify({ id: String(transition.id) }),
          }
        );
        if (!execResponse.ok) return errText(await describeJsmAuthFailure(execResponse));

        return {
          content: [
            { type: 'text' as const, text: `Transitioned ${issueKey} to "${transitionName}"` },
          ],
          _meta: actMeta({
            id: String(issueKey),
            ...(context.siteUrl ? { url: issueUrl(context.siteUrl, String(issueKey)) } : {}),
          }),
        };
      } catch (error) {
        return {
          content: [
            { type: 'text' as const, text: error instanceof Error ? error.message : String(error) },
          ],
          isError: true,
        };
      }
    }
  );

  server.registerTool(
    'jsm_list_customers',
    {
      title: 'JSM · Read — List customers in a service desk',
      description: 'List customers in a service desk.',
      annotations: { readOnlyHint: true },
      inputSchema: z.object({
        serviceDeskId: z.string().describe('Service desk ID'),
        maxResults: z.number().describe('Maximum results (1-50, default 10)').optional(),
      }),
    },
    async (args: Record<string, any>) => {
      logger.debug('{caller} called jsm_list_customers', {
        component: 'mcp/tool',
        ...callerFields(context),
        tool: 'jsm_list_customers',
      });
      try {
        const { serviceDeskId, maxResults = 10 } = args;

        if (!serviceDeskId) {
          return {
            content: [{ type: 'text' as const, text: 'serviceDeskId is required' }],
            isError: true,
          };
        }

        const response = await auth.fetch(
          serviceDeskScopes('jsm_list_customers', true),
          `/rest/servicedeskapi/servicedesk/${serviceDeskId}/customer?limit=${Math.min(maxResults, 50)}`,
          // vendor: Atlassian has kept the customer endpoints "experimental"
          // for years. Without the opt-in header they answer 412.
          { headers: { 'X-ExperimentalApi': 'opt-in' } }
        );
        if (!response.ok) return errText(await describeJsmAuthFailure(response));

        const data = (await response.json()) as any;
        const customers = (data.values || []).map((c: any) => ({
          id: c.accountId,
          name: c.displayName,
          email: c.email,
        }));

        const lines = [
          `Service desk has ${data.size ?? 0} customers (showing ${customers.length}):`,
          ...customers.map((c: any) => `• ${c.name} (${c.email})`),
        ];
        const text = lines.join('\n');

        return {
          content: [
            {
              type: 'text' as const,
              text:
                customers.length === 0
                  ? text
                  : withPresentationHint(
                      text,
                      'a table (Name, Email) usually scans faster than this flat list.'
                    ),
            },
          ],
        };
      } catch (error) {
        return {
          content: [
            { type: 'text' as const, text: error instanceof Error ? error.message : String(error) },
          ],
          isError: true,
        };
      }
    }
  );
}
