// Generates a private test artifact, never a production migration.
import {readFile,writeFile} from 'node:fs/promises';
const files=['manual-requests.sql','manual-checkout-guard.sql','manual-rate-limit.sql','manual-cleanup.sql','manual-notification-outbox.sql','payment-replay.sql','purchase-escrow.sql','manual-operator-secure.sql'];
const names={experiment_issue_deletion_code:'manual_issue_deletion_code',experiment_queue_deletion:'manual_queue_deletion',experiment_request_restoration:'manual_request_restoration',experiment_allow_manual_request:'manual_allow_account_request',experiment_guard_checkout_during_deletion:'manual_guard_checkout_during_deletion',experiment_guard_checkout_before_insert:'manual_guard_checkout_before_insert',experiment_cleanup_manual_requests:'manual_cleanup_requests',experiment_queue_manual_notice:'manual_queue_notice',experiment_claim_manual_notice:'manual_claim_notice',experiment_finish_manual_notice:'manual_finish_notice',experiment_escrow_purchases:'manual_escrow_purchases',experiment_claim_purchases:'manual_claim_purchases',experiment_secure_request_purchases:'manual_secure_request_purchases',experiment_restore_request_purchases:'manual_restore_request_purchases',experiment_finalize_deletion:'manual_finalize_deletion'};
names.experiment_record_manual_delivery='manual_record_notice_delivery';
names.experiment_queue_due_notices='manual_queue_due_notices';
names.experiment_rollback_secured_request='manual_rollback_secured_request';
let parts=[];
for(const file of files) parts.push((await readFile(new URL(file,import.meta.url),'utf8')).split('\n').filter(line=>!['begin;','commit;'].includes(line.trim().toLowerCase())).join('\n'));
let sql=parts.join('\n\n');
for(const [from,to] of Object.entries(names)) sql=sql.replaceAll(from,to);
await writeFile(new URL('../../drafts/manual-workflow-not-for-deployment.sql',import.meta.url),'-- INCOMPLETE PRIVATE DRAFT: DO NOT DEPLOY. NO SCHEDULER OR OPERATOR ACTIONS.\nbegin;\n'+sql+'\ncommit;\n');
