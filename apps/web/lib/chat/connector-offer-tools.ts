/**
 * chat_unavailable_tools and chat_offer_connectors: how a chat finds out
 * what it is missing, and offers it (connector-offer.ts).
 *
 * The first lists the connectors the person has connected and this chat
 * has switched off, and the ones their organization offers them and they
 * have not connected. The second draws a card for the ones the request
 * needs and ends the turn, as chat_ask_form does: nothing can be done
 * with a connector until the person has pressed, and their press arrives
 * as their next message.
 *
 * Both only read, so neither asks permission. They are withheld from
 * sub-agents (chat-delegate.ts), which have no thread to draw a card in.
 */

import {
  MAX_OFFERED_CONNECTORS,
  OFFER_CONNECTORS_TOOL,
  UNAVAILABLE_TOOLS_TOOL,
  offeredText,
  parseOfferRequest,
  refusedText,
  unavailableText,
} from './connector-offer';
import { connectorOffers } from './connector-offer-state';
import {
  END_TURN_META,
  errorResult,
  textResult,
  type LocalTool,
  type LocalToolContext,
} from './local-tools';
import { getChatRow } from './store';

async function offersFor(context: LocalToolContext) {
  const chat = await getChatRow(context.chatId);
  return chat ? connectorOffers(context.subject, chat) : null;
}

export function connectorOfferTools(): LocalTool[] {
  return [
    {
      def: {
        name: UNAVAILABLE_TOOLS_TOOL,
        description:
          'List the connectors this chat has no tools for: the ones the person has connected ' +
          'and this chat has switched off, and the ones their organization offers that they ' +
          'have not connected. Call it when what they ask needs a system you have no tool for ' +
          '(their mail, calendar, tickets, files, a wiki) and find_tools found nothing, before ' +
          `saying you cannot help. Then offer what the request needs with ${OFFER_CONNECTORS_TOOL}.`,
        inputSchema: { type: 'object', properties: {} },
      },
      readOnly: true,
      async execute(_input, context) {
        const offers = await offersFor(context);
        if (!offers) return errorResult('This chat could not be read.');
        return textResult(unavailableText(offers));
      },
    },
    {
      def: {
        name: OFFER_CONNECTORS_TOOL,
        description:
          'Offer the person a connector this chat needs, as a card in the chat: a button to ' +
          'switch it on when they have it connected, or to connect it when they have not. ' +
          `Give the keys ${UNAVAILABLE_TOOLS_TOOL} lists, at most ${MAX_OFFERED_CONNECTORS}, ` +
          'and only what this request needs. This ends your turn: say in a sentence what it ' +
          'is for, and carry on once their next message says it is on.',
        inputSchema: {
          type: 'object',
          properties: {
            connectors: {
              type: 'array',
              minItems: 1,
              maxItems: MAX_OFFERED_CONNECTORS,
              items: { type: 'string' },
              description: 'The connectors to offer, by key ("microsoft", "jira").',
            },
          },
          required: ['connectors'],
        },
      },
      readOnly: true,
      async execute(input, context) {
        const parsed = parseOfferRequest(input);
        if (!parsed.ok) return errorResult(parsed.message);
        const offers = await offersFor(context);
        if (!offers) return errorResult('This chat could not be read.');
        const asked = parsed.request.connectors;
        const offered = offers.filter((offer) => asked.includes(offer.key) && offer.state !== 'on');
        // Every key has to be one the card can do something with: a card
        // drawn for half of what was asked would say the rest is offered.
        if (offered.length !== asked.length) return errorResult(refusedText(asked, offers));
        return textResult(offeredText(offered), { [END_TURN_META]: true });
      },
    },
  ];
}
