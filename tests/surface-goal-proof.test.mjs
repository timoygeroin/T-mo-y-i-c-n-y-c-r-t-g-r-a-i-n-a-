import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source=fs.readFileSync(new URL('../surfaces/02/app.js',import.meta.url),'utf8');
function boot(){
 const storage=new Map(),app={innerHTML:''},notice={textContent:'',classList:{add(){},remove(){}}};
 const doc={title:'',documentElement:{dataset:{}},body:{classList:{toggle(){},add(){},remove(){}}},
  querySelector:s=>s==='#app'?app:s==='#notice'?notice:null,addEventListener(){}};
 const window={location:{protocol:'file:',hash:''},history:{pushState(){},replaceState(){}},addEventListener(){},scrollTo(){}};
 const localStorage={getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,String(v))};
 class FormData {constructor(form){this.fields=form.fields}entries(){return Object.entries(this.fields)}}
 const ctx=vm.createContext({window,document:doc,localStorage,FormData,navigator:{},crypto:globalThis.crypto,structuredClone,
  Date,JSON,Math,console,matchMedia:()=>({matches:false}),setTimeout:()=>1,clearTimeout(){}});
 const hooked=source.replace(/\}\)\(\);\s*$/,'globalThis.__ui={getDb:()=>db,update,go,modalSubmit,setModalAction:x=>{modalAction=x}};})();');
 assert.notEqual(hooked,source);
 vm.runInContext(hooked,ctx);
 const ui=ctx.__ui;
 ui.update(d=>{d.goals.push({id:'goal-1',title:'Goal',criteria:'Old criterion',steps:[],state:'VERIFIED',proof:'Old evidence',createdAt:'2026-12-15T00:00:00Z',updatedAt:'2026-12-15T00:00:00Z'});d.activeGoal='goal-1'});
 ui.go('goal','goal-1');
 return {ui,storage};
}
test('editing a verified goal criterion invalidates stale proof in both UI and persisted state',()=>{
 const {ui,storage}=boot();
 ui.setModalAction('criteria');
 ui.modalSubmit({fields:{criteria:'A new, incompatible criterion'}});
 const goal=ui.getDb().goals[0];
 assert.equal(goal.criteria,'A new, incompatible criterion');
 assert.equal(goal.state,'ACTIVE');
 assert.equal(goal.proof,'');
 const stored=JSON.parse(storage.get('monday.surface.local.v1')).goals[0];
 assert.equal(stored.state,'ACTIVE');
 assert.equal(stored.proof,'');
});
test('saving an identical criterion keeps currently valid local proof',()=>{
 const {ui}=boot();
 ui.setModalAction('criteria');
 ui.modalSubmit({fields:{criteria:'Old criterion'}});
 assert.equal(ui.getDb().goals[0].state,'VERIFIED');
 assert.equal(ui.getDb().goals[0].proof,'Old evidence');
});
