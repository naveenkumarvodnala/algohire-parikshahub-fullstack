import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { request, runScenario } from './scenario.mjs';

const api = process.env.API_URL ?? 'http://localhost:3000';
const { id,token } = process.env.RESULT_ID ? {id:process.env.RESULT_ID,token:process.env.RESULT_TOKEN} : await runScenario(10);
assert.ok(token,'RESULT_TOKEN is required when setting RESULT_ID');
const concurrency = Number(process.env.LOAD_CONCURRENCY ?? 25);
const count = Number(process.env.LOAD_REQUESTS ?? 1000);
assert.ok(Number.isSafeInteger(concurrency) && concurrency>0 && Number.isSafeInteger(count) && count>0);
const timings = [];
let next = 0;
let errors = 0;
const start = performance.now();
await Promise.all(Array.from({length:Math.min(concurrency,count)},async ()=>{
  while(next<count) {
    next++;
    const sent = performance.now();
    try {
      const result = await request(api,'/results/'+id,{token});
      assert.ok(result.length>0);
      timings.push(performance.now()-sent);
    } catch {
      errors++;
    }
  }
}));
const seconds = (performance.now()-start)/1000;
timings.sort((a,b)=>a-b);
const percentile = p => timings.length ? Number(timings[Math.ceil(timings.length*p)-1].toFixed(1)) : null;
console.log(JSON.stringify({count,concurrency,errors,seconds:Number(seconds.toFixed(2)),
  successfulRps:Number((timings.length/seconds).toFixed(1)),p50Ms:percentile(.5),p95Ms:percentile(.95),p99Ms:percentile(.99)}));
if(errors) process.exitCode=1;
