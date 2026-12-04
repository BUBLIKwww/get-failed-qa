const $ = id => document.getElementById(id);
let record = null;
let busy = false;
let fixtureReady = false;
let autoResult = null;
let autoTimer = null;
let aiTimer = null;
let aiRunShown = null;
const REPORT_ORIGIN = "https://get-failed-reports.kadamar.chatgpt.site";
let sharedRun = null;
let sharePending = false;
function displayShare() {
  const link = sharedRun?.checkedAt === autoResult?.checkedAt ? sharedRun?.url : null;
  $("share-links").hidden = !link;
  $("share-save").disabled = sharePending;
  $("share-save").textContent = sharePending ? "Сохраняем…" : link ? "Отчёт сохранён" : "Сохранить по ссылке";
  $("share-save").hidden = Boolean(link);
  if(link) $("share-open").href = link;
}
function sayShare(message) {
  $("share-status").textContent = message;
  $("share-status").hidden = !message;
}
void chrome.storage.session.get("qaSharedReport").then(data=>{sharedRun=data.qaSharedReport;displayShare();}).catch(()=>{});
$("share-save").onclick = async () => {
  if (sharePending || autoResult?.replay || autoResult?.cases?.length !== 3) return;
  const snapshot = autoResult;
  const scope = snapshot.cases[1];
  const evidence = /HTTP ([1-5][0-9]{2})$/.exec(scope.evidence || "");
  sharePending = true;
  sayShare("");
  displayShare();
  try {
    const response = await fetch(REPORT_ORIGIN+"/api/reports",{
      method:"POST",headers:{"Content-Type":"application/json"},credentials:"omit",redirect:"error",signal:AbortSignal.timeout(8000),
      body:JSON.stringify({states:snapshot.cases.map(item=>item.state),http:evidence?Number(evidence[1]):null})
    });
    if(!response.ok) throw Error("report unavailable");
    const {path} = await response.json();
    if(typeof path!=="string" || !/^\/r\/[0-9a-f]{32}$/.test(path)) throw Error("invalid link");
    sharedRun = {checkedAt:snapshot.checkedAt,url:REPORT_ORIGIN+path};
    await chrome.storage.session.set({qaSharedReport:sharedRun});
    sayShare("Готово. Ссылка открывается без расширения.");
  } catch {
    sayShare("Сохранить не удалось. Попробуй ещё раз или скачай .md.");
  } finally { sharePending = false; displayShare(); }
};
$("share-copy").onclick = async () => {
  const link = $("share-open").href;
  try { await navigator.clipboard.writeText(link); sayShare("Ссылка скопирована."); }
  catch { sayShare("Можно открыть отчёт и скопировать адрес из строки Chrome."); }
};
let initialMode = true;
let lastAuto = "";
function showMode(mode) {
  const manual = mode === "manual";
  const next = $(manual ? "manual-panel" : "auto-panel");
  const changed = next.hidden;
  $("auto-panel").hidden = manual;
  $("manual-panel").hidden = !manual;
  $("mode-auto").setAttribute("aria-pressed", String(!manual));
  $("mode-manual").setAttribute("aria-pressed", String(manual));
  $("mode-manual").parentElement.classList.toggle("manual", manual);
  if (changed) {
    next.classList.remove("reveal");
    requestAnimationFrame(() => { if (!next.hidden) next.classList.add("reveal"); });
  }
}
$("mode-auto").onclick = () => showMode("auto");
$("mode-manual").onclick = () => showMode("manual");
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
  fixtureReady = state.manualReady;
  const stopped = Boolean(record && !record.active);
  $("stage").textContent = record?.active ? "● Идёт запись" : stopped ? "Локальный черновик" : "В текущей вкладке";
  $("heading").textContent = record?.active ? "Запись идёт" : stopped ? "Баг-репорт готов к проверке" : "Запиши сбой";
  $("guide").textContent = record?.active ? "Перейди на сайт и повтори проблему. Когда закончишь, открой расширение и останови запись." : stopped ? "Проверь события и опиши результат перед отправкой." : state.manualReady ? "Начни запись, затем сам повтори сбой в этой вкладке." : "Для записи открой обычную веб-страницу." ;
  $("origin").textContent = record?.origin ?? state.origin ?? "";
  $("origin").hidden = !$("origin").textContent;
  $("start").hidden = Boolean(record);
  $("start").disabled = busy || !fixtureReady;
  $("stand-text").textContent = fixtureReady ? "Стенд открыт" : "Открой стенд для проверки";
  $("stand-state").classList.toggle("ready", fixtureReady);
  if (initialMode) {
    initialMode = false;
    showMode((record && !state.autoRunning || !state.ready && state.manualReady) ? "manual" : "auto");
  }
  $("stop").hidden = !record?.active;
  $("snapshot").hidden = !record?.active;
  $("snapshot").disabled = !state.sameTab;
  $("snapshot-note").hidden = !record?.active;
  $("snapshot-note").textContent = state.hasSnapshot ? "Снимок сохранён локально. После остановки его можно проверить." : "Снимок захватывает видимую часть страницы. Не снимай личные данные.";
  const shot = typeof state.shot === "string" && state.shot.startsWith("data:image/jpeg;base64,") ? state.shot : null;
  $("snapshot-preview").hidden = !shot;
  if(shot) { $("snapshot-img").src = shot; $("snapshot-download").href = shot; }
  else { $("snapshot-img").removeAttribute("src"); $("snapshot-download").removeAttribute("href"); }
  $("recorded-replay").hidden = !state.steps?.length;
  $("recorded-steps").replaceChildren(...(state.steps??[]).map(label=>{
    const li = document.createElement("li"); li.textContent = label; return li;
  }));
  $("replay-note").textContent = state.ready ? "Будут повторены только показанные шаги на стенде." : "Чтобы повторить шаги, открой стенд LENS.";
  $("replay").disabled = state.autoRunning || !state.ready;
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
  renderAuto(state);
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
  finally { busy = false; $("start").disabled = !fixtureReady || Boolean(autoTimer); }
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
$("replay").onclick = () => doAction(async () => { await send("replay"); showMode("auto"); await refresh(); });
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
const autoLabel = {pass:"Прошло",fail:"Сбой",skip:"Не удалось проверить"};
function renderAuto(state) {
  autoResult = state.auto;
  const running = Boolean(state.autoRunning);
  const items = !running ? autoResult?.cases ?? [] : [];
  const phase = running ? "running" : items.length ? "finished" : autoResult?.error ? "error" : "idle";
  $("auto-scene").dataset.phase = phase;
  const failures = items.filter(item=>item.state==="fail").length;
  const skipped = items.filter(item=>item.state==="skip").length;
  const title = {running:"Проверяем портфолио",finished:failures ? "Найдены сбои" : skipped ? "Прогон завершён" : "Сбоев не найдено",error:"Прогон прерван",idle:"Проверить портфолио"}[phase];
  if ($("auto-title").dataset.title !== title) { $("auto-title").dataset.title = title; if (phase==="idle") $("auto-title").replaceChildren("Проверить",document.createElement("br"),"портфолио"); else $("auto-title").textContent = title; }
  $("scene-kicker").textContent = phase === "finished" ? autoResult?.replay ? "LENS · Повтор записи" : "LENS · Результат" : "LENS · Тестовый стенд";
  $("scene-caption").textContent = running ? "Проверка идёт в открытой вкладке" : items.length ? "Проверено сценариев: " + items.length : "Два кейса и фильтр работ";
  $("auto-start").disabled = !state.ready || running || Boolean(record?.active);
  $("auto-start").querySelector("span").textContent = running ? "Проверка идёт" : items.length ? "Повторить автопрогон" : "Запустить автопрогон";
  $("auto-start").classList.toggle("running", running);
  if (running) $("start").disabled = true;
  const num = flag => items.filter(item => item.state === flag).length;
  const status = running ? "Не закрывай вкладку стенда." :
    autoResult?.error || (items.length ? "Прошло: " + num("pass") + " · Сбоев: " + num("fail") + " · Без результата: " + num("skip") : !state.ready ? "Открой стенд LENS, чтобы начать." : "");
  $("auto-status").textContent = status;
  $("auto-status").classList.toggle("result-announcement",Boolean(items.length));
  $("auto-status").hidden = !status;
  $("auto-cases").hidden = !items.length;
  $("auto-export").hidden = !items.length;
  $("result-head").hidden = !items.length;
  $("share").hidden = items.length !== 3 || Boolean(autoResult?.replay);
  if (running) sayShare("");
  displayShare();
  $("auto-panel").classList.toggle("has-result",Boolean(items.length));
  $("metrics").hidden = !items.length;
  for (const flag of ["pass","fail","skip"]) $("metric-"+flag).textContent = String(num(flag));
  const signature = JSON.stringify([running, autoResult?.checkedAt, items]);
  if (signature !== lastAuto) {
    lastAuto = signature;
    const firstFail = items.findIndex(item => item.state === "fail");
    $("auto-cases").replaceChildren(...items.map((item, index) => {
      const row = document.createElement("li");
      row.className = "auto-" + item.state + " case-row";
      row.style.setProperty("--i", index);
      const seq = document.createElement("span");
      seq.setAttribute("aria-hidden", "true");
      seq.className = "case-index";
      seq.textContent = String(index + 1).padStart(2, "0");
      const details = document.createElement("details");
      const summary = document.createElement("summary");
      const title = document.createElement("strong");
      title.textContent = item.title;
      const badge = document.createElement("span");
      badge.className = "case-badge";
      badge.textContent = " · " + autoLabel[item.state];
      summary.append(seq,title,badge);
      const body = document.createElement("div");
      body.className = "case-body";
      for (const [label,value] of [["Ожидалось",item.expected],["Факт",item.actual],["Браузер",item.evidence]]) {
        if (!value) continue;
        const line = document.createElement("p");
        const prefix = document.createElement("strong");
        prefix.textContent = label + ": ";
        line.append(prefix, document.createTextNode(value));
        if (label === "Браузер") line.className = "case-evidence";
        body.append(line);
      }
      details.append(summary,body);
      details.open = index === firstFail;
      details.addEventListener("toggle", () => body.classList.toggle("reveal", details.open));
      row.append(details);
      return row;
    }));
    $("metrics").classList.toggle("reveal", Boolean(items.length));
  }
  if (autoTimer) clearTimeout(autoTimer);
  autoTimer = running ? setTimeout(() => {
    autoTimer = null;
    void refresh().catch(error => announce(error.message));
  }, 300) : null;
}
$("auto-start").onclick = () => doAction(async () => {
  $("auto-start").disabled = true;
  try { await send("autorun"); }
  finally { await refresh(); }
});
$("auto-export").onclick = () => {
  if (!autoResult?.cases?.length) return;
  const lines = ["# Автопрогон GET FAILED", "", "Стенд: " + autoResult.page,
    "Время: " + new Date(autoResult.checkedAt).toISOString(),
    ...autoResult.cases.flatMap(item => ["", "## " + item.title + " — " + autoLabel[item.state],
      "Ожидалось: " + item.expected, "Факт: " + item.actual, ...(item.evidence ? ["Браузер: " + item.evidence] : [])]),
    "", "Отчёт никуда не отправлен.", ""];
  const url = URL.createObjectURL(new Blob([lines.join("\n")],{type:"text/markdown;charset=utf-8"}));
  const link = document.createElement("a");
  link.href = url; link.download = "get-failed-autorun.md"; link.click();
  const button = $("auto-export");
  button.classList.remove("exported");
  requestAnimationFrame(() => { button.classList.add("exported"); });
  announce("Отчёт передан в загрузки Chrome.");
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
void refresh().catch(error => announce(error.message));
