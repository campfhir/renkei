import {
  canSendComment,
  initialReplyRating,
  pressRequest,
  ratedReply,
  ratingBody,
  ratingsByTurn,
  replyRatingReducer,
  type RatedReply,
  type ReplyRatingAction,
  type ReplyRatingState,
} from './reply-rating.model';

const fold = (actions: ReplyRatingAction[], from: ReplyRatingState = initialReplyRating) =>
  actions.reduce(replyRatingReducer, from);

const REPLY: RatedReply = {
  chatId: '00000000-0000-4000-8000-000000000001',
  turnKey: 'turn-1',
  model: 'model-a',
  tools: ['jira_search'],
  prompt: 'What is open?',
  reply: 'Three issues.',
};

describe('rating a reply', () => {
  it('a thumb shows at once and asks the server to save it', () => {
    expect(pressRequest(initialReplyRating, 'up')).toEqual({ kind: 'rate', thumb: 'up' });
    const state = fold([{ type: 'pressed', thumb: 'up' }]);
    expect(state.thumb).toBe('up');
    expect(state.saving).toBe(true);
    expect(fold([{ type: 'saved' }], state).confirmed).toBe('up');
  });

  it('thumbs up asks nothing more; thumbs down opens the comment', () => {
    expect(fold([{ type: 'pressed', thumb: 'up' }]).form).toBeNull();
    expect(fold([{ type: 'pressed', thumb: 'down' }]).form).toEqual({
      comment: '',
      includeText: false,
      sending: false,
    });
  });

  it('pressing the thumb that stands takes the rating back', () => {
    const rated = fold([{ type: 'pressed', thumb: 'up' }, { type: 'saved' }]);
    expect(pressRequest(rated, 'up')).toEqual({ kind: 'unrate' });
    const cleared = fold([{ type: 'pressed', thumb: 'up' }, { type: 'saved' }], rated);
    expect(cleared.thumb).toBeNull();
    expect(cleared.confirmed).toBeNull();
  });

  it('pressing the other thumb changes the rating', () => {
    const rated = fold([{ type: 'pressed', thumb: 'up' }, { type: 'saved' }]);
    expect(pressRequest(rated, 'down')).toEqual({ kind: 'rate', thumb: 'down' });
    expect(fold([{ type: 'pressed', thumb: 'down' }], rated).thumb).toBe('down');
  });

  it('a press while one is being saved does nothing', () => {
    const saving = fold([{ type: 'pressed', thumb: 'up' }]);
    expect(pressRequest(saving, 'down')).toBeNull();
    expect(fold([{ type: 'pressed', thumb: 'down' }], saving)).toBe(saving);
  });

  it('a refused save puts back what stood before and says why', () => {
    const rated = fold([{ type: 'pressed', thumb: 'up' }, { type: 'saved' }]);
    const failed = fold(
      [
        { type: 'pressed', thumb: 'down' },
        { type: 'saveFailed', error: 'Not saved.' },
      ],
      rated
    );
    expect(failed.thumb).toBe('up');
    expect(failed.form).toBeNull();
    expect(failed.error).toBe('Not saved.');
  });

  it('an earlier rating read with the chat shows, unless the person has pressed since', () => {
    expect(fold([{ type: 'loaded', thumb: 'down' }]).thumb).toBe('down');
    const pressed = fold([{ type: 'pressed', thumb: 'up' }]);
    expect(fold([{ type: 'loaded', thumb: 'down' }], pressed).thumb).toBe('up');
  });
});

describe('the comment', () => {
  const open = fold([{ type: 'pressed', thumb: 'down' }, { type: 'saved' }]);

  it('is offered only for a reply that is rated', () => {
    expect(fold([{ type: 'commentOpened' }]).form).toBeNull();
    const up = fold([
      { type: 'pressed', thumb: 'up' },
      { type: 'saved' },
      { type: 'commentOpened' },
    ]);
    expect(up.form).not.toBeNull();
  });

  it('Send waits for words or for the reply to be attached', () => {
    expect(canSendComment(open)).toBe(false);
    expect(canSendComment(fold([{ type: 'commentChanged', comment: '  ' }], open))).toBe(false);
    expect(canSendComment(fold([{ type: 'commentChanged', comment: 'Wrong.' }], open))).toBe(true);
    expect(canSendComment(fold([{ type: 'includeTextChanged', on: true }], open))).toBe(true);
  });

  it('closing it keeps the rating', () => {
    const closed = fold([{ type: 'commentClosed' }], open);
    expect(closed.form).toBeNull();
    expect(closed.thumb).toBe('down');
  });

  it('a sent comment closes the dialog; a refused one stays open with the words and the reason', () => {
    const sent = fold(
      [{ type: 'commentChanged', comment: 'Wrong project.' }, { type: 'commentSent' }],
      open
    );
    expect(canSendComment(sent)).toBe(false);
    expect(fold([{ type: 'commentAnswered', ok: true }], sent).form).toBeNull();
    const refused = fold([{ type: 'commentAnswered', ok: false, error: 'Not sent.' }], sent);
    expect(refused.form).toEqual({ comment: 'Wrong project.', includeText: false, sending: false });
    expect(refused.error).toBe('Not sent.');
  });
});

describe('what a rating sends', () => {
  it('names the reply, its model and its tools, and none of the words', () => {
    expect(ratingBody(REPLY, 'down', null)).toEqual({
      chatId: REPLY.chatId,
      turnKey: 'turn-1',
      rating: 'down',
      model: 'model-a',
      tools: ['jira_search'],
      comment: '',
      includeText: false,
    });
  });

  it('carries the comment, and the question and reply only when the box is ticked', () => {
    const plain = ratingBody(REPLY, 'down', { comment: ' Wrong. ', includeText: false });
    expect(plain.comment).toBe('Wrong.');
    expect(plain).not.toHaveProperty('reply');
    const withText = ratingBody(REPLY, 'down', { comment: '', includeText: true });
    expect(withText).toMatchObject({
      includeText: true,
      prompt: 'What is open?',
      reply: 'Three issues.',
    });
  });

  it('reads the model and each tool once from the turn’s rows', () => {
    const reply = ratedReply({
      chatId: REPLY.chatId,
      turnKey: 'turn-1',
      prompt: 'q',
      reply: 'a',
      replies: [
        {
          model: null,
          blocks: [
            { type: 'tool_use', id: '1', name: 'jira_search', input: {} },
            { type: 'tool_use', id: '2', name: 'jira_get_issue', input: {} },
          ],
        },
        {
          model: 'model-a',
          blocks: [
            { type: 'tool_use', id: '3', name: 'jira_search', input: {} },
            { type: 'text', text: 'a' },
          ],
        },
      ],
    });
    expect(reply.model).toBe('model-a');
    expect(reply.tools).toEqual(['jira_search', 'jira_get_issue']);
  });

  it('reads a person’s ratings by turn and ignores what is not one', () => {
    const map = ratingsByTurn([
      { turnKey: 'a', rating: 'up' },
      { turnKey: 'b', rating: 'sideways' },
      null,
    ]);
    expect([...map]).toEqual([['a', 'up']]);
    expect(ratingsByTurn('nope').size).toBe(0);
  });
});
