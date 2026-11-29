/** Class names joined, the false and empty ones dropped: `cx('p-4', wide && 'w-full')`. */
export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}
