// Firewall für Quick Share: das Handy muss tapeo im WLAN finden (mDNS, UDP 5353) und sich verbinden können (TCP-Port).
// Erkennt ufw (z. B. CachyOS, Ubuntu, Mint) und firewalld (Fedora, openSUSE) und öffnet beides auf Wunsch über die
// Passwortabfrage (pkexec). Ohne Firewall oder mit anderen Werkzeugen: nichts zu tun bzw. ehrlicher Hinweis.
'use strict';
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const desk = require('../desktop');

async function state(port) {
  // firewalld: Abfragen gehen ohne root (D-Bus, polkit erlaubt Lesen)
  if (desk.has('firewall-cmd')) {
    const st = (await desk.run('firewall-cmd', ['--state'], 4000) || '').trim();
    if (st === 'running') {
      const q = async a => ((await desk.run('firewall-cmd', [a], 4000)) || '').trim() === 'yes';
      const mdns = await q('--query-service=mdns'), tcp = await q(`--query-port=${port}/tcp`);
      return { kind: 'firewalld', active: true, open: mdns && tcp, mdns, tcp };
    }
  }
  // ufw: Regeln sind nur für root lesbar; aktiv erkennbar an ufw.conf. Ob offen, merkt sich tapeo, wenn es selbst geöffnet hat.
  if (desk.has('ufw') || fs.existsSync('/usr/sbin/ufw')) {
    let conf = ''; try { conf = fs.readFileSync('/etc/ufw/ufw.conf', 'utf8'); } catch {}
    const active = /^\s*ENABLED\s*=\s*yes/mi.test(conf);
    return { kind: 'ufw', active, open: active ? null : true };
  }
  return { kind: null, active: false, open: true };
}

function cmds(kind, port) {
  if (kind === 'firewalld') return ['firewall-cmd --permanent --add-service=mdns', `firewall-cmd --permanent --add-port=${port}/tcp`, 'firewall-cmd --reload'];
  if (kind === 'ufw') return ['ufw allow 5353/udp comment tapeo-quickshare', `ufw allow ${port}/tcp comment tapeo-quickshare`];
  return [];
}

// Öffnet über pkexec in einem Rutsch (eine Passwortabfrage); { ok, msg, cancelled }
function open(kind, port, log = () => {}) {
  const c = cmds(kind, port);
  if (!c.length) return Promise.resolve({ ok: true });
  if (!desk.has('pkexec')) return Promise.resolve({ ok: false, msg: 'sudo sh -c "' + c.join(' && ') + '"' });
  log('Firewall öffnen über pkexec:', c.join(' && '));
  return new Promise(res => {
    let out = '';
    const p = spawn('pkexec', ['/bin/sh', '-c', c.join(' && ')], { stdio: ['ignore', 'pipe', 'pipe'] });
    p.stdout.on('data', d => { out += d; }); p.stderr.on('data', d => { out += d; });
    p.on('error', e => res({ ok: false, msg: e.message }));
    p.on('close', code => {
      if (code === 126 || code === 127) return res({ ok: false, cancelled: true, msg: 'abgebrochen' });
      log('Firewall öffnen:', code === 0 ? 'ok' : 'Fehler ' + code + ' ' + out.trim().slice(-300));
      res(code === 0 ? { ok: true } : { ok: false, msg: out.trim().split('\n').pop() || 'Fehler ' + code });
    });
  });
}

module.exports = { state, open, cmds };
