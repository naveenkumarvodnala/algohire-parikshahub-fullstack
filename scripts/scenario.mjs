import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const api = process.env.API_URL ?? 'http://localhost:3000';
const exams = process.env.EXAMS_URL ?? 'http://localhost:3002';
const payments = process.env.PAYMENTS_URL ?? 'http://localhost:3001';
const credentials = new Map();

export async function request(base, path, { method = 'GET', body, token, status = 200 } = {}) {
  const headers = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers['content-type'] = Buffer.isBuffer(body) ? 'application/octet-stream' : 'application/json';
  const response = await fetch(base+path, {
    method, headers, body: Buffer.isBuffer(body) ? body : JSON.stringify(body), signal: AbortSignal.timeout(30000),
  });
  if (response.headers.get('content-type')?.includes('application/pdf')) {
    assert.equal(response.status, status);
    return Buffer.from(await response.arrayBuffer());
  }
  const raw = await response.text();
  assert.ok([status].flat().includes(response.status), `${method} ${path}: received HTTP ${response.status}, expected ${status}`);
  return response.headers.get('content-type')?.includes('application/json') ? JSON.parse(raw) : raw;
}

async function eventually(check) {
  const until = Date.now()+60000;
  while (Date.now()<until) {
    const result = await check();
    if (result) return result;
    await sleep(200);
  }
  assert.fail('Timed out waiting for worker');
}

function fixture(seed, number) {
  const exam = `s${number}-${seed}-${randomUUID()}`;
  const path = `/exams/${exam}`;
  const post = (url, body, status = 200) => request(exams,url,{method:'POST',body,status});
  const apply = (i, { preferences = ['North','South','West'], accessibility = 0, waived = true } = {}, status = 201) =>
    request(api,'/candidates',{ method:'POST', status,
      body:{ name:`Demo ${i}`, exam, preferences, accessibility, waived, dob:'2000-01-01' } });
  return {
    exam,
    apply,
    candidate: async (i, options) => {
      const { id,token } = await apply(i, options);
      credentials.set(id,token);
      return id;
    },
    centre: (id,district,shift,counts,status=204) => post(path+'/centres',{ id,district,shift,counts },status),
    allocate: () => post(path+'/allocate',{}),
    cards: () => post(path+'/cards',{},202),
    progress: () => request(exams,path+'/card-progress'),
    crash: candidate => request(exams,path+'/card-crash/'+candidate,{method:'PUT',status:204}),
    key: (version,answers,reason,publishAt = '2000-01-01T00:00:00Z',status = 202) =>
      post(path+'/keys',{version,answers,reason,publishAt},status),
  };
}

const own = (route,id,status = 200) => request(api,`/${route}/${id}`,{token:credentials.get(id),status});
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

async function upload(exam, batch, id, interrupt = false, expected = 200, checksum) {
  const bytes = Buffer.from(JSON.stringify(batch));
  const uploadPath = '/uploads/'+id;
  const put = (path,body,status = 200) => request(exams,path,{method:'PUT',body,status});
  const complete = (status = 200) => request(exams,uploadPath+'/complete',{method:'POST',status});
  const manifest = {exam,hash:checksum ?? hash(bytes),bytes:bytes.length};
  const start = await put(uploadPath,manifest);
  if (start.finished) return complete(expected);
  const halfway = Math.floor(bytes.length/2);
  if (interrupt && start.received === 0) {
    const first = bytes.subarray(0,halfway);
    await put(uploadPath+'/parts/0',first);
    await complete(409);
    assert.deepEqual(await request(exams,uploadPath),{received:halfway,finished:false});
    assert.equal((await put(uploadPath,manifest)).received,halfway);
    assert.equal((await put(uploadPath+'/parts/0',first)).received,halfway);
    await put(uploadPath+'/parts/0',Buffer.from('conflict'),409);
  }
  const { received } = await request(exams,uploadPath);
  await put(uploadPath+'/parts/'+received,bytes.subarray(received));
  return complete(expected);
}

async function pay(candidate, reference, status = 200) {
  return request(payments,'/callbacks/payment',{method:'POST',status,body:{candidateId:candidate,reference,status:'success'}});
}

export async function runScenario(number, seed = 42) {
  const f = fixture(seed, number);
  if (number === 1) {
    const waived = await f.candidate(0);
    await request(payments,'/payments/'+waived+'/intent',{method:'POST',token:credentials.get(waived),status:409});
    const id = await f.candidate(1,{waived:false});
    const intent = (token = credentials.get(id), status = 200) => request(payments,'/payments/'+id+'/intent',{method:'POST',token,status});
    await intent(null,403);
    await intent(credentials.get(waived),403);
    const [first, second] = await Promise.all([intent(),intent()]);
    assert.deepEqual(first,second);
    assert.equal(first.amount,500);
    const capture = (timeout,status) => request(payments,'/simulator/gateway/charge',{
      method:'POST',status,body:{reference:first.reference,timeout},
    });
    await pay(id,first.reference,409);
    await capture(true,504);
    assert.deepEqual(await capture(false,200),{reference:first.reference,amount:500});
    assert.deepEqual(await own('payments',id),[]);
    const callbacks = await Promise.all(Array.from({length:8},() => pay(id,first.reference)));
    assert.equal(callbacks.filter(reply => reply.status==='paid').length,1);
    // Replay a delayed callback without wall-clock waiting.
    assert.deepEqual(await pay(id,first.reference),{status:'already_paid',paymentId:callbacks[0].paymentId});
    await pay(id,randomUUID(),409);
    assert.equal((await own('payments',id)).length,1);
    await f.centre('N','North',1,[2,0,0,0]);
    await eventually(async () => {
      await f.allocate();
      return own('allocations',id);
    });
    return;
  }

  if (number === 2) {
    await f.centre('Empty','West',3,[0,0,0,0]);
    await f.centre('Empty','West',3,[0,0,0,0]);
    await f.centre('Empty','West',3,[1,0,0,0],409);
    await f.centre('N','North',1,[3,2,2,3]);
    await f.centre('S','South',2,[3,2,2,3]);
    const ids = [];
    for (let i=0;i<20;i++) ids.push(await f.candidate(i,{accessibility:[0,1,2,3,0,1,2,3,0,3][(i+seed)%10]}));
    await f.candidate(21,{waived:false});
    const runs = await Promise.all([f.allocate(),f.allocate()]);
    assert.equal(runs.reduce((sum,r)=>sum+r.assigned,0),20);
    const seats = await Promise.all(ids.map(id => own('allocations',id)));
    assert.equal(new Set(seats.map(seat => JSON.stringify(seat))).size,20);
    for (const [i,seat] of seats.entries()) {
      const mask = seat.seat_no<=3 ? 0 : seat.seat_no<=5 ? 1 : seat.seat_no<=7 ? 2 : 3;
      const needed = [0,1,2,3,0,1,2,3,0,3][(i+seed)%10];
      assert.equal(mask & needed,needed);
      assert.ok(seat.seat_no>=1 && seat.seat_no<=10);
      assert.equal(seat.shift,seat.centre_id==='N' ? 1 : 2);
    }
    assert.equal((await f.allocate()).assigned,0);
    assert.deepEqual(await Promise.all(ids.map(id => own('allocations',id))),seats);
    return;
  }

  if (number === 4) {
    const count = 18;
    await f.centre('N','North',1,[count,0,0,0]);
    const ids = await Promise.all(Array.from({length:count},(_,i)=>f.candidate(i)));
    assert.equal((await f.allocate()).assigned,count);
    await f.crash([...ids].sort()[Math.floor(count/2)]);
    assert.equal((await f.cards()).queued,count);
    const progress = await eventually(async () => {
      const state = await f.progress();
      assert.equal(state.failed,0);
      return state.completed===count && state;
    });
    assert.deepEqual(progress,{total:count,completed:count,failed:0,crashes:1});
    assert.equal((await f.cards()).queued,0);
    await request(api,`/cards/${ids[0]}/pdf`,{token:credentials.get(ids[1]),status:403});
    for (const id of ids) {
      assert.equal((await own('cards',id)).status,'completed');
      const pdf = await request(api,`/cards/${id}/pdf`,{token:credentials.get(id)});
      assert.equal(pdf.subarray(0,5).toString(),'%PDF-');
    }
    return;
  }

  assert.ok(number===7 || number===10,'Supported scenarios are 1, 2, 4, 7 and 10');
  const ids = [];
  for (const [shift,district] of ['North','South','West'].entries()) {
    await f.centre('C'+shift,district,shift+1,[2,0,0,0]);
    const preferences = [district,...['North','South','West'].filter(item=>item!==district)];
    ids.push(await f.candidate(shift*2,{preferences}),await f.candidate(shift*2+1,{preferences}));
  }
  assert.equal((await f.allocate()).assigned,6);
  const sheet = (candidateId,i) => ({
    candidateId,answers:Array.from({length:150},(_,question) => {
      if (question>3) return question<4+Math.floor(i/2) ? 'A' : null;
      return i%2 ? (question===3 ? 'B' : 'A') : (question===3 ? null : 'B');
    }),
  });
  const batch = ids.map(sheet);
  const name = i => f.exam+'-h'+i;
  if (number===7) {
    const bad = await upload(f.exam,batch,name(0),false,422,'0'.repeat(64));
    assert.equal(bad.error,'Manifest checksum mismatch');
    assert.equal((await request(exams,'/uploads/'+name(0))).finished,false);
  }
  assert.deepEqual(await upload(f.exam,batch,name(1),true),{inserted:6,duplicate:false});
  const duplicates = await Promise.all([upload(f.exam,batch,name(2)),upload(f.exam,[...batch].reverse(),name(3))]);
  for (const result of duplicates) assert.deepEqual(result,{inserted:0,duplicate:true});
  assert.deepEqual(await upload(f.exam,batch,name(2)),{inserted:0,duplicate:true});

  const original = Object.fromEntries([1,2,3].map(shift=>[shift,Array.from({length:150},()=>['A'])]));
  const unpaid = await f.candidate(99,{waived:false});
  await f.key(1,original,'Initial key');
  assert.equal((await f.apply(100,{},409)).error,'Exam roster is frozen');
  const lateIntent = await request(payments,'/payments/'+unpaid+'/intent',{
    method:'POST',token:credentials.get(unpaid),status:409,
  });
  assert.equal(lateIntent.error,'Exam roster is frozen');
  await eventually(async () => (await own('results',ids[0])).length===1);
  if (number===7) {
    for (const id of ids) assert.equal((await own('results',id)).length,1);
    const changed = [{...batch[0],answers:['C',...batch[0].answers.slice(1)]}];
    await upload(f.exam,changed,name(4),false,409);
    return { id:ids[0],token:credentials.get(ids[0]) };
  }

  const revised = Object.fromEntries([1,2,3].map(shift=>{
    const key = structuredClone(original[shift]);
    key[0]=['B']; key[1]=['B','C']; key[2]=['B']; key[3]=null;
    return [shift,key];
  }));
  const before = await Promise.all(ids.map(id=>own('results',id)));
  await f.key(2,revised,'Three corrected questions and one dropped');
  await eventually(async ()=>(await own('results',ids[0])).length===2);
  const expectedRaw = ids.map((_,index)=>(index%2 ? 0.25 : 4)+Math.floor(index/2));
  const mean = expectedRaw.reduce((sum,raw)=>sum+raw,0)/ids.length;
  const sd = Math.sqrt(expectedRaw.reduce((sum,raw)=>sum+(raw-mean)**2,0)/ids.length);
  for (const [index,id] of ids.entries()) {
    const revisions = await own('results',id);
    assert.deepEqual(revisions.slice(0,1),before[index]);
    const [old,current] = revisions;
    assert.equal(current.version,2);
    assert.equal(current.sheet_digest,old.sheet_digest);
    assert.equal(Number(old.raw),(index%2 ? 2.75 : -0.75)+Math.floor(index/2));
    assert.equal(Number(current.raw),expectedRaw[index]);
    assert.equal(Number(current.normalized),Number((mean+(index%2 ? -sd : sd)).toFixed(2)));
    assert.notEqual(current.rank,old.rank);
    assert.deepEqual(current.marks.slice(0,4),index%2 ? [-0.25,-0.25,-0.25,1] : [1,1,1,1]);
    assert.equal(current.reason,'Three corrected questions and one dropped');
  }
  await f.key(3,revised,'Future release','2999-01-01T00:00:00Z');
  // The next version can only be accepted after the preceding score job commits.
  await eventually(async () => (await f.key(4,revised,'Private checkpoint',null,[202,409])).version===4);
  assert.equal((await own('results',ids[0])).length,2);
  await request(api,'/results/'+ids[0],{token:credentials.get(ids[1]),status:403});
  return {id:ids[0],token:credentials.get(ids[0])};
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const selected = process.argv[2] && process.argv[2]!=='all' ? [Number(process.argv[2])] : [1,2,4,7,10];
  const seed = Number(process.argv[3] ?? 42);
  assert.ok(Number.isSafeInteger(seed) && seed>=0,'Seed must be a nonnegative integer');
  for (const number of selected) {
    await runScenario(number,seed);
    console.log(`Scenario ${number} passed (seed ${seed})`);
  }
}
