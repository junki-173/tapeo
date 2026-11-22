# Tapeo

Unofficial desktop client for Microsoft 365 web apps on Linux. Not affiliated with Microsoft.

Prototyp. Jede App (Word, Excel, PowerPoint, Outlook, OneNote, OneDrive, Teams, tapaint) läuft als eigenes
Fenster mit eigenem Symbol; angemeldet wird einmal für alle.

## Starten

    npm install
    npm start

Beim ersten Start legt Tapeo die Starter unter `~/.local/share/applications` an (abschaltbar im Launcher).

## Aufbau

- `src/main.js`: Launcher (`tapeo`) und App-Betrieb (`tapeo --tapeo-app=<id>`), je App ein eigener Prozess mit Kennung `tapeo-<id>`
- `src/cookies.js`: gemeinsame Anmeldung über `~/.config/tapeo/session.bin`
- `src/integrate.js`: Starter und Symbole
- `src/desktop.js`: was die Oberfläche kann (Infobereich, Wayland, GNOME/KDE), `src/comfort.js`: Bereich „Wie gewohnt“ (eine Zwischenablage)
- `src/apps.js`: Kacheln; eigene Web-Apps in `~/.config/tapeo/apps.json` (`[{"id":"…","name":"…","url":"https://…"}]`)
- `tools/make-icons.mjs`: Symbole neu erzeugen (`npm run icons`, braucht `rsvg-convert`)
- `test/smoke.mjs`: Test ohne Microsoft-Konto (`xvfb-run -a npm test`)

## Offen

- Mit echtem Microsoft-Konto prüfen: Anmeldung, Anzeige „Angemeldet“, alle Kacheln
- Symbole in der Taskleiste unter KDE/GNOME (Wayland und X11) prüfen
- Lokale Dateien öffnen (OneDrive als Durchgangsstation), „Zuletzt geöffnet“
- AppImage, Flathub, AUR
