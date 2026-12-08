// Handy (Seb, 07.12.2026: „Datei-Transfer PC ↔ Handy, viele Verbindungsoptionen, die auch funktionieren – anders als
// KDE Connect, der die Geräte einfach nicht findet ohne Fehlerausgabe“; „ohne Debug-Modus, natives Android + Linux“).
// Erster Schritt: Quick Share (in jedem Android ab 6 eingebaut, auf Samsung „Quick Share“) über das WLAN.
//   Empfangen: tapeo ist im Netz als Gerät sichtbar; das Handy teilt → tapeo fragt nach (PIN wie auf dem Handy) → Downloads.
//   Senden:    Datei wählen oder `tapeo --send <dateien>` (auch aus dem Dateimanager) → Handy suchen (Bluetooth weckt es) → senden.
// Alles, was schiefgehen kann, wird benannt: Firewall, kein WLAN, kein Bluetooth, Handy fragt nicht an.
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { BrowserWindow, ipcMain, shell, clipboard, dialog } = require('electron');
const { log } = require('./log');
const { t: tr } = require('./i18n');
const { Receiver } = require('./quickshare/receiver');
const { Mdns, v4 } = require('./quickshare/mdns');
const { parseEndpointInfo, DEVICE } = require('./quickshare/conn');
const { send } = require('./quickshare/sender');
const firewall = require('./quickshare/firewall');
const ble = require('./quickshare/ble');

const PORT = 47622; // fest, damit eine Firewall-Regel dauerhaft passt
let rx = null, base = null, onChange = () => {}, lastQuery = null, lastErr = null, fw = null, bt = null;
const hist = [];
const note = (h) => { hist.unshift({ at: Date.now(), ...h }); hist.length = Math.min(hist.length, 8); onChange(); };

function deviceName() {
  try { const p = execFileSync('hostnamectl', ['--pretty'], { encoding: 'utf8', timeout: 2000 }).trim(); if (p) return p; } catch {}
  return os.hostname();
}
function downloads() {
  try { const d = execFileSync('xdg-user-dir', ['DOWNLOAD'], { encoding: 'utf8', timeout: 2000 }).trim(); if (d && d !== os.homedir()) return d; } catch {}
  return path.join(os.homedir(), 'Downloads');
}

async function start(opts) {
  base = opts.base; onChange = opts.onChange || onChange;
  if (rx) return status();
  rx = new Receiver({ name: opts.name || deviceName(), dir: opts.dir || downloads(), log, port: PORT });
  try { await rx.start(); }
  catch (e) {
    if (e.code === 'EADDRINUSE') { log('Quick Share: Port', PORT, 'belegt, nehme einen freien'); rx = new Receiver({ name: opts.name || deviceName(), dir: opts.dir || downloads(), log, port: 0 }); await rx.start(); }
    else { lastErr = e.message; rx = null; log('Quick Share: Start fehlgeschlagen:', e.message); onChange(); return status(); }
  }
  rx.mdns.on('queried', a => { lastQuery = { at: Date.now(), from: a }; onChange(); });
  rx.on('request', r => incoming(r));
  rx.on('failed', f => { note({ dir: 'in', ok: false, from: f.from, why: f.why }); win && win.update({ stage: 'failed', why: f.why }); });
  refreshChecks();
  onChange();
  return status();
}
function stop() { if (rx) { rx.stop(); rx = null; } onChange(); }
async function refreshChecks() {
  try { fw = await firewall.state(rx ? rx.port : PORT); } catch (e) { fw = { kind: null, error: e.message }; }
  try { bt = await ble.state(); } catch { bt = null; }
  onChange();
}

function status() {
  // ufw-Regeln sind ohne root nicht lesbar: offen, wenn tapeo selbst geöffnet hat oder ein Handy schon durchkam
  if (fw && fw.kind === 'ufw' && fw.active && fw.open !== true && ((base && fwOpenedByUs()) || lastQuery)) fw = { ...fw, open: true };
  return {
    on: !!rx, name: rx ? rx.name : deviceName(), port: rx ? rx.port : PORT, dir: rx ? rx.dir : downloads(),
    ips: v4().map(i => i.address), firewall: fw, bluetooth: bt, lastQuery, error: lastErr, history: hist,
    fwCmd: fw && fw.kind ? firewall.cmds(fw.kind, rx ? rx.port : PORT).join(' && ') : null,
  };
}

// ---------- Fenster (eingehend und senden teilen sich eine Seite)
let win = null;
function openWin(mode, init) {
  if (win && !win.w.isDestroyed()) { win.w.close(); }
  const w = new BrowserWindow({ width: 440, height: mode === 'send' ? 520 : 460, useContentSize: true, title: 'Tapeo', autoHideMenuBar: true, show: false,
    minimizable: false, maximizable: false, alwaysOnTop: mode === 'in', backgroundColor: '#f3f3f4',
    webPreferences: { contextIsolation: true, sandbox: true, preload: path.join(__dirname, 'phone', 'preload.js') } });
  w.on('page-title-updated', e => e.preventDefault());
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  w.webContents.on('will-navigate', e => e.preventDefault());
  try { require('./systheme').apply(w); } catch {}
  let st = { mode, ...init };
  const me = { w, update: s => { st = { ...st, ...s }; if (!w.isDestroyed()) w.webContents.send('phone-state', st); }, state: () => st, handlers: {} };
  w.webContents.on('did-finish-load', () => me.update({}));
  w.once('ready-to-show', () => { w.show(); w.focus(); });
  w.on('closed', () => { if (me.handlers.close) me.handlers.close(); if (win === me) win = null; });
  w.loadFile(path.join(__dirname, 'phone', 'phone.html'));
  win = me;
  return me;
}
ipcMain.on('phone', (e, what, arg) => {
  if (!win || e.sender !== win.w.webContents) return;
  const h = win.handlers[what]; if (h) h(arg);
});

function incoming(r) {
  const w = openWin('in', { stage: 'ask', from: r.from, device: r.device, pin: r.pin, files: r.files, texts: r.texts, wifi: r.wifi, dir: rx.dir });
  let decided = false;
  w.handlers.accept = () => { decided = true; r.accept(); w.update({ stage: 'transfer', got: 0, total: r.files.reduce((a, f) => a + f.size, 0) }); };
  w.handlers.reject = () => { decided = true; r.reject(); w.w.close(); };
  w.handlers.close = () => { if (!decided) r.reject(); };
  w.handlers.folder = () => { shell.openPath(rx.dir); w.w.close(); };
  w.handlers.open = p => { if (typeof p === 'string' && p.startsWith(rx.dir)) shell.openPath(p); };
  w.handlers.url = u => { if (/^https?:\/\//i.test(String(u))) shell.openExternal(u); w.w.close(); };
  w.handlers.copy = t => { clipboard.writeText(String(t)); };
  w.handlers.ok = () => w.w.close();
  const onP = p => { if (p.id === r.id) w.update({ got: p.got, total: p.total }); };
  const onDone = d => {
    if (d.id !== r.id) return;
    note({ dir: 'in', ok: true, from: r.from, n: d.files.length + (r.texts.length || 0) });
    w.update({ stage: 'done', saved: d.files });
  };
  const onText = x => {
    if (x.id !== r.id) return;
    if (x.kind !== 'url') clipboard.writeText(x.kind === 'wifi' ? x.text : x.text);
    w.update({ stage: 'done', text: x.text, kind: x.kind, ssid: x.ssid });
  };
  rx.on('progress', onP); rx.on('done', onDone); rx.on('text', onText);
  // Test: TAPEO_TEST_PHONE=accept|reject entscheidet nach dem Anzeigen selbst (test/phone-e2e.mjs)
  if (process.env.TAPEO_TEST_PHONE) w.w.webContents.once('did-finish-load', () => setTimeout(() => w.handlers[process.env.TAPEO_TEST_PHONE](), 300));
  const off = () => { rx && rx.off('progress', onP); rx && rx.off('done', onDone); rx && rx.off('text', onText); };
  const prevClose = w.handlers.close; w.handlers.close = () => { prevClose(); off(); };
}

// Senden: Geräte suchen (mDNS, Bluetooth weckt das Handy), Auswahl, senden
async function sendUi(what) {
  const files = (what.files || []).filter(f => { try { return fs.statSync(f).isFile(); } catch { return false; } });
  if (!files.length && !what.url && !what.text) {
    const r = await dialog.showOpenDialog({ title: tr('Was ans Handy senden?'), properties: ['openFile', 'multiSelections'] });
    if (r.canceled || !r.filePaths.length) return;
    files.push(...r.filePaths);
  }
  const label = files.length ? files.map(f => path.basename(f)) : [what.url || what.text];
  const w = openWin('send', { stage: 'search', items: label, devices: [], bt: null });
  const m = rx ? rx.mdns : new Mdns(log);
  const found = new Map();
  const stopBrowse = await m.browse(d => {
    const n = (d.txt && d.txt.n) || ''; const ep = parseEndpointInfo(Buffer.from(n.replace(/-/g, '+').replace(/_/g, '/'), 'base64'));
    if (rx && d.port === rx.port && v4().some(i => i.address === d.address)) return; // das sind wir selbst
    const key = d.address + ':' + d.port;
    found.set(key, { key, address: d.address, port: d.port, name: ep.name || tr('Unbekanntes Gerät'), type: DEVICE[ep.type] || DEVICE[0], samsung: ep.vendor === 1 });
    log('Quick Share: gefunden', ep.name, d.address + ':' + d.port);
    w.update({ devices: [...found.values()] });
    if (process.env.TAPEO_TEST_PHONE === 'pick' && found.size === 1) setTimeout(() => w.handlers.pick(key), 200);
  }).catch(e => { log('Quick Share Suche:', e.message); w.update({ stage: 'failed', why: e.message }); return () => {}; });
  // Bluetooth weckt Android-Handys, die sonst im WLAN unsichtbar bleiben
  let wake = null;
  const b = await ble.state().catch(() => null);
  if (b && b.adapter && b.powered) { wake = ble.wake(log); wake.ok.then(ok => w.update({ bt: ok ? 'on' : 'failed' })); } else w.update({ bt: !b || !b.tool ? 'none' : !b.adapter ? 'noadapter' : 'off' });
  const hint = setTimeout(() => { if (!found.size) w.update({ slow: true }); }, 8000);
  const cleanup = () => { clearTimeout(hint); try { stopBrowse(); } catch {} if (wake) wake.stop(); if (!rx) m.close(); };
  w.handlers.close = cleanup;
  w.handlers.pick = async key => {
    const d = found.get(key); if (!d) return;
    cleanup();
    w.update({ stage: 'connect', target: d.name });
    const r = await send(d, files.length ? { files } : what, { name: rx ? rx.name : deviceName(), log, onEvent: e => {
      if (e.type === 'pin') w.update({ stage: 'waiting', pin: e.pin });
      if (e.type === 'accepted') w.update({ stage: 'transfer', got: 0 });
      if (e.type === 'progress') w.update({ got: e.sent, total: e.total });
    } });
    note({ dir: 'out', ok: r.ok, to: d.name, why: r.why });
    w.update(r.ok ? { stage: 'sent' } : { stage: 'failed', why: tr(r.why || '') });
  };
  w.handlers.ok = () => w.w.close();
  w.handlers.retry = () => { cleanup(); sendUi({ files, url: what.url, text: what.text }); };
}

async function openFirewall() {
  const st = fw || await firewall.state(rx ? rx.port : PORT);
  if (!st.kind || !st.active) return { ok: true, msg: tr('Keine aktive Firewall gefunden, es ist nichts zu öffnen.') };
  const r = await firewall.open(st.kind, rx ? rx.port : PORT, log);
  if (r.ok && base) { try { fs.writeFileSync(path.join(base, 'phone-firewall'), st.kind + ' ' + (rx ? rx.port : PORT) + '\n'); } catch {} }
  await refreshChecks();
  return r.ok ? { ok: true, msg: tr('Firewall ist offen für Quick Share (mDNS und Port {0}).', rx ? rx.port : PORT) } : { ok: false, msg: r.cancelled ? tr('Abgebrochen.') : tr('Ging nicht: {0}', r.msg) };
}
const fwOpenedByUs = () => { try { return fs.readFileSync(path.join(base, 'phone-firewall'), 'utf8').trim(); } catch { return null; } };

module.exports = { start, stop, status, sendUi, openFirewall, refreshChecks, fwOpenedByUs, downloads, deviceName, PORT };

// „Ans Handy senden“ im Rechtsklick des Dateimanagers: Dolphin (Servicemenü), Nautilus (Skript), Nemo (Aktion),
// Thunar/Caja/PCManFM bekommen es über den Starter mit MimeType=*, der in „Öffnen mit“ auftaucht.
function fileMenu(on) {
  const integrate = require('./integrate');
  const cmd = integrate.command(), q = s => (/[\s"'\\$`]/.test(s) ? '"' + s.replace(/(["\\$`])/g, '\\$1') + '"' : s);
  const execLine = [...cmd, '--send'].map(q).join(' ') + ' %F';
  const data = process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
  const label = tr('Mit tapeo ans Handy senden');
  const files = {
    [path.join(data, 'kio', 'servicemenus', 'tapeo-send.desktop')]: { mode: 0o755, text: `[Desktop Entry]\nType=Service\nMimeType=application/octet-stream;all/allfiles;\nX-KDE-ServiceTypes=KonqPopupMenu/Plugin\nActions=send\nX-Tapeo=1\n\n[Desktop Action send]\nName=${label}\nIcon=smartphone\nExec=${execLine}\n` },
    [path.join(data, 'nemo', 'actions', 'tapeo-send.nemo_action')]: { mode: 0o644, text: `[Nemo Action]\nName=${label}\nComment=${label}\nExec=${[...cmd, '--send'].map(q).join(' ')} %F\nIcon-Name=smartphone\nSelection=notnone\nExtensions=nodirs;\n` },
    [path.join(data, 'nautilus', 'scripts', label)]: { mode: 0o755, text: `#!/bin/sh\n# tapeo: Quick Share\nIFS='\n'\nexec ${[...cmd, '--send'].map(q).join(' ')} $NAUTILUS_SCRIPT_SELECTED_FILE_PATHS\n` },
  };
  for (const [f, { mode, text }] of Object.entries(files)) {
    try {
      if (on) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text, { mode }); fs.chmodSync(f, mode); }
      else if (fs.existsSync(f) && /tapeo/i.test(fs.readFileSync(f, 'utf8'))) fs.unlinkSync(f);
    } catch (e) { log('Ans-Handy-Menü', f, e.message); }
  }
}
// Argumente von `tapeo --send a b c` (auch über second-instance)
function sendArgs(argv) {
  const i = argv.indexOf('--send'); if (i < 0) return null;
  const files = argv.slice(i + 1).filter(a => !a.startsWith('--')).map(a => a.startsWith('file://') ? decodeURIComponent(new URL(a).pathname) : a);
  return { files };
}
module.exports.fileMenu = fileMenu;
module.exports.sendArgs = sendArgs;
