import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, symlink, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { isAllowedRedirectUri, mintAuthorizationCode, s256Challenge } from '../src/oauth-as.mjs';
import { createProcessWorkspaceExecutor } from '../src/execution/process-workspace-executor.mjs';

const callback='https://chatgpt.com/connector/oauth/callback';
const env={MONDAYID_OAUTH_REDIRECT_ALLOWLIST:JSON.stringify([callback])};
test('redirect URI requires exact configured match',()=>{
  assert.equal(isAllowedRedirectUri(callback,env),true);
  for (const invalid of [callback+'-extra',callback+'/child',callback+'?next=1',callback+'#fragment'])
    assert.equal(isAllowedRedirectUri(invalid,env),false);
  assert.equal(isAllowedRedirectUri(callback,{}),false);
  assert.equal(isAllowedRedirectUri(callback,{MONDAYID_OAUTH_REDIRECT_ALLOWLIST:'{'}),false);
  assert.equal(isAllowedRedirectUri(callback,{MONDAYID_OAUTH_REDIRECT_ALLOWLIST:'[]'}),false);
});
test('malformed and unsafe registrations cannot become allowed redirects',()=>{
  for (const invalid of ['javascript:alert(1)','http://example.test/callback','https://u:p@example.test/callback','https://example.test/callback#fragment','https://example.test/callback\n']) {
    assert.equal(isAllowedRedirectUri(invalid,{MONDAYID_OAUTH_REDIRECT_ALLOWLIST:JSON.stringify([invalid])}),false);
  }
  const code=mintAuthorizationCode({env:{...env,MONDAYID_OAUTH_ISSUER_SECRET:'x'.repeat(48)},clientId:'fixture',redirectUri:callback+'-extra',codeChallenge:s256Challenge('v'.repeat(64))});
  assert.equal(code.ok,false);
});
test('physical cwd check rejects symlink crossing workspace boundary',async()=>{
  const folder=await mkdtemp(join(tmpdir(),'monday-security-'));
  try {
    const root=join(folder,'root'),outside=join(folder,'outside');
    await mkdir(root);await mkdir(outside);await symlink(outside,join(root,'outside'));
    const executor=createProcessWorkspaceExecutor({root,allowedCommands:['node']});
    await assert.rejects(executor.run({command:'node',args:['-e','process.stdout.write("unexpected")'],cwd:'outside'}),error=>error.code==='workspace_escape_blocked');
  } finally {await rm(folder,{recursive:true,force:true});}
});
test('default process child does not inherit synthetic parent secret',async()=>{
  const root=await mkdtemp(join(tmpdir(),'monday-security-env-'));
  const key='MONDAYID_FIXTURE_SECRET'; const old=process.env[key]; process.env[key]='not-a-real-secret';
  try {
    const executor=createProcessWorkspaceExecutor({root,allowedCommands:['node']});
    const result=await executor.run({command:'node',args:['-e','process.stdout.write(process.env.MONDAYID_FIXTURE_SECRET ?? "absent")']});
    assert.equal(result.status,'completed');
    assert.equal(result.stdout,'absent');
  } finally {if(old===undefined)delete process.env[key];else process.env[key]=old;await rm(root,{recursive:true,force:true});}
});
