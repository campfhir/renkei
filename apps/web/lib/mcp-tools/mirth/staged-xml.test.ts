/** XML documents cross in staged files: what counts as one, and what a file is called. */

import { memoryXmlFiles } from './memory-xml-files';
import { stagedLine, xmlArg, xmlFilename, xmlOf } from './staged-xml';

const bytes = (text: string) => new TextEncoder().encode(text);

describe('xmlOf', () => {
  it('reads a document, without the space or byte-order mark around it', () => {
    expect(xmlOf(bytes('﻿\n<channel><id>c1</id></channel>\n'), 'ADT In.xml', 1000)).toEqual({
      ok: true,
      xml: '<channel><id>c1</id></channel>',
      filename: 'ADT In.xml',
    });
  });

  it('refuses an empty file, by name', () => {
    expect(xmlOf(bytes(''), 'a.xml', 1000)).toEqual({ ok: false, message: '"a.xml" is empty.' });
  });

  it('refuses a file over the limit and says both sizes', () => {
    const read = xmlOf(bytes('<a>too long</a>'), 'a.xml', 5);
    expect(read).toEqual({
      ok: false,
      message: '"a.xml" is 15 bytes, over the 5-byte limit for a document sent to Mirth.',
    });
  });

  it('refuses bytes that are not UTF-8 text', () => {
    expect(xmlOf(new Uint8Array([0x3c, 0xff, 0xfe]), 'a.bin', 1000)).toEqual({
      ok: false,
      message: '"a.bin" is not UTF-8 text.',
    });
  });

  it('refuses text that is not XML', () => {
    expect(xmlOf(bytes('{"channel":{}}'), 'a.json', 1000)).toEqual({
      ok: false,
      message: '"a.json" is not an XML document.',
    });
  });
});

describe('naming', () => {
  it('names a document argument after the staged file that carries it', () => {
    expect(xmlArg('alertModel')).toBe('alertModelFileId');
  });

  it('makes a filename the scratch space takes from whatever Mirth calls the thing', () => {
    expect(xmlFilename('ADT In')).toBe('ADT In.xml');
    expect(xmlFilename('Lab/Results: 2 <prod>')).toBe('Lab-Results- 2 -prod.xml');
    expect(xmlFilename('///')).toBe('mirth.xml');
    expect(xmlFilename('x'.repeat(200))).toHaveLength(84);
  });

  it('says where a staged document went and what takes it next', async () => {
    const staged = await memoryXmlFiles().stage('ADT In', '<channel/>');
    expect(staged.ok && stagedLine('Channel "ADT In"', staged)).toBe(
      'Channel "ADT In" staged as "ADT In.xml" — file file-1 — 10 bytes. sandbox_run_python ' +
        'edits it and stages the result; give that file id to the tool that saves it. ' +
        'sandbox_read_file reads it as text.'
    );
  });
});
