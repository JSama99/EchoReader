# EchoReader privacy policy — draft for review

**Draft only. Do not publish until the submitted iOS build’s data practices, providers, and retention have been verified.** The intended public address is `https://flamesigil.online/echoreader/privacy`.

## Scope and contact

EchoReader is provided by TalonSight Technologies. This notice describes how EchoReader handles information when you use the app. For privacy questions or requests, contact jsama999@talonsight.com.

## Information stored on your device

EchoReader can store information such as reading position, bookmarks, preferences, library information, and comics you choose to import. In the inspected EchoReader v0.2 source, imported comics remain on the device. The app offers a control to erase local EchoReader data; deleting local data may not remove data stored elsewhere or in device backups.

## Accounts and purchases

[VERIFY AGAINST THE SUBMITTED BUILD] The creator confirmed that entering a new email in the intended app creates an account. Draft wording: “When you create or use a reader account, we process your email address and authentication information to send sign-in links and provide access to your account.” Verify the actual authentication and email providers, session information, account access, retention, and deletion method for the release build. If it supports purchases, distinguish Apple in-app purchases from purchases made on the Flame Sigil website, and accurately describe what information is processed and by whom. Do not claim that functionality exists or does not exist until verified.

## Usage and diagnostics

[VERIFY AGAINST THE SUBMITTED BUILD] The inspected v0.2 source has analytics disabled by default and no analytics transport configured. This is not evidence about a different TestFlight or App Store build, its SDKs, crash reporting, or Apple services. Describe actual data collection and third-party processing for the submitted build.

## Retention and deletion

[VERIFY] State retention periods or the criteria used to determine them, identify which data is stored locally or by service providers, and explain how users can request access or deletion and what must be retained. If the app supports account creation, confirm the in-app account-deletion flow and any exceptions.

The owner selected a manual deletion process with a 30-day target and a recovery code so readers can restore purchases after deletion. This is not yet operational. Before publication, explain that a verified email address may be temporarily retained to send completion notices, that the server stores a digest of the recovery code, and that purchase and payment references (including a pseudonymous original account identifier in the current prototype) may be retained to support recovery, refunds and disputes. Confirm actual retention periods, delivery-failure handling, providers and legal basis; do not describe planned functionality as already available.

## Your choices

You may contact us at jsama999@talonsight.com with privacy questions or requests. Depending on where you live, you may have rights concerning your personal information.

## Changes

We may update this policy as the app or its data practices change. The public version should show its effective or last-updated date.
