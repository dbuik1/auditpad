/* Smoke test — workbench-sample-page-list.js, the parser for a pasted list of sample pages.
   why-test: logic – parsing a pasted list into sample pages has many input shapes and a duplicate rule
   Drives the module directly in Node from one table: each row is an input, the
   options it is parsed with and the entries, as [name, url, nameDerived, inSample],
   and the counts it must give.
   Run: node tests/js/smoke_sample_page_list.js */
'use strict';

const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const { parseSamplePageList } = require(path.join(ROOT, 'app', 'workbench-sample-page-list.js'));

let failures = 0;
function check(label, condition) {
	if (condition) { console.log(`PASS: ${label}`); }
	else { failures += 1; console.error(`FAIL: ${label}`); }
}

const O = 'https://example.org';

// 250 addresses, the first 200 of them already in the sample.
const pages250 = Array.from({ length: 250 }, (_, i) => ({ name: `P${i}`, url: `${O}/p${i}` }));
const repasted = pages250.map(page => page.url).join('\n');
const repastedEntries = pages250.map((page, i) => [page.name, page.url, true, i < 200]);

// [label, input, options, entries, repeatedCount, leftOutCount]
const TABLE = [
	['two addresses on two lines get derived names', `${O}/about\n${O}/pricing`, {},
		[['About', `${O}/about`, true, false], ['Pricing', `${O}/pricing`, true, false]], 0, 0],
	['a name before its address', `About us, ${O}/about`, {},
		[['About us', `${O}/about`, false, false]], 0, 0],
	['a name after its address', `${O}/about, About us`, {},
		[['About us', `${O}/about`, false, false]], 0, 0],
	['a tab separates name and address', `Home\t${O}/`, {},
		[['Home', `${O}/`, false, false]], 0, 0],
	['a Markdown link', `[Contact](${O}/contact)`, {},
		[['Contact', `${O}/contact`, false, false]], 0, 0],
	['list markers are stripped', `- ${O}/a\n1. ${O}/b`, {},
		[['A', `${O}/a`, true, false], ['B', `${O}/b`, true, false]], 0, 0],
	['a bare domain with a path gets https', 'example.org/contact', {},
		[['Contact', `${O}/contact`, true, false]], 0, 0],
	['a www address gets https and a host name', 'www.example.org', {},
		[['example.org', 'https://www.example.org', true, false]], 0, 0],
	['localhost gets http', 'localhost:3000/x', {},
		[['X', 'http://localhost:3000/x', true, false]], 0, 0],
	['a dotted word in a name is not an address', `Node.js guide, ${O}/node`, {},
		[['Node.js guide', `${O}/node`, false, false]], 0, 0],
	['a javascript token is a name', 'javascript:alert(1)', {},
		[['javascript:alert(1)', '', false, false]], 0, 0],
	['a mailto token is a name', 'mailto:someone@example.org', {},
		[['mailto:someone@example.org', '', false, false]], 0, 0],
	['an existing page with the same address is marked', 'https://EXAMPLE.org/contact#top',
		{ existingPages: [{ name: 'Contact', url: `${O}/contact/` }] },
		[['Contact', 'https://EXAMPLE.org/contact#top', true, true]], 0, 0],
	['the same address twice is counted once', `${O}/a\n${O}/a`, {},
		[['A', `${O}/a`, true, false]], 1, 0],
	['a header row is skipped', `Name,URL\nHome,${O}/`, {},
		[['Home', `${O}/`, false, false]], 0, 0],
	['a quoted cell keeps its comma', `"Services, online",${O}/online`, {},
		[['Services, online', `${O}/online`, false, false]], 0, 0],
	['a doubled quote inside a quoted cell is one quote', `"The ""main"" page",${O}/m`, {},
		[['The "main" page', `${O}/m`, false, false]], 0, 0],
	['the limit cuts and counts', `${O}/a\n${O}/b\n${O}/c`, { limit: 2 },
		[['A', `${O}/a`, true, false], ['B', `${O}/b`, true, false]], 0, 1],
	['repeats are removed before the limit counts', `${O}/a\n${O}/a\n${O}/b\n${O}/c`, { limit: 2 },
		[['A', `${O}/a`, true, false], ['B', `${O}/b`, true, false]], 1, 1],
	['pages already in the sample do not count towards the limit', repasted,
		{ existingPages: pages250.slice(0, 200) }, repastedEntries, 0, 0],
	['a name alone has no address', 'Login screen', {},
		[['Login screen', '', false, false]], 0, 0],
	['a name alone matches an existing name without an address', 'Login screen',
		{ existingPages: [{ name: 'login screen', url: '' }] },
		[['Login screen', '', false, true]], 0, 0],
	['a name alone is not the page of an address with that name', 'Login screen',
		{ existingPages: [{ name: 'Login screen', url: `${O}/login` }] },
		[['Login screen', '', false, false]], 0, 0],
	['the same name alone twice is counted once', 'Login screen\nlogin SCREEN', {},
		[['Login screen', '', false, false]], 1, 0],
	['two addresses on one line', `${O}/a ${O}/b`, {},
		[['A', `${O}/a`, true, false], ['B', `${O}/b`, true, false]], 0, 0],
	['wrapping and trailing marks are stripped', `<${O}/a>.`, {},
		[['A', `${O}/a`, true, false]], 0, 0],
	['an extension is removed from a derived name', `${O}/about-us.html`, {},
		[['About us', `${O}/about-us.html`, true, false]], 0, 0],
	['a derived name is percent-decoded', `${O}/caf%C3%A9`, {},
		[['Café', `${O}/caf%C3%A9`, true, false]], 0, 0],
	['an invalid escape keeps the raw segment', `${O}/100%`, {},
		[['100%', `${O}/100%`, true, false]], 0, 0],
	['no path segment gives the host name', `${O}/`, {},
		[['example.org', `${O}/`, true, false]], 0, 0],
	['a name before an address on separate cells joins with a comma', `Home page; Main;${O}/`, {},
		[['Home page, Main', `${O}/`, false, false]], 0, 0],
	['text after a named address is dropped', `Home, ${O}/, extra words`, {},
		[['Home', `${O}/`, false, false]], 0, 0],
	['a bare domain with other words is a name', 'See example.org', {},
		[['See example.org', '', false, false]], 0, 0],
	['a scheme-less address needs a path, www or a line to itself', 'Visit example.org/team', {},
		[['Visit', 'https://example.org/team', false, false]], 0, 0],
	['an unsafe scheme is never an address', `ftp://example.org/a\nfile:///a\ndata:text/plain,hi`, {},
		[['ftp://example.org/a', '', false, false], ['file:///a', '', false, false], ['data:text/plain, hi', '', false, false]], 0, 0],
	['CRLF and blank lines', `\r\n${O}/a\r\n\r\n${O}/b\r\n`, {},
		[['A', `${O}/a`, true, false], ['B', `${O}/b`, true, false]], 0, 0],
	['an IPv4 literal gets http', '127.0.0.1/status', {},
		[['Status', 'http://127.0.0.1/status', true, false]], 0, 0],
	['a header row is skipped only as the first line', `${O}/a\nName`, {},
		[['A', `${O}/a`, true, false], ['Name', '', false, false]], 0, 0],
	['bare domains in a comma-separated address list', 'example.com, example.org, example.net', {},
		[['example.com', 'https://example.com', true, false], ['example.org', O, true, false], ['example.net', 'https://example.net', true, false]], 0, 0],
	['bare domains separated by spaces', 'example.com example.org', {},
		[['example.com', 'https://example.com', true, false], ['example.org', O, true, false]], 0, 0],
	['a dotted word in prose stays part of the name', 'We use Node.js, Vue.js', {},
		[['We use Node.js, Vue.js', '', false, false]], 0, 0],
	['commas and semicolons separate absolute addresses', `${O}/a,${O}/b;${O}/c`, {},
		[['A', `${O}/a`, true, false], ['B', `${O}/b`, true, false], ['C', `${O}/c`, true, false]], 0, 0],
	['a path keeps its comma before a filename and a separate address', 'https://example.com/a,b.html,https://example.net/contact.html', {},
		[['A,b', 'https://example.com/a,b.html', true, false], ['Contact', 'https://example.net/contact.html', true, false]], 0, 0],
	['a space after a comma ends the address cell', `Home, ${O}/, notes`, {},
		[['Home', `${O}/`, false, false]], 0, 0],
	['a JSON array of strings', `["${O}/about","www.example.org/contact","Login screen"]`, {},
		[['About', `${O}/about`, true, false], ['Contact', 'https://www.example.org/contact', true, false], ['Login screen', '', false, false]], 0, 0],
	['pretty-printed JSON with nested arrays and case-insensitive fields',
		`{\n "catalogue": {"entries": [[{"Title":"Help","HREF":"${O}/support"},{"PAGE":"Home","Address":"${O}/"}],\n {"LABEL":"Shop","Link":"shop.example.org"}]}\n}`, {},
		[['Help', `${O}/support`, false, false], ['Home', `${O}/`, false, false], ['Shop', 'https://shop.example.org', false, false]], 0, 0],
	['JSON maps accept names and addresses in either order', `{"Home":"${O}/","${O}/pricing":"Our prices"}`, {},
		[['Home', `${O}/`, false, false], ['Our prices', `${O}/pricing`, false, false]], 0, 0],
	['JSON trailing commas leave quoted text alone', `[{"name":"A,]","loc":"${O}/a",},]`, {},
		[['A,]', `${O}/a`, false, false]], 0, 0],
	['JSON Lines keeps the names from each object', `{"Name":"Home","URL":"${O}/"}\n  {"Label":"Support","Link":"${O}/help",}`, {},
		[['Home', `${O}/`, false, false], ['Support', `${O}/help`, false, false]], 0, 0],
	['broken JSON recovers addresses without their syntax', `{"name": "Ignored", "url":"${O}/a", "more": [ "${O}/b"`, {},
		[['A', `${O}/a`, true, false], ['B', `${O}/b`, true, false]], 0, 0],
	['a Markdown table skips its header and separator', `| Page name | URL | Notes |\n| :--- | ---: | --- |\n| Home | <${O}/> | Extra |\n| | [Contact](${O}/form) | Extra |`, {},
		[['Home', `${O}/`, false, false], ['Contact', `${O}/form`, false, false]], 0, 0],
	['a numeric Markdown label stays attached to its link', `[123](${O}/123)`, {},
		[['123', `${O}/123`, false, false]], 0, 0],
	['a pipe separates a name from its URL', `Home | ${O}/`, {},
		[['Home', `${O}/`, false, false]], 0, 0],
	['a sitemap extracts locations and decodes query parameters', `<?xml version="1.0"?><urlset><url><loc>${O}/contact?a=1&amp;b=2</loc></url></urlset>`, {},
		[['Contact', `${O}/contact?a=1&b=2`, true, false]], 0, 0],
	['a sitemap index lists its sitemap URLs', `<sitemapindex><sitemap><loc>${O}/sitemap.xml</loc></sitemap></sitemapindex>`, {},
		[['Sitemap.xml', `${O}/sitemap.xml`, true, false]], 0, 0],
	['a sitemap location in CDATA keeps literal ampersands', `<urlset><url><loc><![CDATA[${O}/a?copy=&copy;]]></loc></url></urlset>`, {},
		[['A', `${O}/a?copy=&copy;`, true, false]], 0, 0],
	['bookmark links use decoded text and HTTP(S) destinations', `<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<DL><DT><A ADD_DATE="1" HREF='${O}/caf%C3%A9?x=1&amp;y=2'><b>Caf&eacute;</b> &amp; tea &#x2603;</A>\n<DT><A HREF="javascript:alert(1)">Blocked</A></DL>`, {},
		[['Café & tea ☃', `${O}/caf%C3%A9?x=1&y=2`, false, false]], 0, 0],
	['HTML links skip comments, scripts and relative links', `<!-- <a href="${O}/comment">Comment</a> --><script>'<a href="${O}/script">Script</a>'</script><a href="/contact">Relative</a><a href=${O}/about>About us</a>`, {},
		[['About us', `${O}/about`, false, false]], 0, 0],
	['a YAML-like list accepts either field order and quotes', `- name: "Home"\n  url: ${O}/\n- href: 'http://example.org/contact'\n  title: Contact us`, {},
		[['Home', `${O}/`, false, false], ['Contact us', 'http://example.org/contact', false, false]], 0, 0],
	['names and addresses on alternating lines', ['Home', `${O}/`, 'Contact us', 'example.org/contact'].join('\n'), {},
		[['Home', `${O}/`, false, false], ['Contact us', `${O}/contact`, false, false]], 0, 0],
	['CSV uses header names to skip extra cells', `ID,Page name,URL,Notes\n12,"Services, online",${O}/services,"Extra note, with comma"`, {},
		[['Services, online', `${O}/services`, false, false]], 0, 0],
	['CSV preserves row alignment when a quoted cell spans lines', `ID,Page name,Notes,URL\n1,Home,"A note\n\nwith a blank line",${O}/\n2,Contact,,${O}/contact`, {},
		[['Home', `${O}/`, false, false], ['Contact', `${O}/contact`, false, false]], 0, 0],
	['spreadsheet rows can put the URL before the name', `\tURL\tPage name\tNotes\n\t${O}/a,b.html\tAn article\tSpare cell`, {},
		[['An article', `${O}/a,b.html`, false, false]], 0, 0],
	['a leading row number is omitted from the name without a header', `12,About us,${O}/about`, {},
		[['About us', `${O}/about`, false, false]], 0, 0],
	['name separators are omitted', `Home: ${O}/\nTerms - ${O}/terms\nSupport – ${O}/help\nContact => ${O}/contact`, {},
		[['Home', `${O}/`, false, false], ['Terms', `${O}/terms`, false, false],
			['Support', `${O}/help`, false, false], ['Contact', `${O}/contact`, false, false]], 0, 0],
	['relative paths stay text and structured URLs still require HTTP(S)',
		'["/contact",{"name":"Script","URL":"javascript:alert(1)"},{"name":"Data","URL":"data:text/html,https://example.org/"},{"name":"Email","URL":"mailto:someone@example.org"}]', {},
		[['/contact', '', false, false], ['Script', '', false, false], ['Data', '', false, false], ['Email', '', false, false]], 0, 0],
];

TABLE.forEach(([label, input, options, entries, repeated, leftOut]) => {
	const got = parseSamplePageList(input, options);
	const shape = got.entries.map(e => [e.name, e.url, e.nameDerived, e.inSample]);
	const ok = JSON.stringify(shape) === JSON.stringify(entries)
		&& got.repeatedCount === repeated && got.leftOutCount === leftOut;
	if (!ok) console.error(`  got ${JSON.stringify(got)}`);
	check(label, ok);
});

const empty = { entries: [], repeatedCount: 0, leftOutCount: 0 };
[undefined, null, 42, {}, '', '  \n\t\n'].forEach(input => {
	check(`nothing to parse in ${JSON.stringify(input)}`, JSON.stringify(parseSamplePageList(input)) === JSON.stringify(empty));
});

const many = Array.from({ length: 205 }, (_, i) => `${O}/p${i}`).join('\n');
const defaulted = parseSamplePageList(many);
check('the limit defaults to 200', defaulted.entries.length === 200 && defaulted.leftOutCount === 5);

const hostile = `Open ${'['.repeat(500_000)} ${'.'.repeat(500_000)}x ${O}/a`;
const started = performance.now();
const hostileResult = parseSamplePageList(hostile);
const elapsed = Math.round(performance.now() - started);
check(`a 1 MB paste with unmatched brackets and punctuation finishes quickly (${elapsed} ms)`,
	elapsed < 3_000 && hostileResult.entries.length === 1 && hostileResult.entries[0].url === `${O}/a`);

if (failures) {
	console.error(`${failures} sample page list smoke check(s) failed.`);
} else {
	console.log('All sample page list smoke checks passed.');
}
process.exit(failures ? 1 : 0);
