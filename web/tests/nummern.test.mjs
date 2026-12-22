// Nummernkreis mit Jahr-Platzhalter und Formatprüfung der USt-IdNr.
import test from 'node:test';
import assert from 'node:assert/strict';
import { nummerVorschlagen, praefixAufloesen, jahrPasstNicht, ustIdPruefen, ustIdNormal } from '../js/nummern.js';

test('Präfix ohne Platzhalter: wie bisher ab „Nächste Nr.“, belegte Nummern übersprungen', () => {
  const p = { praefix: '2027-', naechsteNummer: '2', stellen: '3' };
  assert.equal(nummerVorschlagen(p, ['2027-002'], '2027-03-01', '2027'), '2027-003');
  assert.equal(nummerVorschlagen({ stellen: '4' }, [], '2027-03-01', '2027'), '0001');
});

test('{JJJJ} und {JJ} werden zum Jahr des Rechnungsdatums', () => {
  assert.equal(praefixAufloesen('{JJJJ}-RS-', '2026-12-30'), '2026-RS-');
  assert.equal(praefixAufloesen('P-{jj}/', '2027-01-04'), 'P-27/');
  assert.equal(praefixAufloesen('RS-', '2027-01-04'), 'RS-');
});

test('{JJJJ}: Zählung beginnt in jedem Jahr neu, „Nächste Nr.“ gilt nur für ihr Jahr', () => {
  const p = { praefix: '{JJJJ}-RS-', naechsteNummer: '3', stellen: '3', nummerJahr: '2026' };
  const vergeben = ['2026-RS-001', '2026-RS-002'];
  assert.equal(nummerVorschlagen(p, vergeben, '2026-12-30', '2026'), '2026-RS-003');
  assert.equal(nummerVorschlagen(p, vergeben, '2027-01-02', '2026'), '2027-RS-001');
  assert.equal(nummerVorschlagen(p, [...vergeben, '2027-RS-001'], '2027-01-05', '2027'), '2027-RS-002');
  // Ohne nummerJahr gilt „Nächste Nr.“ für das laufende Jahr
  assert.equal(nummerVorschlagen({ praefix: '{JJJJ}-', naechsteNummer: '7' }, [], '2027-02-01', '2027'), '2027-007');
  assert.equal(nummerVorschlagen({ praefix: '{JJJJ}-', naechsteNummer: '7' }, [], '2028-02-01', '2027'), '2028-001');
});

test('Jahr in der Nummer passt nicht zum Rechnungsdatum', () => {
  assert.equal(jahrPasstNicht('2027-RS-002', '2026-12-30'), true);
  assert.equal(jahrPasstNicht('2026-RS-002', '2026-12-30'), false);
  assert.equal(jahrPasstNicht('RS-0042', '2026-12-30'), false);
  assert.equal(jahrPasstNicht('120270001', '2026-12-30'), false);
});

test('USt-IdNr.: Format je Land', () => {
  assert.equal(ustIdNormal(' atu 135-856.27 '), 'ATU13585627');
  for (const gut of ['ATU13585627', 'DE811115368', 'FR40303265045', 'NL123456789B01', 'IE6388047V', 'ESB12345678', 'EL123456789', 'XI123456789'])
    assert.equal(ustIdPruefen(gut).ok, true, gut);
  for (const schlecht of ['AT13585627', 'DE12345678', 'NL123456789', 'GR123456789', 'US123456789', '', 'FRIO303265045'])
    assert.equal(ustIdPruefen(schlecht).ok, false, schlecht);
});
