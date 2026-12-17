import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createFileWorkJournal } from "../src/execution/file-work-journal.mjs";

const moduleURL = new URL("../src/execution/file-work-journal.mjs", import.meta.url).href;
async function withJournal(t) {
  const dir = await mkdtemp(join(tmpdir(),"monday-journal-concurrency-"));
  t.after(() => rm(dir,{recursive:true,force:true}));
  return join(dir,"journal.json");
}
function child(script, ...args) {
  const process = spawn(globalThis.process.execPath, ["--input-type=module", "-e", script, ...args],
    {stdio:["ignore","pipe","pipe"]});
  let err="";
  process.stderr.on("data",d=>err+=d);
  const finished=once(process,"exit").then(([code,signal])=>({code,signal,err}));
  return { process, finished };
}

test("all concurrent writer instances are preserved with monotonic revision", async t => {
  const path = await withJournal(t);
  const writers=Array.from({length:16},()=>createFileWorkJournal(path));
  const ids=await Promise.all(writers.map((w,i)=>w.open({i})));
  const snapshot=await createFileWorkJournal(path).snapshot();
  assert.equal(snapshot.revision,16);
  assert.equal(Object.keys(snapshot.jobs).length,16);
  for(const id of ids) assert.ok(snapshot.jobs[id]);
});

test("parallel independent processes retain every open and append", async t => {
  const path = await withJournal(t);
  const script=`
    import { createFileWorkJournal } from ${JSON.stringify(moduleURL)};
    const [path, owner] = process.argv.slice(1);
    const journal = createFileWorkJournal(path);
    for (let i=0;i<8;i++){
      const job=await journal.open({owner,i});
      await journal.append(job,{phase:"observation", owner,i,index:999});
    }
  `;
  const workers=Array.from({length:4},(_,i)=>child(script,path,String(i)));
  const results=await Promise.all(workers.map(w=>w.finished));
  assert.deepEqual(results.map(r=>r.code),[0,0,0,0],JSON.stringify(results));
  const snapshot=await createFileWorkJournal(path).snapshot();
  assert.equal(snapshot.revision,64);
  assert.equal(Object.keys(snapshot.jobs).length,32);
  const identities=new Set();
  for(const job of Object.values(snapshot.jobs)){
    const {owner,i}=job.originalTask;
    identities.add(owner+":"+i);
    assert.deepEqual(job.events,[{phase:"observation",owner,i,index:0}]);
  }
  assert.equal(identities.size,32);
});

test("sequential compatibility: original JSON can still be recovered and updated", async t=>{
  const path=await withJournal(t);
  await writeFile(path,JSON.stringify({schema:"mondayid.workless-journal.v1",revision:7,jobs:{}}));
  await createFileWorkJournal(path).open({task:"old path"});
  const json=JSON.parse(await readFile(path,"utf8"));
  assert.equal(json.revision,8);
  assert.equal(Object.keys(json.jobs).length,1);
});

test("failed mutation rejects without increment or poisoning the writer lock", async t=>{
  const path=await withJournal(t);
  const first=createFileWorkJournal(path);
  await assert.rejects(first.append("not-found",{}),/unknown workless job/);
  const id=await createFileWorkJournal(path).open({ok:true});
  const snapshot=await first.snapshot();
  assert.equal(snapshot.revision,1);
  assert.ok(snapshot.jobs[id]);
});

test("writer lock survives a process crash and an old committed snapshot remains readable", async t => {
  const path = await withJournal(t);
  const first=createFileWorkJournal(path);
  const original=await first.open({state:"committed"});
  const lockHolder=child(`
    import { DatabaseSync } from "node:sqlite";
    const db=new DatabaseSync(process.argv[1]+".lock.sqlite");
    db.exec("BEGIN IMMEDIATE");
    console.log("locked");
    setInterval(()=>{},1000);
  `,path);
  t.after(()=>{if(lockHolder.process.exitCode===null) lockHolder.process.kill("SIGKILL");});
  const [ready]=await once(lockHolder.process.stdout,"data");
  assert.match(ready.toString(),/locked/);
  const second=createFileWorkJournal(path);
  let settled=false;
  const pending=second.open({state:"after-crash"}).finally(()=>{settled=true;});
  await new Promise(resolve=>setTimeout(resolve,80));
  assert.equal(settled,false,"contender must not write while another process holds the lock");
  assert.deepEqual((await createFileWorkJournal(path).read(original)).originalTask,{state:"committed"});
  lockHolder.process.kill("SIGKILL");
  const exit=await lockHolder.finished;
  assert.equal(exit.signal,"SIGKILL");
  const recovered=await pending;
  const final=await first.snapshot();
  assert.equal(final.revision,2);
  assert.ok(final.jobs[original]);
  assert.ok(final.jobs[recovered]);
});

for (const [label, state] of [
  ["array jobs", { jobs: [], revision: 0 }],
  ["null jobs", { jobs: null, revision: 0 }],
  ["missing revision", { jobs: {} }],
  ["string revision", { jobs: {}, revision: "2" }],
  ["negative revision", { jobs: {}, revision: -1 }],
  ["fractional revision", { jobs: {}, revision: 2.5 }],
  ["unsafe revision", { jobs: {}, revision: Number.MAX_SAFE_INTEGER + 1 }],
]) {
  test("invalid journal must stay untouched: " + label, async t => {
    const path = await withJournal(t);
    const bytes = JSON.stringify({schema: "mondayid.workless-journal.v1", ...state});
    await writeFile(path, bytes);
    const journal = createFileWorkJournal(path);
    await assert.rejects(journal.open({task: "synthetic"}), /invalid Workless journal schema/);
    assert.equal(await readFile(path, "utf8"), bytes);
    await assert.rejects(journal.snapshot(), /invalid Workless journal schema/);
  });
}

test("last safe revision is readable and cannot overflow", async t => {
  const path = await withJournal(t);
  const initial = {schema: "mondayid.workless-journal.v1", jobs: {}, revision: Number.MAX_SAFE_INTEGER - 1};
  await writeFile(path, JSON.stringify(initial));
  const journal = createFileWorkJournal(path);
  const id = await journal.open({task: "last"});
  const bytes = await readFile(path, "utf8");
  assert.equal((await journal.snapshot()).revision, Number.MAX_SAFE_INTEGER);
  await assert.rejects(journal.append(id, {}), /revision exhausted/);
  assert.equal(await readFile(path, "utf8"), bytes);
  assert.deepEqual((await journal.read(id)).originalTask, {task: "last"});
});
