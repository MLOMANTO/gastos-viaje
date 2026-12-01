import * as DB from './db.js';
import * as API from './api.js';
import { evaluar, deptDeEquipo } from './policy.js';
import { validarIban, formatearIban, enmascarar } from './iban.js';
import { construirPaquete, entregar } from './paquete.js';

const CATS = ['Transporte', 'Alojamiento', 'Desayuno', 'Comida', 'Cena', 'Combustible', 'Parking/Peaje', 'Material', 'Otros'];
const PAYS = [
  { v: 'empresa', t: 'Tarjeta de la empresa', corto: 'Tarjeta empresa', icono: 'card', reembolsa: false, color: '#0c0233' },
  { v: 'propia', t: 'Tarjeta propia', corto: 'Tarjeta propia', icono: 'wallet', reembolsa: true, color: '#3910ff' },
  { v: 'efectivo', t: 'Efectivo', corto: 'Efectivo', icono: 'cash', reembolsa: true, color: '#7fc4ff' },
];
const payOf = v => PAYS.find(p => p.v === v);
const payTxt = v => (payOf(v) || {}).t || '—';
const STATUS = { borrador: 'Borrador', enviada: 'Enviada', aprobada: 'Aprobada', devuelta: 'Devuelta' };

const $app = document.getElementById('app');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const eur = n => new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' }).format(n || 0);
const fdate = iso => iso ? iso.split('-').reverse().join('/') : '';
const fday = iso => new Date(iso + 'T12:00:00').toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric', month: 'short' });
const today = () => new Date().toISOString().slice(0, 10);
const sum = a => Math.round(a.reduce((t, x) => t + x.amount, 0) * 100) / 100;
const parseAmount = s => { s = String(s).replace(/\s/g, ''); if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.'); const n = parseFloat(s); return isFinite(n) ? Math.round(n * 100) / 100 : NaN; };
function toast(m) { const t = document.getElementById('toast'); t.textContent = m; t.classList.add('on'); setTimeout(() => t.classList.remove('on'), 2600); }
const ic = (n, s = 18) => `<svg class="ico" width="${s}" height="${s}" aria-hidden="true"><use href="#i-${n}"/></svg>`;
const initials = n => String(n || '?').trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase();
const destino = t => (t.vj && String(t.name).includes(' · ') ? String(t.name).split(' · ').slice(1).join(' · ') : t.name);
const logoImg = w => `<picture><source media="(prefers-color-scheme: dark)" srcset="icons/logo-blanco.png"><img src="icons/logo.png" alt="Optima Retail" style="width:${w}px;height:auto;display:block"></picture>`;
const checkImg = h => `<img src="icons/check.svg" alt="Optima" style="height:${h}px;width:auto;display:block">`;

const urls = [];
async function photoUrl(id) { const p = await DB.get('photos', id); if (!p) return ''; const u = URL.createObjectURL(p.blob); urls.push(u); return u; }
function freeUrls() { urls.splice(0).forEach(URL.revokeObjectURL); }

async function compress(file, max = 1600, q = 0.72) {
  const bmp = await createImageBitmap(file).catch(() => null);
  if (!bmp) return file;
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return new Promise(r => c.toBlob(b => r(b || file), 'image/jpeg', q));
}

/** Estructura común: barra superior (atrás o logo, texto central, avatar), contenido y barra flotante opcional. */
function layout(body, { back, kicker = '', nav = '', bare = false } = {}) {
  const u = API.currentUser();
  const left = back ? `<a class="rb" href="${back}" aria-label="Volver">${ic('back', 16)}</a>` : checkImg(26);
  const right = u ? `<button class="rb av" id="out" title="Cerrar sesión (${esc(u.name)})" aria-label="Cerrar sesión">${esc(initials(u.name))}</button>` : '<span class="rb" style="visibility:hidden"></span>';
  $app.className = '';
  $app.innerHTML = `${bare ? '' : `<header class="top">${left}<span class="c">${esc(kicker)}</span>${right}</header>`}<main>${body}</main>${nav}`;
  const o = document.getElementById('out');
  if (o) o.onclick = () => { if (confirm('¿Cerrar sesión? Tus hojas siguen guardadas en este móvil.')) { API.logout(); location.hash = '#/login'; route(); } };
}
const chip = s => `<span class="chip c-${s}">${STATUS[s]}</span>`;
const polHtml = ev => ev.excesoTotal > 0 ? `<div class="hint"><b>Supera la política de viajes en ${eur(ev.excesoTotal)}.</b> Se envía igualmente; quien la apruebe lo verá.</div>` : '';
const reembolsable = e => !!payOf(e.pay)?.reembolsa;

const ibanBlock = (pre, name) => `<div class="ibanbox" id="ibanbox" hidden><div class="b">Cuenta para tu reembolso</div>
  <div class="mu">Has pagado tú: indica la cuenta donde quieres recibir el importe.</div>
  <label class="f" for="ibt">Titular de la cuenta</label><input id="ibt" type="text" autocomplete="off" maxlength="80" value="${esc(pre.titular || name)}">
  <label class="f" for="ib">IBAN</label><input id="ib" type="text" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="ES00 0000 0000 0000 0000 0000" value="${esc(formatearIban(pre.iban || ''))}">
  <div class="mu" id="ibmsg" style="min-height:1.3em;margin:4px 4px 0"></div>
  <label class="f" for="ib2">Repite el IBAN para confirmarlo</label><input id="ib2" type="text" autocomplete="off" autocapitalize="characters" spellcheck="false">
  <label class="chk"><input type="checkbox" id="ibc" style="flex:none"> Confirmo que esta cuenta es mía y que los datos son correctos.</label></div>`;
function bindIbanLive() {
  const msg = () => { const v = ib.value.replace(/\s/g, ''); if (v.length < 5) { ibmsg.textContent = ''; return; } const r = validarIban(ib.value); ibmsg.style.color = r.ok ? 'var(--ok)' : 'var(--bad)'; ibmsg.textContent = r.ok ? '✔ IBAN válido: ' + formatearIban(r.iban) : r.error; };
  ib.oninput = msg; msg();
}
function readIban() {
  const r = validarIban(ib.value); if (!r.ok) return { ok: false, error: r.error };
  if (validarIban(ib2.value).iban !== r.iban) return { ok: false, error: 'Los dos IBAN no coinciden' };
  if (!ibt.value.trim()) return { ok: false, error: 'Indica el titular de la cuenta' };
  if (!ibc.checked) return { ok: false, error: 'Confirma que la cuenta es tuya' };
  return { ok: true, iban: r.iban, titular: ibt.value.trim() };
}

/* ---------- Entrada ---------- */
function loginShell(inner) {
  $app.className = '';
  $app.innerHTML = `<div class="glow"></div><div class="login"><div class="logo">${logoImg(96)}</div>${inner}</div>`;
}
function viewLoginPiloto() {
  const eq = Array.from({ length: 11 }, (_, i) => `<option value="EQ${String(i + 1).padStart(2, '0')}">Equipo ${i + 1}</option>`).join('');
  loginShell(`<div><h1>Gastos<br>de viaje</h1><div class="lead">Fotografía el ticket, indica el importe y listo.</div></div>
  <form id="f"><label class="f" for="pn">Nombre y apellidos</label><input id="pn" type="text" autocomplete="name" required maxlength="80">
  <label class="f" for="pe">Correo de Optima</label><input id="pe" type="email" autocomplete="email" required>
  <label class="f" for="pq">Equipo</label><select id="pq" required><option value="">Elige tu equipo…</option><optgroup label="Operaciones">${eq}</optgroup><optgroup label="Otros"><option value="COM">Comercial</option><option value="QC">Quality</option><option value="OTRO">Otro departamento</option></optgroup></select>
  <div class="err" id="err"></div><button class="btn">Entrar</button></form>
  <div class="mu" style="text-align:center;font-size:11px">Versión piloto · tus datos se guardan solo en este móvil. Más adelante se entrará con tu usuario de OO.</div>`);
  f.onsubmit = ev => { ev.preventDefault(); try { API.loginPiloto({ name: pn.value, email: pe.value, equipo: pq.value }); location.hash = '#/'; route(); } catch (x) { err.textContent = x.message; } };
}
function viewLogin() {
  if (API.MODE === 'pilot') return viewLoginPiloto();
  loginShell(`<div><h1>Gastos<br>de viaje</h1><div class="lead">Entra con tu cuenta de Optima Operaciones.</div></div>
  <form id="f"><label class="f" for="e">Correo</label><input id="e" type="email" autocomplete="username" required>
  <label class="f" for="p">Contraseña</label><input id="p" type="password" autocomplete="current-password" required>
  <div class="err" id="err"></div><button class="btn">Entrar</button></form>
  ${API.MODE === 'demo' ? `<div class="hint info"><b>Versión de prueba.</b> Contraseña <code>demo</code>. Usuarios: ${API.demoUsers().map(u => `<button data-e="${u.email}">${esc(u.email)}</button>`).join(' · ')}</div>` : ''}`);
  $app.querySelectorAll('[data-e]').forEach(b => b.onclick = () => { e.value = b.dataset.e; p.value = 'demo'; });
  f.onsubmit = async ev => {
    ev.preventDefault();
    try { await API.login(e.value, p.value); location.hash = '#/'; route(); }
    catch (x) { err.textContent = x.message; }
  };
}

/* ---------- Mis hojas ---------- */
async function viewHome(u) {
  const trips = (await DB.getAll('trips')).filter(t => t.userId === u.id).sort((a, b) => b.createdAt - a.createdAt);
  const cards = [];
  for (const t of trips) {
    const ex = await DB.byTrip(t.id);
    cards.push(`<div class="tile click" data-go="#/trip/${t.id}" style="margin-bottom:10px"><div style="display:flex;justify-content:space-between;gap:10px;align-items:flex-start">
      <div style="min-width:0"><div class="k">${t.vj ? esc(t.vj) : 'Sin solicitud'} · OT ${esc(t.ot || '—')}</div><div class="b" style="font-size:16px;margin-top:2px">${esc(destino(t))}</div>
      <div class="n">${fdate(t.from)} – ${fdate(t.to)} · ${ex.length} ticket${ex.length === 1 ? '' : 's'}</div></div>${chip(t.status)}</div><div class="v" style="font-size:24px;margin-top:8px">${eur(sum(ex))}</div></div>`);
  }
  layout(`<h1 class="ttl">Mis hojas</h1><div class="sub">Hola, ${esc(u.name.split(' ')[0])}.</div>${cards.join('') || '<div class="empty">Aún no tienes ninguna hoja.<br>Crea una para empezar a añadir tickets.</div>'}
  <button class="btn fabpill" data-go="#/newtrip">${ic('plus', 18)} Nueva hoja</button>`, { kicker: 'Gastos de viaje' });
}

async function viewNewTrip(u) {
  const used = new Set((await DB.getAll('trips')).filter(t => t.userId === u.id && t.vj).map(t => t.vj));
  const avail = (await API.approvedTrips(u.id)).filter(v => !used.has(v.vj));
  layout(`<h1 class="ttl">Nueva hoja</h1><div class="sub">Un viaje, una hoja de gastos.</div>
  <form id="f"><label class="f" for="sel" id="sellbl">Viaje aprobado</label>
  <select id="sel" required><option value="">Elige el viaje…</option>${avail.map(v => `<option value="${v.vj}">${esc(v.vj)} · ${esc(v.destino)} · ${fdate(v.from)}</option>`).join('')}<option value="__none">Gasto sin solicitud de viaje</option></select>
  <div id="info" class="mu" style="margin:8px 4px 0"></div>
  <div id="man" hidden><label class="f" for="vjm">Código del viaje (VJ-xxxx)</label><input id="vjm" type="text" maxlength="10" placeholder="Ej.: VJ-0007" pattern="[Vv][Jj]-\\d{3,5}" title="Formato VJ-0007"><div class="mu" style="margin:6px 4px 0">Si tu viaje se aprobó en «Viajes de empresa», pon su código. Si no, déjalo vacío.</div>
  <label class="f" for="n">Descripción</label><input id="n" type="text" maxlength="80" placeholder="Ej.: Desplazamiento a tienda">
  <label class="f" for="ot">OT a la que se carga el gasto</label><input id="ot" type="text" maxlength="20" placeholder="Ej.: OT26/309877" pattern="[A-Za-z0-9\\-_/]+" title="Solo letras, números y guiones">
  <label class="f" for="a">Desde</label><input id="a" type="date" value="${today()}"><label class="f" for="z">Hasta</label><input id="z" type="date" value="${today()}">
  <label class="chk"><input type="checkbox" id="intlm"> Viaje internacional</label><label class="chk"><input type="checkbox" id="cochem"> Con coche de alquiler</label>
  <div class="hint info">Sin código de viaje, Administración verá la hoja marcada como «sin solicitud».</div></div>
  <div style="margin-top:20px"><button class="btn">Crear hoja</button></div></form>${avail.length ? '' : '<div class="hint info">No tienes viajes aprobados pendientes de hoja de gasto.</div>'}`, { back: '#/', kicker: 'Nueva hoja' });
  const pick = () => {
    const v = avail.find(x => x.vj === sel.value); man.hidden = sel.value !== '__none';
    n.required = ot.required = a.required = z.required = sel.value === '__none';
    info.innerHTML = v ? `<b>${esc(v.tipo)}</b> · ${esc(v.destino)}<br>OT ${esc(v.ot)} · ${fdate(v.from)} – ${fdate(v.to)}<br>Viajeros: ${esc(v.viajeros.join(', '))}<br>${v.internacional ? 'Internacional (límite 50 €/día en comida + cena)' : 'Nacional (límite 35 €/día en comida + cena)'}${v.coche ? '<br>🚗 Coche de alquiler: devuelve el depósito lleno; las penalizaciones las asume el empleado.' : ''}` : '';
  };
  sel.onchange = pick;
  if (!avail.length) { sel.value = '__none'; sel.hidden = true; sellbl.hidden = true; pick(); }
  f.onsubmit = async ev => {
    ev.preventDefault();
    const v = avail.find(x => x.vj === sel.value);
    let t;
    if (v) t = { id: DB.uid(), userId: u.id, userName: u.name, vj: v.vj, name: `${v.vj} · ${v.destino}`, ot: v.ot, from: v.from, to: v.to, viajeros: v.viajeros, internacional: v.internacional, coche: v.coche, equipo: u.equipo || '', dept: deptDeEquipo(u.equipo || ''), status: 'borrador', comment: '', createdAt: Date.now() };
    else {
      if (z.value < a.value) return toast('La fecha final es anterior a la inicial');
      t = { id: DB.uid(), userId: u.id, userName: u.name, vj: vjm.value.trim().toUpperCase(), name: n.value.trim(), ot: ot.value.trim(), from: a.value, to: z.value, viajeros: [u.name], internacional: intlm.checked, coche: cochem.checked, equipo: u.equipo || '', dept: deptDeEquipo(u.equipo || ''), status: 'borrador', comment: '', createdAt: Date.now() };
    }
    await DB.put('trips', t); location.hash = '#/trip/' + t.id;
  };
}

/* ---------- Hoja del viaje ---------- */
async function viewTrip(u, id, auto) {
  const t = await DB.get('trips', id);
  if (!t || t.userId !== u.id) return (location.hash = '#/');
  const ex = (await DB.byTrip(id)).sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt);
  const editable = t.status === 'borrador' || t.status === 'devuelta';
  const ev = evaluar(t, ex);
  const total = sum(ex), reemb = sum(ex.filter(reembolsable));
  const porPago = PAYS.map(p => ({ ...p, total: sum(ex.filter(e => e.pay === p.v)) }));
  const dias = [...new Set(ex.map(e => e.date))];
  const lista = await Promise.all(dias.map(async d => {
    const items = await Promise.all(ex.filter(e => e.date === d).map(async e => {
      const p = payOf(e.pay);
      return `<div class="it" data-go="#/exp/${e.id}">${e.photos[0] ? `<img class="th" src="${await photoUrl(e.photos[0])}" alt="Ticket">` : `<span class="th">${ic('rec', 18)}</span>`}
        <div class="tx"><b>${esc(e.category)}</b><div class="m">${p ? ic(p.icono, 12) + esc(p.corto) : ''}</div>${(ev.avisos[e.id] || []).map(m => `<div class="w2">⚠ ${esc(m)}</div>`).join('')}</div><span class="amt">${eur(e.amount)}</span></div>`;
    }));
    return `<div class="day">${esc(fday(d))}</div><div class="grp">${items.join('')}</div>`;
  }));
  const cuenta = t.iban
    ? `<div class="hint info">Reembolso en <b>${enmascarar(t.iban)}</b>${editable ? ` · <a href="#/iban/${t.id}">cambiar</a>` : ''}</div>`
    : (ex.some(reembolsable) && editable ? '<div class="hint info">Al enviar la hoja te pediremos tu cuenta para el reembolso.</div>' : '');
  const mail = API.ADMIN_EMAIL ? `mailto:${API.ADMIN_EMAIL}?subject=${encodeURIComponent(`Hoja de gastos · ${t.name} · ${u.name}`)}&body=${encodeURIComponent('Adjunto el paquete de la hoja de gastos (ZIP con el Excel y las fotos de los tickets).')}` : '';
  const nav = editable ? `<nav class="nav"><a href="#/" class="on">${ic('list', 20)}<span>Hojas</span></a><a class="fab2" href="#/new/${t.id}" aria-label="Añadir ticket">${ic('cam', 27)}</a><button id="navsend" ${ex.length ? '' : 'disabled'}>${ic('send', 20)}<span>Enviar</span></button></nav>` : `<nav class="nav" style="max-width:260px"><a href="#/" class="on">${ic('list', 20)}<span>Mis hojas</span></a></nav>`;
  layout(`<h1 class="ttl">${esc(destino(t))}</h1><div class="sub">${fdate(t.from)} – ${fdate(t.to)} · OT ${esc(t.ot || '—')}${t.viajeros && t.viajeros.length > 1 ? ' · ' + esc(t.viajeros.join(', ')) : ''}</div>
  <div class="bento"><div class="tile"><div class="k">Total</div><div class="v">${eur(total)}</div><div class="n">${ex.length} ticket${ex.length === 1 ? '' : 's'}</div></div>
  <div class="tile nv"><div class="k">A reembolsar</div><div class="v">${eur(reemb)}</div><div class="n">tarjeta propia y efectivo</div></div></div>
  ${total > 0 ? `<div><div class="bar">${porPago.filter(p => p.total > 0).map(p => `<i style="width:${(p.total / total * 100).toFixed(1)}%;background:${p.v === 'propia' ? 'linear-gradient(90deg,#3910ff,#0086ff)' : p.color}"></i>`).join('')}</div>
  <div class="leg">${porPago.filter(p => p.total > 0).map(p => `<span><b style="background:${p.color}"></b>${esc(p.corto)} ${eur(p.total)}</span>`).join('')}</div></div>` : ''}
  ${t.status === 'devuelta' ? `<div class="hint bad"><b>El COO la ha devuelto:</b> ${esc(t.comment || 'sin comentario')}</div>` : ''}
  ${cuenta}${t.coche ? '<div class="hint info">🚗 Coche de alquiler: depósito lleno al devolverlo; penalizaciones a cargo del empleado.</div>' : ''}
  <div class="sec"><span>Tickets</span>${ev.excesoTotal > 0 ? `<span class="chip w">⚠ ${eur(ev.excesoTotal)} sobre política</span>` : chip(t.status)}</div>
  ${lista.join('') || `<div class="empty">Sin tickets todavía.<br>Pulsa el botón de la cámara para añadir el primero.</div>`}
  ${API.MODE === 'pilot' && t.status === 'enviada' ? `<div class="hint info" style="margin-top:16px"><b>Hoja marcada como enviada.</b> La app no envía correos: el paquete se comparte desde tu móvil (correo, Teams…) o se descarga como ZIP. Si no ha llegado, genéralo de nuevo${mail ? ' y adjúntalo a un correo' : ''}.</div>
    <button class="btn sec" id="resend">Volver a generar el paquete</button>${mail ? `<a class="btn ghost" href="${mail}">${ic('send', 16)} Abrir correo a ${esc(API.ADMIN_EMAIL)}</a>` : ''}` : ''}
  ${API.MODE === 'demo' && t.status === 'enviada' ? '<div class="hint info"><b>Solo prueba.</b> En producción decide el COO desde «Viajes de empresa» (OO): <button id="simok">simular aprobación</button> · <button id="simrj">simular devolución</button></div>' : ''}
  ${editable ? `<div style="margin-top:20px"><button class="btn" id="send" ${ex.length ? '' : 'disabled'}>${API.MODE === 'pilot' ? 'Preparar envío a Administración' : 'Enviar para aprobación'}</button><button class="btn ghost bad" id="rm">Eliminar hoja</button></div>` : ''}`,
    { back: '#/', kicker: t.vj || 'Sin solicitud', nav });
  const ns = document.getElementById('navsend'); if (ns) ns.onclick = () => document.getElementById('send')?.click();
  const so = document.getElementById('simok'), sr = document.getElementById('simrj');
  if (so) so.onclick = async () => { await DB.put('trips', { ...t, status: 'aprobada', decidedBy: 'COO (simulado)', decidedAt: Date.now() }); viewTrip(u, id); };
  if (sr) sr.onclick = async () => { const c = prompt('Motivo de la devolución:'); if (c) { await DB.put('trips', { ...t, status: 'devuelta', comment: c.trim(), decidedBy: 'COO (simulado)', decidedAt: Date.now() }); viewTrip(u, id); } };
  const prepararPaquete = async () => {
    const blobs = {}; for (const e of ex) for (const pid of e.photos) blobs[pid] = (await DB.get('photos', pid))?.blob;
    const pk = await construirPaquete({ user: u, trip: t, expenses: ex, blobs, payTxt, reembolsable, ev });
    const btn = document.getElementById('send') || document.getElementById('resend');
    btn.disabled = false; btn.innerHTML = `${ic('send', 17)} Compartir paquete con Administración`;
    const ns2 = document.getElementById('navsend'); if (ns2) ns2.disabled = false;
    btn.onclick = async () => {
      const res = await entregar(pk.blob, pk.nombre, `Hoja de gastos · ${t.name} · ${u.name}`);
      if (res === 'cancelado') return toast('Envío cancelado: no se ha enviado nada');
      if (t.status !== 'enviada') await DB.put('trips', { ...t, status: 'enviada', sentAt: Date.now() });
      toast(res === 'compartido' ? 'Paquete compartido: comprueba que lo has enviado' : 'ZIP descargado: adjúntalo a un correo para Administración'); viewTrip(u, id);
    };
    toast('Paquete listo (' + pk.ficheros + ' ficheros). Pulsa Compartir.');
  };
  const rs = document.getElementById('resend'); if (rs) rs.onclick = prepararPaquete;
  const s = document.getElementById('send');
  if (s) s.onclick = async () => {
    if (ex.some(reembolsable) && !t.iban) { location.hash = '#/iban/' + t.id + '/enviar'; return; }
    if (API.MODE === 'pilot') return prepararPaquete();
    if (!confirm(`¿Enviar la hoja con ${ex.length} tickets (${eur(sum(ex))}) para aprobación? Ya no podrás editarla.`)) return;
    await API.pushSheet(t, ex); await DB.put('trips', { ...t, status: 'enviada', sentAt: Date.now() }); toast('Hoja enviada'); location.hash = '#/';
  };
  if (auto && s && API.MODE === 'pilot') prepararPaquete();
  const r = document.getElementById('rm');
  if (r) r.onclick = async () => {
    if (!confirm('¿Eliminar la hoja y todos sus tickets?')) return;
    for (const e of ex) { for (const p of e.photos) await DB.del('photos', p); await DB.del('expenses', e.id); }
    await DB.del('trips', t.id); location.hash = '#/';
  };
}

/* ---------- Cuenta para el reembolso ---------- */
async function viewIban(u, id, alEnviar) {
  const t = await DB.get('trips', id);
  if (!t || t.userId !== u.id || !(t.status === 'borrador' || t.status === 'devuelta')) return (location.hash = '#/');
  const prevT = (await DB.getAll('trips')).filter(x => x.userId === u.id && x.iban).sort((a, b) => (b.ibanAt || 0) - (a.ibanAt || 0))[0];
  const pre = t.iban ? { iban: t.iban, titular: t.ibanTitular } : prevT ? { iban: prevT.iban, titular: prevT.ibanTitular } : {};
  layout(`<h1 class="ttl">Tu cuenta</h1><div class="sub">${alEnviar ? 'Para enviar la hoja necesitamos la cuenta donde recibirás el reembolso de lo que pagaste tú.' : 'Cuenta donde recibirás el reembolso.'}</div>
  <form id="f">${ibanBlock(pre, u.name)}<div style="margin-top:18px"><button class="btn">${alEnviar ? 'Guardar y continuar con el envío' : 'Guardar cuenta'}</button></div></form>`, { back: '#/trip/' + id, kicker: 'Reembolso' });
  ibanbox.hidden = false; bindIbanLive();
  f.onsubmit = async ev => {
    ev.preventDefault(); const r = readIban(); if (!r.ok) return toast(r.error);
    await DB.put('trips', { ...t, iban: r.iban, ibanTitular: r.titular, ibanAt: Date.now() }); toast('Cuenta guardada'); location.hash = '#/trip/' + id + (alEnviar ? '/enviar' : ''); if (alEnviar) route();
  };
}

/* ---------- Ticket ---------- */
async function viewExpenseForm(u, tripId, expId) {
  const old = expId ? await DB.get('expenses', expId) : null;
  const t = await DB.get('trips', old ? old.tripId : tripId);
  if (!t || t.userId !== u.id) return (location.hash = '#/');
  const editable = t.status === 'borrador' || t.status === 'devuelta';
  let photos = old ? [...old.photos] : [];      // ids ya guardados
  let fresh = [];                               // blobs nuevos {id, blob}
  const others = (await DB.byTrip(t.id)).filter(x => !old || x.id !== old.id);
  const clamp = d => (t.from && d < t.from ? t.from : t.to && d > t.to ? t.to : d);
  const e0 = old || { date: clamp(today()), category: CATS[0], pay: '', amount: '', note: '' };
  layout(`<form id="f" ${editable ? '' : 'inert'}>
  <div class="vf"><span class="cn"></span><span class="cn"></span><span class="cn"></span><span class="cn"></span>
    <a class="rb bk" href="#/trip/${t.id}" aria-label="Volver">${ic('back', 16)}</a><span class="vt">${old ? 'Ticket' : 'Nuevo ticket'} · ${esc(destino(t))}</span>
    <div class="thumbs" id="th"></div><span id="vmsg">Fotografía el ticket</span>
    <button type="button" class="galbtn" id="gal" aria-label="Elegir de la galería">${ic('img', 19)}</button>
    <button type="button" class="shutter" id="cam" aria-label="Hacer foto">${ic('cam', 26)}</button></div>
  <input type="file" id="fc" accept="image/*" capture="environment" hidden><input type="file" id="fg" accept="image/*" multiple hidden>
  <div class="sheet">
    <div class="amtbig"><input id="am" type="text" class="amount" inputmode="decimal" autocomplete="off" placeholder="0,00" aria-label="Importe en euros" value="${old ? String(old.amount).replace('.', ',') : ''}" required><span>€</span></div>
    <div class="cats" role="radiogroup" aria-label="Categoría">${CATS.map((c, i) => `<input type="radio" name="cat" id="c${i}" value="${c}" ${c === e0.category ? 'checked' : ''}><label for="c${i}">${c}</label>`).join('')}</div>
    <div class="pay" role="radiogroup" aria-label="¿Cómo se pagó?">${PAYS.map(p => `<input type="radio" name="pay" id="p-${p.v}" value="${p.v}" ${p.v === e0.pay ? 'checked' : ''} required><label for="p-${p.v}">${ic(p.icono, 22)}<span>${p.corto}</span></label>`).join('')}</div>
    <div class="mu" id="payhint" style="margin:8px 4px 0"></div><div id="polhint" style="color:var(--warn);font-size:12.5px;margin:6px 4px 0"></div>
    <label class="f" for="dt">Fecha del ticket</label><input id="dt" type="date" value="${e0.date}" required>
    <label class="f" for="nt">Comentario (opcional)</label><textarea id="nt" maxlength="300" placeholder="Ej.: cena con cliente, 2 personas">${esc(e0.note)}</textarea>
    ${editable ? `<button class="btn">Guardar ticket</button>${old ? '<button type="button" class="btn ghost bad" id="del">Eliminar ticket</button>' : ''}` : ''}
  </div></form>`, { bare: true });

  const thumbs = async () => {
    const all = [...photos.map(id => ({ id })), ...fresh];
    th.innerHTML = ''; vmsg.hidden = all.length > 0;
    for (const p of all) {
      const im = new Image(); im.alt = 'Ticket'; im.className = 'th';
      im.src = p.blob ? URL.createObjectURL(p.blob) : await photoUrl(p.id); urls.push(im.src);
      im.onclick = () => { const l = document.createElement('div'); l.className = 'lb'; l.innerHTML = `<img src="${im.src}" alt="Ticket">`; l.onclick = () => l.remove(); document.body.append(l); };
      th.append(im);
    }
  };
  const add = async files => { for (const f of files) fresh.push({ id: DB.uid(), blob: await compress(f) }); thumbs(); };
  cam.onclick = () => fc.click(); gal.onclick = () => fg.click();
  fc.onchange = () => add(fc.files); fg.onchange = () => add(fg.files);
  const hint = () => { const p = payOf(f.pay.value); payhint.textContent = p ? (p.reembolsa ? 'Se te reembolsará este importe. La cuenta te la pediremos al enviar la hoja.' : 'Pagado por la empresa: no se reembolsa.') : ''; };
  f.querySelectorAll('[name=pay]').forEach(r => r.onchange = hint); hint();
  const pol = () => { const c = { id: '_n', amount: parseAmount(am.value) || 0, date: dt.value, category: f.cat.value }; polhint.innerHTML = (evaluar(t, [...others, c]).avisos._n || []).map(m => '⚠ ' + esc(m)).join('<br>'); };
  am.oninput = dt.onchange = pol; f.querySelectorAll('[name=cat]').forEach(r => r.onchange = pol); pol();
  thumbs();

  const d = document.getElementById('del');
  if (d) d.onclick = async () => { if (!confirm('¿Eliminar este ticket?')) return; for (const p of old.photos) await DB.del('photos', p); await DB.del('expenses', old.id); location.hash = '#/trip/' + t.id; };
  f.onsubmit = async ev => {
    ev.preventDefault();
    const amount = parseAmount(am.value);
    if (!(amount > 0)) return toast('Indica un importe válido');
    if (!f.pay.value) return toast('Indica cómo se pagó');
    if (!photos.length && !fresh.length) return toast('Añade al menos una foto del ticket');
    for (const p of fresh) await DB.put('photos', p);
    const e = { id: old ? old.id : DB.uid(), tripId: t.id, userId: u.id, amount, date: dt.value, category: f.cat.value, pay: f.pay.value, note: nt.value.trim(), photos: [...photos, ...fresh.map(p => p.id)], createdAt: old ? old.createdAt : Date.now() };
    await DB.put('expenses', e); toast('Ticket guardado'); location.hash = '#/trip/' + t.id;
  };
}

/* ---------- Router ---------- */
function bindGo() { $app.querySelectorAll('[data-go]').forEach(el => el.onclick = () => (location.hash = el.dataset.go)); }
async function route() {
  const u = API.currentUser(); const [, a, b, c] = (location.hash || '#/').slice(1).split('/');
  freeUrls();
  try {
    if (!u) return viewLogin();
    if (a === 'newtrip') await viewNewTrip(u);
    else if (a === 'trip') await viewTrip(u, b, c === 'enviar');
    else if (a === 'iban') await viewIban(u, b, c === 'enviar');
    else if (a === 'new') await viewExpenseForm(u, b);
    else if (a === 'exp') await viewExpenseForm(u, null, b);
    else await viewHome(u);
    bindGo();
    window.scrollTo(0, 0);
  } catch (e) { console.error(e); toast('Error: ' + e.message); }
}
addEventListener('hashchange', route);
route();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
