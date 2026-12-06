import pg from 'pg';
import Redis from 'ioredis';
export const db = new pg.Pool({connectionString:process.env.DATABASE_URL});
export const redis = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379');
export async function emit(topic:string,payload:unknown){await db.query('INSERT INTO outbox(topic,payload) VALUES ($1,$2)',[topic,JSON.stringify(payload)]);}
export function json(res:any,code:number,body:unknown){res.status(code).json(body);}
