/**
 * Whose name a bot's notes are filed under. A person's bot files them
 * under its owner's email; a bot the organization owns has no person
 * behind it, and files them under the organization's own subject.
 */

import { registerDataStore, resetDataStore } from '@renkei/db';
import { fakeDataStore } from '@renkei/db/testing';
import { ORGANIZATION_BOT_SUBJECT } from '@renkei/agents';
import { noteRefId, ownerOfNoteRefId } from '@renkei/knowledge';
import { noteOwnerOf } from './agent-notes';

describe('noteOwnerOf', () => {
  afterEach(() => resetDataStore());

  it("files a person's bot's notes under the owner's email", async () => {
    registerDataStore(
      fakeDataStore({
        identities: {
          get: async (subject) => ({
            subject,
            email: 'ada@example.com',
            displayName: 'Ada Lovelace',
            idpGroups: [],
          }),
        },
      })
    );
    expect(await noteOwnerOf('subject-ada')).toBe('ada@example.com');
  });

  it('has nowhere to file them when the owner has no email on record', async () => {
    registerDataStore(fakeDataStore({ identities: { get: async () => null } }));
    expect(await noteOwnerOf('subject-nobody')).toBeNull();
  });

  it("files an organization bot's notes under the organization, asking for no one's email", async () => {
    // The fake throws on any call it was not given: no identity is read.
    registerDataStore(fakeDataStore({}));
    expect(await noteOwnerOf(ORGANIZATION_BOT_SUBJECT)).toBe(ORGANIZATION_BOT_SUBJECT);
  });

  it("gives an organization bot's note an owner no person's email can equal", () => {
    const ref = noteRefId(ORGANIZATION_BOT_SUBJECT, 'note-1');
    expect(ownerOfNoteRefId(ref)).toBe(ORGANIZATION_BOT_SUBJECT);
    expect(ORGANIZATION_BOT_SUBJECT).not.toContain('@');
  });
});
