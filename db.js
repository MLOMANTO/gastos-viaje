// Almacenamiento local (IndexedDB). Funciona sin conexión.
// Stores: trips (hojas de gasto), expenses (tickets), photos (blobs).
const NAME = 'gastos-viaje', VER = 1;
let dbp;

function open() {
  if (!dbp) dbp = new Promise((res, rej) => {
    const r = indexedDB.open(NAME, VER);
    r.onupgradeneeded = () => {
      const d = r.result;
      d.createObjectStore('trips', { keyPath: 'id' }).createIndex('userId', 'userId');
      d.createObjectStore('expenses', { keyPath: 'id' }).createIndex('tripId', 'tripId');
      d.createObjectStore('photos', { keyPath: 'id' });
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}
const wrap = req => new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });
async function store(name, mode = 'readonly') { return (await open()).transaction(name, mode).objectStore(name); }

export const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
export const getAll = async n => wrap((await store(n)).getAll());
export const get = async (n, id) => wrap((await store(n)).get(id));
export const put = async (n, v) => wrap((await store(n, 'readwrite')).put(v));
export const del = async (n, id) => wrap((await store(n, 'readwrite')).delete(id));
export const byTrip = async tripId => wrap((await store('expenses')).index('tripId').getAll(tripId));
