const KB = 1_024;
const MB = 1_048_576;
const GB = 1_073_741_824;
const TB = 1_099_511_627_776;

const UNITS: Record<string, number> = { b: 1, kb: KB, mb: MB, gb: GB, tb: TB };

/**
 * A size typed as a person writes it: "70MB", "2 GB", "1.5TB", "512kb", or a bare
 * byte count. Units are binary, matching the rest of the app (1MB is
 * 1,048,576 bytes). Null when the text is not a size, or is not a whole
 * byte count.
 */
export function parseByteSize(text: string): number | null {
  const match = /^\s*(\d+(?:\.\d+)?)\s*([kmgt]?b)?\s*$/i.exec(text);
  if (!match) return null;
  const unit = UNITS[(match[2] ?? 'b').toLowerCase()];
  const bytes = Math.round(Number(match[1]) * unit);
  return Number.isSafeInteger(bytes) ? bytes : null;
}

/** The largest unit the byte count divides into evenly: 73400320 is "70MB". */
export function formatByteSize(bytes: number): string {
  if (bytes >= TB && bytes % TB === 0) return `${bytes / TB}TB`;
  if (bytes >= GB && bytes % GB === 0) return `${bytes / GB}GB`;
  if (bytes >= MB && bytes % MB === 0) return `${bytes / MB}MB`;
  if (bytes >= KB && bytes % KB === 0) return `${bytes / KB}KB`;
  return `${bytes}`;
}

const PB = 1_125_899_906_842_624;

/**
 * A size for a person to read at a glance, rounded to the largest unit
 * it reaches: "812 B", "2.5 MB", "3 GB", "1.2 TB", "4 PB". One decimal
 * past a kilobyte, dropped when it is zero.
 */
export function readableByteSize(bytes: number): string {
  if (bytes < KB) return `${bytes} B`;
  const [unit, name] =
    bytes < MB
      ? [KB, 'KB']
      : bytes < GB
        ? [MB, 'MB']
        : bytes < TB
          ? [GB, 'GB']
          : bytes < PB
            ? [TB, 'TB']
            : [PB, 'PB'];
  const rounded = Math.round((bytes / unit) * 10) / 10;
  return `${rounded} ${name}`;
}
