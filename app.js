'use strict';
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

const ICONS = ['wallet','landmark','piggy-bank','banknote','coins','hand-coins','badge-dollar-sign','circle-dollar-sign','credit-card','receipt','briefcase','trending-up','home','building-2','building','map-pin','shopping-cart','utensils','school','graduation-cap','book-open','baby','gamepad-2','plane','car','bus','zap','wifi','smartphone','heart-pulse','shield','shirt','gift','target','star'];
const CURRENCIES = ['CLP','COP','USD'];
const KINDS = {
  ingreso:{t:'Ingresos',i:'trending-up',tpl:[['Sueldo','briefcase'],['Sueldo Yesica','briefcase'],['Otros ingresos proyectados','circle-dollar-sign']]},
  gasto:{t:'Gastos',i:'receipt',tpl:[['Arriendo','home'],['Mercado','shopping-cart'],['Colegio de mi hijo','school'],['Ocio','gamepad-2'],['Plan auto','car'],['Plan casa','building-2'],['Plan lote','map-pin']]},
  deuda:{t:'Deudas',i:'credit-card',tpl:[['Deuda universidad','graduation-cap'],['Banco Colombia','landmark'],['Tarjeta de crédito','credit-card']]},
  ahorro:{t:'Ahorros e inversiones',i:'piggy-bank',tpl:[['Banco Falabella Chile','piggy-bank'],['Nu CDT','badge-dollar-sign'],['BancoEstado Yesica','landmark'],['Inversiones en acciones y mercados','trending-up']]},
  cuenta:{t:'Cuentas',i:'wallet',tpl:[['Cuenta corriente','wallet'],['Cuenta de ahorro','piggy-bank'],['Efectivo','banknote']]}
};

const NAV = [
  { k: 'resumen', t: 'Resumen', i: 'layout-dashboard' },
  { k: 'ingreso', t: 'Ingresos', i: 'trending-up' },
  { k: 'gasto', t: 'Gastos', i: 'receipt' },
  { k: 'deuda', t: 'Deudas', i: 'credit-card' },
  { k: 'ahorro', t: 'Ahorros', i: 'piggy-bank' },
  { k: 'cuenta', t: 'Cuentas', i: 'wallet' },
];
let rows = [], tab = 'resumen', editing = null, pick = 'wallet', hiddenAt = 0;
let sessionToken = null; // In-memory only for passkey sessions
let currentUser = null;
let rates = {COP:0.24, USD:950};
try { Object.assign(rates, JSON.parse(localStorage.getItem('bf_rates') || '{}')); } catch {}
let displayCur = 'CLP';
try {
  const savedCur = localStorage.getItem('bf_display_cur');
  if (CURRENCIES.includes(savedCur)) displayCur = savedCur;
} catch {}

const icon = n => `<i data-lucide="${(ICONS.includes(n) || n === 'layout-dashboard') ? n : 'wallet'}"></i>`;
const draw = () => { if (window.lucide) lucide.createIcons(); };
const safeCur = c => CURRENCIES.includes(c) ? c : 'CLP';
const money = (v, c) => new Intl.NumberFormat(c==='COP'?'es-CO':'es-CL',{style:'currency',currency:safeCur(c),maximumFractionDigits:c==='USD'?2:0}).format(Number(v) || 0);
const toCLP = (v, c) => c === 'CLP' ? v : v * (rates[c] || 0);
const fromCLP = (v, c) => {
  if (c === 'CLP') return v;
  const rate = rates[c] || 0;
  return rate > 0 ? v / rate : 0;
};
const convert = (v, from, to) => {
  const num = Number(v) || 0;
  if (from === to) return num;
  return fromCLP(toCLP(num, from), to);
};
const sum = (k, f) => rows.filter(r => r.kind === k).reduce((a, r) => a + toCLP(Number(f(r)) || 0, r.currency), 0);

const CRED_HINT_KEY = 'bf_cred_id';
const getCredHint = () => { try { return localStorage.getItem(CRED_HINT_KEY) || ''; } catch { return ''; } };
const setCredHint = id => { try { id ? localStorage.setItem(CRED_HINT_KEY, id) : localStorage.removeItem(CRED_HINT_KEY); } catch {} };

/* ---------- Utilidades Base64URL ---------- */
function b64urlToBytes(s) {
  const pad = '='.repeat((4 - (s.length % 4)) % 4);
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function bytesToB64url(buf) {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/* ---------- Mensajes y confirmación sin alert/confirm ---------- */
const msg = (t, ok) => { const m = $('#authMsg'); m.textContent = t || ''; m.classList.toggle('ok', !!ok); };
const appMsg = (t, ok) => { const m = $('#appMsg'); m.textContent = t || ''; m.classList.toggle('ok', !!ok); };
let confirmResolver = null;
function askConfirm(text, title) {
  $('#confirmTitle').textContent = title || 'Confirmar';
  $('#confirmText').textContent = text || '';
  $('#confirmDlg').showModal();
  return new Promise(resolve => { confirmResolver = resolve; });
}
$('#confirmYes').addEventListener('click', () => { $('#confirmDlg').close(); if (confirmResolver) { confirmResolver(true); confirmResolver = null; } });
$('#confirmNo').addEventListener('click', () => { $('#confirmDlg').close(); if (confirmResolver) { confirmResolver(false); confirmResolver = null; } });
$('#confirmDlg').addEventListener('cancel', () => { if (confirmResolver) { confirmResolver(false); confirmResolver = null; } });

/* ---------- API en la nube ---------- */
let authLoadAttempted = false;
window.addEventListener('error', e => {
  if (e.filename && e.filename.includes('firebase-client.js') && !window.BF_AUTH_ERROR) {
    window.BF_AUTH_ERROR = e.message || 'Error al ejecutar el módulo de Google.';
  }
});
async function waitAuth() {
  if (window.BF_AUTH) return window.BF_AUTH;
  if (window.BF_AUTH_ERROR) return null;
  if (!authLoadAttempted) {
    authLoadAttempted = true;
    try {
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map(k => caches.delete(k)));
      }
    } catch {}
    await new Promise(resolve => {
      const s = document.createElement('script');
      s.src = 'firebase-client.js?v=16&r=' + Date.now();
      s.onload = () => setTimeout(resolve, 50);
      s.onerror = () => {
        window.BF_AUTH_ERROR = 'No se pudo descargar firebase-client.js.';
        resolve();
      };
      document.head.appendChild(s);
    });
    if (window.BF_AUTH) return window.BF_AUTH;
  }
  return new Promise(resolve => {
    window.addEventListener('bf-auth-ready', () => resolve(window.BF_AUTH || null), { once: true });
    setTimeout(() => resolve(window.BF_AUTH || null), 4000);
  });
}

async function getBearerToken() {
  if (sessionToken) return sessionToken;
  const auth = await waitAuth();
  if (!auth) return null;
  try { return await auth.getIdToken(); } catch { return null; }
}

async function apiFetch(url, opts = {}, requireToken = true) {
  const headers = new Headers(opts.headers || {});
  if (requireToken) {
    const token = await getBearerToken();
    if (!token) throw new Error('Inicia sesión para continuar.');
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (opts.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetch(url, {
    ...opts,
    headers,
    body: opts.body !== undefined && typeof opts.body !== 'string' ? JSON.stringify(opts.body) : opts.body,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Error del servidor (${res.status}).`);
  }
  return data;
}

/* ---------- WebAuthn (Huella / Passkey verificada en servidor) ---------- */
async function bioSupported() {
  try {
    return !!(window.PublicKeyCredential && await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable());
  } catch {
    return false;
  }
}

function serializeRegistration(cred) {
  const r = cred.response;
  return {
    id: cred.id,
    rawId: bytesToB64url(cred.rawId),
    type: cred.type,
    response: {
      attestationObject: bytesToB64url(r.attestationObject),
      clientDataJSON: bytesToB64url(r.clientDataJSON),
      transports: typeof r.getTransports === 'function' ? r.getTransports() : undefined,
    },
    clientExtensionResults: cred.getClientExtensionResults(),
    authenticatorAttachment: cred.authenticatorAttachment || undefined,
  };
}

function serializeAuthentication(cred) {
  const r = cred.response;
  return {
    id: cred.id,
    rawId: bytesToB64url(cred.rawId),
    type: cred.type,
    response: {
      authenticatorData: bytesToB64url(r.authenticatorData),
      clientDataJSON: bytesToB64url(r.clientDataJSON),
      signature: bytesToB64url(r.signature),
      userHandle: r.userHandle ? bytesToB64url(r.userHandle) : undefined,
    },
    clientExtensionResults: cred.getClientExtensionResults(),
    authenticatorAttachment: cred.authenticatorAttachment || undefined,
  };
}

function buildCreateOptions(o) {
  return {
    ...o,
    challenge: b64urlToBytes(o.challenge),
    user: { ...o.user, id: b64urlToBytes(o.user.id) },
    excludeCredentials: (o.excludeCredentials || []).map(c => ({ ...c, id: b64urlToBytes(c.id) })),
  };
}

function buildGetOptions(o) {
  return {
    ...o,
    challenge: b64urlToBytes(o.challenge),
    allowCredentials: (o.allowCredentials || []).map(c => ({ ...c, id: b64urlToBytes(c.id) })),
  };
}

async function passkeyRegisterNew() {
  const { challengeId, options } = await apiFetch('/api/webauthn/register/options', { method: 'POST' }, false);
  const cred = await navigator.credentials.create({ publicKey: buildCreateOptions(options) });
  if (!cred) throw new Error('Registro de huella cancelado.');
  const verified = await apiFetch('/api/webauthn/register/verify', {
    method: 'POST',
    body: { challengeId, response: serializeRegistration(cred) },
  }, false);
  sessionToken = verified.token;
  currentUser = verified.user;
  setCredHint(verified.credentialId);
}

async function passkeyLinkCurrentUser() {
  const { challengeId, options } = await apiFetch('/api/webauthn/link/options', { method: 'POST' }, true);
  const cred = await navigator.credentials.create({ publicKey: buildCreateOptions(options) });
  if (!cred) throw new Error('Activación de huella cancelada.');
  const verified = await apiFetch('/api/webauthn/link/verify', {
    method: 'POST',
    body: { challengeId, response: serializeRegistration(cred) },
  }, true);
  setCredHint(verified.credentialId);
}

async function passkeyLogin(useHint) {
  const hint = useHint ? getCredHint() : '';
  const { challengeId, options } = await apiFetch('/api/webauthn/login/options', {
    method: 'POST',
    body: hint ? { credentialId: hint } : {},
  }, false);
  const cred = await navigator.credentials.get({ publicKey: buildGetOptions(options) });
  if (!cred) throw new Error('Verificación de huella cancelada.');
  const verified = await apiFetch('/api/webauthn/login/verify', {
    method: 'POST',
    body: { challengeId, response: serializeAuthentication(cred) },
  }, false);
  sessionToken = verified.token;
  currentUser = verified.user;
  setCredHint(verified.credentialId);
}

function bioErrorMessage(err) {
  if (err?.name === 'NotAllowedError') {
    return 'Permiso de huella cancelado o no disponible en esta ventana. Si estás en vista integrada, abre la app en su propia pestaña o usa Continuar con Google.';
  }
  if (err?.name === 'SecurityError') {
    return 'El navegador bloqueó la huella en esta vista. Abre la app en una pestaña nueva o usa Continuar con Google.';
  }
  if (err?.name === 'InvalidStateError') {
    return 'Esta huella ya está registrada en este dispositivo.';
  }
  return err?.message || 'No se pudo verificar la huella. Intenta de nuevo o usa Continuar con Google.';
}

/* ---------- Pantallas ---------- */
function showLogin() {
  $('#bioSetup').hidden = true;
  $('#app').hidden = true;
  $('#auth').hidden = false;
  $('#loginForm').hidden = false;
  $('#unlock').hidden = true;
  draw();
}

function showUnlock() {
  $('#bioSetup').hidden = true;
  $('#app').hidden = true;
  $('#auth').hidden = false;
  $('#loginForm').hidden = true;
  $('#unlock').hidden = false;
  draw();
}

function showBioSetup() {
  $('#app').hidden = true;
  $('#auth').hidden = false;
  $('#loginForm').hidden = true;
  $('#unlock').hidden = true;
  $('#bioSetup').hidden = false;
  draw();
}

async function enter() {
  try {
    const data = await apiFetch('/api/entries');
    rows = Array.isArray(data.entries) ? data.entries : [];
    if (data.rates && Number.isFinite(+data.rates.COP) && Number.isFinite(+data.rates.USD)) {
      rates = { COP: +data.rates.COP, USD: +data.rates.USD };
      try { localStorage.setItem('bf_rates', JSON.stringify(rates)); } catch {}
    }
    const showLink = currentUser?.provider === 'firebase' && (await bioSupported());
    $('#linkBioBtn').hidden = !showLink;
    $('#auth').hidden = true;
    $('#app').hidden = false;
    msg('');
    appMsg('');
    render();
  } catch (err) {
    msg(err?.message || 'No se pudieron cargar los datos de la nube.');
    showLogin();
  }
}

async function lock() {
  rows = [];
  sessionToken = null;
  $('#list').textContent = '';
  $('#summary').textContent = '';
  appMsg('');
  const auth = await waitAuth();
  const fbUser = auth ? await auth.getCurrentUser() : null;
  if (getCredHint() || fbUser) {
    showUnlock();
  } else {
    showLogin();
  }
}

/* ---------- Eventos de acceso ---------- */
$('#startBtn').addEventListener('click', async () => {
  msg('');
  if (!(await bioSupported())) {
    return msg('Este dispositivo no tiene huella ni desbloqueo biométrico disponible. Usa Continuar con Google.');
  }
  const btn = $('#startBtn');
  btn.disabled = true;
  try {
    if (getCredHint()) {
      await passkeyLogin(true);
    } else {
      await passkeyRegisterNew();
    }
    await enter();
  } catch (err) {
    msg(bioErrorMessage(err));
  } finally {
    btn.disabled = false;
  }
});

$('#googleBtn').addEventListener('click', async () => {
  msg('');
  const btn = $('#googleBtn');
  btn.disabled = true;
  try {
    const auth = await waitAuth();
    if (!auth) {
      msg(window.BF_AUTH_ERROR || 'No se pudo cargar el acceso con Google. Recarga la página e intenta de nuevo.');
      return;
    }
    sessionToken = null;
    const fbUser = await auth.signInWithGoogle();
    currentUser = { ...fbUser, provider: 'firebase' };
    if (!getCredHint() && (await bioSupported())) {
      showBioSetup();
    } else {
      await enter();
    }
  } catch (err) {
    const code = err?.code || '';
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') return;
    if (code === 'auth/popup-blocked') {
      msg('El navegador bloqueó la ventana de Google. Permite ventanas emergentes o abre la app en una pestaña nueva.');
    } else if (code === 'auth/unauthorized-domain') {
      msg('Este dominio no está autorizado para iniciar sesión con Google.');
    } else if (code === 'auth/network-request-failed') {
      msg('Error de red al conectar con Google. Revisa tu conexión e intenta de nuevo.');
    } else {
      msg('No se pudo iniciar sesión con Google' + (code ? ' (' + code + ').' : '. Intenta de nuevo.'));
    }
  } finally {
    btn.disabled = false;
  }
});

$('#bioOn').addEventListener('click', async () => {
  msg('');
  const btn = $('#bioOn');
  btn.disabled = true;
  try {
    await passkeyLinkCurrentUser();
    msg('Huella vinculada a tu cuenta en la nube.', true);
    await enter();
  } catch (err) {
    msg(bioErrorMessage(err));
  } finally {
    btn.disabled = false;
  }
});

$('#bioSkip').addEventListener('click', () => enter());

$('#linkBioBtn').addEventListener('click', async () => {
  appMsg('');
  try {
    await passkeyLinkCurrentUser();
    appMsg('Huella vinculada a tu cuenta en la nube.', true);
  } catch (err) {
    appMsg(bioErrorMessage(err));
  }
});

$('#bioBtn').addEventListener('click', async () => {
  msg('');
  const btn = $('#bioBtn');
  btn.disabled = true;
  try {
    if (getCredHint() && (await bioSupported())) {
      await passkeyLogin(true);
      await enter();
    } else {
      const auth = await waitAuth();
      const fbUser = auth ? await auth.getCurrentUser() : null;
      if (fbUser) {
        currentUser = { ...fbUser, provider: 'firebase' };
        await enter();
      } else {
        showLogin();
      }
    }
  } catch (err) {
    msg(bioErrorMessage(err));
  } finally {
    btn.disabled = false;
  }
});

$('#switchAccountBtn').addEventListener('click', async () => {
  msg('');
  sessionToken = null;
  currentUser = null;
  setCredHint('');
  const auth = await waitAuth();
  if (auth) { try { await auth.logOut(); } catch {} }
  showLogin();
});

$('#lockBtn').addEventListener('click', lock);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) hiddenAt = Date.now();
  else if (!$('#app').hidden && Date.now() - hiddenAt > 60000) lock();
});

/* ---------- Render ---------- */
function render() {
  const inc = sum('ingreso', r => r.amount), exp = sum('gasto', r => r.amount), cuo = sum('deuda', r => r.monthly);
  const debt = sum('deuda', r => r.amount), sav = sum('ahorro', r => r.amount), acc = sum('cuenta', r => r.amount);
  const bal = inc - exp - cuo, net = sav + acc - debt;
  const activeNav = NAV.find(n => n.k === tab) || NAV[0];

  $('#crumbCurrent').textContent = activeNav.t;
  $('#userName').textContent = currentUser?.displayName || 'Mi Panel';
  $('#userSub').textContent = currentUser?.email || 'Acceso con huella';

  $('#tabs').innerHTML = NAV.map(v => `<button class="side-item" role="tab" aria-selected="${v.k===tab}" data-tab="${v.k}">${icon(v.i)}<span>${esc(v.t)}</span></button>`).join('');

  const cur = displayCur;
  document.querySelectorAll('#curSwitch button').forEach(b => {
    b.setAttribute('aria-pressed', String(b.dataset.cur === cur));
  });

  const isSummary = tab === 'resumen';
  $('#summaryView').hidden = !isSummary;
  $('#listPanel').hidden = isSummary;

  if (isSummary) {
    const cards = [
      ['Ingresos al mes',inc,''],
      ['Gastos al mes',exp,'o'],
      ['Cuotas de deudas al mes',cuo,'o'],
      ['Balance mensual',bal,bal>=0?'pos':'neg'],
      ['Deuda total',debt,'o'],
      ['Ahorros e inversiones',sav,''],
      ['Cuentas',acc,''],
      ['Patrimonio neto',net,net>=0?'pos':'neg']
    ];
    $('#summary').innerHTML = cards.map(([l,v,c]) => `<div class="card ${c}"><small>${esc(l)} (${cur})</small><b>${money(fromCLP(v,cur),cur)}</b></div>`).join('');
    $('#rCOP').value = rates.COP; $('#rUSD').value = rates.USD;
    const rt = $('#ratesTitle');
    if (rt) {
      rt.textContent = cur === 'COP'
        ? `Tasas base en CLP · 1 CLP ≈ ${(rates.COP > 0 ? 1 / rates.COP : 0).toFixed(2)} COP`
        : cur === 'USD'
          ? `Tasas base en CLP · 1 USD = ${money(rates.USD,'CLP')}`
          : 'Tasas base (en CLP)';
    }
    $('#quickLinks').innerHTML = Object.entries(KINDS).map(([k,v]) => {
      const count = rows.filter(r => r.kind === k).length;
      const total = fromCLP(sum(k, r => r.amount), cur);
      return `<button type="button" class="quick-card" data-tab="${k}">
        <span class="quick-ico">${icon(v.i)}</span>
        <span><strong>${esc(v.t)}</strong><small>${count} registro${count===1?'':'s'} · ${money(total,cur)} ${cur}</small></span>
      </button>`;
    }).join('');
  } else {
    const list = rows.filter(r => r.kind === tab);
    const total = fromCLP(sum(tab, r => r.amount), cur);
    $('#tabTitle').textContent = KINDS[tab].t;
    $('#tabTotal').textContent = `${list.length} registro${list.length===1?'':'s'} · Total aprox. ${money(total,cur)} ${cur}`;
    $('#list').innerHTML = list.length ? list.map(r => {
      const converted = convert(r.amount, r.currency, cur);
      const showOrig = r.currency !== cur;
      const monthlyText = tab === 'deuda' && r.monthly
        ? ` Cuota ${money(convert(r.monthly, r.currency, cur), cur)}/mes${showOrig ? ` (${money(r.monthly, r.currency)})` : ''}`
        : '';
      return `<div class="item"><div class="ico">${icon(r.icon)}</div>
      <div><div class="n">${esc(r.name)}</div><div class="s">${esc(r.note || '')}${monthlyText}</div></div>
      <div class="v">${money(converted,cur)}${showOrig ? `<small class="orig-val">Orig: ${money(r.amount,r.currency)} ${esc(r.currency)}</small>` : ''}</div>
      <div class="b"><button class="btn ghost" data-edit="${esc(r.id)}" aria-label="Editar ${esc(r.name)}">${icon('pencil')}</button><button class="btn ghost" data-del="${esc(r.id)}" aria-label="Eliminar ${esc(r.name)}">${icon('trash-2')}</button></div></div>`;
    }).join('')
      : '<p class="empty"><img class="mark big" src="favicon.png" alt=""><br>Aún no hay registros. Toca Agregar para crear el primero.</p>';
  }
  draw();
}

$('#curSwitch').addEventListener('click', e => {
  const b = e.target.closest('button[data-cur]');
  if (!b || !CURRENCIES.includes(b.dataset.cur)) return;
  displayCur = b.dataset.cur;
  try { localStorage.setItem('bf_display_cur', displayCur); } catch {}
  render();
});

document.addEventListener('click', async e => {
  const t = e.target.closest('[data-tab],[data-edit],[data-del]'); if (!t) return;
  if (t.dataset.tab) { tab = t.dataset.tab; render(); }
  else if (t.dataset.edit) openForm(rows.find(r => r.id === t.dataset.edit));
  else if (t.dataset.del) {
    const ok = await askConfirm('¿Eliminar este registro de la nube?', 'Eliminar registro');
    if (!ok) return;
    try {
      await apiFetch(`/api/entries/${encodeURIComponent(t.dataset.del)}`, { method: 'DELETE' });
      rows = rows.filter(r => r.id !== t.dataset.del);
      appMsg('');
      render();
    } catch (err) {
      appMsg(err?.message || 'No se pudo eliminar el registro.');
    }
  }
});

['rCOP','rUSD'].forEach(id => $('#'+id).addEventListener('change', async () => {
  rates = {COP: Math.max(0, +$('#rCOP').value || 0), USD: Math.max(0, +$('#rUSD').value || 0)};
  try { localStorage.setItem('bf_rates', JSON.stringify(rates)); } catch {}
  render();
  try {
    await apiFetch('/api/rates', { method: 'PUT', body: rates });
    appMsg('');
  } catch (err) {
    appMsg(err?.message || 'No se pudieron guardar las tasas en la nube.');
  }
}));

/* ---------- Formulario ---------- */
function setPick(n) { pick = n; document.querySelectorAll('.ic').forEach(b => b.setAttribute('aria-pressed', b.dataset.ic === n)); }
$('#icons').innerHTML = ICONS.map(n => `<button type="button" class="ic" data-ic="${n}" aria-label="${n}" aria-pressed="false">${icon(n)}</button>`).join('');
$('#icons').addEventListener('click', e => { const b = e.target.closest('.ic'); if (b) setPick(b.dataset.ic); });

function openForm(r) {
  editing = r || null; $('#fMsg').textContent = '';
  $('#dlgTitle').textContent = r ? 'Editar registro' : 'Nuevo en ' + KINDS[tab].t;
  $('#fName').value = r?.name || ''; $('#fAmount').value = r?.amount ?? ''; $('#fMonthly').value = r?.monthly ?? '';
  $('#fCur').value = r?.currency || 'CLP'; $('#fNote').value = r?.note || '';
  $('#lMonthly').hidden = tab !== 'deuda';
  $('#lAmount').firstChild.textContent = {deuda:'Saldo de la deuda',ahorro:'Saldo actual',cuenta:'Saldo actual'}[tab] || 'Monto mensual';
  setPick(r?.icon || KINDS[tab].tpl[0]?.[1] || 'wallet');
  $('#chips').innerHTML = r ? '' : KINDS[tab].tpl.map(([n,i]) => `<button type="button" class="chip" data-n="${esc(n)}" data-i="${i}">${esc(n)}</button>`).join('');
  $('#dlg').showModal(); draw();
}

$('#chips').addEventListener('click', e => { const c = e.target.closest('.chip'); if (c) { $('#fName').value = c.dataset.n; setPick(c.dataset.i); } });
$('#addBtn').addEventListener('click', () => openForm());
$('#cancel').addEventListener('click', () => $('#dlg').close());

$('#form').addEventListener('submit', async e => {
  e.preventDefault();
  $('#fMsg').textContent = '';
  const name = $('#fName').value.trim(), amount = parseFloat($('#fAmount').value);
  if (!name || !Number.isFinite(amount)) return $('#fMsg').textContent = 'Escribe un nombre y un monto válido.';
  const m = parseFloat($('#fMonthly').value);
  const rec = {
    kind: tab,
    name,
    amount,
    monthly: tab === 'deuda' && Number.isFinite(m) ? m : null,
    currency: $('#fCur').value,
    icon: pick,
    note: $('#fNote').value.trim() || null
  };
  try {
    const res = editing
      ? await apiFetch(`/api/entries/${encodeURIComponent(editing.id)}`, { method: 'PUT', body: rec })
      : await apiFetch('/api/entries', { method: 'POST', body: rec });
    const data = res.entry;
    rows = editing ? rows.map(r => r.id === data.id ? data : r) : [...rows, data];
    $('#dlg').close();
    appMsg('');
    render();
  } catch (err) {
    $('#fMsg').textContent = err?.message || 'No se pudo guardar. Revisa los datos.';
  }
});

/* ---------- Respaldo ---------- */
$('#expBtn').addEventListener('click', () => {
  const out = JSON.stringify({
    app:'bancofamily',
    version:1,
    rows: rows.map(({kind,name,amount,monthly,currency,icon,note}) => ({kind,name,amount,monthly,currency,icon,note}))
  }, null, 2);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([out], {type:'application/json'}));
  a.download = 'bancofamily-respaldo-' + new Date().toISOString().slice(0, 10) + '.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
});

$('#impFile').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f || f.size > 2e6) return appMsg('El archivo supera el tamaño máximo (2 MB).');
  try {
    const j = JSON.parse(await f.text());
    const ok = (Array.isArray(j.rows) ? j.rows : []).filter(r =>
      KINDS[r.kind] && typeof r.name === 'string' && r.name.trim() && r.name.length <= 80 &&
      Number.isFinite(+r.amount) && CURRENCIES.includes(r.currency)
    ).slice(0, 500).map(r => ({
      kind: r.kind,
      name: r.name.trim(),
      amount: +r.amount,
      monthly: r.monthly == null || !Number.isFinite(+r.monthly) ? null : +r.monthly,
      currency: r.currency,
      icon: ICONS.includes(r.icon) ? r.icon : 'wallet',
      note: typeof r.note === 'string' ? r.note.slice(0, 200) : null
    }));
    if (!ok.length) return appMsg('El archivo no tiene registros válidos.');
    const confirmed = await askConfirm('¿Agregar ' + ok.length + ' registros del respaldo a la nube?', 'Restaurar respaldo');
    if (!confirmed) return;
    const res = await apiFetch('/api/entries/bulk', { method: 'POST', body: { rows: ok } });
    rows = [...rows, ...(res.entries || [])];
    appMsg('Respaldo restaurado en la nube.', true);
    render();
  } catch (err) {
    appMsg(err?.message || 'Archivo de respaldo no válido.');
  }
});

/* ---------- Inicio ---------- */
if ('serviceWorker' in navigator) {
  const had = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (had) location.reload(); });
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

(async () => {
  draw();
  if (getCredHint()) {
    showUnlock();
    return;
  }
  const auth = await waitAuth();
  const fbUser = auth ? await auth.getCurrentUser() : null;
  if (fbUser) {
    currentUser = { ...fbUser, provider: 'firebase' };
    await enter();
  } else {
    showLogin();
  }
})();
