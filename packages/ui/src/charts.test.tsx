/**
 * What the charts draw, as markup: a mark per value, a legend only where
 * there is more than one series, every value reachable without a pointer,
 * and a chart request drawn as the kind it asks for.
 */

import { renderToStaticMarkup } from 'react-dom/server';
import {
  BarChart,
  ChartView,
  DataTable,
  DonutChart,
  HorizontalBarChart,
  Legend,
  LineChart,
  ShareBar,
  Sparkline,
  Stat,
  askChat,
  canAskChat,
  seriesBgClass,
  parseChartSpec,
  type ChartData,
  type ChartSpec,
} from './index';

const html = renderToStaticMarkup;
const count = (markup: string, piece: string) => markup.split(piece).length - 1;

const SALES: ChartData = {
  categories: ['Q1', 'Q2', 'Q3'],
  series: [
    { name: 'North', values: [10, 20, 30] },
    { name: 'South', values: [5, null, 15] },
  ],
};
const ONE: ChartData = { categories: SALES.categories, series: [SALES.series[0]] };

function spec(input: unknown): ChartSpec {
  const parsed = parseChartSpec(input);
  if (!parsed.ok) throw new Error(parsed.message);
  return parsed.spec;
}

describe('BarChart', () => {
  it('draws a bar per value, each named with its number for a screen reader', () => {
    const markup = html(<BarChart data={SALES} />);
    expect(count(markup, '<path')).toBe(5);
    expect(markup).toContain('aria-label="North, Q1: 10"');
    expect(markup).toContain('aria-label="South, Q3: 15"');
  });

  it('names its categories and round numbers on the axis', () => {
    const markup = html(<BarChart data={SALES} />);
    for (const label of ['Q1', 'Q2', 'Q3', '>0<', '>10<', '>20<', '>30<']) {
      expect(markup).toContain(label);
    }
  });

  it('has a legend for two series and none for one', () => {
    expect(html(<BarChart data={SALES} />)).toContain('title="Hide South"');
    expect(html(<BarChart data={ONE} />)).not.toContain('title="Hide');
  });

  it('gives each series its own colour, the first blue', () => {
    const markup = html(<BarChart data={SALES} />);
    expect(markup).toContain('fill-[#257de0]');
    expect(markup).toContain('fill-[#f47230]');
  });

  it('its marks are buttons only when a press is heard', () => {
    expect(html(<BarChart data={ONE} />)).not.toContain('role="button"');
    expect(html(<BarChart data={ONE} onPick={() => undefined} />)).toContain('role="button"');
  });
});

describe('LineChart', () => {
  it('draws a line per series and breaks it at a gap', () => {
    const markup = html(<LineChart data={SALES} />);
    // North is one run; South's two values have a gap between, so two dots.
    expect(count(markup, 'stroke-linejoin="round"')).toBe(1);
    expect(markup).toContain('stroke-[#257de0]');
  });

  it('as an area, washes under the line', () => {
    expect(html(<LineChart data={ONE} area />)).toContain('opacity-10');
    expect(html(<LineChart data={ONE} />)).not.toContain('opacity-10');
  });
});

describe('HorizontalBarChart', () => {
  it('draws a row per category with its number beside the bar', () => {
    const markup = html(<HorizontalBarChart data={ONE} />);
    expect(markup).toContain('aria-label="North, Q3: 30"');
    // The longest bar fills its track.
    expect(markup).toContain('width:100%');
  });
});

describe('ShareBar', () => {
  const parts = [
    { name: 'Web', value: 60 },
    { name: 'Store', value: 40 },
  ];

  it('gives each part a block as wide as its share, with its share printed', () => {
    const markup = html(<ShareBar parts={parts} />);
    expect(markup).toContain('width:60%');
    expect(markup).toContain('>60%<');
    expect(markup).toContain('aria-label="Store: 40, 40%"');
  });

  it('lists the parts by name with their amounts', () => {
    const markup = html(<ShareBar parts={parts} />);
    expect(markup).toContain('>Web<');
    expect(markup).toContain('>Store<');
  });
});

describe('DonutChart', () => {
  const parts = [
    { name: 'Web', value: 60 },
    { name: 'Store', value: 40 },
  ];

  it('draws a segment per part, named with its amount and share', () => {
    const markup = html(<DonutChart parts={parts} />);
    expect(count(markup, '<path')).toBe(2);
    expect(markup).toContain('aria-label="Web: 60, 60%"');
    expect(markup).toContain('aria-label="Store: 40, 40%"');
  });

  it('says the total in the middle, and lists the parts with their shares', () => {
    const markup = html(<DonutChart parts={parts} totalLabel="Orders" />);
    expect(markup).toContain('>100<');
    expect(markup).toContain('>Orders<');
    expect(markup).toContain('>40%<');
  });
});

describe('Stat and Sparkline', () => {
  it('shows what the number is, the number shortened, and how it moved', () => {
    const markup = html(
      <Stat label="Revenue" value={12_900} delta="+4.2%" deltaTone="good" deltaLabel="vs May" />
    );
    expect(markup).toContain('Revenue');
    expect(markup).toContain('12.9K');
    // The full number is one hover away.
    expect(markup).toContain('title="12,900"');
    expect(markup).toContain('text-green-700');
    expect(markup).toContain('vs May');
  });

  it('a missing number is a dash, and text is shown as given', () => {
    expect(html(<Stat label="Orders" value={null} />)).toContain('–');
    expect(html(<Stat label="Status" value="On track" />)).toContain('On track');
  });

  it('a sparkline of no numbers draws nothing', () => {
    expect(html(<Sparkline values={[null, null]} />)).toBe('');
    expect(html(<Sparkline values={[1, 3, 2]} />)).toContain('<path');
  });
});

describe('Legend', () => {
  it('only names the series when there is nothing to press', () => {
    const markup = html(<Legend names={['North', 'South']} />);
    expect(markup).not.toContain('<button');
    expect(markup).toContain('North');
  });

  it('strikes a hidden series through', () => {
    const markup = html(
      <Legend names={['North', 'South']} hidden={new Set([1])} onToggle={() => undefined} />
    );
    expect(markup).toContain('title="Show South"');
    expect(markup).toContain('line-through');
  });
});

describe('DataTable', () => {
  const rows = Array.from({ length: 12 }, (_, index) => [`Item ${index + 1}`, index * 1000]);

  it('shows a page of rows, numbers set right, and which rows they are', () => {
    const markup = html(<DataTable columns={['Name', 'Amount']} rows={rows} />);
    expect(count(markup, '<tr')).toBe(11);
    expect(markup).toContain('1–10 of 12');
    expect(markup).toContain('>9,000<');
    expect(markup).toContain('text-right tabular-nums');
  });

  it('has a search box once there is more than a page', () => {
    expect(html(<DataTable columns={['Name', 'Amount']} rows={rows} />)).toContain(
      'aria-label="Search the table"'
    );
    expect(html(<DataTable columns={['Name', 'Amount']} rows={rows.slice(0, 3)} />)).not.toContain(
      'aria-label="Search the table"'
    );
  });
});

describe('ChartView', () => {
  const sales = {
    title: 'Sales by quarter',
    subtitle: 'Units',
    note: 'Power BI · Sales · read 30 Nov 2026',
    columns: ['Quarter', 'North', 'South'],
    rows: [
      ['Q1', 10, 5],
      ['Q2', 20, 8],
    ],
  };

  it('draws the request with its title, where the data is from, and a switch to a table', () => {
    const markup = html(<ChartView spec={spec({ ...sales, kind: 'bar' })} />);
    expect(markup).toContain('Sales by quarter');
    expect(markup).toContain('Units');
    expect(markup).toContain('Power BI · Sales · read 30 Nov 2026');
    expect(markup).toContain('>Table<');
    expect(markup).toContain('aria-label="North, Q1: 10"');
  });

  it('frameless, it leaves the title and the box to whatever shows it', () => {
    const markup = html(<ChartView spec={spec({ ...sales, kind: 'bar' })} frameless />);
    expect(markup).not.toContain('Sales by quarter');
    expect(markup).not.toContain('rounded-lg border');
    expect(markup).toContain('Units');
    expect(markup).toContain('>Table<');
  });

  it('a table has no switch: it is the table', () => {
    const markup = html(<ChartView spec={spec({ ...sales, kind: 'table' })} />);
    expect(markup).not.toContain('>Chart<');
    expect(markup).toContain('<table');
  });

  it('headline numbers are tiles', () => {
    const markup = html(
      <ChartView spec={spec({ ...sales, kind: 'stats', rows: [['2026', 1200, 34]] })} />
    );
    expect(markup).toContain('North');
    expect(markup).toContain('1,200');
  });
});

describe('asking the chat', () => {
  it('outside a preview there is no chat to ask', () => {
    expect(canAskChat()).toBe(false);
    expect(askChat('Why did Q3 drop?')).toBe(false);
  });
});

describe('seriesBgClass', () => {
  it('gives each series its own colour, in both themes, and goes round after the eighth', () => {
    const first = seriesBgClass(0);
    expect(first).toMatch(/^bg-\S+ dark:bg-\S+$/);
    expect(new Set([0, 1, 2, 3, 4, 5, 6, 7].map(seriesBgClass)).size).toBe(8);
    expect(seriesBgClass(8)).toBe(first);
  });
});
