'use strict';
const T = [];
const add = (title, hint, run, auto) => T.push({title, hint, run, auto});
const fmt = n => Number(n).toFixed(1);

add('Conexión segura (https)', 'Obligatoria para huella, GPS y cámara.', async () =>
  isSecureContext ? ['ok', 'Sí: ' + location.protocol + '//' + location.host] : ['bad', 'No es segura. Abre la web por https (GitHub Pages).'], true);

add('Huella / bloqueo de pantalla', 'Tu teléfono pedirá la huella para crear una llave de prueba (no se guarda).', async () => {
  if (!window.PublicKeyCredential) return ['bad', 'Este navegador no soporta WebAuthn.'];
  if (!(await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable())) return ['bad', 'El teléfono no tiene huella ni bloqueo de pantalla configurado.'];
  try {
    await navigator.credentials.create({publicKey:{challenge:crypto.getRandomValues(new Uint8Array(32)),rp:{name:'Prueba',id:location.hostname},
      user:{id:crypto.getRandomValues(new Uint8Array(16)),name:'prueba',displayName:'Prueba'},
      pubKeyCredParams:[{type:'public-key',alg:-7},{type:'public-key',alg:-257}],
      authenticatorSelection:{authenticatorAttachment:'platform',userVerification:'required'},timeout:60000}});
    return ['ok', 'Huella verificada correctamente.'];
  } catch (e) { return ['bad', 'Cancelada o rechazada (' + e.name + ').']; }
});

add('GPS / ubicación', 'Pide permiso de ubicación. La app BancoFamily no usa GPS; esto es solo una prueba.', () => new Promise(res => {
  if (!navigator.geolocation) return res(['bad', 'No soportado.']);
  navigator.geolocation.getCurrentPosition(
    p => res(['ok', `Funciona. Precisión ±${Math.round(p.coords.accuracy)} m (lat ${fmt(p.coords.latitude)}, lon ${fmt(p.coords.longitude)}).`]),
    e => res(['bad', e.code === 1 ? 'Permiso denegado.' : e.code === 2 ? 'Ubicación no disponible. Activa el GPS.' : 'Tiempo agotado.']),
    {enableHighAccuracy:true, timeout:15000, maximumAge:0});
}));

add('Notificaciones', 'Pide permiso para avisarte (por ejemplo, vencimientos).', async () => {
  if (!('Notification' in window)) return ['bad', 'No soportado en este navegador.'];
  const p = await Notification.requestPermission();
  return p === 'granted' ? ['ok', 'Permiso concedido.'] : ['bad', 'Permiso: ' + (p === 'denied' ? 'denegado' : 'sin respuesta') + '.'];
});

add('Cámara', 'Se abre un instante y se cierra. No se graba nada.', async () => {
  if (!navigator.mediaDevices?.getUserMedia) return ['bad', 'No soportada.'];
  try { const s = await navigator.mediaDevices.getUserMedia({video:true}); s.getTracks().forEach(t => t.stop()); return ['ok', 'Permiso concedido.']; }
  catch (e) { return ['bad', 'Rechazada (' + e.name + ').']; }
});

add('Vibración', 'Debería vibrar el teléfono (no existe en iPhone).', async () =>
  navigator.vibrate ? (navigator.vibrate(200), ['ok', 'Enviada.']) : ['bad', 'No soportada.']);

add('Instalación como app', 'Revisa si ya está instalada y el modo sin conexión.', async () => {
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const sw = 'serviceWorker' in navigator && !!(await navigator.serviceWorker.getRegistration());
  return [sw ? 'ok' : 'bad', (standalone ? 'Abierta como app instalada. ' : 'Abierta en el navegador. ') + (sw ? 'Service worker activo.' : 'Service worker aún no activo: recarga la página.')];
}, true);

add('Conexión con la nube', 'Verifica que el servidor en la nube responda correctamente.', async () => {
  try {
    const r = await fetch('/api/health');
    if (r.ok) return ['ok', 'Conectado al servidor en la nube.'];
    return ['bad', 'Respuesta inesperada (' + r.status + ').'];
  } catch { return ['bad', 'No hay conexión con el servidor.']; }
}, true);

const box = document.getElementById('tests');
T.forEach(t => {
  const row = document.createElement('div'); row.className = 'item'; row.style.gridTemplateColumns = '1fr auto';
  const info = document.createElement('div');
  const n = document.createElement('div'); n.className = 'n'; n.textContent = t.title;
  const h = document.createElement('div'); h.className = 's'; h.textContent = t.hint;
  const out = document.createElement('div'); out.className = 's'; out.setAttribute('role', 'status');
  info.append(n, h, out);
  const b = document.createElement('button'); b.className = 'btn primary'; b.type = 'button'; b.textContent = 'Probar';
  const go = async () => {
    out.style.color = ''; out.textContent = 'Probando…'; b.disabled = true;
    try { const [s, m] = await t.run(); out.textContent = (s === 'ok' ? '✅ ' : '❌ ') + m; out.style.color = s === 'ok' ? 'var(--ok)' : 'var(--bad)'; }
    catch { out.textContent = '❌ Error inesperado.'; out.style.color = 'var(--bad)'; }
    b.disabled = false;
  };
  b.addEventListener('click', go); row.append(info, b); box.append(row);
  if (t.auto) go();
});
