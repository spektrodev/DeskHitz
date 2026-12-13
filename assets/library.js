'use strict';

/* Project library rendering, filtering, metadata sheets, shortcuts, and sync */
let projectList = [];
let filterMode = 'todos';
let folderConfigured = false;
let flExePath = '';
let selectedProjectsFolder = '';
let resizeTimer;
let syncingData = false;
let lastSyncMs = 0;
let pendingRender = false;
let lastSignature = '';
const expandedSet = new Set();

window.dhRefreshFlLabel = function dhRefreshFlLabel() {
  const flEl = byId('#fl');
  if (flEl) flEl.textContent = flExePath || window.dhT('flNotChosen');
};

window.dhSyncFolderVisibility = function dhSyncFolderVisibility() {
  const emptyBox = byId('#semPasta');
  const libBox = byId('#areaBiblioteca');
  if (emptyBox) emptyBox.classList.toggle('on', !folderConfigured);
  if (libBox) libBox.classList.toggle('oculto', !folderConfigured);
};

function daysAgoFrom(dateStr) {
  return Math.round(
    (new Date().setHours(0, 0, 0, 0) - new Date(dateStr).setHours(0, 0, 0, 0)) / 864e5
  );
}

function groupByDate(dateStr) {
  const d = daysAgoFrom(dateStr);
  if (d <= 0) return window.dhT('groupToday');
  if (d < 7) return window.dhT('groupLast7Days');
  if (d < 30) return window.dhT('groupLast30Days');
  const loc = window.dhPrefs.idioma === 'en' ? 'en-US' : 'pt-BR';
  return new Date(dateStr).toLocaleDateString(loc, { month: 'long', year: 'numeric' });
}

function formatWhen(dateStr) {
  const d = daysAgoFrom(dateStr);
  if (d <= 0) return window.dhT('relToday');
  if (d === 1) return window.dhT('relYesterday');
  if (d < 30) return window.dhT('relDaysAgo', { days: d });
  const loc = window.dhPrefs.idioma === 'en' ? 'en-US' : 'pt-BR';
  return new Date(dateStr).toLocaleDateString(loc);
}

const projectKey = proj => (proj.ficha && proj.ficha.tom) || proj.tomAuto || '';

function fastHash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

function computeSignature(payload) {
  const items = (payload.projetos || []).map(p => [
    p.id, p.nome, p.pasta, p.alterado, p.criado, p.bpm, p.horas, p.mb,
    p.versao, p.tomAuto, p.erro, p.ficha || {}, p.plugins || [], p.samples || []
  ]);
  const raw = JSON.stringify({
    pasta: payload.pasta || '',
    fl: payload.fl || '',
    backups: payload.backups || '0',
    janelaModo: payload.janelaModo || 'maximizada',
    janelaLargura: payload.janelaLargura || '1180',
    janelaAltura: payload.janelaAltura || '760',
    minimizarBandeja: payload.minimizarBandeja || '0',
    iniciarWindows: payload.iniciarWindows || '0',
    barraCor: payload.barraCor || '#08090b',
    ui: payload.ui || '{}',
    projetos: items
  });
  return `${items.length}:${fastHash(raw)}`;
}

function isTypingField() {
  const el = document.activeElement;
  if (!el) return false;
  if (el.tagName === 'TEXTAREA') return true;
  return el.tagName === 'INPUT' && !['range', 'color', 'number'].includes(el.type);
}

async function launchBlankFl() {
  window.dhToast(window.dhT('toastOpeningNewProject'));
  flExePath = await window.dhApi('abrir', { p: '' }) || flExePath;
  window.dhRefreshFlLabel();
}

function buildNewProjectCard() {
  const esc = window.dhEscape;
  const card = document.createElement('div');
  card.className = 'card new-project-card';
  card.innerHTML = `
    <div class="linha" tabindex="0">
      <button class="play new-btn" title="novo projeto" aria-label="novo projeto" type="button">+</button>
      <span class="nome"><b>novo projeto</b></span>
      <span class="pill st">${esc(window.dhT('newProjectBadge'))}</span>
    </div>
  `;
  const row = card.firstElementChild;
  card.querySelector('.play').addEventListener('click', ev => { ev.stopPropagation(); launchBlankFl(); });
  row.addEventListener('click', launchBlankFl);
  row.addEventListener('keydown', ev => {
    if (ev.target === row && (ev.key === 'Enter' || ev.key === ' ')) {
      ev.preventDefault();
      launchBlankFl();
    }
  });
  return card;
}

function buildDetailsHtml(proj) {
  const esc = window.dhEscape;
  const ficha = proj.ficha || {};
  const loc = window.dhPrefs.idioma === 'en' ? 'en-US' : 'pt-BR';

  const fieldHtml = (name, labelKey, wideClass) => {
    const input = wideClass
      ? `<textarea name="${name}">${esc(ficha[name] || '')}</textarea>`
      : `<input name="${name}" value="${esc(ficha[name] || '')}"${name === 'tom' ? ` placeholder="${esc(proj.tomAuto || '')}"` : ''}>`;
    return `<label class="${wideClass || ''}">${esc(window.dhT(labelKey))}${input}</label>`;
  };

  const meta = [
    [window.dhT('metaCreated'), new Date(proj.criado).toLocaleDateString(loc)],
    [window.dhT('metaSize'), Number(proj.mb || 0).toFixed(2) + ' MB'],
    [window.dhT('metaFlVersion'), proj.versao || '?'],
    [window.dhT('metaWorkTime'), proj.horas ? Number(proj.horas).toFixed(1) + ' h' : '?']
  ];

  const samplesHtml = (proj.samples || []).map(s => {
    const file = s.nome.split(/[\/]/).pop();
    const miss = s.falta ? window.dhT('sampleMissing') : '';
    return `<div class="${s.falta ? 'falta' : ''}" title="${esc(s.nome)}">${esc(file)}${esc(miss)}</div>`;
  }).join('');

  return `
    <div class="acoes">
      <button class="principal" data-a="abrir" type="button">${esc(window.dhT('btnOpenInFl'))}</button>
      <button data-a="revelar" type="button">${esc(window.dhT('btnShowInFolder'))}</button>
    </div>
    ${proj.erro ? `<p class="falta">${esc(window.dhT('projectReadWarning', { error: proj.erro }))}</p>` : ''}
    <div class="grade">
      ${meta.map(m => `<div><small>${esc(m[0])}</small>${esc(m[1])}</div>`).join('')}
    </div>
    <form class="form">
      ${fieldHtml('tom', 'fieldKey')}
      ${fieldHtml('tags', 'fieldTags')}
      ${fieldHtml('presets', 'fieldPresets', 'larga')}
      ${fieldHtml('notas', 'fieldNotes', 'larga')}
      <div class="larga"><button type="submit">${esc(window.dhT('btnSaveSheet'))}</button> <small></small></div>
    </form>
    <div>
      <p>${esc(window.dhT('pluginsCount', { count: (proj.plugins || []).length }))}</p>
      <div class="tags">${(proj.plugins || []).map(pl => `<span class="pill">${esc(pl)}</span>`).join('')}</div>
    </div>
    <details>
      <summary>${esc(window.dhT('samplesCount', { count: (proj.samples || []).length }))}</summary>
      ${samplesHtml}
    </details>
  `;
}

function renderProjects() {
  if (!folderConfigured) {
    byId('#lista').innerHTML = '';
    byId('#conta').textContent = '';
    return;
  }

  const esc = window.dhEscape;
  const query = byId('#busca').value.toLowerCase();
  const sortKey = window.dhPrefs.ordem;
  const sortDir = window.dhPrefs.dir === 'asc' ? 1 : -1;
  const maxDays = +byId('#fDias').value;

  const filtered = projectList
    .filter(p => (filterMode !== 'fav' || (p.ficha && p.ficha.favorito === '1'))
      && (filterMode !== 'sem' || !['tom', 'tags', 'presets', 'notas'].some(k => p.ficha && p.ficha[k]))
      && (!maxDays || daysAgoFrom(p.alterado) <= maxDays)
      && [p.nome, p.pasta, projectKey(p), p.ficha && p.ficha.tags, ...(p.plugins || [])]
        .join(' ')
        .toLowerCase()
        .includes(query))
    .sort((a, b) => {
      const va = a[sortKey];
      const vb = b[sortKey];
      if (va == null || vb == null) return (va == null) - (vb == null);
      return sortDir * (typeof va === 'string' ? va.localeCompare(vb) : va - vb);
    });

  byId('#conta').textContent = window.dhT('filteredCount', { visible: filtered.length, total: projectList.length });

  const listEl = byId('#lista');
  listEl.innerHTML = '';
  listEl.appendChild(buildNewProjectCard());

  if (!filtered.length) {
    listEl.insertAdjacentHTML('beforeend', `<div id="vazio">${esc(window.dhT('emptyFilterResult'))}</div>`);
    return;
  }

  let groupName = '';
  for (const proj of filtered) {
    if ((sortKey === 'alterado' || sortKey === 'criado') && groupByDate(proj[sortKey]) !== groupName) {
      groupName = groupByDate(proj[sortKey]);
      listEl.insertAdjacentHTML('beforeend', `<h2>${esc(groupName)}</h2>`);
    }

    const card = document.createElement('div');
    card.className = 'card';
    const prefix = proj.pasta && proj.pasta !== proj.nome ? proj.pasta + ' · ' : '';
    const whenText = sortKey === 'criado'
      ? window.dhT('cardCreatedPrefix', { when: formatWhen(proj.criado) })
      : window.dhT('cardModifiedPrefix', { when: formatWhen(proj.alterado) });
    const keyText = projectKey(proj);
    const isFav = proj.ficha && proj.ficha.favorito === '1';

    card.innerHTML = `
      <div class="linha" tabindex="0">
        <button class="play" title="${esc(window.dhT('btnOpenInFlTitle'))}" aria-label="${esc(window.dhT('btnOpenInFlTitle'))}" type="button">&gt;</button>
        <button class="estrela ${isFav ? 'on' : ''}" title="${esc(window.dhT('btnFavoriteTitle'))}" type="button">*</button>
        <span class="nome">
          <b>${esc(proj.nome)}</b>
          <small>${esc(prefix + whenText)}</small>
        </span>
        ${keyText ? `<span class="pill">${esc(keyText)}</span>` : ''}
        ${proj.bpm ? `<span class="pill">${Number(proj.bpm).toFixed(2)} BPM</span>` : ''}
        <button class="pasta-btn" title="${esc(window.dhT('btnOpenProjectFolderTitle'))}" aria-label="${esc(window.dhT('btnOpenProjectFolderTitle'))}" type="button">${esc(window.dhT('btnShowInFolder'))}</button>
        <span class="seta">&gt;</span>
      </div>
      <div class="corpo"></div>
    `;

    const row = card.firstElementChild;
    const body = card.lastElementChild;
    const starBtn = card.querySelector('.estrela');
    const folderBtn = card.querySelector('.pasta-btn');

    const openProj = async () => {
      window.dhToast(window.dhT('toastOpeningProject', { name: proj.nome }));
      flExePath = await window.dhApi('abrir', { p: proj.id }) || flExePath;
      window.dhRefreshFlLabel();
    };

    const revealProj = () => {
      window.dhToast(window.dhT('toastOpeningFolder'));
      window.dhApi('revelar', { p: proj.id });
    };

    const setExpanded = open => {
      card.classList.toggle('aberto', open);
      if (open) expandedSet.add(proj.id);
      else expandedSet.delete(proj.id);
      if (open && !body.innerHTML) body.innerHTML = buildDetailsHtml(proj);
    };

    card.querySelector('.play').addEventListener('click', ev => { ev.stopPropagation(); openProj(); });
    folderBtn.addEventListener('dblclick', ev => ev.stopPropagation());
    folderBtn.addEventListener('click', ev => { ev.stopPropagation(); revealProj(); });
    row.addEventListener('click', () => setExpanded(!card.classList.contains('aberto')));
    row.addEventListener('dblclick', openProj);
    row.addEventListener('keydown', ev => {
      if (ev.target === row && ev.key === 'Enter') openProj();
      if (ev.target === row && ev.key === ' ') { ev.preventDefault(); row.click(); }
    });

    starBtn.addEventListener('dblclick', ev => ev.stopPropagation());
    starBtn.addEventListener('click', async ev => {
      ev.stopPropagation();
      proj.ficha = await window.dhApi('ficha', {
        p: proj.id,
        ficha: { favorito: proj.ficha && proj.ficha.favorito === '1' ? '' : '1' }
      });
      starBtn.classList.toggle('on');
    });

    body.addEventListener('click', ev => {
      const act = ev.target.dataset.a;
      if (act === 'abrir') openProj();
      else if (act === 'revelar') revealProj();
      else if (act) window.dhApi(act, { p: proj.id });
    });

    body.addEventListener('submit', async ev => {
      if (!ev.target.classList.contains('form')) return;
      ev.preventDefault();
      proj.ficha = await window.dhApi('ficha', {
        p: proj.id,
        ficha: Object.fromEntries(new FormData(ev.target))
      });
      renderProjects();
    });

    if (expandedSet.has(proj.id)) setExpanded(true);
    listEl.appendChild(card);
  }
}

async function syncLibrary(route = 'dados', opts = {}) {
  const silent = Boolean(opts.silent);
  const resumed = Boolean(opts.resumed);
  if (syncingData) return;
  syncingData = true;

  if (!silent && route === 'atualizar') window.dhSetLoading(true, 'loadingLibrary');

  let data;
  try {
    data = await window.dhApi(route, {}, silent);
  } catch (_err) {
    window.dhSetLoading(false);
    syncingData = false;
    return;
  }

  const nextSig = computeSignature(data);
  const changed = nextSig !== lastSignature;
  if (resumed && !changed) {
    lastSyncMs = Date.now();
    syncingData = false;
    return;
  }

  if (resumed && changed) {
    window.dhSetLoading(true, 'loadingApplying');
    await new Promise(r => setTimeout(r, 40));
  }

  lastSyncMs = Date.now();
  lastSignature = nextSig;

  try {
    Object.assign(window.dhPrefs, JSON.parse(data.ui || '{}'));
  } catch (err) {
    window.dhLogClient('Configuração visual inválida: ' + err.message).catch(() => {});
  }

  if (!['pt-BR', 'en'].includes(window.dhPrefs.idioma)) window.dhPrefs.idioma = 'pt-BR';
  if (!Array.isArray(window.dhPrefs.historicoCores)) window.dhPrefs.historicoCores = [];
  window.dhPrefs.historicoCores = window.dhPrefs.historicoCores
    .filter(h => /^#[0-9a-fA-F]{6}$/.test(String(h || '').trim()))
    .map(h => String(h).trim().toLowerCase())
    .slice(0, 5);
  if (!/^#[0-9a-fA-F]{6}$/.test(String(window.dhPrefs.cor || '').trim())) window.dhPrefs.cor = '#3fbf86';

  byId('#backups').value = data.backups || '0';
  byId('#janelaModo').value = data.janelaModo || 'maximizada';
  byId('#janelaLargura').value = data.janelaLargura || '1180';
  byId('#janelaAltura').value = data.janelaAltura || '760';
  byId('#minimizarBandeja').value = data.minimizarBandeja || '0';
  byId('#iniciarWindows').value = data.iniciarWindows || '0';
  window.dhSetTopBarHex(data.barraCor || '#08090b');

  if (!['alterado', 'criado', 'nome', 'bpm', 'horas', 'mb'].includes(window.dhPrefs.ordem)) {
    window.dhPrefs.ordem = 'alterado';
  }

  const hadFolder = folderConfigured;
  const incomingFolder = (data.pasta ?? data.pastaProjetos ?? '').toString().trim();
  const receivedList = Array.isArray(data.projetos);

  if (receivedList) projectList = data.projetos;
  else if (route !== 'atualizar') projectList = [];

  folderConfigured = incomingFolder ? true : (route === 'atualizar' && hadFolder && !receivedList);
  selectedProjectsFolder = incomingFolder || (folderConfigured ? data.pasta : '');
  flExePath = data.fl || '';

  window.dhApplyLocale();
  window.dhApplyTheme();

  if (silent && isTypingField()) {
    pendingRender = true;
  } else {
    pendingRender = false;
    renderProjects();
  }

  window.dhSetLoading(false);
  syncingData = false;
  if (!silent && route === 'atualizar') window.dhToast(window.dhT('toastLibraryUpdated'));
}

function updatePref(key, value) {
  window.dhPrefs[key] = value;
  if (key === 'idioma') window.dhApplyLocale();
  window.dhApplyTheme();
  if (key === 'ordem' || key === 'dir' || key === 'idioma') {
    if (key === 'idioma') byAll('.card .corpo').forEach(c => { c.innerHTML = ''; });
    renderProjects();
  }
  window.dhApi('config', { k: 'ui', v: JSON.stringify(window.dhPrefs) }).catch(() => {});
}

function mirrorSearch(val, src) {
  const s1 = byId('#busca');
  const s2 = byId('#buscaNav');
  if (s1 && src !== s1 && s1.value !== val) s1.value = val;
  if (s2 && src !== s2 && s2.value !== val) s2.value = val;
}

function updateNavbarPosition() {
  const nav = byId('#navbar');
  const head = byId('#topoHeader');
  if (!nav || !head) return;
  const limit = head.offsetHeight + 12;
  const active = nav.classList.contains('on');
  if (!active && window.scrollY > limit) nav.classList.add('on');
  else if (active && window.scrollY < limit - 20) nav.classList.remove('on');
}

addEventListener('scroll', updateNavbarPosition, { passive: true });
addEventListener('resize', updateNavbarPosition, { passive: true });

function onResumeForeground() {
  if (document.hidden || syncingData) return;
  if (Date.now() - lastSyncMs < 1500) return;
  syncLibrary('dados', { silent: true, resumed: true }).catch(() => {});
}

document.addEventListener('visibilitychange', () => { if (!document.hidden) onResumeForeground(); });
addEventListener('focus', onResumeForeground);
addEventListener('focusout', () => {
  setTimeout(() => {
    if (pendingRender && !isTypingField()) {
      pendingRender = false;
      renderProjects();
    }
  }, 50);
});

byAll('[data-k]').forEach(ctrl => {
  if (ctrl.type === 'range') {
    ctrl.addEventListener('input', () => {
      window.dhPrefs[ctrl.dataset.k] = ctrl.value;
      window.dhApplyTheme();
    });
    ctrl.addEventListener('change', () => updatePref(ctrl.dataset.k, ctrl.value));
  } else {
    ctrl.addEventListener('change', () => {
      if (ctrl.dataset.k === 'ordem') window.dhPrefs.dir = ctrl.value === 'nome' ? 'asc' : 'desc';
      updatePref(ctrl.dataset.k, ctrl.value);
    });
  }
});

byId('#bDir').addEventListener('click', () => updatePref('dir', window.dhPrefs.dir === 'asc' ? 'desc' : 'asc'));
byId('#fDias').addEventListener('change', renderProjects);
byId('#bFl').addEventListener('click', async () => {
  flExePath = await window.dhApi('fl') || flExePath;
  window.dhRefreshFlLabel();
});

byId('#backups').addEventListener('change', async ev => {
  await window.dhApi('config', { k: 'backups', v: ev.target.value });
  syncLibrary();
});

byId('#janelaModo').addEventListener('change', async ev => {
  byId('#boxDimensoes').classList.toggle('oculto', ev.target.value !== 'personalizada');
  await window.dhApi('config', { k: 'janelaModo', v: ev.target.value });
  window.dhToast(window.dhT('toastWindowModeSaved'));
});

function queueSizeSave(inputEl) {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(async () => {
    const n = parseInt(inputEl.value, 10);
    if (!Number.isNaN(n) && n >= 480) {
      await window.dhApi('config', { k: inputEl.id, v: String(n) });
      window.dhToast(window.dhT('toastWindowSizeApplied'));
    }
  }, 400);
}

byId('#janelaLargura').addEventListener('input', ev => queueSizeSave(ev.target));
byId('#janelaAltura').addEventListener('input', ev => queueSizeSave(ev.target));
byId('#janelaLargura').addEventListener('change', ev => queueSizeSave(ev.target));
byId('#janelaAltura').addEventListener('change', ev => queueSizeSave(ev.target));

byId('#minimizarBandeja').addEventListener('change', async ev => {
  await window.dhApi('config', { k: 'minimizarBandeja', v: ev.target.value });
  window.dhToast(window.dhT('toastCloseBehaviorSaved'));
});

byId('#iniciarWindows').addEventListener('change', async ev => {
  const prev = ev.target.value === '1' ? '0' : '1';
  try {
    await window.dhApi('config', { k: 'iniciarWindows', v: ev.target.value });
    window.dhToast(ev.target.value === '1' ? window.dhT('toastStartupEnabled') : window.dhT('toastStartupDisabled'));
  } catch (_err) {
    ev.target.value = prev;
  }
});

byAll('.chip').forEach(chip => {
  chip.addEventListener('click', () => {
    filterMode = chip.dataset.f;
    byAll('.chip').forEach(c => c.classList.toggle('on', c === chip));
    renderProjects();
  });
});

byId('#busca').addEventListener('input', ev => { mirrorSearch(ev.target.value, ev.target); renderProjects(); });
byId('#buscaNav').addEventListener('input', ev => { mirrorSearch(ev.target.value, ev.target); renderProjects(); });

byId('#bPasta').addEventListener('click', () => syncLibrary('pasta'));
byId('#bPastaCentro').addEventListener('click', () => syncLibrary('pasta'));
byId('#bAbrirPastaProjetos').addEventListener('click', async () => {
  if (!folderConfigured || !selectedProjectsFolder) {
    window.dhToast(window.dhT('toastNoFolderSelected'));
    return;
  }
  window.dhToast(window.dhT('toastOpeningFolder'));
  await window.dhApi('pastaprojetos', { pasta: selectedProjectsFolder });
});
byId('#bAtualizar').addEventListener('click', () => syncLibrary('atualizar'));
byId('#bNavAtualizar').addEventListener('click', () => syncLibrary('atualizar'));

document.addEventListener('keydown', ev => {
  if (typeof window.isSplashActive === 'function' && window.isSplashActive()) return;
  const k = ev.key.toLowerCase();
  const mod = ev.ctrlKey || ev.metaKey;

  if (mod && k === 'n') { ev.preventDefault(); launchBlankFl(); return; }
  if (mod && k === 'f') {
    if (!folderConfigured) return;
    ev.preventDefault();
    const target = byId('#navbar').classList.contains('on') ? byId('#buscaNav') : byId('#busca');
    if (target) { target.focus(); target.select(); }
    return;
  }
  if ((mod && k === 'r') || ev.key === 'F5') { ev.preventDefault(); syncLibrary('atualizar'); return; }
  if (ev.key === 'Escape') {
    const dlg = byId('#diario');
    if (dlg && dlg.open) { dlg.close(); return; }
    if (!byId('#popBarra').hidden || !byId('#popDestaque').hidden) { window.dhClosePopovers(); return; }
    const cfg = byId('#config');
    if (cfg.classList.contains('on')) { cfg.classList.remove('on'); return; }
    const search = byId('#busca');
    if (document.activeElement === search && search.value) { mirrorSearch('', null); renderProjects(); }
  }
});

window.dhApplyLocale();
syncLibrary();
