# Where tapeo is tested

tapeo is meant to work on every Linux desktop. This page lists what is actually checked, and how.

## Distributions (automatic, every week)

The workflow [`distros.yml`](../.github/workflows/distros.yml) builds the AppImage and the `.deb`, `.rpm` and `.pacman`
packages, then installs them in a clean container of each distribution and starts tapeo there as a normal user
([`test/distro.mjs`](../test/distro.mjs)): the launcher starts and keeps running, writes its starters
(`tapeo.desktop` with the suite name, one per app), app windows load their page, all with the Chromium sandbox on.
It runs every Monday and on every change to the app.

| Distribution | Package | AppImage |
|---|---|---|
| Debian 12, 13 | `.deb` ✓ | ✓ |
| Ubuntu 22.04, 24.04, newest | `.deb` ✓ | ✓ |
| Linux Mint 22 | `.deb` ✓ | ✓ |
| Fedora 42, newest, Rawhide | `.rpm` ✓ | ✓ |
| AlmaLinux 9 (RHEL 9) | `.rpm` ✓ | ✓ |
| AlmaLinux 10 (RHEL 10) | `.rpm` (since 07.12.2026, checked headless) | ✓ |
| openSUSE Tumbleweed, Leap 15.6 | `.rpm` ✓ | ✓ |
| Arch Linux, Manjaro | `.pacman` ✓ | ✓ |
| CachyOS | `.pacman` ✓ | ✓ |

The AppImage is started without FUSE (`APPIMAGE_EXTRACT_AND_RUN=1`), as on systems without `libfuse2`.

Found and fixed by these tests (07.12.2026): the `.rpm` did not start on openSUSE (`libasound.so.2` missing, now a
dependency together with GBM, CUPS, xkbcommon and DRM); AlmaLinux 10 has no `libXScrnSaver` anymore (no longer
required, Electron does not use it); the `.pacman` now carries `/usr/bin/tapeo` itself instead of relying on its
install script.

## Desktops (automatic, every week)

The workflow `distros.yml` (job “desktop”) installs the tapeo package together with the desktop in a container,
starts the desktop headless with its own D-Bus session and runs `tapeo --selftest`. The self-test switches every
helper on through the same code the launcher uses and then checks the result from the outside:

- **Clipboard:** copies with `wl-copy` (Wayland) or `xclip` (X11) and reads the selection clipboard back, then
  switches off and checks that nothing is mirrored anymore. On GNOME it checks the setting instead.
- **Shortcuts:** asks the desktop's own shortcut service whether the key is registered and on which command, checks
  that the command can run, then **presses the key for real** (`xdotool` on X11, `wtype` on wlroots) and waits for
  the program to start (on Sway also through Sway's own report that the binding fired). Switching off must remove it.
- **Number pad:** sets the desktop's own Num Lock setting, reads it back, checks on X11 that Num Lock is really on, and
  that switching off restores the old value. Whether the desktop applies it at login is not tested there.
- **Desktop folder:** renames `~/Schreibtisch` to `~/Desktop`, checks the link, `XDG_DESKTOP_DIR`, and that switching
  off restores everything.

| Desktop | Distribution | Clipboard | Emoji `Meta + .` | Snipping `Meta + Shift + S` |
|---|---|---|---|---|
| KDE Plasma 6 (Wayland) | Arch, Fedora | ✓ mirrored | ✓ set by tapeo | ✓ set by tapeo (Spectacle) |
| KDE Plasma 5 (X11) | Kubuntu 24.04 | ✓ mirrored | ✓ set, key press ✓ | ✓ set, key press ✓ (Spectacle) |
| GNOME 46 (Wayland) | Ubuntu 24.04 | middle-click paste off instead | ✓ set by tapeo | ✓ GNOME's screenshot bar |
| Cinnamon (X11) | Linux Mint 22 | ✓ mirrored | ✓ set, key press ✓ | ✓ set; key press only sometimes in the container (gnome-screenshot) |
| Xfce (X11) | Debian 13 | ✓ mirrored | ✓ set, key press ✓ | ✓ set, key press ✓ (flameshot) |
| MATE (X11) | Ubuntu 24.04 | ✓ mirrored | ✓ set, key press ✓ | ✓ set, key press ✓ (flameshot) |
| Sway (Wayland) | Arch | ✓ mirrored | ✓ set, key press ✓ | ✓ set, key press ✓ (flameshot) |

On Cinnamon in the container, `Super + Shift + S` reaches tapeo's shortcut only in some runs (other letters with Super + Shift always do), so that job does not fail the workflow; on a real Mint it is unverified. Key presses cannot be simulated on KWin (Wayland) and GNOME in a container; there the test stops at “registered in
the shortcut service on the right command”. Hyprland and labwc are supported by the same code as Sway, but not in
the weekly test.

Found and fixed by these tests (07.12.2026): on GNOME the emoji shortcut was never saved (the command was not quoted
as a GSettings string); on Cinnamon tapeo's own shortcuts were never active (the list was written before the
entries, Cinnamon only reads entries when the list changes).

**Not supported:** Weston (no clipboard control, no shortcut service), and desktops not listed above. tapeo starts
there, and the launcher says that your combination is not verified.

## Check your own desktop

```sh
tapeo --diag
```

prints what tapeo detects (desktop, session, tray, which helpers work and how, installation type, sandbox, tools
found) and changes nothing. Please attach it to bug reports.
