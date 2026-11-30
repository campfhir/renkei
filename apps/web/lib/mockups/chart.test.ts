/**
 * A chart in a chat: the request the model makes becomes a live mockup
 * whose code the app wrote, with the rows in it as data.
 */

import { buildMockupDocument } from './document';
import {
  CHART_TOOL,
  CHART_WIDTH,
  drawsMockup,
  isChartResultTool,
  mockupOfStep,
  parseChartRequest,
} from './chart';
import { followsTheme } from './request';
import { offeredQuestion } from './message';

const SALES = {
  kind: 'bar',
  title: 'Sales by quarter',
  columns: ['Quarter', 'North', 'South'],
  rows: [
    ['Q1', 10, 5],
    ['Q2', 20, 8],
  ],
};

describe('a chart request', () => {
  it('becomes a live card that follows the person’s theme', () => {
    const parsed = parseChartRequest(SALES);
    if (!parsed.ok) throw new Error(parsed.message);
    expect(parsed.request).toMatchObject({
      title: 'Sales by quarter',
      format: 'react',
      width: CHART_WIDTH,
      interactive: true,
    });
    expect(followsTheme(parsed.request)).toBe(true);
  });

  it('carries its rows as data, never as code', () => {
    const parsed = parseChartRequest({
      ...SALES,
      rows: [['</script><script>alert(1)</script>', 1, 2]],
      title: '`${alert(1)}`',
    });
    if (!parsed.ok) throw new Error(parsed.message);
    // One JSON literal on one line: the cell is a string in it, whatever it says.
    const literal = parsed.request.source.split('\n')[1];
    expect(literal.startsWith('const spec = {')).toBe(true);
    expect(JSON.parse(literal.slice('const spec = '.length, -1)).rows[0][0]).toBe(
      '</script><script>alert(1)</script>'
    );
  });

  it('builds into a document, with the cell’s markup unable to end the script', async () => {
    const parsed = parseChartRequest({
      ...SALES,
      rows: [['</script><script>alert(1)</script>', 1, 2]],
    });
    if (!parsed.ok) throw new Error(parsed.message);
    const built = await buildMockupDocument(parsed.request, 'dark');
    if (!built.ok) throw new Error(built.message);
    expect(built.html).not.toContain('</script><script>alert(1)');
    expect(built.html).toContain("setAttribute('data-theme','dark')");
  });

  it('says what is wrong with one that cannot be drawn', () => {
    expect(parseChartRequest({ ...SALES, kind: 'pie' })).toMatchObject({ ok: false });
  });

  it('refuses data too large for one view', () => {
    const rows = Array.from({ length: 2000 }, (_, index) => [`Row ${index}`, 'x'.repeat(300), 1]);
    const parsed = parseChartRequest({ kind: 'table', columns: ['A', 'B', 'C'], rows });
    expect(parsed).toMatchObject({ ok: false, message: expect.stringMatching(/too large/) });
  });
});

describe('which calls draw a card', () => {
  it('a mockup, a chart and the tools that fetch their own rows; any other tool does not', () => {
    expect(drawsMockup('chat_show_mockup')).toBe(true);
    expect(drawsMockup(CHART_TOOL)).toBe(true);
    expect(drawsMockup('powerbi_show_visual')).toBe(true);
    expect(drawsMockup('chat_ask_form')).toBe(false);
    expect(mockupOfStep('chat_ask_form', SALES, { chart: SALES })).toBeNull();
  });

  it('a chart the model gave the rows of is drawn from the call', () => {
    expect(mockupOfStep(CHART_TOOL, SALES, undefined)).toMatchObject({
      ok: true,
      request: { title: 'Sales by quarter', interactive: true },
    });
  });
});

describe('a chart a tool fetched the rows for', () => {
  it('is drawn from the tool’s result, for the tools named here and no other', () => {
    expect(isChartResultTool('powerbi_show_visual')).toBe(true);
    expect(mockupOfStep('powerbi_show_visual', {}, { chart: SALES })).toMatchObject({
      ok: true,
      request: { title: 'Sales by quarter', interactive: true },
    });
    // Another tool's result is not a chart, whatever it holds.
    expect(mockupOfStep('some_other_tool', {}, { chart: SALES })).toBeNull();
  });

  it('the chat’s chart tool, given a file to read, is drawn from its result too', () => {
    const call = { kind: 'bar', title: 'From a file', source: { filename: 'sales.csv' } };
    expect(mockupOfStep(CHART_TOOL, call, { chart: SALES })).toMatchObject({
      ok: true,
      request: { title: 'Sales by quarter' },
    });
  });

  it('a result that holds no chart draws nothing', () => {
    expect(mockupOfStep('powerbi_show_visual', SALES, undefined)).toBeNull();
    expect(mockupOfStep('powerbi_show_visual', {}, { rows: [] })).toBeNull();
  });
});

describe('a question a mockup offers the chat', () => {
  it('is one line of plain text', () => {
    expect(offeredQuestion('  Why did\nQ3 drop?\t ')).toBe('Why did Q3 drop?');
  });

  it('loses control characters and the marks that reorder text', () => {
    expect(offeredQuestion('Pay \u202eecioval\u202c now\u0007')).toBe('Pay ecioval now');
  });

  it('is cut to length', () => {
    expect(offeredQuestion('a'.repeat(900))).toHaveLength(500);
  });

  it('is nothing when there is nothing to ask, or it is not text', () => {
    expect(offeredQuestion('   \n ')).toBeNull();
    expect(offeredQuestion({ text: 'hi' })).toBeNull();
  });
});
