async function checkPortfolio(origin, steps) {
  const page = new URL(location.href);
  if (page.origin !== origin || !/^\/(?:qa(?:\.html)?\/?|qa\/index\.html)$/.test(page.pathname) ||
      document.querySelector('meta[name="get-failed-demo"]')?.content !== 'portfolio') return null;
  const results = [];
  const visible = node => !!(node && !node.hidden && node.getClientRects().length);
  const waitUntil = async probe => {
    const until = performance.now() + 5500;
    while (performance.now() < until) {
      if (probe()) return true;
      await new Promise(resolve => setTimeout(resolve, 70));
    }
    return Boolean(probe());
  };
  const button = name => document.querySelector('button[data-case="' + name + '"]');
  const dialog = document.querySelector('#case-dialog');
  if (dialog?.open) dialog.close();
  const all = document.querySelector('button[data-filter="all"]');
  all?.click();

  const checks = {
    after: async () => {
const after = button('after');
  const afterExpected = 'Открывается окно с материалами After Hours.';
  if (!visible(after) || after.disabled) {
    results.push({title:'Открытие After Hours', state:'skip', expected:afterExpected, actual:'Кнопка недоступна на стенде.'});
  } else {
    after.click();
    const opened = Boolean(dialog?.open && dialog.querySelector('h2')?.textContent.trim() === 'After Hours');
    results.push({title:'Открытие After Hours', state:opened?'pass':'fail', expected:afterExpected,
      actual:opened?'Окно с материалами открылось.':'Окно с материалами не открылось.'});
    if (dialog?.open) dialog.close();
  }
    },
    scope: async () => {
const scope = button('scope');
  const output = document.querySelector('#scope-state');
  const scopeExpected = 'После нажатия загружается описание кейса SCOPE.';
  if (!visible(scope) || scope.disabled || !output) {
    results.push({title:'Загрузка SCOPE', state:'skip', expected:scopeExpected, actual:'Кнопка или область результата недоступна.'});
  } else {
    scope.click();
    const started = scope.disabled;
    const finished = started && await waitUntil(() => !scope.disabled);
    const message = finished ? output.textContent.trim().slice(0,200) : '';
    results.push({title:'Загрузка SCOPE', state: !started ? 'fail' : !finished ? 'skip' :
        (/не загруз|ошиб/i.test(message) || !message) ? 'fail' : 'pass',
      expected:scopeExpected, actual: !started ? 'Нажатие не запустило загрузку.' : !finished ?
        'Браузер не дождался результата.' : message || 'Описание не появилось.'});
  }
    },
    brand: async () => {
const brand = document.querySelector('button[data-filter="brand"]');
  const filterExpected = 'После нажатия «Айдентика» остаются только работы по айдентике.';
  if (!visible(brand) || brand.disabled || !document.querySelector('.project[data-type="brand"]')) {
    results.push({title:'Фильтр «Айдентика»', state:'skip', expected:filterExpected, actual:'Фильтр или его карточки недоступны.'});
  } else {
    brand.click();
    const shown = [...document.querySelectorAll('.project[data-type]')].filter(visible);
    const unrelated = shown.filter(el => el.dataset.type !== 'brand');
    const names = unrelated.map(el => el.querySelector('h3')?.textContent.trim()).filter(Boolean).join(', ');
    const ok = brand.getAttribute('aria-pressed') === 'true' && shown.length > 0 && !unrelated.length;
    results.push({title:'Фильтр «Айдентика»', state:ok?'pass':'fail', expected:filterExpected, actual:ok?
      'Видны только работы по айдентике.' : unrelated.length && names ?
      'Лишние карточки остались видны: ' + names + '.' : 'Фильтр не показал ожидаемые работы.'});
    all?.click();
  }
    }
  };
  for (const key of steps ?? ["after","scope","brand"]) {
    if (Object.hasOwn(checks,key)) await checks[key]();
  }
  return results;
}
