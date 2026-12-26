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

const MOV_TYPES = ['ingreso','debito'];
const PROJ_STATUS = {
  planificado:'Planificado',
  en_progreso:'En progreso',
  pausado:'Pausado',
  completado:'Completado'
};
const PROJ_STATUSES = Object.keys(PROJ_STATUS);
const NAV = [
  { k: 'resumen', t: 'Resumen', i: 'layout-dashboard' },
  { k: 'ingreso', t: 'Ingresos', i: 'trending-up' },
  { k: 'gasto', t: 'Gastos', i: 'receipt' },
  { k: 'deuda', t: 'Deudas', i: 'credit-card' },
  { k: 'ahorro', t: 'Ahorros', i: 'piggy-bank' },
  { k: 'cuenta', t: 'Cuentas', i: 'wallet' },
  { k: 'proyecto', t: 'Proyectos', i: 'folder-kanban' },
  { k: 'movimiento', t: 'Movimientos', i: 'file-spreadsheet' },
];
const NAV_ICONS = ['layout-dashboard','folder-kanban','file-spreadsheet'];
let rows = [], movementsList = [], projectsList = [];
let tab = 'resumen', editing = null, editingProj = null, pick = 'wallet', hiddenAt = 0;
let movTypeFilter = 'all', movMonthFilter = '';
let sessionToken = null; // In-memory only for passkey sessions
let currentUser = null;
let rates = {COP:0.24, USD:950};
try { Object.assign(rates, JSON.parse(localStorage.getItem('bf_rates') || '{}')); } catch {}
let displayCur = 'CLP';
try {
  const savedCur = localStorage.getItem('bf_display_cur');
  if (CURRENCIES.includes(savedCur)) displayCur = savedCur;
} catch {}

const icon = n => `<i data-lucide="${(ICONS.includes(n) || NAV_ICONS.includes(n)) ? n : 'wallet'}"></i>`;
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
const sumMov = (t, list = movementsList) => list.filter(m => m.type === t).reduce((a, m) => a + toCLP(Number(m.amount) || 0, m.currency), 0);
const todayIso = () => {
  const d = new Date();
  const y = d.getFullYear(), m = String(d.getMonth() + 1).padStart(2, '0'), day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};
const isValidDate = s => /^\d{4}-\d{2}-\d{2}$/.test(s);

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
      s.src = 'firebase-client.js?v=17&r=' + Date.now();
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
    movementsList = Array.isArray(data.movements) ? data.movements : [];
    projectsList = Array.isArray(data.projects) ? data.projects : [];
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
  movementsList = [];
  projectsList = [];
  sessionToken = null;
  $('#list').textContent = '';
  $('#summary').textContent = '';
  $('#movBody').textContent = '';
  $('#movFoot').textContent = '';
  $('#projGrid').textContent = '';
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
function updateMovPreview() {
  const el = $('#mEqPreview');
  if (!el) return;
  const amt = parseFloat($('#mAmount').value);
  const c = safeCur($('#mCur').value);
  const t = $('#mType').value === 'debito' ? 'debito' : 'ingreso';
  if (!Number.isFinite(amt) || amt <= 0) {
    el.textContent = '—';
    el.className = 'cell-eq cell-preview';
    return;
  }
  const eq = convert(amt, c, displayCur);
  el.textContent = `${t === 'debito' ? '−' : '+'}${money(eq, displayCur)}`;
  el.className = `cell-eq ${t === 'debito' ? 'eq-debito' : 'eq-ingreso'}`;
}

function renderMovements(cur) {
  const months = [...new Set(movementsList.map(m => String(m.entry_date || '').slice(0, 7)).filter(Boolean))].sort().reverse();
  const selMonth = $('#movMonth');
  if (movMonthFilter && !months.includes(movMonthFilter)) movMonthFilter = '';
  selMonth.innerHTML = `<option value="">Todos los meses</option>${months.map(ym => `<option value="${esc(ym)}"${ym === movMonthFilter ? ' selected' : ''}>${esc(ym)}</option>`).join('')}`;

  document.querySelectorAll('#movTypeFilter button').forEach(b => {
    b.setAttribute('aria-pressed', String(b.dataset.movType === movTypeFilter));
  });

  if (!$('#mDate').value) $('#mDate').value = todayIso();
  if (!$('#mCur').dataset.touched) $('#mCur').value = cur;
  $('#movEqHead').textContent = `Equivalente (${cur})`;
  updateMovPreview();

  const filtered = movementsList.filter(m => {
    if (movTypeFilter !== 'all' && m.type !== movTypeFilter) return false;
    if (movMonthFilter && !String(m.entry_date || '').startsWith(movMonthFilter)) return false;
    return true;
  });

  const movIncCLP = sumMov('ingreso', filtered);
  const movDebCLP = sumMov('debito', filtered);
  const netCLP = movIncCLP - movDebCLP;

  $('#movSub').textContent = `${filtered.length} movimiento${filtered.length === 1 ? '' : 's'} mostrado${filtered.length === 1 ? '' : 's'} · Los débitos descuentan directo de Ingresos al mes (no se duplican en Gastos).`;
  $('#movSummary').innerHTML = `
    <div class="strip-cell pos"><small>Ingresos del libro (${cur})</small><strong>+${money(fromCLP(movIncCLP, cur), cur)}</strong></div>
    <div class="strip-cell neg"><small>Débitos descontados (${cur})</small><strong>−${money(fromCLP(movDebCLP, cur), cur)}</strong></div>
    <div class="strip-cell ${netCLP >= 0 ? 'pos' : 'neg'}"><small>Efecto neto en Ingresos al mes (${cur})</small><strong>${netCLP >= 0 ? '+' : '−'}${money(fromCLP(Math.abs(netCLP), cur), cur)}</strong></div>
  `;

  if (!filtered.length) {
    $('#movBody').innerHTML = `<tr><td colspan="7" class="cell-empty">Sin movimientos aún. Usa la fila superior para registrar tu primer ingreso o débito.</td></tr>`;
    $('#movFoot').innerHTML = '';
    return;
  }

  $('#movBody').innerHTML = filtered.map(m => {
    const isDeb = m.type === 'debito';
    const eq = convert(m.amount, m.currency, cur);
    const curOpts = CURRENCIES.map(c => `<option value="${c}"${c === m.currency ? ' selected' : ''}>${c}</option>`).join('');
    return `<tr data-mov-id="${esc(m.id)}">
      <td><input type="date" data-field="entry_date" value="${esc(m.entry_date)}" aria-label="Fecha"></td>
      <td><input type="text" maxlength="120" data-field="concept" value="${esc(m.concept)}" aria-label="Concepto"></td>
      <td><select data-field="type" class="${isDeb ? 'type-debito' : 'type-ingreso'}" aria-label="Tipo">
        <option value="ingreso"${!isDeb ? ' selected' : ''}>Ingreso</option>
        <option value="debito"${isDeb ? ' selected' : ''}>Débito</option>
      </select></td>
      <td><input type="number" step="0.01" min="0" data-field="amount" value="${esc(m.amount)}" aria-label="Monto"></td>
      <td><select data-field="currency" aria-label="Moneda">${curOpts}</select></td>
      <td class="cell-eq ${isDeb ? 'eq-debito' : 'eq-ingreso'}">${isDeb ? '−' : '+'}${money(eq, cur)}</td>
      <td class="cell-act"><button type="button" class="btn ghost btn-icon danger-ghost" data-del-mov="${esc(m.id)}" aria-label="Eliminar ${esc(m.concept)}">${icon('trash-2')}</button></td>
    </tr>`;
  }).join('');

  $('#movFoot').innerHTML = `<tr>
    <td colspan="5" class="foot-label">Efecto neto mostrado (${filtered.length} fila${filtered.length === 1 ? '' : 's'}) · Ingresos ${money(fromCLP(movIncCLP, cur), cur)} − Débitos ${money(fromCLP(movDebCLP, cur), cur)}</td>
    <td class="foot-eq ${netCLP >= 0 ? 'pos' : 'neg'}">${netCLP >= 0 ? '+' : '−'}${money(fromCLP(Math.abs(netCLP), cur), cur)}</td>
    <td></td>
  </tr>`;
}

function renderProjects(cur) {
  const totalBudgetCLP = projectsList.reduce((a, p) => a + toCLP(Number(p.budget) || 0, p.currency), 0);
  const totalAllocCLP = projectsList.reduce((a, p) => a + toCLP(Number(p.allocated) || 0, p.currency), 0);
  const remainCLP = totalBudgetCLP - totalAllocCLP;
  const globalPct = totalBudgetCLP > 0 ? Math.min(100, Math.round((totalAllocCLP / totalBudgetCLP) * 100)) : 0;

  $('#projSub').textContent = `${projectsList.length} proyecto${projectsList.length === 1 ? '' : 's'} · Meta total aprox. ${money(fromCLP(totalBudgetCLP, cur), cur)} ${cur}`;
  $('#projSummary').innerHTML = `
    <div class="strip-cell"><small>Presupuesto total (${cur})</small><strong>${money(fromCLP(totalBudgetCLP, cur), cur)}</strong></div>
    <div class="strip-cell"><small>Asignado / gastado (${cur})</small><strong>${money(fromCLP(totalAllocCLP, cur), cur)}</strong></div>
    <div class="strip-cell ${remainCLP < 0 ? 'neg' : ''}"><small>${remainCLP < 0 ? 'Excedido' : 'Por asignar'} (${cur})</small><strong>${money(fromCLP(Math.abs(remainCLP), cur), cur)}</strong></div>
    <div class="strip-cell ${globalPct >= 100 && totalBudgetCLP > 0 ? 'pos' : ''}"><small>Avance global</small><strong>${globalPct}%</strong></div>
  `;

  if (!projectsList.length) {
    $('#projGrid').innerHTML = '<p class="empty"><img class="mark big" src="favicon.png" alt=""><br>Aún no tienes proyectos. Toca Nuevo proyecto para planificar el primero.</p>';
    return;
  }

  $('#projGrid').innerHTML = projectsList.map(p => {
    const budget = Number(p.budget) || 0;
    const alloc = Number(p.allocated) || 0;
    const rawPct = budget > 0 ? Math.round((alloc / budget) * 100) : (p.status === 'completado' ? 100 : 0);
    const barPct = Math.max(0, Math.min(100, rawPct));
    const isOver = budget > 0 && alloc > budget;
    const isDone = p.status === 'completado' || (!isOver && rawPct >= 100 && budget > 0);
    const stKey = PROJ_STATUS[p.status] ? p.status : 'en_progreso';
    const showOrig = p.currency !== cur;
    const budgetConv = convert(budget, p.currency, cur);
    const allocConv = convert(alloc, p.currency, cur);
    const remConv = budgetConv - allocConv;

    return `<article class="proj-card">
      <div class="proj-head">
        <h2 class="proj-title">${esc(p.name)}</h2>
        <span class="proj-status st-${stKey}">${esc(PROJ_STATUS[stKey])}</span>
      </div>
      ${p.note ? `<p class="proj-note">${esc(p.note)}</p>` : ''}
      <div class="proj-prog-block">
        <div class="proj-prog-head">
          <span>Avance</span>
          <span class="proj-pct${isDone ? ' done' : isOver ? ' over' : ''}">${rawPct}%</span>
        </div>
        <progress class="prog${isDone ? ' done' : isOver ? ' over' : ''}" max="100" value="${barPct}" aria-label="Avance de ${esc(p.name)}"></progress>
      </div>
      <div class="proj-stats">
        <div class="proj-stat">
          <small>Asignado / gastado</small>
          <strong>${money(allocConv, cur)}</strong>
          ${showOrig ? `<small class="orig-val">Orig: ${money(alloc, p.currency)} ${esc(p.currency)}</small>` : ''}
        </div>
        <div class="proj-stat">
          <small>Presupuesto / meta</small>
          <strong>${money(budgetConv, cur)}</strong>
          ${showOrig ? `<small class="orig-val">Orig: ${money(budget, p.currency)} ${esc(p.currency)}</small>` : ''}
        </div>
        <div class="proj-stat ${isOver ? 'over' : 'rem'}">
          <small>${isOver ? 'Excedido' : 'Disponible'}</small>
          <strong>${money(Math.abs(remConv), cur)}</strong>
        </div>
        <div class="proj-stat">
          <small>Moneda base</small>
          <strong>${esc(p.currency)}</strong>
        </div>
      </div>
      <div class="proj-actions">
        <button type="button" class="btn ghost btn-sm" data-edit-proj="${esc(p.id)}">${icon('pencil')} Editar</button>
        <button type="button" class="btn ghost btn-sm danger-ghost" data-del-proj="${esc(p.id)}" aria-label="Eliminar ${esc(p.name)}">${icon('trash-2')}</button>
      </div>
    </article>`;
  }).join('');
}

function render() {
  const baseInc = sum('ingreso', r => r.amount);
  const movInc = sumMov('ingreso'), movDeb = sumMov('debito');
  const inc = baseInc + movInc - movDeb;
  const exp = sum('gasto', r => r.amount), cuo = sum('deuda', r => r.monthly);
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
  const isMov = tab === 'movimiento';
  const isProj = tab === 'proyecto';
  const isList = !isSummary && !isMov && !isProj;
  $('#summaryView').hidden = !isSummary;
  $('#listPanel').hidden = !isList;
  $('#movementsPanel').hidden = !isMov;
  $('#projectsPanel').hidden = !isProj;

  if (isSummary) {
    const incSub = movementsList.length
      ? `Base ${money(fromCLP(baseInc,cur),cur)} · +${money(fromCLP(movInc,cur),cur)} · −${money(fromCLP(movDeb,cur),cur)}`
      : '';
    const cards = [
      ['Ingresos al mes',inc,'',incSub],
      ['Gastos al mes',exp,'o',''],
      ['Cuotas de deudas al mes',cuo,'o',''],
      ['Balance mensual',bal,bal>=0?'pos':'neg',''],
      ['Deuda total',debt,'o',''],
      ['Ahorros e inversiones',sav,'',''],
      ['Cuentas',acc,'',''],
      ['Patrimonio neto',net,net>=0?'pos':'neg','']
    ];
    $('#summary').innerHTML = cards.map(([l,v,c,sub]) => `<div class="card ${c}"><small>${esc(l)} (${cur})</small><b>${money(fromCLP(v,cur),cur)}</b>${sub ? `<span class="card-sub">${esc(sub)}</span>` : ''}</div>`).join('');
    $('#rCOP').value = rates.COP; $('#rUSD').value = rates.USD;
    const rt = $('#ratesTitle');
    if (rt) {
      rt.textContent = cur === 'COP'
        ? `Tasas base en CLP · 1 CLP ≈ ${(rates.COP > 0 ? 1 / rates.COP : 0).toFixed(2)} COP`
        : cur === 'USD'
          ? `Tasas base en CLP · 1 USD = ${money(rates.USD,'CLP')}`
          : 'Tasas base (en CLP)';
    }
    const kindCards = Object.entries(KINDS).map(([k,v]) => {
      const count = rows.filter(r => r.kind === k).length;
      const total = fromCLP(sum(k, r => r.amount), cur);
      return `<button type="button" class="quick-card" data-tab="${k}">
        <span class="quick-ico">${icon(v.i)}</span>
        <span><strong>${esc(v.t)}</strong><small>${count} registro${count===1?'':'s'} · ${money(total,cur)} ${cur}</small></span>
      </button>`;
    });
    const projTotalCLP = projectsList.reduce((a, p) => a + toCLP(Number(p.budget) || 0, p.currency), 0);
    const projCard = `<button type="button" class="quick-card" data-tab="proyecto">
      <span class="quick-ico">${icon('folder-kanban')}</span>
      <span><strong>Proyectos</strong><small>${projectsList.length} proyecto${projectsList.length===1?'':'s'} · Meta ${money(fromCLP(projTotalCLP,cur),cur)} ${cur}</small></span>
    </button>`;
    const movNetCLP = movInc - movDeb;
    const movCard = `<button type="button" class="quick-card" data-tab="movimiento">
      <span class="quick-ico">${icon('file-spreadsheet')}</span>
      <span><strong>Movimientos</strong><small>${movementsList.length} fila${movementsList.length===1?'':'s'} · Neto ${movNetCLP>=0?'+':'−'}${money(fromCLP(Math.abs(movNetCLP),cur),cur)} ${cur}</small></span>
    </button>`;
    $('#quickLinks').innerHTML = [...kindCards, projCard, movCard].join('');
  } else if (isMov) {
    renderMovements(cur);
  } else if (isProj) {
    renderProjects(cur);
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
  const t = e.target.closest('[data-tab],[data-edit],[data-del],[data-del-mov],[data-edit-proj],[data-del-proj]'); if (!t) return;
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
  } else if (t.dataset.delMov) {
    const ok = await askConfirm('¿Eliminar esta fila del libro de movimientos?', 'Eliminar movimiento');
    if (!ok) return;
    try {
      await apiFetch(`/api/movements/${encodeURIComponent(t.dataset.delMov)}`, { method: 'DELETE' });
      movementsList = movementsList.filter(m => m.id !== t.dataset.delMov);
      appMsg('');
      render();
    } catch (err) {
      appMsg(err?.message || 'No se pudo eliminar el movimiento.');
    }
  } else if (t.dataset.editProj) {
    openProjForm(projectsList.find(p => p.id === t.dataset.editProj));
  } else if (t.dataset.delProj) {
    const ok = await askConfirm('¿Eliminar este proyecto de la nube?', 'Eliminar proyecto');
    if (!ok) return;
    try {
      await apiFetch(`/api/projects/${encodeURIComponent(t.dataset.delProj)}`, { method: 'DELETE' });
      projectsList = projectsList.filter(p => p.id !== t.dataset.delProj);
      appMsg('');
      render();
    } catch (err) {
      appMsg(err?.message || 'No se pudo eliminar el proyecto.');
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

/* ---------- Libro de movimientos (tipo Excel) ---------- */
$('#mCur').addEventListener('change', () => { $('#mCur').dataset.touched = '1'; updateMovPreview(); });
['mAmount','mType'].forEach(id => $('#'+id).addEventListener('input', updateMovPreview));
$('#mType').addEventListener('change', updateMovPreview);

$('#movTypeFilter').addEventListener('click', e => {
  const b = e.target.closest('button[data-mov-type]');
  if (!b) return;
  movTypeFilter = b.dataset.movType;
  render();
});
$('#movMonth').addEventListener('change', e => {
  movMonthFilter = e.target.value || '';
  render();
});

async function submitNewMovement() {
  appMsg('');
  const entry_date = $('#mDate').value || todayIso();
  const concept = $('#mConcept').value.trim();
  const type = $('#mType').value;
  const amount = parseFloat($('#mAmount').value);
  const currency = $('#mCur').value;
  if (!isValidDate(entry_date)) return appMsg('Selecciona una fecha válida.');
  if (!concept) { $('#mConcept').focus(); return appMsg('Escribe un concepto o anotación.'); }
  if (!MOV_TYPES.includes(type) || !CURRENCIES.includes(currency)) return appMsg('Tipo o moneda no válidos.');
  if (!Number.isFinite(amount) || amount < 0) { $('#mAmount').focus(); return appMsg('Escribe un monto válido.'); }

  const btn = $('#movAddBtn');
  btn.disabled = true;
  try {
    const res = await apiFetch('/api/movements', {
      method: 'POST',
      body: { entry_date, concept, type, amount, currency, note: null }
    });
    movementsList = [res.movement, ...movementsList];
    movementsList.sort((a, b) => String(b.entry_date).localeCompare(String(a.entry_date)));
    $('#mConcept').value = '';
    $('#mAmount').value = '';
    render();
    $('#mConcept').focus();
  } catch (err) {
    appMsg(err?.message || 'No se pudo agregar el movimiento.');
  } finally {
    btn.disabled = false;
  }
}

$('#movAddBtn').addEventListener('click', submitNewMovement);
$('#movAddRow').addEventListener('keydown', e => {
  if (e.key === 'Enter') {
    e.preventDefault();
    submitNewMovement();
  }
});

$('#movBody').addEventListener('change', async e => {
  const tr = e.target.closest('tr[data-mov-id]');
  if (!tr) return;
  const id = tr.dataset.movId;
  const existing = movementsList.find(m => m.id === id);
  if (!existing) return;

  const entry_date = tr.querySelector('[data-field="entry_date"]').value;
  const concept = tr.querySelector('[data-field="concept"]').value.trim();
  const type = tr.querySelector('[data-field="type"]').value;
  const amount = parseFloat(tr.querySelector('[data-field="amount"]').value);
  const currency = tr.querySelector('[data-field="currency"]').value;

  if (!isValidDate(entry_date) || !concept || !MOV_TYPES.includes(type) || !CURRENCIES.includes(currency) || !Number.isFinite(amount) || amount < 0) {
    appMsg('Revisa que fecha, concepto y monto sean válidos.');
    render();
    return;
  }

  try {
    const res = await apiFetch(`/api/movements/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: { entry_date, concept, type, amount, currency, note: existing.note || null }
    });
    movementsList = movementsList.map(m => m.id === id ? res.movement : m)
      .sort((a, b) => String(b.entry_date).localeCompare(String(a.entry_date)));
    appMsg('');
    render();
  } catch (err) {
    appMsg(err?.message || 'No se pudo actualizar la fila.');
    render();
  }
});

/* ---------- Formulario de Proyectos ---------- */
function openProjForm(p) {
  editingProj = p || null;
  $('#pMsg').textContent = '';
  $('#projDlgTitle').textContent = p ? 'Editar proyecto' : 'Nuevo proyecto';
  $('#pName').value = p?.name || '';
  $('#pBudget').value = p?.budget ?? '';
  $('#pAllocated').value = p?.allocated ?? 0;
  $('#pCur').value = p?.currency || displayCur;
  $('#pStatus').value = (p && PROJ_STATUS[p.status]) ? p.status : 'en_progreso';
  $('#pNote').value = p?.note || '';
  $('#projDlg').showModal();
}

$('#addProjBtn').addEventListener('click', () => openProjForm());
$('#pCancel').addEventListener('click', () => $('#projDlg').close());

$('#projForm').addEventListener('submit', async e => {
  e.preventDefault();
  $('#pMsg').textContent = '';
  const name = $('#pName').value.trim();
  const budget = parseFloat($('#pBudget').value);
  const allocatedRaw = $('#pAllocated').value === '' ? 0 : parseFloat($('#pAllocated').value);
  const currency = $('#pCur').value;
  const status = $('#pStatus').value;
  const note = $('#pNote').value.trim() || null;

  if (!name || !Number.isFinite(budget) || budget < 0 || !Number.isFinite(allocatedRaw) || allocatedRaw < 0) {
    return $('#pMsg').textContent = 'Escribe un nombre y montos válidos.';
  }
  if (!CURRENCIES.includes(currency) || !PROJ_STATUSES.includes(status)) {
    return $('#pMsg').textContent = 'Moneda o estado no válidos.';
  }

  const payload = { name, budget, allocated: allocatedRaw, currency, status, note };
  try {
    const res = editingProj
      ? await apiFetch(`/api/projects/${encodeURIComponent(editingProj.id)}`, { method: 'PUT', body: payload })
      : await apiFetch('/api/projects', { method: 'POST', body: payload });
    const data = res.project;
    projectsList = editingProj ? projectsList.map(p => p.id === data.id ? data : p) : [data, ...projectsList];
    $('#projDlg').close();
    appMsg('');
    render();
  } catch (err) {
    $('#pMsg').textContent = err?.message || 'No se pudo guardar el proyecto.';
  }
});

/* ---------- Respaldo ---------- */
$('#expBtn').addEventListener('click', () => {
  const out = JSON.stringify({
    app:'bancofamily',
    version:2,
    rows: rows.map(({kind,name,amount,monthly,currency,icon,note}) => ({kind,name,amount,monthly,currency,icon,note})),
    movements: movementsList.map(({entry_date,concept,type,amount,currency,note}) => ({entry_date,concept,type,amount,currency,note})),
    projects: projectsList.map(({name,budget,allocated,currency,status,note}) => ({name,budget,allocated,currency,status,note}))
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
    const okRows = (Array.isArray(j.rows) ? j.rows : []).filter(r =>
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
    const okMovs = (Array.isArray(j.movements) ? j.movements : []).filter(m =>
      typeof m.entry_date === 'string' && isValidDate(m.entry_date) &&
      typeof m.concept === 'string' && m.concept.trim() && m.concept.length <= 120 &&
      MOV_TYPES.includes(m.type) && Number.isFinite(+m.amount) && +m.amount >= 0 && CURRENCIES.includes(m.currency)
    ).slice(0, 500).map(m => ({
      entry_date: m.entry_date,
      concept: m.concept.trim(),
      type: m.type,
      amount: +m.amount,
      currency: m.currency,
      note: typeof m.note === 'string' ? m.note.slice(0, 200) : null
    }));
    const okProjs = (Array.isArray(j.projects) ? j.projects : []).filter(p =>
      typeof p.name === 'string' && p.name.trim() && p.name.length <= 80 &&
      Number.isFinite(+p.budget) && +p.budget >= 0 &&
      (p.allocated == null || (Number.isFinite(+p.allocated) && +p.allocated >= 0)) &&
      CURRENCIES.includes(p.currency) && PROJ_STATUSES.includes(p.status)
    ).slice(0, 500).map(p => ({
      name: p.name.trim(),
      budget: +p.budget,
      allocated: p.allocated == null ? 0 : +p.allocated,
      currency: p.currency,
      status: p.status,
      note: typeof p.note === 'string' ? p.note.slice(0, 240) : null
    }));
    const totalCount = okRows.length + okMovs.length + okProjs.length;
    if (!totalCount) return appMsg('El archivo no tiene registros válidos.');
    const confirmed = await askConfirm(
      `¿Agregar ${okRows.length} registros, ${okMovs.length} movimientos y ${okProjs.length} proyectos del respaldo a la nube?`,
      'Restaurar respaldo'
    );
    if (!confirmed) return;
    if (okRows.length) {
      const res = await apiFetch('/api/entries/bulk', { method: 'POST', body: { rows: okRows } });
      rows = [...rows, ...(res.entries || [])];
    }
    if (okMovs.length) {
      const res = await apiFetch('/api/movements/bulk', { method: 'POST', body: { rows: okMovs } });
      movementsList = [...(res.movements || []), ...movementsList]
        .sort((a, b) => String(b.entry_date).localeCompare(String(a.entry_date)));
    }
    if (okProjs.length) {
      const res = await apiFetch('/api/projects/bulk', { method: 'POST', body: { rows: okProjs } });
      projectsList = [...(res.projects || []), ...projectsList];
    }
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
