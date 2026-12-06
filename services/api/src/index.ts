import { createHash, randomBytes } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { appFor, db, requireValue, route } from '../../../packages/shared/src/index.js';
import { getObject } from '../../../packages/shared/src/storage.js';

const app = appFor('api');

const hash = (token: string) => createHash('sha256').update(token).digest('hex');

function validDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0,10) === value;
}

async function authorized(candidate: string, header?: string) {
  const token = header?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
  requireValue(token, 'Candidate access required', 403);
  const { rowCount } = await db.query('SELECT 1 FROM candidates WHERE id=$1 AND access_hash=$2', [candidate,hash(token)]);
  requireValue(rowCount, 'Candidate access required', 403);
}

app.post('/candidates', route(async (req, res) => {
  const { name, preferences, accessibility = 0, waived = false, dob, exam } = req.body;
  requireValue(typeof name === 'string' && name.length > 0 && name.length <= 200 &&
    Array.isArray(preferences) && preferences.length === 3 && new Set(preferences).size === 3 &&
    preferences.every(value => typeof value === 'string' && value.length > 0 && value.length <= 100) &&
    Number.isInteger(accessibility) && accessibility >= 0 && accessibility <= 3 && typeof waived === 'boolean' &&
    validDate(dob) &&
    typeof exam === 'string' && /^[\w-]{1,100}$/.test(exam), 'Invalid application');
  const token = randomBytes(32).toString('hex');
  const { rows: [candidate] } = await db.query(
    `INSERT INTO candidates(id,name,district,preferences,accessibility,waived,dob,exam,access_hash)
     VALUES(gen_random_uuid()::text,$1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [name,preferences[0],preferences,accessibility,waived,dob,exam,hash(token)]);
  res.status(201).json({ ...candidate,token });
}));

app.get('/payments/:candidateId', route(async (req, res) => {
  await authorized(req.params.candidateId, req.header('authorization'));
  const { rows } = await db.query('SELECT id,status FROM payments WHERE candidate_id=$1', [req.params.candidateId]);
  res.json(rows);
}));

app.get('/allocations/:candidateId', route(async (req, res) => {
  await authorized(req.params.candidateId, req.header('authorization'));
  const { rows: [row] } = await db.query('SELECT centre_id,shift,seat_no FROM allocations WHERE candidate_id=$1', [req.params.candidateId]);
  res.json(row ?? null);
}));

app.get('/cards/:candidateId', route(async (req, res) => {
  await authorized(req.params.candidateId, req.header('authorization'));
  const { rows: [row] } = await db.query(
    'SELECT status FROM jobs WHERE id=$1', [`card:${req.params.candidateId}`]);
  res.json(row ?? { status: 'not_requested' });
}));

app.get('/cards/:candidateId/pdf', route(async (req, res) => {
  await authorized(req.params.candidateId, req.header('authorization'));
  const { rows: [row] } = await db.query('SELECT object_key FROM cards WHERE candidate_id=$1', [req.params.candidateId]);
  requireValue(row, 'Card is unavailable', 404);
  const stream = await getObject(row.object_key);
  res.type('application/pdf');
  await pipeline(stream, res);
}));

app.get('/verify/:token', route(async (req, res) => {
  const { rowCount } = await db.query('SELECT 1 FROM cards WHERE token::text=$1', [req.params.token]);
  res.json({ valid: Boolean(rowCount) });
}));

app.get('/results/:candidateId', route(async (req, res) => {
  await authorized(req.params.candidateId, req.header('authorization'));
  const { rows } = await db.query(
    `SELECT r.version,r.raw,r.normalized,r.wrong,r.rank,r.marks,k.reason,r.sheet_digest
     FROM results r JOIN answer_keys k USING(exam,version)
     WHERE candidate_id=$1 AND k.scored_at IS NOT NULL AND k.publish_at<=now()
     ORDER BY version`, [req.params.candidateId]);
  res.json(rows);
}));

app.listen(3000);
