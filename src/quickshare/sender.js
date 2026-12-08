// Quick Share senden: tapeo verbindet sich mit einem gefundenen Gerät (Handy) und schickt Dateien oder einen Link.
// send({ address, port }, { files | url | text }) → Promise mit Ergebnis; Fortschritt über onEvent.
'use strict';
const net = require('node:net');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { enc, dec, E } = require('./pb');
const { Ukey2Client } = require('./secure');
const { Conn, endpointInfo } = require('./conn');
let N = s => s; try { N = require('../i18n').N || N; } catch {}

const MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', heic: 'image/heic', mp4: 'video/mp4', mkv: 'video/x-matroska', webm: 'video/webm', mov: 'video/quicktime', mp3: 'audio/mpeg', ogg: 'audio/ogg', flac: 'audio/flac', m4a: 'audio/mp4', wav: 'audio/wav', pdf: 'application/pdf', txt: 'text/plain', zip: 'application/zip', apk: 'application/vnd.android.package-archive', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', vcf: 'text/x-vcard' };
const mimeOf = f => MIME[path.extname(f).slice(1).toLowerCase()] || 'application/octet-stream';
const kindOf = (m, f) => m.startsWith('image/') ? 1 : m.startsWith('video/') ? 2 : m.startsWith('audio/') ? 4 : path.extname(f).toLowerCase() === '.apk' ? 3 : (/pdf|document|sheet|presentation|text\//.test(m) ? 5 : 0);
const rnd64 = () => BigInt.asIntN(64, crypto.randomBytes(8).readBigInt64BE());

const WHY = { 2: N('Auf dem Handy abgelehnt.'), 3: N('Auf dem Handy ist nicht genug Platz.'), 4: N('Das Handy nimmt diese Art von Inhalt nicht an.'), 5: N('Auf dem Handy hat niemand rechtzeitig zugestimmt.') };

function send(target, what, { name = 'tapeo', id = 'TAPE', log = () => {}, onEvent = () => {}, timeout = 15000 } = {}) {
  return new Promise(resolve => {
    let done = false; const finish = r => { if (done) return; done = true; clearTimeout(ct); log('Quick Share senden:', r.ok ? 'fertig' : 'Fehler: ' + r.why); resolve(r); };
    const sock = net.connect({ host: target.address, port: target.port });
    const ct = setTimeout(() => { finish({ ok: false, step: 'connect', why: N('Das Handy antwortet nicht. Ist es noch im selben WLAN und entsperrt?') }); sock.destroy(); }, timeout);
    sock.on('error', e => finish({ ok: false, step: st.step, why: e.code === 'ECONNREFUSED' ? N('Das Handy hat die Verbindung abgewiesen. Ist Quick Share dort noch sichtbar?') : e.message }));
    const c = new Conn(sock, log); const uk = new Ukey2Client();
    const st = { step: 'connect' };
    const files = (what.files || []).map(f => { const s = fs.statSync(f); return { path: f, name: path.basename(f), size: s.size, mime: mimeOf(f), pid: rnd64() }; });
    const total = files.reduce((a, f) => a + f.size, 0);
    c.on('end', why => finish({ ok: st.step === 'done', step: st.step, why: st.step === 'done' ? null : (st.reason || why || N('Das Handy hat die Verbindung beendet.')) }));
    sock.on('connect', () => {
      clearTimeout(ct); log('Quick Share senden: verbunden mit', target.address + ':' + target.port);
      st.step = 'handshake';
      c.write(enc('OfflineFrame', { version: 1, v1: { type: E.OFFLINE.CONNECTION_REQUEST, connection_request: { endpoint_id: id, endpoint_name: name, endpoint_info: endpointInfo(name), mediums: [E.MEDIUM.WIFI_LAN] } } }));
      c.write(uk.init());
      onEvent({ type: 'connected' });
    });
    c.on('plain', raw => {
      if (st.step === 'handshake') {
        const r = uk.onServerInit(raw); st.keys = r;
        c.write(r.finish);
        c.write(enc('OfflineFrame', { version: 1, v1: { type: E.OFFLINE.CONNECTION_RESPONSE, connection_response: { status: 0, response: 1, os_info: { type: 0 } } } }));
        st.step = 'conn-response'; onEvent({ type: 'pin', pin: r.pin });
      } else if (st.step === 'conn-response') {
        const f = dec('OfflineFrame', raw);
        if (!f.v1 || f.v1.type !== E.OFFLINE.CONNECTION_RESPONSE) throw new Error('erwartet Verbindungsantwort');
        if (f.v1.connection_response && f.v1.connection_response.response !== 1) { st.reason = N('Das Handy lehnt die Verbindung ab.'); return c.end(); }
        c.secure(st.keys.keys);
        c.sendShare({ type: E.SHARE.PAIRED_KEY_ENCRYPTION, paired_key_encryption: { secret_id_hash: crypto.randomBytes(6), signed_data: crypto.randomBytes(72) } });
        st.step = 'paired';
      }
    });
    c.on('bytes', async data => {
      const v1 = dec('ShareFrame', data).v1 || {};
      if (v1.type === E.SHARE.CANCEL) { st.reason = N('Auf dem Handy abgebrochen.'); return c.disconnect(); }
      if (v1.type === E.SHARE.PAIRED_KEY_ENCRYPTION) return c.sendShare({ type: E.SHARE.PAIRED_KEY_RESULT, paired_key_result: { status: 3 } });
      if (v1.type === E.SHARE.PAIRED_KEY_RESULT) {
        const intro = {};
        if (files.length) intro.file_metadata = files.map(f => ({ name: f.name, type: kindOf(f.mime, f.name), payload_id: f.pid, size: BigInt(f.size), mime_type: f.mime, id: rnd64() }));
        else { const t = what.url || what.text || ''; st.textPid = rnd64(); intro.text_metadata = [{ text_title: what.url ? (new URL(what.url).host || 'Link') : t.slice(0, 40), type: what.url ? E.TEXT.URL : E.TEXT.TEXT, payload_id: st.textPid, size: BigInt(Buffer.byteLength(t)), id: rnd64() }]; }
        await c.sendShare({ type: E.SHARE.INTRODUCTION, introduction: intro });
        st.step = 'consent'; onEvent({ type: 'waiting' });
        log('Quick Share senden: wartet auf Zustimmung,', files.length ? files.length + ' Datei(en)' : 'Text');
        return;
      }
      if (v1.type === E.SHARE.RESPONSE) {
        const s = (v1.connection_response || {}).status;
        if (s !== E.RESPONSE.ACCEPT) { st.reason = WHY[s] || N('Nicht angenommen.'); st.step = 'rejected'; return c.disconnect(); }
        st.step = 'transfer'; onEvent({ type: 'accepted' });
        try {
          if (!files.length) { await c.sendBytes(Buffer.from(what.url || what.text || ''), st.textPid); }
          let sent = 0;
          for (const f of files) {
            const fd = fs.openSync(f.path, 'r');
            try {
              await c.sendFile(f.pid, f.size, (off, n) => { const b = Buffer.alloc(n); const r = fs.readSync(fd, b, 0, n, off); return b.subarray(0, r); }, p => onEvent({ type: 'progress', sent: sent + p, total }), f.name);
            } finally { fs.closeSync(fd); }
            sent += f.size;
          }
          st.step = 'done'; onEvent({ type: 'done' });
          // Android trennt selbst, sobald alles da ist; sonst nach kurzer Zeit selbst trennen
          setTimeout(() => c.disconnect(), 5000);
        } catch (e) { st.reason = e.message; c.end(); }
      }
    });
    c.on('peerDisconnect', () => { if (st.step === 'transfer') st.reason = N('Das Handy hat während der Übertragung getrennt.'); });
  });
}

module.exports = { send, mimeOf };
