// why-test: logic – a wrong binding rule leaves a key acting twice, typing into a field, or lost after a reload.
//
// Proves: a key the other action holds is refused and names that action;
// keys that belong to typing, to the browser or the system, or to the
// Scanner's page-wide commands are refused; Turn off and Restore default
// change only the one key; a restore onto a key the other action took is
// refused; the stored form reads back to the same bindings, drops an entry
// that clashes or was edited by hand, and is empty when every key is on its
// default; a key press on a Mac matches through Command; and a settings
// file's keys are checked again on import, its other preferences each on
// their own, reading settings among them.
//
// Run: node tests/js/smoke_workbench_keyboard.js
'use strict';

const Keyboard = require('../../app/workbench-keyboard.js');
const SettingsFile = require('../../app/workbench-settings-file.js');

let failures = 0;
function check(cond, msg, detail) {
	if (cond) console.log('  OK ' + msg);
	else { console.error('  FAIL ' + msg + (detail ? `\n       ${detail}` : '')); failures++; }
}
const press = (key, mods = {}) => Object.assign({ key, code: /^[a-z]$/i.test(key) ? `Key${key.toUpperCase()}` : key, ctrlKey: false, shiftKey: false, altKey: false, metaKey: false }, mods);

console.log('Changing a key');
let overrides = {};
const moved = Keyboard.validate('find', 'Ctrl+Shift+F', overrides);
check(moved.ok && moved.chord === 'Ctrl+Shift+F', 'a free Ctrl chord is accepted in its stored form');
overrides = Keyboard.withBinding(overrides, 'find', moved.chord);
check(Keyboard.bindings(overrides).find === 'Ctrl+Shift+F' && Keyboard.bindings(overrides)['summary-cover'] === 'Ctrl+Shift+Enter', 'changing Find leaves the summary key alone');
check(Keyboard.pressed(press('F', { ctrlKey: true, shiftKey: true }), overrides, false) === 'find', 'the new key opens Find');
check(Keyboard.pressed(press('k', { ctrlKey: true }), overrides, false) === null, 'the old key no longer does');
check(Keyboard.pressed(press('F', { metaKey: true, shiftKey: true }), overrides, true) === 'find', 'on a Mac the key is pressed with Command');

console.log('Refusals');
const clash = Keyboard.validate('summary-cover', 'Ctrl+Shift+F', overrides);
check(!clash.ok && clash.code === 'clash' && clash.other === 'find', 'a key the other action holds is refused and names it');
check(Keyboard.validate('find', 'Ctrl+C', {}).code === 'typing', 'a typing key is refused');
check(Keyboard.validate('find', 'Ctrl+W', {}).code === 'browser', 'a key no page can take from the browser is refused');
check(Keyboard.validate('find', 'Ctrl+Shift+Y', {}).code === 'scanner', 'a Scanner command key is refused');
check(Keyboard.validate('find', 'K', {}).code === 'modifier' && Keyboard.validate('find', 'Ctrl+Alt+K', {}).code === 'modifier', 'a key without Ctrl, or with Alt, is refused');
check(Keyboard.validate('find', 'Ctrl+F1', {}).code === 'unreadable', 'a key that is not a letter, digit or Enter is refused');
const overBrowser = Keyboard.validate('find', 'Ctrl+P', {});
check(overBrowser.ok && overBrowser.browser !== '', 'a browser key a page may take is accepted with what it did named');
check(Keyboard.validate('find', 'Ctrl+K', {}).browser === '', 'a key back on its own default names nothing');

console.log('Turn off and restore');
let off = Keyboard.withBinding({}, 'summary-cover', '');
check(Keyboard.bindings(off)['summary-cover'] === '' && Keyboard.bindings(off).find === 'Ctrl+K', 'Turn off clears only that key');
check(Keyboard.pressed(press('Enter', { ctrlKey: true, shiftKey: true }), off, false) === null, 'a key turned off answers to nothing');
off = Keyboard.withBinding(off, 'summary-cover', null);
check(Keyboard.isDefault(off, 'summary-cover') && Object.keys(off).length === 0, 'Restore default puts the key back and stores nothing');
const taken = Keyboard.withBinding(Keyboard.withBinding({}, 'summary-cover', 'Ctrl+K'), 'find', '');
const restore = Keyboard.validate('find', 'Ctrl+K', taken);
check(!restore.ok && restore.code === 'clash' && restore.other === 'summary-cover', 'restoring onto a key the other action took is refused');
check(Object.keys(Keyboard.withBinding({}, 'find', 'Ctrl+K')).length === 0, 'choosing the default by hand stores nothing');

console.log('Kept across a reload');
const stored = Keyboard.serialise({ find: 'Ctrl+Shift+F', 'summary-cover': '' });
const back = Keyboard.readStored(stored);
check(back.find === 'Ctrl+Shift+F' && back['summary-cover'] === '', 'a changed key and a key turned off read back as they were saved');
check(Keyboard.serialise({}) === null, 'with every key on its default nothing is stored');
const freed = Keyboard.withBinding({}, 'summary-cover', '');
const takeFreed = Keyboard.validate('find', 'Ctrl+Shift+Enter', freed);
const keptFreed = Keyboard.readStored(Keyboard.serialise(Keyboard.withBinding(freed, 'find', takeFreed.chord)));
check(takeFreed.ok && keptFreed.find === 'Ctrl+Shift+Enter' && keptFreed['summary-cover'] === '', 'a key freed by turning another off can be taken, and stays taken after a reload', JSON.stringify(keptFreed));
check(JSON.stringify(Keyboard.readStored('{"find":"Ctrl+Shift+Enter"}')) === '{}', 'a stored key that clashes falls back to its default');
check(JSON.stringify(Keyboard.readStored('{"find":"Ctrl+C","summary-cover":7}')) === '{}' && JSON.stringify(Keyboard.readStored('not json')) === '{}', 'a stored entry edited by hand falls back to its default');

console.log('Settings file');
const saved = {
	a11yTheme: 'dark',
	a11yTips: JSON.stringify({ show: false, last: 'find' }),
	[Keyboard.STORAGE_KEY]: stored,
	a11yAiConfig: JSON.stringify({ key: 'never-exported' }),
};
const file = SettingsFile.build(key => (key in saved ? saved[key] : null), new Date(2026, 11, 1));
check(file.kind === SettingsFile.KIND && file.settings.theme === 'dark' && file.settings.tips.show === false && !('last' in file.settings.tips), 'export carries the theme and Show tips, not the last tip shown');
check(file.settings.keyBindings.find === 'Ctrl+Shift+F' && file.settings.keyBindings['summary-cover'] === '', 'export carries the key changes');
check(!JSON.stringify(file).includes('never-exported'), 'export never carries AI settings');
const read = SettingsFile.read(JSON.stringify(file));
check(read.ok && read.values.keyBindings.overrides.find === 'Ctrl+Shift+F' && read.skipped.length === 0, 'a file reads back to the same keys');
const hostile = SettingsFile.read(JSON.stringify({ kind: SettingsFile.KIND, version: 1, settings: { theme: 'neon', keyBindings: { find: 'Ctrl+W', 'summary-cover': 'Ctrl+K' } } }));
check(hostile.ok && hostile.skipped.includes('theme') && !('theme' in hostile.values), 'an unknown theme is skipped and named');
check(hostile.refusedKeys.includes('find') && hostile.values.keyBindings.overrides['summary-cover'] === undefined && hostile.refusedKeys.includes('summary-cover'), 'imported keys are checked again: a browser key and a clash with the default both keep the default');
const swapped = SettingsFile.read(JSON.stringify({ kind: SettingsFile.KIND, version: 1, settings: { keyBindings: { find: 'Ctrl+Shift+Enter', 'summary-cover': '' } } }));
check(swapped.values.keyBindings.overrides.find === 'Ctrl+Shift+Enter' && swapped.refusedKeys.length === 0, 'a file that turns one key off and gives its default to the other is imported whole');
const reading = { font: 'device', textSize: 150, spacing: 'wider', motion: 'reduce', contrast: 'system', lightColours: 'white', darkColours: 'graphite' };
const readingFile = SettingsFile.build(key => (key === 'a11yReadingSettings' ? JSON.stringify(reading) : null), new Date(2026, 11, 1));
check(JSON.stringify(SettingsFile.read(JSON.stringify(readingFile)).values.reading) === JSON.stringify(reading), 'reading settings read back as they were saved');
check(file.settings.reading.textSize === 100 && file.settings.reading.font === 'default', 'export carries the standard reading settings when none are stored, so an import restores them');
const oddReading = SettingsFile.read(JSON.stringify({ kind: SettingsFile.KIND, version: 1, settings: { reading: { font: 'device', textSize: 500 } } }));
check(oddReading.ok && oddReading.skipped.includes('reading') && !('reading' in oddReading.values), 'reading settings with a text size the Workbench does not offer are skipped whole and named');
check(SettingsFile.read('{"kind":"other","version":1,"settings":{}}').code === 'kind' && SettingsFile.read(JSON.stringify({ kind: SettingsFile.KIND, version: 99, settings: {} })).code === 'version' && SettingsFile.read('nope').code === 'unreadable', 'a file of another kind, a later version or not JSON changes nothing');

if (failures) {
	console.error(`\n${failures} failure(s)`);
	process.exit(1);
}
console.log('\nAll checks passed');
process.exit(0);
