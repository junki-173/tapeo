// Kleines Protobuf (proto2) zum Lesen und Schreiben der Quick-Share-Nachrichten, ohne fremdes Paket.
// Die Feldnummern stammen aus den .proto-Dateien von Nearby (Chromium/Google, Apache-2.0), gesammelt in NearDrop.
// int64 ist BigInt (Payload-IDs sind oft negativ), alles andere Number/Buffer/String.
'use strict';

const S = {
  // ukey.proto
  Ukey2Message: { message_type: [1, 'enum'], message_data: [2, 'bytes'] },
  Ukey2Alert: { type: [1, 'enum'], error_message: [2, 'string'] },
  Ukey2ClientInit: { version: [1, 'int32'], random: [2, 'bytes'], cipher_commitments: [3, 'CipherCommitment', 'rep'], next_protocol: [4, 'string'] },
  CipherCommitment: { handshake_cipher: [1, 'enum'], commitment: [2, 'bytes'] },
  Ukey2ServerInit: { version: [1, 'int32'], random: [2, 'bytes'], handshake_cipher: [3, 'enum'], public_key: [4, 'bytes'] },
  Ukey2ClientFinished: { public_key: [1, 'bytes'] },
  // securemessage.proto
  SecureMessage: { header_and_body: [1, 'bytes'], signature: [2, 'bytes'] },
  Header: { signature_scheme: [1, 'enum'], encryption_scheme: [2, 'enum'], verification_key_id: [3, 'bytes'], decryption_key_id: [4, 'bytes'], iv: [5, 'bytes'], public_metadata: [6, 'bytes'], associated_data_length: [7, 'uint32'] },
  HeaderAndBody: { header: [1, 'Header'], body: [2, 'bytes'] },
  EcP256PublicKey: { x: [1, 'bytes'], y: [2, 'bytes'] },
  GenericPublicKey: { type: [1, 'enum'], ec_p256_public_key: [2, 'EcP256PublicKey'] },
  // securegcm.proto, device_to_device_messages.proto
  GcmMetadata: { type: [1, 'enum'], version: [2, 'int32'] },
  DeviceToDeviceMessage: { message: [1, 'bytes'], sequence_number: [2, 'int32'] },
  // offline_wire_formats.proto
  OfflineFrame: { version: [1, 'enum'], v1: [2, 'OfflineV1'] },
  OfflineV1: {
    type: [1, 'enum'], connection_request: [2, 'ConnectionRequestFrame'], connection_response: [3, 'ConnectionResponseFrame'],
    payload_transfer: [4, 'PayloadTransferFrame'], bandwidth_upgrade_negotiation: [5, 'bytes'], keep_alive: [6, 'KeepAliveFrame'], disconnection: [7, 'DisconnectionFrame'],
  },
  ConnectionRequestFrame: {
    endpoint_id: [1, 'string'], endpoint_name: [2, 'string'], handshake_data: [3, 'bytes'], nonce: [4, 'int32'], mediums: [5, 'enum', 'rep'],
    endpoint_info: [6, 'bytes'], keep_alive_interval_millis: [8, 'int32'], keep_alive_timeout_millis: [9, 'int32'],
  },
  ConnectionResponseFrame: { status: [1, 'int32'], handshake_data: [2, 'bytes'], response: [3, 'enum'], os_info: [4, 'OsInfo'], multiplex_socket_bitmask: [5, 'int32'], safe_to_disconnect_version: [7, 'int32'], keep_alive_timeout_millis: [9, 'int32'] },
  OsInfo: { type: [1, 'enum'] },
  PayloadTransferFrame: { packet_type: [1, 'enum'], payload_header: [2, 'PayloadHeader'], payload_chunk: [3, 'PayloadChunk'], control_message: [4, 'ControlMessage'] },
  PayloadHeader: { id: [1, 'int64'], type: [2, 'enum'], total_size: [3, 'int64'], is_sensitive: [4, 'bool'], file_name: [5, 'string'], parent_folder: [6, 'string'] },
  PayloadChunk: { flags: [1, 'int32'], offset: [2, 'int64'], body: [3, 'bytes'], index: [4, 'int32'] },
  ControlMessage: { event: [1, 'enum'], offset: [2, 'int64'] },
  KeepAliveFrame: { ack: [1, 'bool'], seq_num: [2, 'uint32'] },
  DisconnectionFrame: { request_safe_to_disconnect: [1, 'bool'], ack_safe_to_disconnect: [2, 'bool'] },
  // wire_format.proto (Nearby Share)
  ShareFrame: { version: [1, 'enum'], v1: [2, 'ShareV1'] },
  ShareV1: { type: [1, 'enum'], introduction: [2, 'IntroductionFrame'], connection_response: [3, 'ShareResponse'], paired_key_encryption: [4, 'PairedKeyEncryption'], paired_key_result: [5, 'PairedKeyResult'] },
  IntroductionFrame: { file_metadata: [1, 'FileMetadata', 'rep'], text_metadata: [2, 'TextMetadata', 'rep'], wifi_credentials_metadata: [4, 'WifiCredentialsMetadata', 'rep'], app_metadata: [5, 'bytes', 'rep'], start_transfer: [6, 'bool'], use_case: [8, 'enum'] },
  FileMetadata: { name: [1, 'string'], type: [2, 'enum'], payload_id: [3, 'int64'], size: [4, 'int64'], mime_type: [5, 'string'], id: [6, 'int64'], parent_folder: [7, 'string'] },
  TextMetadata: { text_title: [2, 'string'], type: [3, 'enum'], payload_id: [4, 'int64'], size: [5, 'int64'], id: [6, 'int64'], is_sensitive_text: [7, 'bool'] },
  WifiCredentialsMetadata: { ssid: [2, 'string'], security_type: [3, 'enum'], payload_id: [4, 'int64'], id: [5, 'int64'] },
  WifiCredentials: { password: [1, 'string'], hidden_ssid: [2, 'bool'] },
  ShareResponse: { status: [1, 'enum'] },
  PairedKeyEncryption: { signed_data: [1, 'bytes'], secret_id_hash: [2, 'bytes'], optional_signed_data: [3, 'bytes'], qr_code_handshake_data: [4, 'bytes'] },
  PairedKeyResult: { status: [1, 'enum'], os_type: [2, 'enum'] },
};

const E = {
  UKEY2: { ALERT: 1, CLIENT_INIT: 2, SERVER_INIT: 3, CLIENT_FINISH: 4 },
  CIPHER_P256_SHA512: 100,
  OFFLINE: { CONNECTION_REQUEST: 1, CONNECTION_RESPONSE: 2, PAYLOAD_TRANSFER: 3, BANDWIDTH_UPGRADE_NEGOTIATION: 4, KEEP_ALIVE: 5, DISCONNECTION: 6 },
  PAYLOAD: { BYTES: 1, FILE: 2, STREAM: 3 },
  PACKET: { DATA: 1, CONTROL: 2 },
  SHARE: { INTRODUCTION: 1, RESPONSE: 2, PAIRED_KEY_ENCRYPTION: 3, PAIRED_KEY_RESULT: 4, CANCEL: 6 },
  RESPONSE: { ACCEPT: 1, REJECT: 2, NOT_ENOUGH_SPACE: 3, UNSUPPORTED_ATTACHMENT_TYPE: 4, TIMED_OUT: 5 },
  TEXT: { UNKNOWN: 0, TEXT: 1, URL: 2, ADDRESS: 3, PHONE_NUMBER: 4 },
  MEDIUM: { BLUETOOTH: 2, WIFI_HOTSPOT: 3, BLE: 4, WIFI_LAN: 5, WIFI_DIRECT: 8 },
};

// --- Varint
function varint(n) {
  let v = BigInt.asUintN(64, BigInt(n));
  const out = [];
  do { let b = Number(v & 0x7fn); v >>= 7n; if (v) b |= 0x80; out.push(b); } while (v);
  return Buffer.from(out);
}
function readVarint(buf, pos) {
  let v = 0n, shift = 0n, b;
  do {
    if (pos >= buf.length) throw new Error('pb: Varint abgeschnitten');
    b = buf[pos++]; v |= BigInt(b & 0x7f) << shift; shift += 7n;
  } while (b & 0x80);
  return [v, pos];
}

const isMsg = t => !!S[t];
function enc(name, obj) {
  const sch = S[name]; if (!sch) throw new Error('pb: unbekannt ' + name);
  const parts = [];
  for (const [k, [no, type, rep]] of Object.entries(sch)) {
    let v = obj[k]; if (v === undefined || v === null) continue;
    const vals = rep ? v : [v];
    for (const x of vals) {
      if (isMsg(type) || type === 'bytes' || type === 'string') {
        const b = isMsg(type) ? enc(type, x) : type === 'string' ? Buffer.from(String(x), 'utf8') : Buffer.from(x);
        parts.push(varint((no << 3) | 2), varint(b.length), b);
      } else {
        let n = type === 'bool' ? (x ? 1 : 0) : x;
        if (type === 'int32' || type === 'enum') n = BigInt.asUintN(64, BigInt(n)); // negative int32 = 10 Byte
        parts.push(varint(no << 3), varint(n));
      }
    }
  }
  return Buffer.concat(parts);
}
function dec(name, buf) {
  const sch = S[name]; if (!sch) throw new Error('pb: unbekannt ' + name);
  const byNo = {}; for (const [k, d] of Object.entries(sch)) byNo[d[0]] = [k, ...d];
  const o = {}; let pos = 0;
  while (pos < buf.length) {
    let key; [key, pos] = readVarint(buf, pos);
    const no = Number(key >> 3n), wt = Number(key & 7n);
    let raw;
    if (wt === 0) [raw, pos] = readVarint(buf, pos);
    else if (wt === 2) { let len; [len, pos] = readVarint(buf, pos); len = Number(len); if (pos + len > buf.length) throw new Error('pb: Länge über das Ende'); raw = buf.subarray(pos, pos + len); pos += len; }
    else if (wt === 1) { raw = buf.subarray(pos, pos + 8); pos += 8; }
    else if (wt === 5) { raw = buf.subarray(pos, pos + 4); pos += 4; }
    else throw new Error('pb: Drahttyp ' + wt);
    const d = byNo[no]; if (!d) continue;   // unbekanntes Feld: überspringen
    const [k, , type, rep] = d;
    let v;
    if (isMsg(type)) v = dec(type, raw);
    else if (type === 'bytes') v = Buffer.from(raw);
    else if (type === 'string') v = Buffer.from(raw).toString('utf8');
    else if (wt === 2 && rep) { // gepackte Zahlen
      const arr = []; let p = 0; while (p < raw.length) { let x; [x, p] = readVarint(raw, p); arr.push(num(type, x)); }
      o[k] = (o[k] || []).concat(arr); continue;
    } else v = num(type, raw);
    if (rep) (o[k] = o[k] || []).push(v); else o[k] = v;
  }
  return o;
}
function num(type, v) {
  if (type === 'int64') return BigInt.asIntN(64, v);
  if (type === 'bool') return v !== 0n;
  if (type === 'uint32') return Number(BigInt.asUintN(32, v));
  return Number(BigInt.asIntN(32, v));   // int32, enum
}

module.exports = { enc, dec, E, S };
