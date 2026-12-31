/**
 * The chat composer's behaviour (composer.model.ts), as a person writing a
 * message would describe it: staging files (chips or one counter, the
 * mass-upload warning, the space question, OCR), the button in the send
 * slot (Stop vs Queue vs Send), what Send does with files still being
 * placed, the queue row, and dictation into the box. The browser specs
 * (mass-upload, chat-compaction, composer-tools-menu) keep the screenshots,
 * the phone-width fit and one real upload and queue each.
 */

import type { AttachmentView } from '@/lib/chat/views';
import {
  FOLD_AT,
  OCR_BATCH,
  appendSpoken,
  batchWarning,
  composerReducer,
  dropQuestion,
  dropShown,
  extractStatusLabel,
  filesChosen,
  hasDraft,
  initialComposer,
  suggestionRow,
  insertPrompt,
  needsOcr,
  ocrBatches,
  placeholder,
  problemShown,
  proceedWith,
  queueRow,
  readyToSendAfterUpload,
  dropSwitch,
  switchDestination,
  sendButton,
  sendStep,
  stopBesideSend,
  sizeOf,
  stagingRow,
  type ComposerAction,
  type ComposerState,
  type NamedFile,
} from './composer.model';

const THRESHOLD = 10;

const file = (name: string): NamedFile => ({ name });
const files = (count: number, prefix = 'applicant') =>
  Array.from({ length: count }, (_, index) => file(`${prefix}-${index + 1}.pdf`));
const attachment = (id: string, more: Partial<AttachmentView> = {}): AttachmentView => ({
  id,
  filename: `${id}.pdf`,
  contentType: 'application/pdf',
  sizeBytes: 100,
  extractStatus: 'done',
  ...more,
});

const run = (actions: ComposerAction[], from: ComposerState = initialComposer(undefined)) =>
  actions.reduce(composerReducer, from);

/** Choose files outside a space and fold in whatever that leads to. */
function choose(state: ComposerState, chosen: NamedFile[]): ComposerState {
  const action = filesChosen(state, chosen, {
    inSpace: false,
    remembered: null,
    threshold: THRESHOLD,
  });
  return action ? composerReducer(state, action) : state;
}

/** Every file of an upload under way answered, successfully. */
function uploaded(state: ComposerState, ids: string[]): ComposerState {
  return run(
    [
      ...ids.map((id): ComposerAction => ({ type: 'fileUploaded', attachment: attachment(id) })),
      { type: 'uploadSettled', count: ids.length },
    ],
    state
  );
}

describe('the box', () => {
  it('starts with the saved draft, or empty', () => {
    expect(initialComposer('Half a thought').text).toBe('Half a thought');
    expect(initialComposer(undefined).text).toBe('');
  });

  it('editing an earlier message fills the box with it; cancelling empties it', () => {
    const editing = run([{ type: 'editStarted', text: 'What I asked before' }]);
    expect(editing.text).toBe('What I asked before');
    expect(run([{ type: 'editCancelled' }], editing).text).toBe('');
  });

  it('a prompt from the library goes on its own line below what is typed', () => {
    expect(insertPrompt('', 'Summarise this.')).toBe('Summarise this.');
    expect(insertPrompt('Hello', 'Summarise this.')).toBe('Hello\nSummarise this.');
    const picked = run([
      { type: 'typed', text: 'Hello' },
      { type: 'promptsOpened' },
      { type: 'promptPicked', body: 'Summarise this.' },
    ]);
    expect(picked.text).toBe('Hello\nSummarise this.');
    expect(picked.prompts).toBe(false);
  });

  it('a question a chart offers fills an empty box, and goes below a draft without touching it', () => {
    expect(run([{ type: 'questionOffered', text: 'Why did Q3 drop?' }]).text).toBe(
      'Why did Q3 drop?'
    );
    const drafted = run([
      { type: 'typed', text: 'Before that:' },
      { type: 'questionOffered', text: 'Why did Q3 drop?' },
    ]);
    expect(drafted.text).toBe('Before that:\nWhy did Q3 drop?');
  });

  describe('a library prompt that asks questions', () => {
    const RAW = 'Review {{file}}.\n\n```variables\nfile:\n  required: true\n```';
    const variables = {
      template: 'Review {{file}}.',
      fields: [{ name: 'file', label: 'File', type: 'text' as const, required: true }],
      defaults: {},
      problems: [],
    };

    it('opens its form instead of putting text in the box', () => {
      const asked = run([
        { type: 'typed', text: 'Hello' },
        { type: 'promptsOpened' },
        { type: 'promptNeedsAnswers', title: 'Review a file', body: RAW, variables },
      ]);
      expect(asked.prompts).toBe(false);
      expect(asked.variables).toEqual({ title: 'Review a file', body: RAW, variables });
      expect(asked.text).toBe('Hello');
    });

    it('puts the filled-in text in the box when the form is answered', () => {
      const filled = run([
        { type: 'typed', text: 'Hello' },
        { type: 'promptNeedsAnswers', title: 'Review a file', body: RAW, variables },
        { type: 'promptFilled', text: 'Review a.ts.' },
      ]);
      expect(filled.text).toBe('Hello\nReview a.ts.');
      expect(filled.variables).toBeNull();
    });

    it('puts the template in the box as written when the assistant is to ask instead', () => {
      const asked = run([
        { type: 'promptNeedsAnswers', title: 'Review a file', body: RAW, variables },
        { type: 'promptPicked', body: RAW },
      ]);
      expect(asked.text).toBe(RAW);
      expect(asked.variables).toBeNull();
    });

    it('leaves the box as it was when the form is closed', () => {
      const closed = run([
        { type: 'typed', text: 'Hello' },
        { type: 'promptNeedsAnswers', title: 'Review a file', body: RAW, variables },
        { type: 'promptFormClosed' },
      ]);
      expect(closed.text).toBe('Hello');
      expect(closed.variables).toBeNull();
    });
  });

  it('a successful send empties the box and drops the staged files', () => {
    const sent = run([
      { type: 'typed', text: 'Look at these' },
      { type: 'uploadStarted', files: files(1), keep: false },
      { type: 'fileUploaded', attachment: attachment('a') },
      { type: 'submitted' },
    ]);
    expect(sent.text).toBe('');
    expect(sent.attachments).toEqual([]);
  });
});

describe('suggested prompts', () => {
  const idle = { running: false, editing: false, disabled: false };
  const three = ['Summarise it', 'Draft the reply', 'What is still open?'];

  it('show over an empty box, at most three, without blanks or repeats', () => {
    const row = suggestionRow(initialComposer(undefined), {
      ...idle,
      suggestions: [' Summarise it ', '', 'Summarise it', 'Draft the reply', 'One', 'Two'],
    });
    expect(row?.prompts).toEqual(['Summarise it', 'Draft the reply', 'One']);
  });

  it('with none to suggest there is no row', () => {
    expect(suggestionRow(initialComposer(undefined), { ...idle, suggestions: [] })).toBeNull();
  });

  it('on a phone they wait until the person is in the box, and go again when they leave it', () => {
    const context = { ...idle, suggestions: three };
    expect(suggestionRow(initialComposer(undefined), context)?.when).toBe('wide');
    const inBox = run([{ type: 'boxEntered' }]);
    expect(suggestionRow(inBox, context)?.when).toBe('always');
    expect(suggestionRow(run([{ type: 'boxLeft' }], inBox), context)?.when).toBe('wide');
  });

  it('at the foot of a thread they do not wait for the box, on a phone either', () => {
    const context = { ...idle, suggestions: three, inThread: true };
    expect(suggestionRow(initialComposer(undefined), context)?.when).toBe('always');
  });

  it('a press puts the prompt in the box, not off to the chat, and the row goes', () => {
    const picked = run([{ type: 'suggestionPicked', text: 'Draft the reply' }]);
    expect(picked.text).toBe('Draft the reply');
    expect(suggestionRow(picked, { ...idle, suggestions: three })).toBeNull();
  });

  it('go once something is typed, and come back when the box is emptied', () => {
    const context = { ...idle, suggestions: three };
    const typed = run([{ type: 'typed', text: 'Actually' }]);
    expect(suggestionRow(typed, context)).toBeNull();
    expect(suggestionRow(run([{ type: 'typed', text: '' }], typed), context)).not.toBeNull();
  });

  it('are not shown while a reply runs, an earlier message is rewritten or nothing can be typed', () => {
    const state = initialComposer(undefined);
    expect(suggestionRow(state, { ...idle, suggestions: three, running: true })).toBeNull();
    expect(suggestionRow(state, { ...idle, suggestions: three, editing: true })).toBeNull();
    expect(suggestionRow(state, { ...idle, suggestions: three, disabled: true })).toBeNull();
  });

  it('are not shown during dictation', () => {
    const dictating = run([{ type: 'dictationStarted' }]);
    expect(suggestionRow(dictating, { ...idle, suggestions: three })).toBeNull();
  });
});

describe('staging files', () => {
  it('two files stay as chips; the third folds them into one counter chip', () => {
    const two = uploaded(choose(initialComposer(undefined), files(2)), ['a', 'b']);
    expect(stagingRow(two)).toMatchObject({ shown: true, folded: false });
    const three = uploaded(choose(two, [file('third.pdf')]), ['c']);
    expect(FOLD_AT).toBe(3);
    expect(stagingRow(three)).toMatchObject({ folded: true, counter: '3 attachments' });
  });

  it('nothing staged shows no row at all', () => {
    expect(stagingRow(initialComposer(undefined)).shown).toBe(false);
  });

  it('shows how far an upload has got', () => {
    const going = run([
      { type: 'uploadStarted', files: files(14), keep: false },
      { type: 'fileUploaded', attachment: attachment('a') },
      { type: 'fileUploaded', attachment: attachment('b') },
    ]);
    expect(stagingRow(going).uploading).toBe('Uploading 2/14…');
    expect(stagingRow(going).shown).toBe(true);
  });

  it('a failed file says which one and why, and the rest carry on', () => {
    const failed = run([
      { type: 'uploadStarted', files: files(2), keep: false },
      { type: 'fileFailed', filename: 'applicant-1.pdf', error: 'Too large.' },
      { type: 'fileUploaded', attachment: attachment('b') },
      { type: 'uploadSettled', count: 2 },
    ]);
    expect(failed.uploadError).toBe('applicant-1.pdf: Too large.');
    expect(failed.attachments.map((a) => a.id)).toEqual(['b']);
    expect(stagingRow(failed).uploading).toBeNull();
    const unknown = run([
      { type: 'uploadStarted', files: files(1), keep: false },
      { type: 'fileFailed', filename: 'x.pdf', error: null },
    ]);
    expect(unknown.uploadError).toBe('x.pdf: upload failed');
  });

  it('a new upload clears the last error', () => {
    const failed = run([
      { type: 'uploadStarted', files: files(1), keep: false },
      { type: 'fileFailed', filename: 'x.pdf', error: 'No.' },
    ]);
    expect(choose(failed, files(1)).uploadError).toBeNull();
  });

  it('removing a file takes it off the message; removing the last closes the list', () => {
    const three = uploaded(choose(initialComposer(undefined), files(3)), ['a', 'b', 'c']);
    const open = run([{ type: 'listOpened' }], three);
    expect(open.listOpen).toBe(true);
    const fewer = run([{ type: 'attachmentRemoved', id: 'c' }], open);
    expect(fewer.attachments.map((a) => a.id)).toEqual(['a', 'b']);
    expect(fewer.listOpen).toBe(true);
    const none = run(
      [
        { type: 'attachmentRemoved', id: 'a' },
        { type: 'attachmentRemoved', id: 'b' },
      ],
      fewer
    );
    expect(none.listOpen).toBe(false);
  });
});

describe('a mass upload', () => {
  it('at the threshold nothing asks: the files upload at once', () => {
    const action = filesChosen(initialComposer(undefined), files(THRESHOLD), {
      inSpace: false,
      remembered: null,
      threshold: THRESHOLD,
    });
    expect(action?.type).toBe('uploadStarted');
  });

  it('over the threshold asks first, counting what is staged and uploading too', () => {
    expect(choose(initialComposer(undefined), files(14)).pendingBatch).toHaveLength(14);
    const staged = uploaded(choose(initialComposer(undefined), files(9)), [...'abcdefghi']);
    expect(proceedWith(staged, files(1), false, THRESHOLD).type).toBe('uploadStarted');
    expect(proceedWith(staged, files(2), false, THRESHOLD).type).toBe('batchHeld');
    const inFlight = run([{ type: 'uploadStarted', files: files(9), keep: false }]);
    expect(proceedWith(inFlight, files(2), false, THRESHOLD).type).toBe('batchHeld');
  });

  it('the warning names how many files and what a mass upload means', () => {
    const words = batchWarning(files(14), THRESHOLD);
    expect(words.title).toBe('Add 14 files? Large uploads take a while.');
    expect(words.detail).toContain('More than 10 files is a mass upload');
    expect(words.confirm).toBe('Upload 14 files');
    expect(batchWarning(files(1), 0).title).toBe('Add 1 file? Large uploads take a while.');
  });

  it('cancelling the warning uploads nothing', () => {
    const cancelled = run(
      [{ type: 'batchCancelled' }],
      choose(initialComposer(undefined), files(14))
    );
    expect(cancelled.pendingBatch).toBeNull();
    expect(cancelled.uploading).toBe(0);
    expect(cancelled.attachments).toEqual([]);
  });

  it('confirming uploads every held file, kept where the files were going', () => {
    const held = run([{ type: 'batchHeld', files: files(14), keep: true }]);
    const confirmed = run([{ type: 'batchConfirmed' }], held);
    expect(confirmed.pendingBatch).toBeNull();
    expect(confirmed.uploading).toBe(14);
    expect(confirmed.uploadTotal).toBe(14);
    expect(confirmed.keepChoice).toBe(true);
  });

  it('files chosen while the warning is up join the held batch, however few', () => {
    const held = choose(initialComposer(undefined), files(14));
    expect(choose(held, files(11, 'more')).pendingBatch).toHaveLength(25);
    // A couple more do not slip past the warning and upload on their own.
    const two = choose(held, files(2, 'late'));
    expect(two.pendingBatch).toHaveLength(16);
    expect(two.uploading).toBe(0);
  });

  it('scanned files are read with OCR after they upload, at most twelve per request', () => {
    const stored = [
      attachment('a', { extractStatus: 'needs_ocr' }),
      attachment('b'),
      attachment('c', { extractStatus: 'needs_ocr' }),
    ];
    expect(needsOcr(stored)).toEqual(['a', 'c']);
    const ids = Array.from({ length: 30 }, (_, index) => `s${index}`);
    expect(ocrBatches(ids).map((batch) => batch.length)).toEqual([OCR_BATCH, OCR_BATCH, 6]);
    expect(ocrBatches(ids).flat()).toEqual(ids);
  });

  it('shows how many scans are left, and each file’s text status once read', () => {
    const staged = run([
      { type: 'uploadStarted', files: files(2), keep: false },
      { type: 'fileUploaded', attachment: attachment('a', { extractStatus: 'needs_ocr' }) },
      { type: 'fileUploaded', attachment: attachment('b', { extractStatus: 'needs_ocr' }) },
      { type: 'uploadSettled', count: 2 },
      { type: 'ocrStarted', count: 2 },
    ]);
    expect(stagingRow(staged).ocr).toBe('Reading scans (2 left)…');
    expect(extractStatusLabel(staged.attachments[0].extractStatus)).toBe('Waiting for OCR');
    const read = run(
      [
        {
          type: 'ocrAnswered',
          count: 2,
          results: [
            { id: 'a', extractStatus: 'done' },
            { id: 'b', extractStatus: 'ocr_failed' },
          ],
        },
      ],
      staged
    );
    expect(stagingRow(read).ocr).toBeNull();
    expect(read.attachments.map((a) => extractStatusLabel(a.extractStatus))).toEqual([
      null,
      'OCR failed',
    ]);
    expect(extractStatusLabel('empty')).toBe('No text');
  });
});

describe('in a space: where dropped files go', () => {
  const inSpace = (remembered: 'space' | 'message' | null) => ({
    inSpace: true,
    remembered,
    threshold: THRESHOLD,
  });

  it('asks the first time files are dropped or pasted, starting on "keep it in the space"', () => {
    const chosen = files(2);
    const action = filesChosen(initialComposer(undefined), chosen, inSpace(null));
    expect(action).toEqual({ type: 'destinationAsked', files: chosen });
    const asked = run([{ type: 'dropChoiceChanged', choice: 'message' }, action!]);
    expect(asked.dropChoice).toBe('space');
    expect(dropQuestion(asked.pendingDrop!)).toBe('Where should these 2 files go?');
    expect(dropQuestion([file('cv.pdf')])).toBe('Where should cv.pdf go?');
  });

  it('files picked through the paperclip never ask: they go where its switch points', () => {
    const picked = (remembered: 'space' | 'message' | null) => ({
      ...inSpace(remembered),
      picked: true,
    });
    const first = filesChosen(initialComposer(undefined), files(1), picked(null));
    expect(first).toMatchObject({ type: 'uploadStarted', keep: true });
    const message = filesChosen(initialComposer(undefined), files(1), picked('message'));
    expect(message).toMatchObject({ type: 'uploadStarted', keep: false });
  });

  it('a remembered answer is used without asking', () => {
    const kept = filesChosen(initialComposer(undefined), files(1), inSpace('space'));
    expect(kept).toMatchObject({ type: 'uploadStarted', keep: true });
    const message = filesChosen(initialComposer(undefined), files(1), inSpace('message'));
    expect(message).toMatchObject({ type: 'uploadStarted', keep: false });
  });

  it('outside a space files are never kept', () => {
    const action = filesChosen(initialComposer(undefined), files(1), {
      inSpace: false,
      remembered: 'space',
      threshold: THRESHOLD,
    });
    expect(action).toMatchObject({ type: 'uploadStarted', keep: false });
  });

  it('Add always remembers the answer, whichever it was', () => {
    const asked = run([{ type: 'destinationAsked', files: files(1) }]);
    const kept = run([{ type: 'dropConfirmed', inSpace: true }], asked);
    expect(kept.pendingDrop).toBeNull();
    expect(kept.remembered).toBe('space');

    const message = run(
      [
        { type: 'dropChoiceChanged', choice: 'message' },
        { type: 'dropConfirmed', inSpace: true },
      ],
      asked
    );
    expect(message.remembered).toBe('message');
  });

  it('the remembered answer is a switch: on keeps uploads in artifacts, a press flips it', () => {
    const asked = run([{ type: 'destinationAsked', files: files(1) }]);
    const kept = run([{ type: 'dropConfirmed', inSpace: true }], asked);
    expect(dropSwitch(kept.remembered!)).toMatchObject({
      on: true,
      name: 'Keep uploads in artifacts',
    });

    const flipped = run([{ type: 'dropSwitched' }], kept);
    expect(flipped.remembered).toBe('message');
    expect(dropSwitch(flipped.remembered!).on).toBe(false);
    expect(run([{ type: 'dropSwitched' }], flipped).remembered).toBe('space');
  });

  it('before any answer the switch reads on, artifacts like the question, and a press turns it off', () => {
    expect(switchDestination(null)).toBe('space');
    expect(dropSwitch(null).on).toBe(true);
    expect(run([{ type: 'dropSwitched' }]).remembered).toBe('message');
  });

  it('cancelling the question drops the files and any send waiting on them', () => {
    const waiting = run([
      { type: 'typed', text: 'Here' },
      { type: 'destinationAsked', files: files(1) },
      { type: 'sendQueuedBehindUploads' },
      { type: 'dropCancelled' },
    ]);
    expect(waiting.pendingDrop).toBeNull();
    expect(waiting.sendWhenUploaded).toBe(false);
    expect(waiting.text).toBe('Here');
  });
});

describe('Send', () => {
  it('sends the trimmed text and the staged files', () => {
    const state = run([
      { type: 'typed', text: '  Read this  ' },
      { type: 'uploadStarted', files: files(1), keep: false },
      { type: 'fileUploaded', attachment: attachment('a') },
      { type: 'uploadSettled', count: 1 },
    ]);
    expect(sendStep(state, false)).toEqual({
      kind: 'submit',
      input: { text: 'Read this', attachments: [attachment('a')] },
    });
  });

  it('does nothing with an empty box, while disabled, or while a file uploads', () => {
    expect(sendStep(run([{ type: 'typed', text: '   ' }]), false).kind).toBe('nothing');
    expect(sendStep(run([{ type: 'typed', text: 'Hi' }]), true).kind).toBe('nothing');
    const uploading = run([
      { type: 'typed', text: 'Hi' },
      { type: 'uploadStarted', files: files(1), keep: false },
    ]);
    expect(sendStep(uploading, false).kind).toBe('nothing');
  });

  it('files alone are something to send', () => {
    const state = run([
      { type: 'uploadStarted', files: files(1), keep: false },
      { type: 'fileUploaded', attachment: attachment('a') },
    ]);
    expect(sendStep(state, false)).toMatchObject({ kind: 'submit', input: { text: '' } });
  });

  it('with the space question open, Send answers it and goes once the files are up', () => {
    const asked = run([
      { type: 'typed', text: 'Have a look' },
      { type: 'destinationAsked', files: files(2) },
    ]);
    expect(hasDraft(asked)).toBe(true);
    expect(sendStep(asked, false).kind).toBe('placeThenSend');
    const answered = run(
      [
        { type: 'sendQueuedBehindUploads' },
        { type: 'dropConfirmed', inSpace: true },
        { type: 'uploadStarted', files: files(2), keep: true },
      ],
      asked
    );
    expect(readyToSendAfterUpload(answered)).toBe(false);
    const up = uploaded(answered, ['a', 'b']);
    expect(readyToSendAfterUpload(up)).toBe(true);
    expect(sendStep(up, false)).toMatchObject({ kind: 'submit', input: { text: 'Have a look' } });
    expect(readyToSendAfterUpload(run([{ type: 'sendAfterUploadTaken' }], up))).toBe(false);
  });

  it('a send waiting on files also waits on the mass-upload warning, and its Cancel drops it', () => {
    const held = run([
      { type: 'typed', text: 'All of them' },
      { type: 'sendQueuedBehindUploads' },
      { type: 'batchHeld', files: files(14), keep: false },
    ]);
    expect(readyToSendAfterUpload(held)).toBe(false);
    const cancelled = run([{ type: 'batchCancelled' }], held);
    expect(cancelled.sendWhenUploaded).toBe(false);
    expect(readyToSendAfterUpload(cancelled)).toBe(false);
    expect(cancelled.text).toBe('All of them');
  });
});

describe('the send slot', () => {
  const idle = initialComposer(undefined);
  const typed = run([{ type: 'typed', text: 'Next question' }]);

  it('while a reply runs and the box is empty, it is Stop', () => {
    expect(sendButton(idle, { running: true, disabled: false })).toEqual({ kind: 'stop' });
  });

  it('typing while a reply runs swaps Stop for the blue queue button; emptying brings Stop back', () => {
    expect(sendButton(typed, { running: true, disabled: false })).toEqual({
      kind: 'queue',
      disabled: false,
    });
    const emptied = run([{ type: 'typed', text: '' }], typed);
    expect(sendButton(emptied, { running: true, disabled: false }).kind).toBe('stop');
  });

  it('Stop stays within reach while typing over a reply: it moves left of the blue button', () => {
    expect(stopBesideSend(typed, { running: true })).toBe(true);
    // With the box empty Stop is the slot itself, and with nothing running there is nothing to stop.
    expect(stopBesideSend(idle, { running: true })).toBe(false);
    expect(stopBesideSend(typed, { running: false })).toBe(false);
  });

  it('queueing waits for uploads to finish', () => {
    const uploading = run([{ type: 'uploadStarted', files: files(1), keep: false }], typed);
    expect(sendButton(uploading, { running: true, disabled: false })).toEqual({
      kind: 'queue',
      disabled: true,
    });
  });

  it('with nothing running it is Send, on only when there is something to send', () => {
    expect(sendButton(idle, { running: false, disabled: false })).toEqual({
      kind: 'send',
      disabled: true,
    });
    expect(sendButton(typed, { running: false, disabled: false })).toEqual({
      kind: 'send',
      disabled: false,
    });
    expect(sendButton(typed, { running: false, disabled: true })).toEqual({
      kind: 'send',
      disabled: true,
    });
  });
});

describe('the queue row', () => {
  it('one queued send shows inline; more collapse to a summary that opens the list', () => {
    expect(queueRow(0)).toBe('none');
    expect(queueRow(1)).toBe('inline');
    expect(queueRow(2)).toBe('summary');
  });

  it('the list closes itself once one item or none is left, and stays closed', () => {
    const open = run([{ type: 'queueOpened' }, { type: 'queueLengthChanged', length: 3 }]);
    expect(open.queueOpen).toBe(true);
    const down = run([{ type: 'queueLengthChanged', length: 1 }], open);
    expect(down.queueOpen).toBe(false);
    expect(run([{ type: 'queueLengthChanged', length: 2 }], down).queueOpen).toBe(false);
  });
});

describe('dictation', () => {
  it('the box says what is happening', () => {
    const idle = initialComposer(undefined);
    expect(placeholder(idle, false)).toBe('Message Renkei');
    expect(placeholder(idle, true)).toBe('Replying… Enter queues the next message');
    const on = run([{ type: 'dictationStarted' }]);
    expect(placeholder(on, true)).toMatch(/^Speak, then pause/);
    expect(placeholder(run([{ type: 'speechHeard' }], on), false)).toBe('Listening…');
    expect(placeholder(run([{ type: 'dictationStopped' }], on), false)).toBe('Message Renkei');
  });

  it('what is said is appended to what is typed, one space between', () => {
    expect(appendSpoken('', 'hello')).toBe('hello');
    expect(appendSpoken('   ', 'hello')).toBe('hello');
    expect(appendSpoken('Dear team,  \n', 'thanks')).toBe('Dear team, thanks');
    const state = run([
      { type: 'typed', text: 'Dear team,' },
      { type: 'spoken', text: '  thanks  ' },
      { type: 'spoken', text: '   ' },
    ]);
    expect(state.text).toBe('Dear team, thanks');
  });

  it('a failed transcription says why and keeps listening; a microphone error stops it', () => {
    const on = run([{ type: 'dictationStarted' }]);
    const missed = run([{ type: 'transcriptionFailed', error: 'Not heard.' }], on);
    expect(missed).toMatchObject({ dictating: true, dictationError: 'Not heard.' });
    const broken = run([{ type: 'dictationFailed', error: 'No microphone.' }], on);
    expect(broken).toMatchObject({ dictating: false, dictationError: 'No microphone.' });
    expect(run([{ type: 'dictationStarted' }], broken).dictationError).toBeNull();
  });

  it('a problem is said, then cleared, and leaves dictation listening', () => {
    const missed = run([
      { type: 'dictationStarted' },
      { type: 'transcriptionFailed', error: 'Not heard.' },
    ]);
    expect(problemShown(missed)).toBe('Not heard.');
    const later = run([{ type: 'problemCleared' }], missed);
    expect(problemShown(later)).toBeNull();
    expect(later.dictating).toBe(true);
  });

  it('two problems are said one after the other', () => {
    const both = run([
      { type: 'fileFailed', filename: 'notes.txt', error: 'too large' },
      { type: 'dictationFailed', error: 'No microphone.' },
    ]);
    expect(problemShown(both)).toBe('No microphone.');
    const next = run([{ type: 'problemCleared' }], both);
    expect(problemShown(next)).toBe('notes.txt: too large');
    expect(problemShown(run([{ type: 'problemCleared' }], next))).toBeNull();
  });
});

describe('file sizes', () => {
  it('reads in bytes, kilobytes or megabytes', () => {
    expect(sizeOf(512)).toBe('512 B');
    expect(sizeOf(2048)).toBe('2 KB');
    expect(sizeOf(5 * 1024 * 1024 + 100_000)).toBe('5.1 MB');
  });
});

describe('the model in use is at a token limit', () => {
  const typed = run([{ type: 'typed', text: 'Hi' }]);

  it('Send is off whatever is typed, and Enter sends nothing', () => {
    expect(sendButton(typed, { running: false, disabled: false, blocked: true })).toEqual({
      kind: 'send',
      disabled: true,
    });
    expect(sendStep(typed, false, true).kind).toBe('nothing');
  });

  it('nothing is queued behind a running reply either, but Stop still stops', () => {
    expect(sendButton(typed, { running: true, disabled: false, blocked: true })).toEqual({
      kind: 'queue',
      disabled: true,
    });
    expect(sendButton(run([]), { running: true, disabled: false, blocked: true })).toEqual({
      kind: 'stop',
    });
  });

  it('with another model picked, Send is back', () => {
    expect(sendButton(typed, { running: false, disabled: false, blocked: false })).toEqual({
      kind: 'send',
      disabled: false,
    });
    expect(sendStep(typed, false, false).kind).toBe('submit');
  });
});

describe('files dragged over the chat window', () => {
  it('the window shows where they land as soon as they are over it', () => {
    expect(dropShown(run([]))).toBe(false);
    expect(dropShown(run([{ type: 'dragEntered' }]))).toBe(true);
  });

  it('moving from a reply to the prompt above it does not flicker', () => {
    // The next element is entered before the last one is left.
    const moved = run([{ type: 'dragEntered' }, { type: 'dragEntered' }, { type: 'dragLeft' }]);
    expect(dropShown(moved)).toBe(true);
  });

  it('dragged back out of the window, it stops showing', () => {
    const out = run([
      { type: 'dragEntered' },
      { type: 'dragEntered' },
      { type: 'dragLeft' },
      { type: 'dragLeft' },
    ]);
    expect(dropShown(out)).toBe(false);
    // A stray leave never leaves it owing an enter.
    expect(dropShown(run([{ type: 'dragLeft' }, { type: 'dragEntered' }]))).toBe(true);
  });

  it('dropped or called off, it stops showing however deep the drag was', () => {
    const deep = run([{ type: 'dragEntered' }, { type: 'dragEntered' }, { type: 'dragEntered' }]);
    expect(dropShown(run([{ type: 'dragEnded' }], deep))).toBe(false);
  });
});
