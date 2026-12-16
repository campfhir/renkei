/**
 * invariant: nothing here has a database or a model in it. The runs themselves
 * are the agents worker's (apps/worker-agents/src/briefing.ts).
 *
 * why: when the next briefing is due is `@renkei/briefing/schedule`, apart so a
 * page drawing a briefing loads no zone arithmetic.
 */

export * from './as-text';
export * from './document';
export * from './job';
export * from './prompts';
