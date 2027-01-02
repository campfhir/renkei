import {
  groupLocked,
  groupTick,
  locked,
  pick,
  pickGroup,
  summary,
  ticked,
  type ChecklistGroup,
} from './permission-checklist.model';

const chat: ChecklistGroup = {
  group: 'Chat',
  permissions: [
    { id: 'chat.use', label: 'Chat' },
    { id: 'chat.share', label: 'Share chats' },
    { id: 'chat.voice', label: 'Voice' },
  ],
};
const bots: ChecklistGroup = {
  group: 'Bots',
  permissions: [
    { id: 'bots.use', label: 'Use bots' },
    { id: 'bots.make', label: 'Make bots' },
  ],
};

describe('a group’s box', () => {
  it('is on when all of the group is ticked, in between for some of it, off for none', () => {
    expect(groupTick(chat, [])).toBe('none');
    expect(groupTick(chat, ['chat.use'])).toBe('some');
    expect(groupTick(chat, ['chat.use', 'chat.share', 'chat.voice'])).toBe('all');
  });

  it('pressed on a group not wholly ticked ticks the rest of it, and leaves other groups', () => {
    expect(pickGroup(['bots.use', 'chat.voice'], chat).sort()).toEqual([
      'bots.use',
      'chat.share',
      'chat.use',
      'chat.voice',
    ]);
  });

  it('pressed on a group wholly ticked unticks it', () => {
    expect(pickGroup(['bots.use', 'chat.use', 'chat.share', 'chat.voice'], chat)).toEqual([
      'bots.use',
    ]);
  });
});

describe('one permission', () => {
  it('is ticked and unticked on its own', () => {
    expect(pick(['chat.use'], 'chat.share', true)).toEqual(['chat.use', 'chat.share']);
    expect(pick(['chat.use', 'chat.share'], 'chat.use', false)).toEqual(['chat.share']);
    expect(pick(['chat.use'], 'chat.use', true)).toEqual(['chat.use']);
  });
});

describe('on a person, what their roles give', () => {
  const given = ['chat.use', 'bots.use', 'bots.make'];

  it('shows ticked and cannot be unticked or picked again', () => {
    expect(ticked('chat.use', [], given)).toBe(true);
    expect(locked('chat.use', given)).toBe(true);
    expect(pick([], 'chat.use', true, given)).toEqual([]);
  });

  it('counts toward the group’s box, which then picks only what is left', () => {
    expect(groupTick(chat, [], given)).toBe('some');
    expect(pickGroup([], chat, given)).toEqual(['chat.share', 'chat.voice']);
    expect(groupTick(chat, ['chat.share', 'chat.voice'], given)).toBe('all');
    expect(pickGroup(['chat.share', 'chat.voice'], chat, given)).toEqual([]);
  });

  it('leaves a group with nothing to pick when it gives all of it', () => {
    expect(groupLocked(bots, given)).toBe(true);
    expect(groupLocked(chat, given)).toBe(false);
  });
});

describe('what is held, in a line', () => {
  it('names each group, with how much of it when not all', () => {
    expect(summary([chat, bots], ['chat.use', 'bots.use', 'bots.make'])).toBe(
      'Chat (1 of 3), Bots'
    );
  });

  it('is Everything for the role that holds it all, and Nothing for none', () => {
    expect(summary([chat, bots], ['*'])).toBe('Everything');
    expect(summary([chat, bots], [])).toBe('Nothing');
  });
});
