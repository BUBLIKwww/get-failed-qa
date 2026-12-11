const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const origin = "https://lens-portfolio-qa.kadamar.chatgpt.site";
const popupUrl = "chrome-extension://example/popup.html";
const make = (local = {}) => {
  const handlers = {}, data = {}, scriptResults = {approval: true, url:origin + "/qa?private=y"};
  const event = id => ({addListener: fn => handlers[id] = fn});
  const chrome = {
    runtime:{getURL: () => popupUrl, onMessage:event("message")},
    action:{setBadgeBackgroundColor:async()=>{}, setBadgeText:async()=>{}},
    tabs:{query: async () => [{url:scriptResults.url,id:12}],onUpdated:event("update"),onRemoved:event("remove")},
    scripting:{executeScript:async ()=>[{result:scriptResults.approval}]},
    storage:{
      session:{get:async()=>data,set:async patch=>Object.assign(data,patch),remove:async key=>delete data[key]},
      local:{get:async()=>local,set:async patch=>Object.assign(local,patch),remove:async key=>delete local[key]}
    },
    webRequest:{onCompleted:event("http")},permissions:{contains:async()=>true}
  };
  const context = vm.createContext({chrome,URL,console,crypto,AbortSignal,fetch:(...args)=>scriptResults.fetch(...args)});
  const read = name => fs.readFileSync(path.join(__dirname,"extension",name),"utf8");
  context.importScripts = name => vm.runInContext(read(name),context);
  vm.runInContext(read("worker.js"),context);
  const send = (msg,sender={url:popupUrl}) => new Promise(resolve => handlers.message(msg,sender,resolve));
  return {send,handlers,scriptResults};
};

test("manual start, fixture-only capture, draft, stop, reset", async () => {
  const {send,handlers} = make();
  const request = {tabId:12,frameId:0,initiator:origin,statusCode:404,method:"GET",url:origin+"/fixtures/scope-case.json?secret=ignore#omit"};
  handlers.http(request);
  assert.equal((await send({type:"status"})).data.record,null);
  const started = (await send({type:"start"})).data;
  assert.equal(started.origin,origin);
  const event = {type:"step",label:"Открыть кейс SCOPE",nonce:started.nonce};
  await send(event,{url:origin+"/qa",tab:{id:99},frameId:0});
  assert.equal((await send({type:"status"})).data.record.events.length,0);
  await send(event,{url:origin+"/qa",tab:{id:12},frameId:0});
  handlers.http({...request,tabId:99});
  handlers.http({...request,initiator:"https://other.invalid"});
  handlers.http({...request,url:origin+"/account/profile?private=true"});
  handlers.http({...request,statusCode:200});
  handlers.http(request);
  const stopped = await send({type:"stop"});
  assert.equal(stopped.data.events.length,2);
  assert.equal(stopped.data.events[0].label,event.label);
  assert.equal(stopped.data.events[1].path,"/fixtures/scope-case.json");
  assert.equal(stopped.data.events[1].status,404);
  assert.ok(!JSON.stringify(stopped).includes("secret"));
  handlers.http(request);
  await send(event,{url:origin+"/qa",tab:{id:12},frameId:0});
  await send({type:"draft",expected:"Открывается кейс",actual:"Кейс не открылся"});
  const latest = (await send({type:"status"})).data.record;
  assert.equal(latest.events.length,2);
  assert.equal(latest.active,false);
  assert.equal(latest.expected,"Открывается кейс");
  await send({type:"reset"});
  assert.equal((await send({type:"status"})).data.record,null);
});

test("reject non-fixture and enforce cleanup on navigation", async () => {
  const {send,handlers,scriptResults} = make();
  scriptResults.approval=false;
  assert.equal((await send({type:"start"})).ok,false);
  assert.equal((await send({type:"status"})).data.record,null);
  scriptResults.approval=true;
  await send({type:"start"});
  handlers.update(12,{url:"https://other.invalid/"});
  assert.equal((await send({type:"status"})).data.record.active,false);
});

test("reloading the same tab stops recording and preserves captured evidence", async () => {
  const {send,handlers} = make();
  const started = (await send({type:"start"})).data;
  await send({type:"step",label:"Открыть кейс SCOPE",nonce:started.nonce},{url:origin+"/qa",tab:{id:12},frameId:0});
  handlers.update(99,{status:"loading"});
  assert.equal((await send({type:"status"})).data.record.active,true);
  handlers.update(12,{status:"loading"});
  const stopped = (await send({type:"status"})).data.record;
  assert.equal(stopped.active,false);
  assert.match(stopped.reason,/Страница стенда обновилась/);
  assert.equal(stopped.events[0].label,"Открыть кейс SCOPE");
});

test("ordinary tabs capture useful labels and resource paths, but mask account identifiers and query parameters", async () => {
  const {send,handlers,scriptResults}=make();
  scriptResults.url="https://example.test/checkout/123456789?private=SECRET_VALUE";
  const start=(await send({type:"start"})).data;
  assert.equal(start.demo,false);
  assert.equal(start.origin,"https://example.test");
  assert.equal(start.path,"/checkout/[скрыто]");
  const source={url:scriptResults.url,tab:{id:12},frameId:0};
  const action={type:"step",nonce:start.nonce};
  assert.equal((await send({...action,label:"private content"},source)).data,false);
  assert.equal((await send({...action,label:"Кнопка"},{...source,frameId:1})).data,false);
  await send({...action,label:"Кнопка",name:"Открыть кейс example@sample.test"},source);
  await send({...action,errorKind:"http",status:503,resource:"/assets/preview.webp?private=SECRET_VALUE",resourceType:"img"},source);
  await send({...action,errorKind:"script",stack:"secret"},source);
  handlers.update(12,{url:"https://other.invalid/new",status:"loading"});
  const result=(await send({type:"status"})).data;
  assert.equal(result.record.active,false);
  assert.deepEqual(Array.from(result.record.events,e=>e.kind),["click","status","script"]);
  assert.equal(result.record.events[0].name,"Открыть кейс [скрыто]");
  assert.equal(result.record.events[1].resource,"/assets/preview.webp");
  assert.equal(result.record.events[1].afterStep,result.record.events[0].at);
  for(const secret of ["SECRET_VALUE","example@sample.test","123456789","stack"]) assert.ok(!JSON.stringify(result.record).includes(secret));
  assert.equal((await send({type:"replay"})).ok,false);
});

test("same-origin anchors and page loads keep manual capture active", async ()=>{
  const {send,handlers,scriptResults}=make();
  scriptResults.url="https://example.test/";
  const started=(await send({type:"start"})).data;
  handlers.update(12,{url:"https://example.test/#work"},{url:"https://example.test/#work"});
  assert.equal((await send({type:"status"})).data.record.active,true);
  assert.equal((await send({type:"status"})).data.record.events.length,0);
  handlers.update(12,{status:"loading",url:"https://example.test/case"},{url:"https://example.test/case"});
  const pending=(await send({type:"status"})).data.record;
  assert.equal(pending.active,true);
  assert.equal(pending.rearming,true);
  handlers.update(12,{status:"complete"},{url:"https://example.test/case"});
  const active=(await send({type:"status"})).data.record;
  assert.equal(active.active,true);
  assert.equal(active.rearming,false);
  assert.equal(active.events[0].kind,"navigation");
  await send({type:"step",nonce:started.nonce,label:"Кнопка"},{url:"https://example.test/case",tab:{id:12},frameId:0});
  assert.equal((await send({type:"stop"})).data.events[1].label,"Кнопка");
});

test("AI starts explicitly, preserves result across popup reopen, and sends no excluded fields", async()=>{
  const {send,scriptResults}=make();
  let resolve;
  scriptResults.fetch=(endpoint,request)=>{
    assert.equal(endpoint,"http://127.0.0.1:47635/report");
    const payload=JSON.parse(request.body);
    assert.ok(!payload.notes);
    assert.ok(!("page" in payload.signals[0]));
    return new Promise(res=>resolve=res);
  };
  const started=(await send({type:"start"})).data;
  await send({type:"step",nonce:started.nonce,label:"Открыть кейс SCOPE"},{url:origin+"/qa",tab:{id:12},frameId:0});
  await send({type:"stop"});
  assert.equal((await send({type:"ai-status"})).data,null);
  assert.equal((await send({type:"ai-start",expected:"SECRET",useNotes:false})).data.state,"pending");
  assert.equal((await send({type:"ai-status"})).data.state,"pending");
  resolve({ok:true,json:async()=>({text:"Проверяемый черновик."})});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal((await send({type:"ai-status"})).data.text,"Проверяемый черновик.");
  assert.equal((await send({type:"status"})).data.record.expected,"");
  await send({type:"reset"});
  assert.equal((await send({type:"ai-status"})).data,null);
});

test("the removed automated commands cannot be invoked through the worker", async () => {
  const {send} = make();
  assert.equal((await send({type:"autorun"})).ok,false);
  assert.equal((await send({type:"replay"})).ok,false);
  const state=(await send({type:"status"})).data;
  assert.equal(state.manualReady,true);
  assert.equal(Object.hasOwn(state,"auto"),false);
});

test("only stopped drafts persist across browser restarts; reset removes the backup", async () => {
  const local = {};
  const first = make(local).send;
  await first({type:"start"});
  assert.equal((await make(local).send({type:"status"})).data.record, null);
  await first({type:"stop"});
  await first({type:"draft",expected:"Имя проверки",actual:"Учебная ошибка"});
  const second=make(local).send;
  const restored=(await second({type:"status"})).data.record;
  assert.equal(restored.expected,"Имя проверки");
  assert.equal(restored.active,false);
  assert.equal(restored.hasSnapshot,false);
  await second({type:"reset"});
  assert.equal((await make(local).send({type:"status"})).data.record,null);
});
