// Übersetzung: Sprachwahl, Platzhalter, Rückfall auf den deutschen Quelltext.
const assert = require('node:assert');
const i18n = require('../src/i18n');
const { t } = i18n;
i18n.setLang('de');
assert.equal(t('Speichern'), 'Speichern');
assert.equal(t('Version {0}', '1.2'), 'Version 1.2');
i18n.setLang('en');
assert.equal(t('Speichern'), 'Save');
assert.equal(t('{0} von {1} belegt', '1 GB', '5 GB'), '1 GB of 5 GB used');
assert.equal(t('gibt es nicht'), 'gibt es nicht');
for (const [code] of i18n.LANGS) { i18n.setLang(code); assert.equal(i18n.lang, code); assert.ok(t('Speichern').length > 0); }
process.env.LANG = 'ja_JP.UTF-8'; delete process.env.TAPEO_LANG; delete process.env.LANGUAGE; delete process.env.LC_ALL; delete process.env.LC_MESSAGES;
assert.equal(i18n.setLang(''), 'ja');
process.env.LANG = 'C.UTF-8';
assert.equal(i18n.setLang(''), 'en');
process.env.LANG = 'pt_BR.UTF-8';
assert.equal(i18n.setLang(''), 'en');
console.log('i18n ok');
