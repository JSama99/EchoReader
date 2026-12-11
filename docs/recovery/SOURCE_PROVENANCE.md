# EchoReader reconstruction provenance

The account-enabled app code on this branch is reconstructed from the repository baseline and earlier recorded work. It is not a verified copy of the TestFlight 0.1.0 (1) source or its exact dependency lockfile. The original temporary checkout was lost. A simulator bundle showed account and purchase functionality, but generated JavaScript is not proof of the TestFlight source and is not included here. `simulator-module-inventory.txt` lists names observed in that bundle, not proof that all original build inputs were recovered.

A separate synthetic iOS simulator build exercised the draft account-deletion and recovery screens with a fake account and local service; it did not test the real backend or iPhone. That synthetic app, simulator caches, and generated native build files are not release source and are intentionally excluded. Before release, verify the source and selected authentication environment against the actual build and test the full workflow privately.

The account deletion and recovery design has evolved. The draft UI is disabled; experimental services, website reference files, and SQL are not an operational release. See `docs/MANUAL_WORKFLOW_DRAFT.md`, `docs/ECHOREADER_PRIVACY_DRAFT.md`, and the READMEs in `experiments/manual-account-requests` and `drafts/website-account-workflow` for current limitations.
