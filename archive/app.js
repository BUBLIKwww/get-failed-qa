const $=id=>document.getElementById(id);
async function request(path,options){
 const r=await fetch(path,options);
 if(!r.ok)throw Error((await r.json()).error);
 return r;
}
async function refresh(){
 const rows=await(await request('/api/reports')).json();
 $('list').replaceChildren();
 if(!rows.length){const li=document.createElement('li');li.textContent='Отчётов пока нет.';$('list').append(li);}
 for(const row of rows){
  const li=document.createElement('li'),b=document.createElement('button');
  b.textContent=new Date(row.created).toLocaleString('ru')+' · '+row.page+' · '+(row.codes.map(c=>'HTTP '+c).join(', ')||'без HTTP-кодов');
  b.onclick=async()=>{try{$('report').textContent=await(await request('/api/reports/'+row.id)).text();$('report').hidden=false;}catch(e){$('status').textContent=e.message;}};
  li.append(b);$('list').append(li);
 }
}
$('submit').onclick=async()=>{
 const file=$('file').files[0];
 if(!file){$('status').textContent='Выбери файл .md.';return;}
 if(file.size>65536){$('status').textContent='Файл больше 64 КБ.';return;}
 $('submit').disabled=true;
 try{
  $('status').textContent='Сохраняю…';
  await request('/api/reports',{method:'POST',headers:{'Content-Type':'text/plain; charset=utf-8'},body:await file.text()});
  $('file').value='';$('status').textContent='Отчёт сохранён.';await refresh();
 }catch(e){$('status').textContent=e.message;}
 finally{$('submit').disabled=false;}
};
refresh().catch(e=>{$('status').textContent=e.message;});

