import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchWorldlineSnapshot } from '../src/remote-worldline.mjs';

const baseUrl = 'https://worldline.example.test';
const valid = { schema:'mondayid.worldline.snapshot.v0.4.0', trust:'AUTHENTICATED_MACHINE_WRITER', readOnly:true, events:[] };

test('snapshot transport rejects insecure or malformed origins without sending tokens', async () => {
  for (const baseUrl of ['http://example.test', 'https://name:secret@example.test', 'not a URL']) {
    let called = false;
    const result = await fetchWorldlineSnapshot({baseUrl, readerToken:'synthetic', fetchImpl:async()=>{called=true;return new Response(JSON.stringify(valid));}});
    assert.equal(result.code, 'WORLDLINE_INVALID_URL');
    assert.equal(called,false);
  }
});

test('snapshot transport disallows redirects and bounds request limit', async()=>{
  let options;
  const result = await fetchWorldlineSnapshot({baseUrl, fetchImpl:async (_,init)=>{options=init;return new Response(JSON.stringify(valid));}});
  assert.equal(result.ok,true);
  assert.equal(options.redirect,'error');
  for (const limit of [0,NaN,1.5,101]) {
    const out=await fetchWorldlineSnapshot({baseUrl,limit,fetchImpl:async()=>{throw Error('must not fetch');}});
    assert.equal(out.code,'WORLDLINE_INVALID_LIMIT');
  }
});

test('snapshot response has a strict byte cap and does not return rejected data',async()=>{
  const huge = JSON.stringify({...valid, padding:'x'.repeat(2*1024*1024)});
  const out=await fetchWorldlineSnapshot({baseUrl,fetchImpl:async()=>new Response(huge)});
  assert.equal(out.code,'WORLDLINE_RESPONSE_TOO_LARGE');
  const invalid=await fetchWorldlineSnapshot({baseUrl,fetchImpl:async()=>new Response(JSON.stringify({secret:'synthetic-secret'}))});
  assert.equal(invalid.code,'WORLDLINE_SCHEMA_MISMATCH');
  assert.equal(JSON.stringify(invalid).includes('synthetic-secret'),false);
});

test('snapshot timeout covers pending body read as well as fetch',async()=>{
  const body = new ReadableStream({start(){}});
  const result=await fetchWorldlineSnapshot({baseUrl, timeoutMs:20,fetchImpl:async()=>new Response(body)});
  assert.equal(result.code,'WORLDLINE_TIMEOUT');
});
