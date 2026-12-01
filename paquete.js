// Paquete de envío manual de la hoja de gastos (piloto): un ZIP con el Excel (CSV) y las fotos de los tickets.
// ZIP sin compresión («store»): las fotos ya son JPEG. Sin dependencias.
const enc = new TextEncoder();

const TABLA = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
export function crc32(u8) { let c = 0xFFFFFFFF; for (let i = 0; i < u8.length; i++) c = TABLA[(c ^ u8[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }

function dosFecha(d) {
  const t = ((d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)) & 0xFFFF;
  const f = (((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()) & 0xFFFF;
  return [t, f];
}

/** @param {{name:string,data:Uint8Array}[]} ficheros @returns {Blob} */
export function crearZip(ficheros, ahora = new Date()) {
  const [t, f] = dosFecha(ahora);
  const partes = [], central = [];
  let pos = 0;
  for (const { name, data } of ficheros) {
    const nom = enc.encode(name), crc = crc32(data);
    const loc = new DataView(new ArrayBuffer(30));
    loc.setUint32(0, 0x04034b50, true); loc.setUint16(4, 20, true); loc.setUint16(6, 0x0800, true); loc.setUint16(8, 0, true);
    loc.setUint16(10, t, true); loc.setUint16(12, f, true); loc.setUint32(14, crc, true);
    loc.setUint32(18, data.length, true); loc.setUint32(22, data.length, true); loc.setUint16(26, nom.length, true); loc.setUint16(28, 0, true);
    partes.push(loc.buffer, nom, data);
    const cd = new DataView(new ArrayBuffer(46));
    cd.setUint32(0, 0x02014b50, true); cd.setUint16(4, 20, true); cd.setUint16(6, 20, true); cd.setUint16(8, 0x0800, true); cd.setUint16(10, 0, true);
    cd.setUint16(12, t, true); cd.setUint16(14, f, true); cd.setUint32(16, crc, true); cd.setUint32(20, data.length, true); cd.setUint32(24, data.length, true);
    cd.setUint16(28, nom.length, true); cd.setUint32(42, pos, true);
    central.push(cd.buffer, nom);
    pos += 30 + nom.length + data.length;
  }
  const tamCentral = central.reduce((s, b) => s + (b.byteLength ?? b.length), 0);
  const fin = new DataView(new ArrayBuffer(22));
  fin.setUint32(0, 0x06054b50, true); fin.setUint16(8, ficheros.length, true); fin.setUint16(10, ficheros.length, true);
  fin.setUint32(12, tamCentral, true); fin.setUint32(16, pos, true);
  return new Blob([...partes, ...central, fin.buffer], { type: 'application/zip' });
}

const limpio = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w.-]+/g, '_').replace(/^_+|_+$/g, '');
const n2 = n => (Math.round((n || 0) * 100) / 100).toFixed(2).replace('.', ',');
const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
const fdate = iso => (iso ? iso.split('-').reverse().join('/') : '');
const extension = b => (b.type === 'image/png' ? 'png' : 'jpg');

/**
 * Construye el ZIP de la hoja.
 * @param {{user:{name:string,email?:string,equipo?:string}, trip:object, expenses:object[], blobs:Object<string,Blob>,
 *          payTxt:(v:string)=>string, reembolsable:(e:object)=>boolean, ev:{excesoPorTicket:Object<string,number>,excesoTotal:number}}} p
 */
export async function construirPaquete({ user, trip, expenses, blobs, payTxt, reembolsable, ev }) {
  const orden = [...expenses].sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt);
  const ficheros = [];
  const nombresFoto = {};
  let k = 0;
  for (const e of orden) {
    nombresFoto[e.id] = [];
    for (const pid of e.photos) {
      const b = blobs[pid]; if (!b) continue;
      const nom = `tickets/${String(++k).padStart(2, '0')}_${e.date}_${limpio(e.category)}_${n2(e.amount).replace(',', '-')}EUR.${extension(b)}`;
      ficheros.push({ name: nom, data: new Uint8Array(await b.arrayBuffer()) });
      nombresFoto[e.id].push(nom);
    }
  }
  const cab = ['Empleado', 'Correo', 'Equipo', 'Viaje', 'OT', 'Hoja', 'Nº', 'Fecha', 'Categoría', 'Medio de pago', 'A reembolsar', 'Importe EUR', 'Exceso política EUR', 'IBAN reembolso', 'Titular cuenta', 'Comentario', 'Fotos'];
  const filas = orden.map((e, i) => [q(user.name), q(user.email || ''), q(trip.equipo || user.equipo || ''), q(trip.vj || 'SIN SOLICITUD'), q(trip.ot || ''), q(trip.name), i + 1, fdate(e.date),
    q(e.category), q(payTxt(e.pay)), reembolsable(e) ? 'Sí' : 'No', n2(e.amount), n2(ev.excesoPorTicket[e.id] || 0),
    q(reembolsable(e) ? (trip.iban || '') : ''), q(reembolsable(e) ? (trip.ibanTitular || '') : ''), q(e.note), q((nombresFoto[e.id] || []).join(' | '))].join(';'));
  const total = orden.reduce((s, e) => s + e.amount, 0);
  filas.push(['', '', '', '', '', '', '', '', '', '', 'TOTAL', n2(total), n2(ev.excesoTotal), '', '', '', ''].join(';'));
  const csv = '﻿' + [cab.join(';'), ...filas].join('\r\n');
  ficheros.unshift({ name: 'hoja_de_gastos.csv', data: enc.encode(csv) });
  ficheros.push({ name: 'LEEME.txt', data: enc.encode(`Hoja de gastos de ${user.name}\r\nViaje: ${trip.vj || 'sin solicitud'} · OT ${trip.ot || '-'} · ${fdate(trip.from)} – ${fdate(trip.to)}\r\nAbre hoja_de_gastos.csv con Excel. Las fotos de los tickets están en la carpeta tickets.\r\nGenerado el ${new Date().toLocaleString('es-ES')} por la app de gastos de viaje (piloto).\r\n`) });
  const nombre = `Gastos_${limpio(trip.vj || 'OT' + (trip.ot || 'sin'))}_${limpio(user.name)}_${trip.from}.zip`;
  return { blob: crearZip(ficheros), nombre, ficheros: ficheros.length };
}

/** Comparte el ZIP con la hoja de compartir del móvil (correo, Teams…) o, si no hay, lo descarga. @returns {'compartido'|'descargado'|'cancelado'} */
export async function entregar(blob, nombre, titulo) {
  const file = new File([blob], nombre, { type: 'application/zip' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: titulo, text: titulo }); return 'compartido'; }
    catch (e) { if (e && e.name === 'AbortError') return 'cancelado'; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = nombre; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 8000);
  return 'descargado';
}
