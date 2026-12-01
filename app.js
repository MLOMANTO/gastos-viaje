import * as DB from './db.js';
import * as API from './api.js';
import { evaluar, deptDeEquipo } from './policy.js';
import { validarIban, formatearIban, enmascarar } from './iban.js';
import { construirPaquete, entregar } from './paquete.js';

const CATS = ['Transporte', 'Alojamiento', 'Desayuno', 'Comida', 'Cena', 'Combustible', 'Parking/Peaje', 'Material', 'Otros'];
const PAYS = [
  { v: 'empresa', t: 'Tarjeta de la empresa', reembolsa: false },
  { v: 'propia', t: 'Tarjeta propia', reembolsa: true },
  { v: 'efectivo', t: 'Efectivo', reembolsa: true },
];
const payTxt = v => (PAYS.find(p => p.v === v) || {}).t || '—';
const STATUS = { borrador: 'Borrador', enviada: 'Pendiente del COO', aprobada: 'Aprobada', devuelta: 'Devuelta' };

const $app = document.getElementById('app');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const eur = n => new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' }).format(n || 0);
const fdate = iso => iso ? iso.split('-').reverse().join('/') : '';
const today = () => new Date().toISOString().slice(0, 10);
const sum = a => Math.round(a.reduce((t, x) => t + x.amount, 0) * 100) / 100;
const parseAmount = s => { s = String(s).replace(/\s/g, ''); if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.'); const n = parseFloat(s); return isFinite(n) ? Math.round(n * 100) / 100 : NaN; };
function toast(m) { const t = document.getElementById('toast'); t.textContent = m; t.classList.add('on'); setTimeout(() => t.classList.remove('on'), 2200); }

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

function layout(title, body, { back, wide, actions = '' } = {}) {
  $app.className = wide ? 'wide' : '';
  const u = API.currentUser();
  $app.innerHTML = `<header class="bar">${back ? `<a href="${back}" aria-label="Volver">←</a>` : ''}<h1>${esc(title)}</h1>${actions}${u ? `<button id="out" title="${esc(u.name)}">Salir</button>` : ''}</header><main>${body}</main>`;
  const o = document.getElementById('out'); if (o) o.onclick = () => { API.logout(); location.hash = '#/login'; };
}
const polHtml = ev => ev.excesoTotal > 0 ? `<div class="hint" style="background:#fee4e2;color:#b42318"><b>Supera la política de viajes en ${eur(ev.excesoTotal)}.</b> Se envía igualmente; quien la apruebe lo verá.</div>` : '';
const reembolsable = e => !!PAYS.find(p => p.v === e.pay)?.reembolsa;
const ibanBlock = (pre, name) => `<div class="ibanbox" id="ibanbox" hidden><div class="b">Cuenta para tu reembolso</div>
  <div class="mu">Has pagado tú: indica la cuenta donde quieres recibir el importe.</div>
  <label class="f" for="ibt">Titular de la cuenta</label><input id="ibt" type="text" autocomplete="off" maxlength="80" value="${esc(pre.titular || name)}">
  <label class="f" for="ib">IBAN</label><input id="ib" type="text" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="ES00 0000 0000 0000 0000 0000" value="${esc(formatearIban(pre.iban || ''))}">
  <div class="mu" id="ibmsg" style="min-height:1.3em"></div>
  <label class="f" for="ib2">Repite el IBAN para confirmarlo</label><input id="ib2" type="text" autocomplete="off" autocapitalize="characters" spellcheck="false">
  <label class="f" style="display:flex;gap:10px;align-items:flex-start;font-weight:500"><input type="checkbox" id="ibc" style="width:22px;height:22px;margin-top:2px;flex:none"> Confirmo que esta cuenta es mía y que los datos son correctos.</label></div>`;
function bindIbanLive() {
  const msg = () => { const v = ib.value.replace(/\s/g, ''); if (v.length < 5) { ibmsg.textContent = ''; return; } const r = validarIban(ib.value); ibmsg.style.color = r.ok ? '#157347' : '#b42318'; ibmsg.textContent = r.ok ? '✔ IBAN válido: ' + formatearIban(r.iban) : r.error; };
  ib.oninput = msg; msg();
}
function readIban() {
  const r = validarIban(ib.value); if (!r.ok) return { ok: false, error: r.error };
  if (validarIban(ib2.value).iban !== r.iban) return { ok: false, error: 'Los dos IBAN no coinciden' };
  if (!ibt.value.trim()) return { ok: false, error: 'Indica el titular de la cuenta' };
  if (!ibc.checked) return { ok: false, error: 'Confirma que la cuenta es tuya' };
  return { ok: true, iban: r.iban, titular: ibt.value.trim() };
}
const badge = s => `<span class="badge s-${s}">${STATUS[s]}</span>`;

/* ---------- Login ---------- */
function viewLoginPiloto() {
  $app.className = '';
  const eq = Array.from({ length: 11 }, (_, i) => `<option value="EQ${String(i + 1).padStart(2, '0')}">Equipo ${i + 1}</option>`).join('');
  $app.innerHTML = `<div class="login"><img class="logo" src="icons/icon-192.png" alt=""><h1 style="text-align:center;margin:0 0 4px">Gastos de viaje</h1>
  <p class="mu" style="text-align:center;margin:0 0 20px">Versión piloto · tus datos se guardan solo en este móvil</p>
  <form id="f"><label class="f" for="pn">Nombre y apellidos</label><input id="pn" type="text" autocomplete="name" required maxlength="80">
  <label class="f" for="pe">Correo de Optima</label><input id="pe" type="email" autocomplete="email" required>
  <label class="f" for="pq">Equipo</label><select id="pq" required><option value="">Elige tu equipo…</option><optgroup label="Operaciones">${eq}</optgroup><optgroup label="Otros"><option value="COM">Comercial</option><option value="QC">Quality</option><option value="OTRO">Otro departamento</option></optgroup></select>
  <div class="err" id="err"></div><button class="btn block">Entrar</button></form>
  <div class="hint">Piloto sin contraseña. Más adelante se entrará con tu usuario de OO. Si usas este móvil para más de una persona, cada una debe entrar con su correo.</div></div>`;
  f.onsubmit = ev => { ev.preventDefault(); try { API.loginPiloto({ name: pn.value, email: pe.value, equipo: pq.value }); location.hash = '#/'; route(); } catch (x) { err.textContent = x.message; } };
}
function viewLogin() {
  if (API.MODE === 'pilot') return viewLoginPiloto();
  $app.className = '';
  $app.innerHTML = `<div class="login"><img class="logo" src="icons/icon-192.png" alt=""><h1 style="text-align:center;margin:0 0 4px">Gastos de viaje</h1>
  <p class="mu" style="text-align:center;margin:0 0 20px">Entra con tu cuenta de Optima Operaciones</p>
  <form id="f"><label class="f" for="e">Correo</label><input id="e" type="email" autocomplete="username" required>
  <label class="f" for="p">Contraseña</label><input id="p" type="password" autocomplete="current-password" required>
  <div class="err" id="err"></div><button class="btn block">Entrar</button></form>
  ${API.MODE === 'demo' ? `<div class="hint"><b>Versión de prueba.</b> Contraseña <code>demo</code>. Usuarios: ${API.demoUsers().map(u => `<button data-e="${u.email}">${esc(u.email)}</button>`).join(' · ')}</div>` : ''}</div>`;
  $app.querySelectorAll('[data-e]').forEach(b => b.onclick = () => { e.value = b.dataset.e; p.value = 'demo'; });
  f.onsubmit = async ev => {
    ev.preventDefault();
    try { const u = await API.login(e.value, p.value); location.hash = '#/'; route(); }
    catch (x) { err.textContent = x.message; }
  };
}

/* ---------- Facility ---------- */
async function viewHome(u) {
  const trips = (await DB.getAll('trips')).filter(t => t.userId === u.id).sort((a, b) => b.createdAt - a.createdAt);
  const cards = [];
  for (const t of trips) {
    const ex = await DB.byTrip(t.id);
    cards.push(`<div class="card click" data-go="#/trip/${t.id}"><div class="row between"><span class="b">${esc(t.name)}</span>${badge(t.status)}</div>
    <div class="mu">${t.vj ? esc(t.vj) + ' · ' : ''}OT ${esc(t.ot || '—')} · ${fdate(t.from)} – ${fdate(t.to)} · ${ex.length} ticket${ex.length === 1 ? '' : 's'}</div><div class="big">${eur(sum(ex))}</div></div>`);
  }
  layout('Mis hojas de gasto', `<p class="mu">Hola, ${esc(u.name)}.</p>${cards.join('') || '<div class="empty">Aún no tienes ninguna hoja.<br>Crea una para empezar a añadir tickets.</div>'}
  <button class="btn fab" data-go="#/newtrip">＋ Nueva hoja</button>`);
}

async function viewNewTrip(u) {
  const used = new Set((await DB.getAll('trips')).filter(t => t.userId === u.id && t.vj).map(t => t.vj));
  const avail = (await API.approvedTrips(u.id)).filter(v => !used.has(v.vj));
  layout('Nueva hoja de gasto', `<form id="f" class="card"><label class="f" for="sel" id="sellbl">Viaje aprobado</label>
  <select id="sel" required><option value="">Elige el viaje…</option>${avail.map(v => `<option value="${v.vj}">${esc(v.vj)} · ${esc(v.destino)} · ${fdate(v.from)}</option>`).join('')}<option value="__none">Gasto sin solicitud de viaje</option></select>
  <div id="info" class="mu" style="margin-top:8px"></div>
  <div id="man" hidden><label class="f" for="vjm">Código del viaje (VJ-xxxx)</label><input id="vjm" type="text" maxlength="10" placeholder="Ej.: VJ-0007" pattern="[Vv][Jj]-\\d{3,5}" title="Formato VJ-0007"><div class="hint">Si tu viaje se aprobó en «Viajes de empresa», pon su código. Si no, déjalo vacío.</div>
  <label class="f" for="n">Descripción</label><input id="n" type="text" maxlength="80" placeholder="Ej.: Desplazamiento a tienda">
  <label class="f" for="ot">OT a la que se carga el gasto</label><input id="ot" type="text" maxlength="20" placeholder="Ej.: OT26/309877" pattern="[A-Za-z0-9\-_/]+" title="Solo letras, números y guiones">
  <label class="f" for="a">Desde</label><input id="a" type="date" value="${today()}"><label class="f" for="z">Hasta</label><input id="z" type="date" value="${today()}">
  <label class="f" style="display:flex;gap:10px;align-items:center;font-weight:500"><input type="checkbox" id="intlm" style="width:22px;height:22px"> Viaje internacional</label><label class="f" style="display:flex;gap:10px;align-items:center;font-weight:500"><input type="checkbox" id="cochem" style="width:22px;height:22px"> Con coche de alquiler</label>
  <div class="hint">Sin código de viaje, Administración verá la hoja marcada como «sin solicitud».</div></div>
  <br><button class="btn block">Crear hoja</button></form>${avail.length ? '' : '<div class="hint">No tienes viajes aprobados pendientes de hoja de gasto.</div>'}`, { back: '#/' });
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

async function viewTrip(u, id) {
  const t = await DB.get('trips', id);
  if (!t || t.userId !== u.id) return (location.hash = '#/');
  const ex = (await DB.byTrip(id)).sort((a, b) => b.date.localeCompare(a.date));
  const editable = t.status === 'borrador' || t.status === 'devuelta';
  const ev = evaluar(t, ex);
  const rows = await Promise.all(ex.map(async e => `<div class="card click" data-go="#/exp/${e.id}"><div class="row">
    ${e.photos[0] ? `<img class="th" src="${await photoUrl(e.photos[0])}" alt="Ticket">` : '<div class="th"></div>'}
    <div class="grow"><div class="b">${esc(e.category)}</div><div class="mu">${fdate(e.date)} · ${esc(payTxt(e.pay))}</div>${(ev.avisos[e.id] || []).map(m => `<div style="color:#b42318;font-size:.8rem">⚠ ${esc(m)}</div>`).join('')}</div><div class="b">${eur(e.amount)}</div></div></div>`));
  layout(t.name, `<div class="card"><div class="row between"><span class="mu">${t.vj ? esc(t.vj) + ' · ' : ''}OT ${esc(t.ot || '—')} · ${fdate(t.from)} – ${fdate(t.to)}</span>${badge(t.status)}</div>
  <div class="big">${eur(sum(ex))}</div><div class="mu">${ex.length} ticket${ex.length === 1 ? '' : 's'}${t.viajeros && t.viajeros.length > 1 ? ' · Viajeros: ' + esc(t.viajeros.join(', ')) : ''}</div>${t.iban ? `<div class="mu" style="margin-top:6px">Reembolso en <b>${enmascarar(t.iban)}</b>${editable ? ` · <a href="#/iban/${t.id}">cambiar</a>` : ''}</div>` : (ex.some(reembolsable) && editable ? `<div class="hint">Falta la cuenta para tu reembolso. <a href="#/iban/${t.id}">Indicar cuenta</a></div>` : '')}${polHtml(ev)}${t.coche ? '<div class="hint">🚗 Coche de alquiler: depósito lleno al devolverlo; penalizaciones a cargo del empleado.</div>' : ''}
  ${t.status === 'devuelta' ? `<div class="hint">El COO la ha devuelto: ${esc(t.comment || 'sin comentario')}</div>` : ''}</div>
  ${rows.join('') || '<div class="empty">Sin tickets todavía.</div>'}
  ${API.MODE === 'pilot' && t.status === 'enviada' ? `<div class="hint">Hoja enviada.${API.ADMIN_EMAIL ? ' Si no llegó, envía el paquete a ' + esc(API.ADMIN_EMAIL) + '.' : ''}</div><button class="btn block sec" id="resend">Volver a generar el paquete</button>` : ''}
  ${API.MODE === 'demo' && t.status === 'enviada' ? '<div class="hint"><b>Solo prueba.</b> En producción decide el COO desde «Viajes de empresa» (OO): <button id="simok">simular aprobación</button> · <button id="simrj">simular devolución</button></div>' : ''}
  ${editable ? `<button class="btn block ok" id="send" ${ex.length ? '' : 'disabled'}>${API.MODE === 'pilot' ? 'Preparar envío a Administración' : 'Enviar para aprobación'}</button><button class="btn block bad" id="rm" style="margin-top:10px">Eliminar hoja</button>
  <button class="btn fab" data-go="#/new/${t.id}">📷 Añadir ticket</button>` : ''}`, { back: '#/' });
  const so = document.getElementById('simok'), sr = document.getElementById('simrj');
  if (so) so.onclick = async () => { await DB.put('trips', { ...t, status: 'aprobada', decidedBy: 'COO (simulado)', decidedAt: Date.now() }); viewTrip(u, id); };
  if (sr) sr.onclick = async () => { const c = prompt('Motivo de la devolución:'); if (c) { await DB.put('trips', { ...t, status: 'devuelta', comment: c.trim(), decidedBy: 'COO (simulado)', decidedAt: Date.now() }); viewTrip(u, id); } };
  const prepararPaquete = async () => {
    const blobs = {}; for (const e of ex) for (const pid of e.photos) blobs[pid] = (await DB.get('photos', pid))?.blob;
    const pk = await construirPaquete({ user: u, trip: t, expenses: ex, blobs, payTxt, reembolsable, ev });
    const btn = document.getElementById('send') || document.getElementById('resend');
    btn.disabled = false; btn.textContent = '📤 Compartir paquete con Administración';
    btn.onclick = async () => {
      const res = await entregar(pk.blob, pk.nombre, `Hoja de gastos · ${t.name} · ${u.name}`);
      if (res === 'cancelado') return toast('Envío cancelado: no se ha enviado nada');
      if (t.status !== 'enviada') await DB.put('trips', { ...t, status: 'enviada', sentAt: Date.now() });
      toast(res === 'compartido' ? 'Paquete compartido' : 'Paquete descargado: envíalo a Administración'); viewTrip(u, id);
    };
    toast('Paquete listo (' + pk.ficheros + ' ficheros)');
  };
  const rs = document.getElementById('resend'); if (rs) rs.onclick = prepararPaquete;
  const s = document.getElementById('send');
  if (s) s.onclick = async () => {
    if (ex.some(reembolsable) && !t.iban) { toast('Indica tu cuenta para el reembolso'); location.hash = '#/iban/' + t.id; return; }
    if (API.MODE === 'pilot') return prepararPaquete();
    if (!confirm(`¿Enviar la hoja con ${ex.length} tickets (${eur(sum(ex))}) para aprobación? Ya no podrás editarla.`)) return;
    await API.pushSheet(t, ex); await DB.put('trips', { ...t, status: 'enviada', sentAt: Date.now() }); toast('Hoja enviada'); location.hash = '#/';
  };
  const r = document.getElementById('rm');
  if (r) r.onclick = async () => {
    if (!confirm('¿Eliminar la hoja y todos sus tickets?')) return;
    for (const e of ex) { for (const p of e.photos) await DB.del('photos', p); await DB.del('expenses', e.id); }
    await DB.del('trips', t.id); location.hash = '#/';
  };
}

async function viewIban(u, id) {
  const t = await DB.get('trips', id);
  if (!t || t.userId !== u.id || !(t.status === 'borrador' || t.status === 'devuelta')) return (location.hash = '#/');
  layout('Cuenta para el reembolso', `<form id="f" class="card">${ibanBlock({ iban: t.iban || '', titular: t.ibanTitular || '' }, u.name)}<br><button class="btn block">Guardar cuenta</button></form>`, { back: '#/trip/' + id });
  ibanbox.hidden = false; ibanbox.style.background = 'none'; ibanbox.style.padding = '0'; bindIbanLive();
  f.onsubmit = async ev => {
    ev.preventDefault(); const r = readIban(); if (!r.ok) return toast(r.error);
    await DB.put('trips', { ...t, iban: r.iban, ibanTitular: r.titular, ibanAt: Date.now() }); toast('Cuenta guardada'); location.hash = '#/trip/' + id;
  };
}

async function viewExpenseForm(u, tripId, expId) {
  const old = expId ? await DB.get('expenses', expId) : null;
  const t = await DB.get('trips', old ? old.tripId : tripId);
  if (!t || t.userId !== u.id) return (location.hash = '#/');
  const editable = t.status === 'borrador' || t.status === 'devuelta';
  let photos = old ? [...old.photos] : [];      // ids ya guardados
  let fresh = [];                               // blobs nuevos {id, blob}
  const prevT = (await DB.getAll('trips')).filter(x => x.userId === u.id && x.iban).sort((a, b) => (b.ibanAt || 0) - (a.ibanAt || 0))[0];
  const pre = prevT ? { iban: prevT.iban, titular: prevT.ibanTitular } : {};
  const others = (await DB.byTrip(t.id)).filter(x => !old || x.id !== old.id);
  const clamp = d => (t.from && d < t.from ? t.from : t.to && d > t.to ? t.to : d);
  const e0 = old || { date: clamp(today()), category: CATS[0], pay: '', amount: '', note: '' };
  layout(old ? 'Ticket' : 'Nuevo ticket', `<form id="f" ${editable ? '' : 'inert'}>
  <div class="card"><div class="photo-add"><button type="button" class="btn sec" id="cam">📷 Hacer foto</button><button type="button" class="btn sec" id="gal">🖼 Galería</button></div>
  <input type="file" id="fc" accept="image/*" capture="environment" hidden><input type="file" id="fg" accept="image/*" multiple hidden>
  <div class="thumbs" id="th"></div></div>
  <div class="card"><label class="f" for="am">Importe (€)</label><input id="am" class="amount" inputmode="decimal" placeholder="0,00" value="${old ? String(old.amount).replace('.', ',') : ''}" required>
  <label class="f" for="dt">Fecha del ticket</label><input id="dt" type="date" value="${e0.date}" required>
  <label class="f">Categoría</label><div class="chips">${CATS.map((c, i) => `<input type="radio" name="cat" id="c${i}" value="${c}" ${c === e0.category ? 'checked' : ''}><label for="c${i}">${c}</label>`).join('')}</div>
  <label class="f">¿Cómo se pagó?</label><div class="chips">${PAYS.map(p => `<input type="radio" name="pay" id="p-${p.v}" value="${p.v}" ${p.v === e0.pay ? 'checked' : ''} required><label for="p-${p.v}">${p.t}</label>`).join('')}</div>
  <div class="mu" id="payhint" style="margin-top:6px"></div><div id="polhint" style="color:#b42318;font-size:.88rem;margin-top:6px"></div>${ibanBlock(pre, u.name)}
  <label class="f" for="nt">Comentario (opcional)</label><textarea id="nt" maxlength="300" placeholder="Ej.: cena con cliente, 2 personas">${esc(e0.note)}</textarea></div>
  ${editable ? `<button class="btn block">Guardar ticket</button>${old ? '<button type="button" class="btn block bad" id="del" style="margin-top:10px">Eliminar ticket</button>' : ''}` : ''}</form>`, { back: '#/trip/' + t.id });

  const thumbs = async () => {
    const all = [...photos.map(id => ({ id })), ...fresh];
    th.innerHTML = '';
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
  const hint = () => { const p = PAYS.find(x => x.v === (f.pay.value)); payhint.textContent = p ? (p.reembolsa ? 'Se te reembolsará este importe.' : 'Pagado por la empresa: no se reembolsa.') : ''; ibanbox.hidden = !(p && p.reembolsa && !t.iban); if (p && p.reembolsa && t.iban) payhint.textContent += ' Cuenta: ' + enmascarar(t.iban) + '.'; };
  f.querySelectorAll('[name=pay]').forEach(r => r.onchange = hint); hint(); bindIbanLive();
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
    let tUpd = null;
    if (reembolsable({ pay: f.pay.value }) && !t.iban) { const r = readIban(); if (!r.ok) { ibanbox.hidden = false; return toast(r.error); } tUpd = { ...t, iban: r.iban, ibanTitular: r.titular, ibanAt: Date.now() }; }
    for (const p of fresh) await DB.put('photos', p);
    if (tUpd) await DB.put('trips', tUpd);
    const e = { id: old ? old.id : DB.uid(), tripId: t.id, userId: u.id, amount, date: dt.value, category: f.cat.value, pay: f.pay.value, note: nt.value.trim(), photos: [...photos, ...fresh.map(p => p.id)], createdAt: old ? old.createdAt : Date.now() };
    await DB.put('expenses', e); toast('Ticket guardado'); location.hash = '#/trip/' + t.id;
  };
}

/* ---------- Router ---------- */
function bindGo() { $app.querySelectorAll('[data-go]').forEach(el => el.onclick = () => (location.hash = el.dataset.go)); }
async function route() {
  const u = API.currentUser(); const [, a, b] = (location.hash || '#/').slice(1).split('/');
  freeUrls();
  try {
    if (!u) return viewLogin();
    if (a === 'newtrip') await viewNewTrip(u);
    else if (a === 'trip') await viewTrip(u, b);
    else if (a === 'iban') await viewIban(u, b);
    else if (a === 'new') await viewExpenseForm(u, b);
    else if (a === 'exp') await viewExpenseForm(u, null, b);
    else await viewHome(u);
    bindGo();
  } catch (e) { console.error(e); toast('Error: ' + e.message); }
}
addEventListener('hashchange', route);
route();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
