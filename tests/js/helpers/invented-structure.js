/* Invented version 4 report formats for the smokes: one whose browser
   customisation part is a before section, an image, then a part per browser,
   and one generated from the registry that names every value, block, image
   and repeat there is. Nothing in them comes from any organisation's
   report. */
'use strict';

const path = require('path');
const { ROOT } = require('./boot-workbench.js');
const Structure = require(path.join(ROOT, 'app', 'report-structure.js'));

const text = value => ({ kind: 'text', text: value });
const section = (heading, ...parts) => ({ kind: 'section', heading, parts });
const block = name => ({ kind: 'block', block: name });
const repeat = (over, ...parts) => ({ kind: 'repeat', over, parts });

function formatDocument(id, structure, contract) {
	return {
		schema: 'fettle-report-kit-document',
		schemaVersion: 4,
		id,
		label: `Invented ${id}`,
		contract: contract || JSON.parse(require(path.join(ROOT, 'app', 'report-content-contract.js')).rawJson),
		layout: { schema: 'fettle-report-kit-layout', schemaVersion: 1, extends: 'twelve-area' },
		structure,
	};
}

function customisationFormat() {
	return formatDocument('example-structure', {
		numbering: 'decimal',
		parts: [
			section('About this audit',
				text('{tester.names} tested {project.title} in {audit.month}.'),
				{ kind: 'table', columns: [{ heading: 'Detail', width: 1 }, { heading: 'Recorded', width: 3 }], rows: [
					[[text('Address')], [text('{project.address}')]],
					[[text('iOS')], [text('{device.ios}')]],
					[[text('Set up with')], [{ kind: 'list', over: 'browser', items: ['{browser.name} {browser.version}'] }]],
				] }),
			section('Summary', block('summary')),
			Object.assign(section('Browser customisation',
				text('We changed the colours, text size and spacing in each browser.'),
				section('Before', text('The home page as it first opens.'), { kind: 'image', image: 'customisation-before', caption: 'The page before any change' }),
				repeat('browser', section('{browser.name}', text('{browser.customisationResult}'), { kind: 'image', image: 'browser-customisation' }))), { startsOnNewPage: true }),
			section('Issues by severity',
				repeat('severity', section('{severity.name}',
					text('{severity.definition}'),
					Object.assign(repeat('finding', section('{finding.name}', text('Where: {finding.scope}'), block('finding-details'))), { empty: 'We found no issues this severe.' })))),
			section('Results',
				{ kind: 'table', over: 'check', where: { result: ['pass', 'na'] }, columns: [
					{ heading: 'Check', parts: [text('{check.name}')] },
					{ heading: 'Result', parts: [text('{check.result}')] },
					{ heading: 'What we saw', parts: [text('{check.text}'), { kind: 'image', image: 'check-evidence', caption: '{check.name}' }] },
				] }),
			section('What happens next', { kind: 'list', ordered: true, items: ['Fix the most severe issues first.', 'Book a retest.'] }, block('follow-up')),
			section('Pages tested', { kind: 'list', over: 'page', items: ['{page.position}. {page.name}: {page.address}', '{page.reason}'] }),
		],
	});
}

// Every value, block and image under every repeat that can hold it, and
// every nesting the registry allows.
function everyPartFormat() {
	const namesFor = (registry, source) => Object.keys(registry).filter(name => (registry[name].source || null) === source);
	const contents = source => [].concat(
		namesFor(Structure.VALUES, source).map(name => text(`${name}: {${name}}`)),
		namesFor(Structure.BLOCKS, source).map(block),
		namesFor(Structure.IMAGES, source).map(name => ({ kind: 'image', image: name })),
		source ? [text(`Place {${source}.position}`)] : [],
	);
	const sources = Object.keys(Structure.SOURCES);
	return formatDocument('example-every-part', {
		parts: [
			section('Audit', ...contents(null)),
			...sources.map(source => section(`Each ${source}`, repeat(source, section(`${source} {${source}.position}`,
				...contents(source),
				...sources.filter(inner => Structure.SOURCES[inner].within.includes(source))
					.map(inner => section(`${source} and ${inner}`, Object.assign(repeat(inner, ...contents(inner)), { empty: `No ${inner}.` }))))))),
		],
	});
}

module.exports = { text, section, block, repeat, formatDocument, customisationFormat, everyPartFormat };
