# Reisekosten-App

Kleine Web-App zum schnellen Erfassen von Reisen und Belegen. Aus den Reisen entstehen automatisch
die gewohnten Excel-Listen (eine pro Vorgang und Woche) und ein PDF zur Abgabe, auf Wunsch mit allen Quittungen.

## Ablauf
0. Einmalig unter *Einstellungen* Name, Kürzel und optional den **Firmennamen** eintragen (ersetzt „Firma“ in Liste und PDF).
1. **＋ Reise**: Name, nach, von, bis eintragen (Schnellwahl „Mo–Do“). Bei bekanntem Namen werden Hotel und Fahrzeug von der letzten Reise übernommen.
2. Ab 2 Tagen: **Übernachtung** Hotel/Pauschale, Hotelname, Firma bucht/Selbst gebucht, Frühstücksabzug.
3. Optional: Kennzeichen, bezahlte Mahlzeiten (Mittag/Abend je Tag), Vorschuss, Privat-PKW-km, Land.
4. **Belege**: Foto, Datei/PDF oder manuell. Datum, Betrag, Händler und Art werden automatisch erkannt (läuft komplett auf dem Gerät). Nicht Erkanntes wird mit „prüfen“ markiert.
   **📷 Beleg** auf der Startseite ordnet den Beleg anhand des Datums der passenden Reise zu.
5. **⇩ Abrechnung erstellen**: beliebige Wochen auswählen, dann **PDF** (Belege an/abwählbar) oder **Excel-Listen** (mehrere als ZIP). Abgegebene Wochen werden markiert.
6. **⧉ Folgewoche anlegen** kopiert eine Reise (bzw. den ganzen Vorgang) um eine Woche weiter.
7. **Zwischenstopps:** In der Reise unter *Vorgang* → „＋ Zwischenstopp / Abschnitt“ oder „⛓ Mit Reise verbinden“. Alle Abschnitte bilden einen Vorgang mit gemeinsamer Summe und Export („PDF/Excel Vorgang“). Der Tag des Wechsels zählt zum späteren Abschnitt (Land, das vor 24 Uhr erreicht wird); ein Frühstücksabzug des Vortags-Hotels wird dorthin übernommen. Pro Abschnitt und Woche entsteht ein Excel-Blatt, weil jedes Blatt nur ein Land kennt.
8. **Kollegen:** Unter *Einstellungen → Kollegen* anlegen; bei neuen Reisen „für“ wählen. Export nutzt Name und Kürzel des Kollegen. „↗ Weitergeben“ erzeugt eine Datei mit Vorgang und Belegen, die der Kollege über *Datei importieren …* übernimmt. Kollegenliste und Einstellungen lassen sich separat oder zusammen sichern und importieren.

## Weitere Funktionen
- **Fremdwährung:** Währung wird erkannt (z. B. $), Kurs (1 € = …) per „EZB“ für das Belegdatum oder von Hand; abgerechnet wird der Euro-Betrag, im PDF steht der Originalbetrag mit Kurs.
- **Prüfung vor dem Export:** Hinweise auf offene „prüfen“-Belege, Tankbelege ohne km-Stand, Bewirtung ohne Anlass/Teilnehmer, fehlende Hotelbelege, Lücken zwischen Abschnitten u. a.
- **Belege je Seite:** 1, 2 oder 4 pro PDF-Seite; **PDF je Person** als ZIP.
- **Folgewochen / Serie:** Vorgang mehrfach wöchentlich anlegen, auch für mehrere Kollegen.
- **Teilen-Menü (Android):** Bei installierter App können Fotos/PDFs aus Mail/Teams direkt an die App geteilt werden.
- **Filter & Suche** in der Übersicht, **∑ Auswertung** je Monat/Jahr mit offenen Beträgen und Vorschüssen.
- **Beleg-Zuordnung:** Beim Hinzufügen über die Startseite Reise wählen oder „Automatisch“ (nur eigene Reisen nach Belegdatum; bei mehreren passenden Reisen wird der Beleg zum Prüfen markiert).

## Auslandspauschalen (BMF)
`data/bmf-2026.json` enthält die vollständige Übersicht des BMF-Schreibens vom 5.12.2025 (214 Länder/Orte), `data/bmf-2026.pdf` das Original zum Nachprüfen (SHA-256 in der JSON). Die Werte wurden maschinell gegen die Anlage abgeglichen. In der App: *Einstellungen → Pauschalen → ＋ Aus BMF-Tabelle*, nur gewählte Einträge werden übernommen.

## Zuordnung in der Excel-Liste
| App | Excel |
|---|---|
| Tanken | Fahrzeugkosten (Tag, Kennzeichen, km-Stand) |
| Material Baustelle / Firma | Einkauf für Baustelle / Firma |
| Bewirtung | Bewirtungsbeleg |
| Auslagen, Sonstiges | sonstige Belege |
| Hotel (nur bei „Selbst gebucht“) | Hotel: € ausgelegt AN |
| Pauschale | Hotel: Anzahl Nächte × Übernachtungspauschale |

Reisen über ein Wochenende hinaus werden automatisch auf mehrere KW-Blätter verteilt.

## Auf GitHub Pages veröffentlichen
1. Neues Repository anlegen, den Inhalt dieses Ordners hochladen (inkl. `.nojekyll`).
2. *Settings → Pages → Deploy from a branch → main / root*.
3. Die Seite öffnen, auf dem Handy „Zum Startbildschirm hinzufügen“ – die App funktioniert danach auch offline.

**Datenschutz:** Alle Reisen und Belege bleiben lokal im Browser des jeweiligen Geräts (IndexedDB). Siehe `datenschutz.html`.

## Sicherung (Konzept aus SmolInv)
- **Ziele:** Sicherungsdatei (immer) sowie optional Google Drive (Scope `drive.file`, Ordner „Reisekosten-Backup“) oder Dropbox (Zugriffstyp „App folder“, PKCE ohne App-Secret).
- **Format:** eine JSON-Datei = Komplettstand inkl. Belegbilder und eigener Excel-Vorlage, Name `reisekosten-backup-JJJJ-MM-TT-HHMMSS.json`. Wiederherstellen **ersetzt** Reisen und Belege; geräteeigene Werte (Cloud-Verbindung, App-Kennungen, Design, letzte Sicherung) bleiben. Anmeldedaten und Kennungen werden nie mitgesichert.
- **Abläufe:** Auto-Sicherung höchstens 1× täglich, 3 s nach dem Öffnen (Dropbox still im Hintergrund, Google zeigt den Hinweis „Sicherung fällig“). In der Cloud bleiben die 10 neuesten Dateien. Ohne Cloud erinnert die Startseite, wenn die letzte Datei-Sicherung älter als 7 Tage ist.
- **Teil-Dateien** (Einstellungen + Kollegen, Kollegenliste, weitergegebener Vorgang) werden beim Einspielen ergänzt, nicht ersetzt.

### Einrichtung Google Drive (einmalig, ca. 10 min)
1. Google Cloud Console → Projekt anlegen → *Google Drive API* aktivieren.
2. OAuth-Zustimmungsbildschirm: App-Name „Reisekosten“, Support-E-Mail, Scope `.../auth/drive.file`, Datenschutz-URL `https://semock001.github.io/TravelEx/datenschutz.html`.
3. Anmeldedaten → OAuth-Client-ID → Typ „Webanwendung“, autorisierter JavaScript-Ursprung `https://semock001.github.io`.
4. Im Testmodus die Google-Konten der Nutzer als Tester eintragen, sonst App veröffentlichen (`drive.file` ist nicht sensibel).
5. Client-ID in `js/config.js` → `googleClientId` eintragen.

### Einrichtung Dropbox (einmalig, ca. 5 min)
1. Dropbox App Console → „Scoped access“, Zugriffstyp „App folder“, Name „TravelEx“ (= Ordner `/Apps/TravelEx`).
2. Permissions: `files.content.read` und `files.content.write`.
3. Settings: „Allow public clients (Implicit Grant & PKCE)“ einschalten.
4. App-Key in `js/config.js` → `dropboxAppKey` eintragen. Für mehr als die Entwicklungs-Nutzerzahl „Apply for production“.

Die mitgelieferte `vorlage.xlsx` ist die Firmenvorlage **ohne** Mitarbeiterliste und Namen. Wer lieber die
Originalvorlage nutzt, lädt sie unter *Einstellungen → Excel-Vorlage* (bleibt nur auf dem Gerät).

## Technik
Reines HTML/JS ohne Build-Schritt. Bibliotheken lokal in `vendor/`: JSZip (Excel), pdf-lib (PDF), pdf.js (PDF-Belege lesen), Tesseract.js (Texterkennung, Deutsch).
Pauschalen/Sätze stehen in `js/calc.js` (`LAENDER`).
