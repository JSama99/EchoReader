# Private account request prototypes

These files are isolated experiments, not production migrations or endpoints. Do not apply them to any live or shared database. The app control remains disabled.

Run `node --test experiments/manual-account-requests/*.test.mjs` after installing the repository's dependencies. The copied website payment function in `fixtures/` is only a test fixture, not authoritative production source.

`node experiments/manual-account-requests/build-draft.mjs` reconstructs `drafts/manual-workflow-not-for-deployment.sql` for isolated compatibility tests. The fixtures are snapshots of recorded website migrations, not proof of the current deployed schema. Do not deploy the generated SQL.

The prototypes need a real authenticated server adapter, durable operations and notifications, Stripe session reconciliation and concurrency guarantees, full privacy and retention review, and private end-to-end device testing. Refer to `docs/MANUAL_WORKFLOW_DRAFT.md` before attempting any integration.
