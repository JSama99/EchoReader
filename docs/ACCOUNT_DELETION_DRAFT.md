> Historical early draft. Some implementation details below have since changed; see `MANUAL_WORKFLOW_DRAFT.md` for the current prototype and limitations. Nothing is operational yet.

# Account deletion recovery draft

This branch reconstructs account code from the earlier Codex chat and is not a release candidate. The original TestFlight checkout and exact lockfile were lost. Validate the entire reconstructed app and native build before distribution.

The Profile deletion control calls an endpoint that does not yet exist. Do not deploy or ship this control until deletion, purchase recovery, and backend protections have been implemented and tested. Users must retain purchased chapters. The owner selected a recovery code saved before deletion; issuance, safe storage, redemption, refunds, disputes, concurrent payments, and confirmation are not implemented. A recovery code is a bearer secret. The TestFlight app used a separate test authentication project; verify the app and endpoint target the same backend.
