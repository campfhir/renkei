import { createSseParser } from './sse';

describe('an event stream', () => {
  it('hands on each whole event, with its name and id', () => {
    const parser = createSseParser();
    expect(parser.feed('event: turn\nid: 7\ndata: {"type":"turn_end"}\n\n')).toEqual([
      { event: 'turn', id: '7', data: '{"type":"turn_end"}' },
    ]);
  });

  it('waits for an event split across chunks', () => {
    const parser = createSseParser();
    expect(parser.feed('event: call\ndata: {"id"')).toEqual([]);
    expect(parser.feed(':"a"}\n')).toEqual([]);
    expect(parser.feed('\nevent: cancel\ndata: {}\n\n')).toEqual([
      { event: 'call', id: null, data: '{"id":"a"}' },
      { event: 'cancel', id: null, data: '{}' },
    ]);
  });

  it('says nothing of a keep-alive', () => {
    expect(createSseParser().feed(': ping\n\n')).toEqual([]);
  });

  it('reads lines that end the Windows way', () => {
    expect(createSseParser().feed('event: machine\r\ndata: {"id":"m"}\r\n\r\n')).toEqual([
      { event: 'machine', id: null, data: '{"id":"m"}' },
    ]);
  });
});
