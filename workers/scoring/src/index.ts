import { queue, emit } from '../../../packages/shared/src/index.js';

await queue('score', async (client, { exam, version }) => {
  await client.query(
    `INSERT INTO results(exam,version,candidate_id,raw,wrong,marks,sheet_digest)
     SELECT $1,$2,s.candidate_id,sum(m.mark),count(*) FILTER (WHERE m.mark<0),
       jsonb_agg(m.mark ORDER BY q.number),s.digest
     FROM answer_sheets s JOIN allocations a USING(candidate_id)
     JOIN answer_keys k ON k.exam=s.exam AND k.version=$2
     CROSS JOIN LATERAL jsonb_array_elements(s.answers) WITH ORDINALITY q(answer,number)
     CROSS JOIN LATERAL (SELECT k.answers->(a.shift::text)->((q.number-1)::int) AS choices) item
     CROSS JOIN LATERAL (SELECT CASE WHEN choices='null'::jsonb THEN 1
       WHEN q.answer='null'::jsonb THEN 0 WHEN choices @> jsonb_build_array(q.answer) THEN 1 ELSE -0.25 END AS mark) m
     WHERE s.exam=$1 GROUP BY s.candidate_id,s.digest`, [exam,version]);
  await client.query(
    `INSERT INTO normalization
     SELECT $1,$2,shift,avg(raw),stddev_pop(raw)
     FROM results JOIN allocations USING(candidate_id) WHERE results.exam=$1 AND version=$2 GROUP BY shift
     UNION ALL
     SELECT $1,$2,0,avg(raw),stddev_pop(raw) FROM results WHERE exam=$1 AND version=$2`, [exam,version]);
  await client.query(
    `UPDATE results r SET normalized=round(CASE WHEN local.sd=0 THEN overall.mean
       ELSE (r.raw-local.mean)/local.sd*overall.sd+overall.mean END,2)
     FROM allocations a,normalization local,normalization overall
     WHERE r.exam=$1 AND r.version=$2 AND a.candidate_id=r.candidate_id
       AND (local.exam,local.version,local.shift)=($1,$2,a.shift)
       AND (overall.exam,overall.version,overall.shift)=($1,$2,0)`, [exam,version]);
  await client.query(
    `WITH ranked AS (
       SELECT candidate_id,row_number() OVER(ORDER BY normalized DESC,wrong,dob,candidate_id) AS position
       FROM results JOIN candidates ON candidates.id=results.candidate_id WHERE results.exam=$1 AND version=$2
     ) UPDATE results r SET rank=ranked.position FROM ranked
       WHERE r.exam=$1 AND r.version=$2 AND r.candidate_id=ranked.candidate_id`, [exam,version]);
  await client.query('UPDATE answer_keys SET scored_at=now() WHERE exam=$1 AND version=$2', [exam,version]);
  await emit(client, 'results.scored', { version: 1, exam, keyVersion: version });
});
