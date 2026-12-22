"""Ende-zu-Ende-Test der Seite in Chrome: Meine Daten, Rechnung erzeugen, Liste, Zahlung, XML-Import, Sicherung.
Aufruf: python tests/e2e.py <basis-url> <ausgabeordner>
"""
import json, sys, pathlib, re
from playwright.sync_api import sync_playwright, expect

basis, ziel = sys.argv[1], pathlib.Path(sys.argv[2])
ziel.mkdir(parents=True, exist_ok=True)
fehler = []

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=sys.argv[3] if len(sys.argv) > 3 else None)
    seite = browser.new_page(accept_downloads=True, viewport={"width": 1280, "height": 1000})
    seite.on("pageerror", lambda e: fehler.append(str(e)))
    seite.on("dialog", lambda d: d.accept(d.default_value or "doppelt erfasst") if d.type == "prompt" else d.accept())
    seite.on("console", lambda m: fehler.append(m.text) if m.type == "error" else None)
    seite.goto(basis + "/index.html")
    expect(seite.locator("#tab-profil")).to_be_visible()  # Erststart -> Meine Daten

    f = seite.locator("#form-profil")
    for name, wert in {"name": "Erika Mustermann", "strasse": "Musterweg 1", "plz": "12345", "ort": "Musterstadt",
                       "email": "rechnung@erika-mustermann.example", "telefon": "+49 123 456789",
                       "steuernummer": "12/345/67890", "iban": "DE89 3704 0044 0532 0130 00", "bic": "COBADEFFXXX",
                       "praefix": "2027-"}.items():
        f.locator(f"[name={name}]").fill(wert)
    f.locator("[name=steuerfall]").select_option("kleinunternehmer")
    f.locator("button[type=submit]").click()
    seite.screenshot(path=str(ziel / "1_meine_daten.png"), full_page=True)

    seite.click("button[data-tab=rechnung]")
    r = seite.locator("#form-rechnung")
    expect(r.locator("[name=nummer]")).to_have_value("2027-001")
    r.locator("[name=steuerfall]").select_option("kleinunternehmer")
    for name, wert in {"k.name": "Beispiel Beratung GmbH", "k.strasse": "Hauptstraße 10", "k.plz": "60311",
                       "k.ort": "Frankfurt am Main", "leistungsdatum": "2027-01-14", "kaeuferreferenz": "PO-4711"}.items():
        r.locator(f"[name='{name}']").fill(wert)
    zeile = seite.locator("#positionen .position").first
    zeile.locator("[name=bezeichnung]").fill("Workshop KI im Büroalltag")
    zeile.locator("[name=einheit]").select_option("DAY")
    zeile.locator("[name=einzelpreis]").fill("900,00")
    seite.click("#position-neu")
    z2 = seite.locator("#positionen .position").nth(1)
    z2.locator("[name=bezeichnung]").fill("Reisekostenpauschale")
    z2.locator("[name=einheit]").select_option("LS")
    z2.locator("[name=einzelpreis]").fill("85,50")
    expect(seite.locator("#summen")).to_contain_text("985,50 €")

    # Entwurf mit altem Rechnungsdatum: nach dem Neuladen gilt das heutige Datum
    heute = seite.evaluate("new Date().toLocaleDateString('sv')")
    r.locator("[name=datum]").fill("2026-11-25")
    seite.wait_for_timeout(1200)
    seite.reload()
    seite.wait_for_selector("body[data-bereit]", state="attached")
    expect(r.locator("[name=datum]")).to_have_value(heute)
    expect(seite.locator("#summen")).to_contain_text("985,50 €")

    # 1. Versuch ohne Käufer-E-Mail -> Pflichtangabe gemeldet
    seite.click("#erstellen")
    expect(seite.locator("#pruefliste")).to_contain_text("E-Mail-Adresse für den Rechnungseingang")
    seite.screenshot(path=str(ziel / "2_pflichtangabe_fehlt.png"), full_page=True)

    r.locator("[name='k.email']").fill("eingangsrechnungen@beispiel-beratung.example")
    with seite.expect_download(timeout=60000) as dl:
        seite.click("#erstellen")
    pdf = ziel / "zugferd_browser.pdf"
    dl.value.save_as(pdf)
    expect(seite.locator("#pruefliste")).to_contain_text("alle offiziellen Prüfregeln bestanden")
    seite.screenshot(path=str(ziel / "3_erstellt.png"), full_page=True)
    expect(r.locator("[name=nummer]")).to_have_value("2027-002")

    # Nur-PDF
    r.locator("[name='k.name']").fill("Max Privat")
    r.locator("[name='k.strasse']").fill("Gartenweg 2"); r.locator("[name='k.plz']").fill("70173"); r.locator("[name='k.ort']").fill("Stuttgart")
    r.locator("[name='k.email']").fill("")
    r.locator("[name=leistungsdatum]").fill("2027-01-20")
    seite.locator("#positionen .position").first.locator("[name=bezeichnung]").fill("Einzelcoaching")
    seite.locator("#positionen .position").first.locator("[name=einzelpreis]").fill("120")
    seite.locator("label.wahl:has(input[value=pdf])").click()
    try:
        with seite.expect_download(timeout=30000) as dl2:
            seite.click("#erstellen")
        dl2.value.save_as(ziel / "nurpdf_browser.pdf")
    except Exception:
        seite.screenshot(path=str(ziel / "fehler_nurpdf.png"), full_page=True)
        print("Prüfliste:", seite.locator("#pruefliste").inner_text())
        raise

    # Liste, Zahlung
    seite.click("button[data-tab=liste]")
    expect(seite.locator("#tabelle-rechnungen tbody tr")).to_have_count(2)
    seite.locator("#tabelle-rechnungen tr", has_text="2027-001").locator("button[data-aktion=zahlung]").click()
    seite.locator("#form-zahlung button[value=ok]").click()
    expect(seite.locator("#tabelle-rechnungen tr", has_text="2027-001")).to_contain_text("bezahlt")
    seite.screenshot(path=str(ziel / "4_rechnungen.png"), full_page=True)
    with seite.expect_download() as dx:
        seite.locator("#tabelle-rechnungen tr", has_text="2027-001").locator("button[data-aktion=xml]").click()
    xml = ziel / "browser.xml"
    dx.value.save_as(xml)

    # GoBD: kein Löschen, Storno statt Änderung
    assert seite.locator("#tabelle-rechnungen button[data-aktion=loeschen]").count() == 0
    with seite.expect_download(timeout=60000) as dst:
        seite.locator("#tabelle-rechnungen tr", has_text="2027-001").locator("button[data-aktion=storno]").click()
    dst.value.save_as(ziel / "zugferd_storno_browser.pdf")
    expect(seite.locator("#tabelle-rechnungen tr", has_text="Storno zu 2027-001")).to_have_count(1)
    expect(seite.locator("#tabelle-rechnungen tr", has_text="storniert (2027-003)")).to_have_count(1)
    seite.screenshot(path=str(ziel / "4b_storno.png"), full_page=True)

    # Protokoll
    seite.click("button[data-tab=archiv]")
    seite.click("#protokoll-zeigen")
    expect(seite.locator("#protokoll-inhalt")).to_contain_text("Prüfsummenkette intakt")
    seite.screenshot(path=str(ziel / "4c_protokoll.png"))
    seite.locator("#dialog-protokoll button[value=zu]").click()

    # Archivpaket erzeugen und prüfen
    with seite.expect_download() as da:
        seite.click("#archiv-export")
    archiv = ziel / "archiv.zip"
    da.value.save_as(archiv)
    import zipfile
    namen = zipfile.ZipFile(archiv).namelist()
    for pflicht in ("rechnungsausgangsbuch.csv", "index.xml", "protokoll.json", "pruefsummen.sha256", "LIESMICH.txt"):
        assert pflicht in namen, (pflicht, namen)
    assert sum(n.startswith("rechnungen/") and n.endswith(".pdf") for n in namen) == 3, namen
    seite.set_input_files("#archiv-pruefen", str(archiv))
    expect(seite.locator("#archiv-ergebnis")).to_contain_text("unverändert")
    seite.screenshot(path=str(ziel / "4d_archiv.png"), full_page=True)

    # Eingangsrechnungen: UBL-XRechnung und ZUGFeRD-PDF erfassen, Dublette, Korrektur, ungültig, Archiv
    hier = pathlib.Path(__file__).parent
    seite.click("button[data-tab=eingang]")
    seite.set_input_files("#eingang-datei", [str(hier / "ubl_beispiel.xml"), str(pdf)])
    dlg = seite.locator("#dialog-eingang")
    expect(dlg).to_be_visible()
    expect(dlg.locator("[name=lieferant]")).to_have_value("Hosting & Co. GmbH")
    expect(dlg.locator("[name=brutto]")).to_have_value("23,80")
    expect(seite.locator("#eingang-format")).to_have_text("XRechnung (UBL)")
    dlg.locator("[name=kategorie]").fill("IT und Software")
    seite.screenshot(path=str(ziel / "7a_eingang_dialog.png"))
    dlg.locator("#eingang-speichern").click()
    expect(dlg.locator("[name=lieferant]")).to_have_value("Erika Mustermann")  # zweite Datei: ZUGFeRD
    expect(seite.locator("#eingang-format")).to_contain_text("ZUGFeRD")
    expect(seite.locator("#eingang-pruefung")).to_contain_text("Rechnungsempfänger")
    dlg.locator("#eingang-speichern").click()
    expect(seite.locator("#tabelle-eingang tbody tr")).to_have_count(2)
    # Dublette wird übersprungen
    seite.set_input_files("#eingang-datei", str(hier / "ubl_beispiel.xml"))
    expect(seite.locator(".meldung")).to_contain_text("schon als E-")
    # Korrektur mit Grund
    zeile = seite.locator("#tabelle-eingang tr", has_text="Hosting")
    zeile.locator("[data-aktion=korrigieren]").click()
    dlg.locator("[name=kategorie]").fill("Hosting")
    dlg.locator("#eingang-speichern").click()
    expect(seite.locator("#eingang-pruefung")).to_contain_text("Grund der Korrektur fehlt")
    dlg.locator("[name=grund]").fill("genauere Kategorie")
    dlg.locator("#eingang-speichern").click()
    expect(zeile).to_contain_text("Hosting")
    zeile.locator("[data-aktion=bezahlt]").click()
    expect(zeile).to_contain_text("bezahlt")
    seite.locator("#tabelle-eingang tr", has_text="Erika").locator("[data-aktion=ungueltig]").click()
    expect(seite.locator("#tabelle-eingang tr", has_text="Erika")).to_contain_text("ungültig")
    zeile.locator("[data-aktion=ansehen]").click()
    expect(seite.locator("#ansicht-inhalt")).to_contain_text("Webhosting Januar")
    seite.screenshot(path=str(ziel / "7b_eingang_ansicht.png"))
    seite.locator("#dialog-ansicht button[value=zu]").click()
    seite.screenshot(path=str(ziel / "7c_eingang_liste.png"), full_page=True)
    seite.click("button[data-tab=archiv]")
    monat = seite.evaluate("new Date().toISOString().slice(0, 7)")
    seite.select_option("#archiv-monat", monat)
    with seite.expect_download() as de:
        seite.click("#archiv-export")
    archiv2 = ziel / "archiv_eingang.zip"
    de.value.save_as(archiv2)
    namen2 = zipfile.ZipFile(archiv2).namelist()
    assert "rechnungseingangsbuch.csv" in namen2 and sum(n.startswith("eingang/") for n in namen2) == 2, namen2
    seite.set_input_files("#archiv-pruefen", str(archiv2))
    expect(seite.locator("#archiv-ergebnis")).to_contain_text("unverändert")
    seite.click("#protokoll-zeigen")
    expect(seite.locator("#protokoll-inhalt")).to_contain_text("Eingangsrechnung geändert")
    expect(seite.locator("#protokoll-inhalt")).to_contain_text("Prüfsummenkette intakt")
    seite.locator("#dialog-protokoll button[value=zu]").click()

    # Kunden
    seite.click("button[data-tab=kunden]")
    expect(seite.locator("#tabelle-kunden tbody tr")).to_have_count(2)
    seite.screenshot(path=str(ziel / "5_kunden.png"), full_page=True)

    # XML-Import als Vorlage
    seite.click("button[data-tab=rechnung]")
    seite.set_input_files("#import-xml", str(xml))
    expect(seite.locator("[name='k.name']")).to_have_value("Beispiel Beratung GmbH")
    expect(seite.locator("#positionen .position")).to_have_count(2)

    # Sicherung
    seite.click("button[data-tab=profil]")
    with seite.expect_download() as ds:
        seite.click("#sicherung-export")
    sich = ziel / "sicherung.json"
    ds.value.save_as(sich)
    d = json.loads(sich.read_text())
    assert len(d["rechnungen"]) == 3 and len(d["kunden"]) == 2, d.keys()
    assert len(d["protokoll"]) >= 6, len(d["protokoll"])
    assert len(d["eingang"]) == 2 and isinstance(d["eingang"][0]["datei"], str), "Eingang fehlt in der Sicherung"

    # Zweiter Geschäftsbereich: eigener Nummernkreis, eigene Liste, eigenes Protokoll
    seite.click("#bereich-neu")  # prompt -> "doppelt erfasst" als Name, confirm -> wechseln
    seite.wait_for_load_state("load")
    expect(seite.locator("#bereich-huelle")).to_be_visible()
    expect(seite.locator("#form-rechnung [name=nummer]")).to_have_value("001")  # neuer Bereich, noch ohne Präfix
    seite.click("button[data-tab=profil]")
    expect(seite.locator("#form-profil [name=name]")).to_have_value("Erika Mustermann")
    expect(seite.locator("#form-profil [name=steuernummer]")).to_have_value("")
    seite.locator("#form-profil [name=steuernummer]").fill("98/765/43210")
    seite.locator("#form-profil [name=praefix]").fill("P-2027-")
    seite.locator("#form-profil button[type=submit]").click()
    seite.click("button[data-tab=liste]")
    expect(seite.locator("#liste-leer")).to_be_visible()
    seite.click("button[data-tab=eingang]")
    expect(seite.locator("#eingang-leer")).to_be_visible()
    seite.click("button[data-tab=rechnung]")
    expect(seite.locator("#form-rechnung [name=nummer]")).to_have_value("P-2027-001")
    seite.screenshot(path=str(ziel / "8_zweiter_bereich.png"), full_page=True)
    seite.click("button[data-tab=archiv]")
    seite.click("#protokoll-zeigen")
    expect(seite.locator("#protokoll-inhalt")).to_contain_text("Protokoll begonnen")
    expect(seite.locator("#protokoll-inhalt tbody tr")).to_have_count(1)
    seite.locator("#dialog-protokoll button[value=zu]").click()
    seite.select_option("#bereich-wahl", "standard")
    expect(seite.locator("#form-rechnung [name=nummer]")).to_have_value("2027-004")
    seite.click("button[data-tab=liste]")
    expect(seite.locator("#tabelle-rechnungen tbody tr")).to_have_count(3)

    # Mobile Ansicht
    seite.set_viewport_size({"width": 390, "height": 844})
    seite.click("button[data-tab=rechnung]")
    seite.screenshot(path=str(ziel / "6_mobil.png"), full_page=True)
    browser.close()

if fehler:
    print("Browserfehler:", *fehler, sep="\n  ")
    sys.exit(1)
print("E2E OK")

# Regression: Profil-Datei und Sicherung enthalten Eingaben auch ohne Klick auf „Meine Daten speichern“
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=sys.argv[3] if len(sys.argv) > 3 else None)
    s = browser.new_page(accept_downloads=True)
    s.on("dialog", lambda d: d.accept())
    s.goto(basis + "/index.html")
    s.locator("#form-profil [name=name]").fill("Ohne Speichern GmbH")
    with s.expect_download() as d:
        s.click("#profil-export")
    assert json.load(open(d.value.path()))["profil"]["name"] == "Ohne Speichern GmbH", "Profil-Datei leer"
    s.locator("#form-profil [name=ort]").fill("Musterstadt")
    with s.expect_download() as d2:
        s.click("#sicherung-export")
    sicherung = d2.value.path()
    profil = [e for e in json.load(open(sicherung))["einstellungen"] if e["id"] == "profil"][0]["wert"]
    assert profil["ort"] == "Musterstadt", "Sicherung ohne aktuelle Eingabe"
    s2 = browser.new_context().new_page()
    s2.on("dialog", lambda d: d.accept())
    s2.goto(basis + "/index.html")
    s2.wait_for_selector("body[data-bereit]", state="attached")
    s2.set_input_files("#sicherung-import", sicherung)
    expect(s2.locator("#form-profil [name=name]")).to_have_value("Ohne Speichern GmbH")
    browser.close()
print("Regression Profil/Sicherung OK")

# Jahr-Platzhalter, Produktliste, VIES-Vermerk
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=sys.argv[3] if len(sys.argv) > 3 else None)
    s = browser.new_page(accept_downloads=True, viewport={"width": 1280, "height": 1000})
    neu_fehler = []
    s.on("pageerror", lambda e: neu_fehler.append(str(e)))
    dialoge = []
    s.on("dialog", lambda d: (dialoge.append(d.message), d.accept()))
    s.context.grant_permissions(["clipboard-read", "clipboard-write"])
    vies_aufrufe = []
    s.context.route("https://ec.europa.eu/**", lambda route: (vies_aufrufe.append(route.request.url), route.fulfill(body="VIES")))
    s.goto(basis + "/index.html")
    s.wait_for_selector("body[data-bereit]", state="attached")
    jahr = s.evaluate("String(new Date().getFullYear())")
    f = s.locator("#form-profil")
    for name, wert in {"name": "Jahr Test", "strasse": "Weg 1", "plz": "12345", "ort": "Ort",
                       "email": "a@b.example", "steuernummer": "12/345/67890", "praefix": "{JJJJ}-RS-"}.items():
        f.locator(f"[name={name}]").fill(wert)
    f.locator("button[type=submit]").click()
    expect(s.locator("#nummer-beispiel")).to_contain_text(f"{jahr}-RS-001")

    # Produkt anlegen
    s.click("#produkt-neu")
    p = s.locator("#form-produkt")
    p.locator("[name=bezeichnung]").fill("PSMF Toolkit")
    p.locator("[name=beschreibung]").fill("Vorlagen und Stresstest")
    p.locator("[name=einzelpreis]").fill("490,00")
    p.locator("[name=steuersatz]").fill("19")
    p.locator("button[type=submit]").click()
    expect(s.locator("#produkt-liste")).to_contain_text("PSMF Toolkit")

    # Rechnung: Datum im Vorjahr -> Nummer zieht nach; Produkt füllt die Zeile
    s.click("button[data-tab=rechnung]")
    r = s.locator("#form-rechnung")
    expect(r.locator("[name=nummer]")).to_have_value(f"{jahr}-RS-001")
    vorjahr = str(int(jahr) - 1)
    r.locator("[name=datum]").fill(f"{vorjahr}-12-30")
    r.locator("[name=datum]").dispatch_event("change")
    expect(r.locator("[name=nummer]")).to_have_value(f"{vorjahr}-RS-001")
    zeile = s.locator("#positionen .position").first
    zeile.locator("[name=bezeichnung]").fill("PSMF Toolkit")
    zeile.locator("[name=bezeichnung]").dispatch_event("change")
    expect(zeile.locator("[name=einzelpreis]")).to_have_value("490,00")
    expect(zeile.locator("[name=beschreibung]")).to_have_value("Vorlagen und Stresstest")
    expect(s.locator("#summen")).to_contain_text("583,10 €")

    # Kunde mit USt-IdNr.: Formatfehler, dann VIES-Vermerk und Protokoll
    s.click("button[data-tab=kunden]")
    s.click("#kunde-neu")
    k = s.locator("#form-kunde")
    k.locator("[name=name]").fill("Wien GmbH")
    k.locator("[name=land]").fill("AT")
    k.locator("[name=ustId]").fill("AT13585627")
    expect(s.locator("#vies-format")).to_contain_text("Format passt nicht")
    k.locator("[name=ustId]").fill("ATU 135 856 27")
    with s.context.expect_page() as neues_fenster:
        s.click("#vies-pruefen")
    neues_fenster.value.wait_for_load_state()
    assert vies_aufrufe and "vies" in vies_aufrufe[0], vies_aufrufe
    assert s.evaluate("navigator.clipboard.readText()") == "U13585627"
    neues_fenster.value.close()
    k.locator("[name=viesErgebnis]").select_option("gueltig")
    k.locator("[name=viesNummer]").fill("WAPIAAAAZ1234")
    k.locator("button[type=submit]").click()
    expect(s.locator("#vies-stand")).to_contain_text("gültig, Abfragenummer WAPIAAAAZ1234")
    kunde = s.evaluate("""() => new Promise((res) => { const q = indexedDB.open('e-rechnung-de'); q.onsuccess = () => {
        const g = q.result.transaction('kunden').objectStore('kunden').getAll(); g.onsuccess = () => res(g.result); }; })""")
    assert kunde[0]["ustId"] == "ATU13585627" and kunde[0]["viesErgebnis"] == "gueltig", kunde
    s.click("button[data-tab=archiv]")
    s.click("#protokoll-zeigen")
    expect(s.locator("body")).to_contain_text("USt-IdNr. geprüft")
    s.screenshot(path=str(ziel / "9_vies_protokoll.png"), full_page=True)
    browser.close()
    if neu_fehler:
        print("Browserfehler:", *neu_fehler, sep="\n  ")
        sys.exit(1)
print("Jahr-Platzhalter, Produkte, VIES OK")
