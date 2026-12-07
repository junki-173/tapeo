# tapeo auf allen Distributionen

Jeder Push auf `main` baut (Workflow `.github/workflows/build.yml`) und veröffentlicht auf tapaint.app/download:

| Datei | Für | Installieren | Updates |
|---|---|---|---|
| `tapeo-x86_64.AppImage` | alle (x86_64) | ausführbar machen, Doppelklick | tapeo ersetzt die Datei selbst |
| `tapeo-amd64.deb` | Ubuntu, Debian, Mint, Pop!_OS, Zorin | Doppelklick oder `sudo apt install ./tapeo-amd64.deb` | Knopf im Launcher: lädt das Paket, `pkexec apt-get install` |
| `tapeo-x86_64.rpm` | Fedora, openSUSE | Doppelklick, `sudo dnf install ./…rpm`, `sudo zypper install --allow-unsigned-rpm ./…rpm` | Knopf im Launcher (dnf bzw. zypper über pkexec) |
| `tapeo-x86_64.pacman` | Arch, CachyOS, Manjaro, EndeavourOS | `sudo pacman -U tapeo-x86_64.pacman` | Knopf im Launcher (`pkexec pacman -U`) |

Warum Pakete: das AppImage braucht FUSE 2 (fehlt ab Ubuntu 22.04) und scheitert ab Ubuntu 24.04 an AppArmor
(gesperrte Namensräume). Das .deb bringt das AppArmor-Profil mit. Pakete sind nicht signiert.

## Noch offen

- **AUR (`tapeo-bin`)**: Konto auf aur.archlinux.org, SSH-Schlüssel hinterlegen, dann einmal
  `git clone ssh://aur@aur.archlinux.org/tapeo-bin.git`, `sh tools/aur.sh tapeo-bin`, commit, push.
  Bei jeder neuen Fassung dasselbe (ließe sich mit dem SSH-Schlüssel als Secret in den Workflow legen).
  Achtung: die Adresse der Quelle ist immer dieselbe, die Prüfsumme gilt also nur bis zum nächsten Build.
- **Paketquelle (apt/dnf)** für Updates über die Systemaktualisierung: braucht einen GPG-Schlüssel (Secret) und
  Platz für Paketlisten; lohnt sich mit R2. Bis dahin aktualisiert der Launcher.
- **Flathub**: eigenes Manifest, Prüfung durch Flathub, Sandbox schränkt „Wie gewohnt“ stark ein
  (Zwischenablage, Emoji-Kürzel, Desktop-Ordner greifen ins System). Erst sinnvoll, wenn das geklärt ist.
- **arm64** (Raspberry Pi, Asahi): electron-builder kann `--arm64`, ungetestet, verdoppelt den Speicher in KV.
- **Feste Systeme** (Fedora Silverblue/Kinoite, SteamOS, NixOS): AppImage nehmen; NixOS braucht `appimage-run`.

Welche Distributionen und Oberflächen geprüft werden: [docs/COMPAT.md](../docs/COMPAT.md) (Workflow `distros.yml`, jeden Montag).
