const assert=require("node:assert/strict"),test=require("node:test");
const g=require("./extension/report-ai.js");
test("the bundle talks only to the owner's loopback connection",()=>{
assert.equal(g.privateEndpoint,"http://127.0.0.1:47635/report");
assert.equal(g.output({text:"Готово"}),"Готово");
assert.throws(()=>g.output({text:""}));
});
test("no key or sensitive fields enter default summary payload",()=>{
const record={startedAt:100,origin:"https://private.example",notes:"private",events:[
  {at:100,kind:"click",label:"Кнопка",name:"Контекст",page:"/договор"},
  {at:1200,kind:"status",status:404,resource:"/preview",resourceType:"img",afterStep:100}
]};
const base=JSON.parse(g.redactedReport(record));
assert.equal(base.signals[1].http,404);
assert.equal(base.signals[1].after,1);
for(const value of ["preview","private","Контекст","договор"]) assert.ok(!JSON.stringify(base).includes(value));
const opt=JSON.parse(g.redactedReport(record,{expected:"Откроется дело"},true));
assert.equal(opt.signals[0].controlName,"Контекст");
assert.equal(opt.notes.expected,"Откроется дело");
});

test("where did it fail: names exact file, page, elapsed time and previous click without claiming causation",()=>{
  const r={events:[{kind:"click",name:"Открыть кейс",at:1000},
    {kind:"status",status:404,page:"/practice",resource:"/assets/preview.webp",resourceType:"img",afterStep:1000,at:1750}]};
  const summary=g.explainEvidence(r);
  assert.match(summary.what,/preview\.webp.*404/);
  assert.match(summary.where,/\/practice.*\/assets\/preview.webp/);
  assert.match(summary.after,/0,8.*Открыть кейс/);
  assert.ok(!summary.after.includes("из-за"));
});
