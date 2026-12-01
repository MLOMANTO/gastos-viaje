// Validación de IBAN (formato, longitud por país y dígitos de control ISO 7064 mod 97-10).
// Es validación de FORMATO: no comprueba que la cuenta exista ni que sea del titular.
const LONG = { ES: 24, PT: 25, FR: 27, DE: 22, IT: 27, DK: 18, GB: 22, NL: 18, BE: 16, AD: 24, IE: 22, LU: 20, AT: 20, CH: 21, SE: 24, NO: 15, FI: 18, PL: 28 };

export const normalizarIban = s => String(s ?? '').replace(/[\s.\-]/g, '').toUpperCase();

export function validarIban(entrada) {
  const v = normalizarIban(entrada);
  if (!v) return { ok: false, error: 'Indica tu IBAN' };
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]+$/.test(v)) return { ok: false, error: 'El IBAN debe empezar por 2 letras y 2 dígitos (ej.: ES…)' };
  const pais = v.slice(0, 2);
  const esperada = LONG[pais];
  if (esperada ? v.length !== esperada : (v.length < 15 || v.length > 34)) {
    return { ok: false, error: esperada ? `Un IBAN de ${pais} tiene ${esperada} caracteres (tiene ${v.length})` : 'Longitud de IBAN no válida' };
  }
  const movido = v.slice(4) + v.slice(0, 4);
  let resto = 0;
  for (const c of movido) {
    const n = c >= 'A' ? String(c.charCodeAt(0) - 55) : c;
    for (const d of n) resto = (resto * 10 + +d) % 97;
  }
  if (resto !== 1) return { ok: false, error: 'IBAN no válido: revisa los dígitos (no pasa la comprobación)' };
  return { ok: true, iban: v };
}

export const formatearIban = v => normalizarIban(v).replace(/(.{4})/g, '$1 ').trim();
export const enmascarar = v => { const n = normalizarIban(v); return n.length < 9 ? '' : `${n.slice(0, 4)} •••• ${n.slice(-4)}`; };
