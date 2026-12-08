// Eine Quick-Share-Verbindung über TCP: Längenpräfix-Rahmen, Schlüsseltausch, verschlüsselte Offline-Frames,
// Payload-Schicht (Bytes und Dateien in Stücken), Keep-Alive. Gemeinsame Grundlage für Empfangen und Senden.
'use strict';
const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');
const { enc, dec, E } = require('./pb');
const { Channel } = require('./secure');

const MAX_FRAME = 5 * 1024 * 1024;
const CHUNK = 512 * 1024;

// Endpunkt-Info (wie TXT-Eintrag „n“ und im Verbindungsaufbau): Bitfeld, 16 Byte zufällig, Name mit Längenbyte
function endpointInfo(name, type = 3) {
  const n = Buffer.from(name, 'utf8').subarray(0, 255);
  return Buffer.concat([Buffer.from([(type & 7) << 1]), crypto.randomBytes(16), Buffer.from([n.length]), n]);
}
function parseEndpointInfo(b) {
  if (!b || b.length < 17) return { name: null, type: 0 };
  const type = (b[0] >> 1) & 7, hidden = !!(b[0] & 0x10);
  let name = null;
  if (!hidden && b.length >= 18) { const len = b[17]; if (b.length >= 18 + len) name = b.subarray(18, 18 + len).toString('utf8'); }
  // TLV-Felder dahinter (1: QR-Code, 2: Hersteller, 1 = Samsung)
  const tlv = {}; let p = name !== null ? 18 + Buffer.byteLength(name) : 17;
  while (p + 2 <= b.length) { const t = b[p], l = b[p + 1]; if (p + 2 + l > b.length) break; tlv[t] = b.subarray(p + 2, p + 2 + l); p += 2 + l; }
  return { name, type, hidden, vendor: tlv[2] ? tlv[2][0] : null, qr: tlv[1] || null };
}
const DEVICE = ['Gerät', 'Handy', 'Tablet', 'Laptop', 'Auto', 'Faltbares Handy', 'XR-Brille'];

class Conn extends EventEmitter {
  constructor(sock, log) {
    super();
    this.sock = sock; this.log = log || (() => {});
    this.buf = Buffer.alloc(0); this.ch = null; this.bytes = new Map(); this.closed = false;
    this.lastRecv = Date.now();
    sock.setNoDelay(true);
    sock.on('data', d => this.feed(d));
    sock.on('error', e => this.fail(e));
    sock.on('close', () => this.end('Verbindung geschlossen'));
  }
  feed(d) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, d]) : d;
    this.lastRecv = Date.now();
    while (this.buf.length >= 4) {
      const len = this.buf.readUInt32BE(0);
      if (len > MAX_FRAME) return this.fail(new Error('Rahmen zu groß: ' + len));
      if (this.buf.length < 4 + len) break;
      const f = this.buf.subarray(4, 4 + len); this.buf = this.buf.subarray(4 + len);
      try { this.onRaw(Buffer.from(f)); } catch (e) { return this.fail(e); }
      if (this.closed) return;
    }
  }
  write(raw) {
    if (this.closed) return Promise.resolve();
    const h = Buffer.alloc(4); h.writeUInt32BE(raw.length);
    return new Promise(res => { if (this.sock.write(Buffer.concat([h, raw]))) res(); else this.sock.once('drain', res); });
  }
  // Verschlüsselt ab hier
  secure(keys) {
    this.ch = new Channel(keys);
    this.ka = setInterval(() => {
      this.sendOffline({ type: E.OFFLINE.KEEP_ALIVE, keep_alive: { ack: false } }).catch(() => {});
      if (Date.now() - this.lastRecv > 30000) this.fail(new Error('Gegenseite antwortet nicht mehr (30 s ohne Lebenszeichen)'));
    }, 10000);
  }
  sendOffline(v1) {
    const f = enc('OfflineFrame', { version: 1, v1 });
    return this.write(this.ch ? this.ch.seal(f) : f);
  }
  // Ein Bytes-Payload (Share-Frame), wie Android: einmal mit Inhalt, einmal leer mit LAST_CHUNK
  async sendBytes(data, id = BigInt.asIntN(64, crypto.randomBytes(8).readBigInt64BE())) {
    const header = { id, type: E.PAYLOAD.BYTES, total_size: BigInt(data.length), is_sensitive: false };
    await this.sendOffline({ type: E.OFFLINE.PAYLOAD_TRANSFER, payload_transfer: { packet_type: E.PACKET.DATA, payload_header: header, payload_chunk: { offset: 0n, flags: 0, body: data } } });
    await this.sendOffline({ type: E.OFFLINE.PAYLOAD_TRANSFER, payload_transfer: { packet_type: E.PACKET.DATA, payload_header: header, payload_chunk: { offset: BigInt(data.length), flags: 1 } } });
  }
  sendShare(v1) { return this.sendBytes(enc('ShareFrame', { version: 1, v1 })); }
  // Datei in Stücken; read(offset, n) liefert Buffer
  async sendFile(id, size, read, onProgress, name) {
    const header = { id, type: E.PAYLOAD.FILE, total_size: BigInt(size), is_sensitive: false, file_name: name };
    let off = 0;
    while (off < size && !this.closed) {
      const body = await read(off, Math.min(CHUNK, size - off));
      await this.sendOffline({ type: E.OFFLINE.PAYLOAD_TRANSFER, payload_transfer: { packet_type: E.PACKET.DATA, payload_header: header, payload_chunk: { offset: BigInt(off), flags: 0, body } } });
      off += body.length; onProgress && onProgress(off);
    }
    await this.sendOffline({ type: E.OFFLINE.PAYLOAD_TRANSFER, payload_transfer: { packet_type: E.PACKET.DATA, payload_header: header, payload_chunk: { offset: BigInt(off), flags: 1 } } });
  }
  async disconnect() {
    try { await this.sendOffline({ type: E.OFFLINE.DISCONNECTION, disconnection: {} }); } catch {}
    setTimeout(() => this.sock.end(), 300);
    this.end(null);
  }
  onRaw(raw) {
    if (!this.ch) return this.emit('plain', raw);
    const f = dec('OfflineFrame', this.ch.open(raw));
    const v1 = f.v1 || {};
    if (v1.type === E.OFFLINE.KEEP_ALIVE) { if (!v1.keep_alive || !v1.keep_alive.ack) this.sendOffline({ type: E.OFFLINE.KEEP_ALIVE, keep_alive: { ack: true } }).catch(() => {}); return; }
    if (v1.type === E.OFFLINE.DISCONNECTION) { this.emit('peerDisconnect'); return this.end(null); }
    if (v1.type === E.OFFLINE.PAYLOAD_TRANSFER) return this.onPayload(v1.payload_transfer || {});
    this.emit('offline', v1);
  }
  onPayload(pt) {
    const h = pt.payload_header || {}, c = pt.payload_chunk;
    if (pt.packet_type === E.PACKET.CONTROL) { this.emit('control', h, pt.control_message || {}); return; }
    if (!c) return;
    const id = String(h.id);
    if (h.type === E.PAYLOAD.BYTES) {
      if (h.total_size > BigInt(MAX_FRAME)) throw new Error('Bytes-Payload zu groß');
      let b = this.bytes.get(id) || [];
      if (c.body && c.body.length) b.push(c.body);
      this.bytes.set(id, b);
      if (c.flags & 1) { this.bytes.delete(id); this.emit('bytes', Buffer.concat(b), h.id); }
    } else if (h.type === E.PAYLOAD.FILE) {
      this.emit('chunk', h, c);
    }
  }
  fail(e) { if (this.closed) return; this.log('Quick Share: Fehler:', e.message); this.emit('error2', e); this.end(e.message); }
  end(why) {
    if (this.closed) return; this.closed = true;
    clearInterval(this.ka);
    try { this.sock.destroy(); } catch {}
    this.emit('end', why);
  }
}

module.exports = { Conn, endpointInfo, parseEndpointInfo, DEVICE, CHUNK };
