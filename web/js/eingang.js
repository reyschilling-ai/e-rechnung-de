// Eingangsrechnungen: E-Rechnungen (XRechnung CII oder UBL, ZUGFeRD/Factur-X-PDF) lesen,
// Eingangsbuch erzeugen. Die Originaldatei bleibt unverändert; ausgelesen werden nur
// Angaben für die Liste und eine lesbare Ansicht.

import { centText, datumDe } from './modell.js';

// ---------- XML-Hilfen (nur localName, damit Präfixe egal sind) ----------
const kinder = (el, name) => (el ? [...el.childNodes].filter((n) => n.nodeType === 1 && n.localName === name) : []);
function alle(el, pfad) {
  let ebene = el ? [el] : [];
  for (const teil of pfad.split('/')) ebene = ebene.flatMap((e) => kinder(e, teil));
  return ebene;
}
const eins = (el, pfad) => alle(el, pfad)[0] || null;
const txt = (el, pfad) => (eins(el, pfad)?.textContent || '').trim();
const attr = (el, name) => (el?.getAttribute?.(name) || '');

const ccDatum = (s) => (/^\d{8}$/.test(s) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}` : s);
const betrag = (s) => {
  const t = String(s || '').trim();
  if (!t || !/^-?\d+(\.\d+)?$/.test(t)) return '';
  const [ganz, nach = ''] = t.split('.');
  const c = BigInt(ganz.replace('-', '') + (nach + '00').slice(0, 2)) * (t.startsWith('-') ? -1n : 1n);
  return centText(c);
};

// Steuernummern und USt-IdNr. aus Registrierungen
function ciiPartei(p) {
  const reg = alle(p, 'SpecifiedTaxRegistration').map((r) => ({ art: attr(eins(r, 'ID'), 'schemeID'), id: txt(r, 'ID') }));
  return {
    name: txt(p, 'Name'),
    ustId: reg.find((r) => r.art === 'VA')?.id || '',
    steuernummer: reg.find((r) => r.art === 'FC')?.id || '',
    strasse: txt(p, 'PostalTradeAddress/LineOne'), plz: txt(p, 'PostalTradeAddress/PostcodeCode'),
    ort: txt(p, 'PostalTradeAddress/CityName'), land: txt(p, 'PostalTradeAddress/CountryID'),
  };
}

function ciiLesen(wurzel) {
  const dok = eins(wurzel, 'ExchangedDocument');
  const tx = eins(wurzel, 'SupplyChainTradeTransaction');
  const ag = eins(tx, 'ApplicableHeaderTradeAgreement');
  const st = eins(tx, 'ApplicableHeaderTradeSettlement');
  const sum = eins(st, 'SpecifiedTradeSettlementHeaderMonetarySummation');
  const waehrung = txt(st, 'InvoiceCurrencyCode') || 'EUR';
  const steuerGesamt = alle(sum, 'TaxTotalAmount').find((e) => !attr(e, 'currencyID') || attr(e, 'currencyID') === waehrung);
  const typCode = txt(dok, 'TypeCode');
  return {
    format: 'XRechnung (CII)',
    typ: typCode === '381' ? 'gutschrift' : 'rechnung', typCode,
    nummer: txt(dok, 'ID'),
    datum: ccDatum(txt(dok, 'IssueDateTime/DateTimeString')),
    leistungsdatum: ccDatum(txt(tx, 'ApplicableHeaderTradeDelivery/ActualDeliverySupplyChainEvent/OccurrenceDateTime/DateTimeString')),
    faelligAm: ccDatum(txt(st, 'SpecifiedTradePaymentTerms/DueDateDateTime/DateTimeString')),
    zahlungsbedingungen: txt(st, 'SpecifiedTradePaymentTerms/Description'),
    lieferant: ciiPartei(eins(ag, 'SellerTradeParty')),
    empfaenger: ciiPartei(eins(ag, 'BuyerTradeParty')),
    waehrung,
    netto: betrag(txt(sum, 'TaxBasisTotalAmount')),
    steuer: betrag(steuerGesamt?.textContent) || '0.00',
    brutto: betrag(txt(sum, 'GrandTotalAmount')),
    zahlbetrag: betrag(txt(sum, 'DuePayableAmount')),
    iban: txt(st, 'SpecifiedTradeSettlementPaymentMeans/PayeePartyCreditorFinancialAccount/IBANID'),
    verwendungszweck: txt(st, 'PaymentReference'),
    steuern: alle(st, 'ApplicableTradeTax').map((t) => ({
      kategorie: txt(t, 'CategoryCode'), satz: txt(t, 'RateApplicablePercent'),
      basis: betrag(txt(t, 'BasisAmount')), steuer: betrag(txt(t, 'CalculatedAmount')), grund: txt(t, 'ExemptionReason'),
    })),
    positionen: alle(tx, 'IncludedSupplyChainTradeLineItem').map((p) => {
      const menge = eins(p, 'SpecifiedLineTradeDelivery/BilledQuantity');
      return {
        bezeichnung: txt(p, 'SpecifiedTradeProduct/Name'), beschreibung: txt(p, 'SpecifiedTradeProduct/Description'),
        menge: menge?.textContent.trim() || '', einheit: attr(menge, 'unitCode'),
        einzelpreis: txt(p, 'SpecifiedLineTradeAgreement/NetPriceProductTradePrice/ChargeAmount'),
        netto: betrag(txt(p, 'SpecifiedLineTradeSettlement/SpecifiedTradeSettlementLineMonetarySummation/LineTotalAmount')),
        steuersatz: txt(p, 'SpecifiedLineTradeSettlement/ApplicableTradeTax/RateApplicablePercent'),
      };
    }),
    hinweise: alle(dok, 'IncludedNote').map((n) => txt(n, 'Content')).filter(Boolean),
  };
}

function ublPartei(p) {
  const steuer = alle(p, 'Party/PartyTaxScheme');
  const ustId = steuer.find((s) => txt(s, 'TaxScheme/ID') === 'VAT');
  const andere = steuer.find((s) => txt(s, 'TaxScheme/ID') !== 'VAT');
  return {
    name: txt(p, 'Party/PartyLegalEntity/RegistrationName') || txt(p, 'Party/PartyName/Name'),
    ustId: ustId ? txt(ustId, 'CompanyID') : '', steuernummer: andere ? txt(andere, 'CompanyID') : '',
    strasse: txt(p, 'Party/PostalAddress/StreetName'), plz: txt(p, 'Party/PostalAddress/PostalZone'),
    ort: txt(p, 'Party/PostalAddress/CityName'), land: txt(p, 'Party/PostalAddress/Country/IdentificationCode'),
  };
}

function ublLesen(wurzel) {
  const gutschrift = wurzel.localName === 'CreditNote';
  const zeile = gutschrift ? 'CreditNoteLine' : 'InvoiceLine';
  const sum = eins(wurzel, 'LegalMonetaryTotal');
  const waehrung = txt(wurzel, 'DocumentCurrencyCode') || 'EUR';
  const steuerGesamt = alle(wurzel, 'TaxTotal').find((t) => attr(eins(t, 'TaxAmount'), 'currencyID') === waehrung) || eins(wurzel, 'TaxTotal');
  const typCode = txt(wurzel, gutschrift ? 'CreditNoteTypeCode' : 'InvoiceTypeCode');
  return {
    format: 'XRechnung (UBL)',
    typ: gutschrift || typCode === '381' ? 'gutschrift' : 'rechnung', typCode,
    nummer: txt(wurzel, 'ID'),
    datum: txt(wurzel, 'IssueDate'),
    leistungsdatum: txt(wurzel, 'Delivery/ActualDeliveryDate'),
    faelligAm: txt(wurzel, 'DueDate') || txt(wurzel, 'PaymentMeans/PaymentDueDate'),
    zahlungsbedingungen: txt(wurzel, 'PaymentTerms/Note'),
    lieferant: ublPartei(eins(wurzel, 'AccountingSupplierParty')),
    empfaenger: ublPartei(eins(wurzel, 'AccountingCustomerParty')),
    waehrung,
    netto: betrag(txt(sum, 'TaxExclusiveAmount')),
    steuer: betrag(txt(steuerGesamt, 'TaxAmount')) || '0.00',
    brutto: betrag(txt(sum, 'TaxInclusiveAmount')),
    zahlbetrag: betrag(txt(sum, 'PayableAmount')),
    iban: txt(wurzel, 'PaymentMeans/PayeeFinancialAccount/ID'),
    verwendungszweck: txt(wurzel, 'PaymentMeans/PaymentID'),
    steuern: alle(steuerGesamt, 'TaxSubtotal').map((t) => ({
      kategorie: txt(t, 'TaxCategory/ID'), satz: txt(t, 'TaxCategory/Percent'),
      basis: betrag(txt(t, 'TaxableAmount')), steuer: betrag(txt(t, 'TaxAmount')), grund: txt(t, 'TaxCategory/TaxExemptionReason'),
    })),
    positionen: alle(wurzel, zeile).map((p) => {
      const menge = eins(p, gutschrift ? 'CreditedQuantity' : 'InvoicedQuantity');
      return {
        bezeichnung: txt(p, 'Item/Name'), beschreibung: txt(p, 'Item/Description'),
        menge: menge?.textContent.trim() || '', einheit: attr(menge, 'unitCode'),
        einzelpreis: txt(p, 'Price/PriceAmount'), netto: betrag(txt(p, 'LineExtensionAmount')),
        steuersatz: txt(p, 'Item/ClassifiedTaxCategory/Percent'),
      };
    }),
    hinweise: kinder(wurzel, 'Note').map((n) => n.textContent.trim()).filter(Boolean),
  };
}

/** Liest eine E-Rechnung (CII oder UBL). Wirft einen Fehler, wenn das XML keine Rechnung ist. */
export function eRechnungLesen(xmlText, parser = new DOMParser()) {
  const doc = parser.parseFromString(xmlText, 'application/xml');
  const w = doc.documentElement;
  if (!w || w.localName === 'parsererror' || doc.getElementsByTagName?.('parsererror')?.length) throw new Error('Die Datei ist kein gültiges XML.');
  if (w.localName === 'CrossIndustryInvoice') return ciiLesen(w);
  if (w.localName === 'Invoice' || w.localName === 'CreditNote') return ublLesen(w);
  throw new Error(`Unbekanntes XML-Format (${w.localName}). Erwartet wird eine XRechnung in CII oder UBL.`);
}

/**
 * Sucht in einer PDF eingebettete Rechnungsdaten (ZUGFeRD, Factur-X, XRechnung als Anhang).
 * Gibt { name, xml } zurück oder null.
 */
export async function pdfXmlFinden(bytes, PDFLib) {
  const { PDFDocument, PDFName, PDFDict, PDFArray, PDFRawStream, decodePDFRawStream } = PDFLib;
  let doc;
  try {
    doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false, throwOnInvalidObject: false });
  } catch { return null; }
  const ctx = doc.context;
  const los = (o) => (o ? ctx.lookup(o) : undefined);
  const specs = [];
  const sammle = (knoten) => {
    knoten = los(knoten);
    if (!(knoten instanceof PDFDict)) return;
    const namen = los(knoten.get(PDFName.of('Names')));
    if (namen instanceof PDFArray) for (let i = 1; i < namen.size(); i += 2) specs.push(los(namen.get(i)));
    const kids = los(knoten.get(PDFName.of('Kids')));
    if (kids instanceof PDFArray) for (let i = 0; i < kids.size(); i++) sammle(kids.get(i));
  };
  const names = los(doc.catalog.get(PDFName.of('Names')));
  if (names instanceof PDFDict) sammle(names.get(PDFName.of('EmbeddedFiles')));
  const af = los(doc.catalog.get(PDFName.of('AF')));
  if (af instanceof PDFArray) for (let i = 0; i < af.size(); i++) specs.push(los(af.get(i)));

  const kandidaten = [];
  for (const spec of specs) {
    if (!(spec instanceof PDFDict)) continue;
    const nameObj = spec.get(PDFName.of('UF')) || spec.get(PDFName.of('F'));
    const name = nameObj?.decodeText ? nameObj.decodeText() : String(nameObj || '');
    const ef = los(spec.get(PDFName.of('EF')));
    if (!(ef instanceof PDFDict)) continue;
    const strom = los(ef.get(PDFName.of('F')) || ef.get(PDFName.of('UF')));
    if (!(strom instanceof PDFRawStream)) continue;
    let inhalt;
    try { inhalt = decodePDFRawStream(strom).decode(); } catch { continue; }
    kandidaten.push({ name, xml: new TextDecoder().decode(inhalt) });
  }
  const bekannt = /^(factur-x|zugferd-invoice|xrechnung|order-x)\.xml$/i;
  return kandidaten.find((k) => bekannt.test(k.name)) || kandidaten.find((k) => /\.xml$/i.test(k.name)) || null;
}

// ---------- Eingangsbuch ----------
const cent = (s) => BigInt(String(s || '0').replace('.', '').replace(/^(-?)0+(?=\d)/, '$1') || '0');
const betragDe = (c) => centText(c).replace('.', ',');
const csvFeld = (v) => {
  const s = String(v ?? '');
  return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export const EINGANG_SPALTEN = [
  ['Belegnummer', 'AlphaNumeric'], ['Eingangsdatum', 'Date'], ['Belegart', 'AlphaNumeric'], ['Lieferant', 'AlphaNumeric'],
  ['Lieferant_UStIdNr', 'AlphaNumeric'], ['Rechnungsnummer', 'AlphaNumeric'], ['Rechnungsdatum', 'Date'],
  ['Netto', 'Numeric'], ['Umsatzsteuer', 'Numeric'], ['Brutto', 'Numeric'], ['Waehrung', 'AlphaNumeric'],
  ['Kategorie', 'AlphaNumeric'], ['Bezahlt_am', 'Date'], ['Status', 'AlphaNumeric'], ['Format', 'AlphaNumeric'],
  ['Originaldatei', 'AlphaNumeric'], ['Erfasst_am', 'AlphaNumeric'], ['SHA256_Original', 'AlphaNumeric'],
];

export const originalPfad = (e) => `eingang/${String(e.belegnummer).replace(/[^\w.-]+/g, '_')}_${String(e.dateiname || 'beleg').replace(/[^\w.-]+/g, '_')}`;

export function eingangsbuchCsv(eingaenge) {
  const zeilen = [EINGANG_SPALTEN.map(([n]) => n).join(';')];
  for (const e of [...eingaenge].sort((a, b) => a.belegnummer.localeCompare(b.belegnummer))) {
    const vz = e.typ === 'gutschrift' ? -1n : 1n;
    zeilen.push([
      e.belegnummer, datumDe(e.eingangsdatum), e.typ === 'gutschrift' ? 'Gutschrift/Rechnungskorrektur' : 'Rechnung', e.lieferant,
      e.lieferantUstId, e.nummer, datumDe(e.datum), betragDe(vz * cent(e.netto)), betragDe(vz * cent(e.steuer)),
      betragDe(vz * cent(e.brutto)), e.waehrung || 'EUR', e.kategorie, datumDe(e.bezahltAm || ''),
      e.ungueltig ? `ungültig: ${e.ungueltig.grund}` : 'gültig', e.format, originalPfad(e), e.erfasst, e.sha256,
    ].map(csvFeld).join(';'));
  }
  return '﻿' + zeilen.join('\r\n') + '\r\n';
}
