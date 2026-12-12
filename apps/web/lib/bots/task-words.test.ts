import { isTask, lookedAtLine, taskCount, taskName, taskSource } from './task-words';

describe('the words for a bot’s work', () => {
  it('names a task by how it reached the bot', () => {
    expect(taskSource('chat')).toBe('Asked in a chat');
    expect(taskSource('event')).toBe('From something it watches');
    expect(taskSource('agent')).toBe('Handed over by another bot');
    expect(taskSource('something-new')).toBe('Started');
  });

  it('calls a task by its own name, with how it reached the bot underneath', () => {
    expect(taskName('Reply to Acme about the invoice', 'chat')).toEqual({
      name: 'Reply to Acme about the invoice',
      source: 'Asked in a chat',
    });
  });

  it('calls a task nothing has named by how it reached the bot, with nothing underneath', () => {
    expect(taskName(null, 'manual')).toEqual({ name: 'Started by hand', source: null });
    expect(taskName(undefined, 'schedule')).toEqual({ name: 'On its schedule', source: null });
    expect(taskName('   ', 'event')).toEqual({
      name: 'From something it watches',
      source: null,
    });
  });

  it('does not count looking and finding nothing to do as a task', () => {
    expect(isTask('stopped')).toBe(false);
    expect(isTask('succeeded')).toBe(true);
    expect(isTask('waiting')).toBe(true);
  });

  it('counts tasks in words', () => {
    expect(taskCount(0)).toBe('no tasks');
    expect(taskCount(1)).toBe('1 task');
    expect(taskCount(4)).toBe('4 tasks');
  });

  it('says how much it looked at only when some of it needed nothing', () => {
    expect(lookedAtLine(3, 3)).toBeNull();
    expect(lookedAtLine(23, 3)).toBe(
      'It looked at 23 things and found 3 tasks in them; 20 needed nothing.'
    );
    expect(lookedAtLine(2, 0)).toBe(
      'It looked at 2 things and found nothing to do; 2 needed nothing.'
    );
  });
});
