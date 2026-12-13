'use strict';

/* Core helpers, API client, i18n, splash, theme/color popovers, and log dialog */
const dhToken = new URLSearchParams(location.search).get('t');
const byId = sel => document.querySelector(sel);
const byAll = sel => Array.from(document.querySelectorAll(sel));

window.dhPrefs = {
  idioma: 'pt-BR',
  tema: 'noite',
  cor: '#3fbf86',
  densidade: '16px',
  largura: '880px',
  ordem: 'alterado',
  dir: 'desc',
  fundoEstilo: 'ondas',
  fundoIntensidade: '0.75',
  cardOpacidade: '0.86',
  historicoCores: []
};

let topBarHex = '#08090b';
let toastTimer;

window.isSplashActive = function isSplashActive() {
  const splash = byId('#splashOverlay');
  return Boolean(splash && !splash.classList.contains('done'));
};

(function initSplash() {
  const splash = byId('#splashOverlay');
  if (!splash) {
    document.body.classList.remove('splash-locked');
    return;
  }

  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const duration = reduced ? 150 : 3000;
  let timer = null;

  const finishSplash = () => {
    if (splash.classList.contains('done')) return;
    clearTimeout(timer);
    splash.classList.add('done');
    document.body.classList.remove('splash-locked');
    window.removeEventListener('keydown', onKeySkip, true);
    window.removeEventListener('pointerdown', onPointerSkip, true);
  };

  const onKeySkip = ev => {
    ev.preventDefault();
    ev.stopPropagation();
    finishSplash();
  };

  const onPointerSkip = ev => {
    ev.preventDefault();
    ev.stopPropagation();
    finishSplash();
  };

  window.addEventListener('keydown', onKeySkip, true);
  window.addEventListener('pointerdown', onPointerSkip, true);
  splash.addEventListener('animationend', ev => {
    if (ev.target === splash) finishSplash();
  }, { once: true });
  timer = setTimeout(finishSplash, duration + 60);
})();

function getDict() {
  const all = window.DESKHITZ_LOCALES || window.FL_HUB_LOCALES || {};
  return all[window.dhPrefs.idioma] || all['pt-BR'] || {};
}

window.dhT = function dhT(key, params = {}) {
  const dict = getDict();
  let str = dict[key] !== undefined ? dict[key] : key;
  for (const [k, v] of Object.entries(params)) {
    str = str.replaceAll(`{${k}}`, String(v ?? ''));
  }
  return str;
};

window.dhEscape = function dhEscape(val) {
  return String(val ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[ch]));
};

window.dhHexToRgb = function dhHexToRgb(hex) {
  const clean = String(hex || '').replace('#', '').trim();
  if (clean.length !== 6 || Number.isNaN(parseInt(clean, 16))) return '63,191,134';
  const num = parseInt(clean, 16);
  return `${(num >> 16) & 255},${(num >> 8) & 255},${num & 255}`;
};

function isValidHex(val) {
  return /^#[0-9a-fA-F]{6}$/.test(String(val || '').trim());
}

function normHex(val) {
  return String(val || '').trim().toLowerCase();
}

function contrastText(hex) {
  if (!isValidHex(hex)) return '#ffffff';
  const c = hex.slice(1);
  const r = parseInt(c.slice(0, 2), 16);
  const g = parseInt(c.slice(2, 4), 16);
  const b = parseInt(c.slice(4, 6), 16);
  return (r * 299 + g * 587 + b * 114) / 1000 > 150 ? '#111820' : '#ffffff';
}

window.dhToast = function dhToast(msg) {
  const el = byId('#aviso');
  if (!el) return;
  el.textContent = msg;
  el.className = 'on';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.className = '';
  }, 5000);
};

window.dhLogClient = function dhLogClient(msg) {
  return fetch(`/api/erro?t=${dhToken}`, {
    method: 'POST',
    body: JSON.stringify({ m: msg })
  });
};

onerror = (msg, _url, line) => {
  window.dhLogClient(`${msg} (line ${line})`).catch(() => {});
};

onunhandledrejection = ev => {
  window.dhLogClient(String(ev.reason)).catch(() => {});
};

window.dhApi = async function dhApi(route, payload = {}, silent = false) {
  const slowNotice = silent
    ? null
    : setTimeout(() => window.dhToast(window.dhT('toastWaitingDialog')), 8000);

  try {
    const res = await fetch(`/api/${route}?t=${dhToken}`, {
      method: 'POST',
      body: JSON.stringify(payload)
    });
    if (!res.ok) throw new Error(await res.text());
    return await res.json();
  } catch (err) {
    const detail = err instanceof TypeError
      ? window.dhT('toastServerUnreachable')
      : err.message;
    if (!silent) window.dhToast(window.dhT('toastApiError', { detail }));
    window.dhLogClient(`ERRO em ${route}: ${detail}`).catch(() => {});
    throw err;
  } finally {
    if (slowNotice) clearTimeout(slowNotice);
  }
};

window.dhSetLoading = function dhSetLoading(show, msgKey = 'loadingUpdating') {
  const overlay = byId('#loadingOverlay');
  if (!overlay) return;
  if (show) {
    byId('#loadingTexto').textContent = getDict()[msgKey] ? window.dhT(msgKey) : msgKey;
    overlay.classList.add('on');
  } else {
    overlay.classList.remove('on');
  }
};

window.dhApplyLocale = function dhApplyLocale() {
  document.documentElement.lang = window.dhPrefs.idioma === 'en' ? 'en' : 'pt-BR';
  byAll('[data-i18n]').forEach(el => { el.textContent = window.dhT(el.dataset.i18n); });
  byAll('[data-i18n-placeholder]').forEach(el => { el.placeholder = window.dhT(el.dataset.i18nPlaceholder); });
  byAll('[data-i18n-aria]').forEach(el => { el.setAttribute('aria-label', window.dhT(el.dataset.i18nAria)); });
  byAll('[data-i18n-title]').forEach(el => { el.title = window.dhT(el.dataset.i18nTitle); });
  if (typeof window.dhRefreshFlLabel === 'function') window.dhRefreshFlLabel();
};

function syncDimensionsField() {
  const box = byId('#boxDimensoes');
  const modeSel = byId('#janelaModo');
  if (box && modeSel) box.classList.toggle('oculto', modeSel.value !== 'personalizada');
}

function renderColorList(target) {
  const wrap = target === 'Barra' ? byId('#recentesBarra') : byId('#recentesDestaque');
  if (!wrap) return;
  wrap.innerHTML = '';
  const list = Array.isArray(window.dhPrefs.historicoCores)
    ? window.dhPrefs.historicoCores.filter(isValidHex).slice(0, 5)
    : [];

  if (!list.length) {
    wrap.innerHTML = `<span class="sem-cores">${window.dhEscape(window.dhT('noRecentColors'))}</span>`;
    return;
  }

  list.forEach(hex => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.style.background = hex;
    btn.title = hex.toUpperCase();
    btn.setAttribute('aria-label', hex);
    btn.addEventListener('click', () => applyColorValue(target, hex));
    wrap.appendChild(btn);
  });
}

function refreshColorTriggers() {
  const barBtn = byId('#bBarraCor');
  const accBtn = byId('#bDestaque');
  if (!barBtn || !accBtn) return;

  barBtn.style.background = topBarHex;
  barBtn.style.color = contrastText(topBarHex);
  accBtn.style.background = window.dhPrefs.cor;
  accBtn.style.color = contrastText(window.dhPrefs.cor);

  byId('#pickerBarra').value = isValidHex(topBarHex) ? topBarHex : '#08090b';
  byId('#hexBarra').value = topBarHex.toUpperCase();
  byId('#pickerDestaque').value = isValidHex(window.dhPrefs.cor) ? window.dhPrefs.cor : '#3fbf86';
  byId('#hexDestaque').value = window.dhPrefs.cor.toUpperCase();

  renderColorList('Barra');
  renderColorList('Destaque');
}

window.dhApplyTheme = function dhApplyTheme() {
  const root = document.documentElement;
  const prefs = window.dhPrefs;
  root.dataset.tema = prefs.tema;
  root.style.setProperty('--acc', prefs.cor);
  root.style.setProperty('--acc-rgb', window.dhHexToRgb(prefs.cor));
  root.style.setProperty('--barra-cor', topBarHex);
  root.style.setProperty('--pad', prefs.densidade);
  root.style.setProperty('--larg', prefs.largura);
  root.style.setProperty('--bg-op', String(prefs.cardOpacidade ?? '0.86'));
  root.style.setProperty('--bg-fx', prefs.fundoEstilo === 'nenhum' ? '0' : String(prefs.fundoIntensidade ?? '0.75'));

  byAll('[data-k]').forEach(ctrl => {
    if (prefs[ctrl.dataset.k] !== undefined) ctrl.value = prefs[ctrl.dataset.k];
  });

  const dirBtn = byId('#bDir');
  if (dirBtn) dirBtn.textContent = prefs.dir === 'asc' ? window.dhT('dirAscending') : window.dhT('dirDescending');

  if (typeof window.dhSyncFolderVisibility === 'function') window.dhSyncFolderVisibility();
  syncDimensionsField();
  refreshColorTriggers();
};

window.dhSetTopBarHex = function dhSetTopBarHex(hex) {
  topBarHex = isValidHex(hex) ? normHex(hex) : '#08090b';
};

function pushRecentHex(hex) {
  const normalized = normHex(hex);
  if (!isValidHex(normalized)) return;
  const prev = Array.isArray(window.dhPrefs.historicoCores) ? window.dhPrefs.historicoCores : [];
  window.dhPrefs.historicoCores = [normalized]
    .concat(prev.filter(item => normHex(item) !== normalized && isValidHex(item)))
    .slice(0, 5);
}

async function applyColorValue(target, rawHex) {
  const hex = normHex(rawHex);
  if (!isValidHex(hex)) {
    window.dhToast(window.dhT('toastInvalidHex'));
    return;
  }
  pushRecentHex(hex);
  if (target === 'Barra') {
    topBarHex = hex;
    window.dhApplyTheme();
    try {
      await window.dhApi('config', { k: 'barraCor', v: topBarHex });
      await window.dhApi('config', { k: 'ui', v: JSON.stringify(window.dhPrefs) });
      window.dhToast(window.dhT('toastBarColorUpdated'));
    } catch (_err) {}
  } else {
    window.dhPrefs.cor = hex;
    window.dhApplyTheme();
    try {
      await window.dhApi('config', { k: 'ui', v: JSON.stringify(window.dhPrefs) });
      window.dhToast(window.dhT('toastAccentColorUpdated'));
    } catch (_err) {}
  }
}

window.dhClosePopovers = function dhClosePopovers() {
  const pBar = byId('#popBarra');
  const pAcc = byId('#popDestaque');
  if (pBar) pBar.hidden = true;
  if (pAcc) pAcc.hidden = true;
};

function bindColorPopover(target) {
  const suffix = target === 'Barra' ? 'Barra' : 'Destaque';
  const trigger = byId(target === 'Barra' ? '#bBarraCor' : '#bDestaque');
  const pop = byId('#pop' + suffix);
  const picker = byId('#picker' + suffix);
  const hexInput = byId('#hex' + suffix);
  const resetBtn = byId('#reset' + suffix);
  const closeBtn = byId('#fechar' + suffix);
  if (!trigger || !pop || !picker || !hexInput || !resetBtn || !closeBtn) return;

  trigger.addEventListener('click', ev => {
    ev.stopPropagation();
    const openNext = pop.hidden;
    window.dhClosePopovers();
    pop.hidden = !openNext;
  });
  picker.addEventListener('change', () => applyColorValue(target, picker.value));
  hexInput.addEventListener('keydown', ev => {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      applyColorValue(target, hexInput.value);
    }
  });
  hexInput.addEventListener('change', () => applyColorValue(target, hexInput.value));
  resetBtn.addEventListener('click', () => applyColorValue(
    target,
    target === 'Barra' ? (window.dhPrefs.tema === 'claro' ? '#f4f6f9' : '#08090b') : '#3fbf86'
  ));
  closeBtn.addEventListener('click', window.dhClosePopovers);
}

bindColorPopover('Barra');
bindColorPopover('Destaque');

document.addEventListener('click', ev => {
  if (!ev.target.closest('.color-field')) window.dhClosePopovers();
});

async function refreshLogBox() {
  const area = byId('#texto');
  if (!area) return;
  area.value = await window.dhApi('lerlog');
  area.scrollTop = area.scrollHeight;
}

byId('#bLog').addEventListener('click', async () => {
  byId('#diario').showModal();
  await refreshLogBox();
});
byId('#bPastaLogs').addEventListener('click', async () => {
  window.dhToast(window.dhT('toastOpeningFolder'));
  await window.dhApi('pastalogs');
});
byId('#lAtualizar').addEventListener('click', refreshLogBox);
byId('#lNotas').addEventListener('click', () => window.dhApi('log'));
byId('#lPastaLogs').addEventListener('click', async () => {
  window.dhToast(window.dhT('toastOpeningFolder'));
  await window.dhApi('pastalogs');
});
byId('#lPasta').addEventListener('click', () => window.dhApi('pastaapp'));
byId('#lFechar').addEventListener('click', () => byId('#diario').close());
byId('#lCopiar').addEventListener('click', async () => {
  const area = byId('#texto');
  try {
    await navigator.clipboard.writeText(area.value);
  } catch (_err) {
    area.select();
    document.execCommand('copy');
  }
  byId('#lCopiar').textContent = window.dhT('btnCopied');
  setTimeout(() => { byId('#lCopiar').textContent = window.dhT('btnCopyAll'); }, 2000);
});

byId('#bTopo').addEventListener('click', () => {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  window.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' });
});
byId('#bConfig').addEventListener('click', () => byId('#config').classList.toggle('on'));

const triggerExit = () => {
  byAll('#bSair, #bNavSair').forEach(btn => {
    btn.disabled = true;
    btn.textContent = window.dhT('btnExiting');
  });
  fetch(`/api/sair?t=${dhToken}`, { method: 'POST', body: '{}' }).catch(() => {});
};

byId('#bSair').addEventListener('click', triggerExit);
byId('#bNavSair').addEventListener('click', triggerExit);

addEventListener('click', ev => {
  const btn = ev.target.closest('button');
  if (btn) window.dhLogClient('clique em "' + (btn.title || btn.textContent.trim()) + '"').catch(() => {});
}, true);

addEventListener('change', ev => {
  window.dhLogClient(`mudou ${ev.target.dataset.k || ev.target.id || ev.target.name} para "${ev.target.value}"`).catch(() => {});
}, true);

window.dhLogClient('tela carregada, ' + navigator.userAgent).catch(() => {});

setInterval(() => {
  fetch(`/api/ping?t=${dhToken}`, { method: 'POST', body: '{}' }).catch(() => {});
}, 20000);
