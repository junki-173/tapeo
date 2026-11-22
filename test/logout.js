// Hilfsskript für den Test: meldet über die gemeinsame Datei ab.
const { app } = require('electron');
const { Shared } = require('../src/cookies');
app.setPath('userData', process.env.TAPEO_TEST_HOME + '/helper');
app.whenReady().then(async () => { await new Shared(process.env.TAPEO_TEST_HOME, ['localhost'], () => true).logout(); app.exit(0); });
