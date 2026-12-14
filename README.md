# ICE Radar · Phase 1

Minimalistische interaktive Bahnnetzkarte im dunkelblauen Design. Keine Züge, keine simulierten Positionen und kein Dashboard.

## GitHub Pages

1. Neues öffentliches Repository `ice-radar` erstellen.
2. `index.html`, `README.md` und `.nojekyll` ins Hauptverzeichnis des main-Branches hochladen.
3. Unter Settings → Pages → Build and deployment → Deploy from a branch → main / (root) → Save.

Lokal: `python -m http.server 8000` im Projektordner; http://localhost:8000 öffnen.

## Daten & Funktionen

- MapLibre GL JS 5.6.1 (CDN), OpenFreeMap Dark als Vektor-Basiskarte, individuell eingefärbt; Kartendaten © OpenStreetMap-Mitwirkende, OpenFreeMap/OpenMapTiles.
- Natural Earth, öffentlich zugänglicher ArcGIS Feature Service: generalisierte Bahnnetz-Übersicht; ältere Daten, keine ICE-spezifische Streckenklassifizierung. Wird asynchron geladen. Bei Ausfall bleiben die OpenFreeMap-Bahnstrecken abhängig von der Zoomstufe sichtbar.
- Detailnetz: OSM `transportation` / `class=rail`, ohne bekannte Abstell-/Rangiergleise. Das ist das allgemeine Eisenbahnnetz, kein verifiziertes ICE-Netz.
- Suche: lokaler Katalog ausgewählter Bahnhöfe, keine weltweite Live-Ortssuche. Koordinaten dienen der Orientierung.
- Keine API-Schlüssel, kein Build nötig; Internetzugang und WebGL erforderlich. Externe Dienste werden direkt vom Browser geladen.
- Keine Verbindung zur Deutschen Bahn. Keine Zugdaten in Phase 1.

## Teststatus

JavaScript-Syntax lokal geprüft. Externe Kartenserver und Live-Rendering konnten in der Offline-Entwicklungsumgebung nicht überprüft werden.
