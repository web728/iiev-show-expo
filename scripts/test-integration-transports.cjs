/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const ts = require('typescript');
const { generateKeyPairSync, verify } = require('node:crypto');
const { gzipSync } = require('node:zlib');
function load(file, mocks) {
  const source = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true }, reportDiagnostics: true });
  assert.equal(source.diagnostics.length, 0);
  const mod = { exports: {} };
  new Function('require', 'module', 'exports', source.outputText)(name => name in mocks ? mocks[name] : require(name), mod, mod.exports);
  return mod.exports;
}
test('Sheets signs JWT, uses native fetch, caches token within scope and decodes gzip', async () => {
  const scope = { resources: new Map() };
  const { googleSheetsClient } = load('src/lib/integrations/google-rest.ts', { 'server-only': {}, '@/lib/db/request-scope.mjs': { currentRequestScope: () => scope } });
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const old = global.fetch; let tokens = 0; let calls = 0;
  global.fetch = async (url, options) => {
    if (url === 'https://oauth2.googleapis.com/token') {
      tokens++;
      const [h,p,s] = options.body.get('assertion').split('.');
      assert.equal(JSON.parse(Buffer.from(p,'base64url')).iss, 'test@example.test');
      assert.ok(verify('RSA-SHA256', Buffer.from(`${h}.${p}`), publicKey, Buffer.from(s,'base64url')));
      return Response.json({ access_token: 'test-token' });
    }
    calls++; assert.equal(options.headers.Authorization,'Bearer test-token');
    return new Response(gzipSync(JSON.stringify({ values: [['x']] })));
  };
  try {
    const c = googleSheetsClient({client_email:'test@example.test', private_key:privateKey.export({type:'pkcs8',format:'pem'})});
    const request = {url:'https://sheets.googleapis.com/v4/spreadsheets/test/values/A1',method:'GET'};
    assert.deepEqual((await c.request(request)).data,{values:[['x']]});
    await c.request(request); assert.equal(tokens,1); assert.equal(calls,2);
    scope.resources.clear(); await c.request(request); assert.equal(tokens,2);
    global.fetch = async () => new Response(gzipSync(JSON.stringify({error:{status:'PERMISSION_DENIED',message:'private'}})),{status:403});
    await assert.rejects(c.request(request), /Google Sheets: HTTP 403 \(PERMISSION_DENIED\)/);
  } finally {global.fetch=old;}
});
test('Resend preserves multiple recipients, reply-to, attachments and retry key; errors stay pending', async () => {
  const {sendIntegrationMail} = load('src/lib/integrations/mail-transport.ts', {'server-only':{},nodemailer:{createTransport(){throw Error('unexpected SMTP');}}});
  const old = global.fetch; const oldKey=process.env.RESEND_API_KEY; const oldFrom=process.env.EMAIL_FROM;
  process.env.RESEND_API_KEY='test'; process.env.EMAIL_FROM='sender@example.test';
  const keys=[];
  global.fetch=async(url,options)=>{assert.equal(url,'https://api.resend.com/emails'); const body=JSON.parse(options.body); assert.deepEqual(body.to,['a@example.test','b@example.test']); assert.equal(body.reply_to,'reply@example.test'); assert.equal(body.attachments[0].content,'eA=='); keys.push(options.headers['Idempotency-Key']); return Response.json({id:'accepted'});};
  const msg={to:['a@example.test','b@example.test'],subject:'test',text:'test',html:'<p>test</p>',replyTo:'reply@example.test',idempotencyKey:'stable',attachments:[{filename:'x.pdf',content:Buffer.from('x'),contentType:'application/pdf'}]};
  try {assert.equal(await sendIntegrationMail(msg),'accepted'); await sendIntegrationMail(msg); assert.equal(keys[0],keys[1]); global.fetch=async()=>Response.json({name:'validation_error'},{status:403}); await assert.rejects(sendIntegrationMail(msg),/Resend: HTTP 403/);}
  finally {global.fetch=old; if(oldKey===undefined)delete process.env.RESEND_API_KEY;else process.env.RESEND_API_KEY=oldKey;if(oldFrom===undefined)delete process.env.EMAIL_FROM;else process.env.EMAIL_FROM=oldFrom;}
});
