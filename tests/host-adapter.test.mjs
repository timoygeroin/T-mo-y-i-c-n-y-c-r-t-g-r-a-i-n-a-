import test from 'node:test';
import assert from 'node:assert/strict';
import { describeHost, bootHost } from '../src/host-adapter.mjs';

const snapshot = {
  schema:'mondayid.worldline.snapshot.v0.4.0',
  trust:'AUTHENTICATED_MACHINE_WRITER',
  readOnly:true,
  generatedAtIso:'2026-09-22T00:00:00Z',
  events:[],
  conflictProbe:{event:null,conflicts:[]}
};

const fetchImpl=async()=>({ok:true,status:200,json:async()=>snapshot});

test('host identity proves generation 5 and no legacy runtime dependency', () => {
  const out = describeHost({ env:{} });
  assert.equal(out.ok,true);
  assert.equal(out.generation,5);
  assert.equal(out.rewrite,true);
  assert.equal(out.runtime_dependency_on_legacy,false);
  assert.equal(out.kernel,'mondayid-generation-5');
  assert.equal(out.authority.no_spend,true);
  assert.equal(out.sourceRevision,null);
});

test('host identity exposes the exact immutable Vercel source revision', () => {
  const out = describeHost({
    env:{VERCEL_GIT_COMMIT_SHA:'0123456789abcdef0123456789abcdef01234567'}
  });
  assert.equal(out.sourceRevision,'0123456789abcdef0123456789abcdef01234567');
});

test('host boot fails closed when trusted worldline is missing', async () => {
  const out = await bootHost({ env:{} });
  assert.equal(out.ok,false);
  assert.equal(out.code,'WORLDLINE_URL_MISSING');
  assert.equal(out.status,503);
});

test('host boot recovers trusted worldline and fulfills only the concrete host proof', async () => {
  const out=await bootHost({
    env:{MONDAYID_WORLDLINE_URL:'https://worldline.test'},
    fetchImpl
  });
  assert.equal(out.ok,true);
  assert.equal(out.identity.generation,5);
  assert.equal(out.worldline.trust,'trusted');
  assert.equal(out.worldline.schema,'mondayid.worldline.snapshot.v0.4.0');
  assert.equal(out.pass.state,'FULFILLED');
  assert.equal(out.pass.reason,'ALL_INTENTS_FULFILLED');
  assert.equal(out.surface.state,'VERIFIED');
});

test('host boot cannot turn arbitrary work into a verified result', async () => {
  const out=await bootHost({
    env:{MONDAYID_WORLDLINE_URL:'https://worldline.test'},
    fetchImpl,
    signal:{id:'arbitrary',text:'complete real work',effect:'complete real work'}
  });
  assert.equal(out.ok,false);
  assert.equal(out.state,'BLOCKED');
  assert.equal(out.reason,'NO_SEMANTIC_PROGRESS');
  assert.equal(out.surface.state,'EXECUTION');
  assert.equal(out.surface.message.includes('VERIFIED'),false);
});

test('host proof receptor rejects a host-shaped effect it cannot actually prove', async () => {
  const out=await bootHost({
    env:{MONDAYID_WORLDLINE_URL:'https://worldline.test'},
    fetchImpl,
    signal:{id:'unsupported-host',text:'finish host deployment',effect:'deploy the requested application'}
  });
  assert.equal(out.ok,false);
  assert.equal(out.state,'BLOCKED');
  assert.equal(out.pass.state,'BLOCKED');
  assert.ok(out.pass.cycles >= 1);
  assert.equal(out.surface.state,'EXECUTION');
});

test('liveness remains compatible and does not imply dependency readiness', () => {
  const absent = describeHost({env:{}});
  assert.equal(absent.ok, true);
  assert.deepEqual(absent.health, {
    scope:'LIVENESS_ONLY',
    liveness:'PASS',
    readReadiness:'BLOCKED_CONFIGURATION',
    writeReadiness:'BLOCKED_CONFIGURATION',
    readReadinessEndpoint:'/api/boot',
  });
  const configured = describeHost({env:{
    MONDAYID_WORLDLINE_URL:'https://worldline.test',
    MONDAYID_WORLDLINE_READ_TOKEN:'fixture-reader-token',
    MONDAYID_WORLDLINE_WRITER_TOKEN:'fixture-writer-token',
  }});
  assert.equal(configured.ok, true);
  assert.equal(configured.health.readReadiness,'NOT_CHECKED');
  assert.equal(configured.health.writeReadiness,'NOT_CHECKED');
  assert.equal(JSON.stringify(configured).includes('fixture-reader-token'),false);
  assert.equal(JSON.stringify(configured).includes('fixture-writer-token'),false);
});

test('missing reader or writer is distinguished from a configured but unchecked dependency', () => {
  const readerMissing = describeHost({env:{
    MONDAYID_WORLDLINE_URL:'https://worldline.test',
    MONDAYID_WORLDLINE_WRITER_TOKEN:'fixture-writer-token',
  }});
  assert.equal(readerMissing.health.readReadiness,'BLOCKED_CONFIGURATION');
  assert.equal(readerMissing.health.writeReadiness,'NOT_CHECKED');

  const writerMissing = describeHost({env:{
    MONDAYID_WORLDLINE_URL:'https://worldline.test',
    MONDAYID_WORLDLINE_READ_TOKEN:'fixture-reader-token',
  }});
  assert.equal(writerMissing.health.readReadiness,'NOT_CHECKED');
  assert.equal(writerMissing.health.writeReadiness,'BLOCKED_CONFIGURATION');
});
