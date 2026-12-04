const {test}=require('node:test');
const assert=require('node:assert/strict');
const ai=require('../extension/report-ai.js');
const record={startedAt:1000,events:[
  {kind:'click',at:2010,label:'Ссылка',name:'Открыть кейс SCOPE',page:'/qa'},
  {kind:'http',at:2200,status:404,resource:'/fixtures/scope-case.json',page:'/qa',resourceType:'fetch',afterStep:2010}
]};
test('HTTP and timestamps are tied to the nearest recorded step',()=>{
  let t=ai.explainEvidence(record);
  assert.match(t.what,/404/);assert.match(t.where,/scope-case\.json/);assert.match(t.after,/Открыть кейс SCOPE/);assert.match(t.after,/0,2 с/);
});
test('default preview excludes URL paths, labels and notes',()=>{
  let raw=ai.redactedReport(record,null);
  assert.doesNotMatch(raw,/scope-case|Открыть кейс|notes/);
  let body=JSON.parse(raw);
  assert.equal(body.signals[1].http,404);assert.equal(body.signals[1].after,1);
});
test('optional context is included only when requested',()=>{
  const body=JSON.parse(ai.redactedReport(record,{expected:'Откроется',actual:'404'},true));
  assert.equal(body.notes.expected,'Откроется');assert.equal(body.signals[1].resource,'/fixtures/scope-case.json');
});
test('empty AI response is rejected independently of ordinary report',()=>{
  assert.throws(()=>ai.output({text:' '}));assert.equal(ai.output({text:'  Отчёт  '}),'Отчёт');assert.equal(ai.explainEvidence({events:[]}),null);
});
