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
