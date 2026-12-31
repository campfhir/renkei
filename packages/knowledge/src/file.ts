/**
 * Files in the knowledge index: what a person uploaded or a chat made,
 * one entry each, built from the file's name and its digest (never its
 * text, which stays sealed under the file's own key). The worker's file
 * index sweep writes the entries; the web app's verifier decides who is
 * shown one.
 *
 * The ref is the file's id. The entry's scope key is the file's owner: a
 * search proposes a person their own files.
 */
export const FILE_KNOWLEDGE_PROVIDER = 'artifact';

/**
 * Files on a network share in the knowledge index: one entry each, built
 * from the file's name and the folder it is in, never its contents. The
 * worker's share index sweep writes them from what the people connected
 * to the share can list; the web app's verifier shows a person an entry
 * only when their own account on the share can see the file.
 *
 * The ref is the share's id and the file's path. The entry's scope key is
 * the share's id: a search proposes a person the shares they connected.
 */
export const SHARE_KNOWLEDGE_PROVIDER = 'fileshare';

export function shareFileRef(shareId: string, path: string): string {
  return `${shareId}:${path}`;
}
