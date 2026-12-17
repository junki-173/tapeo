// Windows-Programme erkennen (src/winfile.js) und Dateityp-Zuordnung samt Rückweg.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), assert = require('node:assert');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'winf-'));
Object.assign(process.env, { TAPEO_TEST_XDG_CONFIG: path.join(dir, 'cfg'), TAPEO_TEST_DATA: path.join(dir, 'data'), APPIMAGE: '/opt/t a/tapeo.AppImage' });
const w = require('../src/winfile');
const exe = (n, prod) => { const f = path.join(dir, n), u = s => Buffer.from(s, 'utf16le'); fs.writeFileSync(f, Buffer.concat([Buffer.from('MZ' + '\0'.repeat(500)), prod ? Buffer.concat([u('ProductName\0'), Buffer.alloc(2), u(prod + '\0')]) : Buffer.alloc(0), Buffer.alloc(99)])); return f; };
const name = (n, p) => { const m = w.match(exe(n, p)); return m.hit ? m.hit.name || m.hit.have : null; };
for (const [n, p, want] of [['Firefox Installer.exe', null, 'Firefox'], ['ChromeSetup.exe', null, 'Google Chrome'], ['SteamSetup.exe', null, 'Steam'], ['npp.8.7.Installer.x64.exe', null, 'Kate'], ['7z2408-x64.exe', null, 'zip'], ['winrar-x64-701d.exe', null, 'zip'],
  ['setup.exe', 'Discord', 'Discord'], ['paint.net.5.1.install.x64.exe', null, 'Tapaint'], ['OfficeSetup.exe', null, 'Microsoft 365'], ['566.36-desktop-win10-win11-64bit.exe', null, 'driver'], ['vlc-3.0.21-win64.exe', null, 'VLC'], ['OBS-Studio-31.0-Windows-Installer.exe', null, 'OBS Studio'],
  ['Elster Formular.exe', null, null], ['tool.exe', 'Irgendwas GmbH', null]]) assert.strictEqual(name(n, p), want, n);
assert.strictEqual(w.match(exe('setup_x64.exe', 'Mein Programm')).title, 'Mein Programm');
assert.strictEqual(w.match(exe('Foo-Bar_1.2.3-x64-setup.exe')).title, 'Foo Bar');
assert.strictEqual(w.fileArg(['tapeo', '--winfile', exe('a b.exe')]), path.join(dir, 'a b.exe')); assert.strictEqual(w.fileArg(['tapeo', '--winfile', '/gibt/es/nicht.exe']), null);
const list = path.join(dir, 'cfg', 'mimeapps.list'); fs.mkdirSync(path.dirname(list), { recursive: true });
const before = '[Default Applications]\ntext/plain=kate.desktop\napplication/x-msi=wine.desktop;\n'; fs.writeFileSync(list, before);
const base = path.join(dir, 'b'); fs.mkdirSync(base);
assert.ok(w.on(base)); assert.ok(w.on(base)); assert.ok(w.active());
assert.match(fs.readFileSync(path.join(dir, 'data', 'applications', w.ID), 'utf8'), /^Exec="\/opt\/t a\/tapeo\.AppImage" --winfile %f$/m);
w.off(base); assert.ok(!w.active());
const norm = t => t.trim().split('\n').sort().join('\n'); assert.strictEqual(norm(fs.readFileSync(list, 'utf8')), norm(before));
fs.rmSync(dir, { recursive: true, force: true }); console.log('winfile ok');
