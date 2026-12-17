/**
 * A card in the thread that fails is told to the model (lib/chat/card-errors.ts):
 * here a live mockup whose button throws when the person presses it. The
 * frame's error goes out of the frame, the card reports it, the server
 * writes the note and opens the model's turn, and the reply streams into
 * the thread — the model saw the failure without the person typing a word.
 *
 * Which errors a card keeps, the note's wording, and when a failure opens
 * a turn or waits are model and unit tests (mockup-card.model.test.ts,
 * widget-card.model.test.ts, card-errors.test.ts, the card-error route's
 * test). What is left here is the path end to end: a press in a real
 * frame, the right request out, the model's answer drawn.
 */

import { randomUUID } from 'node:crypto';
import { test, expect } from './fixtures';
import {
  addStubModel,
  releaseStub,
  removeModel,
  scripted,
  type StubStep,
} from './support/stub-model';
import { createChat, send, settled, startTurn } from './support/chat';
import { hydrated } from './support/settle';

// Adding a model to the roster is an operator's.
test.use({ roles: ['renkei-user', 'renkei-operator'] });

const THROWS_ON_SUBMIT = `export default function Signup() {
  return (
    <div className="p-6">
      <button
        className="rounded bg-indigo-600 px-4 py-2 text-white"
        onClick={() => {
          throw new Error('form.fields is undefined');
        }}
      >
        Submit
      </button>
    </div>
  );
}`;

const FIXED = 'The Submit button threw because the form had no fields; here is a corrected card.';

let modelId = '';
/** A reply held until the test lets it go: let go here too, so a failed test leaves none waiting. */
let hold = '';

test.afterEach(async ({ page }) => {
  if (hold) await releaseStub(page.request, hold);
  hold = '';
  if (modelId) await removeModel(page.request, modelId);
  modelId = '';
});

test('a mockup that throws when pressed is told to the model, which answers at once', async ({
  page,
  person: _person,
}, testInfo) => {
  // A real turn is staged first, and the document compiles on first sight.
  test.slow();
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  modelId = await addStubModel(page.request, tag);
  const steps: StubStep[] = [
    {
      tools: [
        {
          name: 'chat_show_mockup',
          input: {
            title: 'Signup form',
            format: 'react',
            source: THROWS_ON_SUBMIT,
            interactive: true,
          },
        },
      ],
    },
    { text: 'Try the Submit button.' },
    // The turn the card's failure opens.
    { text: FIXED },
  ];
  const title = `Signup form ${tag}`;
  const chatId = await createChat(page.request, { llmModelId: modelId, title });
  await send(page.request, chatId, scripted('Sketch a signup form.', steps), modelId);

  await page.goto(`/chat/${chatId}`);
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
  await hydrated(page);
  const frame = page.getByRole('main').frameLocator('figure iframe[title="Signup form"]:visible');
  const submit = frame.getByRole('button', { name: 'Submit' });
  await expect(submit).toBeVisible();

  const reported = page.waitForRequest(
    (request) => request.method() === 'POST' && request.url().endsWith(`/${chatId}/card-error`)
  );
  await submit.click();

  // The person sees the error in the card, and the card reports it.
  await expect(frame.getByText('This mockup hit an error: ')).toContainText(
    'form.fields is undefined'
  );
  const body = (await reported).postDataJSON();
  expect(body.error).toContain('form.fields is undefined');

  // The model's turn opened on it, and its answer streams into the thread.
  await expect(page.getByText(FIXED).filter({ visible: true })).toBeVisible({ timeout: 30_000 });

  // The model read a note naming the card, written by the card, not the person.
  const view = await settled(page.request, chatId);
  const notes = view.messages
    .filter((message) => message.kind === 'decision')
    .map((message) => JSON.stringify(message.blocks));
  expect(notes).toHaveLength(1);
  expect(notes[0]).toContain('Card error');
  expect(notes[0]).toContain('\\"Signup form\\" from chat_show_mockup');
  expect(notes[0]).toContain('form.fields is undefined');
});

test('a mockup that throws as it loads, while its reply still streams, is told once that reply ends', async ({
  page,
  person: _person,
}, testInfo) => {
  test.slow();
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  hold = `card-error-${tag}`;
  modelId = await addStubModel(page.request, tag);
  const steps: StubStep[] = [
    {
      tools: [
        {
          name: 'chat_show_mockup',
          input: {
            title: 'Pricing table',
            format: 'react',
            source:
              'export default function Pricing() { const plans = undefined; return <ul>{plans.map((p) => <li>{p}</li>)}</ul>; }',
          },
        },
      ],
    },
    // The reply stays open, with the card already drawn, until the test lets it go.
    { text: 'Here is the pricing table.', until: hold },
    { text: FIXED },
  ];
  const title = `Pricing ${tag}`;
  const chatId = await createChat(page.request, { llmModelId: modelId, title });
  await startTurn(page.request, chatId, scripted('Sketch a pricing table.', steps), modelId);

  const refused = page.waitForResponse(
    (response) => response.url().endsWith(`/${chatId}/card-error`) && response.status() === 409
  );
  await page.goto(`/chat/${chatId}`);
  const frame = page
    .getByRole('main')
    .frameLocator('figure iframe[title="Mockup: Pricing table"]:visible');
  await expect(frame.getByText('This mockup hit an error: ')).toBeVisible();
  // The server writes nothing while the reply runs; the card waits.
  await refused;

  await releaseStub(page.request, hold);
  await expect(
    page.getByText('Here is the pricing table.').filter({ visible: true })
  ).toBeVisible();
  // Once the reply ends, the card's report lands and the model answers it.
  await expect(page.getByText(FIXED).filter({ visible: true })).toBeVisible({ timeout: 30_000 });
  const view = await settled(page.request, chatId);
  const notes = view.messages.filter((message) => message.kind === 'decision');
  expect(notes).toHaveLength(1);
  expect(JSON.stringify(notes[0].blocks)).toContain('\\"Pricing table\\" from chat_show_mockup');
});
