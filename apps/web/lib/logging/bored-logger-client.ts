'use client';

// why: keeps server-only imports (PostgresAdapter, pg) away from client
// components, which import the bored-logs UI from here.

export {
  LogTable,
  LogSearchBar,
  LogLevelFilter,
  LogDateRangePicker,
  LogCard,
  PurgeLogsDialog,
  LogTableRow,
  LogTableRowExpanded,
  LogTableRowGroup,
  LogSearchSyntaxHelp,
  formatTimestamp,
  DEFAULT_QUICK_RANGES,
} from '@campfhir/bored-logs/components';
export type {
  LogTableProps,
  LogSearchBarProps,
  LogLevelFilterProps,
  LogDateRangePickerProps,
  LogCardProps,
  LogTableRowProps,
  LogTableRowExpandedProps,
  LogTableRowGroupProps,
  ExtraColumn,
  LogCardField,
  LogDateRange,
  QuickRange,
  SortState,
  FilterExpr,
  LogQueryToken,
} from '@campfhir/bored-logs/components';
