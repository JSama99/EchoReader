// PRIVATE EXPERIMENT. This module does not connect to an email provider.
const kinds=new Set(['operator-deletion','operator-restoration','reader-deletion-complete','reader-restoration-complete','operator-due-7','operator-due-2','operator-overdue']);

/** Caller supplies a verified, locked outbox job and a durable completion update. */
export async function processNotice(job,{operatorEmail,send,markAccepted}) {
  if(!Number.isSafeInteger(job.requestId) || job.requestId<1 || !kinds.has(job.kind) || job.acceptedAt) throw Error('Invalid notice');
  const recipient=job.kind==='reader-deletion-complete'?job.completionEmail:job.kind==='reader-restoration-complete'?job.restorationEmail:operatorEmail;
  if(typeof recipient!=='string' || !recipient || /[\r\n]/.test(recipient)) throw Error('Invalid notice');
  const reader=job.kind==='reader-deletion-complete', restored=job.kind==='reader-restoration-complete';
  const message={to:recipient,
    subject:reader?'Your account deletion is complete':restored?'Your purchase restoration is complete':job.kind==='operator-overdue'?'Account deletion request is overdue':job.kind==='operator-due-2'?'Account deletion request is due within 2 days':job.kind==='operator-due-7'?'Account deletion request is due within 7 days':'A reader account request needs attention',
    text:reader?'Your account deletion has been completed. Keep your recovery code to request restoration of eligible purchases.':restored?'Your eligible purchases have been restored to your reader account.':`A reader account request needs attention. Open the private operator queue. Request ${job.requestId}.`,
  };
  // A provider's idempotency window is finite; later retries require reconciliation.
  await send(message,`account-request-${job.requestId}-${job.kind}`);
  // Provider acceptance is not delivery. Keep the address until delivery is
  // confirmed or an approved failure and retention process resolves it.
  await markAccepted(job.requestId,job.kind);
}
