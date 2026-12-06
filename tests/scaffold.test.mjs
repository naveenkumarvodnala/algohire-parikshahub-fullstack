import test from 'node:test';
import assert from 'node:assert/strict';
import { allocate } from '../dist/packages/shared/src/allocation.js';
import { runScenario } from '../scripts/scenario.mjs';

test('allocation conserves seats over generated capacity and preference combinations', () => {
  let state = 20261206;
  const rand = max => {
    state = (Math.imul(1664525,state)+1013904223)>>>0;
    return (state>>>16)%max;
  };
  for (let run=0;run<150;run++) {
    const districts = ['North','South','West'];
    const seats = Array.from({length:rand(100)},(_,i)=>({
      centre_id:'C'+i,shift:1+rand(3),seat_no:1,district:districts[rand(3)],features:rand(4),
    }));
    const applicants = Array.from({length:rand(130)},(_,i)=>{
      const first = rand(3);
      return {id:String(i),preferences:[districts[first],districts[(first+1)%3],districts[(first+2)%3]],accessibility:rand(4)};
    });
    const result = allocate(applicants,seats);
    assert.deepEqual(result,allocate(applicants,seats));
    assert.equal(new Set(result.assignments.map(seat=>seat.centre_id)).size,result.assignments.length);
    assert.equal(new Set([...result.assignments.map(seat=>seat.candidate_id),...result.unassigned]).size,applicants.length);
    for (const seat of result.assignments) {
      const candidate = applicants[Number(seat.candidate_id)];
      assert.equal(seat.features & candidate.accessibility,candidate.accessibility);
    }
  }
});

for (const number of [1,2,4,7,10]) {
  test(`live scenario ${number}`, {skip:process.env.LIVE_TESTS!=='1' && 'requires running Compose stack',timeout:120000},
    async ()=>{ await runScenario(number,42); });
}
