'use strict';
// why-test: security – a private or API key must not travel in a setup, a pack or a report
//
// workbench-key-check.js against keys made here in every format
// docs/KEY_CHECK.md lists, and against the ordinary files an audit has.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..', '..');
const KeyCheck = require(path.join(ROOT, 'app', 'workbench-key-check.js'));
const Formats = require(path.join(ROOT, 'app', 'workbench-key-formats.js'));
const { PizZip } = require(path.join(ROOT, 'tools', 'docx-runtime.js')).loadLibraries();

let failures = 0;
const check = (label, good, detail) => {
	console.log(`${good ? 'PASS' : 'FAIL'}: ${label}${good || !detail ? '' : `\n      ${detail}`}`);
	if (!good) failures += 1;
};

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz01234' + '56789';
// Starts with both cases and a digit, so no made-up value can read as words.
const made = length => `aB3x${Array.from({ length: length - 4 }, () => LETTERS[crypto.randomInt(LETTERS.length)]).join('')}`;
const der = (type, options, format) => crypto.generateKeyPairSync(type, options).privateKey.export({ type: format, format: 'der' });
const ed25519 = der('ed25519', {}, 'pkcs8');

const KEYS = {
	'an Ed25519 key': ed25519.toString('base64'),
	'an Ed25519 key in capital hex': ed25519.toString('hex').toUpperCase(),
	'an RSA key with no header': der('rsa', { modulusLength: 2048 }, 'pkcs8').toString('base64'),
	'an older RSA key with no header': der('rsa', { modulusLength: 2048 }, 'pkcs1').toString('base64'),
	'a header broken over two lines': '-----BEGIN\nPRIVATE KEY-----',
	'a PuTTY key file': 'PuTTY-User-Key-File-3: ssh-ed25519',
	'a GitLab token': `glpat-${made(20)}`,
	'a Stripe key': `sk_live_${made(24)}`,
	'a Hugging Face token': `hf_${made(34)}`,
	'an AWS line': `AWS_SECRET_ACCESS_KEY=${made(40)}`,
	'a token setting': `API_TOKEN=${made(24)}`,
	'a client secret': `client_secret: ${made(24)}`,
	'a lower case bearer header': `authorization: bearer ${made(32)}`,
	'a basic sign-in header': `Authorization: Basic ${Buffer.from(`user:${made(8)}`).toString('base64')}`,
	'a link': `https://staging.example/?api_key=${made(24)}`,
	'HTML with a bold label': `<p><strong>API key:</strong> <code>${made(24)}</code></p>`,
	'HTML that colours part of a key': `<span>sk-proj-</span><span>${made(40)}</span>`,
	'an HTML character code': `&#77;${ed25519.toString('base64').slice(1)}`,
	'Markdown': `**API key**: \`${made(24)}\``,
	'a Markdown table': `| API key | ${made(24)} |`,
	'a name with a few words after it': `API key for the staging site: ${made(24)}`,
	'an arrow': `API key → ${made(24)}`,
	'a dash': `Password – ${made(20)}`,
	'brackets': `API key (${made(24)})`,
	'a list': `API keys:\n- ${made(24)}`,
	'dashes from Word': `sk–proj–${made(40)}`,
	'Markdown escapes': `ghp\\_${made(36)}`,
	'a sign-in in an address': `https:/${'/'}tester:${made(20)}@staging.example/`,
	'a CSV row': `API key,${made(24)}`,
	'a CSV column': `Site,Password,Owner\nLive,Ask Sam,Sam\nStaging,${made(24)},Alex`,
	'a Markdown column': `| Site | Password | Owner |\n|---|---|---|\n| Staging | ${made(24)} | Alex |`,
	'an HTML column': `<table><tr><th>Site</th><th>API key</th></tr><tr><td>Staging</td><td>${made(24)}</td></tr></table>`,
	'a key wrapped over lines': `sk-proj-${made(60)}`.replace(/(.{20})/g, '$1\n'),
	'a caption with markup in its label': `Private <c></c>Key: ${made(30)}`,
	'letters and hyphens only': 'API key: AbCdEfGh-IjKlMnOpQrSt-UvWxYzAb',
	'a form field': `<label for="k">API key</label><input id="k" type="text" value="${made(24)}">`,
	'a file name': `Template-glpat-${made(20)}.docx`,
};
['prime256v1', 'secp384r1', 'secp521r1'].forEach(namedCurve => ['pkcs8', 'sec1'].forEach(format => {
	KEYS[`a ${namedCurve} key as ${format}`] = der('ec', { namedCurve }, format).toString('base64');
}));
const missed = Object.keys(KEYS).filter(name => !KeyCheck.inText(KEYS[name]));
check('keys as people write them down are found', missed.length === 0, missed.join(', '));

// ---- every listed format ----

const LISTED = [Formats.MARKED, Formats.MARKED_BY_FETTLE, Formats.BYTES];
const guide = fs.readFileSync(path.join(ROOT, 'docs', 'KEY_CHECK.md'), 'utf8');
const named = guide.slice(guide.indexOf('## Listed formats'), guide.indexOf('## The general rule'))
	.split('\n').filter(line => line.startsWith('- ')).map(line => line.slice(2));
check('docs/KEY_CHECK.md lists the formats the check looks for', named.join('\n') === LISTED.flat().map(([name]) => name).join('\n'));

// A made-up string for a pattern. It reads the few parts of a regular
// expression the list uses.
const pick = from => from[crypto.randomInt(from.length)];
const PRINTABLE = Array.from({ length: 94 }, (_, at) => String.fromCharCode(33 + at));
function madeFor(pattern) {
	let at = 0;
	const one = () => {
		if (pattern[at] === '(') {
			const looks = /^\(\?<?[!=]/.test(pattern.slice(at));
			at += pattern.startsWith('(?', at) ? 3 : 1;
			const text = choice();
			at += 1;
			return () => (looks ? '' : text());
		}
		let source = pattern[at];
		if (source === '[') source = /^\[(?:\\.|[^\]])*\]/.exec(pattern.slice(at))[0];
		else if (source === '\\') source = pattern.slice(at, at + 2);
		at += source.length;
		if (source === '\\s') return () => ' ';
		if (source === '\\b') return () => '';
		const fits = PRINTABLE.filter(letter => new RegExp(`^(?:${source})$`).test(letter));
		const plain = fits.filter(letter => LETTERS.includes(letter));
		return () => pick(plain.length ? plain : fits);
	};
	const several = () => {
		const next = one();
		const count = /^(?:\{(\d+)(,?)(\d*)\}|[?*+])/.exec(pattern.slice(at));
		if (!count) return next;
		at += count[0].length;
		const least = count[1] ? Number(count[1]) : count[0] === '?' ? 0 : 12;
		return () => Array.from({ length: least }, next).join('');
	};
	const inTurn = () => {
		const parts = [];
		while (at < pattern.length && pattern[at] !== '|' && pattern[at] !== ')') parts.push(several());
		return () => parts.map(part => part()).join('');
	};
	function choice() {
		const ways = [inTurn()];
		while (pattern[at] === '|') { at += 1; ways.push(inTurn()); }
		return () => pick(ways)();
	}
	return choice()();
}
const BYTE_KEYS = {
	'Ed25519 or X25519 private key': KEYS['an Ed25519 key'],
	'Elliptic curve private key': KEYS['a prime256v1 key as pkcs8'],
	'Elliptic curve private key, older form': KEYS['a prime256v1 key as sec1'],
	'RSA private key': KEYS['an RSA key with no header'],
	'RSA private key, older form': KEYS['an older RSA key with no header'],
	'OpenSSH private key': Buffer.from(`openssh-key-v1\0${made(200)}`, 'latin1').toString('base64'),
};
const split = (text, by) => { const at = Math.floor(text.length / 2); return text.slice(0, at) + by + text.slice(at); };
const SHAPES = {
	plain: text => text,
	'in a sentence': text => `Use ${text} to sign in.`,
	'joined to a name': text => `staging_${text}`,
	'in a table row': text => `| Staging | ${text} |`,
	'in bold from half way': text => `<p>${split(text.replace(/&/g, '&amp;').replace(/</g, '&lt;'), '</span><strong>')}</strong></p>`,
	'wrapped once': text => split(text, '\n'),
	'wrapped once and indented': text => split(text, '\r\n    '),
	'split by a soft hyphen': text => split(text, '\u00ad'),
	'in a link with its first letter as a code': text => `<a href="https://example.org/?v=&#x${text.charCodeAt(0).toString(16)};${text.slice(1).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;')}">x</a>`,
	'in a web address': text => `https://example.org/?v=${encodeURIComponent(text)}`,
};
const notFound = [];
for (const [name, pattern] of LISTED.flat()) {
	for (let turn = 0; turn < 5; turn += 1) {
		let key = BYTE_KEYS[name];
		// A lookahead is not read, so what it asks for is left to chance.
		while (!key || !(BYTE_KEYS[name] || new RegExp(pattern).test(key))) key = madeFor(pattern);
		for (const [shape, write] of Object.entries(SHAPES)) if (KeyCheck.inText(write(key))?.sure !== true) notFound.push(`${name}, ${shape}`);
	}
}
check(`a key in each of the ${LISTED.flat().length} listed formats is found, whole or split`, notFound.length === 0, Array.from(new Set(notFound)).join(' / '));

// ---- where it says the key is ----

const planted = made(24);
const WHERE = [
	['a line of text', KeyCheck.inText(`# Notes\n\nStaging site\nAPI key: ${planted}\n\nThanks`), 'on line 4'],
	['a wrapped key', KeyCheck.inText(`Notes\n\nglpat-${made(10)}\n${made(10)}\n`), 'on line 4'],
	['a field', KeyCheck.inValue({ pack: { notes: ['Fine', `API key: ${planted}`] } }), 'in the field “notes”'],
	['a field named for a credential', KeyCheck.inValue({ service: { apiKey: 'summer-26' } }), 'in the field “apiKey”'],
	['a private JSON Web Key', KeyCheck.inValue({ keys: [{ kty: 'OKP', d: made(43) }] }), 'in the field “d”'],
	['a table kept as lists', KeyCheck.inValue({ rows: [['Site', 'API key'], ['Staging', planted]] }), 'in the field “rows”'],
	['a field’s own name', KeyCheck.inValue({ [`glpat-${made(20)}`]: 1 }), 'in the name of a field'],
	['a label beside its value', KeyCheck.inValue({ rows: [{ label: 'API key', value: planted }] }), 'in the field “value”'],
	['a file’s name', KeyCheck.inName(`glpat-${made(20)}.docx`), 'in its name'],
];
const misplaced = WHERE.filter(([, found, words]) => !found || KeyCheck.place(found) !== words);
check('a refusal says where the key is', misplaced.length === 0, misplaced.map(([name, found]) => `${name}: ${found && KeyCheck.place(found)}`).join(' / '));

// Each place a Word file keeps text the page does not show in its body.
const run = inner => `<w:p><w:r>${inner}</w:r></w:p>`;
const secret = `sk-proj-${made(40)}`;
const PLACES = {
	'word/header1.xml': run(`<w:t>${secret}</w:t>`),
	'word/comments.xml': `<w:comment w:id="1">${run(`<w:t>${secret}</w:t>`)}</w:comment>`,
	'word/document.xml': `<w:del w:id="1"><w:r><w:delText>${secret}</w:delText></w:r></w:del>`,
	'word/_rels/document.xml.rels': `<Relationship Id="r1" Target="https://staging.example/?token=${made(24)}"/>`,
	'docProps/custom.xml': `<property name="API key"><vt:lpwstr>${made(24)}</vt:lpwstr></property>`,
	'word/settings.xml': `<w:r><w:t>${secret.slice(0, 12)}</w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>${secret.slice(12)}</w:t></w:r>`,
	'word/footnotes.xml': `<w:tc>${run('<w:t>API key</w:t>')}</w:tc><w:tc>${run(`<w:t>${made(24)}</w:t>`)}</w:tc>`,
	'word/endnotes.xml': [['Site', 'Password'], ['Staging', made(24)]].map(row => `<w:tr>${row.map(cell => `<w:tc>${run(`<w:t>${cell}</w:t>`)}</w:tc>`).join('')}</w:tr>`).join(''),
};
const zipOf = parts => {
	const zip = new PizZip();
	Object.entries(parts).forEach(([name, text]) => zip.file(name, text));
	return zip.generate({ type: 'uint8array', compression: 'DEFLATE' });
};
const unread = Object.keys(PLACES).map(name => {
	const found = KeyCheck.inZip(zipOf({ [name]: PLACES[name] }), { PizZip });
	return `${name}: ${found && KeyCheck.place(found)}`;
});
check('a key is found in every part of a Word file, with the part named', unread.join('\n') === [
	'word/header1.xml: in a header',
	'word/comments.xml: in a comment',
	'word/document.xml: in the main text',
	'word/_rels/document.xml.rels: in the address of a link',
	'docProps/custom.xml: in the document properties',
	'word/settings.xml: in a part Word does not show',
	'word/footnotes.xml: in a footnote or endnote',
	'word/endnotes.xml: in a footnote or endnote',
].join('\n'), unread.join(', '));
check('the heading above a key in the main text is named', KeyCheck.place(KeyCheck.inZip(zipOf({
	'word/document.xml': `<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Sign-in details</w:t></w:r></w:p>${run(`<w:t>${secret}</w:t>`)}<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Next</w:t></w:r></w:p>`,
}), { PizZip })) === 'in the main text, under “Sign-in details”');
check('a key is found in a file embedded in a Word file',
	!!KeyCheck.inZip(zipOf({ 'word/embeddings/sheet.xlsx': zipOf({ 'xl/sharedStrings.xml': `<t>${secret}</t>` }) }), { PizZip }));
check('a Word file with no key is let through',
	!KeyCheck.inZip(zipOf({ 'word/header1.xml': run('<w:t>API key</w:t>'), 'word/document.xml': run('<w:t>How we keep keys safe</w:t>') }), { PizZip }));

// ---- the ordinary files an audit has ----

const hex = length => crypto.randomBytes(length).toString('hex').slice(0, length);
const day = () => `2026-${String(1 + crypto.randomInt(12)).padStart(2, '0')}-${String(1 + crypto.randomInt(28)).padStart(2, '0')}`;
const uuid = () => crypto.randomUUID();
const FACTS = [
	() => `Private key: never-share-a-real-one\nAPI key: your-api-key-goes-here\nAPI key: ${'x'.repeat(24)}`,
	() => 'API keys, authentication and documentation\nAccess key\nKeyboardShortcutsGuide\nBearer authentication-scheme\nAuthorization: Basic authentication',
	() => 'Access keys: https://www.w3.org/TR/WCAG22/\nAPI key: https://example.org/docs/getting-started-2026',
	() => `Finding id: ${uuid()}\nKey: ${uuid()}\nPage key: page-${1 + crypto.randomInt(40)}-contact-us`,
	() => `Commit ${hex(40)}\nsha256: ${hex(64)}\nKey: ${hex(40)}\nChecksum key ${hex(64)}`,
	() => `Tested: ${day()}T10:${10 + crypto.randomInt(49)}:00.000Z\nToken expires: ${day()}T10:00:00.000Z\nPassword last changed: ${day()} 09:30:00`,
	() => 'Password: say “sign-in details”.\nThe password field has no visible label.\nToken: the session token is not announced when it expires.',
	() => `Site,Password field,Owner\nApply,Password-label-missing-on-first-visit,${uuid()}\nLogin,Has-a-visible-label,${uuid()}`,
	() => `Password hint missing,${uuid()},img_${hex(10)}.png\nToken expires with no warning | finding-${hex(8)} | ${day()}\nPassword reset ${uuid()}`,
	() => 'Design tokens: --colour-text-primary-on-dark, --space-inline-large\nToken: colour.background.interactive.hover',
	() => 'Secret question: What-was-your-first-street\nCredential manager: autocomplete="current-password"',
	() => `Order number: ${crypto.randomInt(1e9)}-${crypto.randomInt(1e9)}\nPhone: 0191 496 0${100 + crypto.randomInt(800)}\nPostcode: NE1 7RU`,
	() => `Selector: #main > div.css-${hex(6)}-Container:nth-child(${1 + crypto.randomInt(9)}) > a.btn--primary__label`,
	() => `https://www.example.org/apply?step=${crypto.randomInt(9)}&course=BA-History-2026&utm_source=newsletter#key-dates-and-deadlines`,
	() => 'Keyboard: Ctrl+Shift+Alt+ArrowRight moves focus\nKey: Shift+Command+ControlOption+RightArrow\nKey findings: keyboard-inaccessible-navigation-menu',
	() => `Browser: Chrome 143.0.7499.${crypto.randomInt(200)} on Windows 11 (10.0.26200)\nScreen reader: NVDA 2026.1, JAWS 2026.2512.${crypto.randomInt(99)}`,
	() => 'Primary key: customer_account_reference_number\nForeign key: application-form-2026-section-3b\nPublic key: published-on-the-website',
	() => `Contrast 4.53:1 (#${hex(6)} on #${hex(6)}), 1.4.3 Contrast (Minimum), Level AA`,
	() => `Reference: LU/ACC/${2020 + crypto.randomInt(7)}/${crypto.randomInt(9999)}-WCAG22AA, version 3.2.1-beta.${crypto.randomInt(20)}`,
	() => `Cookie: session_consent=accepted; analytics=declined; saved-on=${day()}`,
	() => `File: Screenshot_${day().replace(/-/g, '')}_1034${10 + crypto.randomInt(49)}_password-reset-page.png`,
	() => 'Slovak text in <p lang="sk-SK">Dobrý deň</p> and disk-accessibility-audit-2026-december.docx',
];
const some = () => FACTS.map(fact => [crypto.randomInt(1e6), fact()]).sort((a, b) => a[0] - b[0]).slice(0, 4 + crypto.randomInt(8)).map(([, text]) => text);
const entities = text => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const cells = texts => texts.flatMap(text => text.split('\n')).map(line => { const at = line.indexOf(': '); return at < 0 ? [line, ''] : [line.slice(0, at), line.slice(at + 2)]; });
const picture = () => `data:image/png;base64,${crypto.randomBytes(3000).toString('base64')}`;
const bank = require(path.join(ROOT, 'app', 'question-bank.js'));
const questions = JSON.parse(JSON.stringify(Object.values(bank))).filter(Boolean);
const ORDINARY = {
	'plain text': () => KeyCheck.inText(some().join('\n\n')),
	Markdown: () => KeyCheck.inText(`# Audit notes\n\n${some().map(text => `- **${text.replace(/: /, '**: ')}`).join('\n')}\n\n| Name | Value |\n|---|---|\n${cells(some()).map(row => `| ${row.join(' | ')} |`).join('\n')}`),
	CSV: () => KeyCheck.inText(cells(some()).map((row, at) => [at + 1, ...row, day(), uuid()].map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(',')).join('\r\n')),
	HTML: () => KeyCheck.inText(`<!doctype html><link rel="stylesheet" href="/a.${hex(8)}.css" integrity="sha384-${crypto.randomBytes(48).toString('base64')}"><form><label for="password">Password</label><input id="password" type="password" name="password" autocomplete="current-password" aria-describedby="password-requirements-hint"><input accesskey="s" name="keywords"></form><img alt="" src="${picture()}">${some().map(text => `<p id="${uuid()}">${entities(text)}</p>`).join('')}<table>${cells(some()).map(row => `<tr><td>${row.map(entities).join('</td><td>')}</td></tr>`).join('')}</table>`),
	'a setup or an audit in JSON': () => KeyCheck.inValue({ id: uuid(), saved: `${day()}T09:00:00.000Z`, sha256: hex(64), screenshot: picture(), keyBindings: { find: 'Control+Shift+KeyF', nextQuestion: 'Alt+ArrowDown' }, notes: some(), rows: cells(some()).map(([label, value]) => ({ id: uuid(), label, value })) }),
	'a Word file': () => KeyCheck.inZip(zipOf({
		'word/document.xml': `<w:document>${some().map(text => `<w:p w14:paraId="${hex(8).toUpperCase()}" w:rsidR="00${hex(6).toUpperCase()}">${text.split('\n').map(line => `<w:r><w:t>${entities(line)}</w:t></w:r>`).join('<w:r><w:br/></w:r>')}</w:p>`).join('')}<w:tbl>${cells(some()).map(row => `<w:tr>${row.map(cell => `<w:tc>${run(`<w:t>${entities(cell)}</w:t>`)}</w:tc>`).join('')}</w:tr>`).join('')}</w:tbl></w:document>`,
		'word/comments.xml': run(`<w:t>${entities(some().join(' '))}</w:t>`),
		'docProps/core.xml': `<dc:title>Audit report</dc:title><dcterms:modified>${day()}T10:00:00Z</dcterms:modified><property fmtid="{${uuid().toUpperCase()}}" name="ContentTypeId"><vt:lpwstr>0x010100${hex(32).toUpperCase()}</vt:lpwstr></property>`,
		'word/media/image1.png': crypto.randomBytes(2000),
	}), { PizZip }),
	'a file name': () => KeyCheck.inName(`${pick(['Audit report', 'Password-reset-page', 'Key findings', 'Accessibility_statement', 'Design-tokens'])} ${day()} ${pick([uuid(), hex(12), 'final v2', 'LU-ACC-2026-0417'])}.docx`),
};
const EACH = 200;
const ordinary = { refused: [], asked: [], seen: 0 };
function meet(kind, found) {
	ordinary.seen += 1;
	if (found) ordinary[found.sure ? 'refused' : 'asked'].push(`${kind} ${KeyCheck.place(found)}`);
}
for (const [kind, attempt] of Object.entries(ORDINARY)) for (let turn = 0; turn < EACH; turn += 1) meet(kind, attempt());
meet('the question bank', KeyCheck.inValue(questions));

// What a page's own code, a commit and a long address leave in an audit.
// About 1 random token in 23,000 spells the start of a listed key, which the
// check is right to refuse, so such a token is drawn again.
const KEY_START = /(?<![A-Za-z0-9])(?:[prs]k-|hf_|r8_)/;
const letters = length => {
	const drawn = crypto.randomBytes(length).toString('base64url').slice(0, length);
	return KEY_START.test(drawn) ? letters(length) : drawn;
};
const form = inputs => `<form><label for="p">Password</label><input id="p" type="password" autocomplete="current-password">${inputs}<button>Sign in</button></form>`;
const CODE = {
	'a CSRF field': () => form(`<input type="hidden" name="csrf_token" value="${hex(32)}">`),
	'a Laravel form': () => form(`<input type="hidden" name="_token" value="${letters(40)}">`),
	'a form with its state in it': () => form(`<input name="__RequestVerificationToken" type="hidden" value="CfDJ8${letters(150)}"><input type="hidden" name="__VIEWSTATE" value="/wEP${letters(400)}">`),
	'a Rails page': () => `<meta name="csrf-token" content="${letters(88)}">${form(`<input type="hidden" name="authenticity_token" value="${letters(88)}">`)}`,
	'a Django form': () => form(`<input type="hidden" name="csrfmiddlewaretoken" value="${letters(64)}">`),
	'a Drupal form': () => form(`<input type="hidden" name="form_build_id" value="form-${letters(43)}"><input type="hidden" name="form_token" value="${letters(43)}">`),
	'a commit': () => `Token: ${hex(40)} (the commit that broke it)\n- ${hex(7)} Fix the password label\nSecret question: ${hex(40)}`,
	'an analytics id': () => `Analytics key: ${hex(16)}\nSite key: 6L${letters(38)}`,
	'a hash under a heading': () => `Page,Password,API key\nLogin,sha256-${hex(16)},${hex(64)}\nReset,id-${uuid()},Not-configured-in-docs`,
	'a first column of ids': () => `Key,Value\n${uuid()},Heading missing\n${hex(40)},Label missing\npage-12-settings,Role missing`,
	'a long address': () => `Password page: https://www.example.org/reset?state=${letters(43)}&nonce=${letters(22)}\nKey document: https://docs.example.org/document/d/1${letters(43)}/edit`,
	'a selector': () => `Password: div.Input_root__${hex(6)} > input#password-${hex(8)}\nToken field: input[name="otp"]:nth-of-type(3)`,
	'a label beside an id': () => ({ rows: [{ label: 'Session token', value: uuid() }, { label: 'Password field', value: hex(40) }], tokens: { 'space-4': '1rem' }, password: 'current-password' }),
};
for (const [kind, write] of Object.entries(CODE)) {
	for (let turn = 0; turn < 40; turn += 1) {
		const file = write();
		meet(kind, typeof file === 'string' ? KeyCheck.inText(file) : KeyCheck.inValue(file));
	}
}
const summary = list => Array.from(new Set(list)).slice(0, 5).join(' / ');
check(`${ordinary.seen} made-up ordinary files: ${ordinary.refused.length} refused`, ordinary.refused.length === 0, summary(ordinary.refused));
check(`${ordinary.seen} made-up ordinary files: ${ordinary.asked.length} asked about, at most 1 in 100`, ordinary.asked.length <= ordinary.seen / 100, summary(ordinary.asked));

// ---- a guess is asked about, once ----

const guessing = async () => {
	const kept = new Set();
	const asked = [];
	let answer = false;
	KeyCheck.useAnswers({ has: mark => kept.has(mark), add: mark => kept.add(mark) }, async places => { asked.push(places); return answer; });
	const [first, second] = [made(24), made(24)];
	const text = `API key: ${first}\n\nNotes\nPassword: ${second}`;
	const stopped = await KeyCheck.settle(() => KeyCheck.inText(text));
	check('a guess names every place in one question', JSON.stringify(asked) === '[["on line 1","on line 4"]]', JSON.stringify(asked));
	check('a guess the person stops at is not let through', !!stopped && !stopped.sure && kept.size === 0);
	answer = true;
	const passed = await KeyCheck.settle(() => KeyCheck.inText(text));
	await KeyCheck.settle(() => KeyCheck.inValue({ note: `Moved. ${text}` }));
	check('a guess the person lets through is not asked about again', passed === null && asked.length === 2, JSON.stringify(asked));
	check('what is kept is not the value', !Array.from(kept).some(mark => mark.length > 8 || first.includes(mark) || second.includes(mark)));
	const listed = await KeyCheck.settle(() => KeyCheck.inText(`${text}\nglpat-${made(20)}`));
	check('a listed key beside guesses is refused, with no question', listed.sure && asked.length === 2);
	const third = `API key: ${made(24)}`;
	const changed = await KeyCheck.settle(() => KeyCheck.inText(third));
	check('another value in the same place is asked about', changed === null && asked.length === 3);
	KeyCheck.useAnswers(new Set(), null);
};

// Every template kept in the browser goes through this one check.
const Generate = require(path.join(ROOT, 'app', 'workbench-generate.js'));
const { engineView, parts: setupParts } = require('./helpers/invented-setup.js');
const SetupFile = require(path.join(ROOT, 'app', 'workbench-setup-file.js'));
const { makeTemplate, para } = require('./helpers/invented-templates.js');

(async () => {
	const hosted = setupParts();
	const writeSetting = (name, value) => SetupFile.write({
		parts: { checks: { ...hosted.checks, [name]: value } },
	}, { view: engineView });
	const gitHub = `gh${'p_'}${'A'.repeat(30)}`;
	const accessKey = `AK${'IA'}${'F'.repeat(16)}`;
	const wrapped = await Promise.all([
		`Routine notes\n${gitHub.slice(0, 2)}\n  ${gitHub.slice(2)}`,
		`Routine notes\n${accessKey.slice(0, 10)}\n${accessKey.slice(10)}\nNext steps`,
	].map(value => writeSetting('notes', value)));
	check('a listed key split across two lines is refused in shared settings', wrapped.every(result => result.code === 'key'));
	const privatePart = 'B'.repeat(43);
	const jsonWebKeys = [`{“kty”: “OKP”, “d”: “${privatePart}”}`, `{""kty"": ""OKP"", ""d"": ""${privatePart}""}`,
		`{'kty': 'OKP', 'd': '${privatePart}'}`, `{‘kty’: ‘OKP’, ‘d’: ‘${privatePart}’}`];
	const quoteResults = await Promise.all(jsonWebKeys.map(value => writeSetting('notes', value)));
	check('a private JSON Web Key in single, curly or doubled quotes is refused in shared settings',
		quoteResults.every(result => result.code === 'key'));
	const mixed = `gh${'p_'}${'A1'.repeat(18)}`;
	const tabbed = await Promise.all([[gitHub, 2], [gitHub, 3], [mixed, 3], [mixed, 20], [mixed, 36]]
		.map(([key, at]) => writeSetting('notes', `Token ${key.slice(0, at)}\t${key.slice(at)}`)));
	check('a listed key split by a tab is refused in shared settings', tabbed.every(result => result.code === 'key'));
	const guid = [8, 4, 4, 4, 12].map(length => 'C'.repeat(length)).join('-');
	const webhook = `HTTPS://EXAMPLE.WEBHOOK.OFFICE.COM/WEBHOOKB2/${guid}@${guid}/INCOMINGWEBHOOK/${'D'.repeat(32)}`;
	const teams = await writeSetting('notes', webhook);
	check('a capitalised Microsoft Teams webhook is refused in shared settings', teams.code === 'key');
	const normalField = await writeSetting('notes', gitHub);
	const fragments = [`gh${'p_'}`, 'AAAAAA', 'noteAAAAAA'];
	const fragmentResults = await Promise.all(fragments.map(fragment => writeSetting(fragment, gitHub)));
	const normalRefusal = JSON.stringify(normalField);
	const listedKind = Formats.MARKED.find(([name]) => name === 'GitHub token')[0];
	check('the refusal keeps key fragments out of the message even when pasted into a field name',
		fragmentResults.every(result => result.code === 'key' && !fragments.some(fragment => JSON.stringify(result).includes(fragment))));
	check('the refusal names the listed kind and a safe field',
		normalField.code === 'key' && normalRefusal.includes(listedKind) && normalRefusal.includes('notes')
		&& fragments.every(fragment => !normalRefusal.includes(fragment)));

	const ordinarySettings = [
		{ notes: 'Use the Tab key to move between fields.' },
		{ notes: 'Check that the sign in button has a name.' },
		{ notes: 'Put the site title before the page heading.' },
		{ notes: 'The link opens in the current window.' },
		{ notes: 'Ask the service owner for access before testing.' },
		{ notes: 'Try again at the default zoom once the page loads.' },
		{ settings: { shortcuts: { find: 'Control+Shift+F' }, password: 'current-password' } },
		{ notes: `https://docs.example.test/guides/${'accessibility/'.repeat(12)}index.html?section=keyboard` },
		{ notes: 'if (event.key === "Escape") dialog.close();' },
		{ notes: 'const key = Object.keys(settings).find(name => name === "theme");' },
		{ notes: '{"kty": "OKP", "x": "public example text"}' },
		{ notes: '{\'kty\': \'OKP\', \'x\': \'public example text\'}' },
		{ notes: `Page\tCriterion\tResult\nHome\t1.4.3\tFail\nsk-12\tcolour-contrast\tHome page\npk-7\tsearch-results-page\t1234567` },
		{ notes: 'A list of GitHub models:\ngh\np_tools is the heading.' },
	];
	check('ordinary settings, long links and code samples pass the key check',
		ordinarySettings.every(value => KeyCheck.inValue(value) === null));

	const body = para('{{@body}}');
	const withFragmentHeading = await Generate.keepTemplate(engineView, null, {
		name: 'Template.docx', bytes: makeTemplate({ body: para(fragments[1], 'Heading1') + para(gitHub) + body }),
	});
	check('a template refusal gives the location without showing a key fragment used as a heading',
		withFragmentHeading.code === 'key' && !JSON.stringify(withFragmentHeading).includes(fragments[1]));
	const kept = header => Generate.keepTemplate(engineView, null, { name: 'Template.docx', bytes: makeTemplate({ body, header: para(header) }) });
	const [held, clean] = [await kept(secret), await kept('Example Services')];
	check('a template with a key in its header is not kept', !held.ok && held.code === 'key', JSON.stringify(held));
	check('the refusal names the header and not the key', /in a header/.test(held.errors[0].message) && !JSON.stringify(held).includes(secret), JSON.stringify(held));
	check('the same template without the key is kept', clean.ok, JSON.stringify(clean.errors));
	const damaged = new PizZip(makeTemplate({ body, header: para(secret) }));
	const parts = damaged.files;
	damaged.files = Object.assign({ 'word/embeddings/sheet.xlsx': new PizZip().file('word/embeddings/sheet.xlsx', 'PK\x03\x04 broken').files['word/embeddings/sheet.xlsx'] }, parts);
	const unread = await Generate.keepTemplate(engineView, null, { name: 'Template.docx', bytes: damaged.generate({ type: 'uint8array' }) });
	check('a template with a part that can’t be read is not kept', unread.code === 'unchecked', JSON.stringify(unread.code));
	await guessing();

	// A pack is checked when it is opened, built and signed.
	const TeamPack = require(path.join(ROOT, 'app', 'workbench-team-pack.js'));
	const TeamBundle = require(path.join(ROOT, 'app', 'workbench-team-bundle.js'));
	const view = Object.assign(Object.create(engineView), { WorkbenchQuestionPack: require(path.join(ROOT, 'app', 'workbench-question-pack.js')) });
	const bundleWith = tip => ({
		format: TeamBundle.BUNDLE_FORMAT, version: 2, name: 'Example Services', publisher: 'example.com', revision: 1,
		questionPacks: [{ schema: 'fettle-question-pack', schemaVersion: 1, id: 'example', layer: 'organisation', version: 1,
			operations: [{ op: 'reword', questionId: 'q-p1-links-meaningful', tip }] }],
	});
	const opened = async tip => TeamPack.checkContent(view, bundleWith(tip), null);
	const [packHeld, packClean] = [await opened(`Staging password: ${made(24)}`), await opened('Read each link on its own.')];
	check('a pack with a password in a question is stopped, with the field named', !packHeld.ok && !!packHeld.guess && /in the field “tip”/.test(packHeld.errors[0]), JSON.stringify(packHeld));
	check('the same pack without it is used', packClean.ok, JSON.stringify(packClean));
	const packListed = await opened(`Staging: ${gitHub}`);
	const { kind } = KeyCheck.inValue({ notes: gitHub });
	check('a pack or a Word template holding a listed key names its kind and not the key', !!kind
		&& packListed.errors[0].includes(kind) && !JSON.stringify(packListed).includes(gitHub)
		&& (await kept(gitHub)).kind === kind, JSON.stringify([kind, packListed]));
	process.exit(failures ? 1 : 0);
})();
