const base=process.env.BASE_URL??'http://localhost:3000';
const check=await fetch(`${base}/health`);if(!check.ok)throw new Error('API not healthy');
console.log('Health scenario PASS');
console.log('Other required scenarios NOT IMPLEMENTED yet: 1,2,4,7,10');
