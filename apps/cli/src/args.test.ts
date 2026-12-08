import { parseArgs, Quit } from './args';

describe('the command line', () => {
  it('starts a new chat when given nothing', () => {
    expect(parseArgs([])).toMatchObject({ command: 'chat', code: null, prompt: null });
  });

  it('resumes a chat by its code, with or without a message to send', () => {
    expect(parseArgs(['resume', '1a2b3c4d'])).toMatchObject({
      command: 'resume',
      code: '1a2b3c4d',
    });
    expect(parseArgs(['resume', '1a2b3c4d', '-p', 'run the tests'])).toMatchObject({
      command: 'resume',
      code: '1a2b3c4d',
      prompt: 'run the tests',
    });
  });

  it('sends one message and exits', () => {
    expect(parseArgs(['-p', 'hello'])).toMatchObject({ command: 'chat', prompt: 'hello' });
  });

  it('signs in to a server', () => {
    expect(parseArgs(['login', '--server', 'https://renkei.example.com'])).toMatchObject({
      command: 'login',
      server: 'https://renkei.example.com',
    });
  });

  it('refuses a word it does not know', () => {
    expect(() => parseArgs(['--frobnicate'])).toThrow(Quit);
  });
});
