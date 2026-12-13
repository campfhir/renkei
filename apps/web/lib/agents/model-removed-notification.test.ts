import { modelRemovedHeadline, modelRemovedUses } from './model-removed-notification';

const none = { preference: false, codePreference: false, spaces: 0, chats: 0, agents: 0 };

describe('the "your model changed" note', () => {
  it('names what was removed, what replaced it and for what of theirs', () => {
    expect(
      modelRemovedHeadline({
        label: 'Fable',
        replacementLabel: 'Opus',
        preference: true,
        codePreference: true,
        spaces: 2,
        chats: 3,
        agents: 1,
      })
    ).toBe(
      'An administrator removed the model "Fable". "Opus" replaced it for your preferred chat model, your preferred code space model, 2 spaces, 3 chats and 1 bot.'
    );
  });

  it('counts one thing as one thing, and leaves out what was not touched', () => {
    expect(
      modelRemovedHeadline({ ...none, label: 'Fable', replacementLabel: 'Opus', chats: 1 })
    ).toBe('An administrator removed the model "Fable". "Opus" replaced it for 1 chat.');
    expect(
      modelRemovedHeadline({
        ...none,
        label: 'Fable',
        replacementLabel: 'Opus',
        preference: true,
        agents: 2,
      })
    ).toBe(
      'An administrator removed the model "Fable". "Opus" replaced it for your preferred chat model and 2 bots.'
    );
  });

  it('names the code space preference on its own', () => {
    expect(
      modelRemovedHeadline({
        ...none,
        label: 'Fable',
        replacementLabel: 'Opus',
        codePreference: true,
      })
    ).toBe(
      'An administrator removed the model "Fable". "Opus" replaced it for your preferred code space model.'
    );
  });

  it("says the organization's default when no replacement was picked", () => {
    expect(
      modelRemovedHeadline({ ...none, label: 'Fable', replacementLabel: null, preference: true })
    ).toBe(
      'An administrator removed the model "Fable". The organization\'s default model replaced it for your preferred chat model.'
    );
  });
});

describe('who a removal touches', () => {
  it('joins who prefers the model with whose things were set to it, by subject', () => {
    expect(
      modelRemovedUses(
        [
          { subject: 'bob', spaces: 1, chats: 0, agents: 0 },
          { subject: 'ann', spaces: 0, chats: 2, agents: 1 },
        ],
        ['cat', 'ann'],
        ['dee', 'bob']
      )
    ).toEqual([
      { subject: 'ann', spaces: 0, chats: 2, agents: 1, preference: true, codePreference: false },
      { subject: 'bob', spaces: 1, chats: 0, agents: 0, preference: false, codePreference: true },
      { subject: 'cat', spaces: 0, chats: 0, agents: 0, preference: true, codePreference: false },
      { subject: 'dee', spaces: 0, chats: 0, agents: 0, preference: false, codePreference: true },
    ]);
  });
});
