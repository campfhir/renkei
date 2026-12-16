import { CONNECTOR_CATALOG } from '@/lib/connector-catalog';
import type { ToolOption } from './default-tools-form.model';

export function chatToolOptions(
  connectors: { key: string; count: number; core: boolean }[]
): ToolOption[] {
  return connectors.map((option) => {
    const entry = CONNECTOR_CATALOG.find((found) => found.capabilityKey === option.key);
    return {
      key: option.key,
      label: entry?.label ?? option.key,
      summary: entry?.summary ?? '',
      keywords: entry?.keywords ?? [],
      count: option.count,
    };
  });
}
