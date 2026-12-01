// Capa de autenticación y sincronización.
// VERSIÓN DE PRUEBA: usuarios de demostración y todo en local.
// PRODUCCIÓN: poner MODE='remote' y API_BASE al back de Optima Operaciones (OO).
//   - login:  POST {API_BASE}/auth/login {email, password} -> {token, user:{id,name,email,role}}
//     Es la MISMA cuenta de OO; el rol lo manda el back. Esta app es solo para facility; COO y Administración gestionan desde «Viajes de empresa» en OO.
//   - sync:   POST {API_BASE}/expense-sheets (hoja + tickets) y POST .../photos (multipart)
//   - Todas las llamadas llevan  Authorization: Bearer <token>.
//   - El token se guarda en sessionStorage/localStorage, nunca la contraseña.
// 'pilot' (por defecto): identificación sin contraseña y envío manual del paquete. '?demo' en la URL: usuarios y viajes de ejemplo. 'remote': back de OO.
export const MODE = (typeof location !== 'undefined' && new URLSearchParams(location.search).has('demo')) ? 'demo' : 'pilot';
export const ADMIN_EMAIL = 'miguel.lomanto@optimaretail.es';        // correo de Administración al que se envía el paquete en el piloto (rellenar)
export const API_BASE = '/api';        // se usará en modo remote

const KEY = 'gastos-session';

const DEMO_USERS = [
  { id: 'u-facility-1', name: 'Abdou Diallo', email: 'facility@optima.test', password: 'demo', role: 'facility', equipo: 'EQ04' },
  { id: 'u-facility-2', name: 'Lamine Sow',   email: 'facility2@optima.test', password: 'demo', role: 'facility', equipo: 'EQ07' },
];

export function currentUser() {
  try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; }
}
export function logout() { localStorage.removeItem(KEY); }

export async function login(email, password) {
  email = (email || '').trim().toLowerCase();
  if (MODE === 'remote') {
    const r = await fetch(`${API_BASE}/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    if (!r.ok) throw new Error('Usuario o contraseña incorrectos');
    const { token, user } = await r.json();
    localStorage.setItem(KEY, JSON.stringify({ ...user, token }));
    return user;
  }
  const u = DEMO_USERS.find(x => x.email === email && x.password === password);
  if (!u) throw new Error('Usuario o contraseña incorrectos');
  const { password: _p, ...safe } = u;
  localStorage.setItem(KEY, JSON.stringify(safe));
  return safe;
}

export function loginPiloto({ name, email, equipo }) {
  name = (name || '').trim().replace(/\s+/g, ' '); email = (email || '').trim().toLowerCase();
  if (name.length < 3) throw new Error('Escribe tu nombre y apellidos');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Escribe tu correo de Optima');
  if (!equipo) throw new Error('Elige tu equipo');
  const u = { id: 'p-' + email, name, email, role: 'facility', equipo };
  localStorage.setItem(KEY, JSON.stringify(u));
  return u;
}

export const demoUsers = () => DEMO_USERS.map(({ password, ...u }) => u);

// Viajes APROBADOS del usuario (origen: módulo «Viajes de empresa» de OO, estado Aprobado).
// PRODUCCIÓN: GET {API_BASE}/travel-requests?status=approved&mine=1 -> mismo formato.
// DEMO: ejemplos que reflejan la maqueta (VJ-0005, VJ-0007) más otros de prueba.
const DEMO_TRIPS = [
  { vj: 'VJ-0005', userId: 'u-facility-1', tipo: 'Intervención', destino: 'Sevilla', ot: 'OT26/309877', from: '2026-10-14', to: '2026-10-15', viajeros: ['Abdou Diallo', 'Jorge Martín'], internacional: false, coche: false, aprobadoPor: 'COO' },
  { vj: 'VJ-0007', userId: 'u-facility-1', tipo: 'Visita a cliente', destino: 'Lisboa', ot: 'OT26/310482', from: '2026-11-10', to: '2026-11-12', viajeros: ['Abdou Diallo'], internacional: true, coche: true, aprobadoPor: 'COO' },
  { vj: 'VJ-0010', userId: 'u-facility-2', tipo: 'Intervención', destino: 'Aarhus (Dinamarca)', ot: 'OT26/311507', from: '2026-11-09', to: '2026-11-12', viajeros: ['Lamine Sow'], internacional: true, coche: true, aprobadoPor: 'COO' },
  { vj: 'VJ-0012', userId: 'u-facility-2', tipo: 'Formación', destino: 'Bilbao', ot: 'OT26/311890', from: '2026-12-03', to: '2026-12-04', viajeros: ['Lamine Sow'], internacional: false, coche: false, aprobadoPor: 'Manager + CFO' },
];
export async function approvedTrips(userId) {
  if (MODE === 'remote') throw new Error('Pendiente: leer viajes aprobados del back de OO');
  if (MODE === 'pilot') return [];   // piloto: el viaje se indica a mano (código VJ opcional)
  return DEMO_TRIPS.filter(t => t.userId === userId);
}

// En producción: enviar la hoja al back. En demo no hace nada (Administración lee la misma base local).
export async function pushSheet(/* sheet, expenses, photos */) {
  if (MODE !== 'remote') return { ok: true };
  throw new Error('Sincronización remota pendiente de implementar');
}
