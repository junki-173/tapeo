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

## Desktops (tested 07.12.2026)

Started headless in a sandbox (Ubuntu 24.04 packages) with its own D-Bus session; `tapeo --diag` plus the same start
test as above. Not a replacement for a real session with panel and portals, but it shows what tapeo detects and that
it runs there.

| Desktop | Session | Starts | Clipboard | Emoji `Meta + .` | Snipping `Meta + Shift + S` |
|---|---|---|---|---|---|
| KDE Plasma (KWin 5.27) | Wayland | ✓ | ✓ mirrored (checked with `wl-copy`) | set by tapeo | set by tapeo (Spectacle) |
| KDE Plasma (KWin 5.27) | X11 | ✓ | ✓ | set by tapeo | set by tapeo (Spectacle) |
| GNOME (Mutter 46) | Wayland | ✓ | middle-click paste turned off instead | set by tapeo | set by tapeo |
| Sway | Wayland | ✓ | ✓ mirrored (checked) | bind yourself | bind yourself |
| labwc | Wayland | ✓ | ✓ | bind yourself | bind yourself |
| Weston | Wayland | ✓ | not available (no data-control) | bind yourself | bind yourself |
| Xfce | X11 | ✓ | ✓ | bind yourself | bind yourself |
| Cinnamon | X11 | ✓ | ✓ | bind yourself | bind yourself |
| MATE | X11 | ✓ | ✓ | bind yourself | bind yourself |
| LXQt | X11 | ✓ | ✓ | bind yourself | bind yourself |

“Bind yourself”: the launcher shows the exact command to put on the shortcut in your desktop's settings.
Plasma 6 is what Seb uses day to day (CachyOS); it is not in the Ubuntu 24.04 archive, so it is not in the sandbox test.

## Check your own desktop

```sh
tapeo --diag
```

prints what tapeo detects (desktop, session, tray, which helpers work and how, installation type, sandbox, tools
found) and changes nothing. Please attach it to bug reports.
