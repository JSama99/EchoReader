# Manual account requests — operator workflow draft

**Not operational. Do not follow against real users yet.** A disabled website request route, read-only operator view, and notification-worker draft have been prepared locally, but no matching deployed migration, scheduler, delivery-confirmation handler, or tested production integration exists. The prototypes are not release candidates.

## Promised reader experience

The owner selected completion within 30 days. A signed-in reader requests deletion, saves a one-time purchase recovery code, then confirms the request. The reader is told that a shared website account is affected and that their verified account email is temporarily retained to send completion confirmation. The reader can later sign into a new account and submit the recovery code to request purchase restoration. Requesting restoration is not the same as completed restoration.

## Operator tasks to support before launch

1. Provide the owner a private, authenticated queue with request date, due date, account identifier, verification state and status. Add reliable owner notifications and overdue alerts; a passive dashboard alone cannot guarantee the 30-day promise.
2. Block new checkout attempts for queued accounts and reconcile **every existing reservation** against Stripe, including incomplete, paid, refunded, expired, disputed, and pending asynchronous payments. Completed purchases may still have reservation rows; their mere presence is not proof of an active checkout. Do not delete an account with unresolved payment activity.
3. Preserve paid purchase rights with the code digest, retaining existing transaction identifiers and current refund/dispute status. Use an auditable, retryable process that cannot leave rights orphaned if the next step fails.
4. Use the authentication provider's supported administrative deletion flow and verify success. Do not mark a request completed on a failed or partial deletion. Send the promised completion notice to the previously verified address, record delivery, then clear the temporary address under an approved retention policy.
5. For a restoration request, confirm the user is the verified new account attached to the request. Restore eligible rights exactly once and keep refunded and disputed transactions in their correct state. Tell the reader when restoration is complete.

## Still required

- Complete and review the matching migration and real server adapters for the locally drafted endpoint. The endpoint is disabled by default and must remain disabled until the entire workflow is ready. The prototype HTTP handler is not installed anywhere.
- Validate the draft operator view's authentication in the real deployment, and add access logging without secrets, a scheduler, overdue alerts, delivery/bounce verification, retention/deletion of request records and recovery-code lifecycle rules. The website worker has only been tested with a mocked email provider and is disabled. Provider acceptance must not be mistaken for delivery; the operator view keeps accepted-but-unconfirmed notifications visible.
- Safe retry and recovery after every partial failure; cancellation and lost-code support; Stripe webhook replay and race handling; a tested private deployment and real-device test.
- Privacy policy and App Store disclosure that accurately describe the temporary completion email, the recovery code digest, the retained transaction information, and deletion and restoration handling.
- Review the exact build source and production database migration, then obtain the owner's explicit deployment authorization. No live data should be modified during preparation.

## Private simulator check

A reconstructed iOS development build compiled and ran in a separate simulator using a synthetic account and a loopback-only fake request service. The deletion flow displayed the recovery code and acknowledged submission after confirmation; the restoration flow accepted the synthetic code and acknowledged its request. This checks the screens and client interaction only. It does not verify the original TestFlight source, real purchase transfers, a real authentication provider, delivery of emails, or behavior on an iPhone. The test-only app copy must never be released.
