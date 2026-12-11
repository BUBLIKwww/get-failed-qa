"use strict";
const GF_AI = (() => {
  const privateHost = "http://127.0.0.1:47635/*";
  const privateEndpoint = "http://127.0.0.1:47635/report";
  function redactedReport(record, notes, context=false) {
    const signals = record.events.slice(0,60).map((e,i)=>{
      const row={n:i+1,s:Math.max(0,Math.floor((e.at-record.startedAt)/1000)),kind:e.kind};
      if(e.kind==="click") row.control=e.label;
      if(Number.isInteger(e.status)) row.http=e.status;
      if(e.resourceType) row.resourceType=e.resourceType;
      if(context){
        if(e.name) row.controlName=e.name;
        if(e.page) row.page=e.page;
        if(e.resource) row.resource=e.resource;
      }
      if(e.afterStep) {const index=record.events.findIndex((x)=>x.kind==="click" && x.at===e.afterStep);if(index>=0)row.after=index+1;}
      return row;
    });
    const data={signals};
    if(notes) data.notes={expected:String(notes.expected??"").slice(0,350),actual:String(notes.actual??"").slice(0,350)};
    return JSON.stringify(data,null,2);
  }
  function explainEvidence(record) {
    const events = record?.events ?? [];
    const status = e => e.kind==="http" || e.kind==="status";
    const diagnostic = e => status(e) || e.kind==="resource" || e.kind==="script";
    const found = events.find(e=>status(e) && Number.isFinite(e.afterStep)) ??
      events.find(e=>diagnostic(e) && Number.isFinite(e.afterStep)) ??
      events.find(status) ?? events.find(diagnostic);
    if(!found) return null;
    const types={img:"Изображение",script:"Скрипт",link:"Файл страницы",css:"Стиль",font:"Шрифт",video:"Видео",audio:"Аудио",fetch:"Запрос",xmlhttprequest:"Запрос"};
    const path=found.resource||found.path||"";
    const name=types[found.resourceType] || "Ресурс";
    const file=path?path.split("/").at(-1):"";
    const code=Number.isInteger(found.status)?found.status:null;
    const what=code===404 ?
      (file ? "Не удалось загрузить "+name.toLowerCase()+" «"+file+"»: сервер вернул 404 (ресурс не найден)." : "Сервер не нашёл запрошенный ресурс (404).") :
      code ? (file ? name+" «"+file+"» вернул HTTP "+code+"." : "Браузер получил HTTP "+code+".") :
      found.kind==="script" ? "Браузер сообщил об ошибке JavaScript." :
      file ? "Не удалось загрузить "+name.toLowerCase()+" «"+file+"»." : "Один из ресурсов страницы не загрузился.";
    const where="Страница: "+(found.page||record.path||"/")+(path?" · Ресурс: "+path:"");
    const step=Number.isFinite(found.afterStep)?record.events.find(e=>e.kind==="click" && e.at===found.afterStep):null;
    const wait=step?((found.at-step.at)/1000).toFixed(1).replace(".",","):"";
    const after=step?"Через "+wait+" с после действия «"+(step.name||step.label)+"».":"Ближайшее действие не установлено.";
    return {what,where,after};
  }
  function output(data) {
    const value=data?.text;
    if(typeof value!=="string" || !value.trim()) throw Error("ИИ не вернул черновик. Обычный отчёт не изменился.");
    return value.trim().slice(0,12000);
  }
  return {privateHost,privateEndpoint,redactedReport,explainEvidence,output};
})();
if(typeof module!=="undefined") module.exports=GF_AI;
