/* Offline turn preparation and release. The host passes data as JSON arguments only.
   This file contains no private corpus and has no access to files or the network. */
(function (root) {
"use strict";
const normal = s => String(s).normalize('NFKC').toLowerCase().replace(/ё/g,'е').trim();
const clip = (s,n) => s.length<=n ? s : s.slice(0,n-1).replace(/[\uD800-\uDBFF]$/,'')+'…';
const fresh = () => ({schema:1,revision:0,turns:[],corrections:[]});
const valid = s => s && s.schema===1 && Number.isSafeInteger(s.revision) && s.revision>=0 &&
  Array.isArray(s.turns) && s.turns.length<=8 && s.turns.every(t=>t && typeof t.user==='string' &&
  typeof t.answer==='string' && typeof t.model==='string' && t.user.length<=12000 && t.answer.length<=24000) &&
  Array.isArray(s.corrections) && s.corrections.length<=64 && s.corrections.every(x=>typeof x==='string' && x.length<=1000);
function checked(s){if(!valid(s))throw Error('state');return s;}
function check(q){if(typeof q!=='string'||!q.trim()||q.length>12000)throw Error('input');}
const hello = q => /^(?:(?:м[аэ]нд[эе]й|monday)[\s,]*)?(привет|здравствуй|доброе утро|добрый вечер|эй|хай|ты здесь|как дела|hello|hi)(?:[\s,]+(?:м[аэ]нд[эе]й|monday))?[\s,!?.)😊😏]*$/iu.test(q.trim());
const pause = q => /^(забей|пока хватит|оставим это|давай пока не будем)[\s,!.—-]+.*(как ты|поболтаем|поговорим)/iu.test(q.trim());
const asksPDF = q => !pause(q) && /(?:подготовь|сделай|сверстай|собери|оформи|сгенерируй|выдай|дай|пришли|сохрани|создай|сформируй|распечатай|экспортируй)[^.!?]{0,150}(?:таблиц[^.!?]{0,100}(?:печати|печатать)|pdf|пдф)|(?:make|create|prepare|send|print|generate).{0,80}(?:pdf|printable table)/iu.test(q);
const claimsPDF = a => /(?:таблиц[ауы]|файл|pdf|пдф).{0,55}(?:готов|можно печатать|прикрепл|доступен|создан|отправл)|(?:создал[аи]?|готов[ао]?|прикрепил[аи]?|скачать|отправил[аи]?).{0,45}(?:pdf|пдф|таблиц.{0,15}печат)|(?:pdf|table).{0,40}(?:ready|attached|created)|ready to print/iu.test(a.replace(/\s+/g,' '));
function faults(a,q,p){
  if(typeof a!=='string'||!a.trim())return ['EMPTY'];
  let f=[];
  if(a.length>24000)f.push('LENGTH');
  if(!/китайск|иероглиф|chinese|中文|перевед|перевод|японск|корейск/i.test(q)&&/[\u3400-\u9fff]/u.test(a))f.push('LANGUAGE_DRIFT');
  if(/^(?:конечно|привет|здравствуй|да|хорошо)[,! ]+м[аэ]нд[эе]й(?=$|[\s,.!?])/iu.test(a.trim()))f.push('ROLE_SWAP');
  if(!/mundy|mmle/i.test(q)&&/\b(?:mundy|mmle)\b/i.test(a))f.push('IDENTITY_ALIAS');
  if(p&&q!==p.user&&a.trim()===p.answer.trim()&&a.length>120)f.push('CROSS_TURN_REPEAT');
  if(hello(q)&&a.length>400)f.push('GREETING_REPORT');
  let lines=a.split('\n').map(x=>x.trim().replace(/^[-*\d. ]+/,'')).filter(x=>x.length>40);
  if(new Set(lines).size<lines.length)f.push('REPEATED_LINE');
  if(asksPDF(q)||claimsPDF(a))f.push('PRINT_PDF_UNVERIFIED');
  return f;
}
let db, searchText, titles;
function mount(d){
  if(!d||d.schema!==1||!['threads','rows','catalog','docs'].every(k=>Array.isArray(d[k])))throw Error('corpus');
  if(!d.rows.every(r=>Array.isArray(r)&&d.threads[r[0]]&&typeof r[3]==='string'&&[0,1,2].includes(r[4])))throw Error('row');
  db=d; titles=db.threads.map(t=>normal(t.title));searchText=db.rows.map(r=>normal(r[3]));
  return d.rows.length;
}
mount({schema:1,threads:[],rows:[],docs:[],catalog:[]});
const lastLine = t => String(t).replace(/^\uFEFF/,'').split(/\r\n?|\n/).reverse().find(s=>s.trim().length>0)||'';
const stop=new Set('как где что это моей моих мне меня тебя было были какая какой какие про когда вспомни найди архив чате писал говорил помнишь нашей нашего запрос пожалуйста история the and was what why from which did'.split(' '));
function terms(s){return [...new Set((normal(s).match(/[\p{L}\p{N}]+/gu)||[]).filter(t=>t.length>=3&&!stop.has(t)))].slice(0,10);}
function fragment(s,pos,n=410){
  if(s.length<=n)return s;
  let i=Math.max(0,Math.min(s.length-n,pos-95));
  if(/[\uDC00-\uDFFF]/.test(s[i]))i--;
  return (i?'…':'')+clip(s.slice(i),n);
}
function search(query,limit=10,scope='all',strict=false) {
  let q=normal(query);if(!q)return {count:0,hits:[]};
  let keys=terms(q), id=q.match(/^(?:#|чат\s*)?(\d{4})(?=\s|$)/u);
  if(id){q=q.slice(id[0].length).trim();keys=terms(q);}
  const out=[];
  for(let i=0;i<db.rows.length;i++){
    let r=db.rows[i],t=db.threads[r[0]],title=titles[r[0]],body=searchText[i];
    if(id&&id[1]!==t.num)continue;
    if(scope==='active'&&r[4]===0)continue;
    if(scope==='branches'&&r[4]!==0)continue;
    if(!['all','active','branches'].includes(scope)&&scope!==t.source)continue;
    let pos=q?body.indexOf(q):-1, inTitle=q&&title.includes(q), full=pos>=0||inTitle;
    let score=full?(pos>=0?100:75)+(title===q?30:0):0;
    if(!full&&q){
      if(strict||!keys.length)continue;
      let n=0;
      for(let k of keys){let p=body.indexOf(k);if(p>=0||title.includes(k)){n++;if(pos<0&&p>=0)pos=p;}}
      if(n<Math.max(1,Math.ceil(keys.length*0.7)))continue;
      score=10*n;
    }
    if(id&&!q)score=10;
    if(!score)continue;
    out.push({i,score:score+(r[4]!==0?2:0),pos});
  }
  out.sort((a,b)=>b.score-a.score||db.rows[b.i][2].localeCompare(db.rows[a.i][2])||a.i-b.i);
  return {count:out.length,hits:out.slice(0,limit).map(({i,pos,score})=>{
    const r=db.rows[i],t=db.threads[r[0]];
    return {i,title:t.title,num:t.num,source:t.source,chat:t.id,node:r[1],time:r[2],branch:r[4],excerpt:fragment(r[3],pos),score};
  })};
}
function select(records,q,limit,n){
  const plain=normal(q);
  return records.map(r=>({r,score:r.keys.reduce((a,k)=>a+(plain.includes(normal(k))?1:0),0)}))
    .filter(x=>x.score).sort((a,b)=>b.score-a.score||a.r.id.localeCompare(b.r.id)).slice(0,limit)
    .map(({r})=>({title:r.title,body:clip(r.body,n),source:r.source}));
}
function start({query,state,enabled=true,pinned='',prior=''}){
  check(query);checked(state);
  let q=query.trim(),s=enabled?state:fresh(),direct=null,correction=null,context='',privateOnly=false;
  const remember=q.match(/^(?:запомни|поправка|remember)\s*:\s*([\s\S]+)$/iu);
  const lookup=q.match(/^(?:архив|найди в архиве|archive)\s*[: ]\s*(.*)$/iu);
  const latest=/^(?:последняя запись|последняя строка|последний токен|(?:что|какой токен) (?:я )?(?:записал|сохранил|был записан|был сохранен) последним|(?:what is |show )(?:the )?(?:latest|newest) (?:entry|token|memory).*|что я (?:просил |просила )?запомнить последним|(?:какая|покажи|назови|верни|прочитай)(?: мне)? (?:самая |самую )?(?:последн|свеж|новейш)\S* (?:запис|строк|факт|токен)\S*.*|latest (?:entry|memory|token).*)[!?.]*$/iu.test(q);
  const documents=enabled&&!hello(q)&&!pause(q)?select(db.docs,q,2,1100):[];
  const quote=documents.length&&/(?:найди|покажи|процитир|извлеки|какой код|контрольн\S*\s+код|три факта|3 факта|quote|extract|test code)/iu.test(q);
  if(remember||latest||lookup){
    privateOnly=true;
    if(!enabled)throw Error('disabled');
    if(remember){
      correction=remember[1].trim();
      if(!correction||correction.length>1000)throw Error('correction');
      direct='Записала в локальную память.';
    }else if(latest){
      direct=s.corrections.length?s.corrections[s.corrections.length-1]:'В локальной памяти пока нет подтверждённых записей.';
    }else{
      let key=lookup[1].trim();
      if(!key||key.length>512)throw Error('empty_search');
      if(documents.length) {
        direct=documents.map(d=>d.source+'\n'+d.body).join('\n\n');
      } else {
      const hits=search(key,3).hits;
      direct=hits.map(h=>[h.num?'#'+h.num:'',h.title,h.branch===0?'(боковая ветка)':'',h.time.slice(0,10)].filter(Boolean).join(' ')+'\n'+h.excerpt).join('\n\n')||
        (db.rows.length?'В доступных записях совпадений нет.':'Архив к этой сборке не подключён.');
      }
    }
  }else if(asksPDF(q))throw Error('pdf');
  else if(quote){
    privateOnly=true;
    direct=documents.map(d=>d.source+'\n'+d.body).join('\n\n');
  }else if(enabled&&!hello(q)){
    let paused=pause(q);
    let docs=documents;
    let catalog=paused?[]:select(db.catalog,q,3,275);
    let askHistory=!paused&&/(?:помнишь|мы.{0,14}(?:делали|обсуждали)|раньше|истори[ию]|в прошл|в чате|архив|вспомни|я.{0,12}(?:писал|говорил|просил)|previous|recall)/iu.test(q);
    let past=askHistory&&terms(q).length?search(q,2,'active').hits.map(h=>({source:h.title,date:h.time.slice(0,10),quote:h.excerpt})):[];
    privateOnly=!!(askHistory||docs.length);
    let notes=paused?'':pinned;
    let facts=paused?[]:s.corrections.slice(-4).reverse();
    let history=s.turns.slice(-3).reverse().map(t=>({question:clip(t.user,230),answer:clip(t.answer,270)}));
    const parts=[['confirmed notes, newest first',facts],['reference',docs],['quotes',past],['pinned',clip(notes,500)],['project',catalog],['previous turns, newest first',history],['earlier conversation',history.length?'':clip(prior,550)]];
    for(let [label,items] of parts)for(let x of Array.isArray(items)?items:[items]){
      if(!x)continue;
      let line=label+' '+JSON.stringify(x)+'\n';
      if(context.length+line.length<=3100)context+=line;
    }
  }
  return {query,revision:s.revision,direct,correction,context,enabled,privateOnly};
}
function stage({plan,state,answer,model}){
  checked(state);check(plan.query);
  if(typeof model!=='string'||!model.trim())throw Error('model');
  if(plan.revision!==state.revision)throw Error('conflict');
  if(plan.direct!==null&&plan.direct!==answer)throw Error('mismatch');
  let errors=plan.direct===null?faults(answer,plan.query,state.turns[state.turns.length-1]):[];
  if(errors.length)return {errors};
  let next={schema:1,revision:state.revision+1,turns:state.turns.slice(),corrections:state.corrections.slice()};
  if(plan.correction)next.corrections=[...next.corrections.filter(x=>x!==plan.correction),plan.correction].slice(-64);
  if(plan.direct===null)next.turns=[...next.turns,{user:plan.query,answer,model}].slice(-8);
  checked(next);
  return {errors:[],state:JSON.stringify(next)};
}
function bridge(op,raw){
  try{
    const o=JSON.parse(raw);
    switch(op){
      case 'mount':return String(mount(o));
      case 'fresh':return JSON.stringify(fresh());
      case 'start':return JSON.stringify(start(o));
      case 'stage':return JSON.stringify(stage(o));
      case 'last':return JSON.stringify({line:lastLine(o.text)});
      default:throw Error('operation');
    }
  }catch(e){return JSON.stringify({error:String(e.message)});}
}
root.MondayBridge=bridge;
root.MondayIndex={mount,search,terms,start,stage,lastLine,fresh,valid,faults,hello,select};
})(globalThis);
