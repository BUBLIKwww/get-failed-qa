const $ = id => document.getElementById(id);
let record = null;
let busy = false;
let manualReady = false;
let aiTimer = null;
let aiRunShown = null;
const send = async (type, fields={}) => {
  const response = await chrome.runtime.sendMessage({type, ...fields});
  if (!response?.ok) throw Error(response?.error ?? "Расширение не ответило. Перезапусти popup.");
  return response.data;
};
const announce = message => {
  $("banner").textContent = message;
  $("banner").hidden = !message;
};
const isSignal = e=>!["click","navigation"].includes(e.kind);
const stepNumber = (events,t)=> {
  const pos=events.filter(e=>!isSignal(e)).findIndex(e=>e.kind==="click" && e.at===t);
  return t && pos>=0 ? pos+1 : null;
};
const signalNames = {img:"Изображение",script:"Скрипт",link:"Файл страницы",css:"Стиль",font:"Шрифт",video:"Видео",audio:"Аудио",fetch:"Запрос",xmlhttprequest:"Запрос"};
const timeText = (at,base)=>{
  const seconds=Math.max(0,Math.floor((at-base)/1000));
  return String(Math.floor(seconds/60)).padStart(2,"0")+":"+String(seconds%60).padStart(2,"0");
};
const describe = (event,rec) => {
  const where=event.page ? " · Страница: "+event.page : "";
  const time=timeText(event.at,rec.startedAt);
  const number=stepNumber(rec.events,event.afterStep);
  const related=number ? " · После шага "+number : "";
  const resource=event.resource || event.path || "";
  const target=resource ? " · "+(signalNames[event.resourceType]||"Ресурс")+": "+resource : "";
  const type=event.kind==="click" ? event.name ? "Нажали «"+event.name+"» ("+event.label.toLowerCase()+")" : "Нажали «"+event.label+"»" :
    event.kind==="navigation" ? "Перешли на другую страницу того же сайта" :
    event.kind==="script" ? "Браузер сообщил об ошибке JavaScript" :
    event.kind==="resource" ? "Ресурс страницы не загрузился" : "HTTP "+event.status;
  return time+" · "+type+where+target+related;
};
const distinctSignals = list => list.filter(e=>isSignal(e) && !(e.kind==="resource" && e.resource && list.some(s=>s.kind==="status" && s.resource===e.resource && Math.abs(e.at-s.at)<1500)));
function eventList(id,events,rec) {
  $(id).replaceChildren(...events.map(event=>{
    const row=document.createElement("li"); row.textContent=describe(event,rec);
    if(isSignal(event)) row.className="failure";
    return row;
  }));
}
function render(state) {
  const previous = record;
  record = state.record;
  manualReady = state.manualReady;
  const stopped = Boolean(record && !record.active);
  $("stage").textContent = record?.active ? "● Идёт запись" : stopped ? "Локальный черновик" : "В текущей вкладке";
  $("heading").textContent = record?.active ? "Запись идёт" : stopped ? "Баг-репорт готов к проверке" : "Запиши сбой";
  $("guide").textContent = record?.active ? "Перейди на сайт и повтори проблему. Когда закончишь, открой расширение и останови запись." : stopped ? "Проверь события и опиши результат перед отправкой." : state.manualReady ? "Начни запись, затем сам повтори сбой в этой вкладке." : "Для записи открой обычную веб-страницу." ;
  $("origin").textContent = record?.origin ?? state.origin ?? "";
  $("origin").hidden = !$("origin").textContent;
  $("start").hidden = Boolean(record);
  $("start").disabled = busy || !manualReady;
  $("stand-text").textContent = manualReady ? "Текущая вкладка доступна" : "Открой обычный сайт";
  $("stand-state").classList.toggle("ready", manualReady);
  $("stop").hidden = !record?.active;
  $("snapshot").hidden = !record?.active;
  $("snapshot").disabled = !state.sameTab;
  $("snapshot-note").hidden = !record?.active;
  $("snapshot-note").textContent = state.hasSnapshot ? "Снимок сохранён локально. После остановки его можно проверить." : "Снимок захватывает видимую часть страницы. Не снимай личные данные.";
  const shot = typeof state.shot === "string" && state.shot.startsWith("data:image/jpeg;base64,") ? state.shot : null;
  $("snapshot-preview").hidden = !shot;
  if(shot) { $("snapshot-img").src = shot; $("snapshot-download").href = shot; }
  else { $("snapshot-img").removeAttribute("src"); $("snapshot-download").removeAttribute("href"); }
  $("report").hidden = !stopped;
  const events = record?.events ?? [];
  eventList("events",events.filter(e=>!isSignal(e)),record);
  const signals=distinctSignals(events);
  const explanation=GF_AI.explainEvidence(record);
  $("incident-summary").hidden=!stopped||!explanation;
  $("incident-what").textContent=explanation?.what??"";
  $("incident-where").textContent=explanation?.where??"";
  $("incident-after").textContent=explanation?.after??"";
  $("ai-run").disabled=!stopped||!events.length;
  eventList("evidence",signals,record);
  $("evidence").hidden=!signals.length;
  $("no-errors").hidden=Boolean(signals.length);
  $("empty").hidden=events.some(e=>!isSignal(e));
  if (stopped && (!previous || previous.nonce !== record.nonce || previous.active)) {
    $("expected").value = record.expected;
    $("actual").value = record.actual;
    aiRunShown=null;
    $("ai-result").hidden=true;
    $("ai-status").hidden=true;
    $("ai-text").value="";
    $("ai-notes").checked=false;
    $("ai-context").checked=false;
  }
  refreshAiPreview();
  if(stopped) void readAi();
  if (record?.reason) announce(record.reason);
  else if (record?.truncated) announce("Лимит записи: показаны первые 60 событий.");
}
async function refresh(){ render(await send("status")); }
async function doAction(action) {
  if (busy) return;
  busy = true;
  announce("");
  try { await action(); }
  catch (error) { announce(error.message); }
  finally { busy = false; $("start").disabled = !manualReady; }
}
const persist = () => send("draft",{expected:$("expected").value, actual:$("actual").value});
const report = () => {
  const clean = value => value.trim().replace(/[\r\n]+/g, " ") || "Не указано.";
  return [
    "# Баг-репорт GET FAILED", "", "Страница: " + record.origin + (record.path || ""),
    "Записано: " + new Date(record.startedAt).toISOString(),
    "", "## Ожидалось", clean($("expected").value),
    "", "## Произошло", clean($("actual").value),
    ...((summary)=>summary?["","## Где сломалось",summary.what,summary.where,summary.after]:[])(GF_AI.explainEvidence(record)),
    "", "## Ошибки браузера",
    ...((items)=>items.length?items.map((e,i)=>(i+1)+". "+describe(e,record)):["Технических ошибок не зафиксировано."])(distinctSignals(record.events)),
    "", "## Шаги",
    ...((items)=>items.length?items.map((e,i)=>(i+1)+". "+describe(e,record)):["Действий не записано."])(record.events.filter(e=>!isSignal(e))),
    ...(record.truncated ? ["", "Запись обрезана до 60 событий."] : []),
    "", "Автоматически не отправлено.", ""
  ].join("\n");
};
$("start").onclick = () => doAction(async () => { await send("start"); await refresh(); });
$("snapshot").onclick = () => doAction(async () => { await send("snapshot"); await refresh(); });
$("snapshot-remove").onclick = () => doAction(async () => { await send("remove-snapshot"); await refresh(); });
$("stop").onclick = () => doAction(async () => { await send("stop"); await refresh(); });
$("reset").onclick = () => doAction(async () => { await send("reset"); await refresh(); });
for (const key of ["expected","actual"]) $(key).oninput = () => {refreshAiPreview();persist().catch(error => announce(error.message));};
function refreshAiPreview() {
  const notes=$("ai-notes").checked ? {expected:$("expected").value,actual:$("actual").value} : null;
  $("ai-preview").textContent=record && !record.active ? GF_AI.redactedReport(record,notes,$("ai-context").checked) : "";
}
$("ai-notes").onchange=refreshAiPreview;
$("ai-context").onchange=refreshAiPreview;
const aiStatus = text => { $("ai-status").textContent=text; $("ai-status").hidden=!text; };
function paintAi(result) {
  if(aiTimer) clearTimeout(aiTimer);
  aiTimer=null;
  $("ai-run").disabled=!record || record.active || !record.events.length || result?.state==="pending";
  $("ai-run").textContent=result?.state==="pending"?"Готовим объяснение…":result?.state==="ready"?"Сгенерировать новое объяснение":"Сгенерировать объяснение";
  if(!result) return;
  if(result.state==="pending"){
    $("ai-result").hidden=true;
    aiStatus("ИИ проверяет выбранные данные. Окно можно закрыть.");
    aiTimer=setTimeout(()=>void readAi(),450);
  } else if(result.state==="error") aiStatus(result.message || "Объяснение не получено.");
  else if(result.state==="ready"){
    if(aiRunShown!==result.run) {
      aiRunShown=result.run;
      $("ai-text").value=result.text;
      $("ai-result").hidden=false;
      aiStatus("Готово. Сверь объяснение с доказательствами.");
    }
  }
}
async function readAi() {
  const nonce=record?.nonce;
  try {
    const state=await send("ai-status");
    if(nonce===record?.nonce) paintAi(state);
  } catch (error) {
    if(nonce===record?.nonce) aiStatus(error.message);
  }
}
$("ai-run").onclick = async () => {
  if(!record || record.active || !record.events.length || $("ai-run").disabled) return;
  const nonce=record.nonce;
  const input={useNotes:$("ai-notes").checked,useContext:$("ai-context").checked,expected:$("expected").value,actual:$("actual").value};
  $("ai-run").disabled=true;
  aiStatus("Подключаем ИИ…");
  try {
    const allowed=await chrome.permissions.request({origins:[GF_AI.privateHost]});
    if(!allowed) {aiStatus("Доступ к личному подключению не разрешён. Обычный отчёт доступен.");$("ai-run").disabled=false;return;}
    const task=await send("ai-start",input);
    if(record?.nonce===nonce) paintAi(task);
  } catch(error) {
    $("ai-run").disabled=false;
    aiStatus(error.message);
  }
};
$("ai-copy").onclick=async ()=>{try {await navigator.clipboard.writeText($("ai-text").value);aiStatus("Текст скопирован.");}catch{aiStatus("Выдели и скопируй текст вручную.");}};
$("copy").onclick = async () => {
  try { await navigator.clipboard.writeText(report()); announce("Отчёт скопирован. Вставь его в задачу или сообщение."); }
  catch { announce("Не удалось скопировать. Используй «Скачать .md»."); }
};
$("export").onclick = () => {
  const url = URL.createObjectURL(new Blob([report()], {type:"text/markdown;charset=utf-8"}));
  const link = document.createElement("a");
  link.href = url; link.download="get-failed-report.md"; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  announce("Отчёт подготовлен к скачиванию.");
};
void refresh().catch(error => announce(error.message));
