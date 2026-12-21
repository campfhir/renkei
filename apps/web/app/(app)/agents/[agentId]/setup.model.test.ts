import { setupSteps, type SetupInput } from './setup.model';

const NEW: SetupInput = {
  agentId: 'bot-1',
  tools: [],
  canGive: true,
  toConnect: [],
  hasWorked: false,
  messageHref: '/chat/new?bot=bot-1',
};

const JIRA = { key: 'jira', label: 'Jira', reason: 'Its job mentions Jira' };
const ids = (input: SetupInput) => setupSteps(input).map((step) => step.id);

describe('what is left to set up on a bot', () => {
  it('says a bot with no tools can’t reach anything, and where to give it access', () => {
    const [access] = setupSteps(NEW);
    expect(access).toMatchObject({
      title: 'It can’t reach anything yet',
      action: { label: 'Give it access', href: '/agents/bot-1?tab=may' },
    });
  });

  it('sends an owner with nothing connected to Connectors, and back to the bot after', () => {
    const [access] = setupSteps({ ...NEW, canGive: false });
    expect(access?.action).toEqual({
      label: 'Connect something',
      href: '/connectors?back=%2Fagents%2Fbot-1%3Ftab%3Dmay',
    });
  });

  it('names what its job mentions and its owner has not connected', () => {
    const steps = setupSteps({ ...NEW, toConnect: [JIRA] });
    expect(steps.map((step) => step.title)).toContain(
      'Its job mentions Jira, which you haven’t connected'
    );
    expect(steps.find((step) => step.id === 'connect-jira')?.action).toEqual({
      label: 'Connect Jira',
      href: '/connectors?find=Jira&back=%2Fagents%2Fbot-1%3Ftab%3Dmay',
    });
  });

  it('does not say "connect something" beside a thing to connect by name', () => {
    expect(ids({ ...NEW, canGive: false, toConnect: [JIRA] })).toEqual(['connect-jira', 'try']);
  });

  it('names two things to connect at most', () => {
    const many = ['jira', 'zoom', 'github'].map((key) => ({ ...JIRA, key, label: key }));
    expect(ids({ ...NEW, toConnect: many })).toEqual([
      'access',
      'connect-jira',
      'connect-zoom',
      'try',
    ]);
  });

  it('drops the access line once the bot has been given something', () => {
    expect(ids({ ...NEW, tools: ['outlook_list_messages'] })).toEqual(['try']);
  });

  it('cannot offer a try while the bot is off', () => {
    expect(ids({ ...NEW, messageHref: null })).toEqual(['access']);
  });

  it('is done once the bot has worked, whatever it was given', () => {
    expect(setupSteps({ ...NEW, toConnect: [JIRA], hasWorked: true })).toEqual([]);
  });
});
