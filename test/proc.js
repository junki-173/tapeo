// „Was hängt hier?“ (src/proc.js): ein rechnender Prozess wird als Bremse erkannt, trägt nur sich selbst und lässt sich beenden,
// auch wenn er SIGTERM überhört; Oberfläche und fremde Prozesse sind nicht beendbar.
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const p = require('../src/proc');
const wait = ms => new Promise(ok => setTimeout(ok, ms));
(async () => {
  assert.strictEqual(p.appId('/user.slice/user-1000.slice/user@1000.service/app.slice/app-org.kde.konsole-1234.scope').id, 'org.kde.konsole');
  assert.strictEqual(p.appId('/app.slice/app-org.mozilla.firefox@0a1b.service').id, 'org.mozilla.firefox');
  assert.strictEqual(p.appId('/app.slice/app-gnome-firefox-12.scope').id, 'firefox');
  assert.strictEqual(p.appId('/app.slice/app-tapeo\\x2dword-77.scope').id, 'tapeo-word');
  assert.strictEqual(p.appId('/session.slice/plasma-plasmashell.service'), null);
  // Zwei gleiche Interpreter sind zwei Zeilen, sonst beendete ein Klick beide
  const c = spawn('sh', ['-c', "trap '' TERM; while :; do :; done"]), other = spawn('sh', ['-c', 'while :; do sleep 1; done']);
  await wait(200);
  const a = p.sample(); await wait(900); const r = p.rank(p.groups(a, p.sample()));
  const x = r.list.find(g => g.pids.some(q => q.pid === c.pid));
  assert.ok(x && x.cpu > 3, 'rechnet'); assert.ok(x.can); assert.strictEqual(x.pids.length, 1); assert.ok(r.cpu > 3 && r.mem.total > 0);
  assert.ok(!r.list.find(g => g.pids.some(q => q.pid === process.pid)).can, 'sich selbst nicht');
  p.kill(x, 'SIGTERM'); await wait(200); assert.strictEqual(p.alive(x), 1, 'überhört SIGTERM');
  p.kill(x, 'SIGKILL'); await wait(200); assert.strictEqual(p.alive(x), 0);
  assert.strictEqual(p.kill({ pids: [{ pid: other.pid, start: 'falsch' }] }, 'SIGKILL'), 0, 'andere Startzeit: anderer Prozess');
  other.kill('SIGKILL');
  // Rangfolge mit gestellten Zahlen
  const mk = (name, o) => ({ key: name, name, cpu: 0, mem: 0, io: 0, pids: [], ...o }), G = 1e9;
  const t = (cpu, used, list) => { const z = p.rank({ cpu, mem: { used: used * G, total: 16 * G }, list }); return [z.why, z.who && z.who.name]; };
  assert.deepStrictEqual(t(90, 4, [mk('a', { cpu: 60 }), mk('b', { mem: 3 * G })]), ['cpu', 'a']);
  assert.deepStrictEqual(t(20, 15.5, [mk('a', { cpu: 10 }), mk('b', { mem: 9 * G })]), ['mem', 'b']);
  assert.deepStrictEqual(t(5, 4, [mk('a', { cpu: 3 }), mk('b', { io: 9e7 })]), ['io', 'b']);
  assert.deepStrictEqual(t(5, 4, [mk('a', { cpu: 3 })]), ['calm', null]);
  console.log('proc ok');
})().catch(e => { console.error(e); process.exit(1); });
