const http=require('node:http');
const {DatabaseSync}=require('node:sqlite');
const {mkdirSync,readFileSync}=require('node:fs');
const {join,dirname}=require('node:path');
const {randomUUID}=require('node:crypto');
const MAX=65536;
function parseReport(md) {
  if(typeof md!=='string'||!md.startsWith('# Баг-репорт GET FAILED\n')||md.includes('\0')) throw Error('Выбери Markdown, экспортированный из GET FAILED.');
  const parts=md.split(/^## /m);
  const titleOf=(part)=>part.split('\n')[0].trim();
  const required=['Ожидалось','Произошло','Ошибки браузера','Шаги'];
  if(required.some(t=>!parts.slice(1).some(p=>titleOf(p)===t))) throw Error('В отчёте не хватает обязательных разделов.');
  const errors=parts.find(p=>titleOf(p)==='Ошибки браузера')||'';
  const page=parts[0].match(/^Страница: (.+)$/m)?.[1]?.slice(0,200)||'Не указана';
  const codes=[...new Set([...errors.matchAll(/\bHTTP ([45][0-9]{2})\b/g)].map(m=>Number(m[1])))];
  const count=errors.split('\n').filter(l=>/^\d+\. /.test(l)).length;
  return {page,codes,count};
}
function createArchive(dbPath) {
  if(dbPath!==':memory:') mkdirSync(dirname(dbPath),{recursive:true,mode:0o700});
  const db=new DatabaseSync(dbPath);
  db.exec('CREATE TABLE IF NOT EXISTS reports (id TEXT PRIMARY KEY, created TEXT NOT NULL, page TEXT NOT NULL, codes TEXT NOT NULL, count INTEGER NOT NULL, md TEXT NOT NULL)');
  const html=readFileSync(join(__dirname,'index.html'),'utf8');
  const js=readFileSync(join(__dirname,'app.js'),'utf8');
  const css=readFileSync(join(__dirname,'style.css'),'utf8');
  const server=http.createServer(async(req,res)=>{
    const origin='http://127.0.0.1:'+server.address().port;
    const respond=(status,value,type='application/json; charset=utf-8')=>{
      res.writeHead(status,{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',
        'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
        'Cross-Origin-Resource-Policy':'same-origin','Referrer-Policy':'no-referrer'});
      res.end(type.startsWith('application/json')?JSON.stringify(value):value);
    };
    if(req.headers.host!==origin.slice(7)||req.headers['sec-fetch-site']==='cross-site') return respond(403,{error:'Доступ только с этого компьютера.'});
    const url=new URL(req.url,origin);
    try {
      if(req.method==='GET'&&url.pathname==='/') return respond(200,html,'text/html; charset=utf-8');
      if(req.method==='GET'&&url.pathname==='/app.js') return respond(200,js,'text/javascript; charset=utf-8');
      if(req.method==='GET'&&url.pathname==='/style.css') return respond(200,css,'text/css; charset=utf-8');
      if(req.method==='GET'&&url.pathname==='/api/reports') return respond(200,db.prepare('SELECT id,created,page,codes,count FROM reports ORDER BY created DESC LIMIT 100').all().map(row=>({...row,codes:JSON.parse(row.codes)})));
      const match=url.pathname.match(/^\/api\/reports\/([0-9a-f-]{36})$/);
      if(req.method==='GET'&&match){
        const row=db.prepare('SELECT md FROM reports WHERE id=?').get(match[1]);
        return row?respond(200,row.md,'text/plain; charset=utf-8'):respond(404,{error:'Отчёт не найден.'});
      }
      if(req.method==='POST'&&url.pathname==='/api/reports'){
        if(req.headers.origin!==origin||!/^text\/plain(?:;|$)/i.test(req.headers['content-type']||'')) return respond(403,{error:'Импорт доступен только на странице локального архива.'});
        if(Number(req.headers['content-length'])>MAX){req.resume();return respond(413,{error:'Файл больше 64 КБ.'});}
        const chunks=[];let size=0;
        for await(const piece of req){size+=piece.length;if(size>MAX){respond(413,{error:'Файл больше 64 КБ.'});return;}chunks.push(piece);}
        const md=Buffer.concat(chunks).toString('utf8').replace(/\r\n/g,'\n');
        let info;try{info=parseReport(md);}catch(e){return respond(422,{error:e.message});}
        if(db.prepare('SELECT count(*) AS n FROM reports').get().n>=100) return respond(409,{error:'В локальном архиве уже 100 отчётов.'});
        const item={id:randomUUID(),created:new Date().toISOString(),...info};
        db.prepare('INSERT INTO reports VALUES (?,?,?,?,?,?)').run(item.id,item.created,item.page,JSON.stringify(item.codes),item.count,md);
        return respond(201,item);
      }
      return respond(404,{error:'Не найдено.'});
    }catch{if(!res.headersSent)respond(500,{error:'Архив не смог выполнить запрос.'});}
  });
  server.on('close',()=>db.close());
  return server;
}
if(require.main===module){
  process.umask(0o077);
  const db=process.env.GET_FAILED_DB||join(__dirname,'data','reports.sqlite');
  const port=Number(process.env.GET_FAILED_PORT||47636);
  createArchive(db).listen(port,'127.0.0.1',()=>console.log('GET FAILED · архив: http://127.0.0.1:'+port));
}
module.exports={parseReport,createArchive};

