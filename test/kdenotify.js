// Test: KDE-Meldung „Fernsteuerung gestartet“ nur für tapeos eigene Sitzung stumm (src/kdenotify.js).
// Aufruf: dbus-run-session -- node test/kdenotify.js
// Nachgestellter Portal-Dienst liest beim Start der Sitzung die Benutzereinstellung, wie es
// xdg-desktop-portal-kde beim Ereignis remotedesktopstarted tut.
const fs = require('fs');
const path = require('path');
const T = '/tmp/tapeo-kdenotify';
fs.rmSync(T, { recursive: true, force: true });
fs.mkdirSync(T + '/cfg', { recursive: true }); fs.mkdirSync(T + '/base');
process.env.TAPEO_TEST_XDG_CONFIG = T + '/cfg';
process.env.TAPEO_TEST_DESKTOP = 'KDE';
process.env.TAPEO_TEST_MUTE_MS = '200';
const { Bus, V } = require('../src/dbus.js');
const Module = require('module'); const orig = Module._load;
Module._load = function (r, ...a) { if (r === 'electron') return { clipboard: {} }; return orig.call(this, r, ...a); };
require('../src/log').init('/tmp', 'kdenotifytest');
const kn = require('../src/kdenotify.js');
const inject = require('../src/inject.js');
const FILE = T + '/cfg/xdg-desktop-portal-kde.notifyrc';
const wait = ms => new Promise(ok => setTimeout(ok, ms));
let f = 0; const ck = (o, w) => { console.log((o ? 'ok ' : 'FEHLER ') + w); if (!o) f++; };

(async () => {
  // INI-Bearbeitung
  const a = '[Event/foo]\nAction=Popup\n';
  const b = kn.iniPut(a, kn.GROUP, 'Action', 'None');
  ck(b === '[Event/foo]\nAction=Popup\n\n[Event/remotedesktopstarted]\nAction=None\n', 'Gruppe angelegt');
  ck(kn.iniPut(b, kn.GROUP, 'Action', null) === a, 'Gruppe wieder entfernt, Rest unberührt');
  const c = '[Event/remotedesktopstarted]\nAction=Popup|Sound\nSound=x.ogg\n';
  ck(kn.iniPut(kn.iniPut(c, kn.GROUP, 'Action', 'None'), kn.GROUP, 'Action', 'Popup|Sound') === c, 'eigener Wert zurück');

  // Nachgestelltes Portal
  const srv = await Bus.connect(); await srv.requestName('org.freedesktop.portal.Desktop');
  const atStart = []; let sessions = 0;
  srv.on('call', m => {
    const [hdl] = m.body.slice(-1);
    const respond = results => {
      const p = `/org/freedesktop/portal/desktop/request/${m.sender.slice(1).replace(/\./g, '_')}/${hdl.handle_token}`;
      srv.reply(m, 'o', [p]);
      setTimeout(() => srv.signal({ path: p, iface: 'org.freedesktop.portal.Request', member: 'Response', sig: 'ua{sv}' }, [0, results]), 20);
    };
    if (m.member === 'CreateSession') respond({ session_handle: new V('s', '/org/freedesktop/portal/desktop/session/x/s' + (++sessions)) });
    else if (m.member === 'SelectDevices') respond({});
    else if (m.member === 'Start') {
      let t = null; try { t = fs.readFileSync(FILE, 'utf8'); } catch {}
      atStart.push(t === null ? null : kn.iniGet(t, kn.GROUP, 'Action'));
      respond({ devices: new V('u', 1), restore_token: new V('s', 'tok' + sessions) });
    } else srv.reply(m, '', []);
  });
  // Wer hört das Signal, mit dem die Systemeinstellungen den Portal-Dienst neu lesen lassen?
  const mon = await Bus.connect();
  await mon.addMatch("type='signal',interface='org.kde.knotification',member='reparseConfiguration'");
  const sig = []; mon.on('signal', m => { if (m.member === 'reparseConfiguration') sig.push(m.path + ' ' + m.body[0]); });

  // 1. Eigene Einstellung des Nutzers vorhanden
  const before = '[Event/foo]\nAction=Popup\n\n[Event/remotedesktopstarted]\nAction=Popup|Sound\nSound=x.ogg\n';
  fs.writeFileSync(FILE, before);
  const k = inject.keeper(T + '/base');
  await k.open();
  ck(atStart[0] === 'None', 'beim Start der Sitzung stumm');
  await wait(500);
  ck(fs.readFileSync(FILE, 'utf8') === before, 'danach Einstellung des Nutzers unverändert zurück');
  ck(sig.length === 2 && sig.every(s => s === '/Config xdg-desktop-portal-kde'), 'Portal-Dienst zweimal neu lesen lassen: ' + sig.join(', '));
  ck(!fs.existsSync(T + '/base/notify-mute.json'), 'Merkzettel weg');
  k.drop();

  // 2. Keine Benutzerdatei: danach wieder keine
  fs.rmSync(FILE); sig.length = 0;
  await k.open();
  ck(atStart[1] === 'None', 'ohne eigene Datei ebenfalls stumm');
  await wait(500);
  ck(!fs.existsSync(FILE), 'Datei danach wieder entfernt');
  k.drop();

  // 3. Der Nutzer hat die Meldung selbst abgeschaltet: nichts anfassen
  fs.writeFileSync(FILE, '[Event/remotedesktopstarted]\nAction=None\n'); sig.length = 0;
  await k.open(); await wait(400);
  ck(fs.readFileSync(FILE, 'utf8') === '[Event/remotedesktopstarted]\nAction=None\n' && sig.length === 0, 'eigene Abschaltung bleibt, kein Signal');
  k.drop();

  // 4. tapeo wurde mittendrin beendet: der nächste Start stellt zurück
  fs.writeFileSync(FILE, '[Event/remotedesktopstarted]\nAction=None\n');
  fs.writeFileSync(T + '/base/notify-mute.json', JSON.stringify({ action: 'Popup', existed: true }));
  sig.length = 0;
  await kn.recover(T + '/base'); await wait(100);
  ck(fs.readFileSync(FILE, 'utf8') === '[Event/remotedesktopstarted]\nAction=Popup\n' && sig.length === 1, 'nach Absturz alter Stand zurück');

  // 5. Andere Oberfläche: nichts schreiben
  process.env.TAPEO_TEST_DESKTOP = 'GNOME'; fs.rmSync(FILE);
  await k.open(); await wait(300);
  ck(atStart[atStart.length - 1] === null && !fs.existsSync(FILE), 'außerhalb von KDE keine Datei');
  process.exit(f ? 1 : 0);
})().catch(e => { console.error('FEHLER', e); process.exit(1); });
