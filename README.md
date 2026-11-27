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
- Lokale Office-Dateien per Doppelklick: `src/onedrive.js` (Anmeldung OAuth/PKCE als öffentlicher Client, Hochladen nach OneDrive `/Tapeo/<Kennung>/<Name>`, alle 4 s Stand holen, Konflikt → „<Name> (aus Word)“ daneben, beim Schließen Fenster nur verstecken, bis Office nichts mehr per beforeunload aufhält (`guardClose` in main.js, höchstens 90 s), danach nachfragen, bis sich die Datei 10 s nicht mehr ändert, Arbeitskopie bleibt noch 15 min für späte Fassungen; Merkliste `<BASE>/onedrive-open/<Kennung>.json` mit Prozess, `settle`/`settleAll` holen nach Absturz, Ausschalten oder spätem Speichern nach (Launcher alle 5 min, App beim Start, vor jedem erneuten Hochladen derselben Datei); SIGTERM/app.quit kürzt das Warten ab (Test `test/onedrive-close.mjs`); alte Formate .doc/.xls/.ppt: Office legt beim Bearbeiten eine neue Datei an, die kommt daneben). Starter `tapeo-word/excel/powerpoint` tragen `MimeType` und `%F`, Dateien kommen als Argument an die App. Standard-Programm über `src/mimedefault.js` (eigene Bearbeitung von `~/.config/mimeapps.list`, alter Standard in `mime-prev.json`, Aus stellt ihn wieder her). Anwendungs-ID: `CLIENT_ID` in onedrive.js, sonst im Launcher eingetragen (`config.json` `msClientId`), Test-Variable `TAPEO_MS_CLIENT_ID`. Token in `onedrive.bin`. Tests `test/onedrive.mjs` (nachgestellte Anmeldung und Graph), `test/mime.js`
- `src/clip.js`: Zwischenablage ohne Fokus (KDE: Klipper über D-Bus, sonst wl-paste/wl-copy, sonst Electron). Unter Wayland sieht ein Programm im Hintergrund die Zwischenablage sonst nicht. Emoji mit der Plasma-Auswahl (`src/emojihost.js`): tapeo beobachtet nach „Begin“ die Zwischenablage, schließt bei einem neuen Emoji die Auswahl (`pkill -x plasma-emojier`, sie bleibt nach dem Klick sonst offen) und fügt ein. Test `test/emojihost.js`
- Emoji (Meta + .) unter KDE seit 25.11.2026: eigenes Fenster im laufenden tapeo (`src/emojiwin.js`, vorbereitet und versteckt), `emoji.sh` ruft per D-Bus `Show` (läuft tapeo nicht: `tapeo --emoji`). Nach vorn holt es ein kurzes KWin-Skript (`src/kwin.js`, wie kdotool). Einfügen über eine dauerhafte Fernsteuerungs-Sitzung (`inject.keeper`). KDEs Meldung „Fernsteuerung gestartet“ (Ereignis `remotedesktopstarted` von xdg-desktop-portal-kde) schaltet `src/kdenotify.js` nur für tapeos eigene Sitzung stumm: vor dem Start `[Event/remotedesktopstarted] Action=None` in `~/.config/xdg-desktop-portal-kde.notifyrc`, D-Bus-Signal `/Config org.kde.knotification reparseConfiguration` (wie die Systemeinstellungen), 6 s nach dem Start alter Stand zurück; Merkzettel `notify-mute.json`, nach Absturz stellt der nächste Start zurück; schon selbst abgeschaltet → nichts anfassen. Test `test/kdenotify.js` (nachgestelltes Portal). Daten aus Emojibase, alle Fassungen (`node tools/emoji-data.mjs <emojibase-data>`, Feld `source` = Emojibase-Fassung); der Workflow `.github/workflows/emoji-data.yml` vergleicht jeden Montag mit der neuesten Fassung, erzeugt neu, checkt ein und startet den tapeo-Build. Emoji, die die Schrift des Systems nicht zeichnet, blendet das Fenster aus (Farbprüfung im Canvas) und zeigt sie, sobald die Schrift nachzieht. Test `test/emojiwin.mjs`
- Taskleisten-Symbole: Apps starten über `systemd-run --user --scope --unit=app-tapeo\x2d<id>-….scope` (XDG-Schema), damit Plasma/GNOME das Fenster dem Starter `tapeo-<id>.desktop` zuordnen; sonst lief jede App in der Einheit des Launchers
- Office-Dateien mit Office-Symbol (`src/fileicons.js`): `~/.local/share/mime/packages/tapeo-office.xml` plus SVG-Symbole (Blatt mit Programm-Symbol) unter `hicolor/scalable/mimetypes`, Einstellungen → Symbole; beim ersten Einschalten der Office-Karte alle drei an. Test `test/fileicons.js`
- Erklärfenster vor der ersten Microsoft-Zustimmung: `src/consent/` (HTML, Preload `tapeoConsent`), geladen in `Tokens.login`, solange `<BASE>/onedrive-intro` fehlt; „Weiter zu Microsoft“ lädt die Anmeldeseite im selben Fenster. In Tests aus (`TAPEO_TEST_MSLOGIN`), mit `TAPEO_TEST_INTRO` an. Doku für Nutzer: tapaint.app/tapeo/faq
- Speichern aus Office („Kopie herunterladen“): Dialog „Speichern unter“, vorgeschlagen der Ordner der geöffneten lokalen Datei, sonst der zuletzt gewählte
- `src/apps.js`: Kacheln; eigene Web-Apps in `~/.config/tapeo/apps.json` (`[{"id":"…","name":"…","url":"https://…"}]`)
- `tools/make-icons.mjs`: Symbole neu erzeugen (`npm run icons`, braucht `rsvg-convert`)
- `test/smoke.mjs`: Test ohne Microsoft-Konto (`xvfb-run -a npm test`)

- Bildschirmausschnitt mit Meta + Umschalt + S (`src/snip.js`, Schalter „Ausschnitt“ unter „Wie gewohnt“): KDE eigener kglobalaccel-Befehl `spectacle -rbc` (nimmt das Kürzel einem bisherigen Besitzer, Merkzettel `snip-kde.json`, Aus gibt es zurück), GNOME `<Super><Shift>s` zusätzlich auf `show-screenshot-ui`, sonst nur der Befehl zum selbst Belegen. Test `test/snip.js`
- Kontokarte mit Kontoart, Abo und OneDrive-Speicher (`src/drive.js`): `/me/drive` und bei Firmen-/Schulkonten `/me/licenseDetails`, nur mit vorhandener OneDrive-Zustimmung, nie interaktiv, höchstens stündlich (`drive.json`). Test `test/drive.js`
- Update-Abfrage schickt `x-tapeo: <version> <art>` mit; tapaint.app zählt daraus anonym laufende Installationen je Tag (Datenschutz 2a)

## Offen

- Mit echtem Microsoft-Konto prüfen: Anmeldung, Anzeige „Angemeldet“, alle Kacheln
- Symbole in der Taskleiste unter KDE/GNOME (Wayland und X11) prüfen
- Lokale Dateien: mit echtem Konto prüfen (webUrl privater Konten, Zustimmung, Umwandlung alter Formate); Firmenkonten brauchen oft die Freigabe der IT (nicht verifizierter Herausgeber); „Zuletzt geöffnet“
- AppImage, Flathub, AUR
- Ton über den Monitor (`src/sound.js`, Karte „Ton über den Monitor“ unter „Wie gewohnt“, Infobereich „Ton neu verbinden“): bleibt ein HDMI/DP-Ausgang stumm, Profil der Karte auf ein anderes verfügbares Ausgabeprofil (lieber HDMI, sonst off) und zurück, Standard-Ausgang zurück (`pactl`, LC_ALL=C). Automatisch nur, wenn der Standard-Ausgang HDMI/DP ist: nach Standby (powerMonitor), nach dem Anmelden (Autostart), wenn eine ELD-Datei der Karte gültig wird (Monitor an, KVM), bei WirePlumber „links failed to activate“ bzw. ALSA-Fehlern genau dieses Ausgangs (journalctl -f), wenn die Karte als RUNNING still steht (hw_ptr). Höchstens alle 30 s, 6× je Stunde, „steht“ höchstens zweimal am Stück. Test `test/sound.js` (nachgestelltes pactl im Format von Sebs Snapshot)
