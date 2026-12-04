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
6. **⧉ Folgewoche anlegen** kopiert eine Reise um eine Woche weiter.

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

**Datenschutz:** Alle Reisen und Belege bleiben lokal im Browser des jeweiligen Geräts (IndexedDB), es wird nichts hochgeladen.
Über *Einstellungen → Sichern* lässt sich eine Sicherungsdatei erzeugen (z. B. für ein anderes Gerät).

Die mitgelieferte `vorlage.xlsx` ist die Firmenvorlage **ohne** Mitarbeiterliste und Namen. Wer lieber die
Originalvorlage nutzt, lädt sie unter *Einstellungen → Excel-Vorlage* (bleibt nur auf dem Gerät).

## Technik
Reines HTML/JS ohne Build-Schritt. Bibliotheken lokal in `vendor/`: JSZip (Excel), pdf-lib (PDF), pdf.js (PDF-Belege lesen), Tesseract.js (Texterkennung, Deutsch).
Pauschalen/Sätze stehen in `js/calc.js` (`LAENDER`).
