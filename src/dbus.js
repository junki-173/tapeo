// Kleiner D-Bus-Client ohne fremde Pakete: genug für die Desktop-Portale (Methoden rufen,
// Signale empfangen) und für einen nachgestellten Dienst im Test (Namen belegen, Aufrufe beantworten).
// Nur Little Endian, Anmeldung EXTERNAL über die Benutzerkennung, Unix-Sockets (auch abstrakt).
const net = require('node:net');
const os = require('node:os');
const { EventEmitter } = require('node:events');

class V { constructor(sig, value) { this.sig = sig; this.value = value; } }

// Ein vollständiger Typ ab Stelle i der Signatur, liefert dessen Ende.
function oneType(sig, i) {
  const c = sig[i];
  if (c === 'a') return oneType(sig, i + 1);
  if (c === '(' || c === '{') {
    const close = c === '(' ? ')' : '}';
    let j = i + 1;
    while (sig[j] !== close) j = oneType(sig, j);
    return j + 1;
  }
  return i + 1;
}
const split = sig => { const out = []; for (let i = 0; i < sig.length;) { const e = oneType(sig, i); out.push(sig.slice(i, e)); i = e; } return out; };
const ALIGN = { y: 1, b: 4, n: 2, q: 2, i: 4, u: 4, x: 8, t: 8, d: 8, s: 4, o: 4, g: 1, a: 4, '(': 8, '{': 8, v: 1, h: 4 };

class W {
  constructor() { this.parts = []; this.len = 0; }
  pad(n) { const p = (n - (this.len % n)) % n; if (p) this.raw(Buffer.alloc(p)); }
  raw(b) { this.parts.push(b); this.len += b.length; }
  num(t, v) {
    const size = { y: 1, n: 2, q: 2, i: 4, u: 4, b: 4, h: 4, x: 8, t: 8, d: 8 }[t];
    this.pad(size);
    const b = Buffer.alloc(size);
    if (t === 'y') b.writeUInt8(v); else if (t === 'n') b.writeInt16LE(v); else if (t === 'q') b.writeUInt16LE(v);
    else if (t === 'i') b.writeInt32LE(v); else if (t === 'u' || t === 'h') b.writeUInt32LE(v >>> 0); else if (t === 'b') b.writeUInt32LE(v ? 1 : 0);
    else if (t === 'x') b.writeBigInt64LE(BigInt(v)); else if (t === 't') b.writeBigUInt64LE(BigInt(v)); else b.writeDoubleLE(v);
    this.raw(b);
  }
  put(t, v) {
    const c = t[0];
    if (c === 's' || c === 'o') { const s = Buffer.from(String(v)); this.num('u', s.length); this.raw(Buffer.concat([s, Buffer.alloc(1)])); return; }
    if (c === 'g') { const s = Buffer.from(String(v)); this.num('y', s.length); this.raw(Buffer.concat([s, Buffer.alloc(1)])); return; }
    if (c === 'v') { const x = v instanceof V ? v : new V('s', String(v)); this.put('g', x.sig); this.put(x.sig, x.value); return; }
    if (c === '(') { this.pad(8); const ts = split(t.slice(1, -1)); ts.forEach((tt, k) => this.put(tt, v[k])); return; }
    if (c === 'a') {
      const et = t.slice(1);
      this.num('u', 0);
      const lenAt = this.parts.length - 1;
      this.pad(ALIGN[et[0]]);
      const start = this.len;
      if (et[0] === '{') {
        const [kt, vt] = split(et.slice(1, -1));
        for (const [k, val] of (v instanceof Map ? [...v] : Object.entries(v || {}))) { this.pad(8); this.put(kt, k); this.put(vt, val); }
      } else for (const x of v || []) this.put(et, x);
      this.parts[lenAt].writeUInt32LE(this.len - start);
      return;
    }
    this.num(c, v);
  }
  buf() { return Buffer.concat(this.parts); }
}

class R {
  constructor(b, off = 0) { this.b = b; this.o = off; this.base = 0; }
  pad(n) { this.o += (n - ((this.o - this.base) % n)) % n; }
  get(t) {
    const c = t[0], b = this.b;
    if (c === 's' || c === 'o') { this.pad(4); const n = b.readUInt32LE(this.o); this.o += 4; const s = b.toString('utf8', this.o, this.o + n); this.o += n + 1; return s; }
    if (c === 'g') { const n = b.readUInt8(this.o); this.o += 1; const s = b.toString('utf8', this.o, this.o + n); this.o += n + 1; return s; }
    if (c === 'v') { const s = this.get('g'); return this.get(s); }
    if (c === '(') { this.pad(8); return split(t.slice(1, -1)).map(tt => this.get(tt)); }
    if (c === 'a') {
      this.pad(4); const n = b.readUInt32LE(this.o); this.o += 4;
      const et = t.slice(1); this.pad(ALIGN[et[0]]);
      const end = this.o + n;
      if (et[0] === '{') {
        const [kt, vt] = split(et.slice(1, -1)); const out = {};
        while (this.o < end) { this.pad(8); const k = this.get(kt); out[k] = this.get(vt); }
        return out;
      }
      const out = []; while (this.o < end) out.push(this.get(et)); return out;
    }
    const size = { y: 1, n: 2, q: 2, i: 4, u: 4, b: 4, h: 4, x: 8, t: 8, d: 8 }[c];
    this.pad(size); const o = this.o; this.o += size;
    if (c === 'y') return b.readUInt8(o); if (c === 'n') return b.readInt16LE(o); if (c === 'q') return b.readUInt16LE(o);
    if (c === 'i') return b.readInt32LE(o); if (c === 'u' || c === 'h') return b.readUInt32LE(o); if (c === 'b') return b.readUInt32LE(o) !== 0;
    if (c === 'x') return Number(b.readBigInt64LE(o)); if (c === 't') return Number(b.readBigUInt64LE(o)); return b.readDoubleLE(o);
  }
}

const FIELDS = { path: [1, 'o'], iface: [2, 's'], member: [3, 's'], error: [4, 's'], replyTo: [5, 'u'], dest: [6, 's'], sender: [7, 's'], sig: [8, 'g'] };
const BYCODE = Object.fromEntries(Object.entries(FIELDS).map(([k, [c]]) => [c, k]));

function encode(type, serial, f, body = []) {
  const bw = new W();
  if (f.sig) split(f.sig).forEach((t, k) => bw.put(t, body[k]));
  const bodyBuf = bw.buf();
  const hw = new W();
  for (const t of 'yyyy') hw.num(t, { 0: 0x6c, 1: type, 2: f.noReply ? 1 : 0, 3: 1 }[hw.len]);
  hw.num('u', bodyBuf.length); hw.num('u', serial);
  const fields = [];
  for (const [k, [code, sig]] of Object.entries(FIELDS)) if (f[k] !== undefined && f[k] !== '') fields.push([code, new V(sig, f[k])]);
  hw.put('a(yv)', fields);
  hw.pad(8);
  return Buffer.concat([hw.buf(), bodyBuf]);
}
function decode(b) {
  const r = new R(b);
  const type = b.readUInt8(1), bodyLen = b.readUInt32LE(4), serial = b.readUInt32LE(8);
  r.o = 12;
  const f = {};
  for (const [code, val] of r.get('a(yv)')) if (BYCODE[code]) f[BYCODE[code]] = val;
  r.pad(8);
  const start = r.o;
  let body = [];
  if (f.sig) { const br = new R(b, start); br.base = start; body = split(f.sig).map(t => br.get(t)); }
  return { type, serial, ...f, body, end: start + bodyLen };
}
function msgLen(b) {
  if (b.length < 16) return 0;
  const fl = b.readUInt32LE(12), hdr = 16 + fl, padded = hdr + ((8 - (hdr % 8)) % 8);
  return padded + b.readUInt32LE(4);
}

function address() {
  const a = process.env.DBUS_SESSION_BUS_ADDRESS || `unix:path=/run/user/${process.getuid()}/bus`;
  for (const part of a.split(';')) {
    const m = part.match(/^unix:(.*)$/); if (!m) continue;
    const kv = Object.fromEntries(m[1].split(',').map(x => { const i = x.indexOf('='); return [x.slice(0, i), decodeURIComponent(x.slice(i + 1))]; }));
    if (kv.path) return kv.path;
    if (kv.abstract) return '\0' + kv.abstract;
  }
  throw new Error('Keine Sitzungs-D-Bus-Adresse');
}

class Bus extends EventEmitter {
  constructor(sock) { super(); this.sock = sock; this.serial = 1; this.wait = new Map(); this.buf = Buffer.alloc(0); this.name = null; }
  static connect(timeout = 3000) {
    return new Promise((ok, fail) => {
      let sock; try { sock = net.createConnection(address()); } catch (e) { return fail(e); }
      const t = setTimeout(() => { sock.destroy(); fail(new Error('D-Bus: keine Antwort')); }, timeout);
      let stage = 0, acc = '';
      sock.on('error', e => { clearTimeout(t); fail(e); });
      sock.on('connect', () => {
        const uid = Buffer.from(String(process.getuid ? process.getuid() : os.userInfo().uid)).toString('hex');
        sock.write(Buffer.concat([Buffer.alloc(1), Buffer.from(`AUTH EXTERNAL ${uid}\r\n`)]));
      });
      const onData = async d => {
        if (stage !== 0) return;
        acc += d.toString('latin1');
        if (!acc.includes('\r\n')) return;
        if (!acc.startsWith('OK')) { clearTimeout(t); sock.destroy(); return fail(new Error('D-Bus-Anmeldung: ' + acc.trim())); }
        stage = 1; sock.removeListener('data', onData);
        sock.write('BEGIN\r\n');
        const bus = new Bus(sock);
        sock.on('data', x => bus.feed(x));
        sock.on('close', () => { for (const w of bus.wait.values()) w.fail(new Error('D-Bus-Verbindung zu')); bus.wait.clear(); bus.emit('close'); });
        try {
          [bus.name] = await bus.call({ dest: 'org.freedesktop.DBus', path: '/org/freedesktop/DBus', iface: 'org.freedesktop.DBus', member: 'Hello' });
          clearTimeout(t); ok(bus);
        } catch (e) { clearTimeout(t); fail(e); }
      };
      sock.on('data', onData);
    });
  }
  feed(d) {
    this.buf = Buffer.concat([this.buf, d]);
    for (;;) {
      const n = msgLen(this.buf);
      if (!n || this.buf.length < n) return;
      const m = decode(this.buf.subarray(0, n));
      this.buf = this.buf.subarray(n);
      if ((m.type === 2 || m.type === 3) && this.wait.has(m.replyTo)) {
        const w = this.wait.get(m.replyTo); this.wait.delete(m.replyTo);
        if (m.type === 2) w.ok(m.body); else { const e = new Error((m.error || 'D-Bus-Fehler') + (m.body[0] ? ': ' + m.body[0] : '')); e.dbus = m.error; w.fail(e); }
      } else if (m.type === 4) this.emit('signal', m);
      else if (m.type === 1) this.emit('call', m);
    }
  }
  call(f, body = [], timeout = 25000) {
    const serial = this.serial++;
    return new Promise((ok, fail) => {
      const t = setTimeout(() => { this.wait.delete(serial); fail(new Error('D-Bus: Zeitüberschreitung ' + f.member)); }, timeout);
      this.wait.set(serial, { ok: v => { clearTimeout(t); ok(v); }, fail: e => { clearTimeout(t); fail(e); } });
      this.sock.write(encode(1, serial, f, body));
    });
  }
  reply(m, sig, body = []) { this.sock.write(encode(2, this.serial++, { replyTo: m.serial, dest: m.sender, sig }, body)); }
  replyError(m, name, text) { this.sock.write(encode(3, this.serial++, { replyTo: m.serial, dest: m.sender, error: name, sig: 's' }, [text])); }
  signal(f, body = []) { this.sock.write(encode(4, this.serial++, f, body)); }
  addMatch(rule) { return this.call({ dest: 'org.freedesktop.DBus', path: '/org/freedesktop/DBus', iface: 'org.freedesktop.DBus', member: 'AddMatch', sig: 's' }, [rule]); }
  requestName(name) { return this.call({ dest: 'org.freedesktop.DBus', path: '/org/freedesktop/DBus', iface: 'org.freedesktop.DBus', member: 'RequestName', sig: 'su' }, [name, 4]); }
  close() { try { this.sock.end(); } catch {} }
}

module.exports = { Bus, V, split, encode, decode };
