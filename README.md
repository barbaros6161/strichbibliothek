# Strichbibliothek

Nimmt deine echte Handschrift (Apple-Pencil-Striche) auf und setzt daraus beliebigen Text als handschriftliche PDF-Seiten – zum Import in GoodNotes. Läuft komplett lokal im Browser (kein Server, keine Cloud).

## Die drei Module

**1 · Aufnahme** – Großes Schreibfeld mit Hilfslinien (Oberlänge, Versalhöhe, x-Höhe, Grundlinie, Unterlänge). Es schreibt nur der Apple Pencil, Finger und Handballen werden ignoriert (zum Testen umschaltbar). Pro Punkt werden x, y, Druck und Zeit gespeichert, normalisiert auf Grundlinie = 0 und Versalhöhe = 1. Geführter Ablauf durch Zeichen- und Wortliste (beide editierbar), Ziel 4 Varianten pro Zeichen bzw. 8 für häufige Buchstaben. Mit „Felder pro Durchgang“ schreibst du 2–4 Varianten nebeneinander und speicherst sie auf einmal. In der Galerie siehst und löschst du einzelne Varianten.

**2 · Papier** – Eigenes Papier als PDF (leere GoodNotes-Seite exportieren) oder PNG/JPG hochladen. Die Seitengröße kommt aus der Datei. Linien werden automatisch erkannt; Feinjustierung durch Ziehen der roten Linien bzw. in der Lupe. Eingebaut: kariert 5 mm, liniert 8 mm, blanko.

**3 · Schreiben** – Text eingeben, Live-Vorschau, Export als mehrseitiges PDF. Das Papier wird als Hintergrund eingebettet (PDF-Vorlagen vektoriell per `embedPage`), die Schrift als glatte Vektor-Kurven. Natürlichkeit (Größe, Drehung, Grundlinie, Abstände, Neigung, wandernde Grundlinie, schräge Zeilen, druckabhängige Strichbreite) per Regler. Gleicher Seed = gleiches Ergebnis.

### Mathe-Syntax

| Eingabe | Ergebnis |
| --- | --- |
| `x^{2}`, `x^2`, `x²` | hochgestellt |
| `a_{n}`, `a_n` | tiefgestellt (`a_{n}^{2}` stapelt beides) |
| `\frac{a+b}{2}` | Bruch mit gezeichnetem Bruchstrich, beliebig verschachtelbar |
| `\sqrt{x^{2}+1}` | Wurzel mit Überstrich |
| `\pi \cdot \infty \int \leq \Rightarrow …` | Symbole (`\pi{}r` für „πr“ ohne Abstand) |
| `-> => <=> <= >= != +- ~~` | → ⇒ ⇔ ≤ ≥ ≠ ± ≈ (abschaltbar) |
| `\{ \} \^ \_` | Zeichen wörtlich |
| `\newpage` | neue Seite |

## Entwickeln

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # Unit-Tests (Parser, Satz, PDF)
npm run build      # Produktions-Build nach dist/
```

## Aufs iPad bringen

### Weg A – GitHub Pages (empfohlen, dauerhaft, offline-fähig)

1. Neues Repository auf GitHub anlegen und dieses Projekt pushen (Branch `main`).
2. Im Repository: **Settings → Pages → Source: „GitHub Actions“**.
3. Der Workflow `.github/workflows/deploy.yml` baut und veröffentlicht automatisch. Die Adresse steht danach unter Settings → Pages (z. B. `https://deinname.github.io/strichbibliothek/`).
4. Auf dem iPad in **Safari** öffnen → Teilen-Symbol → **„Zum Home-Bildschirm“**.
5. Ab jetzt die App über das Symbol starten. Sie läuft dann auch offline.

### Weg B – Im selben WLAN vom Laptop (schnell zum Ausprobieren)

```bash
npm run dev -- --host
```

Vite zeigt eine Adresse wie `http://192.168.1.23:5173` – die auf dem iPad in Safari öffnen. Einschränkungen, weil die Verbindung kein HTTPS ist: kein Offline-Modus, kein „Teilen“-Menü (PDF über „Herunterladen“), kein dauerhafter Speicher. Daten, die du dort aufnimmst, gehören zu dieser Adresse – per Backup (Bibliothek → Backup erstellen) in die GitHub-Pages-Version übertragen.

## Daten & Backup

- Gespeichert wird in IndexedDB im Browser.
- **Safari löscht Website-Daten nach längerer Nichtnutzung**, wenn die App nicht auf dem Home-Bildschirm liegt. Darum unter **Bibliothek → Backup erstellen** regelmäßig eine JSON-Datei sichern (enthält Aufnahmen, Listen, Einstellungen, Papiere inkl. Dateien).
- Die Home-Bildschirm-App hat **einen eigenen Speicher**, getrennt von Safari. Wer zuerst in Safari aufnimmt: Backup exportieren und in der installierten App importieren.

## PDF in GoodNotes

Schreiben → **PDF erstellen** → **Teilen …** → GoodNotes wählen (oder „In Dateien sichern“ und in GoodNotes importieren).

## Technik

Vite + TypeScript ohne UI-Framework · pdf-lib (Export) · pdf.js (Vorschau eigener PDF-Papiere, wird nur bei Bedarf geladen) · eigener Service Worker (alle Build-Dateien werden vorab gecacht).

```
src/core      Datentypen, IndexedDB, Einstellungen, Zufall mit Seed
src/capture   Schreibfeld (Pointer Events), Aufnahme-Ablauf, Galerie
src/paper     Papier-Import, Linienerkennung, Kalibrierung mit Lupe
src/layout    Mathe-Parser, Satz (Umbruch, Seiten, Brüche, Natürlichkeit)
src/render    Strich-Geometrie (Catmull-Rom → Bézier), Canvas, PDF
src/write     Schreiben, Vorschau, Export
src/library   Backup (JSON) und Bibliotheksansicht
```
