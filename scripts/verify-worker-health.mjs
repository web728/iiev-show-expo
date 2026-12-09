// Read-only production check. No form submissions, credentials, or data writes.
const base = process.argv[2] || 'https://www.iievshow.com';
const url = new URL('/api/health/', base);
let passed = 0;
let failed = 0;
async function check(label) {
  try {
    const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(20000) });
    const data = await response.json();
    const ok = response.status === 200 && data.ok === true && data.checks?.db === 'ok';
    if (ok) passed++; else failed++;
    console.log(`${label}: HTTP ${response.status}; db=${data.checks?.db ?? 'unknown'}; ${ok ? 'PASS' : 'FAIL'}`);
  } catch (error) {
    failed++;
    console.log(`${label}: FAIL (${error instanceof Error ? error.name : 'request error'})`);
  }
}
console.log('Checking', url.href);
for (let i = 1; i <= 20; i++) await check(`Sequential ${i}/20`);
for (let batch = 0; batch < 2; batch++) {
  await Promise.all(Array.from({ length: 5 }, (_, i) => check(`Concurrent ${batch * 5 + i + 1}/10`)));
}
console.log(`\nDatabase stability: ${passed}/30 passed; ${failed} failed.`);
if (failed) process.exitCode = 1;
