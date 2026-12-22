/**
 * @renkei/briefing — a person's Home briefing, the parts with no database
 * and no model in them: the document Home draws and how what a model sent
 * is read into it (document.ts), what they marked done on it (done.ts), how it is read aloud (spoken.ts),
 * what the model runs behind it are told (prompts.ts), and the queue job that asks for one (job.ts). When the next one is due is `@renkei/briefing/schedule`,
 * apart so a page drawing a briefing loads no zone arithmetic.
 *
 * The runs themselves are the agents worker's (apps/worker-agents/src/briefing.ts).
 */

export * from './as-text';
export * from './document';
export * from './done';
export * from './job';
export * from './prompts';
export * from './spoken';
