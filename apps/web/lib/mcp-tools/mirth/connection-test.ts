/**
 * vendor: Mirth's connector services (`POST /connectors/<type>/_test…`,
 * behind the Administrator's "Test Connection" / "Test Read" / "Test
 * Write" buttons) take the connector's own properties and try them from the
 * Mirth server: open the TCP socket, reach the HTTP or SOAP endpoint, read
 * or write the directory over file/FTP/SFTP/SMB/S3. They answer SUCCESS,
 * TIME_OUT or FAILURE with a message. Only the sender types with a remote
 * end and the file reader have one; a listener, a database, a channel or
 * JavaScript writer, JMS, DICOM and SMTP do not.
 *
 * why: the properties travel as the XML the channel definition holds,
 * because that is the document the servlet deserialises: the connector's
 * `<properties class="com.mirth…TcpDispatcherProperties" version="…">`
 * element, re-rooted under its class name. Cutting that element out of the
 * channel XML keeps every nested setting (plugin properties, transmission
 * mode, queue settings, scheme properties) byte for byte, where a JSON
 * round trip would have to rebuild XStream's dialect.
 *
 * invariant: the scan is a balanced-tag cut, not a parser. It relies on a
 * Mirth channel document being machine-written, each connector's
 * `<properties>` preceding its transformer, and no connector or properties
 * element nesting inside another of its own tag.
 *
 * invariant: pure. index.ts fetches the channel and posts the test; this
 * file cuts, maps and phrases.
 */

import { isRecord } from '@renkei/guards';

export interface ConnectorXml {
  metaDataId: number;
  role: 'source' | 'destination';
  name: string;
  transportName: string;
  enabled: boolean;

  propertiesClass: string;
  /**
   * example: ` version="4.5.2"`. The properties element's attributes other
   * than `class`, verbatim.
   */
  propertiesAttributes: string;
  /** invariant: the properties element's inner XML, verbatim. */
  propertiesXml: string;
}

export interface ChannelConnectors {
  id: string;
  name: string;
  connectors: ConnectorXml[];
}

export interface ConnectionTestPlan {
  /** invariant: relative to /api. */
  path: string;
  /** example: "open a TCP connection to …", for the line that reports the test. */
  attempt: string;
  body: string;
  contentType: 'application/xml' | 'text/plain';
}

export interface ConnectionTestResult {
  type: 'SUCCESS' | 'TIME_OUT' | 'FAILURE' | 'UNKNOWN';
  message: string;
  connectionInfo: string;
}

interface Cut {
  /** example: `class="…" version="…"`, trimmed. */
  attributes: string;
  inner: string;
  /** invariant: offset of the opening tag. */
  start: number;
  /** invariant: offset just past the closing tag. */
  end: number;
}

/**
 * invariant: the first element at or after `from`, with nested same-tag
 * elements balanced. A self-closing `<tag …/>` has empty inner.
 */
function cut(xml: string, tag: string, from = 0): Cut | null {
  const token = new RegExp(`<(/?)${tag}(?=[\\s/>])([^>]*)>`, 'g');
  token.lastIndex = from;
  const start = token.exec(xml);
  if (!start || start[1] === '/') return null;
  const opening = start[2].trim();
  if (opening.endsWith('/')) {
    return {
      attributes: opening.slice(0, -1).trim(),
      inner: '',
      start: start.index,
      end: token.lastIndex,
    };
  }
  const innerStart = token.lastIndex;
  let depth = 1;
  for (let match = token.exec(xml); match; match = token.exec(xml)) {
    if (match[1] === '/') {
      depth -= 1;
      if (depth === 0) {
        return {
          attributes: opening,
          inner: xml.slice(innerStart, match.index),
          start: start.index,
          end: token.lastIndex,
        };
      }
    } else if (!match[2].trim().endsWith('/')) {
      depth += 1;
    }
  }
  return null;
}

/**
 * invariant: the first `<tag>` directly in `xml`, not one nested deeper.
 * Entity-decoded.
 */
function textOfTag(xml: string, tag: string): string {
  const found = cut(xml, tag);
  return found ? unescapeXml(found.inner.trim()) : '';
}

/** vendor: Mirth escapes names and addresses with the five XML entities. */
export function unescapeXml(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function attributeOf(attributes: string, name: string): string {
  const match = new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(attributes);
  return match ? unescapeXml(match[1]) : '';
}

function withoutAttribute(attributes: string, name: string): string {
  return attributes
    .replace(new RegExp(`(?:^|\\s)${name}="[^"]*"`), '')
    .replace(/\s+/g, ' ')
    .trim();
}

function connectorOf(role: 'source' | 'destination', inner: string): ConnectorXml | null {
  const properties = cut(inner, 'properties');
  if (!properties) return null;
  // why: the properties hold names, enabled flags and ids of their own, so
  // they are taken out of the way before the connector's own fields are read.
  const outside = inner.slice(0, properties.start) + inner.slice(properties.end);
  const metaDataId = Number(textOfTag(outside, 'metaDataId'));
  return {
    metaDataId: role === 'source' ? 0 : Number.isFinite(metaDataId) ? metaDataId : NaN,
    role,
    name: textOfTag(outside, 'name'),
    transportName: textOfTag(outside, 'transportName'),
    enabled: textOfTag(outside, 'enabled') !== 'false',
    propertiesClass: attributeOf(properties.attributes, 'class'),
    propertiesAttributes: withoutAttribute(properties.attributes, 'class'),
    propertiesXml: properties.inner,
  };
}

/**
 * vendor: `GET /channels/{id}` answers the XML the Administrator exports.
 *
 * invariant: null when the document is not a channel.
 */
export function channelConnectorsOf(channelXml: string): ChannelConnectors | null {
  const channel = cut(channelXml, 'channel');
  if (!channel) return null;
  const id = textOfTag(channel.inner, 'id');
  if (!id) return null;
  const connectors: ConnectorXml[] = [];
  const source = cut(channel.inner, 'sourceConnector');
  const sourceConnector = source && connectorOf('source', source.inner);
  if (sourceConnector) connectors.push(sourceConnector);
  const destinations = cut(channel.inner, 'destinationConnectors');
  let from = 0;
  while (destinations) {
    const next = cut(destinations.inner, 'connector', from);
    if (!next) break;
    from = next.end;
    const connector = connectorOf('destination', next.inner);
    if (connector && Number.isFinite(connector.metaDataId)) connectors.push(connector);
  }
  return { id, name: textOfTag(channel.inner, 'name'), connectors };
}

/** invariant: a property directly under the connector's properties element. */
function property(connector: ConnectorXml, tag: string): string {
  return textOfTag(connector.propertiesXml, tag);
}

/**
 * vendor: the connector services take the properties element re-rooted
 * under its class name.
 */
function propertiesDocument(connector: ConnectorXml): string {
  const root = connector.propertiesClass;
  const attributes = connector.propertiesAttributes ? ` ${connector.propertiesAttributes}` : '';
  return `<${root}${attributes}>${connector.propertiesXml}</${root}>`;
}

function fileTarget(connector: ConnectorXml): string {
  const scheme = property(connector, 'scheme').toLowerCase();
  const host = property(connector, 'host');
  return scheme && scheme !== 'file' ? `${scheme}://${host}` : host;
}

/** invariant: keyed by the Java class of the connector's properties. */
const CONNECTION_TESTS: Record<
  string,
  (connector: ConnectorXml) => Omit<ConnectionTestPlan, 'body' | 'contentType'>
> = {
  'com.mirth.connect.connectors.tcp.TcpDispatcherProperties': (connector) => ({
    path: '/connectors/tcp/_testConnection',
    attempt: `open a TCP connection to ${property(connector, 'remoteAddress')}:${property(connector, 'remotePort')}`,
  }),
  'com.mirth.connect.connectors.http.HttpDispatcherProperties': (connector) => ({
    path: '/connectors/http/_testConnection',
    attempt: `reach ${property(connector, 'host')}`,
  }),
  'com.mirth.connect.connectors.ws.WebServiceDispatcherProperties': (connector) => ({
    path: '/connectors/ws/_testConnection',
    attempt: `reach ${property(connector, 'locationURI') || property(connector, 'wsdlUrl')}`,
  }),
  'com.mirth.connect.connectors.file.FileDispatcherProperties': (connector) => ({
    path: '/connectors/file/_testWrite',
    attempt: `write to ${fileTarget(connector)}`,
  }),
  'com.mirth.connect.connectors.file.FileReceiverProperties': (connector) => ({
    path: '/connectors/file/_testRead',
    attempt: `read from ${fileTarget(connector)}`,
  }),
  'com.mirth.connect.connectors.doc.DocumentDispatcherProperties': (connector) => ({
    path: '/connectors/doc/_testWrite',
    attempt: `write to ${property(connector, 'host')}`,
  }),
};

/** why: for the refusal that names what Mirth cannot test. */
export const TESTABLE_TRANSPORTS =
  'TCP Sender, HTTP Sender, Web Service Sender, File Reader, File Writer and Document Writer';

/**
 * invariant: null when Mirth has no test for the connector's type (a
 * listener, a database, a channel or JavaScript writer, JMS, DICOM, SMTP…).
 *
 * vendor: the Document Writer's test takes only the directory, as text;
 * every other test takes the whole properties document.
 */
export function connectionTestOf(connector: ConnectorXml): ConnectionTestPlan | null {
  const plan = CONNECTION_TESTS[connector.propertiesClass];
  if (!plan) return null;
  const route = plan(connector);
  if (connector.propertiesClass.endsWith('.DocumentDispatcherProperties')) {
    return { ...route, body: property(connector, 'host'), contentType: 'text/plain' };
  }
  return { ...route, body: propertiesDocument(connector), contentType: 'application/xml' };
}

/**
 * example: `source "sourceConnector" (TCP Listener)`, `destination 2 "To
 * Lab" (TCP Sender)`.
 */
export function connectorLabel(connector: ConnectorXml): string {
  const where = connector.role === 'source' ? 'source' : `destination ${connector.metaDataId}`;
  return `${where} "${connector.name}" (${connector.transportName || connector.propertiesClass.split('.').pop() || 'unknown type'})${connector.enabled ? '' : ', disabled'}`;
}

/**
 * vendor: Mirth's ConnectionTestResponse is `{"type": "SUCCESS",
 * "message": "…", "connectionInfo": "…"}`, usually under its class name as
 * the one key.
 *
 * invariant: anything else reads as UNKNOWN with the text kept.
 */
export function connectionTestResultOf(value: unknown): ConnectionTestResult {
  const root =
    isRecord(value) && typeof value.type === 'string'
      ? value
      : isRecord(value)
        ? Object.values(value).find(
            (inner): inner is Record<string, unknown> =>
              isRecord(inner) && typeof inner.type === 'string'
          )
        : undefined;
  const type = root ? String(root.type) : '';
  return {
    type: type === 'SUCCESS' || type === 'TIME_OUT' || type === 'FAILURE' ? type : 'UNKNOWN',
    message: root && typeof root.message === 'string' ? root.message : '',
    connectionInfo: root && typeof root.connectionInfo === 'string' ? root.connectionInfo : '',
  };
}

export function connectionTestLine(
  connector: ConnectorXml,
  plan: ConnectionTestPlan,
  result: ConnectionTestResult
): string {
  const verdict =
    result.type === 'SUCCESS'
      ? 'SUCCESS'
      : result.type === 'TIME_OUT'
        ? 'TIMED OUT'
        : result.type === 'FAILURE'
          ? 'FAILED'
          : 'UNKNOWN (Mirth answered in an unexpected shape)';
  const detail = [result.message, result.connectionInfo].filter(Boolean).join(' — ');
  return `${connectorLabel(connector)}: ${verdict} trying to ${plan.attempt}${detail ? ` — ${detail}` : ''}`;
}
