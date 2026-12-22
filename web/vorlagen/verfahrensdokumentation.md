# Verfahrensdokumentation Rechnungsausgang und Rechnungseingang

Vorlage für Unternehmen, die ihre Ausgangsrechnungen mit dem Werkzeug „E-Rechnung“ (https://reyschilling-ai.github.io/e-rechnung-de/) schreiben, ihre Eingangsrechnungen darin erfassen und beides selbst archivieren. Alles in [eckigen Klammern] ersetzen Sie durch Ihre Angaben. Was auf Ihren Betrieb nicht zutrifft, streichen Sie. Die Vorlage ist kein Steuerrat; lassen Sie die fertige Fassung am besten von Ihrer Steuerberatung ansehen.

Stand: [Datum] · Version: [1.0] · Verantwortlich: [Name]

## 1. Allgemeine Beschreibung

**Unternehmen:** [Name, Anschrift, ggf. USt-IdNr.]
**Tätigkeit und Geschäftsbereiche:**

| Geschäftsbereich in der Anwendung | Tätigkeit | Steuernummer | Nummernkreis Ausgangsrechnungen |
|---|---|---|---|
| [Hauptbereich] | [z. B. freiberufliche Trainings und Vorträge] | [ ] | [z. B. 2027-001] |
| [ggf. zweiter Bereich] | [z. B. gewerblicher Verkauf digitaler Produkte] | [ ] | [z. B. P-2027-001] |

**Gewinnermittlung:** [Einnahmen-Überschuss-Rechnung / Bilanz]
**Umsatzsteuer:** [Kleinunternehmer nach § 19 UStG / regelbesteuert seit …]
**Beteiligte Personen:** [Wer schreibt Rechnungen, wer erfasst Eingangsrechnungen und Zahlungen, wer archiviert, wer vertritt im Urlaub]
**Steuerberatung:** [Name oder „keine“]

Diese Dokumentation beschreibt, wie Ausgangsrechnungen entstehen, wie Eingangsrechnungen erfasst werden, wie beides festgeschrieben, protokolliert und aufbewahrt wird und wie Korrekturen ablaufen.

## 2. Eingesetzte Software

| Programm | Zweck | Version / Stand |
|---|---|---|
| E-Rechnung (Browser-Anwendung, Open Source, MIT) | Rechnungen und Stornorechnungen schreiben, Eingangsrechnungen erfassen, Zahlungen erfassen, Archivpakete erzeugen | [Datum des ersten Einsatzes] |
| Browser | Ausführung der Anwendung, lokale Datenhaltung (IndexedDB) | [z. B. Firefox 140 auf Windows 11] |
| E-Mail-Programm | Empfang von Eingangsrechnungen, Versand von Ausgangsrechnungen | [ ] |
| Archivspeicher | Aufbewahrung der Archivpakete | [siehe Abschnitt 7] |
| [Buchhaltung, z. B. EÜR-Programm] | [Übernahme der Einnahmen und Ausgaben] | [ ] |

Die Anwendung läuft vollständig im Browser auf [Gerät]. Rechnungs-, Kunden- und Bankdaten werden nicht an einen Server übertragen. Der Quellcode ist öffentlich einsehbar; die erzeugten E-Rechnungen werden vor der Ausgabe mit den offiziellen Prüfregeln für EN 16931 und XRechnung 3.0 geprüft.

Sind mehrere Geschäftsbereiche angelegt, führt die Anwendung für jeden Bereich eigene Absenderdaten, einen eigenen Nummernkreis, eigene Eingangsbelegnummern, ein eigenes Protokoll und eigene Archivpakete. Der aktive Bereich wird oben rechts angezeigt. Die Kundenliste ist gemeinsam.

## 3. Rechnungsausgang

1. Leistungen werden [nach Abschluss / monatlich] abgerechnet.
2. Die Rechnung wird im passenden Geschäftsbereich unter „Rechnung schreiben“ erfasst. Die Rechnungsnummer vergibt die Anwendung fortlaufend nach dem Nummernkreis des Bereichs.
3. Vor der Ausgabe prüft die Anwendung die Pflichtangaben nach § 14 UStG und bei E-Rechnungen die offiziellen Prüfregeln. Bei Fehlern wird keine Rechnung erzeugt.
4. Mit „Prüfen und PDF erstellen“ entsteht die Rechnung: bei Unternehmenskunden als E-Rechnung (ZUGFeRD-PDF mit eingebetteter XRechnung), bei Privatkunden als PDF.
   Bei Reverse Charge wird die USt-IdNr. des Kunden vorher in VIES bestätigt (unter „Kunden“ mit „In VIES prüfen“). Ergebnis, Datum und Abfragenummer stehen beim Kunden und im Protokoll. [Ggf.: Die Bestätigung von VIES wird zusätzlich als PDF abgelegt unter …]
5. Die Rechnung wird [per E-Mail an die Rechnungsadresse des Kunden] versendet. [Ggf.: Versandnachweis wird im E-Mail-Programm aufbewahrt.]

## 4. Rechnungseingang

1. Eingangsrechnungen kommen [per E-Mail an …, über Kundenportale, auf Papier]. Seit 2025 müssen Unternehmen E-Rechnungen empfangen können; die E-Mail-Adresse [ ] dient dafür.
2. Eingangsrechnungen werden [wöchentlich / bei Eingang] im passenden Geschäftsbereich unter „Eingang“ erfasst: Datei ablegen, die Angaben prüfen und mit „Erfassen und festschreiben“ speichern.
3. Bei E-Rechnungen (XRechnung als XML, ZUGFeRD/Factur-X als PDF) liest die Anwendung Lieferant, Rechnungsnummer, Datum, Beträge und Positionen aus der Datei aus. Maßgeblich ist bei E-Rechnungen der strukturierte Teil (das XML). Die Anwendung zeigt ihn unter „Ansehen“ lesbar an.
4. Papierbelege werden [gescannt / fotografiert] und die Bilddatei erfasst. [Das Papieroriginal wird danach … aufbewahrt / vernichtet. Ersetzendes Scannen nur nach Rücksprache mit der Steuerberatung.]
5. Die Anwendung speichert die Originaldatei unverändert, vergibt eine fortlaufende Belegnummer (E-Jahr-laufende Nummer) und protokolliert die SHA-256-Prüfsumme der Datei. Eine Datei, die schon erfasst ist, wird erkannt und nicht ein zweites Mal angelegt.
6. Ist eine Rechnung an einen anderen Empfänger gerichtet als den aktiven Geschäftsbereich, weist die Anwendung darauf hin.
7. Die Zahlung wird mit „Bezahlt“ und dem Zahlungsdatum erfasst.

## 5. Festschreibung und Korrekturen

**Ausgangsrechnungen**
- Jede erstellte Rechnung ist sofort festgeschrieben. Die Anwendung bietet keine Möglichkeit, sie zu ändern oder zu löschen.
- Eine fehlerhafte Rechnung wird mit einer **Stornorechnung** aufgehoben (Schaltfläche „Storno“). Die Stornorechnung erhält eine eigene fortlaufende Nummer und verweist auf die ursprüngliche Rechnung. Bei E-Rechnungen ist sie ebenfalls eine geprüfte XRechnung (Rechnungsart 381).
- Danach wird bei Bedarf eine neue, richtige Rechnung erstellt (z. B. über „Kopie“).
- Zahlungseingänge werden unter „Rechnungen“ mit Datum und Betrag erfasst. Das Zurücksetzen einer erfassten Zahlung wird protokolliert.
- Lücken in den Rechnungsnummern zeigt die Anwendung an. Entstandene Lücken und ihr Grund werden hier festgehalten: [Datum, Nummernbereich, Grund]

**Eingangsrechnungen**
- Die Originaldatei kann weder gelöscht noch ersetzt werden.
- Die erfassten Angaben (z. B. Betrag, Kategorie, Zahlungsdatum) lassen sich mit „Korrigieren“ ändern. Dafür ist ein Grund anzugeben. Alter Wert, neuer Wert und Grund stehen im Protokoll und unter „Ansehen“.
- Ein irrtümlich oder doppelt erfasster Beleg wird mit „Ungültig“ und einem Grund markiert. Er bleibt mit Originaldatei im Archiv und im Rechnungseingangsbuch, zählt aber nicht mehr in den Summen.
- Eine fehlerhafte Eingangsrechnung wird nicht bearbeitet. Der Lieferant wird um eine Rechnungskorrektur oder Gutschrift gebeten, die als eigener Beleg erfasst wird.

## 6. Protokoll

Die Anwendung führt je Geschäftsbereich ein Protokoll aller Vorgänge (Rechnung erstellt, Stornorechnung erstellt, Zahlung erfasst, Zahlung zurückgesetzt, Eingangsrechnung erfasst, geändert oder als ungültig markiert, Archivpaket erstellt, Sicherung erstellt oder eingespielt). Jeder Eintrag enthält Zeitpunkt, Vorgang, die wesentlichen Angaben und die SHA-256-Prüfsummen der betroffenen Dateien. Jeder Eintrag ist mit der Prüfsumme des vorherigen verkettet. Ändert jemand einen Eintrag nachträglich, löscht ihn oder schiebt einen ein, zeigt die Anwendung die Kette als fehlerhaft an. Das Protokoll ist in jedem Archivpaket enthalten.

## 7. Aufbewahrung

**Archivpaket:** Nach Ablauf jedes Monats, spätestens bis zum [10.] des Folgemonats, wird unter „Archiv“ für jeden Geschäftsbereich das Archivpaket des Vormonats heruntergeladen. Es enthält alle Ausgangsrechnungen und Stornorechnungen des Monats als PDF und XML, die Originaldateien aller im Monat eingegangenen Eingangsrechnungen, das Rechnungsausgangs- und das Rechnungseingangsbuch (CSV mit Beschreibungsdatei index.xml), das Protokoll des Bereichs und eine Liste der SHA-256-Prüfsummen aller Dateien. Die Anwendung erinnert an fehlende Monate.

**Ablageorte:** Jedes Paket wird unverändert an zwei getrennten Orten gespeichert:
1. [z. B. Cloud-Speicher mit Versionsverlauf, Ordner „Rechnungsarchiv/Bereich/2027“; nach Möglichkeit mit Aufbewahrungssperre gegen Löschen und Überschreiben]
2. [z. B. externe Festplatte, die nach dem Kopieren getrennt und an einem anderen Ort gelagert wird]

**Unveränderbarkeit:** Archivpakete werden nicht entpackt, umbenannt oder neu gepackt. [Zugriff auf den Archivordner hat nur …] Ob ein Paket unverändert ist, lässt sich jederzeit mit „Archivpaket prüfen“ in der Anwendung oder mit `sha256sum -c pruefsummen.sha256` im entpackten Paket nachweisen. Die Prüfung gleicht Ausgangsrechnungen und Originale der Eingangsrechnungen zusätzlich mit den Prüfsummen ab, die beim Erstellen bzw. Erfassen protokolliert wurden.

**E-Mails:** E-Mails, mit denen Rechnungen eingehen, sind Handels- oder Geschäftsbriefe, soweit sie mehr als ein reines Transportmittel sind. [Sie werden im E-Mail-Programm … aufbewahrt.]

**Fristen:** Rechnungen und Buchungsbelege werden 8 Jahre, Aufzeichnungen wie Rechnungsbücher und Protokoll 10 Jahre aufbewahrt, jeweils ab Ende des Kalenderjahres. Gelöscht wird erst nach Ablauf der Frist und frühestens nach [Rücksprache mit der Steuerberatung].

**E-Rechnungen:** Maßgeblich ist die XML-Datei. Bei eigenen E-Rechnungen liegt sie im Paket als eigene Datei und ist zusätzlich in der PDF eingebettet. Eingegangene E-Rechnungen werden in der Form aufbewahrt, in der sie eingegangen sind (XML oder ZUGFeRD-PDF).

## 8. Datensicherung der Anwendung

Die Daten der Anwendung liegen im Speicher des Browsers auf [Gerät]. Zusätzlich zu den Archivpaketen wird [monatlich] eine Komplettsicherung heruntergeladen und unter [Ort] abgelegt. Sie enthält alle Geschäftsbereiche einschließlich der Originaldateien der Eingangsrechnungen. Die Sicherung dient der Wiederherstellung der Arbeitsdaten; maßgeblich für die Aufbewahrung sind die Archivpakete. Bei Verlust des Browserspeichers wird die letzte Komplettsicherung eingespielt; die Prüfsummenketten des Protokolls bleiben dabei erhalten. Eingangsrechnungen, die nach der letzten Sicherung und vor dem nächsten Archivpaket erfasst wurden, werden aus dem E-Mail-Postfach erneut erfasst.

## 9. Datenzugriff der Finanzverwaltung

Für eine Außenprüfung wird unter „Archiv > Export für Betriebsprüfung“ je Geschäftsbereich ein Jahrespaket erzeugt: alle Belege des Jahres, Rechnungsausgangs- und Rechnungseingangsbuch als CSV mit index.xml nach dem Beschreibungsstandard der Finanzverwaltung, das Protokoll und die Prüfsummenliste. Zusätzlich werden die Archivpakete der Monate aus dem Archivspeicher bereitgestellt.

## 10. Internes Kontrollsystem

- Monatlich: Archivpaket je Geschäftsbereich herunterladen und an beiden Orten ablegen; in der Anwendung prüfen, dass die Prüfsummenkette intakt ist.
- Monatlich: E-Mail-Postfach mit der Liste „Eingang“ abgleichen, damit keine Eingangsrechnung fehlt.
- [Quartalsweise / jährlich]: ein zufällig gewähltes Archivpaket mit „Archivpaket prüfen“ kontrollieren; Ergebnis unten notieren.
- Offene und überfällige Rechnungen werden [wöchentlich] unter „Rechnungen“ und „Eingang“ kontrolliert.
- Änderungen an dieser Dokumentation werden mit Datum und Version unten nachgetragen.

## 11. Änderungen dieser Dokumentation

| Datum | Version | Änderung | Name |
|---|---|---|---|
| [ ] | 1.0 | Erstfassung | [ ] |

## Kontrollnachweise

| Datum | Kontrolle | Ergebnis | Name |
|---|---|---|---|
| [ ] | [z. B. Archivpaket 2027-01 geprüft] | [unverändert] | [ ] |
