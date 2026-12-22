// Nummernkreis und USt-IdNr.: reine Funktionen ohne Browser-Abhängigkeit (für Tests in Node).

// Platzhalter im Präfix: {JJJJ} = Jahr des Rechnungsdatums, {JJ} = die letzten zwei Ziffern
export const hatJahrPlatzhalter = (praefix) => /\{(JJJJ|JJ)\}/i.test(praefix || '');

export function praefixAufloesen(praefix, datum) {
  const jahr = String(datum || '').slice(0, 4);
  return String(praefix || '').replace(/\{JJJJ\}/gi, jahr).replace(/\{JJ\}/gi, jahr.slice(2));
}

// Nächste freie Rechnungsnummer.
// Ohne Jahr-Platzhalter: ab „Nächste Nr.“ die erste freie Nummer (wie bisher).
// Mit Jahr-Platzhalter: der Zähler beginnt in jedem Jahr neu bei 1. „Nächste Nr.“ gilt nur
// für das Jahr, in dem sie zuletzt gesetzt wurde (nummerJahr, sonst das laufende Jahr).
export function nummerVorschlagen(profil, vergeben, datum, laufendesJahr = String(new Date().getFullYear())) {
  const p = profil || {};
  const stellen = Math.min(8, Math.max(1, Number(p.stellen) || 3));
  const praefix = praefixAufloesen(p.praefix, datum);
  const belegt = new Set(vergeben);
  let i = Math.max(1, Number(p.naechsteNummer) || 1);
  if (hatJahrPlatzhalter(p.praefix)) {
    const jahr = String(datum || '').slice(0, 4);
    const start = jahr === String(p.nummerJahr || laufendesJahr) ? i : 1;
    let hoechste = 0;
    for (const n of belegt) {
      if (!n.startsWith(praefix)) continue;
      const rest = n.slice(praefix.length);
      if (/^\d+$/.test(rest)) hoechste = Math.max(hoechste, Number(rest));
    }
    i = Math.max(start, hoechste + 1);
  }
  let kandidat;
  do { kandidat = `${praefix}${String(i).padStart(stellen, '0')}`; i++; } while (belegt.has(kandidat));
  return kandidat;
}

// Steht in der Nummer ein anderes Jahr als im Rechnungsdatum? (z. B. 2027-RS-002 vom 30.12.2026)
export function jahrPasstNicht(nummer, datum) {
  const jahr = String(datum || '').slice(0, 4);
  const jahre = String(nummer || '').match(/(?<!\d)20\d\d(?!\d)/g);
  return !!(jahr && jahre && !jahre.includes(jahr));
}

// ---------- USt-IdNr. ----------
// Aufbau je Mitgliedstaat (nach den Angaben der EU-Kommission zu VIES). Prüft nur das Format.
const FORMATE = {
  AT: /^U\d{8}$/, BE: /^[01]\d{9}$/, BG: /^\d{9,10}$/, CY: /^\d{8}[A-Z]$/, CZ: /^\d{8,10}$/, DE: /^\d{9}$/,
  DK: /^\d{8}$/, EE: /^\d{9}$/, EL: /^\d{9}$/, ES: /^[A-Z0-9]\d{7}[A-Z0-9]$/, FI: /^\d{8}$/,
  FR: /^[A-HJ-NP-Z0-9]{2}\d{9}$/, HR: /^\d{11}$/, HU: /^\d{8}$/, IE: /^(\d{7}[A-W][A-I]?|\d[A-Z+*]\d{5}[A-W])$/,
  IT: /^\d{11}$/, LT: /^(\d{9}|\d{12})$/, LU: /^\d{8}$/, LV: /^\d{11}$/, MT: /^\d{8}$/, NL: /^\d{9}B\d{2}$/,
  PL: /^\d{10}$/, PT: /^\d{9}$/, RO: /^\d{2,10}$/, SE: /^\d{12}$/, SI: /^\d{8}$/, SK: /^\d{10}$/,
  XI: /^(\d{9}|\d{12}|GD\d{3}|HA\d{3})$/,
};

export function ustIdNormal(ustId) {
  return String(ustId || '').toUpperCase().replace(/[\s.\-/]/g, '');
}

// Ergebnis: { ok, land, nummer, text }
export function ustIdPruefen(ustId) {
  const u = ustIdNormal(ustId);
  if (!u) return { ok: false, text: 'Keine USt-IdNr. eingetragen.' };
  const land = u.slice(0, 2), nummer = u.slice(2);
  if (land === 'GR') return { ok: false, land, nummer, text: 'Griechische USt-IdNrn. beginnen mit EL, nicht mit GR.' };
  const muster = FORMATE[land];
  if (!muster) return { ok: false, land, nummer, text: `„${land}“ ist kein EU-Ländercode. Die USt-IdNr. beginnt mit dem Ländercode, z. B. AT, FR, NL.` };
  if (!muster.test(nummer)) return { ok: false, land, nummer, text: `Das Format passt nicht zu einer USt-IdNr. aus ${land}.` };
  return { ok: true, land, nummer, text: 'Das Format stimmt.' };
}
