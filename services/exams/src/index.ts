import express from 'express';
import {db,redis} from '../../../packages/shared/src/index.js';
const app=express();app.use(express.json());
app.post('/cards/:candidateId',async(req,res)=>{const id=`card-${req.params.candidateId}`;await db.query("INSERT INTO jobs(id,kind,payload) VALUES($1,'card',$2) ON CONFLICT(id) DO NOTHING",[id,JSON.stringify({candidateId:req.params.candidateId})]);await redis.lpush('queue:cards',id);res.status(202).json({jobId:id});});
app.post('/sheets',async(req,res)=>{const {id,candidateId,contentHash}=req.body;if(!id||!candidateId||!contentHash)return res.status(400).json({error:'missing fields'});const q=await db.query('INSERT INTO answer_sheets(id,candidate_id,content_hash) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING id',[id,candidateId,contentHash]);if(q.rowCount)await redis.lpush('queue:scoring',id);res.status(202).json({accepted:!!q.rowCount,duplicate:!q.rowCount});});
app.post('/keys',async(req,res)=>{const {version,answers,final}=req.body;await db.query('INSERT INTO answer_keys(version,answers,final) VALUES($1,$2,$3) ON CONFLICT(version) DO NOTHING',[version,JSON.stringify(answers),!!final]);res.status(201).json({version});});
app.listen(3002,()=>console.log('exams on 3002'));
