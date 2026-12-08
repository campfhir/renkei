import { matchResumeCode, parseResumeCode, resumeCodeOf } from './resume-code';

const A = '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
const B = '1a2b3c4d-ffff-4a7b-8c9d-0e1f2a3b4c5d';
const C = '9f8e7d6c-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
const chats = [{ id: A }, { id: B }, { id: C }];

describe('a chat’s resume code', () => {
  it('is the head of its id', () => {
    expect(resumeCodeOf(A)).toBe('1a2b3c4d');
  });

  it('is read as typed, whatever the case or dashes', () => {
    expect(parseResumeCode(' 1A2B3C4D ')).toBe('1a2b3c4d');
    expect(parseResumeCode('1a2b3c4d-5e6f')).toBe('1a2b3c4d5e6f');
    expect(parseResumeCode(A)).toBe('1a2b3c4d5e6f4a7b8c9d0e1f2a3b4c5d');
  });

  it('is refused when it is too short or not a code at all', () => {
    expect(parseResumeCode('1a2b3c')).toBeNull();
    expect(parseResumeCode('the-chat')).toBeNull();
    expect(parseResumeCode('')).toBeNull();
  });

  it('names the one chat that starts so', () => {
    expect(matchResumeCode(chats, resumeCodeOf(C))).toEqual({ found: 'one', chat: { id: C } });
    expect(matchResumeCode(chats, 'deadbeef')).toEqual({ found: 'none' });
  });

  it('asks for a longer code when two chats share a head, and a longer one settles it', () => {
    expect(matchResumeCode(chats, '1a2b3c4d')).toEqual({ found: 'several', count: 2 });
    expect(matchResumeCode(chats, '1a2b3c4dffff')).toEqual({ found: 'one', chat: { id: B } });
  });
});
