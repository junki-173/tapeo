// Emoji mit der Auswahl des Systems, aber direkt eingefügt (Seb, 23.11.2026: „das originale Emoji-Board von
// Plasma verwenden, nur dass die Funktionsweise angepasst wird … es soll sich nicht anders anfühlen“).
//
// Meta + . startet ein kleines Skript (emoji.sh): es sagt dem laufenden tapeo „Begin“ (Zwischenablage merken),
// startet die originale Auswahl (plasma-emojier), die beim Auswählen kopiert und sich schließt, und sagt dann
// „Paste“. tapeo prüft, ob jetzt ein neues Emoji in der Zwischenablage liegt, drückt Strg + V im vorher aktiven
// Fenster (Desktop-Portal, inject.js) und legt die alte Zwischenablage zurück. Läuft tapeo nicht, bleibt es beim
// Kopieren wie gewohnt. D-Bus-Name app.tapaint.Tapeo, Objekt /tapeo.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const clip = require('./clip');
const { Bus } = require('./dbus');
const { log } = require('./log');

const NAME = 'app.tapaint.Tapeo';
const IFACE = 'app.tapaint.Tapeo';
const XML = `<!DOCTYPE node PUBLIC "-//freedesktop//DTD D-BUS Object Introspection 1.0//EN" "http://www.freedesktop.org/standards/dbus/1.0/introspect.dtd">
<node><interface name="${IFACE}"><method name="Show"/><method name="Tasks"/><method name="Prev"><arg name="id" type="s" direction="in"/></method><method name="Begin"/><method name="Paste"/></interface>
<interface name="org.freedesktop.DBus.Introspectable"><method name="Introspect"><arg name="xml" type="s" direction="out"/></method></interface>
<interface name="org.freedesktop.DBus.Peer"><method name="Ping"/></interface></node>`;
const EMOJI = /\p{Extended_Pictographic}|\p{Regional_Indicator}|[\u{1F3FB}-\u{1F3FF}]/u;
const isEmoji = t => !!t && t.length <= 40 && !/\s/.test(t) && EMOJI.test(t);

const dataHome = () => process.env.TAPEO_TEST_DATA || process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
const scriptPath = () => path.join(dataHome(), 'tapeo', 'emoji.sh');
// Das Skript, das das Kürzel startet: das laufende tapeo zeigt sein Emoji-Fenster (sofort, kein Programmstart).
// Läuft tapeo nicht, startet es das Emoji-Fenster als eigenen kurzen Prozess (fallback = Befehl als Liste).
function writeScript(fallback) {
  const f = scriptPath();
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const q = s => "'" + String(s).replace(/'/g, "'\\''") + "'";
  fs.writeFileSync(f, `#!/bin/sh
# Von tapeo angelegt: Emoji-Fenster von tapeo zeigen (Meta + .).
D=${NAME}
gdbus call --session --dest "$D" --object-path /tapeo --method "$D.Show" >/dev/null 2>&1 && exit 0
dbus-send --session --print-reply --dest="$D" /tapeo "$D.Show" >/dev/null 2>&1 && exit 0
exec ${fallback.map(q).join(' ')}
`, { mode: 0o755 });
  fs.chmodSync(f, 0o755);
  return f;
}

// Die Plasma-Auswahl schließen (alter Weg über Begin/Paste, falls noch ein altes emoji.sh läuft).
const closePicker = () => new Promise(ok => require('node:child_process').execFile('pkill', ['-x', 'plasma-emojier'], { timeout: 2000 }, () => ok()));

let served = null;
// Fenster, die über D-Bus aufgehen (Emoji: Show/Prev, Aufgaben: Tasks); jeder Helfer trägt seins ein.
const hooks = {};
const hook = (name, fn) => { hooks[name] = fn; };
async function serve(base, onShow, onPrev) {
  if (onShow) hooks.Show = onShow;
  if (onPrev) hooks.Prev = onPrev;
  if (served) return served;
  served = (async () => {
    const inject = require('./inject');
    const bus = await Bus.connect();
    const [r] = await bus.requestName(NAME);
    if (r !== 1 && r !== 4) { log('Emoji: D-Bus-Name belegt (' + r + ')'); bus.close(); served = null; return false; }
    let before = null, busy = false, round = 0;
    // Die Plasma-Auswahl bleibt nach dem Klick offen (sie meldet nur „kopiert“), das Skript sagt „Paste“ also erst,
    // wenn man sie selbst schließt (Seb, 25.11.2026). Darum beobachtet tapeo die Zwischenablage, solange sie offen
    // ist: kommt ein neues Emoji, schließt tapeo die Auswahl, das vorige Fenster bekommt den Fokus zurück, und
    // tapeo fügt ein.
    const watch = async r => {
      const t0 = Date.now();
      while (r === round && Date.now() - t0 < 180000) {
        await new Promise(ok => setTimeout(ok, 150));
        if (r !== round || busy || !before) return;
        const now = await clip.read();
        if (!isEmoji(now) || now === before.text) continue;
        busy = true; round++;
        try {
          await closePicker();
          await new Promise(ok => setTimeout(ok, 300));
          const how = await inject.insert(now, base, { prev: before });
          log('Emoji eingefügt über', how);
        } finally { busy = false; before = null; }
        return;
      }
    };
    bus.on('call', async m => {
      try {
        if (m.iface === 'org.freedesktop.DBus.Introspectable' && m.member === 'Introspect') return bus.reply(m, 's', [XML]);
        if (m.iface === 'org.freedesktop.DBus.Peer' && m.member === 'Ping') return bus.reply(m, '', []);
        if (m.path !== '/tapeo') return bus.replyError(m, 'org.freedesktop.DBus.Error.UnknownObject', m.path);
        if (m.member === 'Show') {
          bus.reply(m, '', []);
          if (hooks.Show) hooks.Show(); else log('Emoji: Show ohne Fenster');
          return;
        }
        if (m.member === 'Tasks') {
          if (!hooks.Tasks) return bus.replyError(m, 'org.freedesktop.DBus.Error.Failed', 'aus');
          bus.reply(m, '', []); hooks.Tasks(); return;
        }
        if (m.member === 'Prev') {
          bus.reply(m, '', []);
          if (hooks.Prev && typeof m.body[0] === 'string') hooks.Prev(m.body[0]);
          return;
        }
        if (m.member === 'Begin') {
          before = await inject.snapshot();
          log('Emoji: Auswahl geöffnet');
          bus.reply(m, '', []);
          watch(++round);
          return;
        }
        if (m.member === 'Paste') {
          bus.reply(m, '', []);
          // Die Auswahl wurde ohne Wahl geschlossen, oder das Beobachten hat schon eingefügt.
          if (busy || !before) return; busy = true; round++;
          try {
            // Die Plasma-Auswahl legt das Emoji kurz nach dem Schließen in die Zwischenablage: bis zu 1 s darauf warten.
            let now = '';
            for (let i = 0; i < 10; i++) { now = await clip.read(); if (isEmoji(now) && !(before && before.text === now)) break; await new Promise(r => setTimeout(r, 100)); }
            if (!isEmoji(now) || (before && before.text === now)) { log('Emoji: nichts Neues gewählt (Zwischenablage über ' + clip.way() + ': ' + JSON.stringify(now.slice(0, 20)) + ')'); return; }
            const how = await inject.insert(now, base, { prev: before });
            log('Emoji eingefügt über', how);
          } finally { busy = false; before = null; }
          return;
        }
        bus.replyError(m, 'org.freedesktop.DBus.Error.UnknownMethod', m.member || '');
      } catch (e) { log('Emoji (D-Bus):', e.message); }
    });
    bus.on('close', () => { served = null; });
    log('Emoji: bereit über D-Bus');
    return true;
  })().catch(e => { log('Emoji: D-Bus-Dienst:', e.message); served = null; return false; });
  return served;
}

module.exports = { serve, hook, writeScript, scriptPath, isEmoji, NAME };
