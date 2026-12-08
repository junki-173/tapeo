// Verschlüsselung von Quick Share: UKEY2-Schlüsseltausch (P-256, SHA-512-Commitment) und danach SecureMessage
// (AES-256-CBC + HMAC-SHA256, fortlaufende Nummern je Richtung). Ablauf wie in NearDrops PROTOCOL.md beschrieben
// und in Googles UKEY2-Dokumentation (github.com/google/ukey2).
'use strict';
const crypto = require('node:crypto');
const { enc, dec, E } = require('./pb');

const hkdf = (ikm, salt, info, len) => Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from(info), len));
const sha256 = b => crypto.createHash('sha256').update(b).digest();
const D2D_SALT = sha256(Buffer.from('D2D'));
const SM_SALT = sha256(Buffer.from('SecureMessage'));
const NEXT = 'AES_256_CBC-HMAC_SHA256';

// Zahl als vorzeichenbehaftete Big-Endian-Bytes (Java BigInteger): führende 0x00, wenn das oberste Bit gesetzt ist
const signed = b => (b[0] & 0x80 ? Buffer.concat([Buffer.from([0]), b]) : b);
const mag32 = b => { b = Buffer.from(b); while (b.length > 32 && b[0] === 0) b = b.subarray(1); if (b.length > 32) throw new Error('Schlüssel zu lang'); return Buffer.concat([Buffer.alloc(32 - b.length), b]); };

function newKey() {
  const ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys();
  const pub = ecdh.getPublicKey(); // 0x04 | X | Y
  const generic = enc('GenericPublicKey', { type: 1, ec_p256_public_key: { x: signed(pub.subarray(1, 33)), y: signed(pub.subarray(33, 65)) } });
  return { ecdh, generic };
}
function shared(ecdh, genericBuf) {
  const k = dec('GenericPublicKey', genericBuf);
  if (!k.ec_p256_public_key) throw new Error('Gegenseite schickt keinen P-256-Schlüssel');
  const pt = Buffer.concat([Buffer.from([4]), mag32(k.ec_p256_public_key.x), mag32(k.ec_p256_public_key.y)]);
  return sha256(ecdh.computeSecret(pt)); // DHS = SHA256(x-Koordinate)
}

// Schlüssel aus DHS und den beiden ersten UKEY2-Nachrichten (je komplette Ukey2Message ohne Längenpräfix)
function derive(dhs, m1, m2, server) {
  const info = Buffer.concat([m1, m2]);
  const auth = hkdf(dhs, Buffer.from('UKEY2 v1 auth'), info, 32);
  const next = hkdf(dhs, Buffer.from('UKEY2 v1 next'), info, 32);
  const c = hkdf(next, D2D_SALT, 'client', 32), s = hkdf(next, D2D_SALT, 'server', 32);
  const k = { cEnc: hkdf(c, SM_SALT, 'ENC:2', 32), cSig: hkdf(c, SM_SALT, 'SIG:1', 32), sEnc: hkdf(s, SM_SALT, 'ENC:2', 32), sSig: hkdf(s, SM_SALT, 'SIG:1', 32) };
  return {
    auth, pin: pin(auth),
    keys: server ? { dec: k.cEnc, recvHmac: k.cSig, enc: k.sEnc, sendHmac: k.sSig } : { dec: k.sEnc, recvHmac: k.sSig, enc: k.cEnc, sendHmac: k.cSig },
  };
}
// Vierstellige PIN, die Android im Teilen-Fenster zeigt (Chromium nearby_sharing_service_impl.cc)
function pin(auth) {
  let h = 0, m = 1;
  for (const u of auth) { const b = u > 127 ? u - 256 : u; h = (h + b * m) % 9973; m = (m * 31) % 9973; }
  return String(Math.abs(h)).padStart(4, '0');
}

// --- UKEY2 als Server (Empfänger). Nachrichten sind rohe Frames ohne Längenpräfix.
class Ukey2Server {
  onClientInit(raw) {
    const m = dec('Ukey2Message', raw);
    if (m.message_type !== E.UKEY2.CLIENT_INIT) throw this.alert(2, 'erwartet CLIENT_INIT');
    const ci = dec('Ukey2ClientInit', m.message_data || Buffer.alloc(0));
    if (ci.version !== 1) throw this.alert(100, 'Version ' + ci.version);
    if (!ci.random || ci.random.length !== 32) throw this.alert(101, 'Zufallswert');
    const cc = (ci.cipher_commitments || []).find(c => c.handshake_cipher === E.CIPHER_P256_SHA512);
    if (!cc) throw this.alert(102, 'kein P256_SHA512');
    if (ci.next_protocol !== NEXT) throw this.alert(103, 'next_protocol ' + ci.next_protocol);
    this.commitment = cc.commitment; this.m1 = Buffer.from(raw);
    this.key = newKey();
    const si = enc('Ukey2ServerInit', { version: 1, random: crypto.randomBytes(32), handshake_cipher: E.CIPHER_P256_SHA512, public_key: this.key.generic });
    this.m2 = enc('Ukey2Message', { message_type: E.UKEY2.SERVER_INIT, message_data: si });
    return this.m2;
  }
  onClientFinish(raw) {
    if (!crypto.createHash('sha512').update(raw).digest().equals(this.commitment)) throw new Error('UKEY2: Commitment passt nicht');
    const m = dec('Ukey2Message', raw);
    if (m.message_type !== E.UKEY2.CLIENT_FINISH) throw new Error('UKEY2: erwartet CLIENT_FINISH');
    const cf = dec('Ukey2ClientFinished', m.message_data || Buffer.alloc(0));
    return derive(shared(this.key.ecdh, cf.public_key), this.m1, this.m2, true);
  }
  alert(type, msg) { const e = new Error('UKEY2: ' + msg); e.alert = enc('Ukey2Message', { message_type: E.UKEY2.ALERT, message_data: enc('Ukey2Alert', { type, error_message: msg }) }); return e; }
}

// --- UKEY2 als Client (Sender)
class Ukey2Client {
  init() {
    this.key = newKey();
    const cfMsg = enc('Ukey2Message', { message_type: E.UKEY2.CLIENT_FINISH, message_data: enc('Ukey2ClientFinished', { public_key: this.key.generic }) });
    this.finish = cfMsg;
    const ci = enc('Ukey2ClientInit', { version: 1, random: crypto.randomBytes(32), cipher_commitments: [{ handshake_cipher: E.CIPHER_P256_SHA512, commitment: crypto.createHash('sha512').update(cfMsg).digest() }], next_protocol: NEXT });
    this.m1 = enc('Ukey2Message', { message_type: E.UKEY2.CLIENT_INIT, message_data: ci });
    return this.m1;
  }
  onServerInit(raw) {
    const m = dec('Ukey2Message', raw);
    if (m.message_type === E.UKEY2.ALERT) { const a = dec('Ukey2Alert', m.message_data || Buffer.alloc(0)); throw new Error('UKEY2-Alarm der Gegenseite: ' + (a.error_message || a.type)); }
    if (m.message_type !== E.UKEY2.SERVER_INIT) throw new Error('UKEY2: erwartet SERVER_INIT');
    const si = dec('Ukey2ServerInit', m.message_data || Buffer.alloc(0));
    if (si.handshake_cipher !== E.CIPHER_P256_SHA512) throw new Error('UKEY2: Gegenseite wählt anderes Verfahren');
    return { finish: this.finish, ...derive(shared(this.key.ecdh, si.public_key), this.m1, Buffer.from(raw), false) };
  }
}

// --- Verschlüsselter Kanal nach dem Schlüsseltausch
class Channel {
  constructor(keys) { this.k = keys; this.sendSeq = 0; this.recvSeq = 0; }
  seal(offlineFrameBuf) {
    const d2d = enc('DeviceToDeviceMessage', { message: offlineFrameBuf, sequence_number: ++this.sendSeq });
    const iv = crypto.randomBytes(16);
    const c = crypto.createCipheriv('aes-256-cbc', this.k.enc, iv);
    const body = Buffer.concat([c.update(d2d), c.final()]);
    const hb = enc('HeaderAndBody', { header: { signature_scheme: 1, encryption_scheme: 2, iv, public_metadata: enc('GcmMetadata', { type: 13, version: 1 }) }, body });
    return enc('SecureMessage', { header_and_body: hb, signature: crypto.createHmac('sha256', this.k.sendHmac).update(hb).digest() });
  }
  open(raw) {
    const sm = dec('SecureMessage', raw);
    if (!sm.header_and_body || !sm.signature) throw new Error('SecureMessage unvollständig');
    const mac = crypto.createHmac('sha256', this.k.recvHmac).update(sm.header_and_body).digest();
    if (!crypto.timingSafeEqual(mac, sm.signature.length === 32 ? sm.signature : Buffer.alloc(32))) throw new Error('Signatur passt nicht');
    const hb = dec('HeaderAndBody', sm.header_and_body);
    const d = crypto.createDecipheriv('aes-256-cbc', this.k.dec, hb.header.iv);
    const d2d = dec('DeviceToDeviceMessage', Buffer.concat([d.update(hb.body), d.final()]));
    if (d2d.sequence_number !== ++this.recvSeq) throw new Error(`falsche Nummer ${d2d.sequence_number}, erwartet ${this.recvSeq}`);
    return d2d.message || Buffer.alloc(0);
  }
}

module.exports = { Ukey2Server, Ukey2Client, Channel, pin, derive };
