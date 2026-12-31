'use strict';

/* why-test: logic – the lang-tag check, the language guess and the link-cue judgement decide which pages, passages and links the language (3.1.1, 3.1.2), colour (1.4.1) and new-tab checks put in front of the auditor, and which answer each proposes

   Smoke test for ScannerTextLanguage and ScannerLinkCues. Each table row is
   an input and the result BCP 47, the sample's real language or WCAG's
   G183 says it should have, not one computed by the module. The sample
   sentences are written for this test.
   Run with: node extension/tests/smoke_text_language.js */

const path = require('path');
const ScannerTextLanguage = require(path.join(__dirname, '..', 'shared', 'text-language.js'));
const ScannerLinkCues = require(path.join(__dirname, '..', 'shared', 'link-cues.js'));

let failures = 0;
function check(label, condition, detail) {
	if (condition) console.log(`PASS: ${label}`);
	else {
		failures += 1;
		console.error(`FAIL: ${label}${detail ? ` – ${detail}` : ''}`);
	}
}

// ---- lang values: [value, state, reason or primary subtag] ----
const TAGS = [
	['en', 'valid', 'en'],
	['en-GB', 'valid', 'en'],
	['EN-gb', 'valid', 'en'],
	['cy-GB', 'valid', 'cy'],
	['es-419', 'valid', 'es'],
	['zh-Hant-TW', 'valid', 'zh'],
	['sr-Latn-RS', 'valid', 'sr'],
	['de-DE-1996', 'valid', 'de'],
	['zh-yue-HK', 'valid', 'zh'],
	['en-GB-x-house', 'valid', 'en'],
	['en-GB-oed', 'valid', 'en'],
	['', 'missing', 'missing'],
	['   ', 'missing', 'missing'],
	['en_GB', 'invalid', 'separator'],
	['en GB', 'invalid', 'separator'],
	['english', 'invalid', 'syntax'],
	['e', 'invalid', 'syntax'],
	['en-', 'invalid', 'syntax'],
	['12', 'invalid', 'syntax'],
	['en-GB-', 'invalid', 'syntax'],
	['x-klingon', 'invalid', 'private'],
	['und', 'invalid', 'notLanguage'],
	['zxx', 'invalid', 'notLanguage'],
	['de-1996-1996', 'invalid', 'repeated'],
	['en-a-bbb-a-ccc', 'invalid', 'repeated'],
];
TAGS.forEach(([value, state, detail]) => {
	const result = ScannerTextLanguage.checkLanguageTag(value);
	const got = state === 'valid' ? result.primary : result.reason;
	check(`lang="${value}" is ${state} (${detail})`, result.state === state && got === detail, JSON.stringify(result));
});

// ---- Language guesses: [label, text, expected language, confident] ----
// An expected '' with confident false means the guess must not claim one.
const SAMPLES = [
	['English', 'The council will collect your bins on the first Monday of each month, so please leave them at the kerb by seven.', 'en', true],
	['English notice', 'You can apply for a parking permit online. It takes about ten minutes and you will need your vehicle registration number.', 'en', true],
	['English with loanwords', 'We met at a little cafe for a rendezvous before the ballet and the opera.', 'en', true],
	['French', 'Nous vous remercions de votre visite et nous espérons vous revoir bientôt sur notre site pour de nouvelles offres.', 'fr', true],
	['German', 'Wir freuen uns über Ihren Besuch und hoffen, dass Sie bald wieder auf unserer Seite vorbeischauen, um neue Angebote zu finden.', 'de', true],
	['Spanish', 'Gracias por visitar nuestra página. Esperamos que vuelva pronto para conocer las nuevas ofertas que tenemos para usted.', 'es', true],
	['Italian', 'Grazie per la visita al nostro sito. Speriamo di rivederti presto per scoprire le nuove offerte che abbiamo per te.', 'it', true],
	['Dutch', 'Bedankt voor uw bezoek aan onze website. We hopen u snel weer te zien om de nieuwe aanbiedingen te ontdekken die wij hebben.', 'nl', true],
	['Portuguese', 'Obrigado pela sua visita ao nosso site. Esperamos que volte em breve para conhecer as novas ofertas que temos para você.', 'pt', true],
	['Swedish', 'Tack för ditt besök på vår webbplats. Vi hoppas att du snart kommer tillbaka för att se de nya erbjudandena som vi har.', 'sv', true],
	['Danish', 'Tak for dit besøg på vores hjemmeside. Vi håber, at du snart kommer tilbage for at se de nye tilbud, som vi har til dig.', 'da', true],
	['Polish', 'Dziękujemy za odwiedzenie naszej strony. Mamy nadzieję, że wkrótce wrócisz, aby zobaczyć nowe oferty, które mamy dla ciebie.', 'pl', true],
	['Welsh', 'Diolch am ymweld â’n gwefan. Rydym yn gobeithio y byddwch yn dod yn ôl yn fuan i weld y cynigion newydd sydd gennym i chi.', 'cy', true],
	['Greek', 'Ευχαριστούμε για την επίσκεψή σας στον ιστότοπό μας.', 'el', true],
	['too short', 'Bonjour à tous', '', false],
	['numbers only', '0161 496 0000 – 9am to 5pm', '', false],
];
SAMPLES.forEach(([label, text, language, confident]) => {
	const guess = ScannerTextLanguage.guessLanguage(text);
	const ok = confident ? guess.confident && guess.language === language : !guess.confident;
	check(`${label} reads as ${confident ? language : 'unsure'}`, ok, JSON.stringify({ language: guess.language, confident: guess.confident, top: guess.scores.slice(0, 2) }));
});

// Norwegian Bokmål and Danish share most short words: a Norwegian passage
// may be unsure, but never confidently Danish.
{
	const guess = ScannerTextLanguage.guessLanguage('Takk for besøket på nettstedet vårt. Vi håper at du snart kommer tilbake for å se de nye tilbudene som vi har til deg.');
	check('Norwegian is never read confidently as Danish', !(guess.confident && guess.language === 'da'), JSON.stringify(guess.scores.slice(0, 2)));
}

// ---- Declared against guessed: [declared, text, expected] ----
const FRENCH = SAMPLES.find(row => row[0] === 'French')[1];
const ENGLISH = SAMPLES.find(row => row[0] === 'English')[1];
const COMPARE = [
	['en-GB', ENGLISH, 'agrees'],
	['fr', ENGLISH, 'differs'],
	['en', FRENCH, 'differs'],
	['fr-CA', FRENCH, 'agrees'],
	['nb', 'Vi håper at du snart kommer tilbake for å se de nye tilbudene som vi har til deg, og at du vil like dem.', 'unsure-or-agrees'],
	['ru', ENGLISH, 'differs'],
	['en', 'Ευχαριστούμε για την επίσκεψή σας στον ιστότοπό μας.', 'differs'],
	['tr', FRENCH, 'unsure'],
	['en', 'Bonjour à tous', 'unsure'],
];
COMPARE.forEach(([declared, text, expected]) => {
	const got = ScannerTextLanguage.compareLanguage(declared, ScannerTextLanguage.guessLanguage(text));
	const ok = expected === 'unsure-or-agrees' ? got !== 'differs' : got === expected;
	check(`lang="${declared}" against "${text.slice(0, 24)}…" ${expected}`, ok, got);
});

// ---- Proposals ----
// Romanian is not one of the twelve languages the word lists hold.
const ROMANIAN = Array(4).fill('Dacă aveți nevoie de acest document în altă limbă sau într-un format diferit, vă rugăm să ne contactați prin telefon sau să vizitați biroul nostru.').join(' ');
const pageCases = [
	['missing lang', { lang: '', guess: ScannerTextLanguage.guessLanguage(ENGLISH) }, 'no'],
	['invalid lang', { lang: 'en_GB', guess: ScannerTextLanguage.guessLanguage(ENGLISH) }, 'no'],
	['lang agrees', { lang: 'en-GB', guess: ScannerTextLanguage.guessLanguage(ENGLISH) }, 'yes'],
	['lang and text differ', { lang: 'fr', guess: ScannerTextLanguage.guessLanguage(ENGLISH) }, 'no'],
	['too little text to tell', { lang: 'fr', guess: ScannerTextLanguage.guessLanguage('Bonjour à tous') }, 'yes'],
	['long text in a language the lists do not hold, declared English', { lang: 'en', guess: ScannerTextLanguage.guessLanguage(ROMANIAN) }, 'no'],
	['long text in a language the lists do not hold, declared as that language', { lang: 'ro', guess: ScannerTextLanguage.guessLanguage(ROMANIAN) }, null],
];
pageCases.forEach(([label, facts, proposed]) => {
	check(`page language: ${label} proposes ${proposed}`, ScannerTextLanguage.pageLanguageReading(facts).proposed === proposed);
});
check('page language: an xml:lang that differs from lang is noted',
	ScannerTextLanguage.pageLanguageReading({ lang: 'en', xmlLang: 'fr', guess: null }).xmlDiffers === true);
check('language of parts: a flagged part proposes no',
	ScannerTextLanguage.languagePartsReading({ parts: [{ flag: 'unmarked' }, { flag: '' }] }).proposed === 'no');
check('language of parts: marked parts alone propose nothing',
	ScannerTextLanguage.languagePartsReading({ parts: [{ flag: '' }] }).proposed === null);

// ---- Link cues: [label, link style, surrounding style, verdict, cues] ----
const TEXT = { color: 'rgb(51, 51, 51)', textDecorationLine: 'none', fontWeight: '400', fontStyle: 'normal', borderBottomStyle: 'none', borderBottomWidth: '0px', boxShadow: 'none', backgroundColor: 'rgb(255, 255, 255)' };
const plain = extra => Object.assign({ textDecorationLine: 'none', fontWeight: '400', fontStyle: 'normal', borderBottomStyle: 'none', borderBottomWidth: '0px', boxShadow: 'none', backgroundColor: 'rgba(0, 0, 0, 0)', backgroundImage: 'none' }, extra);
const LINKS = [
	// #333 text and #0b0c0c-ish blue are close in luminance.
	['colour alone, dark blue in dark grey text', plain({ color: 'rgb(29, 112, 184)' }), TEXT, 'low', []],
	['colour alone, same colour', plain({ color: 'rgb(51, 51, 51)' }), TEXT, 'low', []],
	['colour alone, light blue in black text', plain({ color: 'rgb(0, 153, 255)' }), Object.assign({}, TEXT, { color: 'rgb(0, 0, 0)' }), 'contrast', []],
	['colour alone, colour not readable', plain({ color: 'oklch(0.5 0.1 250)' }), TEXT, 'unmeasured', []],
	['underlined', plain({ color: 'rgb(29, 112, 184)', textDecorationLine: 'underline', textDecorationColor: 'rgb(29, 112, 184)' }), TEXT, 'cue', ['underline']],
	['underline drawn in a transparent colour', plain({ color: 'rgb(29, 112, 184)', textDecorationLine: 'underline', textDecorationColor: 'rgba(0, 0, 0, 0)' }), TEXT, 'low', []],
	['underline in text that is underlined too', plain({ color: 'rgb(29, 112, 184)', textDecorationLine: 'underline' }), Object.assign({}, TEXT, { textDecorationLine: 'underline' }), 'low', []],
	['underline on an element inside the link', plain({ color: 'rgb(29, 112, 184)', innerUnderline: true }), TEXT, 'cue', ['underline']],
	['bottom border', plain({ color: 'rgb(29, 112, 184)', borderBottomStyle: 'solid', borderBottomWidth: '1px', borderBottomColor: 'rgb(29, 112, 184)' }), TEXT, 'cue', ['border']],
	['bold in regular text', plain({ color: 'rgb(29, 112, 184)', fontWeight: '700' }), TEXT, 'cue', ['weight']],
	['semi-bold in regular text', plain({ color: 'rgb(29, 112, 184)', fontWeight: '500' }), TEXT, 'low', []],
	['italic in roman text', plain({ color: 'rgb(29, 112, 184)', fontStyle: 'italic' }), TEXT, 'cue', ['italic']],
	['dark background in white text area', plain({ color: 'rgb(255, 255, 255)', backgroundColor: 'rgb(29, 112, 184)' }), TEXT, 'cue', ['background']],
	['faint background', plain({ color: 'rgb(29, 112, 184)', backgroundColor: 'rgb(245, 245, 245)' }), TEXT, 'low', []],
	['gradient underline', plain({ color: 'rgb(29, 112, 184)', backgroundImage: 'linear-gradient(currentcolor, currentcolor)' }), TEXT, 'cue', ['background']],
];
LINKS.forEach(([label, link, around, verdict, cues]) => {
	const result = ScannerLinkCues.judgeLinkCue(link, around);
	check(`link ${label}: ${verdict}`, result.verdict === verdict && JSON.stringify(result.cues) === JSON.stringify(cues), JSON.stringify(result));
});
check('a ratio just under 3:1 never shows as 3.0', ScannerLinkCues.formatLinkRatio(2.98) === '2.98');

// ---- New-tab warnings: [text, warns] ----
const WARNINGS = [
	['Annual report (opens in a new tab)', true],
	['Annual report (opens in new window)', true],
	['Annual report, new tab', true],
	['Rapport annuel (nouvelle fenêtre)', true],
	['Jahresbericht (öffnet in neuem Tab)', true],
	['Adroddiad blynyddol (yn agor mewn tab newydd)', true],
	['Annual report', false],
	['Read the news', false],
	['External link', false],
];
WARNINGS.forEach(([text, warns]) => check(`"${text}" ${warns ? 'warns' : 'does not warn'} of a new tab`, ScannerLinkCues.warnsOfNewWindow(text) === warns));
check('a warning only in the title is a description warning',
	ScannerLinkCues.newWindowWarning({ name: 'Annual report', visibleText: 'Annual report', description: 'Opens in a new tab' }) === 'description');
check('a link that warns nowhere proposes yes',
	ScannerLinkCues.newWindowReading({ rows: [{ warning: '' }, { warning: 'name' }], total: 2 }).proposed === 'yes');
check('links that all warn propose nothing',
	ScannerLinkCues.newWindowReading({ rows: [{ warning: 'name' }], total: 1 }).proposed === null);

if (failures) {
	console.error(`\n${failures} text-language check(s) failed.`);
	process.exit(1);
}
console.log('\nAll text-language checks passed.');
process.exit(0);
