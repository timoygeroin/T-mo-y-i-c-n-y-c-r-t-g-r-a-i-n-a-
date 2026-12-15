import test from 'node:test';
import assert from 'node:assert/strict';
import { Worldline, hash } from '../src/worldline.mjs';

test('append isolates nested payload, evidence and output from event revision', () => {
  const w = new Worldline();
  const event = { id:'nested', kind:'fact', subject:'memory', payload:{value:[{n:1}]}, evidence:{receipt:{status:'verified'}} };
  const out = w.append(event);
  event.payload.value[0].n = 2;
  event.evidence.receipt.status = 'changed';
  out.event.payload.value[0].n = 3;
  w.events()[0].payload.value[0].n = 4;
  const stored = w.get('nested');
  assert.equal(stored.payload.value[0].n, 1);
  assert.equal(stored.evidence.receipt.status, 'verified');
  const {revision, ...normalized} = stored;
  assert.equal(hash({parents:stored.parents,event:normalized}).slice(0,24), revision);
});

test('same id with changed content is a conflict, not successful duplicate', () => {
  const w = new Worldline();
  const first = w.append({id:'e',kind:'fact',subject:'x',payload:{v:1}});
  const second = w.append({id:'e',kind:'fact',subject:'x',payload:{v:2}});
  assert.equal(second.ok,false);
  assert.equal(second.code,'IDEMPOTENCY_CONFLICT');
  assert.equal(w.revision(),first.revision);
  assert.deepEqual(w.get('e').payload,{v:1});
});

test('commit rejects changed evidence or write set without moving cell head', () => {
  const w = new Worldline();
  const event = {id:'e',kind:'fact',subject:'x',payload:1,evidence:{source:'A'}};
  const first = w.commit(event,{cellId:'c',writeSet:['x']});
  const next = w.append({id:'next',kind:'fact',subject:'next',payload:2});
  w.fork('other',next.revision);
  for (const change of [
    w.commit({...event,evidence:{source:'B'}},{cellId:'other',writeSet:['x']}),
    w.commit(event,{cellId:'other',writeSet:['different']})
  ]) {
    assert.equal(change.ok,false);
    assert.equal(change.code,'IDEMPOTENCY_CONFLICT');
  }
  assert.equal(w.cellHead('other'),next.revision);
  assert.equal(w.get('e').revision, first.revision);
});

test('semantically identical retry, without supplied timestamp, is idempotent', () => {
  const w = new Worldline();
  const event = {id:'e',kind:'fact',subject:'x',payload:{a:1,b:2}};
  const first = w.append(event);
  const next = w.append({id:'other',kind:'fact',subject:'y',payload:2});
  const repeat = w.append({...event,payload:{b:2,a:1}});
  assert.equal(repeat.ok,true);
  assert.equal(repeat.duplicate,true);
  assert.equal(repeat.event.revision,first.revision);
  assert.equal(repeat.revision,next.revision);
  assert.equal(w.events().length,2);
});
