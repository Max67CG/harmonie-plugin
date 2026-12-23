# Griffbrett

VST3-Plugin für Ableton Live (Windows) mit einem Hals für Bass oder Gitarre.

- **Scale-Finder:** Noten auf dem Hals markieren, passende Scales sehen und bis zu vier davon in eigenen Farben einblenden.
- **Harmonie-Finder:** Bassline oder Akkord markieren, Terzen, Quarten, Quinten, Sexten, Septimen, Oktaven und Dezimen in eigenen Farben sehen.
- **Chord-Finder:** Grundton und Akkordtyp wählen, Gitarrengriffe als Griffbild und auf dem Hals sehen. Passende Akkorde zu den markierten Noten stehen dabei.

Bass und Gitarre haben je eine eigene Seite. Markierte Noten gelten auf beiden.

Saiten, Bünde und Stimmung sind einstellbar. Noten kommen per Klick oder über MIDI.

## Bauen

GitHub Actions baut bei jedem Push. Das fertige Plugin liegt beim jeweiligen Lauf unter „Artifacts“.

## Aufbau

- `ui/`: Oberfläche. `ui/index.html` läuft auch direkt im Browser. `theory.js` enthält die Musiklogik.
- `src/`: Plugin mit dem VST3-SDK von Steinberg (MIT) und Microsoft WebView2.
- `tests/`: Tests der Musiklogik, `node tests/run.js` oder `tests/theory.html` im Browser.
