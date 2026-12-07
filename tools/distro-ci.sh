#!/bin/sh
# Läuft im Container einer Distribution (Workflow distros.yml): installiert das passende Paket und Xvfb, legt einen
# normalen Nutzer an und prüft Paket und AppImage mit test/distro.mjs. Ergebnis: Zeilen "RESULT {json}" im Protokoll.
#   sh tools/distro-ci.sh <deb|rpm-dnf|rpm-zypper|pacman> <Name> <Ordner mit den Paketen>
set -u
fam="$1"; name="$2"; pkg="$(cd "$3" && pwd)"
export DEBIAN_FRONTEND=noninteractive
case "$fam" in
  deb)
    apt-get update -qq
    apt-get install -y -qq "$pkg/tapeo-amd64.deb" xvfb dbus passwd util-linux >/dev/null || exit 2 ;;
  rpm-dnf)
    # AlmaLinux/RHEL 10 haben kein Xvfb mehr: dort ohne Bildschirm (--ozone-platform=headless).
    dnf install -y -q xorg-x11-server-Xvfb >/dev/null 2>&1 || echo "kein Xvfb, starte headless"
    dnf install -y -q "$pkg/tapeo-x86_64.rpm" dbus-daemon shadow-utils util-linux || exit 2 ;;
  rpm-zypper)
    zypper -n -q install --allow-unsigned-rpm "$pkg/tapeo-x86_64.rpm" xorg-x11-server-Xvfb dbus-1 shadow util-linux || exit 2 ;;
  pacman)
    pacman -Syu --noconfirm --needed xorg-server-xvfb dbus >/dev/null || exit 2
    pacman -U --noconfirm "$pkg/tapeo-x86_64.pacman" || exit 2 ;;
esac

bin=/opt/Tapeo/tapeo
[ -x "$bin" ] || { echo "RESULT {\"name\":\"$name\",\"ok\":false,\"notes\":[\"$bin fehlt nach der Installation\"]}"; exit 1; }
ls -la /opt/Tapeo/chrome-sandbox
id tester >/dev/null 2>&1 || useradd -m tester
cp test/distro.mjs /tmp/distro.mjs && chmod 644 /tmp/distro.mjs
cp "$pkg/tapeo-x86_64.AppImage" /tmp/tapeo.AppImage && chmod 755 /tmp/tapeo.AppImage
if command -v Xvfb >/dev/null; then Xvfb :99 -screen 0 1280x800x24 >/dev/null 2>&1 & sleep 2; display=DISPLAY=:99
else display=DISTRO_FLAGS=--ozone-platform=headless; fi
dbus=""; command -v dbus-run-session >/dev/null && dbus="dbus-run-session --"
cd /tmp
rc=0
# Paket: so, wie es nach dem Installieren im Startmenü startet.
runuser -u tester -- env $display HOME=/home/tester $dbus env ELECTRON_RUN_AS_NODE=1 "$bin" /tmp/distro.mjs /usr/bin/tapeo "$name · Paket" || rc=1
# AppImage: ohne FUSE im Container wie auf Systemen ohne libfuse2.
runuser -u tester -- env $display HOME=/home/tester APPIMAGE_EXTRACT_AND_RUN=1 $dbus env ELECTRON_RUN_AS_NODE=1 "$bin" /tmp/distro.mjs /tmp/tapeo.AppImage "$name · AppImage" || rc=1
exit $rc
