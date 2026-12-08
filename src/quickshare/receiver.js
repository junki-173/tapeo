// Quick Share empfangen: tapeo ist im Netz als Gerät sichtbar, das Handy schickt Dateien, Links oder Text.
// Ereignisse: 'request' (Anfrage mit PIN, Absender, Inhalt; Antwort über accept()/reject()), 'progress', 'done',
// 'failed'. Jeder Schritt landet im Protokoll, damit „wird nicht gefunden“ nicht stumm bleibt (Seb, 07.12.2026:
// „anders als bei KDE Connect, der die Geräte einfach nicht findet ohne Fehlerausgabe“).
'use strict';
const net = require('node:net');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');
const { enc, dec, E } = require('./pb');
const { Ukey2Server } = require('./secure');
const { Conn, endpointInfo, parseEndpointInfo, DEVICE } = require('./conn');
const { Mdns } = require('./mdns');

const b64u = b => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const safeName = n => (path.basename(String(n || 'Datei').replace(/\\/g, '/')).replace(/[\0/]/g, '_').replace(/^\.+/, '') || 'Datei').slice(0, 200);
function freePath(dir, name) {
  let p = path.join(dir, name); if (!fs.existsSync(p) && !fs.existsSync(p + '.part')) return p;
  const ext = path.extname(name), base = name.slice(0, name.length - ext.length);
  for (let i = 1; ; i++) { p = path.join(dir, `${base} (${i})${ext}`); if (!fs.existsSync(p) && !fs.existsSync(p + '.part')) return p; }
}

class Receiver extends EventEmitter {
  constructor({ name, dir, log, port = 0 }) {
    super(); this.name = name; this.dir = dir; this.log = log || (() => {}); this.port = port;
    this.id = Array.from(crypto.randomBytes(4), b => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'[b % 36]).join('');
    this.mdns = new Mdns(this.log); this.conns = new Set();
  }
  async start() {
    this.srv = net.createServer(s => this.handle(s));
    await new Promise((res, rej) => { this.srv.once('error', rej); this.srv.listen(this.port, '0.0.0.0', res); });
    this.port = this.srv.address().port;
    const inst = b64u(Buffer.concat([Buffer.from([0x23]), Buffer.from(this.id, 'ascii'), Buffer.from([0xfc, 0x9f, 0x5e, 0, 0])]));
    await this.mdns.advertise({ name: inst, host: 'tapeo-' + this.id.toLowerCase(), port: this.port, txt: { n: b64u(endpointInfo(this.name)) } });
    this.mdns.on('queried', a => { if (!this.seenQuery || Date.now() - this.seenQuery > 60000) this.log('Quick Share: Suchanfrage von', a); this.seenQuery = Date.now(); });
    this.log('Quick Share: empfangsbereit als „' + this.name + '“, Port', this.port, 'Endpunkt', this.id);
    return this.port;
  }
  stop() { this.mdns.close(); try { this.srv && this.srv.close(); } catch {} for (const c of this.conns) c.end('beendet'); }

  handle(sock) {
    const who = sock.remoteAddress + ':' + sock.remotePort;
    this.log('Quick Share: Verbindung von', who);
    const c = new Conn(sock, this.log); this.conns.add(c);
    const uk = new Ukey2Server();
    const st = { step: 'request', peer: null, pin: null, files: new Map(), texts: new Map(), wifi: new Map(), decided: false, done: 0, total: 0, got: 0 };
    const t = { id: crypto.randomUUID(), from: null, pin: null };
    c.on('end', why => {
      this.conns.delete(c);
      for (const f of st.files.values()) if (f.fd !== undefined) { try { fs.closeSync(f.fd); fs.unlinkSync(f.tmp); } catch {} }
      if (st.step === 'request') return; // nur angeklopft (Portprüfung), nichts gesagt
      if (st.step !== 'done' && st.step !== 'cancelled') { this.log('Quick Share: abgebrochen bei', st.step, why ? '(' + why + ')' : ''); this.emit('failed', { ...t, step: st.step, why: why || 'Gegenseite hat beendet' }); }
    });
    c.on('plain', raw => {
      if (st.step === 'request') {
        const f = dec('OfflineFrame', raw), cr = f.v1 && f.v1.connection_request;
        if (!cr) throw new Error('erwartet Verbindungsanfrage');
        st.peer = parseEndpointInfo(cr.endpoint_info);
        t.from = st.peer.name || cr.endpoint_name || 'Unbekanntes Gerät'; t.device = DEVICE[st.peer.type] || DEVICE[0]; t.samsung = st.peer.vendor === 1;
        this.log('Quick Share: Anfrage von „' + t.from + '“ (' + t.device + (t.samsung ? ', Samsung' : '') + '), Wege:', (cr.mediums || []).join(','));
        st.step = 'ukey-init';
      } else if (st.step === 'ukey-init') {
        try { c.write(uk.onClientInit(raw)); } catch (e) { if (e.alert) c.write(e.alert); throw e; }
        st.step = 'ukey-finish';
      } else if (st.step === 'ukey-finish') {
        st.keys = uk.onClientFinish(raw); t.pin = st.keys.pin;
        st.step = 'conn-response';
      } else if (st.step === 'conn-response') {
        const f = dec('OfflineFrame', raw);
        if (!f.v1 || f.v1.type !== E.OFFLINE.CONNECTION_RESPONSE) throw new Error('erwartet Verbindungsantwort');
        if (f.v1.connection_response && f.v1.connection_response.response === 2) throw new Error('Gegenseite lehnt ab');
        c.sendOffline({ type: E.OFFLINE.CONNECTION_RESPONSE, connection_response: { status: 0, response: 1, os_info: { type: 0 } } });
        c.secure(st.keys.keys);
        c.sendShare({ type: E.SHARE.PAIRED_KEY_ENCRYPTION, paired_key_encryption: { secret_id_hash: crypto.randomBytes(6), signed_data: crypto.randomBytes(72) } });
        st.step = 'paired-key';
      }
    });
    c.on('bytes', (data, pid) => {
      const key = String(pid);
      if (st.texts.has(key)) {
        const tx = st.texts.get(key); st.texts.delete(key);
        this.emit('text', { ...t, kind: tx.kind, text: data.toString('utf8') });
        this.log('Quick Share: Text empfangen (' + tx.kind + ', ' + data.length + ' Byte)');
        return this.maybeDone(c, st, t);
      }
      if (st.wifi.has(key)) {
        const w = st.wifi.get(key); st.wifi.delete(key);
        let pw = ''; try { pw = dec('WifiCredentials', data).password || ''; } catch {}
        this.emit('text', { ...t, kind: 'wifi', text: pw, ssid: w.ssid });
        return this.maybeDone(c, st, t);
      }
      const f = dec('ShareFrame', data), v1 = f.v1 || {};
      if (v1.type === E.SHARE.CANCEL) { this.log('Quick Share: vom Handy abgebrochen'); st.step = 'cancelled'; return c.disconnect(); }
      if (v1.type === E.SHARE.PAIRED_KEY_ENCRYPTION) { c.sendShare({ type: E.SHARE.PAIRED_KEY_RESULT, paired_key_result: { status: 3 } }); return; }
      if (v1.type === E.SHARE.PAIRED_KEY_RESULT) { st.step = 'introduction'; return; }
      if (v1.type === E.SHARE.INTRODUCTION) return this.intro(c, st, t, v1.introduction || {});
    });
    c.on('chunk', (h, ch) => {
      const f = st.files.get(String(h.id)); if (!f) throw new Error('unbekannte Datei ' + h.id);
      if (f.fd === undefined) throw new Error('Datei kam vor der Zusage');
      if (ch.offset !== BigInt(f.got)) throw new Error(`Stück an falscher Stelle (${ch.offset} statt ${f.got})`);
      if (ch.body && ch.body.length) {
        if (f.got + ch.body.length > f.size) throw new Error('mehr Daten als angekündigt');
        fs.writeSync(f.fd, ch.body); f.got += ch.body.length; st.got += ch.body.length;
        const now = Date.now(); if (!st.lastP || now - st.lastP > 250) { st.lastP = now; this.emit('progress', { ...t, got: st.got, total: st.total }); }
      }
      if (ch.flags & 1) {
        fs.closeSync(f.fd); f.fd = undefined;
        if (f.got !== f.size) throw new Error(`Datei unvollständig (${f.got} von ${f.size})`);
        fs.renameSync(f.tmp, f.dest); f.saved = true;
        this.log('Quick Share: gespeichert', f.dest, f.size + ' Byte');
        this.maybeDone(c, st, t);
      }
    });
  }
  intro(c, st, t, it) {
    for (const f of it.file_metadata || []) st.files.set(String(f.payload_id), { name: safeName(f.name), size: Number(f.size || 0n), mime: f.mime_type || '', got: 0 });
    for (const x of it.text_metadata || []) st.texts.set(String(x.payload_id), { title: x.text_title || '', kind: ({ 1: 'text', 2: 'url', 3: 'address', 4: 'phone' })[x.type] || 'text', size: Number(x.size || 0n) });
    for (const w of it.wifi_credentials_metadata || []) st.wifi.set(String(w.payload_id), { ssid: w.ssid || '' });
    st.total = [...st.files.values()].reduce((a, f) => a + f.size, 0);
    st.step = 'consent';
    const req = {
      ...t, files: [...st.files.values()].map(f => ({ name: f.name, size: f.size, mime: f.mime })),
      texts: [...st.texts.values()].map(x => ({ kind: x.kind, title: x.title })), wifi: [...st.wifi.values()].map(w => w.ssid),
      apps: (it.app_metadata || []).length,
    };
    this.log('Quick Share: möchte senden:', req.files.length, 'Datei(en),', req.texts.length, 'Text(e),', req.wifi.length, 'WLAN, PIN', t.pin);
    if (!req.files.length && !req.texts.length && !req.wifi.length) { c.sendShare({ type: E.SHARE.RESPONSE, connection_response: { status: E.RESPONSE.UNSUPPORTED_ATTACHMENT_TYPE } }).then(() => c.disconnect()); return; }
    const timer = setTimeout(() => decide(false, 'timeout'), 60000);
    const decide = (yes, why) => {
      if (st.decided || c.closed) return; st.decided = true; clearTimeout(timer);
      if (!yes) {
        this.log('Quick Share: abgelehnt', why || ''); st.step = 'done';
        return c.sendShare({ type: E.SHARE.RESPONSE, connection_response: { status: why === 'timeout' ? E.RESPONSE.TIMED_OUT : E.RESPONSE.REJECT } }).then(() => c.disconnect());
      }
      try {
        fs.mkdirSync(this.dir, { recursive: true });
        for (const f of st.files.values()) { f.dest = freePath(this.dir, f.name); f.tmp = f.dest + '.part'; f.fd = fs.openSync(f.tmp, 'w'); }
      } catch (e) {
        this.log('Quick Share: kann nicht speichern:', e.message);
        return c.sendShare({ type: E.SHARE.RESPONSE, connection_response: { status: E.RESPONSE.NOT_ENOUGH_SPACE } }).then(() => c.disconnect());
      }
      st.step = 'transfer';
      c.sendShare({ type: E.SHARE.RESPONSE, connection_response: { status: E.RESPONSE.ACCEPT } });
      this.emit('progress', { ...t, got: 0, total: st.total });
    };
    this.emit('request', { ...req, accept: () => decide(true), reject: () => decide(false) });
  }
  maybeDone(c, st, t) {
    const open = [...st.files.values()].some(f => !f.saved) || st.texts.size || st.wifi.size;
    if (open) return;
    st.step = 'done';
    this.emit('done', { ...t, files: [...st.files.values()].map(f => f.dest) });
    c.disconnect();
  }
}

module.exports = { Receiver, safeName, freePath };
