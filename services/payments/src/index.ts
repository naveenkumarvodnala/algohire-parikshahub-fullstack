import { appFor, authorizeCandidate, db, emit, lockExam, requireValue, route, transaction } from '../../../packages/shared/src/index.js';

const app = appFor('payments');

app.post('/payments/:candidateId/intent', route(async (req, res) => {
  const candidateId = req.params.candidateId;
  await authorizeCandidate(candidateId, req.header('authorization'));
  const reference = await transaction(async client => {
    const { rows: [candidate] } = await client.query('SELECT exam,waived FROM candidates WHERE id=$1', [candidateId]);
    requireValue(candidate, 'Candidate not found', 404);
    requireValue(!candidate.waived, 'Candidate has a fee waiver', 409);
    await lockExam(client, candidate.exam);
    const { rows: [existing] } = await client.query('SELECT reference FROM payment_intents WHERE candidate_id=$1', [candidateId]);
    if (existing) return existing.reference;
    const frozen = await client.query('SELECT 1 FROM answer_keys WHERE exam=$1 LIMIT 1', [candidate.exam]);
    requireValue(!frozen.rowCount, 'Exam roster is frozen', 409);
    const { rows: [intent] } = await client.query(
      'INSERT INTO payment_intents(candidate_id) VALUES($1) RETURNING reference', [candidateId]);
    return intent.reference;
  });
  res.json({ reference, amount: 500 });
}));

app.post('/callbacks/payment', route(async (req, res) => {
  const { candidateId, reference, status } = req.body;
  requireValue(typeof candidateId === 'string' && typeof reference === 'string' && status === 'success', 'Invalid callback');
  const result = await transaction(async client => {
    const { rowCount } = await client.query('SELECT 1 FROM candidates WHERE id=$1 FOR UPDATE', [candidateId]);
    requireValue(rowCount, 'Candidate not found', 404);
    const { rows: [intent] } = await client.query('SELECT reference::text FROM payment_intents WHERE candidate_id=$1', [candidateId]);
    requireValue(intent?.reference === reference, 'Reference does not match payment intent', 409);
    const capture = await client.query('SELECT 1 FROM gateway_charges WHERE reference=$1', [reference]);
    requireValue(capture.rowCount, 'Gateway has no successful capture for this reference', 409);
    const id = `pay-${reference}`;
    const inserted = await client.query(
      `INSERT INTO payments(id,candidate_id,gateway_reference,status) VALUES($1,$2,$3,'paid')
       ON CONFLICT DO NOTHING RETURNING id`, [id,candidateId,reference]);
    if (inserted.rowCount) {
      const event = { version: 1, candidateId, reference };
      await emit(client, 'payment.confirmed', event);
      await client.query("INSERT INTO jobs(id,kind,payload) VALUES($1,'payment-confirmed',$2)", [`payment:${candidateId}`,event]);
    }
    const { rows: [payment] } = await client.query("SELECT id FROM payments WHERE candidate_id=$1 AND status='paid'", [candidateId]);
    requireValue(payment, 'Payment reference already used', 409);
    return { status: inserted.rowCount ? 'paid' : 'already_paid', paymentId: payment.id };
  });
  res.json(result);
}));

app.post('/simulator/gateway/charge', route(async (req,res) => {
  const { reference, timeout = false } = req.body;
  requireValue(typeof reference === 'string' && /^[0-9a-f-]{36}$/.test(reference) && typeof timeout === 'boolean', 'Invalid capture');
  const { rows: [charge] } = await db.query(
    `INSERT INTO gateway_charges(reference,amount)
     SELECT reference,500 FROM payment_intents WHERE reference::text=$1
     ON CONFLICT(reference) DO UPDATE SET amount=excluded.amount RETURNING reference,amount`, [reference]);
  requireValue(charge, 'Intent not found', 404);
  res.status(timeout ? 504 : 200).json(timeout ? { error: 'Gateway response timed out' } : charge);
}));

app.listen(3001);
