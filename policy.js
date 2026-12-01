// Política de viajes (la misma que muestra la maqueta «Viajes de empresa»).
// Los límites son AVISOS, no bloqueos: el ticket se guarda y Administración ve el exceso.
// Interpretación a confirmar: «Comida 15 €» = límite por ticket de comida;
// «Comida + cena» = límite por día (35 € nacional / 50 € internacional); «Desayuno 5 €» solo si no está incluido en el hotel.
export const LIMITES = { desayuno: 5, comida: 15, diaNacional: 35, diaInternacional: 50 };

const r2 = n => Math.round(n * 100) / 100;

/**
 * @param {{from:string,to:string,internacional?:boolean}} trip
 * @param {{id:string,amount:number,date:string,category:string}[]} expenses
 * @returns {{avisos:Object<string,string[]>, excesoTotal:number, excesoPorTicket:Object<string,number>, dias:{date:string,total:number,limite:number,exceso:number}[]}}
 */
export function evaluar(trip, expenses) {
  const avisos = {}, excesoPorTicket = {};
  const add = (id, m) => (avisos[id] ||= []).push(m);
  const limDia = trip.internacional ? LIMITES.diaInternacional : LIMITES.diaNacional;
  let excesoTotal = 0;

  for (const e of expenses) {
    if (trip.from && trip.to && (e.date < trip.from || e.date > trip.to)) add(e.id, 'Fecha fuera de las fechas del viaje');
    if (e.category === 'Desayuno' && e.amount > LIMITES.desayuno) {
      const x = r2(e.amount - LIMITES.desayuno); add(e.id, `Desayuno supera ${LIMITES.desayuno} € (exceso ${x.toFixed(2).replace('.', ',')} €)`); excesoPorTicket[e.id] = x;
    }
  }
  const porDia = {};
  for (const e of expenses) if (e.category === 'Comida' || e.category === 'Cena') (porDia[e.date] ||= []).push(e);
  const dias = [];
  for (const [date, list] of Object.entries(porDia)) {
    const total = r2(list.reduce((t, e) => t + e.amount, 0));
    const porTicket = list.filter(e => e.category === 'Comida' && e.amount > LIMITES.comida);
    const exTickets = r2(porTicket.reduce((t, e) => t + e.amount - LIMITES.comida, 0));
    const exDia = r2(Math.max(0, total - limDia));
    const exceso = Math.max(exTickets, exDia);          // sin doble cómputo
    for (const e of porTicket) { const x = r2(e.amount - LIMITES.comida); add(e.id, `Comida supera ${LIMITES.comida} € (exceso ${x.toFixed(2).replace('.', ',')} €)`); excesoPorTicket[e.id] = x; }
    if (exDia > 0) for (const e of list) add(e.id, `Comida + cena del día suman ${total.toFixed(2).replace('.', ',')} € (límite ${limDia} €)`);
    dias.push({ date, total, limite: limDia, exceso });
    excesoTotal += exceso;
  }
  excesoTotal = r2(excesoTotal + expenses.filter(e => e.category === 'Desayuno').reduce((t, e) => t + (excesoPorTicket[e.id] || 0), 0));
  return { avisos, excesoTotal, excesoPorTicket, dias };
}

// Equipo del empleado (users.equipo_id) -> departamento. EQ01–EQ11 = Operaciones: las aprueba el COO.
export const deptDeEquipo = id => (/^EQ(0[1-9]|1[01])$/.test(id) ? 'ops' : id === 'COM' || id === 'SALES' ? 'sales' : id === 'QC' ? 'qc' : 'otros');
