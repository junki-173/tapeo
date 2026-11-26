#!/bin/sh
# Erzeugt PKGBUILD und .SRCINFO für das AUR-Paket tapeo-bin aus dem Stand auf tapaint.app.
# Aufruf: sh tapeo/tools/aur.sh <zielordner>   (braucht curl; Version und Prüfsumme kommen aus /download/info)
set -eu
out="${1:-.}"
here="$(cd "$(dirname "$0")/.." && pwd)"
info="$(curl -fsS 'https://tapaint.app/download/info?app=tapeo-pacman')"
ver="$(printf '%s' "$info" | sed -n 's/.*"version":"\([0-9.]*\)".*/\1/p')"
sum="$(printf '%s' "$info" | sed -n 's/.*"sha256":"\([0-9a-f]\{64\}\)".*/\1/p')"
[ -n "$ver" ] && [ -n "$sum" ] || { echo "Keine Fassung gefunden: $info" >&2; exit 1; }
mkdir -p "$out"
sed -e "s/@VERSION@/$ver/" -e "s/@SHA256@/$sum/" "$here/packaging/aur/PKGBUILD.in" > "$out/PKGBUILD"
cat > "$out/.SRCINFO" <<EOT
pkgbase = tapeo-bin
	pkgdesc = Microsoft 365 web apps as desktop apps (unofficial, not affiliated with Microsoft)
	pkgver = $ver
	pkgrel = 1
	url = https://tapaint.app/tapeo
	arch = x86_64
	license = MIT
	depends = gtk3
	depends = nss
	depends = libnotify
	depends = libxss
	depends = libxtst
	depends = xdg-utils
	depends = at-spi2-core
	depends = util-linux-libs
	depends = alsa-lib
	optdepends = wl-clipboard: eine Zwischenablage unter Wayland
	optdepends = xdotool: Emoji einfügen unter X11
	optdepends = wtype: Emoji einfügen unter wlroots
	provides = tapeo
	conflicts = tapeo
	noextract = tapeo-$ver.pkg.tar
	options = !strip
	source = tapeo-$ver.pkg.tar::https://tapaint.app/download/tapeo-x86_64.pacman
	sha256sums = $sum

pkgname = tapeo-bin
EOT
echo "PKGBUILD und .SRCINFO für tapeo-bin $ver in $out"
