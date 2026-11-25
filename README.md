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
- Emoji wie Win + . (`tapeo --emoji`): `src/emoji/` (Fenster, Daten aus Emojibase), `src/inject.js` (einfügen: xdotool, wtype, sonst Desktop-Portal „Fernsteuerung“ mit Strg+V), `src/dbus.js` (kleiner D-Bus-Client ohne Pakete), `src/emojikey.js` (Meta + .: KDE über eigenen Starter `org.kde.plasma.emojier.desktop`, GNOME über gsettings). Tests `test/emoji.mjs`, `test/portal.js`
- `src/updater.js`: Bereich „Programme und Updates“. Quelle `https://tapaint.app/download/info?app=tapeo` bzw. `/download/info` (tapaint), wie der Download-Knopf. tapeo ersetzt sein eigenes AppImage (`$APPIMAGE`): Download neben die Datei (`.…part`), Größe und SHA-256 prüfen, `chmod 755`, `rename`; gilt ab dem nächsten Start („Neu starten“). tapaint installiert tapeo nach `~/Applications/tapaint-x86_64.AppImage` (`~/.config/tapeo/installed.json`), dann öffnen Kachel, Infobereich und Starter `tapeo-tapaint` das Programm statt der Webseite. Suche 15 s nach dem Start und alle 6 h, „Updates automatisch installieren“ (`cfg.autoUpdate`, Standard an). Test `test/update.mjs` (nachgestellter Server, `TAPEO_UPDATE_BASE`, `TAPEO_TEST_INSTALL`)
- Lokale Office-Dateien per Doppelklick: `src/onedrive.js` (Anmeldung OAuth/PKCE als öffentlicher Client, Hochladen nach OneDrive `/Tapeo/<Kennung>/<Name>`, alle 4 s Stand holen, Konflikt → „<Name> (aus Word)“ daneben, beim Schließen holen und Arbeitskopie löschen; alte Formate .doc/.xls/.ppt: Office legt beim Bearbeiten eine neue Datei an, die kommt daneben). Starter `tapeo-word/excel/powerpoint` tragen `MimeType` und `%F`, Dateien kommen als Argument an die App. Standard-Programm über `src/mimedefault.js` (eigene Bearbeitung von `~/.config/mimeapps.list`, alter Standard in `mime-prev.json`, Aus stellt ihn wieder her). Anwendungs-ID: `CLIENT_ID` in onedrive.js, sonst im Launcher eingetragen (`config.json` `msClientId`), Test-Variable `TAPEO_MS_CLIENT_ID`. Token in `onedrive.bin`. Tests `test/onedrive.mjs` (nachgestellte Anmeldung und Graph), `test/mime.js`
- `src/clip.js`: Zwischenablage ohne Fokus (KDE: Klipper über D-Bus, sonst wl-paste/wl-copy, sonst Electron). Unter Wayland sieht ein Programm im Hintergrund die Zwischenablage sonst nicht. Emoji mit der Plasma-Auswahl (`src/emojihost.js`): tapeo beobachtet nach „Begin“ die Zwischenablage, schließt bei einem neuen Emoji die Auswahl (`pkill -x plasma-emojier`, sie bleibt nach dem Klick sonst offen) und fügt ein. Test `test/emojihost.js`
- `src/apps.js`: Kacheln; eigene Web-Apps in `~/.config/tapeo/apps.json` (`[{"id":"…","name":"…","url":"https://…"}]`)
- `tools/make-icons.mjs`: Symbole neu erzeugen (`npm run icons`, braucht `rsvg-convert`)
- `test/smoke.mjs`: Test ohne Microsoft-Konto (`xvfb-run -a npm test`)

## Offen

- Mit echtem Microsoft-Konto prüfen: Anmeldung, Anzeige „Angemeldet“, alle Kacheln
- Symbole in der Taskleiste unter KDE/GNOME (Wayland und X11) prüfen
- Lokale Dateien: mit echtem Konto prüfen (webUrl privater Konten, Zustimmung, Umwandlung alter Formate); Firmenkonten brauchen oft die Freigabe der IT (nicht verifizierter Herausgeber); „Zuletzt geöffnet“
- AppImage, Flathub, AUR
