// why-test: accessibility guard – a colour choice that drops under its contrast minimum makes Auditpad unreadable for the people who picked it
'use strict';

const fs = require('fs');
const path = require('path');
const { contrastRatio } = require('../../app/workbench-profile.js');
const ReadingSettings = require('../../app/reading-settings.js');

const ROOT = path.join(__dirname, '..', '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const products = {
	Workbench: read('app/style.css'),
	Scanner: read('extension/sidepanel/sidepanel.css'),
};
const palettes = read('app/palettes.css');

let failures = 0;
function check(name, passed, detail = '') {
	console.log(`${passed ? 'PASS' : 'FAIL'}: ${name}${passed ? '' : ` – ${detail}`}`);
	if (!passed) failures += 1;
}

function block(css, selector) {
	const at = css.indexOf(`${selector} {`);
	if (at < 0) return null;
	const body = css.slice(css.indexOf('{', at) + 1, css.indexOf('}', at));
	return Object.fromEntries([...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(match => [match[1], match[2].trim()]));
}

function resolve(tokens, name) {
	const value = tokens[`--${name}`];
	const alias = /^var\(--([\w-]+)\)$/.exec(value || '');
	return alias ? resolve(tokens, alias[1]) : value;
}

const GROUNDS = ['bg', 'bg-card', 'bg-input', 'bg-hover', 'bg-code', 'bg-subtle', 'surface-pop'];
const MAIN_GROUNDS = ['bg', 'bg-card', 'surface-pop'];
const across = (texts, grounds, minimum) => texts.flatMap(text => grounds.map(ground => [text, ground, minimum]));
const PAIRS = [
	...across(['text', 'text-secondary', 'text-muted'], GROUNDS, 4.5),
	...across(['accent', 'signature', 'pass', 'fail', 'ai', 'link-report', 'link-visited'], MAIN_GROUNDS, 4.5),
	...[
		['text', 'bg-pressed'], ['text', 'accent-bg'], ['text-on-accent', 'accent-fill'], ['text-on-accent', 'accent-hover'],
		['on-signature', 'signature'], ['on-signature', 'signature-hover'], ['on-status', 'fail-fill'], ['on-status', 'pass'],
		['pass', 'pass-bg'], ['fail', 'fail-bg'], ['text', 'pass-bg'], ['text', 'fail-bg'], ['warning-text', 'warning-bg'],
		['advisory-text', 'advisory-bg'], ['ai', 'ai-bg'], ['ai', 'ai-bg-hover'], ['text', 'ai-bg'], ['badge-text', 'badge-bg'],
		['on-selection', 'selection'],
	].map(([text, ground]) => [text, ground, 4.5]),
	['disabled-text', 'disabled-bg', 3],
	...across(['border-control', 'ring', 'warning-border'], ['bg', 'bg-card', 'bg-input', 'surface-pop'], 3),
];

const CHOICES = [
	...ReadingSettings.LIGHT_COLOURS.map(name => ({ theme: 'light', name, stock: ReadingSettings.DEFAULTS.lightColours })),
	...ReadingSettings.DARK_COLOURS.map(name => ({ theme: 'dark', name, stock: ReadingSettings.DEFAULTS.darkColours })),
];

const written = [...palettes.matchAll(/^:root\[data-theme='(light|dark)'\]\[data-(light|dark)-colours='(\w+)'\]/gm)].map(match => `${match[1]} ${match[2]} ${match[3]}`).sort();
const offered = CHOICES.filter(choice => choice.name !== choice.stock).map(choice => `${choice.theme} ${choice.theme} ${choice.name}`).sort();
check('the stylesheet holds the colour choices the settings offer, and no others', written.join() === offered.join(), `${written} beside ${offered}`);

for (const { theme, name, stock } of CHOICES) {
	const attribute = `[data-${theme}-colours='${name}']`;
	const chosen = name === stock ? {} : block(palettes, `:root[data-theme='${theme}']${attribute}`);
	if (name !== stock) {
		const device = block(palettes, `:root:not([data-theme])${attribute}`);
		check(`${name}: the device-theme copy matches the chosen-theme one`, JSON.stringify(device) === JSON.stringify(chosen), 'the copies differ');
	}
	for (const [product, css] of Object.entries(products)) {
		const light = block(css, ':root');
		const dark = theme === 'dark'
			? (product === 'Scanner'
				? Object.fromEntries(Object.entries(light).filter(([token]) => token.startsWith('--dark-')).map(([token, value]) => [token.replace('--dark-', '--'), value]))
				: block(css, ":root[data-theme='dark']"))
			: {};
		const tokens = { ...light, ...dark, ...chosen };
		const present = PAIRS.filter(([text, ground]) => resolve(tokens, text) && resolve(tokens, ground));
		const misses = present
			.map(([text, ground, minimum]) => ({ text, ground, minimum, ratio: contrastRatio(resolve(tokens, text), resolve(tokens, ground)) }))
			.filter(pair => pair.ratio === null || pair.ratio < pair.minimum);
		check(`${name} in the ${product}: every pair meets its contrast minimum`, present.length > 50 && misses.length === 0,
			`${present.length} pairs measured; ${misses.map(pair => `${pair.text} on ${pair.ground} ${pair.ratio === null ? 'not a hex colour' : `${pair.ratio.toFixed(2)}:1, needs ${pair.minimum}:1`}`).join('; ')}`);
		if (product === 'Workbench') {
			check(`${name}: every pair is measured`, present.length === PAIRS.length, `${present.length} of ${PAIRS.length}`);
			const sample = block(palettes, `[data-palette-sample='${name}']`) || {};
			const wrong = Object.keys(sample).filter(token => sample[token] !== resolve(tokens, token.slice(2)));
			check(`${name}: its picture in Settings shows its own colours`, Object.keys(sample).length > 10 && wrong.length === 0, wrong.join(', '));
		}
		const ring = Math.min(...['bg', 'bg-card'].map(ground => contrastRatio(resolve(tokens, 'ring'), resolve(tokens, ground))));
		check(`${name} in the ${product}: the focus ring stays strong`, ring >= (theme === 'dark' ? 8 : 4.5), `${ring.toFixed(2)}:1`);
	}
}

if (failures) {
	console.error(`\n${failures} palette check(s) failed.`);
	process.exit(1);
}
console.log('\nAll palette checks passed.');
