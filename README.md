# Tapeo

**The Windows feel for your Linux desktop.** Tapeo runs Word, Excel, PowerPoint, Outlook, OneNote, OneDrive and
Teams (the Microsoft 365 web apps) as real desktop apps on Linux – each with its own window, icon and taskbar
entry, signed in once for all of them. It also brings the small things people miss when they switch from
Windows, and the image editor [tapaint](https://tapaint.app).

Tapeo is unofficial and **not affiliated with Microsoft**. It ships no Microsoft code or logos; the apps are
Microsoft's own web apps, used with your own Microsoft account.

Download: **[tapaint.app/download](https://tapaint.app/download)** (AppImage, .deb, .rpm, .pacman) ·
FAQ: [tapaint.app/faq](https://tapaint.app/faq)

## Features

- **Office apps as desktop apps** – one process, window and icon per app, one shared sign-in
  (private and work/school accounts).
- **Office files by double-click** – `.docx`, `.xlsx`, `.pptx` from your file manager open in Word, Excel or
  PowerPoint, and your changes are saved back to the same local file. This works through a temporary working copy
  in your OneDrive folder `Tapeo`, which tapeo removes again after closing
  ([how it works](https://tapaint.app/faq#onedrive)).
- **The way you are used to** – small helpers for people coming from Windows, each with an on/off switch that
  undoes everything:
  - one clipboard (selecting no longer overwrites what you copied)
  - emoji with `Meta + .` that are inserted right away
  - snipping with `Meta + Shift + S`
  - sound through the monitor (HDMI/DisplayPort) is reconnected when it goes silent, and switched back to your usual output when the monitor wakes from standby
  - the desktop folder called `Desktop`
- **Updates** for itself and for tapaint, from the launcher.
- **Languages:** English, Deutsch, Français, Español, 中文, 日本語, Русский (follows the system, can be changed in
  the settings).

Works on KDE Plasma, GNOME and other desktops, X11 and Wayland. Some helpers depend on what your desktop allows;
the launcher says so on each card.

## Build and run

Requires Node.js 22.

```sh
npm install
npm start           # run from source
npm test            # tests (Linux, needs xvfb-run and dbus-run-session: NO_SANDBOX=1 xvfb-run -a npm test)
npm run dist        # AppImage in dist/
npm run dist:pkg    # .deb, .rpm, .pacman in dist/
```

## Project layout

- `src/main.js` – launcher (`tapeo`) and app mode (`tapeo --tapeo-app=<id>`), one process per app
- `src/launcher/` – the launcher window, `src/emoji/` – the emoji window, `src/consent/` – explanation pages
- `src/onedrive.js` – Office files by double-click (OAuth with PKCE, Microsoft Graph, working copy in OneDrive)
- `src/comfort.js`, `src/emojikey.js`, `src/snip.js`, `src/sound.js`, `src/deskdir.js` – the helpers
- `src/updater.js` – updates; `src/i18n.js` and `src/i18n/` – translations
- `docs/ARCHITECTURE.de.md` – detailed notes on how everything works (German)
- `packaging/` – distribution packages and AUR template

Code comments and the source strings of the user interface are in German; the other languages live in
`src/i18n/<code>.json`.

## Translations

Each language is one JSON file in `src/i18n/` that maps the German source text to the translation. Placeholders
like `{0}` must stay. `node tools/i18n-check.mjs -v` lists missing or broken entries. Emoji names come from
[Emojibase](https://emojibase.dev) (`tools/emoji-data.mjs`). To add a language, add it to `LANGS` in
`src/i18n.js`, create its JSON file and run the check.

## Contributing

Issues and pull requests are welcome. By contributing you agree that your contribution is licensed under the
MIT license of this project. Please run `npm test` before opening a pull request.

## Privacy

Tapeo talks to Microsoft directly from your computer. The only other server it contacts is tapaint.app, to check
for updates (it sends the version and the kind of installation, nothing else) and to fetch tapaint.

## License

[MIT](LICENSE) © Sebastian Jung. Emoji data: Emojibase (MIT). Microsoft, Word, Excel, PowerPoint, Outlook,
OneNote, OneDrive and Teams are trademarks of the Microsoft group of companies.
