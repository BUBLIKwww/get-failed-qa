const DEMO_ORIGIN = "https://lens-portfolio-qa.kadamar.chatgpt.site";
const DEMO_PATH = /^(?:\/qa(?:\.html)?\/?|\/qa\/index\.html)$/;
const isFixture = url => Boolean(url && url.origin === DEMO_ORIGIN && DEMO_PATH.test(url.pathname));
const KEY = "portfolioRecording";
const SHOT = "manualScreenshot";
const AI_KEY = "manualExplanation";
const fixtureSteps = {"Открыть кейс SCOPE":"scope","Открыть кейс After Hours":"after","Фильтр Айдентика":"brand"};
const clickKinds = new Set(["Кнопка","Ссылка","Переключатель","Элемент интерфейса"]);
const MAX = 60;
const MESSAGE_NAMES = new Set(["status", "start", "stop", "reset", "draft", "autorun", "replay", "snapshot", "remove-snapshot", "ai-start", "ai-status"]);
const EXTENSION_POPUP = chrome.runtime.getURL("popup.html");
const cleanLabel = value => String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 100);
const maskLabel = value => String(value??"")
  .replace(/[\u0000-\u0020\u007f]+/g," ")
  .replace(/\b[^\s@]+@[^\s@]+\.[^\s@]+\b/g,"[скрыто]")
  .replace(/https?:\/\/\S+/gi,"[ссылка]")
  .replace(/[+]?\d[\d ()-]{6,}\d/g,"[номер]")
  .replace(/\b(?:[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}|[A-Za-z0-9_-]{20,})\b/gi,"[скрыто]")
  .trim().slice(0,100);
function safeRoute(raw, origin) {
  try {
    const url=new URL(raw,origin);
    if(url.origin!==origin) return "";
    const parts=url.pathname.split("/").filter(Boolean).slice(0,6).map(segment=>{
      try {
        const word=decodeURIComponent(segment);
        return /^[\p{L}_][\p{L}\d_.-]{0,46}$/u.test(word) && !/\d{4,}|[A-Fa-f\d]{16,}/.test(word) ? word : "[скрыто]";
      } catch { return "[скрыто]"; }
    });
    return "/"+parts.join("/");
  } catch { return ""; }
}
const cleanText = value => typeof value === "string" ? value.slice(0, 500) : "";
const AUTO_KEY = "portfolioAutoResult";
let autoCapture = null;
let autoRunning = false;
if (typeof importScripts === "function") { importScripts("autorun.js"); importScripts("report-ai.js"); }
let queue = Promise.resolve();
const serial = fn => {
  const operation = queue.then(fn);
  queue = operation.catch(() => {});
  return operation;
};
const get = async () => (await chrome.storage.session.get(KEY))[KEY];
const set = record => chrome.storage.session.set({[KEY]: record});
function httpUrl(href) {
  try {
    const url = new URL(href);
    if (["https:", "http:"].includes(url.protocol)) return url;
  } catch {}
  return null;
}
function startCapture(nonce, approvedOrigin, demo) {
  if (location.origin !== approvedOrigin || (demo && document.querySelector('meta[name="get-failed-demo"]')?.content !== "portfolio")) return false;
  globalThis.__getFailedCapture?.abort();
  const controller = new AbortController();
  globalThis.__getFailedCapture = controller;
  const emit = data => chrome.runtime.sendMessage({type:"step",nonce,...data}).catch(() => {});
  document.addEventListener("click", event => {
    if (!event.isTrusted) return;
    const elements = event.composedPath().filter(node => node instanceof Element);
    if (elements.some(el => el.matches('input,textarea,select,option,[contenteditable]:not([contenteditable="false"]),[role="textbox"]'))) return;
    if (demo) {
      const label = elements.find(el => el.hasAttribute("data-qa-label"))?.getAttribute("data-qa-label");
      if (label) emit({label});
      return;
    }
    const el = elements.find(node => node.matches("button,a[href],summary,[role=button],[role=link],[role=switch],[role=checkbox]"));
    if (!el) return;
    const label = el.matches("a[href],[role=link]") ? "Ссылка" : el.matches("[role=switch],[role=checkbox]") ? "Переключатель" :
      el.matches("button,[role=button]") ? "Кнопка" : "Элемент интерфейса";
    const visibleName = el.getAttribute("aria-label") || el.getAttribute("title") ||
      [...el.childNodes].filter(node=>node.nodeType===3).map(node=>node.textContent).join(" ").trim() ||
      (el.children.length===1 && el.firstElementChild.matches("span,strong,b") ? el.firstElementChild.textContent : "");
    emit({label, name:String(visibleName).slice(0,150)});
  }, {capture:true, signal:controller.signal});
  if (!demo) {
    // Passive diagnostics: no URLs, text, stacks, headers or bodies leave the webpage.
    let observer;
    try {
      observer = new PerformanceObserver(entries => {
        for (const resource of entries.getEntries()) {
          let sameOrigin = false;
          try { sameOrigin = new URL(resource.name).origin === approvedOrigin; } catch {}
          if (sameOrigin && resource.responseStatus >= 400 && resource.responseStatus <= 599) {
            const resourceType = resource.initiatorType;
            const path = new URL(resource.name).pathname;
            emit({errorKind:"http",status:resource.responseStatus,resource:path,resourceType});
          }
        }
      });
      observer.observe({entryTypes:["resource"]});
      controller.signal.addEventListener("abort",()=>observer.disconnect(),{once:true});
    } catch {}
    window.addEventListener("error", event => {
      if (event.target === window) emit({errorKind:"script"});
      else if (event.target instanceof Element && event.target.matches("img,script,link,video,audio")) {
        const el=event.target;
        let resource="";
        try { const url=new URL(el.currentSrc || el.src || el.href); if(url.origin===approvedOrigin) resource=url.pathname; } catch {}
        emit({errorKind:"resource",resource,resourceType:el.localName});
      }
    },{capture:true,signal:controller.signal});
    window.addEventListener("unhandledrejection", () => emit({errorKind:"script"}),{signal:controller.signal});
  }
  return true;
}
function stopCapture() { globalThis.__getFailedCapture?.abort(); }
const active = async () => (await chrome.tabs.query({currentWindow:true, active:true}))[0];
async function badge(tabId, enabled) {
  try {
    await chrome.action.setBadgeBackgroundColor({tabId, color:"#cc2f34"});
    await chrome.action.setBadgeText({tabId, text:enabled ? "REC" : ""});
  } catch {}
}
async function finish(record, reason = "") {
  const stopped = {...record, active:false, stoppedAt:Date.now(), reason};
  await set(stopped);
  await badge(record.tabId, false);
  return stopped;
}
function append(record, event) {
  const events = record.events.length < MAX ? [...record.events, {...event, at:Date.now()}] : record.events;
  return set({...record, events, truncated: record.events.length >= MAX});
}
async function command(message, sender) {
  const record = await get();
  if (message.type === "step") {
    const source = httpUrl(sender.url);
    if (!record?.active || sender.tab?.id !== record.tabId || sender.frameId !== 0 ||
        source?.origin !== record.origin || (record.demo && !isFixture(source)) || message.nonce !== record.nonce) return false;
    const label = cleanLabel(message.label);
    const page = safeRoute(source.href,record.origin);
    const resource = typeof message.resource==="string" && message.resource.startsWith("/") ?
      safeRoute(message.resource,record.origin) : "";
    const resourceType = ["img","script","link","video","audio","fetch","xmlhttprequest","css","font"].includes(message.resourceType) ? message.resourceType : "";
    const previousClick = record.events.findLast(e=>e.kind==="click" && e.page===page && Date.now()-e.at<6000);
    if (!record.demo && message.errorKind === "http" && Number.isInteger(message.status) && message.status >= 400 && message.status <= 599) {
      await append(record,{kind:"status",status:message.status,page,resource,resourceType,afterStep:previousClick?.at});
      return true;
    }
    if (!record.demo && ["script","resource"].includes(message.errorKind)) {
      await append(record,{kind:message.errorKind,page,resource,resourceType,afterStep:previousClick?.at});
      return true;
    }
    if (label && (record.demo || clickKinds.has(label))) {
      await append(record,{kind:"click",label,page,name:record.demo?"":maskLabel(message.name)});
      return true;
    }
    return false;
  }
  if (sender.url !== EXTENSION_POPUP || !MESSAGE_NAMES.has(message.type)) throw Error("Команда недоступна.");
  if (message.type === "status") {
    const tab = await active();
    const url = httpUrl(tab?.url);
    return {record:record??null,origin:url?.origin??null,ready:isFixture(url),manualReady:Boolean(url && tab?.id!=null),sameTab:tab?.id===record?.tabId,
      hasSnapshot:Boolean(record?.hasSnapshot), shot:record && !record.active && record.hasSnapshot ? (await chrome.storage.session.get(SHOT))[SHOT] : null,
      steps:record?.demo && !record.active ? [...new Set(record.events.filter(e=>e.kind==="click" && Object.hasOwn(fixtureSteps,e.label)).map(e=>e.label))] : [],
      autoRunning,auto:(await chrome.storage.session.get(AUTO_KEY))[AUTO_KEY]??null};
  }
  if (message.type === "ai-status") {
    const result=(await chrome.storage.session.get(AI_KEY))[AI_KEY];
    if(!record || record.active || result?.nonce!==record.nonce) return null;
    if(result.state==="pending" && Date.now()-result.at>63000) return {state:"error",message:"Ответ не пришёл. Обычный отчёт сохранён."};
    return result;
  }
  if (message.type === "ai-start") {
    if(!record || record.active || !record.events.length) throw Error("Сначала запиши и останови проверку.");
    if(!await chrome.permissions.contains({origins:[GF_AI.privateHost]})) throw Error("Сначала разреши личное подключение.");
    const previous=(await chrome.storage.session.get(AI_KEY))[AI_KEY];
    if(previous?.nonce===record.nonce && previous.state==="pending" && Date.now()-previous.at<63000) return previous;
    const notes=message.useNotes===true ? {expected:cleanText(message.expected),actual:cleanText(message.actual)} : null;
    const body=GF_AI.redactedReport(record,notes,message.useContext===true);
    const task={nonce:record.nonce,run:crypto.randomUUID(),at:Date.now(),state:"pending"};
    await chrome.storage.session.set({[AI_KEY]:task});
    void (async()=>{
      let result;
      try {
        const response=await fetch(GF_AI.privateEndpoint,{method:"POST",headers:{"Content-Type":"application/json"},body,
          credentials:"omit",redirect:"error",signal:AbortSignal.timeout(60000)});
        if(!response.ok) throw Error(response.status===429?"Достигнут лимит запросов. Обычный отчёт сохранён.":"ИИ не смог подготовить объяснение. Обычный отчёт сохранён.");
        result={state:"ready",text:GF_AI.output(await response.json())};
      }catch(error){
        result={state:"error",message:error.name==="TimeoutError"?"ИИ долго отвечает. Обычный отчёт сохранён.":
          error instanceof TypeError?"Личное подключение не активно. Обычный отчёт сохранён.":error.message};
      }
      await serial(async()=>{
        const latest=(await chrome.storage.session.get(AI_KEY))[AI_KEY];
        if(latest?.run===task.run) await chrome.storage.session.set({[AI_KEY]:{...task,...result}});
      });
    })().catch(console.error);
    return task;
  }
  if (message.type === "autorun" || message.type === "replay") {
    if (record?.active || autoRunning) throw Error("Сначала дождись завершения текущей проверки или записи.");
    const tab = await active();
    const url = httpUrl(tab?.url);
    if (!isFixture(url) || tab?.id == null) throw Error("Открой стенд LENS, чтобы запустить проверку.");
    const replay = message.type === "replay";
    const steps = replay && record?.demo && !record.active ?
      [...new Set(record.events.filter(e=>e.kind==="click" && Object.hasOwn(fixtureSteps,e.label)).map(e=>fixtureSteps[e.label]))] : null;
    if (replay && !steps?.length) throw Error("Нет записанных шагов, поддерживаемых на стенде.");
    autoRunning = true;
    const capture = {tabId:tab.id, status:null};
    autoCapture = capture;
    void (async () => {
      let result;
      try {
        const [injected] = await chrome.scripting.executeScript({target:{tabId:tab.id}, func:checkPortfolio, args:[DEMO_ORIGIN,steps]});
        if (!Array.isArray(injected?.result)) throw Error("Не удалось проверить эту вкладку. Открой учебный стенд заново.");
        const cases = injected.result;
        if (capture.status != null) {
          const scope = cases.find(item => item.title === "Загрузка SCOPE");
          if (scope) {
            scope.evidence = "GET /fixtures/scope-case.json → HTTP " + capture.status;
            if (capture.status >= 400) scope.state = "fail";
          }
        }
        result = {checkedAt:Date.now(), page:DEMO_ORIGIN + "/qa", cases, replay};
      } catch {
        result = {checkedAt:Date.now(), error:"Проверка прервалась. Оставь вкладку стенда открытой и попробуй снова."};
      }
      try { await chrome.storage.session.set({[AUTO_KEY]:result}); }
      finally { autoCapture = null; autoRunning = false; }
    })().catch(console.error);
    return true;
  }
  if (message.type === "start") {
    if (autoRunning) throw Error("Сначала дождись окончания автопрогона.");
    if (record?.active) throw Error("Сначала останови текущую запись.");
    if (record) throw Error("Сначала очисти предыдущий черновик.");
    const tab = await active();
    const url = httpUrl(tab?.url);
    if (!url || tab?.id == null) throw Error("Открой обычную веб-страницу и нажми значок GET FAILED.");
    const demo = isFixture(url);
    const nonce = crypto.randomUUID();
    let result;
    try {
      [result] = await chrome.scripting.executeScript({target:{tabId:tab.id}, func:startCapture, args:[nonce,url.origin,demo]});
    } catch { throw Error("Chrome не предоставил доступ. Открой расширение на вкладке портфолио."); }
    if (!result?.result) throw Error("Не удалось начать запись в этой вкладке.");
    const next = {tabId:tab.id, origin:url.origin, path:safeRoute(url.href,url.origin), demo, nonce, active:true, startedAt:Date.now(), events:[], expected:"", actual:""};
    await set(next);
    await badge(tab.id, true);
    return next;
  }
  if (message.type === "snapshot" && record?.active && !record.rearming) {
    const tab = await active();
    if (tab?.id !== record.tabId || httpUrl(tab.url)?.origin !== record.origin) throw Error("Вернись на записываемую вкладку.");
    const snapshot = await chrome.tabs.captureVisibleTab(tab.windowId,{format:"jpeg",quality:42});
    const after = await active();
    if (after?.id !== tab.id || after.url !== tab.url || !snapshot.startsWith("data:image/jpeg;base64,") || snapshot.length>1600000) throw Error("Снимок не сохранён. Проверь вкладку.");
    await chrome.storage.session.set({[SHOT]:snapshot});
    await set({...record,hasSnapshot:true});
    return true;
  }
  if (message.type === "remove-snapshot" && record && !record.active) {
    await chrome.storage.session.remove(SHOT);
    await set({...record,hasSnapshot:false});
    return true;
  }
  if (message.type === "stop" && record?.active) {
    const stopped = await finish(record);
    try { await chrome.scripting.executeScript({target:{tabId:record.tabId},func:stopCapture}); } catch {}
    return stopped;
  }
  if (message.type === "reset" && record && !record.active) {
    await chrome.storage.session.remove(KEY);
    await chrome.storage.session.remove(SHOT);
    await chrome.storage.session.remove(AI_KEY);
    return true;
  }
  if (message.type === "draft" && record && !record.active) {
    await set({...record, expected:cleanText(message.expected), actual:cleanText(message.actual)});
    return true;
  }
  throw Error("Эта команда сейчас недоступна.");
}
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (!msg || typeof msg.type !== "string") return false;
  serial(() => command(msg,sender)).then(data => reply({ok:true,data}), error => reply({ok:false,error:error.message}));
  return true;
});
chrome.webRequest.onCompleted.addListener(details => {
  if (details.tabId < 0 || details.frameId !== 0) return;
  if (autoCapture && details.tabId === autoCapture.tabId && details.initiator === DEMO_ORIGIN &&
      details.url === DEMO_ORIGIN + "/fixtures/scope-case.json") autoCapture.status = details.statusCode;
  if (details.statusCode < 400 || details.statusCode > 599) return;
  const url = httpUrl(details.url);
  // Only test evidence from the owned fixture namespace can enter a report.
  if (!url || !/^\/fixtures\/[A-Za-z0-9._/-]{1,140}$/.test(url.pathname)) return;
  void serial(async () => {
    const record = await get();
    if (record?.active && record.demo && details.tabId === record.tabId &&
        url.origin === record.origin && details.initiator === record.origin) {
      const method = /^[A-Z]{1,12}$/.test(details.method) ? details.method : "HTTP";
      const previousClick=record.events.findLast(e=>e.kind==="click" && Date.now()-e.at<6000);
      await append(record,{kind:"http",method,path:url.pathname,resource:safeRoute(url.href,record.origin),page:record.path,status:details.statusCode,afterStep:previousClick?.at});
    }
  }).catch(console.error);
}, {urls:[DEMO_ORIGIN+"/fixtures/*"]});
chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  if (!change.url && !["loading","complete"].includes(change.status)) return;
  void serial(async () => {
    const record = await get();
    if (!record?.active || record.tabId !== tabId) return;
    if (change.url && (httpUrl(change.url)?.origin !== record.origin || (record.demo && !isFixture(httpUrl(change.url))))) {
      await finish(record, "Открыт другой сайт или выход со стенда. Черновик сохранён.");
      return;
    }
    if (record.demo) {
      if (change.status === "loading") await finish(record, "Страница стенда обновилась. Запись остановлена, черновик сохранён.");
      return;
    }
    // A same-document anchor update needs no new script. Same-origin document
    // loads resume once Chrome has committed the new authorized document.
    if (change.status === "loading") {
      if (!record.rearming) {
        const next = httpUrl(change.url || tab?.pendingUrl || tab?.url);
        const events = record.events.length < MAX ? [...record.events,{kind:"navigation",page:next?.origin===record.origin ? safeRoute(next.href,record.origin) : "",at:Date.now()}] : record.events;
        await set({...record,rearming:true,events,truncated:record.events.length>=MAX});
      }
      return;
    }
    if (change.status !== "complete" || !record.rearming) return;
    const url = httpUrl(tab?.url);
    if (url?.origin !== record.origin) {
      await finish(record, "Доступ к новой странице не подтверждён. Черновик сохранён.");
      return;
    }
    try {
      const [injected] = await chrome.scripting.executeScript({target:{tabId},func:startCapture,args:[record.nonce,record.origin,false]});
      if(!injected?.result) throw Error("not armed");
      await set({...record,rearming:false});
    } catch { await finish(record,"Chrome не дал доступ к новой странице. Черновик сохранён."); }
  }).catch(console.error);
});
chrome.tabs.onRemoved.addListener(tabId => {
  void serial(async () => {
    const record = await get();
    if (record?.active && record.tabId === tabId) await finish(record, "Вкладка закрыта. Запись остановлена.");
  }).catch(console.error);
});
