/**
 * example: a file keeps its own name; a folder is `<folder>.zip`; the whole
 * checkout is `<repo>.zip`.
 */
export function downloadName(path: string, repoFullName: string, kind: 'file' | 'dir'): string {
  const last = (value: string) => value.slice(value.lastIndexOf('/') + 1);
  if (kind === 'file') return last(path) || 'file';
  return `${path ? last(path) : last(repoFullName) || 'checkout'}.zip`;
}
