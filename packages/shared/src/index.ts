import express, { type Request, type Response } from 'express';
import pg, { type PoolClient } from 'pg';
import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

export const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export function requireValue(condition: unknown, message: string, status = 400): asserts condition {
  if (!condition) throw new HttpError(status, message);
}

export const hashCandidateToken = (token: string) => createHash('sha256').update(token).digest('hex');

export async function authorizeCandidate(candidateId: string, header?: string) {
  const token = header?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
  requireValue(token, 'Candidate access required', 403);
  const { rowCount } = await db.query('SELECT 1 FROM candidates WHERE id=$1 AND access_hash=$2',
    [candidateId,hashCandidateToken(token)]);
  requireValue(rowCount, 'Candidate access required', 403);
}

export async function lockExam(client: PoolClient, exam: string) {
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [exam]);
}

export async function transaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export function appFor(service: string) {
  const app = express();
  app.use(express.json({ limit: '8mb' }));
  app.get('/health', route(async (_req, res) => {
    await db.query('SELECT 1');
    res.json({ ok: true, service });
  }));
  return app;
}

export function route(handler: (req: Request, res: Response) => Promise<unknown>) {
  return (req: Request, res: Response) => {
    void handler(req, res).catch(error => {
      if (!(error instanceof HttpError)) console.error(error);
      if (res.headersSent) { res.destroy(); return; }
      res.status(error instanceof HttpError ? error.status : 500)
        .json({ error: error instanceof HttpError ? error.message : 'Internal error' });
    });
  };
}

export async function emit(client: PoolClient, topic: string, payload: unknown) {
  await client.query('INSERT INTO outbox(topic,payload) VALUES ($1,$2)', [topic, JSON.stringify(payload)]);
}

export async function queue(kind: string, handle: (client: PoolClient, payload: any) => Promise<void>) {
  while (true) {
    try {
      const worked = await transaction(async client => {
        const { rows: [job] } = await client.query(
          `SELECT * FROM jobs WHERE kind=$1 AND status='queued' AND available_at<=now()
           ORDER BY priority DESC,available_at,id LIMIT 1 FOR UPDATE SKIP LOCKED`, [kind]);
        if (!job) return false;
        await client.query('SAVEPOINT work');
        try {
          await handle(client, job.payload);
          await client.query("UPDATE jobs SET status='completed',updated_at=now() WHERE id=$1", [job.id]);
        } catch (error) {
          await client.query('ROLLBACK TO SAVEPOINT work');
          await client.query(
            `UPDATE jobs SET attempts=attempts+1,status=CASE WHEN attempts>=4 THEN 'failed' ELSE 'queued' END,
             available_at=clock_timestamp()+make_interval(secs=>power(2,attempts)),updated_at=clock_timestamp(),last_error=$2 WHERE id=$1`,
            [job.id, String(error).slice(0, 500)]);
          console.error(kind, job.id, error);
        }
        return true;
      });
      if (!worked) await sleep(150);
    } catch (error) {
      console.error(kind, error);
      await sleep(1000);
    }
  }
}
