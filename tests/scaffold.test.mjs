import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
test('compose includes broker, database, object storage and three services',()=>{const s=readFileSync('docker-compose.yml','utf8');for(const name of ['redis:','postgres:','minio:','api:','payments:','exams:','cards-worker:','scoring-worker:'])assert.ok(s.includes(name),name);});
