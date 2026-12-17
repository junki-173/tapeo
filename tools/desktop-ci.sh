#!/bin/sh
# Läuft im Container (Workflow distros.yml, Job „desktop“): installiert tapeo als Paket und eine Oberfläche, startet
# sie ohne Bildschirm als normaler Nutzer mit eigener D-Bus-Sitzung und lässt `tapeo --selftest` darin laufen.
#   sh tools/desktop-ci.sh <sitzung> <Ordner mit den Paketen>
# Sitzungen: plasma6-arch plasma6-fedora plasma5-kubuntu gnome-ubuntu cinnamon-mint xfce-debian mate-ubuntu sway-arch
set -u
s="$1"; pkg="$(cd "$2" && pwd)"
export DEBIAN_FRONTEND=noninteractive
apt() { apt-get update -qq && apt-get install -y -qq --no-install-recommends "$pkg/tapeo-amd64.deb" xauth dbus dbus-x11 passwd util-linux procps xdg-user-dirs "$@" >/dev/null; }
case "$s" in
  plasma6-arch|sway-arch)
    pacman -Syu --noconfirm --needed >/dev/null
    pacman -U --noconfirm "$pkg/tapeo-x86_64.pacman" >/dev/null || exit 2
    if [ "$s" = sway-arch ]; then extra="sway wtype wl-clipboard flameshot xdg-desktop-portal xdg-desktop-portal-wlr grim"; else extra="kwin kglobalacceld spectacle wl-clipboard plasma-desktop plasma-workspace xorg-xwayland"; fi
    pacman -S --noconfirm --needed dbus procps-ng xdg-user-dirs $extra >/dev/null || exit 2 ;;
  plasma6-fedora)
    dnf install -y -q "$pkg/tapeo-x86_64.rpm" kwin-wayland kglobalacceld spectacle wl-clipboard plasma-workspace dbus-daemon procps-ng shadow-utils util-linux xdg-user-dirs || exit 2 ;;
  plasma5-kubuntu) apt kwin-x11 libkf5globalaccel-bin kde-spectacle xvfb xdotool x11-xserver-utils xclip || exit 2 ;;
  gnome-ubuntu)    apt libglib2.0-bin mutter gnome-shell-common gnome-settings-daemon-common gsettings-desktop-schemas dconf-cli wl-clipboard || exit 2 ;;
  cinnamon-mint)   apt libglib2.0-bin cinnamon xvfb xdotool x11-xserver-utils xclip gnome-screenshot || exit 2 ;;
  xfce-debian)     apt xfwm4 xfce4-settings xfconf xfce4-screenshooter kde-spectacle xvfb xdotool x11-xserver-utils xclip || exit 2 ;;  # Spectacle: Werkzeugwahl mitprüfen
  mate-ubuntu)     apt libglib2.0-bin marco mate-settings-daemon mate-control-center xvfb xdotool x11-xserver-utils xclip flameshot || exit 2 ;;
  *) echo "unbekannte Sitzung $s"; exit 2 ;;
esac

# KWin und Sway tragen Datei-Rechte (cap_sys_nice), die Docker nicht zulässt („Operation not permitted“):
# eine Kopie ohne diese Rechte liegt vorn im PATH.
for b in kwin_wayland sway; do [ -x /usr/bin/$b ] && cp /usr/bin/$b /usr/local/bin/$b; done
id tester >/dev/null 2>&1 || useradd -m tester
H=/home/tester; R=/tmp/rt-tester
mkdir -p $R $H/Schreibtisch $H/.config && chmod 700 $R && chown -R tester $R $H
printf 'XDG_DESKTOP_DIR="$HOME/Schreibtisch"\n' > $H/.config/user-dirs.dirs && chown tester $H/.config/user-dirs.dirs

# Sitzungsskript: Oberfläche starten, warten, Selbsttest
cat > /tmp/session.sh <<'EOF'
#!/bin/sh
s="$1"
case "$s" in
  plasma6-*) export XDG_CURRENT_DESKTOP=KDE KDE_SESSION_VERSION=6 XDG_SESSION_TYPE=wayland
             kwin_wayland --virtual --xwayland --no-lockscreen --width 1280 --height 800 --socket wayland-9 >/tmp/de.log 2>&1 &
             sleep 8; export WAYLAND_DISPLAY=wayland-9 ;;
  plasma5-*) export XDG_CURRENT_DESKTOP=KDE KDE_SESSION_VERSION=5 XDG_SESSION_TYPE=x11 DISPLAY=:99
             Xvfb :99 -screen 0 1280x800x24 >/dev/null 2>&1 & sleep 2; kwin_x11 >/tmp/de.log 2>&1 & kglobalaccel5 >>/tmp/de.log 2>&1 & sleep 5 ;;
  gnome-*)   export XDG_CURRENT_DESKTOP=ubuntu:GNOME XDG_SESSION_TYPE=wayland
             mutter --headless --wayland --virtual-monitor 1280x800 --no-x11 >/tmp/de.log 2>&1 & sleep 6
             export WAYLAND_DISPLAY=$(ls $XDG_RUNTIME_DIR | grep -m1 '^wayland-[0-9]*$') ;;
  cinnamon-*) export XDG_CURRENT_DESKTOP=X-Cinnamon XDG_SESSION_TYPE=x11 DISPLAY=:99
             Xvfb :99 -screen 0 1280x800x24 >/dev/null 2>&1 & sleep 2; cinnamon --replace >/tmp/de.log 2>&1 & sleep 10 ;;
  xfce-*)    export XDG_CURRENT_DESKTOP=XFCE XDG_SESSION_TYPE=x11 DISPLAY=:99
             Xvfb :99 -screen 0 1280x800x24 >/dev/null 2>&1 & sleep 2; xfwm4 >/tmp/de.log 2>&1 & xfsettingsd >>/tmp/de.log 2>&1 & sleep 5 ;;
  mate-*)    export XDG_CURRENT_DESKTOP=MATE XDG_SESSION_TYPE=x11 DISPLAY=:99
             Xvfb :99 -screen 0 1280x800x24 >/dev/null 2>&1 & sleep 2; marco >/tmp/de.log 2>&1 & /usr/libexec/mate-settings-daemon >>/tmp/de.log 2>&1 & sleep 5 ;;
  sway-*)    export XDG_CURRENT_DESKTOP=sway XDG_SESSION_TYPE=wayland WLR_BACKENDS=headless WLR_LIBINPUT_NO_DEVICES=1 WLR_RENDERER=pixman
             printf 'output HEADLESS-1 resolution 1280x800\n' > /tmp/sway.conf; sway -c /tmp/sway.conf >/tmp/de.log 2>&1 & sleep 4
             export WAYLAND_DISPLAY=$(ls $XDG_RUNTIME_DIR | grep -m1 '^wayland-[0-9]*$') ;;
esac
/opt/Tapeo/tapeo --diag 2>/dev/null | tr -d '\n' | sed 's/^/DIAG /'; echo
/opt/Tapeo/tapeo --selftest 2>/dev/null; rc=$?
# Werkzeugwahl „Spectacle“ (tapeo-Empfehlung) zusätzlich prüfen, wo Spectacle installiert ist und nicht ohnehin KDE läuft
case "$1" in plasma*) ;; *) if command -v spectacle >/dev/null; then
  echo "--- Ausschnitt mit Spectacle"; TAPEO_SNIP_TOOL=spectacle /opt/Tapeo/tapeo --selftest=snip 2>/dev/null || rc=1; fi ;; esac
echo "--- Oberfläche (Ende des Protokolls)"; tail -15 /tmp/de.log
echo "--- tapeo (Ende des Protokolls)"; tail -20 $HOME/.config/tapeo/tapeo.log 2>/dev/null
exit $rc
EOF
chmod 755 /tmp/session.sh
cd /tmp
exec runuser -u tester -- env HOME=$H XDG_RUNTIME_DIR=$R XDG_DATA_DIRS=/usr/local/share:/usr/share PATH=/usr/local/bin:/usr/bin:/bin:/usr/sbin \
  dbus-run-session -- /tmp/session.sh "$s"
