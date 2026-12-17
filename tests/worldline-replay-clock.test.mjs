import test from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as pause} from 'node:timers/promises';
import {seedWorldlineFromSnapshot as apply} from '../src/remote-worldline.mjs';
import {Worldline} from '../src/worldline.mjs';
const date='2026-12-17T00:00:00.000Z';
const events=[{eventId:'one',timestampIso:date,payload:'abc'}];
for(const [label,s] of Object.entries({dated:{generatedAtIso:date,events},missingEventTime:{generatedAtIso:date,events:[{id:'a'}]},missingSnapshotTime:{events},empty:{events:[]}})) {
 test('repeatable '+label,async()=>{const x=apply(s);await pause(12);const y=apply(structuredClone(s));assert(x.ok&&y.ok);assert.equal(x.revision,y.revision);const replay=apply(s,y.worldline);assert(replay.ok);assert.equal(replay.imported,0)});
}
test('reject altered content for same checkpoint',()=>{const x=apply({generatedAtIso:date,events});const y=apply({generatedAtIso:date,events:[{id:'forged'}]},x.worldline);assert.equal(y.code,'IDEMPOTENCY_CONFLICT');assert.equal(x.worldline.revision(),x.revision);});
test('preserve previous receipt timestamps on replay',()=>{const s={generatedAtIso:date,events};const a=apply(s);const w=new Worldline();for(const v of a.worldline.events()){if(v.kind==='receipt')v.at='2026-12-17T00:02:04.000Z';assert(w.append(v).ok)}const old=w.revision();const b=apply(s,w);assert(b.ok);assert.equal(b.revision,old);});
