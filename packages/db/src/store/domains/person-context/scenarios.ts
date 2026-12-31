import type { Scenario } from '../../domain';
import type { DataStore } from '../../types';

const AT = new Date('2026-12-01T09:00:00.000Z');

const fixture = {
  person_contexts: [
    {
      subject: 'ann',
      content: 'sealed-about-ann',
      version: 2,
      condensed: 'sealed-short-ann',
      condensed_version: 1,
      prompts_seen: 5,
      survey_state: 'answered',
      updated_at: AT,
    },
    { subject: 'bob', prompts_seen: 1, updated_at: AT },
  ],
};

/** A row without the time it was last written, which the database sets. */
const settled = async (store: DataStore, subject: string) => {
  const row = await store.personContext.get(subject);
  if (!row) return null;
  const { updatedAt: _updatedAt, ...rest } = row;
  return rest;
};

export const personContextScenarios: Scenario<DataStore>[] = [
  {
    method: 'personContext.get',
    name: 'a written document, a counted person, nobody',
    fixture,
    run: async (store) => [
      await store.personContext.get('ann'),
      await store.personContext.get('bob'),
      await store.personContext.get('cat'),
    ],
  },
  {
    method: 'personContext.saveContent',
    name: 'a first document, a changed one, a cleared one',
    fixture,
    run: async (store) => [
      await store.personContext.saveContent('cat', 'sealed-about-cat'),
      await store.personContext.saveContent('ann', 'sealed-about-ann-2'),
      await store.personContext.saveContent('bob', null),
      await settled(store, 'cat'),
      await settled(store, 'ann'),
      await settled(store, 'bob'),
    ],
  },
  {
    method: 'personContext.saveCondensed',
    name: 'kept for the version it was written from, refused for an older one',
    fixture,
    run: async (store) => [
      await store.personContext.saveCondensed('ann', 1, 'sealed-stale'),
      await store.personContext.saveCondensed('ann', 2, 'sealed-short-ann-2'),
      await store.personContext.saveCondensed('cat', 1, 'sealed-nobody'),
      await settled(store, 'ann'),
    ],
  },
  {
    method: 'personContext.claimSurvey',
    name: 'offered on the third prompt and standing after it; never for someone who has answered',
    fixture,
    run: async (store) => [
      // Bob has sent one prompt: the second is not it, the third is, and the fourth leaves it standing.
      await store.personContext.claimSurvey('bob', [3, 5]),
      await store.personContext.claimSurvey('bob', [3, 5]),
      await store.personContext.claimSurvey('bob', [3, 5]),
      // Cat is new: counted from her first.
      await store.personContext.claimSurvey('cat', [3, 5]),
      await store.personContext.claimSurvey('ann', [3, 5]),
      await settled(store, 'bob'),
    ],
  },
  {
    method: 'personContext.dismissSurvey',
    name: 'turned down by someone counted and someone new; an answer stays; offered again only at a later count',
    fixture,
    run: async (store) => [
      await store.personContext.dismissSurvey('bob'),
      await store.personContext.dismissSurvey('cat'),
      await store.personContext.dismissSurvey('ann'),
      (await settled(store, 'bob'))?.surveyState,
      (await settled(store, 'cat'))?.surveyState,
      (await settled(store, 'ann'))?.surveyState,
      // Bob's second and third prompts: three is the count, so he is asked again.
      await store.personContext.claimSurvey('bob', [3]),
      await store.personContext.claimSurvey('bob', [3]),
      // Turned down once more, with no count left: never again.
      await store.personContext.dismissSurvey('bob'),
      await store.personContext.claimSurvey('bob', [3]),
      await store.personContext.claimSurvey('bob', [3]),
    ],
  },
];
