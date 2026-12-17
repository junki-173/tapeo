// tapeo --selftest[=clip,emoji,snip,numlock,tasks,evening,trash,winfile,deskdir,tray]: prüft die Helfer gegen die laufende Oberfläche, so wie ein Klick
// im Launcher sie einschaltet, und misst die Wirkung von außen (Seb, 07.12.2026: „es muss auch die Funktionen testen“):
//   clip     an: mit Bordmitteln kopieren → steht in der Markier-Zwischenablage; aus: wird nicht mehr gespiegelt
//   emoji    an: Meta + . ist im Kürzeldienst der Oberfläche eingetragen und zeigt auf einen ausführbaren Befehl; aus: weg
//   snip     wie emoji, mit Meta + Umschalt + S und dem Bildschirmfoto-Werkzeug
//   deskdir  an: ~/<Name> heißt Desktop, alter Name ist eine Verknüpfung, user-dirs.dirs zeigt darauf; aus: alles zurück
//   tray     gibt es einen Infobereich (StatusNotifierWatcher)?
// Was vorher an war, ist danach wieder an. Ausgabe: eine Zeile je Prüfung und am Ende "SELFTEST {json}".
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFile, spawn } = require('node:child_process');
const desk = require('./desktop');

const wait = ms => new Promise(ok => setTimeout(ok, ms));
const sh = (cmd, args, input) => new Promise(ok => {
  try {
    const p = execFile(cmd, args, { timeout: 5000, encoding: 'utf8' }, (e, out, err) => ok({ code: e ? (e.code ?? 1) : 0, out: String(out || ''), err: String(err || '') }));
    if (input !== undefined) { p.stdin.end(input); }
  } catch (e) { ok({ code: 127, out: '', err: e.message }); }
});
const exe = cmd => {
  const first = (String(cmd || '').match(/^"((?:[^"\\]|\\.)*)"|^(\S+)/) || []);
  const p = (first[1] || first[2] || '').replace(/\\(.)/g, '$1');
  if (!p) return false;
  if (p.includes('/')) { try { fs.accessSync(p, fs.constants.X_OK); return true; } catch { return false; } }
  return desk.has(p);
};

// Kürzel drücken: wlroots über wtype, X11 über xdotool. KDE und GNOME nehmen simulierte Tasten so nicht an.
async function press(k) {
  if (desk.wayland() && !desk.kde() && !desk.gnome() && desk.has('wtype')) {
    const a = ['-M', 'logo', ...(k.shift ? ['-M', 'shift'] : []), '-k', k.key, ...(k.shift ? ['-m', 'shift'] : []), '-m', 'logo'];
    return (await sh('wtype', a)).code === 0 ? 'wtype' : null;
  }
  if (!desk.wayland() && desk.has('xdotool')) return (await sh('xdotool', ['key', 'super+' + (k.shift ? 'shift+' : '') + k.key])).code === 0 ? 'xdotool' : null;
  return null;
}

async function run({ only, cfg, base }) {
  const res = { desktop: desk.names(), session: desk.wayland() ? 'wayland' : 'x11', checks: [] };
  // Werkzeugwahl mitprüfen: TAPEO_SNIP_TOOL=spectacle testet Spectacle statt des Werkzeugs der Oberfläche.
  require('./snip').setPref(process.env.TAPEO_SNIP_TOOL || (cfg && cfg.snipTool) || 'native');
  if (process.env.TAPEO_SNIP_TOOL) res.snipTool = process.env.TAPEO_SNIP_TOOL;
  const check = (feature, what, ok, detail) => {
    res.checks.push({ feature, what, ok: !!ok, detail: detail || undefined });
    process.stdout.write(`${ok ? 'ok    ' : 'FEHLER'} ${feature}: ${what}${detail ? ' (' + String(detail).slice(0, 200) + ')' : ''}\n`);
  };
  const skip = (feature, why) => { res.checks.push({ feature, what: 'übersprungen', ok: true, skip: why }); process.stdout.write(`--     ${feature}: übersprungen (${why})\n`); };
  const want = f => !only.length || only.includes(f);

  // ---------- Eine Zwischenablage ----------
  if (want('clip')) {
    const comfort = require('./comfort');
    const mode = comfort.clipMode();
    const { clipboard } = require('electron');
    // Kopieren wie ein fremdes Programm (Strg + C in Firefox setzt nur CLIPBOARD). Kopiert Electron selbst, setzt
    // Chromium unter X11 beide Puffer, das würde das Ausschalten falsch rot machen.
    const x11 = desk.has('xclip') ? 'xclip' : desk.has('xsel') ? 'xsel' : null;
    const copy = async t => {
      if (desk.wayland()) { const r = await sh('wl-copy', [t]); return r.code === 0; }
      if (x11 === 'xclip') return (await sh('xclip', ['-selection', 'clipboard'], t)).code === 0;
      if (x11 === 'xsel') return (await sh('xsel', ['--clipboard', '--input'], t)).code === 0;
      clipboard.writeText(t); return true;
    };
    const primary = async () => {
      if (desk.wayland()) { const r = await sh('wl-paste', ['--primary', '--no-newline']); return r.code === 0 ? r.out : null; }
      if (x11 === 'xclip') { const r = await sh('xclip', ['-o', '-selection', 'primary']); return r.code === 0 ? r.out : ''; }
      if (x11 === 'xsel') { const r = await sh('xsel', ['--primary', '--output']); return r.code === 0 ? r.out : ''; }
      try { return await clipboard.readText('selection'); } catch { return null; }
    };
    if (!['x11', 'wl', 'gnome'].includes(mode)) skip('clip', 'Modus ' + mode);
    else {
      const was = !!cfg.clip;
      const started = await comfort.startClip();
      check('clip', 'einschalten (' + mode + ')', started !== false, comfort.clipInfo().how);
      if (started !== false && mode !== 'gnome') {
        const t1 = 'tapeo-selftest-' + Math.random().toString(36).slice(2);
        await copy(t1); await wait(1500);
        const p1 = await primary();
        check('clip', 'Kopiertes landet auch in der Markier-Zwischenablage', p1 === t1, p1 === null ? 'nicht lesbar' : JSON.stringify(p1));
      } else if (started !== false) {
        const v = (await sh('gsettings', ['get', 'org.gnome.desktop.interface', 'gtk-enable-primary-paste'])).out.trim();
        check('clip', 'Mittelklick-Einfügen abgeschaltet', v === 'false', v);
      }
      await comfort.clipOff();
      if (mode !== 'gnome') {
        const t2 = 'tapeo-selftest-aus-' + Math.random().toString(36).slice(2);
        await copy(t2); await wait(1500);
        const p2 = await primary();
        check('clip', 'nach dem Ausschalten wird nicht mehr gespiegelt', p2 !== t2, JSON.stringify(p2));
      } else {
        const v = (await sh('gsettings', ['get', 'org.gnome.desktop.interface', 'gtk-enable-primary-paste'])).out.trim();
        check('clip', 'Mittelklick-Einfügen wieder an', v === 'true', v);
      }
      if (was) await comfort.startClip();
    }
  }

  // ---------- Kürzel: Emoji und Ausschnitt ----------
  for (const [f, mod, keyName] of [['emoji', require('./emojikey'), 'Meta + .'], ['snip', require('./snip'), 'Meta + Umschalt + S']]) {
    if (!want(f)) continue;
    const m = mod.mode();
    if (m === 'manual') { check(f, keyName + ' kann tapeo hier selbst setzen', false, 'keine Kürzelverwaltung erkannt (' + desk.names() + ')'); continue; }
    const was = !!cfg[f];
    const on = await mod.on();
    check(f, 'einschalten (' + m + ')', on !== false);
    const q = await mod.query();
    check(f, keyName + ' ist im Kürzeldienst eingetragen', q.bound, q.key || q.error || q.backend);
    if (q.cmd && q.cmd !== 'show-screenshot-ui') check(f, 'der Befehl dahinter ist ausführbar', exe(q.cmd), q.cmd);
    // Echter Tastendruck, wo die Oberfläche simulierte Tasten annimmt: startet dann wirklich das Programm?
    if (q.bound && q.cmd && q.cmd !== 'show-screenshot-ui') {
      const k = f === 'emoji' ? { key: 'period' } : { shift: true, key: 's' };
      // Kürzeldienste übernehmen ein frisch gesetztes Kürzel nicht immer im selben Augenblick (kglobalaccel5).
      await wait(1500);
      const pat = f === 'emoji' ? '--emoji' : path.basename((q.cmd.match(/^"([^"]*)"|^(\S+)/) || [])[1] || (q.cmd.match(/^(\S+)/) || [])[1] || '');
      // Engmaschig und lange nachsehen: ein kalter Start (Electron, Spectacle) braucht in CI mehrere Sekunden.
      // Sway meldet jedes ausgelöste Kürzel über seine IPC (Ereignis „binding“): Beweis, dass der Tastendruck
      // bei unserem Befehl ankam, auch wenn das Werkzeug danach mangels Bildschirm gleich wieder endet.
      let fired = '', sub = null;
      if (require('./keybind').backend() === 'sway') {
        try { require('./keybind').swaySock(); sub = spawn('swaymsg', ['-t', 'subscribe', '-m', '["binding"]'], { stdio: ['ignore', 'pipe', 'ignore'] }); sub.stdout.on('data', d => { fired += d; }); await wait(300); } catch {}
      }
      const tail = pat.length > 2 ? pat : q.cmd;
      const viaIpc = () => fired.includes('"change": "run"') && fired.includes(tail) || fired.includes('"change":"run"') && fired.includes(tail);
      // /proc direkt lesen statt pgrep zu starten: so fällt auch ein Werkzeug auf, das nach Millisekunden endet.
      const procHit = () => { try { for (const d of fs.readdirSync('/proc')) { if (!/^\d+$/.test(d) || +d === process.pid) continue; let c = ''; try { c = fs.readFileSync('/proc/' + d + '/cmdline', 'utf8').replace(/\0/g, ' '); } catch { continue; } if (c.includes(pat) && !c.includes('--selftest')) return true; } } catch {} return false; };
      const seenOrIpc = async n => { for (let i = 0; i < n * 5; i++) { await wait(20); if (viaIpc() || procHit()) return true; } return false; };
      let pressed = await press(k), hit = false, tries = 0;
      while (pressed && !hit && tries < 2) { tries++; if (tries > 1) await press(k); hit = await seenOrIpc(100); }
      if (sub) try { sub.kill(); } catch {}
      if (pressed) {
        check(f, keyName + ' gedrückt (' + pressed + ') startet ' + pat, hit, [hit && tries > 1 ? 'erst beim zweiten Druck' : '', viaIpc() ? 'Sway meldet das Kürzel als ausgelöst' : ''].filter(Boolean).join(', '));
        await sh('pkill', ['-f', '--', pat]); await wait(1500); await sh('pkill', ['-f', '--', pat]);
      }
    }
    await mod.off();
    const q2 = await mod.query();
    check(f, 'nach dem Ausschalten ausgetragen', !q2.bound, q2.cmd || '');
    if (was) await mod.on();
  }

  // ---------- Numblock immer an ----------
  if (want('numlock')) {
    const num = require('./numlock'), i = num.info();
    if (!i.can) skip('numlock', i.mode);
    else {
      const was = !!cfg.numlock, before = JSON.stringify((await num.query()).prev);
      const r = await num.on();
      check('numlock', 'einschalten (' + i.mode + ')', r.ok);
      check('numlock', 'Einstellung der Oberfläche steht auf an', (await num.query()).on);
      if (!desk.wayland() && (desk.has('numlockx') || desk.has('xdotool')) && desk.has('xset')) check('numlock', 'Num ist sofort an', await num.lit() === true);
      await num.off();
      const after = JSON.stringify((await num.query()).prev);
      // KDE kennt „nicht gesetzt“ auch als 2 (unverändert lassen)
      if (i.mode !== 'x11' && !was) check('numlock', 'ausschalten stellt den alten Wert zurück', after === before || (i.mode === 'kde' && before === 'null' && after === '"2"'), before + ' → ' + after);
      if (was) await num.on();
    }
  }

  // ---------- Was hängt hier?, Sanfter Abend, Papierkorb, Windows-Programme ----------
  if (want('tasks')) {
    const tasks = require('./tasks');
    if (!tasks.info().can) skip('tasks', 'kein Kürzeldienst');
    else if (cfg.tasks) check('tasks', 'Kürzel ist eingetragen', (await tasks.query()).bound);
    else {
      const ok = await tasks.on(base); const q = await tasks.query();
      check('tasks', 'Strg + Umschalt + Esc ist eingetragen', ok && q.bound, q.cmd || q.error);
      // Xfce belegt das Kürzel ab Werk mit seinem eigenen Taskmanager: der muss es zurückbekommen
      await tasks.off(); const z = await tasks.query(); check('tasks', 'nach dem Ausschalten ausgetragen', !z.bound || !/tasks\.sh/.test(z.cmd || ''), z.cmd || '');
    }
    const p = require('./proc'), a = p.sample(); await new Promise(r => setTimeout(r, 500)); const r = p.rank(p.groups(a, p.sample()));
    check('tasks', 'Prozesse gemessen', r.list.length > 0 && r.mem.total > 0, r.list.length + ' Programme');
  }
  if (want('evening')) {
    const ev = require('./evening'), i = ev.info();
    if (!i.can) skip('evening', 'hier nichts einstellbar');
    else if (cfg.evening) skip('evening', 'ist an, wird nicht angefasst');
    else {
      const gs = () => desk.has('gsettings') ? desk.run('gsettings', ['get', 'org.gnome.desktop.interface', 'color-scheme']) : null;
      const look = async () => JSON.stringify([desk.kde() ? require('./ini').iniGet((() => { try { return require('node:fs').readFileSync(require('node:path').join(process.env.XDG_CONFIG_HOME || require('node:os').homedir() + '/.config', 'kdeglobals'), 'utf8'); } catch { return ''; } })(), 'Colors:Window', 'BackgroundNormal') : await gs()]);
      const before = await look(); await ev.start({ when: '20' }); await ev.setLevel(1); const night = await look(); await ev.off(); const after = await look();
      process.stdout.write('info   evening: ' + JSON.stringify({ parts: i.parts, mode: ev.warmMode(), before, night, after }) + '\n');
      if (i.parts.dark && (desk.kde() || desk.has('gsettings'))) check('evening', 'Programme werden dunkel', night !== before, before + ' → ' + night);
      check('evening', 'ausschalten stellt hell/dunkel zurück', after === before || (desk.kde() && before === '[null]'), after);
    }
  }
  if (want('trash')) {
    const trash = require('./trash');
    if (!trash.info().can) skip('trash', trash.mode());
    else { const was = await trash.query(); check('trash', 'umschalten (' + trash.mode() + ')', await trash.set(!was)); check('trash', 'zurück', await trash.set(was)); }
  }
  if (want('winfile')) {
    const wf = require('./winfile');
    if (cfg.winfile) check('winfile', 'Standard für .exe und .msi', wf.active());
    else { check('winfile', 'Standard für .exe und .msi', wf.on(base)); wf.off(base); check('winfile', 'ausschalten gibt die Dateitypen zurück', !wf.active()); }
  }

  // ---------- Ordner „Desktop“ ----------
  if (want('deskdir')) {
    const deskdir = require('./deskdir');
    const i = deskdir.info(base);
    if (!i.show || i.on) skip('deskdir', i.on ? 'schon an' : 'Ordner heißt schon Desktop');
    else if (!i.can) check('deskdir', 'umbenennen möglich', false, i.why);
    else {
      const old = deskdir.current();
      const r = deskdir.on(base);
      const home = process.env.TAPEO_TEST_HOME || os.homedir();
      const real = path.join(home, 'Desktop');
      let isDir = false, link = null; try { isDir = fs.lstatSync(real).isDirectory(); } catch {}
      try { link = fs.readlinkSync(old); } catch {}
      check('deskdir', 'einschalten', r && r.ok, r && r.msg);
      check('deskdir', '~/Desktop ist ein echter Ordner', isDir);
      check('deskdir', `alter Name ${path.basename(old)} zeigt auf Desktop`, link && path.resolve(path.dirname(old), link) === real, link);
      check('deskdir', 'XDG_DESKTOP_DIR zeigt auf Desktop', deskdir.current() === real, deskdir.current());
      const r2 = deskdir.off(base);
      let back = false; try { back = fs.lstatSync(old).isDirectory() && !fs.existsSync(real); } catch {}
      check('deskdir', 'ausschalten stellt alles zurück', r2 && r2.ok && back && deskdir.current() === old, deskdir.current());
    }
  }

  // ---------- Infobereich ----------
  // Infobereich ist eine Eigenschaft der Umgebung (Leiste läuft oder nicht), kein Fehler von tapeo: nur melden.
  if (want('tray')) { const t = await desk.trayOk(); res.tray = t; process.stdout.write(`info   tray: ${t ? 'Infobereich vorhanden' : 'kein Infobereich, tapeo endet mit dem Fenster'}\n`); }

  res.ok = res.checks.every(c => c.ok);
  return res;
}

module.exports = { run };
