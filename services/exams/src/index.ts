import { createHash } from 'node:crypto';
import express from 'express';
import { allocate } from '../../../packages/shared/src/allocation.js';
import { appFor, db, emit, queue, requireValue, route, transaction } from '../../../packages/shared/src/index.js';
import { objectBytes, putObject } from '../../../packages/shared/src/storage.js';

const app = appFor('exams');
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const identifier = (value: unknown) => typeof value === 'string' && /^[\w-]{1,100}$/.test(value);
const digest = (value: unknown) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const lock = 'SELECT pg_advisory_xact_lock(hashtextextended($1,0))';
const options = ['A','B','C','D'];

app.post('/exams/:exam/centres', route(async (req, res) => {
  const { exam } = req.params;
  const { id, district, shift, counts } = req.body;
  requireValue(identifier(exam) && identifier(id) && typeof district === 'string' &&
    district.length > 0 && district.length <= 100 && [1,2,3].includes(shift) &&
    Array.isArray(counts) && counts.length === 4 &&
    counts.every(count => Number.isInteger(count) && count >= 0) &&
    counts.reduce((sum, count) => sum + count, 0) <= 1200, 'Invalid centre');
  await transaction(async client => {
    await client.query(lock, [exam]);
    await client.query('INSERT INTO centres VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING', [exam,id,district,shift]);
    const { rows: [centre] } = await client.query('SELECT district FROM centres WHERE exam=$1 AND id=$2 AND shift=$3', [exam,id,shift]);
    requireValue(centre.district === district, 'Centre already configured', 409);
    const { rows: existing } = await client.query(
      'SELECT features,count(*)::int AS count FROM seats WHERE exam=$1 AND centre_id=$2 AND shift=$3 GROUP BY features',
      [exam,id,shift]);
    if (existing.length) {
      requireValue(counts.every((count, features) => count === (existing.find(row => row.features === features)?.count ?? 0)),
        'Seat configuration is immutable', 409);
      return;
    }
    await client.query(
      `INSERT INTO seats SELECT $1,$2,$3,row_number() OVER(ORDER BY mask,n),mask
       FROM unnest($4::int[]) WITH ORDINALITY AS c(count,ord)
       CROSS JOIN LATERAL generate_series(1,count) n CROSS JOIN LATERAL (SELECT (ord-1)::int mask) m`,
      [exam,id,shift,counts]);
  });
  res.sendStatus(204);
}));

app.post('/exams/:exam/allocate', route(async (req, res) => {
  const { exam } = req.params;
  const result = await transaction(async client => {
    await client.query(lock, [exam]);
    const { rows: applicants } = await client.query(
      `SELECT c.id,c.preferences,c.accessibility FROM candidates c
       WHERE c.exam=$1 AND (c.waived OR EXISTS(SELECT 1 FROM exam_eligibility e WHERE e.candidate_id=c.id))
       AND NOT EXISTS(SELECT 1 FROM allocations a WHERE a.candidate_id=c.id) ORDER BY c.applied_at,c.id`, [exam]);
    const { rows: seats } = await client.query(
      `SELECT s.centre_id,s.shift,s.seat_no,c.district,s.features FROM seats s
       JOIN centres c ON (s.exam,s.centre_id,s.shift)=(c.exam,c.id,c.shift)
       WHERE s.exam=$1 AND NOT EXISTS(SELECT 1 FROM allocations a
       WHERE (a.exam,a.centre_id,a.shift,a.seat_no)=(s.exam,s.centre_id,s.shift,s.seat_no))
       ORDER BY s.centre_id,s.shift,s.seat_no`, [exam]);
    const { assignments, unassigned } = allocate(applicants, seats);
    if (assignments.length) {
      const { rowCount } = await client.query('SELECT 1 FROM answer_keys WHERE exam=$1 LIMIT 1', [exam]);
      requireValue(!rowCount, 'Exam roster is frozen', 409);
    }
    for (let offset = 0; offset < assignments.length; offset += 5000) {
      await client.query(
        `INSERT INTO allocations SELECT candidate_id,$1,centre_id,shift,seat_no
         FROM jsonb_to_recordset($2::jsonb) AS x(candidate_id text,centre_id text,shift int,seat_no int)`,
        [exam,JSON.stringify(assignments.slice(offset,offset+5000))]);
    }
    if (assignments.length) await emit(client, 'allocation.completed', { version: 1, exam, count: assignments.length });
    return { assigned: assignments.length, unassigned };
  });
  res.json(result);
}));

app.post('/exams/:exam/cards', route(async (req, res) => {
  const { rowCount } = await db.query(
    `INSERT INTO jobs(id,kind,payload)
     SELECT 'card:'||candidate_id,'card',jsonb_build_object('candidateId',candidate_id,'token',gen_random_uuid())
     FROM allocations WHERE exam=$1 ORDER BY candidate_id ON CONFLICT DO NOTHING`, [req.params.exam]);
  res.status(202).json({ queued: rowCount });
}));

app.put('/exams/:exam/card-crash/:candidateId', route(async (req,res) => {
  requireValue(process.env.ENABLE_CARD_CRASH === '1', 'Crash simulator is disabled', 404);
  const { rowCount } = await db.query(
    `INSERT INTO card_crash_faults(candidate_id)
     SELECT candidate_id FROM allocations WHERE exam=$1 AND candidate_id=$2 ON CONFLICT DO NOTHING`,
    [req.params.exam,req.params.candidateId]);
  requireValue(rowCount, 'Allocation is missing or fault is already configured', 409);
  res.sendStatus(204);
}));

app.get('/exams/:exam/card-progress', route(async (req,res) => {
  const { rows: [row] } = await db.query(
    `SELECT count(*)::int AS total,count(c.candidate_id)::int AS completed,
       count(*) FILTER(WHERE j.status='failed')::int AS failed,
       (SELECT count(*)::int FROM card_crash_faults f JOIN allocations b USING(candidate_id)
        WHERE b.exam=$1 AND f.fired) AS crashes
     FROM allocations a LEFT JOIN cards c USING(candidate_id) LEFT JOIN jobs j ON j.id='card:'||a.candidate_id
     WHERE a.exam=$1`, [req.params.exam]);
  res.json(row);
}));

app.put('/uploads/:id', route(async (req,res) => {
  const { exam, bytes, hash } = req.body;
  requireValue(identifier(req.params.id) && identifier(exam) && digest(hash) &&
    Number.isInteger(bytes) && bytes > 0 && bytes <= 8388608, 'Invalid manifest');
  const { rows: [row] } = await db.query(
    `INSERT INTO uploads(id,exam,digest,bytes) VALUES($1,$2,$3,$4)
     ON CONFLICT(id) DO UPDATE SET id=excluded.id
     WHERE (uploads.exam,uploads.digest,uploads.bytes)=(excluded.exam,excluded.digest,excluded.bytes)
     RETURNING received,finished`, [req.params.id,exam,hash,bytes]);
  requireValue(row, 'Upload manifest differs', 409);
  res.json(row);
}));

app.get('/uploads/:id', route(async (req,res) => {
  const { rows: [row] } = await db.query('SELECT received,finished FROM uploads WHERE id=$1', [req.params.id]);
  requireValue(row, 'Upload not found', 404);
  res.json(row);
}));

app.put('/uploads/:id/parts/:offset', express.raw({ type: 'application/octet-stream', limit: '1mb' }), route(async (req,res) => {
  const id = req.params.id;
  const offset = Number(req.params.offset);
  const bytes = req.body;
  requireValue(Number.isSafeInteger(offset) && offset >= 0 && Buffer.isBuffer(bytes) && bytes.length, 'Invalid chunk');
  const received = await transaction(async client => {
    const { rows: [upload] } = await client.query('SELECT * FROM uploads WHERE id=$1 FOR UPDATE', [id]);
    requireValue(upload, 'Upload not found', 404);
    const hash = sha(bytes);
    if (offset < upload.received) {
      const { rows: [part] } = await client.query('SELECT digest FROM upload_parts WHERE upload_id=$1 AND offset_bytes=$2', [id,offset]);
      requireValue(part?.digest === hash, 'Chunk differs from stored chunk', 409);
      return upload.received;
    }
    requireValue(!upload.finished && offset === upload.received && offset+bytes.length <= upload.bytes, 'Unexpected chunk offset or length', 409);
    const key = `parts/${id}/${offset}/${hash}`;
    await putObject(key, bytes, 'application/octet-stream');
    await client.query('INSERT INTO upload_parts VALUES($1,$2,$3,$4,$5)', [id,offset,bytes.length,hash,key]);
    const next = offset+bytes.length;
    await client.query('UPDATE uploads SET received=$2 WHERE id=$1', [id,next]);
    return next;
  });
  res.json({ received });
}));

app.post('/uploads/:id/complete', route(async (req,res) => {
  const result = await transaction(async client => {
    const id = req.params.id;
    const { rows: [upload] } = await client.query('SELECT * FROM uploads WHERE id=$1 FOR UPDATE', [id]);
    requireValue(upload, 'Upload not found', 404);
    if (upload.finished) return { inserted: 0, duplicate: true };
    requireValue(upload.received === upload.bytes, 'Upload incomplete', 409);
    const { rows: parts } = await client.query('SELECT object_key FROM upload_parts WHERE upload_id=$1 ORDER BY offset_bytes', [id]);
    const chunks = [];
    for (const part of parts) chunks.push(await objectBytes(part.object_key));
    const content = Buffer.concat(chunks);
    requireValue(sha(content) === upload.digest, 'Manifest checksum mismatch', 422);
    let sheets: any;
    try { sheets = JSON.parse(content.toString('utf8')); } catch { requireValue(false, 'Invalid sheet batch JSON', 422); }
    requireValue(Array.isArray(sheets) && sheets.length > 0 && sheets.length <= 1000, 'Invalid sheet batch', 422);
    await client.query(lock, [upload.exam]);
    const { rowCount: frozen } = await client.query('SELECT 1 FROM answer_keys WHERE exam=$1 LIMIT 1', [upload.exam]);
    let inserted = 0;
    for (const sheet of sheets) {
      requireValue(sheet && identifier(sheet.candidateId) && Array.isArray(sheet.answers) && sheet.answers.length === 150 &&
        sheet.answers.every((answer: unknown) => answer === null || options.includes(answer as string)), 'Invalid sheet', 422);
      const { rows: [allocation] } = await client.query('SELECT exam FROM allocations WHERE candidate_id=$1', [sheet.candidateId]);
      requireValue(allocation?.exam === upload.exam, 'Sheet candidate is outside this exam roster', 422);
      const canonical = Buffer.from(JSON.stringify({ candidateId: sheet.candidateId, answers: sheet.answers }));
      const hash = sha(canonical);
      const { rows: [prior] } = await client.query('SELECT digest FROM answer_sheets WHERE candidate_id=$1', [sheet.candidateId]);
      if (prior) {
        requireValue(prior.digest === hash, 'Different sheet already accepted for candidate', 409);
        continue;
      }
      requireValue(!frozen, 'Exam sheet roster is frozen', 409);
      const key = `sheets/${hash}.json`;
      await putObject(key, canonical, 'application/json');
      await client.query('INSERT INTO answer_sheets VALUES($1,$2,$3,$4,$5)',
        [sheet.candidateId,upload.exam,hash,key,JSON.stringify(sheet.answers)]);
      inserted++;
    }
    await client.query('UPDATE uploads SET finished=true WHERE id=$1', [id]);
    if (inserted) await emit(client, 'sheets.accepted', { version: 1, exam: upload.exam, uploadId: id, count: inserted });
    return { inserted, duplicate: inserted === 0 };
  });
  res.json(result);
}));

app.post('/exams/:exam/keys', route(async (req,res) => {
  const { exam } = req.params;
  const { version, answers, reason, publishAt = null } = req.body;
  requireValue(Number.isInteger(version) && version > 0 && version <= 2147483647 &&
    typeof reason === 'string' && reason.trim().length > 0 && reason.length <= 500 &&
    (publishAt === null || (typeof publishAt === 'string' && Number.isFinite(Date.parse(publishAt)))) &&
    answers && [1,2,3].every(shift => Array.isArray(answers[shift]) && answers[shift].length === 150 &&
      answers[shift].every((key: unknown) => key === null || (Array.isArray(key) && key.length > 0 &&
        key.length <= 4 && key.every(answer => options.includes(answer)) && new Set(key).size === key.length))),
    'Invalid key');
  await transaction(async client => {
    await client.query(lock, [exam]);
    const { rows: [latest] } = await client.query('SELECT version,scored_at FROM answer_keys WHERE exam=$1 ORDER BY version DESC LIMIT 1', [exam]);
    const { rows: [same] } = await client.query(
      `SELECT version FROM answer_keys WHERE exam=$1 AND version=$2 AND answers=$3::jsonb AND reason=$4
       AND publish_at IS NOT DISTINCT FROM $5::timestamptz`, [exam,version,JSON.stringify(answers),reason,publishAt]);
    if (same) return;
    requireValue(version === (latest?.version ?? 0)+1 && (!latest || latest.scored_at), 'Previous revision must finish first', 409);
    const { rows: [roster] } = await client.query(
      `SELECT EXISTS(SELECT 1 FROM allocations WHERE exam=$1) AS populated,
       EXISTS(SELECT 1 FROM allocations a WHERE exam=$1 AND NOT EXISTS
       (SELECT 1 FROM answer_sheets s WHERE s.candidate_id=a.candidate_id)) AS missing`, [exam]);
    requireValue(roster.populated && !roster.missing, 'Every allocated candidate must have an accepted sheet', 409);
    await client.query('INSERT INTO answer_keys(exam,version,answers,reason,publish_at) VALUES($1,$2,$3,$4,$5)',
      [exam,version,JSON.stringify(answers),reason,publishAt]);
    await client.query("INSERT INTO jobs(id,kind,payload) VALUES($1,'score',$2)", [`score:${exam}:${version}`,{ exam,version }]);
    await emit(client, 'key.created', { version: 1, exam, keyVersion: version });
  });
  res.status(202).json({ version });
}));

app.listen(3002);
void queue('payment-confirmed', async (client, { candidateId }) => {
  await client.query('INSERT INTO exam_eligibility VALUES($1) ON CONFLICT DO NOTHING', [candidateId]);
});
