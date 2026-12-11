const test=require('node:test');
const assert=require('node:assert/strict');
const {mkdtemp,rm}=require('node:fs/promises');
const {tmpdir}=require('node:os');const {join}=require('node:path');
const {createArchive}=require('./server.cjs');
test('validates, summarizes and stores an explicitly imported report across server restarts',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'getfailed-db-'));
 let s;
 async function open(){s=createArchive(join(dir,'db.sqlite'));await new Promise(r=>s.listen(0,'127.0.0.1',r));return 'http://127.0.0.1:'+s.address().port;}
 async function close(){if(s?.listening)await new Promise(r=>s.close(r));}
 try{
 let base=await open();
 const md='# Баг-репорт GET FAILED\nСтраница: https://example.test/\n## Ожидалось\nКейс\n## Произошло\nHTTP 404\n## Ошибки браузера\n1. HTTP 404\n## Шаги\nОткрыть кейс';
 const submit=(body,origin=base)=>fetch(base+'/api/reports',{method:'POST',headers:{origin,'content-type':'text/plain'},body});
 assert.equal((await submit('не отчёт')).status,422);assert.equal((await submit(md,'https://example.test')).status,403);
 assert.equal((await submit('x'.repeat(65537))).status,413);
 const accepted=await submit(md);assert.equal(accepted.status,201);const {id}=await accepted.json();
 await close();base=await open();const rows=await(await fetch(base+'/api/reports')).json();
 assert.equal(rows.length,1);assert.deepEqual(rows[0].codes,[404]);assert.equal(rows[0].count,1);
 assert.equal(await(await fetch(base+'/api/reports/'+id)).text(),md);
 }finally{await close();await rm(dir,{recursive:true,force:true});}
});

