import {db,redis} from '../../../packages/shared/src/index.js';
console.log('cards worker ready');
while(true){const item=await redis.brpop('queue:cards',0);if(!item)continue;const id=item[1];try{await db.query("UPDATE jobs SET status='completed',updated_at=now() WHERE id=$1",[id]);console.log('card completed',id);}catch(e){console.error(e);await redis.lpush('queue:cards',id);await new Promise(r=>setTimeout(r,1000));}}
