import test from 'node:test';
import assert from 'node:assert/strict';
import { createProcessComputerReceptor } from '../src/execution/computer-receptor.mjs';
const create=(acceptance)=>({domain:'code',effect:'fixture',routeCandidate:{kind:'workspace-exec',executionRequest:{command:'node',args:['first']},verificationRequest:{command:'node',args:['second']},acceptance}});
const fixture=()=>{let calls=0;return {count:()=>calls,receptor:createProcessComputerReceptor({executor:{async run(){calls++;return {status:'completed',exitCode:0,stdout:'fixture',stderr:''};}}})};};
test('empty, unknown or type-confused acceptance cannot certify an execution',async()=>{
  for(const acceptance of [{},{unrecognized:'fixture'},{stderrEmpty:true},{stdoutIncludes:''},{stdoutIncludes:123},{stdoutEquals:''},{stdoutEquals:'fixture',unrecognized:true}]){
    const {receptor,count}=fixture(),action=create(acceptance);
    assert.equal(receptor.supports(action),false);
    const out=await receptor.execute(action);
    assert.equal(out.ok,false);
    assert.equal(count(),0);
  }
});
test('nonempty explicit stdout criterion is checked independently',async()=>{
  const {receptor,count}=fixture(),action=create({stdoutEquals:'fixture',stderrEmpty:true});
  assert.equal(receptor.supports(action),true);
  const out=await receptor.execute(action);
  assert.equal((await receptor.verify(out,action)).ok,true);
  assert.equal(count(),2);
});
