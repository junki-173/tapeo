// Handy wecken per Bluetooth: Android macht sich für Quick Share erst im WLAN sichtbar, wenn es eine bestimmte
// BLE-Werbung sieht (Dienst 0xFE2C, Daten fc 12 8e 01 42 … + 10 Zufallsbytes, NearDrop PROTOCOL.md). Ohne das findet
// tapeo das Handy beim Senden oft nicht. Über bluetoothctl (BlueZ), läuft als normaler Nutzer.
'use strict';
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const desk = require('../desktop');

async function state() {
  if (!desk.has('bluetoothctl')) return { tool: false, adapter: false, powered: false };
  const list = await desk.run('bluetoothctl', ['list'], 4000) || '';
  if (!/Controller\s+[0-9A-F:]{17}/i.test(list)) return { tool: true, adapter: false, powered: false };
  const show = await desk.run('bluetoothctl', ['show'], 4000) || '';
  return { tool: true, adapter: true, powered: /Powered:\s*yes/i.test(show) };
}

// Wirbt, bis stop() kommt (höchstens maxMs). Liefert { stop, ok: Promise<bool> }.
function wake(log = () => {}, maxMs = 120000) {
  const data = Buffer.concat([Buffer.from([0xfc, 0x12, 0x8e, 0x01, 0x42, 0, 0, 0, 0, 0, 0, 0, 0, 0]), crypto.randomBytes(10)]);
  const hex = [...data].map(b => '0x' + b.toString(16).padStart(2, '0')).join(' ');
  const p = spawn('bluetoothctl', [], { stdio: ['pipe', 'pipe', 'pipe'] });
  let out = '', stopped = false;
  p.stdout.on('data', d => { out = (out + d).slice(-4000); });
  p.stderr.on('data', d => { out = (out + d).slice(-4000); });
  p.on('error', e => log('Bluetooth-Wecken:', e.message));
  const cmd = s => { try { p.stdin.write(s + '\n'); } catch {} };
  cmd('menu advertise'); cmd('uuids 0xfe2c'); cmd('service 0xfe2c ' + hex); cmd('back'); cmd('advertise on');
  const ok = new Promise(res => setTimeout(() => {
    const good = /Advertising object registered/i.test(out), bad = /Failed to register advertisement|No default controller|org\.bluez\.Error/i.exec(out);
    log('Bluetooth-Wecken:', good ? 'läuft' : bad ? 'geht nicht: ' + bad[0] : 'ohne Bestätigung');
    res(good);
  }, 2500));
  const stop = () => { if (stopped) return; stopped = true; cmd('advertise off'); cmd('quit'); setTimeout(() => { try { p.kill(); } catch {} }, 1500); };
  setTimeout(stop, maxMs);
  return { stop, ok };
}

module.exports = { state, wake };
