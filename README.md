# Tapeo – Desktop Linux Enhancement Suite

**Makes your Linux desktop nicer to use.** Tapeo is a small, free suite for Linux desktops: helpers that fix the
little things people trip over (one clipboard, emoji and snipping shortcuts, silent monitor sound), the image editor
[tapaint](https://tapaint.app), and – if you want them – the Microsoft 365 web apps as real desktop apps.

Every part is optional, every switch undoes what it did. Works on KDE Plasma, GNOME, Xfce, Cinnamon, Sway and other
desktops, X11 and Wayland, on Debian/Ubuntu, Fedora/openSUSE, Arch/CachyOS and anything that runs an AppImage.

Download: **[tapaint.app/download](https://tapaint.app/download)** (AppImage, .deb, .rpm, .pacman) ·
FAQ: [tapaint.app/faq](https://tapaint.app/faq)

## What's inside

- **Desktop helpers** – each with an on/off switch that undoes everything:
  - one clipboard (selecting no longer overwrites what you copied)
  - emoji with `Meta + .` that are inserted right away
  - snipping with `Meta + Shift + S`
  - one sound output per device: no more profiles, a monitor connected twice plays on both connections at once
  - sound through the monitor (HDMI/DisplayPort) is reconnected when it goes silent, and switched back to your usual
    output when the monitor wakes from standby
  - number pad (Num Lock) on after every login
  - "What's slowing me down?" on Ctrl + Shift + Esc: names the program that hogs the machine and ends it
  - wake up without quirks: Bluetooth, Wi-Fi and monitor layout are restored after standby
  - gentle evening: warmer colors, dimmed wallpaper and dark mode ease in over two hours, by sun or clock
  - double-clicking an .exe or .msi names the Linux counterpart and installs it from Flathub
  - trash on the desktop, text recognition in Spectacle set up in one click
  - the desktop folder called `Desktop`
- **tapaint** – a modern image editor in the spirit of paint.net, installed and updated from the launcher.
- **Microsoft 365 (optional)** – Word, Excel, PowerPoint, Outlook, OneNote, OneDrive and Teams as desktop apps with
  their own window, icon and taskbar entry, signed in once for all of them. Office files open by double-click from
  your file manager and are saved back to the same local file, through a temporary working copy in your OneDrive
  folder `Tapeo` ([how it works](https://tapaint.app/faq#onedrive)). Unofficial and **not affiliated with
  Microsoft**; tapeo ships no Microsoft code or logos.
- **Updates** for itself and for tapaint, from the launcher.
- **Languages:** English, Deutsch, Français, Español, 中文, 日本語, Русский.

Some helpers depend on what your desktop allows; the launcher says so on each card. `tapeo --diag` prints what
tapeo detects on your desktop and which helpers work there (changes nothing) – handy for bug reports. Tested distributions and
desktops: [docs/COMPAT.md](docs/COMPAT.md).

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
- `src/comfort.js`, `src/emojikey.js`, `src/snip.js`, `src/sound.js`, `src/oneout.js`, `src/numlock.js`, `src/tasks.js`, `src/wake.js`, `src/evening.js`, `src/winfile.js`, `src/trash.js`, `src/ocr.js`, `src/deskdir.js` – the helpers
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
