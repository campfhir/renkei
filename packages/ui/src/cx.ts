/** example: `cx('p-4', wide && 'w-full')`: the false and empty ones are dropped. */
export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}
