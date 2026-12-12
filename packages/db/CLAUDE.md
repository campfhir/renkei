# packages/db

- Tests reach Postgres through `src/testing/` (`@renkei/db/testing`): a
  database per test copied from a template migrated once per set of
  migration files (`renkei_tpl_<hash>`), on the server
  `node scripts/test-db.mjs up` starts. A new migration builds a new
  template on the next run by itself.
- Adding a migration file under `src/migrations/`? Also add its name to
  `EXPECTED_MIGRATIONS` in `src/migrations/status.ts` (append it, in
  order). `status.test.ts` diffs that list against the files on disk and
  fails the suite — and CI — if the two don't match. Do this in the same
  commit as the migration, not as a follow-up.
- Changing the data store (`src/store/`)? A repository method changes in
  its domain's `types.ts` and `postgres.ts` together, and gets a scenario
  in `scenarios.ts`: fixture rows plus a call. `src/store/scenarios/` runs
  each on a database of its own (emptied of the rows the migrations seed,
  the fixture inserted parents first) and holds the answer to a Jest
  snapshot; `coverage.test.ts` fails a method without one. A new snapshot
  is written on the first run — read it before committing it, and read a
  changed one's diff before `jest -u`. Name ids and timestamps in the
  fixture and leave generated values out of the answer. A method whose
  answer depends on the time (today's buckets, a window in a zone, the
  last N days) takes `now` from its caller rather than reading the
  database's clock, and its scenario passes a fixed one.
