// Multicast-DNS für Quick Share, ohne fremdes Paket und ohne Avahi vorauszusetzen (läuft daneben, beide teilen
// sich Port 5353 über SO_REUSEADDR). Zwei Aufgaben:
//   advertise(): tapeo als Empfänger sichtbar machen (_FC9F5ED42C8A._tcp, Name aus Endpunkt-ID, TXT n=Endpunkt-Info)
//   browse():    Quick-Share-Geräte im Netz finden (für das Senden an das Handy)
'use strict';
const dgram = require('node:dgram');
const os = require('node:os');
const { EventEmitter } = require('node:events');

const GROUP = '224.0.0.251', PORT = 5353;
const SERVICE = '_FC9F5ED42C8A._tcp.local';
const T = { A: 1, PTR: 12, TXT: 16, AAAA: 28, SRV: 33, ANY: 255 };

function v4() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) for (const a of list || []) if (a.family === 'IPv4' && !a.internal) out.push({ name, address: a.address, netmask: a.netmask });
  return out;
}

// --- DNS-Nachrichten schreiben/lesen (nur was mDNS hier braucht)
function encName(n) { return Buffer.concat([...n.split('.').filter(Boolean).map(l => { const b = Buffer.from(l, 'utf8'); return Buffer.concat([Buffer.from([b.length]), b]); }), Buffer.from([0])]); }
function rr(name, type, data, ttl = 120, flush = false) {
  const h = Buffer.alloc(10); h.writeUInt16BE(type, 0); h.writeUInt16BE(1 | (flush ? 0x8000 : 0), 2); h.writeUInt32BE(ttl, 4); h.writeUInt16BE(data.length, 8);
  return Buffer.concat([encName(name), h, data]);
}
function msg({ id = 0, response = true, questions = [], answers = [], additional = [] }) {
  const h = Buffer.alloc(12); h.writeUInt16BE(id, 0); h.writeUInt16BE(response ? 0x8400 : 0, 2);
  h.writeUInt16BE(questions.length, 4); h.writeUInt16BE(answers.length, 6); h.writeUInt16BE(0, 8); h.writeUInt16BE(additional.length, 10);
  const qs = questions.map(([n, t]) => { const b = Buffer.alloc(4); b.writeUInt16BE(t, 0); b.writeUInt16BE(1, 2); return Buffer.concat([encName(n), b]); });
  return Buffer.concat([h, ...qs, ...answers, ...additional]);
}
function readName(buf, pos, depth = 0) {
  const labels = []; let end = -1;
  for (;;) {
    if (pos >= buf.length || depth > 20) throw new Error('mdns: Name kaputt');
    const len = buf[pos];
    if (len === 0) { pos++; break; }
    if ((len & 0xc0) === 0xc0) { if (end < 0) end = pos + 2; pos = ((len & 0x3f) << 8) | buf[pos + 1]; depth++; continue; }
    labels.push(buf.subarray(pos + 1, pos + 1 + len).toString('utf8')); pos += 1 + len;
  }
  return [labels.join('.'), end >= 0 ? end : pos];
}
function parse(buf) {
  const flags = buf.readUInt16BE(2), qd = buf.readUInt16BE(4), an = buf.readUInt16BE(6), ns = buf.readUInt16BE(8), ar = buf.readUInt16BE(10);
  let pos = 12; const questions = [], records = [];
  for (let i = 0; i < qd; i++) { let n; [n, pos] = readName(buf, pos); questions.push({ name: n, type: buf.readUInt16BE(pos), unicast: !!(buf.readUInt16BE(pos + 2) & 0x8000) }); pos += 4; }
  for (let i = 0; i < an + ns + ar; i++) {
    let n; [n, pos] = readName(buf, pos);
    const type = buf.readUInt16BE(pos), ttl = buf.readUInt32BE(pos + 4), len = buf.readUInt16BE(pos + 8); pos += 10;
    const d = buf.subarray(pos, pos + len); const r = { name: n, type, ttl };
    if (type === T.PTR) r.data = readName(buf, pos)[0];
    else if (type === T.SRV) r.data = { port: d.readUInt16BE(4), target: readName(buf, pos + 6)[0] };
    else if (type === T.A) r.data = [...d].join('.');
    else if (type === T.TXT) { const txt = {}; let p = 0; while (p < d.length) { const l = d[p]; const s = d.subarray(p + 1, p + 1 + l).toString('utf8'); const i2 = s.indexOf('='); if (i2 > 0) txt[s.slice(0, i2)] = s.slice(i2 + 1); p += 1 + l; } r.data = txt; }
    records.push(r); pos += len;
  }
  return { response: !!(flags & 0x8000), questions, records };
}

class Mdns extends EventEmitter {
  constructor(log) { super(); this.log = log || (() => {}); this.ad = null; this.sock = null; }
  async open() {
    if (this.sock) return;
    const s = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    await new Promise((res, rej) => { s.once('error', rej); s.bind(PORT, () => { s.off('error', rej); res(); }); });
    s.setMulticastTTL(255); s.setMulticastLoopback(true);
    for (const i of v4()) { try { s.addMembership(GROUP, i.address); } catch (e) { this.log('mDNS: Gruppe auf', i.name, e.message); } }
    s.on('message', (m, r) => { try { this.onMsg(parse(m), r); } catch {} });
    s.on('error', e => this.log('mDNS:', e.message));
    this.sock = s;
  }
  send(b, to) { for (const i of to ? [null] : v4()) { try { if (i) this.sock.setMulticastInterface(i.address); this.sock.send(b, to ? to.port : PORT, to ? to.address : GROUP); } catch {} } }
  records() {
    const a = this.ad, inst = `${a.name}.${SERVICE}`, host = `${a.host}.local`;
    const txt = Buffer.concat(Object.entries(a.txt).map(([k, v]) => { const b = Buffer.from(`${k}=${v}`); return Buffer.concat([Buffer.from([b.length]), b]); }));
    const srv = Buffer.concat([Buffer.from([0, 0, 0, 0, a.port >> 8, a.port & 255]), encName(host)]);
    return {
      ptr: rr(SERVICE, T.PTR, encName(inst)), srv: rr(inst, T.SRV, srv, 120, true), txt: rr(inst, T.TXT, txt, 4500, true),
      a: v4().map(i => rr(host, T.A, Buffer.from(i.address.split('.').map(Number)), 120, true)),
      inst, host,
    };
  }
  async advertise(ad) {
    await this.open(); this.ad = ad;
    const r = this.records();
    const all = msg({ answers: [r.ptr, r.srv, r.txt, ...r.a] });
    // Ankündigen (RFC 6762: mehrmals, wachsender Abstand)
    for (const t of [0, 1000, 3000]) setTimeout(() => this.ad && this.send(all), t);
    this.log('mDNS: sichtbar als', r.inst, 'Port', ad.port, 'auf', v4().map(i => i.name + ' ' + i.address).join(', ') || 'keiner Schnittstelle');
  }
  withdraw() {
    if (!this.ad || !this.sock) { this.ad = null; return; }
    const r = this.records();
    const bye = msg({ answers: [rr(SERVICE, T.PTR, encName(r.inst), 0)] });
    this.send(bye); this.ad = null;
  }
  onMsg(m, from) {
    if (!m.response && this.ad) {
      const r = this.records(); const ans = [], add = [];
      for (const q of m.questions) {
        const n = q.name.toLowerCase();
        if (n === SERVICE.toLowerCase() && (q.type === T.PTR || q.type === T.ANY)) { ans.push(r.ptr); add.push(r.srv, r.txt, ...r.a); }
        else if (n === r.inst.toLowerCase()) { if ([T.SRV, T.ANY].includes(q.type)) ans.push(r.srv); if ([T.TXT, T.ANY].includes(q.type)) ans.push(r.txt); add.push(...r.a); }
        else if (n === r.host.toLowerCase() && [T.A, T.ANY].includes(q.type)) ans.push(...r.a);
      }
      if (ans.length) {
        const out = msg({ answers: ans, additional: add.filter(x => !ans.includes(x)) });
        // Fragt jemand ausdrücklich per Unicast oder von einem anderen Port als 5353, antworten wir direkt
        if (from.port !== PORT || m.questions.some(q => q.unicast)) this.send(out, from); else this.send(out);
        this.emit('queried', from.address);
      }
    }
    if (m.response) this.emit('records', m.records, from);
  }
  // Suche nach Quick-Share-Geräten; ruft found({ id, name, address, port, txt }) für jedes neue Gerät
  async browse(found) {
    await this.open();
    const seen = new Map(), srv = new Map(), txt = new Map(), addr = new Map();
    const ask = () => this.send(msg({ response: false, questions: [[SERVICE, T.PTR]] }));
    const check = (inst, fromAddr) => {
      const s = srv.get(inst); if (!s) return;
      const address = addr.get(s.target.toLowerCase()) || fromAddr;
      const key = inst + '|' + address + ':' + s.port;
      if (seen.has(key)) return; seen.set(key, true);
      found({ instance: inst.split('.')[0], address, port: s.port, txt: txt.get(inst) || {} });
    };
    const onRec = (recs, from) => {
      for (const r of recs) {
        if (r.type === T.SRV) srv.set(r.name, r.data); else if (r.type === T.TXT) txt.set(r.name, r.data); else if (r.type === T.A) addr.set(r.name.toLowerCase(), r.data);
      }
      for (const r of recs) if (r.type === T.PTR && r.name.toLowerCase() === SERVICE.toLowerCase() && r.ttl > 0) {
        if (!srv.has(r.data)) this.send(msg({ response: false, questions: [[r.data, T.SRV], [r.data, T.TXT]] }));
        check(r.data, from.address);
      }
      for (const inst of srv.keys()) if (inst.toLowerCase().endsWith(SERVICE.toLowerCase())) check(inst, from.address);
    };
    this.on('records', onRec); ask();
    const t = setInterval(ask, 2000);
    return () => { clearInterval(t); this.off('records', onRec); };
  }
  close() { this.withdraw(); try { this.sock && this.sock.close(); } catch {} this.sock = null; }
}

module.exports = { Mdns, SERVICE, v4, parse, msg };
