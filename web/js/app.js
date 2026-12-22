import { berechnen, pflichtangaben, euro, dez, datumDe, faelligAm, centText, EINHEITEN, emailGueltig, ibanGueltig } from './modell.js';
import { erzeugen, einlesen } from './cii.js';
import * as db from './speicher.js';
import { eintragBerechnen, kettePruefen, nummernluecken, sha256, eintraegeDesBereichs } from './protokoll.js';
import { eRechnungLesen, pdfXmlFinden, originalPfad } from './eingang.js';
import { archivErstellen, archivPruefen } from './archiv.js';
import { nummerVorschlagen, praefixAufloesen, hatJahrPlatzhalter, jahrPasstNicht, ustIdPruefen, ustIdNormal } from './nummern.js';

// ---------------- Hilfen ----------------
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
// Heutiges Datum in der Ortszeit des Geräts (nicht UTC, sonst gilt bis 1 bzw. 2 Uhr nachts noch der Vortag)
const heute = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cent = (s) => BigInt(String(s).replace('.', '').replace(/^(-?)0+(?=\d)/, '$1'));

function meldung(text, dauer = 3500) {
  $$('.meldung').forEach((alt) => alt.remove());
  const m = document.createElement('div');
  m.className = 'meldung'; m.textContent = text; m.setAttribute('role', 'status');
  document.body.append(m);
  setTimeout(() => m.remove(), dauer);
}

function herunterladen(daten, name, typ) {
  const blob = daten instanceof Blob ? daten : new Blob([daten], { type: typ });
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

const dateiname = (nr, endung) => `Rechnung_${String(nr).replace(/[^\w.-]+/g, '_')}.${endung}`;

function formWerte(form) {
  const o = {};
  for (const el of form.elements) {
    if (!el.name || el.type === 'file' || el.type === 'radio') continue;
    o[el.name] = el.type === 'checkbox' ? el.checked : el.value.trim();
  }
  return o;
}
function formSetzen(form, werte) {
  for (const el of form.elements) {
    if (!el.name || el.type === 'file' || el.type === 'radio' || !(el.name in werte)) continue;
    if (el.type === 'checkbox') el.checked = !!werte[el.name]; else el.value = werte[el.name] ?? '';
  }
}

// ---------------- Zustand ----------------
const zustand = { profil: {}, kunden: [], rechnungen: [], eingaenge: [], produkte: [], bereiche: [], bereich: 'standard' };

// Einstellungen je Geschäftsbereich: der erste Bereich nutzt die Schlüssel älterer Versionen
const schl = (name, bereich = zustand.bereich) => (bereich === 'standard' ? name : `${name}:${bereich}`);
const imBereich = (o, bereich = zustand.bereich) => (o.bereich || 'standard') === bereich;
const bereichName = (id = zustand.bereich) => zustand.bereiche.find((b) => b.id === id)?.name || 'Hauptbereich';
const mehrereBereiche = () => zustand.bereiche.length > 1;
const bereichSlug = () => (zustand.bereich === 'standard' ? '' : `${zustand.bereich}_`);
const STANDARD_PROFIL = { land: 'DE', steuerfall: 'regulaer', steuersatz: '19', zielTage: '14', naechsteNummer: '1', stellen: '3', praefix: '{JJJJ}-' };

// Protokoll: Einträge strikt nacheinander anhängen
let protokollKette = Promise.resolve();
function protokollieren(aktion, daten, bereich = zustand.bereich) {
  protokollKette = protokollKette.then(async () => {
    const alle = eintraegeDesBereichs(await db.alle('protokoll'), bereich);
    const letzter = alle.reduce((m, e) => (!m || e.nr > m.nr ? e : m), null);
    await db.speichere('protokoll', await eintragBerechnen(letzter, aktion, daten, undefined, bereich));
  });
  return protokollKette;
}

async function protokollStarten() {
  if (eintraegeDesBereichs(await db.alle('protokoll'), zustand.bereich).length) return;
  const vorhandene = [];
  for (const r of zustand.rechnungen) {
    if (!r.sha256Pdf && r.pdf) r.sha256Pdf = await sha256(new Uint8Array(r.pdf));
    if (!r.sha256Xml && r.xml) r.sha256Xml = await sha256(r.xml);
    await db.speichere('rechnungen', r);
    vorhandene.push({ nummer: r.nummer, sha256Pdf: r.sha256Pdf, sha256Xml: r.sha256Xml || null });
  }
  await protokollieren('Protokoll begonnen', { vorhandeneRechnungen: vorhandene, ...(mehrereBereiche() ? { bereich: bereichName() } : {}) });
  for (const v of vorhandene) await protokollieren('Rechnung erstellt', { ...v, nachgetragen: true });
}

async function laden() {
  zustand.bereiche = (await db.einstellung('bereiche')) || [{ id: 'standard', name: 'Hauptbereich' }];
  const aktiv = await db.einstellung('aktiverBereich', 'standard');
  zustand.bereich = zustand.bereiche.some((b) => b.id === aktiv) ? aktiv : 'standard';
  zustand.profil = { ...STANDARD_PROFIL, ...(await db.einstellung(schl('profil'), {})) };
  zustand.kunden = (await db.alle('kunden')).sort((a, b) => a.name.localeCompare(b.name, 'de'));
  zustand.rechnungen = (await db.alle('rechnungen')).filter((r) => imBereich(r)).sort((a, b) => (b.datum + b.nummer).localeCompare(a.datum + a.nummer));
  zustand.eingaenge = (await db.alle('eingang')).filter((e) => imBereich(e)).sort((a, b) => b.belegnummer.localeCompare(a.belegnummer));
  zustand.produkte = ((await db.einstellung(schl('produkte'))) || []).sort((a, b) => a.bezeichnung.localeCompare(b.bezeichnung, 'de'));
}

// ---------------- Tabs ----------------
function zeigeTab(name) {
  for (const b of $$('.tabs button')) b.setAttribute('aria-selected', String(b.dataset.tab === name));
  for (const s of $$('.tab')) s.hidden = s.id !== `tab-${name}`;
  if (name === 'liste') zeichneListe();
  if (name === 'kunden') zeichneKunden();
  if (name === 'eingang') zeichneEingang();
  if (name === 'archiv') zeichneArchiv();
  history.replaceState(null, '', `#${name}`);
}

// ---------------- Rechnung schreiben ----------------
const formR = $('#form-rechnung');

// Nächste freie Nummer für ein Rechnungsdatum ({JJJJ} im Präfix wird zum Jahr dieses Datums)
function nummerVorschlag(datum = formR.datum?.value || heute()) {
  return nummerVorschlagen(zustand.profil, zustand.rechnungen.map((r) => r.nummer), datum || heute(), heute().slice(0, 4));
}

// Nummer neu vorschlagen, solange sie nicht von Hand geändert wurde
function nummerNachziehen() {
  const v = nummerVorschlag();
  if (!formR.nummer.value || formR.nummer.value === formR.nummer.dataset.vorschlag) formR.nummer.value = v;
  formR.nummer.dataset.vorschlag = v;
}

// Preis für das Eingabefeld: deutsches Komma, mindestens zwei Nachkommastellen
function preisAnzeige(wert) {
  const d = dez(wert);
  if (typeof d !== 'bigint') return wert ? String(wert) : '';
  const t = (Number(d) / 10000).toFixed(4).replace(/(\.\d\d\d?)0+$/, '$1').replace(/(\.\d\d)0$/, '$1');
  return t.replace('.', ',');
}

function positionZeile(p = {}) {
  const div = document.createElement('div');
  div.className = 'position';
  div.innerHTML = `
    <span class="nr"></span>
    <div class="bez">
      <input name="bezeichnung" placeholder="Leistung" aria-label="Bezeichnung" list="produkt-namen">
      <textarea name="beschreibung" rows="1" placeholder="Beschreibung (optional)" aria-label="Beschreibung"></textarea>
    </div>
    <input name="menge" class="zahl" inputmode="decimal" aria-label="Menge">
    <select name="einheit" aria-label="Einheit">${Object.entries(EINHEITEN).map(([c, l]) => `<option value="${c}">${l}</option>`).join('')}</select>
    <input name="einzelpreis" class="zahl" inputmode="decimal" placeholder="0,00" aria-label="Einzelpreis netto">
    <select name="steuersatz" class="satz" aria-label="Steuersatz"><option value="19">19 %</option><option value="7">7 %</option></select>
    <button type="button" class="weg" title="Position entfernen" aria-label="Position entfernen">×</button>`;
  $('[name=bezeichnung]', div).value = p.bezeichnung || '';
  $('[name=beschreibung]', div).value = p.beschreibung || '';
  $('[name=menge]', div).value = p.menge ? String(p.menge).replace('.', ',') : '1';
  $('[name=einheit]', div).value = EINHEITEN[p.einheit] ? p.einheit : 'C62';
  $('[name=einzelpreis]', div).value = preisAnzeige(p.einzelpreis);
  const satz = String(p.steuersatz || zustand.profil.steuersatz || '19').replace(/\.0+$/, '');
  if (!['19', '7'].includes(satz)) $('[name=steuersatz]', div).insertAdjacentHTML('beforeend', `<option value="${esc(satz)}">${esc(satz)} %</option>`);
  $('[name=steuersatz]', div).value = satz;
  $('.weg', div).addEventListener('click', () => { div.remove(); nummeriere(); aktualisiere(); });
  $('[name=bezeichnung]', div).addEventListener('change', (e) => {
    const pr = zustand.produkte.find((x) => x.bezeichnung === e.target.value.trim());
    if (!pr) return;
    $('[name=beschreibung]', div).value = pr.beschreibung || '';
    $('[name=einheit]', div).value = EINHEITEN[pr.einheit] ? pr.einheit : 'C62';
    $('[name=einzelpreis]', div).value = preisAnzeige(pr.einzelpreis);
    const sel = $('[name=steuersatz]', div), satz = String(pr.steuersatz || '19').replace(',', '.').replace(/\.0+$/, '');
    if (![...sel.options].some((o) => o.value === satz)) sel.insertAdjacentHTML('beforeend', `<option value="${esc(satz)}">${esc(satz)} %</option>`);
    sel.value = satz;
    aktualisiere();
  });
  return div;
}

function nummeriere() {
  const kopf = $('#positionen .position-kopf');
  if (!kopf) $('#positionen').insertAdjacentHTML('afterbegin', '<div class="position-kopf"><span></span><span>Leistung</span><span>Menge</span><span>Einheit</span><span>Einzelpreis netto</span><span>USt.</span><span></span></div>');
  $$('#positionen .position').forEach((p, i) => { $('.nr', p).textContent = i + 1; });
}

function positionenLesen() {
  return $$('#positionen .position').map((d) => ({
    bezeichnung: $('[name=bezeichnung]', d).value.trim(), beschreibung: $('[name=beschreibung]', d).value.trim(),
    menge: $('[name=menge]', d).value.trim() || '1', einheit: $('[name=einheit]', d).value,
    einzelpreis: $('[name=einzelpreis]', d).value.trim(), steuersatz: $('[name=steuersatz]', d).value,
  })).filter((p) => p.bezeichnung || p.einzelpreis);
}

function rechnungAusFormular() {
  const w = formWerte(formR);
  const p = zustand.profil;
  const steuerfall = w.steuerfall || 'regulaer';
  return {
    nummer: w.nummer, datum: w.datum, leistungsdatum: w.leistungsdatum,
    zeitraumVon: w.zeitraumVon, zeitraumBis: w.zeitraumBis,
    kaeuferreferenz: w.kaeuferreferenz, bestellnummer: w.bestellnummer, zielTage: w.zielTage, waehrung: 'EUR',
    verkaeufer: { name: p.name, kontaktName: p.kontaktName, strasse: p.strasse, plz: p.plz, ort: p.ort, land: p.land || 'DE',
      email: p.email, telefon: p.telefon, web: p.web, steuernummer: p.steuernummer, ustId: p.ustId },
    kaeufer: { name: w['k.name'], strasse: w['k.strasse'], zusatz: w['k.zusatz'], plz: w['k.plz'], ort: w['k.ort'],
      land: (w['k.land'] || 'DE').toUpperCase(), email: w['k.email'], ustId: w['k.ustId'] },
    iban: p.iban, bic: p.bic, kontoinhaber: p.kontoinhaber,
    hinweise: (w.hinweisText || '').split(/\n+/).map((s) => s.trim()).filter(Boolean),
    anschreiben: w.anschreiben, schlusstext: w.schlusstext, sprache: w.sprache || 'de',
    positionen: positionenLesen().map((x) => ({ ...x, steuerfall })),
    _steuerfall: steuerfall,
  };
}

function formatGewaehlt() { return $('input[name=format]:checked').value; }

let entwurfTimer;
function aktualisiere() {
  const r = rechnungAusFormular();
  const regulaer = r._steuerfall === 'regulaer';
  $$('#positionen .position').forEach((d) => d.classList.toggle('ohne-satz', !regulaer));
  // Beträge je Zeile
  $$('#positionen .position').forEach((d) => {
    let el = $('.betrag', d);
    if (!el) { el = document.createElement('span'); el.className = 'betrag'; }
    const m = dez($('[name=menge]', d).value || '1'), pr = dez($('[name=einzelpreis]', d).value);
    d.dataset.betrag = typeof m === 'bigint' && typeof pr === 'bigint' ? euro(berechnen({ positionen: [{ menge: $('[name=menge]', d).value || '1', einzelpreis: $('[name=einzelpreis]', d).value, steuerfall: 'kleinunternehmer' }] }).netto) : '';
    $('[name=einzelpreis]', d).title = d.dataset.betrag ? `Zeilenbetrag: ${d.dataset.betrag}` : '';
  });
  const b = berechnen(r);
  const zeilen = [];
  if (b.steuern.some((g) => g.kategorie === 'S')) {
    zeilen.push(['Netto', euro(b.netto)]);
    for (const g of b.steuern) if (g.kategorie === 'S') zeilen.push([`USt. ${(Number(g.satz) / 10000).toLocaleString('de-DE')} %`, euro(g.steuer)]);
  }
  $('#summen').innerHTML = zeilen.map(([l, w]) => `<dt>${l}</dt><dd>${w}</dd>`).join('') +
    `<dt class="gesamt">Rechnungsbetrag</dt><dd class="gesamt">${euro(b.brutto)}</dd>`;
  clearTimeout(entwurfTimer);
  entwurfTimer = setTimeout(entwurfSpeichern, 600);
}

async function entwurfSpeichern() {
  const w = formWerte(formR);
  await db.setzeEinstellung(schl('entwurf'), { ...w, positionen: positionenLesen(), format: formatGewaehlt(), kundeId: $('#kunde-auswahl').value });
}

function formularFuellen(e = {}) {
  const p = zustand.profil;
  const vorschlag = nummerVorschlag(e.datum || heute());
  formR.nummer.dataset.vorschlag = vorschlag;
  formSetzen(formR, {
    nummer: e.nummer || vorschlag, datum: e.datum || heute(), zielTage: e.zielTage ?? p.zielTage ?? '14',
    leistungsdatum: e.leistungsdatum ?? '', zeitraumVon: e.zeitraumVon ?? '', zeitraumBis: e.zeitraumBis ?? '',
    kaeuferreferenz: e.kaeuferreferenz ?? '', bestellnummer: e.bestellnummer ?? '',
    steuerfall: e.steuerfall || p.steuerfall || 'regulaer', sprache: e.sprache || ((e['k.land'] || 'DE') !== 'DE' ? 'de-en' : 'de'),
    'k.name': e['k.name'] ?? '', 'k.strasse': e['k.strasse'] ?? '', 'k.zusatz': e['k.zusatz'] ?? '', 'k.plz': e['k.plz'] ?? '',
    'k.ort': e['k.ort'] ?? '', 'k.land': e['k.land'] || 'DE', 'k.email': e['k.email'] ?? '', 'k.ustId': e['k.ustId'] ?? '',
    anschreiben: e.anschreiben ?? '', hinweisText: e.hinweisText ?? '', schlusstext: e.schlusstext ?? (p.schlusstext || ''),
  });
  $('#kunde-auswahl').value = e.kundeId || '';
  $(`input[name=format][value=${e.format === 'pdf' ? 'pdf' : 'zugferd'}]`).checked = true;
  $('#positionen').innerHTML = '';
  const pos = e.positionen?.length ? e.positionen : [{}];
  for (const x of pos) $('#positionen').append(positionZeile(x));
  nummeriere();
  $('#pruefliste').innerHTML = '';
  aktualisiere();
}

function kundenAuswahlFuellen() {
  const sel = $('#kunde-auswahl');
  const wert = sel.value;
  sel.innerHTML = '<option value="">– neuer Kunde –</option>' +
    zustand.kunden.map((k) => `<option value="${esc(k.id)}">${esc(k.name)}${k.ort ? ' · ' + esc(k.ort) : ''}</option>`).join('');
  sel.value = zustand.kunden.some((k) => k.id === wert) ? wert : '';
}

function kundeInFormular(k) {
  formSetzen(formR, { 'k.name': k.name, 'k.strasse': k.strasse, 'k.zusatz': k.zusatz, 'k.plz': k.plz, 'k.ort': k.ort,
    'k.land': k.land || 'DE', 'k.email': k.email, 'k.ustId': k.ustId, kaeuferreferenz: k.kaeuferreferenz || '' });
  if (k.ustId && (k.land || 'DE') !== 'DE' && formR.steuerfall.value === 'regulaer') formR.steuerfall.value = 'reverse_charge';
  formR.sprache.value = (k.land || 'DE') !== 'DE' ? 'de-en' : 'de';
  aktualisiere();
}

// ---------------- Prüfen und Erzeugen ----------------
let bibliotheken = null;
const skripte = new Map();
function skript(src) {
  if (!skripte.has(src)) skripte.set(src, new Promise((res, rej) => {
    const s = Object.assign(document.createElement('script'), { src, onload: res, onerror: () => rej(new Error(`${src} nicht ladbar`)) });
    document.head.append(s);
  }));
  return skripte.get(src);
}
async function libs() {
  if (bibliotheken) return bibliotheken;
  $('#status-laden').textContent = 'Lade Prüfregeln und PDF-Werkzeuge …';
  const bytes = async (u) => new Uint8Array(await (await fetch(u)).arrayBuffer());
  const [{ Pruefer }, regeln] = await Promise.all([import('./pruefung.js'), fetch('regeln/regeln.json').then((r) => r.json()), skript('vendor/pdf-lib.min.js'), skript('vendor/fontkit.umd.min.js')]);
  const [normal, fett, icc, { pdfErzeugen }] = await Promise.all([bytes('assets/LiberationSans-Regular.ttf'), bytes('assets/LiberationSans-Bold.ttf'), bytes('assets/sRGB.icc'), import('./pdf.js')]);
  bibliotheken = {
    pruefer: new Pruefer(Object.entries(regeln).map(([name, r]) => ({ name, ...r }))),
    pdf: { PDFLib: window.PDFLib, fontkit: window.fontkit }, schriften: { normal, fett }, icc, pdfErzeugen,
  };
  $('#status-laden').textContent = '';
  return bibliotheken;
}

function zeigePruefung(html, art) {
  $('#pruefliste').innerHTML = `<div class="kasten ${art}">${html}</div>`;
}

// Pflichtangaben und offizielle Regeln für eine Rechnung (Formular oder Storno)
async function regelnPruefen(r, { eRechnung, nummerPruefen }) {
  const fehler = pflichtangaben(r, { eRechnung });
  if (nummerPruefen && !fehler.length && zustand.rechnungen.some((x) => x.nummer === r.nummer)) fehler.push(`Rechnungsnummer ${r.nummer} ist schon vergeben`);
  if (fehler.length) return { fehler };
  const L = await libs();
  let xml = null, hinweise = [];
  if (eRechnung) {
    xml = erzeugen(r);
    const e = L.pruefer.pruefen(new DOMParser().parseFromString(xml, 'application/xml'));
    hinweise = e.hinweise;
    if (!e.gueltig) return { fehler: [], regelfehler: e.fehler };
  }
  return { fehler: [], xml, hinweise, L };
}

async function pruefen({ fuerXml = false } = {}) {
  const r = rechnungAusFormular();
  const eRechnung = fuerXml || formatGewaehlt() === 'zugferd';
  const fehler = pflichtangaben(r, { eRechnung });
  if (!fehler.length && zustand.rechnungen.some((x) => x.nummer === r.nummer) && !fuerXml) fehler.push(`Rechnungsnummer ${r.nummer} ist schon vergeben`);
  $$('input[aria-invalid]').forEach((el) => el.removeAttribute('aria-invalid'));
  if (fehler.length) {
    zeigePruefung(`<strong>Bitte ergänzen:</strong><ul>${fehler.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>`, 'schlecht');
    if (fehler.some((f) => f.startsWith('Meine Daten'))) zeigePruefung($('#pruefliste .kasten').innerHTML + '<p>Ihre eigenen Angaben pflegen Sie unter <a href="#profil" data-tab-link="profil">Meine Daten</a>.</p>', 'schlecht');
    return null;
  }
  const L = await libs();
  let xml = null, hinweise = [];
  if (eRechnung) {
    xml = erzeugen(r);
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    const e = L.pruefer.pruefen(doc);
    hinweise = e.hinweise;
    if (!e.gueltig) {
      zeigePruefung(`<strong>Die offiziellen Prüfregeln melden Fehler:</strong><ul>${e.fehler.map((m) => `<li><code>${esc(m.id)}</code> ${esc(m.text)}</li>`).join('')}</ul>`, 'schlecht');
      return null;
    }
  }
  return { r, xml, hinweise, L };
}

function hinweisListe(h) {
  return h.length ? `<p>Hinweise der Prüfregeln (kein Hindernis):</p><ul>${h.map((m) => `<li><code>${esc(m.id)}</code> ${esc(m.text)}</li>`).join('')}</ul>` : '';
}

// PDF erzeugen, festschreiben, protokollieren, herunterladen
async function rechnungAblegen({ r, xml, L, kundeId, steuerfall }) {
  let logo = null;
  if (zustand.profil.logo) {
    const roh = atob(zustand.profil.logo.daten);
    logo = { typ: zustand.profil.logo.typ, bytes: Uint8Array.from(roh, (c) => c.charCodeAt(0)) };
  }
  const pdf = await L.pdfErzeugen(L.pdf, r, { xml, logo, schriften: L.schriften, icc: L.icc });
  const b = berechnen(r);
  const eintrag = {
    id: db.neueId(), bereich: zustand.bereich, nummer: r.nummer, typ: r.typ === 'storno' ? 'storno' : 'rechnung', bezug: r.bezug || null,
    datum: r.datum, faelligAm: faelligAm(r), kundeId, kunde: r.kaeufer.name,
    netto: centText(b.netto), steuer: centText(b.steuer), brutto: centText(b.brutto), format: xml ? 'zugferd' : 'pdf',
    daten: { ...r, _steuerfall: undefined }, steuerfall, xml, pdf, zahlungen: [], erstellt: new Date().toISOString(),
    festgeschrieben: true, sha256Pdf: await sha256(pdf), sha256Xml: xml ? await sha256(xml) : null,
  };
  await db.speichere('rechnungen', eintrag);
  await protokollieren('Rechnung erstellt', {
    nummer: eintrag.nummer, typ: eintrag.typ, bezug: eintrag.bezug?.nummer || null, datum: eintrag.datum, kunde: eintrag.kunde,
    brutto: eintrag.brutto, format: eintrag.format, sha256Pdf: eintrag.sha256Pdf, sha256Xml: eintrag.sha256Xml,
  });
  if (r.nummer === nummerVorschlag(r.datum)) {
    const praefix = praefixAufloesen(zustand.profil.praefix, r.datum);
    zustand.profil.naechsteNummer = String(Number(r.nummer.slice(praefix.length)) + 1);
    if (hatJahrPlatzhalter(zustand.profil.praefix)) zustand.profil.nummerJahr = r.datum.slice(0, 4);
    await db.setzeEinstellung(schl('profil'), zustand.profil);
  }
  herunterladen(new Blob([pdf], { type: 'application/pdf' }), dateiname(r.nummer, 'pdf'));
  return eintrag;
}

async function erstellen() {
  const knopf = $('#erstellen');
  knopf.disabled = true;
  try {
    const p = await pruefen();
    if (!p) return;
    const { r, xml, hinweise, L } = p;
    // Rechnungen werden festgeschrieben: ein Rechnungsdatum, das nicht heute ist, vorher bestätigen lassen
    if (r.datum !== heute() && !confirm(`Das Rechnungsdatum ist der ${datumDe(r.datum)}, nicht heute (${datumDe(heute())}).\n\nAls Rechnungsdatum gilt der Tag der Ausstellung. Die Rechnung wird nach dem Erstellen festgeschrieben und lässt sich nicht mehr ändern.\n\nTrotzdem mit diesem Datum erstellen?`)) {
      formR.datum.focus();
      return;
    }
    if (jahrPasstNicht(r.nummer, r.datum) && !confirm(`Die Rechnungsnummer ${r.nummer} nennt ein anderes Jahr als das Rechnungsdatum (${datumDe(r.datum)}).\n\nMit {JJJJ} im Präfix unter „Meine Daten“ passt das Jahr immer automatisch.\n\nTrotzdem mit dieser Nummer erstellen?`)) {
      formR.nummer.focus();
      return;
    }
    if (r._steuerfall === 'reverse_charge') {
      const k = zustand.kunden.find((x) => x.id === $('#kunde-auswahl').value);
      const id = ustIdNormal(r.kaeufer.ustId);
      const geprueft = k && ustIdNormal(k.ustId) === id && k.viesErgebnis === 'gueltig' && k.viesDatum;
      if (!geprueft && !confirm(`Für die USt-IdNr. ${id || '(leer)'} ist keine gültige VIES-Prüfung beim Kunden vermerkt.\n\nVor einer Rechnung mit Reverse Charge sollte die Nummer in VIES bestätigt sein. Das geht unter „Kunden“ mit „In VIES prüfen“.\n\nTrotzdem erstellen?`)) return;
    }
    let kundeId = $('#kunde-auswahl').value || null;
    if ($('#kunde-merken').checked) {
      const alt = zustand.kunden.find((k) => k.id === kundeId) || zustand.kunden.find((k) => k.name === r.kaeufer.name);
      const k = { ...(alt || { id: db.neueId(), erstellt: new Date().toISOString() }), ...r.kaeufer, kaeuferreferenz: r.kaeuferreferenz || alt?.kaeuferreferenz || '' };
      await db.speichere('kunden', k);
      kundeId = k.id;
    }
    await rechnungAblegen({ r, xml, L, kundeId, steuerfall: r._steuerfall });
    await laden();
    kundenAuswahlFuellen();
    zeigePruefung(`<strong>${xml ? 'E-Rechnung' : 'PDF'} ${esc(r.nummer)} erstellt</strong> und in „Rechnungen“ abgelegt.` +
      (xml ? ' Die XRechnung hat alle offiziellen Prüfregeln bestanden.' : '') + hinweisListe(hinweise), hinweise.length ? 'warn' : 'gut');
    const meldungAlt = $('#pruefliste').innerHTML;
    formularFuellen({ steuerfall: r._steuerfall, format: xml ? 'zugferd' : 'pdf' });
    $('#pruefliste').innerHTML = meldungAlt;
    await db.setzeEinstellung(schl('entwurf'), null);
  } catch (e) {
    console.error(e);
    zeigePruefung(`<strong>Das hat nicht geklappt:</strong> ${esc(e.message)}`, 'schlecht');
  } finally {
    knopf.disabled = false;
  }
}

async function nurXml() {
  const p = await pruefen({ fuerXml: true });
  if (!p) return;
  herunterladen(p.xml, dateiname(p.r.nummer, 'xml'), 'application/xml');
  zeigePruefung('<strong>XRechnung heruntergeladen.</strong> Sie hat alle offiziellen Prüfregeln bestanden.' + hinweisListe(p.hinweise), p.hinweise.length ? 'warn' : 'gut');
}

async function xmlImportieren(datei) {
  try {
    const e = einlesen(await datei.text());
    const profilLeer = !zustand.profil.name;
    if (e.verkaeufer?.name && (profilLeer || confirm(`Absenderdaten aus der Datei übernehmen?\n\n${e.verkaeufer.name}\n\n„Abbrechen“ behält Ihre gespeicherten Daten.`))) {
      Object.assign(zustand.profil, Object.fromEntries(Object.entries({ ...e.verkaeufer, iban: e.iban, bic: e.bic, kontoinhaber: e.kontoinhaber }).filter(([, v]) => v)));
      await db.setzeEinstellung(schl('profil'), zustand.profil);
      profilFuellen();
    }
    const fall = e.positionen[0]?.steuerfall || zustand.profil.steuerfall;
    const k = e.kaeufer;
    formularFuellen({
      'k.name': k.name, 'k.strasse': k.strasse, 'k.zusatz': k.zusatz, 'k.plz': k.plz, 'k.ort': k.ort, 'k.land': k.land, 'k.email': k.email, 'k.ustId': k.ustId,
      kaeuferreferenz: e.kaeuferreferenz, bestellnummer: e.bestellnummer, steuerfall: fall,
      hinweisText: e.hinweise.join('\n'), positionen: e.positionen,
    });
    const vorhanden = zustand.kunden.find((x) => x.name === k.name);
    if (vorhanden) $('#kunde-auswahl').value = vorhanden.id;
    zeigeTab('rechnung');
    meldung(`Rechnung ${e.nummer || ''} als Vorlage geladen. Nummer und Datum sind neu gesetzt.`);
  } catch (err) {
    meldung(`Einlesen fehlgeschlagen: ${err.message}`, 6000);
  }
}

// ---------------- Rechnungsliste ----------------
function status(r) {
  if (r.typ === 'storno') return { key: 'storno', text: `Storno zu ${r.bezug?.nummer || '?'}`, bezahlt: cent(r.brutto) };
  const storno = zustand.rechnungen.find((x) => x.typ === 'storno' && x.bezug?.nummer === r.nummer);
  if (storno) return { key: 'storniert', text: `storniert (${storno.nummer})`, bezahlt: cent(r.brutto), storno };
  const bezahlt = (r.zahlungen || []).reduce((s, z) => s + cent(z.betrag), 0n);
  if (bezahlt >= cent(r.brutto)) return { key: 'bezahlt', text: `bezahlt ${datumDe(r.zahlungen.at(-1).datum)}`, bezahlt };
  if (r.faelligAm && r.faelligAm < heute()) return { key: 'ueberfaellig', text: bezahlt > 0n ? 'teilbezahlt, überfällig' : 'überfällig', bezahlt };
  return { key: 'offen', text: bezahlt > 0n ? 'teilbezahlt' : 'offen', bezahlt };
}

function zeichneListe() {
  zeichneArchiv();
  const jahre = [...new Set(zustand.rechnungen.map((r) => r.datum.slice(0, 4)))].sort().reverse();
  const selJ = $('#filter-jahr');
  const alt = selJ.value;
  selJ.innerHTML = '<option value="">alle Jahre</option>' + jahre.map((j) => `<option>${j}</option>`).join('');
  selJ.value = jahre.includes(alt) ? alt : (jahre[0] || '');
  const jahr = selJ.value, st = $('#filter-status').value;
  const liste = zustand.rechnungen.filter((r) => (!jahr || r.datum.startsWith(jahr)) && (!st || status(r).key === st));

  const imJahr = zustand.rechnungen.filter((r) => !jahr || r.datum.startsWith(jahr));
  let offen = 0n, ueber = 0n, umsatz = 0n, eingang = 0n;
  for (const r of zustand.rechnungen) {
    const s = status(r);
    if (s.key === 'offen' || s.key === 'ueberfaellig') { offen += cent(r.brutto) - s.bezahlt; if (s.key === 'ueberfaellig') ueber += cent(r.brutto) - s.bezahlt; }
    for (const z of r.zahlungen || []) if (!jahr || z.datum.startsWith(jahr)) eingang += cent(z.betrag);
  }
  for (const r of imJahr) umsatz += (r.typ === 'storno' ? -1n : 1n) * cent(r.brutto);
  $('#kennzahlen').innerHTML = [
    ['Offen (alle Jahre)', euro(offen)], ['davon überfällig', euro(ueber)],
    [`Rechnungsbetrag ${jahr || 'gesamt'}`, euro(umsatz)], [`Zahlungseingang ${jahr || 'gesamt'}`, euro(eingang)],
  ].map(([l, w]) => `<div class="kennzahl"><span>${l}</span><strong>${w}</strong></div>`).join('');

  $('#liste-leer').hidden = zustand.rechnungen.length > 0;
  $('#tabelle-rechnungen').innerHTML = liste.length ? `<thead><tr><th>Nr.</th><th>Datum</th><th>Kunde</th><th class="zahl">Betrag</th><th>Fällig</th><th>Status</th><th></th></tr></thead><tbody>` +
    liste.map((r) => {
      const s = status(r);
      return `<tr data-id="${esc(r.id)}">
        <td><strong>${esc(r.nummer)}</strong><br><span class="marke-format">${r.format === 'zugferd' ? 'E-Rechnung' : 'PDF'}</span></td>
        <td>${datumDe(r.datum)}</td><td>${esc(r.kunde)}</td><td class="zahl">${r.typ === 'storno' ? '−' : ''}${euro(cent(r.brutto))}</td>
        <td>${datumDe(r.faelligAm) || '–'}</td><td><span class="marke-status ${s.key}">${esc(s.text)}</span></td>
        <td class="aktionen">
          <button class="knopf-klein" data-aktion="pdf">PDF</button>
          ${r.xml ? '<button class="knopf-klein" data-aktion="xml">XML</button>' : ''}
          ${s.key === 'offen' || s.key === 'ueberfaellig' ? '<button class="knopf-klein" data-aktion="zahlung">Zahlung</button>' : ''}
          ${s.key === 'bezahlt' ? '<button class="knopf-klein" data-aktion="zahlung-weg" title="Erfasste Zahlungen zurücksetzen">↺</button>' : ''}
          ${r.typ !== 'storno' ? '<button class="knopf-klein" data-aktion="vorlage" title="Als Vorlage für eine neue Rechnung">Kopie</button>' : ''}
          ${r.typ !== 'storno' && s.key !== 'storniert' ? '<button class="knopf-klein gefahr" data-aktion="storno" title="Mit einer Stornorechnung aufheben">Storno</button>' : ''}
        </td></tr>`;
    }).join('') + '</tbody>' : '';
}

async function listenAktion(aktion, id) {
  const r = zustand.rechnungen.find((x) => x.id === id);
  if (!r) return;
  if (aktion === 'pdf') herunterladen(new Blob([r.pdf], { type: 'application/pdf' }), dateiname(r.nummer, 'pdf'));
  if (aktion === 'xml') herunterladen(r.xml, dateiname(r.nummer, 'xml'), 'application/xml');
  if (aktion === 'zahlung') {
    const d = $('#dialog-zahlung');
    const offen = cent(r.brutto) - status(r).bezahlt;
    $('#zahlung-info').textContent = `Rechnung ${r.nummer} · ${r.kunde} · offen ${euro(offen)}`;
    formSetzen($('#form-zahlung'), { datum: heute(), betrag: centText(offen).replace('.', ',') });
    d.returnValue = '';
    d.showModal();
    d.onclose = async () => {
      if (d.returnValue !== 'ok') return;
      const w = formWerte($('#form-zahlung'));
      const b = dez(w.betrag);
      if (typeof b !== 'bigint' || !w.datum) { meldung('Bitte Datum und Betrag angeben.'); return; }
      r.zahlungen = [...(r.zahlungen || []), { datum: w.datum, betrag: centText(b / 100n) }];
      await db.speichere('rechnungen', r);
      await protokollieren('Zahlung erfasst', { nummer: r.nummer, datum: w.datum, betrag: centText(b / 100n) });
      zeichneListe();
      meldung(`Zahlung zu ${r.nummer} erfasst.`);
    };
  }
  if (aktion === 'zahlung-weg' && confirm(`Erfasste Zahlungen zu Rechnung ${r.nummer} zurücksetzen? Der Vorgang wird protokolliert.`)) {
    const alt = r.zahlungen;
    r.zahlungen = []; await db.speichere('rechnungen', r);
    await protokollieren('Zahlungen zurückgesetzt', { nummer: r.nummer, vorher: alt });
    zeichneListe();
  }
  if (aktion === 'storno') await stornieren(r);
  if (aktion === 'vorlage') {
    const d = r.daten, k = d.kaeufer;
    formularFuellen({
      'k.name': k.name, 'k.strasse': k.strasse, 'k.zusatz': k.zusatz, 'k.plz': k.plz, 'k.ort': k.ort, 'k.land': k.land, 'k.email': k.email, 'k.ustId': k.ustId,
      kundeId: r.kundeId || '', kaeuferreferenz: d.kaeuferreferenz, bestellnummer: '', steuerfall: r.steuerfall || d.positionen[0]?.steuerfall,
      zielTage: d.zielTage, anschreiben: d.anschreiben, hinweisText: (d.hinweise || []).join('\n'), schlusstext: d.schlusstext,
      sprache: d.sprache, positionen: d.positionen, format: r.format,
    });
    zeigeTab('rechnung');
    meldung(`Kopie von ${r.nummer} angelegt. Bitte Leistungsdatum prüfen.`);
  }
}

// ---------------- Storno ----------------
async function stornieren(original) {
  const nr = nummerVorschlag(heute());
  if (!confirm(`Rechnung ${original.nummer} mit einer Stornorechnung aufheben?\n\nDie Stornorechnung bekommt die Nummer ${nr}, wird sofort festgeschrieben und heruntergeladen. Schicken Sie sie Ihrem Kunden.`)) return;
  const d = original.daten;
  const r = {
    ...d, typ: 'storno', nummer: nr, datum: heute(), bezug: { nummer: original.nummer, datum: original.datum },
    zielTage: undefined, faelligAm: undefined, zahlungsbedingungen: undefined, anschreiben: '', schlusstext: '',
    hinweise: [], verkaeufer: d.verkaeufer,
  };
  const ergebnis = await regelnPruefen(r, { eRechnung: original.format === 'zugferd', nummerPruefen: true });
  if (ergebnis.fehler.length || ergebnis.regelfehler) {
    const liste = [...ergebnis.fehler, ...(ergebnis.regelfehler || []).map((m) => `${m.id} ${m.text}`)];
    meldung(`Storno nicht möglich: ${liste.join('; ')}`, 8000);
    return;
  }
  await rechnungAblegen({ r, xml: ergebnis.xml, L: ergebnis.L, kundeId: original.kundeId, steuerfall: original.steuerfall });
  await laden();
  zeichneListe();
  meldung(`Stornorechnung ${nr} zu ${original.nummer} erstellt und heruntergeladen.`, 5000);
}

// ---------------- Archiv ----------------
const MONATE = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const monatName = (m) => `${MONATE[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
const monatsEnde = (m) => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).toISOString().slice(0, 10);

async function archivStatus() {
  const archiviert = (await db.einstellung(schl('archiviert'), {})) || {};
  const monate = [...new Set([...zustand.rechnungen.map((r) => r.datum.slice(0, 7)), ...zustand.eingaenge.map((e) => e.eingangsdatum.slice(0, 7))])].sort().reverse();
  const aktuell = heute().slice(0, 7);
  const offen = monate.filter((m) => m < aktuell && !archiviert[m]);
  return { archiviert, monate, offen };
}

async function zeichneArchiv() {
  const { archiviert, monate, offen } = await archivStatus();
  const sel = $('#archiv-monat');
  const alt = sel.value;
  sel.innerHTML = monate.length ? monate.map((m) => `<option value="${m}">${monatName(m)}${archiviert[m] ? ' · gesichert ' + datumDe(archiviert[m].datum.slice(0, 10)) : ''}</option>`).join('')
    : '<option value="">noch keine Belege</option>';
  const jahre = [...new Set([heute().slice(0, 4), ...monate.map((m) => m.slice(0, 4))])].sort().reverse();
  const selJ = $('#archiv-jahr'), altJ = selJ.value;
  selJ.innerHTML = jahre.map((j) => `<option>${j}</option>`).join('');
  if (jahre.includes(altJ)) selJ.value = altJ;
  if (monate.includes(alt)) sel.value = alt; else if (offen.length) sel.value = offen.at(-1);
  $('#archiv-offen').textContent = offen.length ? `Noch nicht gesichert: ${offen.slice().reverse().map(monatName).join(', ')}` : (monate.length ? 'Alle abgeschlossenen Monate sind gesichert.' : '');
  const kette = await kettePruefen(await protokollDesBereichs());
  const luecken = nummernluecken(zustand.rechnungen.map((r) => r.nummer));
  $('#kette-status').textContent = `Protokoll: ${kette.anzahl} Einträge, ${kette.ok ? 'Prüfsummenkette intakt' : 'Prüfsummenkette FEHLERHAFT'}` +
    (luecken.length ? ` · Lücken in den Rechnungsnummern: ${luecken.slice(0, 5).join(', ')}${luecken.length > 5 ? ' …' : ''}` : '');
}

async function protokollDesBereichs() {
  return eintraegeDesBereichs(await db.alle('protokoll'), zustand.bereich);
}

async function archivHerunterladen({ von, bis, titel, datei, monat }) {
  const rechnungen = zustand.rechnungen.filter((r) => r.datum >= von && r.datum <= bis);
  const eingaenge = zustand.eingaenge.filter((e) => e.eingangsdatum >= von && e.eingangsdatum <= bis);
  if (!rechnungen.length && !eingaenge.length) { meldung('In diesem Zeitraum gibt es keine Belege.'); return; }
  const a = await archivErstellen({ rechnungen, eingaenge, protokoll: await protokollDesBereichs(), profil: zustand.profil,
    bereich: mehrereBereiche() ? bereichName() : '', von, bis, titel: mehrereBereiche() ? `${titel} · ${bereichName()}` : titel });
  herunterladen(new Blob([a.zip], { type: 'application/zip' }), datei);
  await protokollieren(monat ? 'Archivpaket erstellt' : 'Export für Betriebsprüfung erstellt', { von, bis, datei, rechnungen: rechnungen.length, eingaenge: eingaenge.length, sha256: a.sha256 });
  if (monat) {
    const archiviert = (await db.einstellung(schl('archiviert'), {})) || {};
    archiviert[monat] = { datum: new Date().toISOString(), sha256: a.sha256, datei };
    await db.setzeEinstellung(schl('archiviert'), archiviert);
  }
  await zeichneArchiv();
  await letzteSicherungAnzeigen();
  $('#archiv-ergebnis').innerHTML = `<div class="kasten gut"><strong>${esc(datei)}</strong> heruntergeladen (${rechnungen.length} Ausgangs- und ${eingaenge.length} Eingangsbelege). Legen Sie die Datei unverändert in Ihr Archiv.<br><span class="klein">SHA-256 des Pakets: <code>${a.sha256}</code></span></div>`;
}

async function protokollZeigen() {
  const eintraege = (await protokollDesBereichs()).sort((a, b) => b.nr - a.nr);
  const kette = await kettePruefen(eintraege);
  const luecken = nummernluecken(zustand.rechnungen.map((r) => r.nummer));
  const kurz = (d) => esc(Object.entries(d || {}).filter(([k]) => !/^sha256|vorhandene/.test(k)).map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : v}`).join(' · '));
  $('#protokoll-inhalt').innerHTML = `
    <div class="pruefliste"><div class="kasten ${kette.ok ? 'gut' : 'schlecht'}">${kette.ok ? `Prüfsummenkette intakt: ${kette.anzahl} Einträge, keiner nachträglich verändert.` : `<strong>Prüfsummenkette fehlerhaft:</strong><ul>${kette.fehler.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>`}
    ${luecken.length ? `<br>Lücken in den Rechnungsnummern: ${esc(luecken.join(', '))}. Lücken sind zulässig, wenn sie erklärbar sind (z. B. geänderter Nummernkreis); notieren Sie den Grund.` : ''}</div></div>
    <div class="tabelle-huelle"><table class="tabelle protokoll-tabelle"><thead><tr><th>Nr.</th><th>Zeit</th><th>Aktion</th><th>Angaben</th><th>Prüfsumme</th></tr></thead><tbody>
    ${eintraege.map((e) => `<tr><td>${e.nr}</td><td>${esc(new Date(e.zeit).toLocaleString('de-DE'))}</td><td>${esc(e.aktion)}</td><td>${kurz(e.daten)}</td><td><code>${e.hash.slice(0, 12)}…</code></td></tr>`).join('')}
    </tbody></table></div>`;
  $('#dialog-protokoll').showModal();
}

async function archivDateiPruefen(datei) {
  const e = await archivPruefen(new Uint8Array(await datei.arrayBuffer()));
  $('#archiv-ergebnis').innerHTML = `<div class="kasten ${e.ok ? 'gut' : 'schlecht'}"><strong>${esc(datei.name)}: ${e.ok ? 'unverändert' : 'Abweichungen gefunden'}</strong>
    <ul>${e.meldungen.map((m) => `<li>${esc(m)}</li>`).join('')}</ul>${e.ok ? `<span class="klein">${e.rechnungen} Ausgangsrechnungen, ${e.eingaenge} Eingangsbelege, ${e.protokollEintraege} Protokolleinträge geprüft.</span>` : ''}</div>`;
}

// ---------------- Kunden ----------------
const formK = $('#form-kunde');
let kundeBearbeitet = null;

function zeichneKunden() {
  $('#kunden-leer').hidden = zustand.kunden.length > 0;
  $('#tabelle-kunden').innerHTML = zustand.kunden.length ? '<thead><tr><th>Name</th><th>Ort</th><th>E-Mail Rechnungseingang</th><th class="zahl">Rechnungen</th><th class="zahl">Summe</th></tr></thead><tbody>' +
    zustand.kunden.map((k) => {
      const rs = zustand.rechnungen.filter((r) => r.kundeId === k.id);
      const summe = rs.reduce((s, r) => s + cent(r.brutto), 0n);
      return `<tr class="waehlbar" data-id="${esc(k.id)}"><td><strong>${esc(k.name)}</strong></td><td>${esc([k.plz, k.ort].filter(Boolean).join(' '))}${k.land && k.land !== 'DE' ? ' (' + esc(k.land) + ')' : ''}</td>
        <td>${k.email ? esc(k.email) : '<span class="klein">fehlt</span>'}</td><td class="zahl">${rs.length}</td><td class="zahl">${euro(summe)}</td></tr>`;
    }).join('') + '</tbody>' : '';
}

function kundeBearbeiten(k) {
  kundeBearbeitet = k;
  formK.hidden = false;
  formK.reset();
  formSetzen(formK, k || { land: 'DE' });
  $('#kunde-form-titel').textContent = k ? k.name : 'Neuer Kunde';
  $('#kunde-loeschen').hidden = !k;
  $('#kunde-rechnung').hidden = !k;
  $('#vies-erfassen').hidden = !(k?.viesDatum);
  viesAnzeigen(k);
  formK.name.focus();
}

// ---------------- VIES ----------------
const VIES_URL = 'https://ec.europa.eu/taxation_customs/vies/#/vat-validation';

function viesAnzeigen(k) {
  const id = ustIdNormal(formK.ustId.value);
  const f = id ? ustIdPruefen(id) : null;
  $('#vies').hidden = !id || id.startsWith('DE');
  $('#vies-format').textContent = f && !f.ok ? f.text : '';
  $('#vies-format').classList.toggle('fehlertext', !!(f && !f.ok));
  const passt = k && ustIdNormal(k.ustId) === id && k.viesDatum;
  $('#vies-stand').textContent = passt
    ? `Zuletzt in VIES geprüft am ${datumDe(k.viesDatum)}: ${k.viesErgebnis === 'gueltig' ? 'gültig' : 'ungültig'}${k.viesNummer ? `, Abfragenummer ${k.viesNummer}` : ''}.`
    : (id && !id.startsWith('DE') ? 'Noch nicht in VIES geprüft.' : '');
}

async function viesPruefen() {
  const id = ustIdNormal(formK.ustId.value);
  const f = ustIdPruefen(id);
  if (!f.ok) { viesAnzeigen(kundeBearbeitet); meldung(f.text, 6000); return; }
  formK.ustId.value = id;
  try { await navigator.clipboard.writeText(f.nummer); } catch { /* Zwischenablage nicht erlaubt */ }
  window.open(VIES_URL, '_blank', 'noopener');
  $('#vies-erfassen').hidden = false;
  if (!formK.viesDatum.value) formK.viesDatum.value = heute();
  formK.viesErgebnis.focus();
}

// ---------------- Produkte ----------------
const formPr = $('#form-produkt');
let produktBearbeitet = null;

function produkteZeichnen() {
  $('#produkt-liste').innerHTML = zustand.produkte.map((x) => {
    const preis = dez(x.einzelpreis);
    return `<li><button type="button" class="knopf-text" data-produkt="${esc(x.id)}">${esc(x.bezeichnung)}</button>
      <span class="klein">${typeof preis === 'bigint' ? esc(preisAnzeige(x.einzelpreis)) + ' €' : ''} je ${esc(EINHEITEN[x.einheit] || 'Stück')}, ${esc(x.steuersatz || '19')} %</span></li>`;
  }).join('');
  $('#produkte-leer').hidden = zustand.produkte.length > 0;
  $('#produkt-namen').innerHTML = zustand.produkte.map((x) => `<option value="${esc(x.bezeichnung)}">`).join('');
}

function produktBearbeiten(x) {
  produktBearbeitet = x;
  formPr.hidden = false;
  formPr.reset();
  formSetzen(formPr, x ? { ...x, einzelpreis: preisAnzeige(x.einzelpreis) } : { einheit: 'C62', steuersatz: zustand.profil.steuersatz || '19' });
  $('#produkt-loeschen').hidden = !x;
  formPr.bezeichnung.focus();
}

async function produkteSpeichern(liste) {
  await db.setzeEinstellung(schl('produkte'), liste);
  await laden();
  produkteZeichnen();
}

// ---------------- Meine Daten ----------------
const formP = $('#form-profil');

function profilFuellen() {
  formSetzen(formP, zustand.profil);
  const lv = $('#logo-vorschau');
  if (zustand.profil.logo) {
    lv.src = `data:image/${zustand.profil.logo.typ === 'png' ? 'png' : 'jpeg'};base64,${zustand.profil.logo.daten}`;
    lv.hidden = false; $('#logo-entfernen').hidden = false;
  } else { lv.hidden = true; $('#logo-entfernen').hidden = true; }
}

// Meine Daten werden bei jeder Eingabe gespeichert, damit Profil-Datei und Sicherung
// immer den aktuellen Stand enthalten. Ungültige Angaben werden markiert, aber nicht verworfen.
async function profilUebernehmen() {
  const w = formWerte(formP);
  formP.iban.toggleAttribute('aria-invalid', !!w.iban && !ibanGueltig(w.iban));
  formP.email.toggleAttribute('aria-invalid', !!w.email && !emailGueltig(w.email));
  if (formP.iban.hasAttribute('aria-invalid')) formP.iban.setAttribute('aria-invalid', 'true');
  if (formP.email.hasAttribute('aria-invalid')) formP.email.setAttribute('aria-invalid', 'true');
  const nummerJahr = w.naechsteNummer !== zustand.profil.naechsteNummer || w.praefix !== zustand.profil.praefix ? heute().slice(0, 4) : zustand.profil.nummerJahr;
  zustand.profil = { ...zustand.profil, ...w, nummerJahr, iban: w.iban.replace(/\s/g, '').toUpperCase() };
  await db.setzeEinstellung(schl('profil'), zustand.profil);
  nummerNachziehen();
  nummerBeispiel();
}

function nummerBeispiel() {
  $('#nummer-beispiel').textContent = `Nächste Nummer heute: ${nummerVorschlag(heute())}.`;
}

let profilTimer;
function profilAutomatisch() {
  clearTimeout(profilTimer);
  profilTimer = setTimeout(profilUebernehmen, 400);
}

async function profilSpeichern() {
  clearTimeout(profilTimer);
  await profilUebernehmen();
  const w = formWerte(formP);
  if (w.iban && !ibanGueltig(w.iban)) { meldung('Gespeichert, aber die IBAN ist ungültig. Bitte prüfen.'); return; }
  if (w.email && !emailGueltig(w.email)) { meldung('Gespeichert, aber die E-Mail-Adresse ist ungültig.'); return; }
  meldung('Meine Daten gespeichert.');
}

async function letzteSicherungAnzeigen() {
  const d = await db.einstellung('letzteSicherung');
  $('#letzte-sicherung').textContent = d ? `Letzte Sicherung: ${datumDe(d.slice(0, 10))}` : 'Noch keine Sicherung erstellt.';
  const tage = d ? (Date.now() - new Date(d)) / 864e5 : Infinity;
  const banner = $('#banner');
  const { offen } = await archivStatus();
  if (offen.length) {
    banner.hidden = false;
    banner.innerHTML = `Das Archivpaket${mehrereBereiche() ? ` (${esc(bereichName())})` : ''} für ${offen.slice().reverse().map(monatName).join(', ')} fehlt noch in Ihrem Archiv. <a href="#archiv" data-tab-link="archiv">Jetzt herunterladen</a>`;
  } else if ((zustand.rechnungen.length || zustand.eingaenge.length) && tage > 30) {
    banner.hidden = false;
    banner.innerHTML = `Ihre Arbeitsdaten (Kunden, Einstellungen, Rechnungen und Eingangsbelege) liegen nur in diesem Browser${d ? ` und wurden seit ${Math.floor(tage)} Tagen nicht gesichert` : '. Eine Komplettsicherung gibt es noch nicht'}. <a href="#profil" data-tab-link="profil">Jetzt sichern</a>`;
  } else banner.hidden = true;
}

// ---------------- Eingangsrechnungen ----------------
const formE = $('#form-eingang');
const zuCent = (s) => { const d = dez(s); return typeof d === 'bigint' ? d / 100n : null; };
const betragFeld = (t) => (t ? String(t).replace('.', ',') : '');
const DATEITYP = { xml: 'application/xml', pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg' };
const endung = (name) => (/\.([a-z0-9]+)$/i.exec(name || '')?.[1] || '').toLowerCase();

function eingangStatus(e) {
  if (e.ungueltig) return { key: 'ungueltig', text: 'ungültig' };
  if (e.bezahltAm) return { key: 'bezahlt', text: `bezahlt ${datumDe(e.bezahltAm)}` };
  if (e.faelligAm && e.faelligAm < heute()) return { key: 'ueberfaellig', text: 'überfällig' };
  return { key: 'offen', text: 'offen' };
}

function naechsteBelegnummer(eingangsdatum) {
  const jahr = (eingangsdatum || heute()).slice(0, 4);
  const praefix = `E-${jahr}-`;
  const hoechste = zustand.eingaenge.filter((e) => e.belegnummer.startsWith(praefix)).reduce((m, e) => Math.max(m, Number(e.belegnummer.slice(praefix.length)) || 0), 0);
  return `${praefix}${String(hoechste + 1).padStart(4, '0')}`;
}

function zeichneEingang() {
  const jahre = [...new Set(zustand.eingaenge.map((e) => e.eingangsdatum.slice(0, 4)))].sort().reverse();
  const selJ = $('#eingang-jahr'), alt = selJ.value;
  selJ.innerHTML = '<option value="">alle Jahre</option>' + jahre.map((j) => `<option>${j}</option>`).join('');
  selJ.value = jahre.includes(alt) ? alt : (jahre[0] || '');
  const jahr = selJ.value, st = $('#eingang-status').value;
  const liste = zustand.eingaenge.filter((e) => (!jahr || e.eingangsdatum.startsWith(jahr)) && (!st || eingangStatus(e).key === st));

  let offen = 0n, ueber = 0n, netto = 0n, vorsteuer = 0n;
  for (const e of zustand.eingaenge) {
    const s = eingangStatus(e), vz = e.typ === 'gutschrift' ? -1n : 1n;
    if (s.key === 'offen' || s.key === 'ueberfaellig') { offen += vz * cent(e.brutto); if (s.key === 'ueberfaellig') ueber += vz * cent(e.brutto); }
    if (!e.ungueltig && (!jahr || e.eingangsdatum.startsWith(jahr))) { netto += vz * cent(e.netto || '0'); vorsteuer += vz * cent(e.steuer || '0'); }
  }
  $('#eingang-kennzahlen').innerHTML = [
    ['Zu zahlen (alle Jahre)', euro(offen)], ['davon überfällig', euro(ueber)],
    [`Netto ${jahr || 'gesamt'}`, euro(netto)], [`Ausgewiesene USt. ${jahr || 'gesamt'}`, euro(vorsteuer)],
  ].map(([l, w]) => `<div class="kennzahl"><span>${l}</span><strong>${w}</strong></div>`).join('');
  $('#kategorien').innerHTML = [...new Set(zustand.eingaenge.map((e) => e.kategorie).filter(Boolean))].sort().map((k) => `<option value="${esc(k)}">`).join('');

  $('#eingang-leer').hidden = zustand.eingaenge.length > 0;
  $('#tabelle-eingang').innerHTML = liste.length ? '<thead><tr><th>Beleg</th><th>Eingang</th><th>Lieferant</th><th>Rechnung</th><th class="zahl">Betrag</th><th>Fällig</th><th>Status</th><th></th></tr></thead><tbody>' +
    liste.map((e) => {
      const s = eingangStatus(e);
      return `<tr data-id="${esc(e.id)}">
        <td><strong>${esc(e.belegnummer)}</strong><br><span class="marke-format">${esc(e.format)}</span></td>
        <td>${datumDe(e.eingangsdatum)}</td>
        <td>${esc(e.lieferant)}${e.kategorie ? `<br><span class="klein">${esc(e.kategorie)}</span>` : ''}</td>
        <td>${esc(e.nummer || '–')}<br><span class="klein">${datumDe(e.datum)}</span></td>
        <td class="zahl">${e.typ === 'gutschrift' ? '−' : ''}${euro(cent(e.brutto), e.waehrung || 'EUR')}</td>
        <td>${datumDe(e.faelligAm) || '–'}</td><td><span class="marke-status ${s.key}">${esc(s.text)}</span></td>
        <td class="aktionen">
          <button class="knopf-klein" data-aktion="ansehen">Ansehen</button>
          <button class="knopf-klein" data-aktion="original" title="Originaldatei herunterladen">Original</button>
          ${s.key === 'offen' || s.key === 'ueberfaellig' ? '<button class="knopf-klein" data-aktion="bezahlt">Bezahlt</button>' : ''}
          ${!e.ungueltig ? '<button class="knopf-klein" data-aktion="korrigieren" title="Angaben korrigieren (wird protokolliert)">Korrigieren</button>' : ''}
          ${!e.ungueltig ? '<button class="knopf-klein gefahr" data-aktion="ungueltig" title="Als ungültig markieren, z. B. doppelt erfasst">Ungültig</button>' : ''}
        </td></tr>`;
    }).join('') + '</tbody>' : '';
}

// Datei lesen und auswerten: Prüfsumme, Format, ausgelesene Angaben
async function eingangAuswerten(datei) {
  const bytes = new Uint8Array(await datei.arrayBuffer());
  const hash = await sha256(bytes);
  const ext = endung(datei.name);
  const ergebnis = { bytes, sha256: hash, dateiname: datei.name, mime: datei.type || DATEITYP[ext] || 'application/octet-stream', format: 'Datei', erkannt: null, warnung: '' };
  const istPdf = ext === 'pdf' || bytes.subarray(0, 5).every((b, i) => b === '%PDF-'.charCodeAt(i));
  if (ext === 'xml' || (!istPdf && /^\s*<\?xml|^\s*</.test(new TextDecoder().decode(bytes.subarray(0, 200))))) {
    try {
      ergebnis.erkannt = eRechnungLesen(new TextDecoder().decode(bytes));
      ergebnis.format = ergebnis.erkannt.format;
    } catch (e) { ergebnis.format = 'XML'; ergebnis.warnung = e.message; }
  } else if (istPdf) {
    ergebnis.format = 'PDF';
    try {
      await skript('vendor/pdf-lib.min.js');
      const anhang = await pdfXmlFinden(bytes, window.PDFLib);
      if (anhang) {
        try {
          ergebnis.erkannt = eRechnungLesen(anhang.xml);
          ergebnis.format = `ZUGFeRD/Factur-X (${ergebnis.erkannt.format.replace('XRechnung ', '').replace(/[()]/g, '')})`;
        } catch (e) { ergebnis.warnung = `Die PDF enthält ${anhang.name}, das sich nicht als Rechnung lesen lässt: ${e.message}`; }
      }
    } catch (e) { ergebnis.warnung = `PDF konnte nicht untersucht werden: ${e.message}`; }
  } else if (['png', 'jpg', 'jpeg'].includes(ext)) ergebnis.format = 'Bild';
  return ergebnis;
}

// Dialog öffnen; liefert die eingegebenen Werte oder null
function eingangDialog({ titel, info, format, werte, korrektur = false, pruefung = '' }) {
  const d = $('#dialog-eingang');
  formE.reset();
  $('#eingang-titel').textContent = titel;
  $('#eingang-info').innerHTML = info;
  $('#eingang-format').textContent = format || '';
  $('#eingang-pruefung').innerHTML = pruefung;
  $('#eingang-grund-feld').hidden = !korrektur;
  $('#eingang-speichern').textContent = korrektur ? 'Korrektur speichern' : 'Erfassen und festschreiben';
  formSetzen(formE, werte);
  d.returnValue = '';
  d.showModal();
  return new Promise((resolve) => {
    d.onclose = () => resolve(d.returnValue === 'ok' ? formWerte(formE) : null);
  });
}

function eingangWerteLesen(w) {
  const fehler = [];
  const b = {};
  for (const f of ['netto', 'steuer', 'brutto']) {
    if (!w[f]) { b[f] = ''; continue; }
    const c = zuCent(w[f]);
    if (c === null || c < 0n) fehler.push(`${f === 'steuer' ? 'Umsatzsteuer' : f[0].toUpperCase() + f.slice(1)}: bitte einen Betrag wie 119,00 angeben`);
    else b[f] = centText(c);
  }
  if (!w.lieferant) fehler.push('Lieferant fehlt');
  if (!w.eingangsdatum) fehler.push('Eingangsdatum fehlt');
  if (!b.brutto) fehler.push('Bruttobetrag fehlt');
  if (b.netto && b.brutto && !b.steuer) b.steuer = centText(cent(b.brutto) - cent(b.netto));
  if (b.brutto && !b.netto && !b.steuer) { b.netto = b.brutto; b.steuer = '0.00'; }
  if (b.netto && b.steuer && b.brutto && cent(b.netto) + cent(b.steuer) !== cent(b.brutto)) fehler.push('Netto und Umsatzsteuer ergeben nicht den Bruttobetrag');
  return { fehler, werte: { ...w, ...b, waehrung: (w.waehrung || 'EUR').toUpperCase(), lieferantUstId: (w.lieferantUstId || '').replace(/\s/g, '').toUpperCase() } };
}

const EINGANG_FELDER = ['eingangsdatum', 'typ', 'kategorie', 'lieferant', 'lieferantUstId', 'nummer', 'datum', 'faelligAm', 'netto', 'steuer', 'brutto', 'waehrung', 'bezahltAm', 'notiz'];

async function eingangErfassen(datei, nr, gesamt) {
  const a = await eingangAuswerten(datei);
  const alleEingaenge = await db.alle('eingang');
  const doppelt = alleEingaenge.find((e) => e.sha256 === a.sha256);
  if (doppelt) {
    meldung(`${datei.name} ist schon als ${doppelt.belegnummer}${doppelt.bereich && doppelt.bereich !== zustand.bereich ? ` (${bereichName(doppelt.bereich)})` : ''} erfasst und wurde übersprungen.`, 6000);
    return;
  }
  const k = a.erkannt;
  const vorschlag = {
    eingangsdatum: heute(), typ: k?.typ || 'rechnung', kategorie: '', waehrung: k?.waehrung || 'EUR',
    lieferant: k?.lieferant.name || '', lieferantUstId: k?.lieferant.ustId || '', nummer: k?.nummer || '', datum: k?.datum || '',
    faelligAm: k?.faelligAm || '', netto: betragFeld(k?.netto), steuer: betragFeld(k?.steuer), brutto: betragFeld(k?.brutto), bezahltAm: '', notiz: '',
  };
  // Kategorie vom letzten Beleg desselben Lieferanten übernehmen
  const frueher = zustand.eingaenge.find((e) => e.lieferant && e.lieferant === vorschlag.lieferant);
  if (frueher) vorschlag.kategorie = frueher.kategorie || '';
  let hinweis = k ? `<div class="kasten gut">Rechnungsdaten aus der ${esc(a.format)} ausgelesen. Bitte kurz prüfen.</div>` : '';
  if (k && profilPasstNicht(k)) hinweis += `<div class="kasten warn">Als Rechnungsempfänger ist „${esc(k.empfaenger.name)}“ angegeben, nicht ${esc(zustand.profil.name)}. Gehört der Beleg in diesen Geschäftsbereich?</div>`;
  if (a.warnung) hinweis += `<div class="kasten warn">${esc(a.warnung)}</div>`;
  let werte = vorschlag;
  for (;;) {
    const w = await eingangDialog({
      titel: `Eingangsrechnung erfassen${gesamt > 1 ? ` (${nr} von ${gesamt})` : ''}`,
      info: `${esc(datei.name)} · ${Math.ceil(a.bytes.length / 1024)} KB${mehrereBereiche() ? ` · Bereich: <strong>${esc(bereichName())}</strong>` : ''}`,
      format: a.format, werte, pruefung: hinweis,
    });
    if (!w) return;
    const { fehler, werte: v } = eingangWerteLesen(w);
    if (fehler.length) { werte = w; hinweis = `<div class="kasten schlecht"><strong>Bitte ergänzen:</strong><ul>${fehler.map((f) => `<li>${esc(f)}</li>`).join('')}</ul></div>`; continue; }
    const eintrag = {
      id: db.neueId(), bereich: zustand.bereich, belegnummer: naechsteBelegnummer(v.eingangsdatum),
      ...Object.fromEntries(EINGANG_FELDER.map((f) => [f, v[f] || ''])),
      format: a.format, dateiname: a.dateiname, mime: a.mime, datei: a.bytes, sha256: a.sha256,
      erkannt: k, erfasst: new Date().toISOString(), festgeschrieben: true, aenderungen: [],
    };
    await db.speichere('eingang', eintrag);
    await protokollieren('Eingangsrechnung erfasst', {
      belegnummer: eintrag.belegnummer, dateiname: eintrag.dateiname, sha256: eintrag.sha256, format: eintrag.format,
      eingangsdatum: eintrag.eingangsdatum, lieferant: eintrag.lieferant, nummer: eintrag.nummer, datum: eintrag.datum, brutto: eintrag.brutto,
    });
    await laden();
    zeichneEingang();
    meldung(`${eintrag.belegnummer} erfasst und festgeschrieben.`);
    return;
  }
}

function profilPasstNicht(k) {
  const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9äöüß]/g, '');
  const empf = norm(k.empfaenger?.name), ich = norm(zustand.profil.name);
  return empf && ich && !empf.includes(ich) && !ich.includes(empf) && !(k.empfaenger?.ustId && k.empfaenger.ustId === zustand.profil.ustId);
}

async function eingangDateien(dateien) {
  const liste = [...dateien];
  for (let i = 0; i < liste.length; i++) {
    try { await eingangErfassen(liste[i], i + 1, liste.length); } catch (e) { console.error(e); meldung(`${liste[i].name}: ${e.message}`, 6000); }
  }
}

async function eingangAktion(aktion, id) {
  const e = zustand.eingaenge.find((x) => x.id === id);
  if (!e) return;
  const blob = () => new Blob([e.datei], { type: e.mime || 'application/octet-stream' });
  if (aktion === 'original') herunterladen(blob(), `${e.belegnummer}_${e.dateiname}`);
  if (aktion === 'ansehen') eingangAnsehen(e, blob);
  if (aktion === 'bezahlt') {
    const datum = prompt(`Bezahlt am (TT.MM.JJJJ) – ${e.belegnummer} · ${e.lieferant}`, datumDe(heute()));
    if (!datum) return;
    const m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(datum.trim());
    if (!m) { meldung('Bitte das Datum als TT.MM.JJJJ angeben.'); return; }
    await eingangAendern(e, { bezahltAm: `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` }, 'Zahlung erfasst');
  }
  if (aktion === 'korrigieren') {
    let werte = Object.fromEntries(EINGANG_FELDER.map((f) => [f, ['netto', 'steuer', 'brutto'].includes(f) ? betragFeld(e[f]) : e[f]]));
    let hinweis = '<div class="kasten">Die Originaldatei bleibt unverändert. Alte und neue Werte werden protokolliert.</div>';
    for (;;) {
      const w = await eingangDialog({ titel: `${e.belegnummer} korrigieren`, info: `${esc(e.dateiname)} · erfasst ${datumDe(e.erfasst.slice(0, 10))}`, format: e.format, werte, korrektur: true, pruefung: hinweis });
      if (!w) return;
      const { fehler, werte: v } = eingangWerteLesen(w);
      if (!w.grund) fehler.push('Grund der Korrektur fehlt');
      if (fehler.length) { werte = w; hinweis = `<div class="kasten schlecht"><strong>Bitte ergänzen:</strong><ul>${fehler.map((f) => `<li>${esc(f)}</li>`).join('')}</ul></div>`; continue; }
      const neu = Object.fromEntries(EINGANG_FELDER.filter((f) => (v[f] || '') !== (e[f] || '')).map((f) => [f, v[f] || '']));
      if (!Object.keys(neu).length) { meldung('Keine Änderung.'); return; }
      await eingangAendern(e, neu, w.grund);
      return;
    }
  }
  if (aktion === 'ungueltig') {
    const grund = prompt(`${e.belegnummer} als ungültig markieren.\n\nDer Beleg bleibt mit Originaldatei im Archiv, zählt aber nicht mehr mit. Grund (z. B. „doppelt erfasst, siehe E-2027-0003“):`);
    if (!grund) return;
    e.ungueltig = { grund, zeit: new Date().toISOString() };
    await db.speichere('eingang', e);
    await protokollieren('Eingangsrechnung ungültig', { belegnummer: e.belegnummer, grund });
    await laden(); zeichneEingang();
  }
}

async function eingangAendern(e, neu, grund) {
  const vorher = Object.fromEntries(Object.keys(neu).map((f) => [f, e[f] || '']));
  Object.assign(e, neu);
  e.aenderungen = [...(e.aenderungen || []), { zeit: new Date().toISOString(), grund, vorher, nachher: neu }];
  await db.speichere('eingang', e);
  await protokollieren('Eingangsrechnung geändert', { belegnummer: e.belegnummer, grund, vorher, nachher: neu });
  await laden(); zeichneEingang();
  meldung(`${e.belegnummer} aktualisiert.`);
}

function eingangAnsehen(e, blob) {
  const k = e.erkannt;
  if (!k) {
    // PDF oder Bild ohne Rechnungsdaten: im Browser öffnen
    const url = URL.createObjectURL(blob());
    window.open(url, '_blank', 'noopener');
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    return;
  }
  const feld = (l, w) => (w ? `<div><span>${l}</span>${w}</div>` : '');
  const partei = (p) => [esc(p.name), esc(p.strasse), esc([p.plz, p.ort].filter(Boolean).join(' ')), p.land && p.land !== 'DE' ? esc(p.land) : '', p.ustId ? `USt-IdNr. ${esc(p.ustId)}` : '', p.steuernummer ? `St.-Nr. ${esc(p.steuernummer)}` : ''].filter(Boolean).join('<br>');
  const w = k.waehrung || 'EUR';
  $('#ansicht-titel').textContent = `${k.typ === 'gutschrift' ? 'Gutschrift' : 'Rechnung'} ${k.nummer} · ${e.belegnummer}`;
  $('#ansicht-inhalt').innerHTML = `
    <div class="ansicht-kopf">
      ${feld('Rechnungssteller', partei(k.lieferant))}
      ${feld('Rechnungsempfänger', partei(k.empfaenger))}
      <div>${feld('Rechnungsdatum', datumDe(k.datum))}${feld('Leistungsdatum', datumDe(k.leistungsdatum))}${feld('Fällig am', datumDe(k.faelligAm))}${feld('Format', esc(e.format))}</div>
    </div>
    <div class="tabelle-huelle"><table class="tabelle"><thead><tr><th>Leistung</th><th class="zahl">Menge</th><th class="zahl">Einzelpreis</th><th class="zahl">USt.</th><th class="zahl">Netto</th></tr></thead><tbody>
      ${k.positionen.map((p) => `<tr><td>${esc(p.bezeichnung)}${p.beschreibung ? `<br><span class="klein">${esc(p.beschreibung)}</span>` : ''}</td><td class="zahl">${esc(p.menge)} ${esc(EINHEITEN[p.einheit] || p.einheit)}</td><td class="zahl">${esc(String(p.einzelpreis).replace('.', ','))}</td><td class="zahl">${p.steuersatz ? esc(p.steuersatz) + ' %' : ''}</td><td class="zahl">${p.netto ? euro(cent(p.netto), w) : ''}</td></tr>`).join('')}
    </tbody></table></div>
    <dl class="summen">
      <dt>Netto</dt><dd>${euro(cent(k.netto || '0'), w)}</dd>
      ${k.steuern.map((s) => `<dt>USt. ${esc(s.satz || '0')} % (${esc(s.kategorie)}) auf ${euro(cent(s.basis || '0'), w)}${s.grund ? ` – ${esc(s.grund)}` : ''}</dt><dd>${euro(cent(s.steuer || '0'), w)}</dd>`).join('')}
      <dt class="gesamt">Rechnungsbetrag</dt><dd class="gesamt">${euro(cent(k.brutto || '0'), w)}</dd>
      ${k.zahlbetrag && k.zahlbetrag !== k.brutto ? `<dt>Zahlbetrag</dt><dd>${euro(cent(k.zahlbetrag), w)}</dd>` : ''}
    </dl>
    <p class="klein">${k.iban ? `Zahlung an IBAN ${esc(k.iban)}${k.verwendungszweck ? `, Verwendungszweck ${esc(k.verwendungszweck)}` : ''}. ` : ''}${esc(k.zahlungsbedingungen)}</p>
    ${k.hinweise.length ? `<p class="klein">${k.hinweise.map(esc).join('<br>')}</p>` : ''}
    ${(e.aenderungen || []).length ? `<p class="klein"><strong>Korrekturen der erfassten Angaben:</strong><br>${e.aenderungen.map((a) => `${esc(new Date(a.zeit).toLocaleString('de-DE'))}: ${esc(Object.entries(a.nachher).map(([f, v]) => `${f} ${a.vorher[f] || '–'} → ${v || '–'}`).join(', '))} (${esc(a.grund)})`).join('<br>')}</p>` : ''}
    <p class="klein">Diese Ansicht ist aus der E-Rechnung erzeugt. Maßgeblich ist die Originaldatei (SHA-256 <code>${e.sha256.slice(0, 16)}…</code>).</p>`;
  $('#dialog-ansicht').showModal();
}

// ---------------- Geschäftsbereiche ----------------
function zeichneBereiche() {
  $('#bereich-huelle').hidden = !mehrereBereiche();
  $('#bereich-wahl').innerHTML = zustand.bereiche.map((b) => `<option value="${esc(b.id)}">${esc(b.name)}</option>`).join('');
  $('#bereich-wahl').value = zustand.bereich;
  $('#bereich-liste').innerHTML = zustand.bereiche.map((b) => `<li class="${b.id === zustand.bereich ? 'aktiv' : ''}"><strong>${esc(b.name)}</strong>${b.id !== zustand.bereich ? `<button type="button" class="knopf-text" data-bereich="${esc(b.id)}">wechseln</button>` : ''}</li>`).join('');
}

async function bereichWechseln(id) {
  clearTimeout(profilTimer); await profilUebernehmen();
  clearTimeout(entwurfTimer); await entwurfSpeichern();
  await db.setzeEinstellung('aktiverBereich', id);
  location.hash = '';
  location.reload();
}

async function bereichAnlegen() {
  const name = prompt('Name des neuen Geschäftsbereichs, z. B. „Produkte (gewerblich)“:');
  if (!name?.trim()) return;
  const basis = name.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'bereich';
  let id = basis, i = 2;
  while (id === 'standard' || zustand.bereiche.some((b) => b.id === id)) id = `${basis}-${i++}`;
  const bereiche = [...zustand.bereiche, { id, name: name.trim() }];
  if (!zustand.bereiche.some((b) => b.id === 'standard')) bereiche.unshift({ id: 'standard', name: 'Hauptbereich' });
  await db.setzeEinstellung('bereiche', bereiche);
  // Absender- und Bankdaten übernehmen; Steuernummer und Nummernkreis gehören zum neuen Bereich
  const p = { ...zustand.profil, steuernummer: '', naechsteNummer: '1', praefix: '' };
  await db.setzeEinstellung(schl('profil', id), p);
  await protokollieren('Protokoll begonnen', { bereich: name.trim(), vorhandeneRechnungen: [] }, id);
  if (!confirm(`Bereich „${name.trim()}“ angelegt. Jetzt wechseln?\n\nTragen Sie dort unter „Meine Daten“ die Steuernummer und einen eigenen Nummernkreis (Präfix) ein.`)) { await laden(); zeichneBereiche(); return; }
  await bereichWechseln(id);
}

async function bereichUmbenennen() {
  const alt = bereichName();
  const name = prompt('Neuer Name für diesen Geschäftsbereich:', alt);
  if (!name?.trim() || name.trim() === alt) return;
  const bereiche = zustand.bereiche.some((b) => b.id === zustand.bereich) ? zustand.bereiche : [{ id: 'standard', name: 'Hauptbereich' }];
  await db.setzeEinstellung('bereiche', bereiche.map((b) => (b.id === zustand.bereich ? { ...b, name: name.trim() } : b)));
  await protokollieren('Bereich umbenannt', { vorher: alt, nachher: name.trim() });
  await laden(); zeichneBereiche();
}

// ---------------- Start ----------------
async function start() {
  await laden();
  await protokollStarten();
  await laden();
  if (db.istFluechtig()) {
    $('#banner').hidden = false;
    $('#banner').textContent = 'Dieser Browser erlaubt keine dauerhafte Speicherung. Ihre Eingaben gehen beim Schließen verloren.';
  }
  kundenAuswahlFuellen();
  profilFuellen();
  const entwurf = await db.einstellung(schl('entwurf'));
  // Ein Entwurf von gestern oder früher bekommt das heutige Rechnungsdatum
  if (entwurf?.datum && entwurf.datum < heute()) {
    // Vorgeschlagene Nummer aus einem anderen Jahr nicht übernehmen
    if (hatJahrPlatzhalter(zustand.profil.praefix) && entwurf.datum.slice(0, 4) !== heute().slice(0, 4)
      && entwurf.nummer?.startsWith(praefixAufloesen(zustand.profil.praefix, entwurf.datum))) delete entwurf.nummer;
    entwurf.datum = heute();
  }
  formularFuellen(entwurf || {});
  nummerBeispiel();
  produkteZeichnen();

  // Ereignisse
  $$('.tabs button').forEach((b) => b.addEventListener('click', () => zeigeTab(b.dataset.tab)));
  document.addEventListener('click', (e) => {
    const l = e.target.closest('[data-tab-link]');
    if (l) { e.preventDefault(); zeigeTab(l.dataset.tabLink); }
  });
  formR.addEventListener('input', aktualisiere);
  formR.datum.addEventListener('change', nummerNachziehen);
  formR.addEventListener('change', aktualisiere);
  $$('input[name=format]').forEach((r) => r.addEventListener('change', () => { $('#pruefliste').innerHTML = ''; entwurfSpeichern(); }));
  $('#position-neu').addEventListener('click', () => {
    const z = positionZeile({});
    $('#positionen').append(z); nummeriere(); aktualisiere(); $('[name=bezeichnung]', z).focus();
  });
  $('#kunde-auswahl').addEventListener('change', (e) => {
    const k = zustand.kunden.find((x) => x.id === e.target.value);
    if (k) kundeInFormular(k);
    else formSetzen(formR, { 'k.name': '', 'k.strasse': '', 'k.zusatz': '', 'k.plz': '', 'k.ort': '', 'k.land': 'DE', 'k.email': '', 'k.ustId': '', kaeuferreferenz: '' });
  });
  $('#erstellen').addEventListener('click', erstellen);
  $('#nur-xml').addEventListener('click', nurXml);
  $('#formular-leeren').addEventListener('click', async () => {
    if (!confirm('Formular leeren? Der Entwurf geht verloren.')) return;
    await db.setzeEinstellung(schl('entwurf'), null);
    formularFuellen({});
  });
  $('#import-xml').addEventListener('change', (e) => { if (e.target.files[0]) xmlImportieren(e.target.files[0]); e.target.value = ''; });

  $('#archiv-export').addEventListener('click', () => {
    const m = $('#archiv-monat').value;
    if (!m) return;
    archivHerunterladen({ von: `${m}-01`, bis: monatsEnde(m), titel: `Archivpaket ${monatName(m)}`, datei: `Rechnungsarchiv_${bereichSlug()}${m}.zip`, monat: m });
  });
  $('#pruefer-export').addEventListener('click', () => {
    const j = $('#archiv-jahr').value || heute().slice(0, 4);
    archivHerunterladen({ von: `${j}-01-01`, bis: `${j}-12-31`, titel: `Export für die Betriebsprüfung ${j}`, datei: `Betriebspruefung_Rechnungen_${bereichSlug()}${j}.zip` });
  });
  $('#protokoll-zeigen').addEventListener('click', protokollZeigen);

  formR.elements['k.land'].addEventListener('change', (e) => { formR.sprache.value = (e.target.value || 'DE').toUpperCase() !== 'DE' ? 'de-en' : 'de'; });

  // Eingangsrechnungen
  $('#eingang-datei').addEventListener('change', (e) => { const f = [...e.target.files]; e.target.value = ''; if (f.length) eingangDateien(f); });
  const ablage = $('#eingang-ablage');
  ablage.addEventListener('dragover', (e) => { e.preventDefault(); ablage.classList.add('ziehen'); });
  ablage.addEventListener('dragleave', () => ablage.classList.remove('ziehen'));
  ablage.addEventListener('drop', (e) => { e.preventDefault(); ablage.classList.remove('ziehen'); if (e.dataTransfer.files.length) eingangDateien(e.dataTransfer.files); });
  $('#eingang-jahr').addEventListener('change', zeichneEingang);
  $('#eingang-status').addEventListener('change', zeichneEingang);
  $('#tabelle-eingang').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-aktion]');
    if (b) eingangAktion(b.dataset.aktion, b.closest('tr').dataset.id);
  });

  // Geschäftsbereiche
  zeichneBereiche();
  $('#bereich-wahl').addEventListener('change', (e) => bereichWechseln(e.target.value));
  $('#bereich-neu').addEventListener('click', bereichAnlegen);
  $('#bereich-umbenennen').addEventListener('click', bereichUmbenennen);
  $('#bereich-liste').addEventListener('click', (e) => { const b = e.target.closest('[data-bereich]'); if (b) bereichWechseln(b.dataset.bereich); });
  $('#archiv-pruefen').addEventListener('change', (e) => { if (e.target.files[0]) archivDateiPruefen(e.target.files[0]); e.target.value = ''; });
  $('#filter-jahr').addEventListener('change', zeichneListe);
  $('#filter-status').addEventListener('change', zeichneListe);
  $('#tabelle-rechnungen').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-aktion]');
    if (b) listenAktion(b.dataset.aktion, b.closest('tr').dataset.id);
  });

  $('#kunde-neu').addEventListener('click', () => kundeBearbeiten(null));
  $('#tabelle-kunden').addEventListener('click', (e) => {
    const tr = e.target.closest('tr[data-id]');
    if (tr) kundeBearbeiten(zustand.kunden.find((k) => k.id === tr.dataset.id));
  });
  formK.addEventListener('submit', async (e) => {
    e.preventDefault();
    const w = formWerte(formK);
    if (!w.name) { meldung('Bitte einen Namen angeben.'); return; }
    if (w.email && !emailGueltig(w.email)) { meldung('Die E-Mail-Adresse ist ungültig.'); return; }
    w.ustId = ustIdNormal(w.ustId);
    const k = { ...(kundeBearbeitet || { id: db.neueId(), erstellt: new Date().toISOString() }), ...w, land: (w.land || 'DE').toUpperCase() };
    const vorher = kundeBearbeitet || {};
    await db.speichere('kunden', k);
    if (k.viesDatum && (k.viesDatum !== vorher.viesDatum || k.viesErgebnis !== vorher.viesErgebnis || k.viesNummer !== vorher.viesNummer || k.ustId !== vorher.ustId)) {
      await protokollieren('USt-IdNr. geprüft', { kunde: k.name, ustId: k.ustId, ergebnis: k.viesErgebnis || 'nicht angegeben', datum: k.viesDatum, abfragenummer: k.viesNummer || null });
    }
    await laden(); kundenAuswahlFuellen(); zeichneKunden(); kundeBearbeiten(k);
    meldung('Kunde gespeichert.');
  });
  $('#kunde-loeschen').addEventListener('click', async () => {
    if (!kundeBearbeitet || !confirm(`${kundeBearbeitet.name} aus der Kundenliste löschen? Bestehende Rechnungen bleiben erhalten.`)) return;
    await db.loesche('kunden', kundeBearbeitet.id);
    await laden(); kundenAuswahlFuellen(); zeichneKunden(); formK.hidden = true;
  });
  $('#vies-pruefen').addEventListener('click', viesPruefen);
  formK.ustId.addEventListener('input', () => viesAnzeigen(kundeBearbeitet));

  formPr.einheit.innerHTML = Object.entries(EINHEITEN).map(([c, l]) => `<option value="${c}">${l}</option>`).join('');
  $('#produkt-neu').addEventListener('click', () => produktBearbeiten(null));
  $('#produkt-liste').addEventListener('click', (e) => {
    const b = e.target.closest('[data-produkt]');
    if (b) produktBearbeiten(zustand.produkte.find((x) => x.id === b.dataset.produkt));
  });
  $('#produkt-abbrechen').addEventListener('click', () => { formPr.hidden = true; });
  formPr.addEventListener('submit', async (e) => {
    e.preventDefault();
    const w = formWerte(formPr);
    if (!w.bezeichnung) return;
    if (w.einzelpreis && typeof dez(w.einzelpreis) !== 'bigint') { meldung('Der Preis ist keine Zahl.'); return; }
    if (zustand.produkte.some((x) => x.bezeichnung === w.bezeichnung && x.id !== produktBearbeitet?.id)) { meldung('Ein Produkt mit dieser Bezeichnung gibt es schon.'); return; }
    const x = { ...(produktBearbeitet || { id: db.neueId() }), ...w, steuersatz: String(w.steuersatz || '19').replace(',', '.') };
    await produkteSpeichern([...zustand.produkte.filter((y) => y.id !== x.id), x]);
    formPr.hidden = true;
    meldung('Produkt gespeichert.');
  });
  $('#produkt-loeschen').addEventListener('click', async () => {
    if (!produktBearbeitet || !confirm(`„${produktBearbeitet.bezeichnung}“ aus der Produktliste löschen? Bestehende Rechnungen bleiben unverändert.`)) return;
    await produkteSpeichern(zustand.produkte.filter((y) => y.id !== produktBearbeitet.id));
    formPr.hidden = true;
  });

  $('#kunde-rechnung').addEventListener('click', () => {
    if (!kundeBearbeitet) return;
    $('#kunde-auswahl').value = kundeBearbeitet.id;
    kundeInFormular(kundeBearbeitet);
    zeigeTab('rechnung');
  });

  formP.addEventListener('submit', (e) => { e.preventDefault(); profilSpeichern(); });
  formP.addEventListener('input', profilAutomatisch);
  formP.addEventListener('change', profilAutomatisch);
  $('#logo-datei').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    if (f.size > 1.5e6) { meldung('Das Logo ist größer als 1,5 MB. Bitte eine kleinere Datei wählen.'); return; }
    const typ = f.type === 'image/png' ? 'png' : 'jpg';
    const bytes = new Uint8Array(await f.arrayBuffer());
    let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    zustand.profil.logo = { typ, daten: btoa(s) };
    await db.setzeEinstellung(schl('profil'), zustand.profil);
    profilFuellen(); meldung('Logo gespeichert.');
  });
  $('#logo-entfernen').addEventListener('click', async () => {
    delete zustand.profil.logo; await db.setzeEinstellung(schl('profil'), zustand.profil); profilFuellen();
  });
  $('#profil-export').addEventListener('click', async () => {
    clearTimeout(profilTimer); await profilUebernehmen();
    herunterladen(JSON.stringify({ format: 'e-rechnung-de-profil', version: 1, profil: zustand.profil }, null, 1), 'meine-rechnungsdaten.json', 'application/json');
  });
  $('#profil-import').addEventListener('change', async (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    try {
      const d = JSON.parse(await f.text());
      if (d.format !== 'e-rechnung-de-profil') throw new Error('Das ist keine Profil-Datei dieses Werkzeugs.');
      zustand.profil = { ...STANDARD_PROFIL, ...d.profil };
      await db.setzeEinstellung(schl('profil'), zustand.profil);
      profilFuellen(); meldung('Profil geladen.');
    } catch (err) { meldung(err.message, 6000); }
  });
  $('#sicherung-export').addEventListener('click', async () => {
    clearTimeout(profilTimer); await profilUebernehmen();
    clearTimeout(entwurfTimer); await entwurfSpeichern();
    herunterladen(await db.sicherungErstellen(), `e-rechnung-sicherung-${heute()}.json`, 'application/json');
    await db.setzeEinstellung('letzteSicherung', new Date().toISOString());
    await protokollieren('Komplettsicherung erstellt', {});
    letzteSicherungAnzeigen();
  });
  $('#sicherung-import').addEventListener('change', async (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    const ersetzen = confirm('Sicherung einspielen.\n\nOK: Alle Daten in diesem Browser durch die Sicherung ersetzen.\nAbbrechen: Sicherung zu den vorhandenen Daten hinzufügen.');
    try {
      await db.sicherungEinspielen(await f.text(), { ersetzen });
      await protokollieren('Sicherung eingespielt', { datei: f.name, ersetzen });
      await laden(); kundenAuswahlFuellen(); profilFuellen(); formularFuellen((await db.einstellung(schl('entwurf'))) || {});
      meldung('Sicherung eingespielt.');
    } catch (err) { meldung(err.message, 6000); }
  });
  $('#alles-loeschen').addEventListener('click', async () => {
    if (!confirm('Wirklich ALLE Daten (alle Geschäftsbereiche: Meine Daten, Kunden, Rechnungen, Eingangsrechnungen, Protokoll) in diesem Browser löschen?\n\nIhre Archivpakete bleiben davon unberührt. Laden Sie vorher die Archivpakete aller Monate herunter.')) return;
    if (!confirm('Letzte Rückfrage: Das lässt sich nicht rückgängig machen. Haben Sie eine Sicherung?')) return;
    for (const s of db.STORES) await db.leere(s);
    location.reload();
  });

  await letzteSicherungAnzeigen();
  const start = location.hash.slice(1);
  zeigeTab(['rechnung', 'liste', 'eingang', 'kunden', 'archiv', 'profil'].includes(start) ? start : (zustand.profil.name ? 'rechnung' : 'profil'));
  if (!zustand.profil.name) meldung('Willkommen! Tragen Sie zuerst Ihre eigenen Daten ein.', 5000);
  document.body.dataset.bereit = '1'; // Seite fertig geladen (für Tests)
}

start();
