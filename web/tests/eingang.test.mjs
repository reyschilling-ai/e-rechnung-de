// Eingangsrechnungen: CII und UBL lesen, eingebettetes XML aus PDF holen, Eingangsbuch,
// Archivpaket mit Eingangsbelegen, Protokoll je Geschäftsbereich.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as PDFLib from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { sync as parse } from 'slimdom-sax-parser';
import { erzeugen } from '../js/cii.js';
import { pdfErzeugen } from '../js/pdf.js';
import { eRechnungLesen, pdfXmlFinden, eingangsbuchCsv, originalPfad } from '../js/eingang.js';
import { eintragBerechnen, kettePruefen, eintraegeDesBereichs, sha256 } from '../js/protokoll.js';
import { archivErstellen, archivPruefen } from '../js/archiv.js';
import { zipLesen, zipErstellen } from '../js/zip.js';
import { BEISPIELE } from './beispiele.mjs';

const parser = { parseFromString: (s) => parse(s) };
const lies = (p) => new Uint8Array(fs.readFileSync(new URL(p, import.meta.url)));

const UBL = fs.readFileSync(new URL('./ubl_beispiel.xml', import.meta.url), 'utf8');

test('UBL-XRechnung lesen', () => {
  const e = eRechnungLesen(UBL, parser);
  assert.equal(e.format, 'XRechnung (UBL)');
  assert.equal(e.nummer, 'RE-88812');
  assert.equal(e.datum, '2027-01-05');
  assert.equal(e.faelligAm, '2027-01-19');
  assert.equal(e.lieferant.name, 'Hosting & Co. GmbH');
  assert.equal(e.lieferant.ustId, 'DE123456789');
  assert.deepEqual([e.netto, e.steuer, e.brutto], ['20.00', '3.80', '23.80']);
  assert.equal(e.positionen[0].bezeichnung, 'Webhosting Januar');
  assert.equal(e.iban, 'DE89370400440532013000');
});

test('CII-XRechnung lesen (Rundlauf mit eigener Erzeugung)', () => {
  const r = BEISPIELE.regelbesteuert;
  const e = eRechnungLesen(erzeugen(r), parser);
  assert.equal(e.format, 'XRechnung (CII)');
  assert.equal(e.nummer, r.nummer);
  assert.equal(e.lieferant.name, r.verkaeufer.name);
  assert.equal(e.brutto, '2316.64');
  assert.equal(e.steuer, '361.84');
  assert.equal(e.positionen.length, r.positionen.length);
});

test('Kein Rechnungs-XML wird abgelehnt', () => {
  assert.throws(() => eRechnungLesen('<foo/>', parser), /Unbekanntes XML-Format/);
});

test('ZUGFeRD-PDF: eingebettetes XML finden, reine PDF ohne XML', async () => {
  const r = BEISPIELE.regelbesteuert;
  const opt = { schriften: { normal: lies('../assets/LiberationSans-Regular.ttf'), fett: lies('../assets/LiberationSans-Bold.ttf') },
    icc: lies('../assets/sRGB.icc'), jetzt: new Date('2027-01-15T10:00:00Z') };
  const xml = erzeugen(r);
  const mit = await pdfErzeugen({ PDFLib, fontkit }, r, { ...opt, xml });
  const gefunden = await pdfXmlFinden(mit, PDFLib);
  assert.equal(gefunden.name, 'xrechnung.xml');
  assert.equal(gefunden.xml, xml);
  const ohne = await pdfErzeugen({ PDFLib, fontkit }, r, opt);
  assert.equal(await pdfXmlFinden(ohne, PDFLib), null);
  assert.equal(await pdfXmlFinden(new TextEncoder().encode('kein pdf'), PDFLib), null);
});

test('Protokollketten je Geschäftsbereich, alte Einträge bleiben gültig', async () => {
  const a1 = await eintragBerechnen(null, 'A', { x: 1 }, '2027-01-01T00:00:00Z');
  const b1 = await eintragBerechnen(null, 'B', { x: 1 }, '2027-01-01T00:00:00Z', 'produkte');
  const a2 = await eintragBerechnen(a1, 'A', { x: 2 }, '2027-01-02T00:00:00Z', 'standard');
  assert.equal(a1.id, '0000000001');
  assert.equal(b1.id, 'produkte-0000000001');
  assert.equal(a1.bereich, undefined);
  assert.equal(b1.bereich, 'produkte');
  const alle = [a1, b1, a2];
  assert.ok((await kettePruefen(eintraegeDesBereichs(alle, 'standard'))).ok);
  assert.ok((await kettePruefen(eintraegeDesBereichs(alle, 'produkte'))).ok);
  // Bereich nachträglich umhängen fällt auf
  const umgehaengt = { ...b1, bereich: undefined };
  assert.ok(!(await kettePruefen([umgehaengt])).ok);
});

test('Archivpaket mit Eingangsrechnungen: gültig, ausgetauschtes Original erkannt', async () => {
  const original = new TextEncoder().encode(UBL);
  const e = { id: 'x', belegnummer: 'E-2027-0001', eingangsdatum: '2027-01-06', typ: 'rechnung', lieferant: 'Hosting & Co. GmbH',
    lieferantUstId: 'DE123456789', nummer: 'RE-88812', datum: '2027-01-05', netto: '20.00', steuer: '3.80', brutto: '23.80',
    waehrung: 'EUR', kategorie: 'IT', format: 'XRechnung (UBL)', dateiname: 'RE-88812.xml', datei: original,
    erfasst: '2027-01-06T09:00:00Z', sha256: await sha256(original) };
  const prot = [await eintragBerechnen(null, 'Eingangsrechnung erfasst', { belegnummer: e.belegnummer, dateiname: e.dateiname, sha256: e.sha256 }, undefined, 'produkte')];
  const a = await archivErstellen({ rechnungen: [], eingaenge: [e], protokoll: prot, profil: { name: 'Test' }, bereich: 'Produkte',
    von: '2027-01-01', bis: '2027-01-31', titel: 'Archiv Januar 2027' });
  const ok = await archivPruefen(a.zip);
  assert.ok(ok.ok, ok.meldungen.join('\n'));
  assert.equal(ok.eingaenge, 1);
  const d = await zipLesen(a.zip);
  assert.ok(d.has(originalPfad(e)));
  assert.ok(!d.has('rechnungsausgangsbuch.csv'));
  const buch = new TextDecoder().decode(d.get('rechnungseingangsbuch.csv'));
  assert.match(buch, /E-2027-0001;06\.01\.2027;Rechnung;Hosting & Co\. GmbH/);
  assert.match(new TextDecoder().decode(d.get('index.xml')), /Rechnungseingangsbuch/);
  // Original austauschen und Prüfsummenliste anpassen
  const neu = new TextEncoder().encode(UBL.replace('23.80', '2380.00'));
  const dateien = [...d].filter(([n]) => n !== 'pruefsummen.sha256').map(([name, daten]) => ({ name, daten: name.startsWith('eingang/') ? neu : daten }));
  const summen = [];
  for (const f of dateien) summen.push(`${await sha256(f.daten)}  ${f.name}`);
  const gefaelscht = zipErstellen([...dateien, { name: 'pruefsummen.sha256', daten: summen.join('\n') + '\n' }]);
  const f = await archivPruefen(gefaelscht);
  assert.ok(!f.ok);
  assert.match(f.meldungen.join(), /eingegangenen Original/);
});

test('Eingangsbuch: Gutschrift negativ, ungültige Belege markiert', () => {
  const csv = eingangsbuchCsv([
    { belegnummer: 'E-2027-0002', eingangsdatum: '2027-01-08', typ: 'gutschrift', lieferant: 'X', netto: '10.00', steuer: '1.90', brutto: '11.90', sha256: 'a', format: 'PDF', dateiname: 'g.pdf' },
    { belegnummer: 'E-2027-0001', eingangsdatum: '2027-01-07', typ: 'rechnung', lieferant: 'Y', netto: '5.00', steuer: '0.00', brutto: '5.00', sha256: 'b', format: 'PDF', dateiname: 'y.pdf', ungueltig: { grund: 'doppelt erfasst' } },
  ]);
  const z = csv.trim().split('\r\n');
  assert.match(z[1], /^E-2027-0001;.*ungültig: doppelt erfasst/);
  assert.match(z[2], /;-10,00;-1,90;-11,90;/);
});
