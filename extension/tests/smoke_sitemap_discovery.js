/* Smoke test – sitemap discovery for the sample suggestion: finding,
   reading and choosing candidate pages from a site's sitemaps, driven
   through ScannerSamplePlan with a fake fetcher in place of the network.
   why-test: logic – sitemap parsing and candidate choice; the gzip, limit
   and other-host cases guard the worker (security). */
'use strict';

const path = require('path');
const zlib = require('zlib');
const ScannerSamplePlan = require(path.join(__dirname, '..', 'shared', 'sample-plan.js'));

let failures = 0;
function check(label, condition) {
	if (condition) {
		console.log(`PASS: ${label}`);
	} else {
		failures += 1;
		console.error(`FAIL: ${label}`);
	}
}

const ORIGIN = 'https://example.org';
const OUTCOMES = ScannerSamplePlan.SITEMAP_OUTCOMES || {};

// A site as a map of address to body: a string, a Buffer of bytes, a
// number for an error status, or a function returning a response.
function fakeSite(files) {
	const requested = [];
	async function fetchFile(url, limits) {
		requested.push(url);
		const body = files[url];
		if (body === undefined) return { ok: false, status: 404, bytes: new Uint8Array(0), cut: false };
		if (typeof body === 'number') return { ok: false, status: body, bytes: new Uint8Array(0), cut: false };
		if (typeof body === 'function') return body(limits);
		const bytes = typeof body === 'string' ? Buffer.from(body, 'utf8') : body;
		const cut = bytes.length > limits.maxBytes;
		return { ok: true, status: 200, bytes: new Uint8Array(cut ? bytes.subarray(0, limits.maxBytes) : bytes), cut };
	}
	return { fetchFile, requested };
}

function urlset(urls) {
	return `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map(u => `<url><loc>${u}</loc></url>`).join('')}</urlset>`;
}

function sitemapIndex(urls) {
	return `<?xml version="1.0"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map(u => `<sitemap><loc>${u}</loc></sitemap>`).join('')}</sitemapindex>`;
}

async function discover(files, extra) {
	const site = fakeSite(files);
	const result = await ScannerSamplePlan.discoverSitemapCandidates(Object.assign({ origin: ORIGIN, fetchFile: site.fetchFile, plan: [] }, extra || {}));
	return { result, requested: site.requested };
}

function same(a, b) {
	return JSON.stringify(a) === JSON.stringify(b);
}

// Each case runs on its own, so one case that throws is reported as a
// failure and the rest still run.
async function run(label, body) {
	try {
		await body();
	} catch (err) {
		failures += 1;
		console.error(`FAIL: ${label} threw ${err && err.message}`);
	}
}

(async () => {
	// ---- reading formats ----

	await run('formats', async () => {
		check('a <loc> inside an XML comment is not read',
			same(ScannerSamplePlan.extractLocsFromXml('<urlset><!-- <url><loc>https://example.org/old</loc></url> --><url><loc>https://example.org/new</loc></url></urlset>'), ['https://example.org/new']));
		check('a namespace prefix on the sitemap elements is read',
			same(ScannerSamplePlan.extractLocsFromXml('<sm:urlset xmlns:sm="http://www.sitemaps.org/schemas/sitemap/0.9"><sm:url><sm:loc>https://example.org/p</sm:loc></sm:url></sm:urlset>'), ['https://example.org/p']));
		check('a prefixed sitemap index is recognised as an index',
			ScannerSamplePlan.isSitemapIndex('<sm:sitemapindex xmlns:sm="http://www.sitemaps.org/schemas/sitemap/0.9"><sm:sitemap><sm:loc>https://example.org/s.xml</sm:loc></sm:sitemap></sm:sitemapindex>') === true);
		check('CDATA, attributes on <loc> and white space inside it are read',
			same(ScannerSamplePlan.extractLocsFromXml('<urlset><url><loc><![CDATA[https://example.org/c?a=1&b=2]]></loc></url><url><loc id="x">\n  https://example.org/w\n</loc ></url></urlset>'), ['https://example.org/c?a=1&b=2', 'https://example.org/w']));
		check('numeric character references are decoded, and an escaped one is decoded once',
			same(ScannerSamplePlan.extractLocsFromXml('<urlset><url><loc>https://example.org/a?x=1&#38;y=2&#x26;z=3</loc></url><url><loc>https://example.org/b?q=&amp;#38;</loc></url></urlset>'), ['https://example.org/a?x=1&y=2&z=3', 'https://example.org/b?q=&#38;']));
		check('an image:loc beside a page <loc> is not read as a page',
			same(ScannerSamplePlan.extractLocsFromXml('<urlset xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"><url><loc>https://example.org/i</loc><image:image><image:loc>https://example.org/i.jpg</image:loc></image:image></url></urlset>'), ['https://example.org/i']));

		const text = ScannerSamplePlan.parseSitemapText('https://example.org/a\r\nhttps://example.org/b\n\nnot an address\n');
		check('a plain-text sitemap gives one address per line', text.kind === 'text' && same(text.addresses, ['https://example.org/a', 'https://example.org/b']));
		const rss = ScannerSamplePlan.parseSitemapText('<?xml version="1.0"?><rss version="2.0"><channel><link>https://example.org/</link><item><title>One</title><link>https://example.org/news/one</link></item><item><link> https://example.org/news/two </link></item></channel></rss>');
		check('an RSS feed gives each item\'s link', rss.kind === 'rss' && same(rss.addresses, ['https://example.org/news/one', 'https://example.org/news/two']));
		const atom = ScannerSamplePlan.parseSitemapText('<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><link href="https://example.org/"/><entry><link rel="enclosure" href="https://example.org/a.mp3"/><link href="https://example.org/posts/a"/></entry><entry><link rel="alternate" href="https://example.org/posts/b?x=1&amp;y=2"/></entry></feed>');
		check('an Atom feed gives each entry\'s alternate link', atom.kind === 'atom' && same(atom.addresses, ['https://example.org/posts/a', 'https://example.org/posts/b?x=1&y=2']));
		check('a web page is told apart from a sitemap', ScannerSamplePlan.parseSitemapText('<!DOCTYPE html><html><body><a href="/x">x</a></body></html>').kind === 'html');
	});

	// ---- discovery ----

	await run('nested index', async () => {
		const { result } = await discover({
			'https://example.org/robots.txt': 'User-agent: *\nSitemap: https://example.org/sitemap_index.xml\n',
			'https://example.org/sitemap_index.xml': sitemapIndex(['https://example.org/posts-index.xml', 'https://example.org/pages.xml']),
			'https://example.org/posts-index.xml': sitemapIndex(['https://example.org/posts-1.xml']),
			'https://example.org/posts-1.xml': urlset(['https://example.org/posts/first']),
			'https://example.org/pages.xml': urlset(['https://example.org/', 'https://example.org/about']),
		});
		check('an index inside an index is followed to its pages', result.outcome === OUTCOMES.PAGES_FOUND
			&& same(result.candidates.slice().sort(), ['https://example.org/', 'https://example.org/about', 'https://example.org/posts/first']));
		check('no sitemap file is offered as a page', !result.candidates.some(url => /\.xml$/.test(url)));
	});

	await run('index loop and own address', async () => {
		const { result, requested } = await discover({
			'https://example.org/robots.txt': 'Sitemap: https://example.org/a.xml',
			'https://example.org/a.xml': sitemapIndex(['https://example.org/b.xml', 'https://example.org/a.xml']),
			'https://example.org/b.xml': urlset(['https://example.org/page', 'https://example.org/a.xml']),
		});
		check('an index that lists itself is read once', requested.filter(url => url === 'https://example.org/a.xml').length === 1);
		check('a urlset that lists a sitemap file does not offer it as a page', same(result.candidates, ['https://example.org/page']));
	});

	await run('depth cap', async () => {
		const files = { 'https://example.org/robots.txt': 'Sitemap: https://example.org/i0.xml' };
		for (let i = 0; i < 6; i++) files[`https://example.org/i${i}.xml`] = sitemapIndex([`https://example.org/i${i + 1}.xml`]);
		files['https://example.org/i6.xml'] = urlset(['https://example.org/deep']);
		const { result, requested } = await discover(files);
		check('index nesting stops at a fixed depth and says so',
			result.limitsHit.includes('depth') && !requested.includes('https://example.org/i6.xml')
			&& requested.length <= ScannerSamplePlan.SITEMAP_INDEX_DEPTH_CAP + 2);
		check('a sitemap cut off by the depth cap is marked truncated', result.truncated === true);
	});

	await run('fetch cap', async () => {
		const files = { 'https://example.org/robots.txt': 'Sitemap: https://example.org/top.xml' };
		const children = Array.from({ length: 10 }, (_, i) => `https://example.org/section-${String.fromCharCode(97 + i)}.xml`);
		files['https://example.org/top.xml'] = sitemapIndex(children);
		children.forEach((child, i) => {
			const grandchildren = Array.from({ length: 10 }, (_, j) => `https://example.org/part-${String.fromCharCode(97 + i)}${String.fromCharCode(97 + j)}.xml`);
			files[child] = sitemapIndex(grandchildren);
			grandchildren.forEach(g => { files[g] = urlset([`${g.replace('.xml', '')}/page`]); });
		});
		const { result, requested } = await discover(files);
		check('the number of files requested is capped and the cap is reported',
			requested.length === ScannerSamplePlan.SITEMAP_FETCH_CAP && result.limitsHit.includes('fetches') && result.truncated === true);
		check('pages read before the cap are still offered', result.outcome === OUTCOMES.PAGES_FOUND && result.candidates.length > 0);
	});

	await run('other hosts', async () => {
		const { result, requested } = await discover({
			'https://example.org/robots.txt': 'Sitemap: https://example.org/index.xml',
			'https://example.org/index.xml': sitemapIndex(['https://council.example/private.xml', 'https://www.example.org/pages.xml']),
			'https://www.example.org/pages.xml': urlset(['https://www.example.org/a', 'http://example.org/b', 'https://council.example/c', 'http://www.example.org/b']),
		});
		check('a child sitemap on another site is never requested', !requested.includes('https://council.example/private.xml'));
		check('www and http twins of the tab\'s site become candidates on the tab\'s origin',
			same(result.candidates, ['https://example.org/a', 'https://example.org/b']));
		check('pages on another site are counted and left out', result.otherHostCount === 1 && result.listedCount === 2);
	});

	await run('gzip', async () => {
		const { result } = await discover({
			'https://example.org/robots.txt': 'Sitemap: https://example.org/sitemap.xml.gz\nSitemap: https://example.org/plain-name.xml',
			'https://example.org/sitemap.xml.gz': zlib.gzipSync(urlset(['https://example.org/zipped'])),
			'https://example.org/plain-name.xml': zlib.gzipSync(urlset(['https://example.org/zipped-too'])),
		});
		check('gzip sitemaps are read, by their bytes whatever the address',
			same(result.candidates.slice().sort(), ['https://example.org/zipped', 'https://example.org/zipped-too']));

		const big = '<urlset>' + '<url><loc>https://example.org/p</loc></url>'.repeat(Math.ceil((ScannerSamplePlan.SITEMAP_MAX_BYTES + 1024) / 43)) + '</urlset>';
		const bomb = await discover({ 'https://example.org/robots.txt': 'Sitemap: https://example.org/bomb.xml.gz', 'https://example.org/bomb.xml.gz': zlib.gzipSync(big) });
		check('decompression stops at the byte cap and reports it rather than throwing',
			bomb.result.limitsHit.includes('bytes') && bomb.result.outcome === OUTCOMES.PAGES_FOUND && same(bomb.result.candidates, ['https://example.org/p']));
		const decoded = await ScannerSamplePlan.decodeSitemapBytes(zlib.gzipSync(big), 1000);
		check('decoded text never exceeds the byte cap', decoded.cut === true && Buffer.byteLength(decoded.text) <= 1000);
	});

	await run('entry and byte caps on plain files', async () => {
		const lines = Array.from({ length: ScannerSamplePlan.SITEMAP_ENTRY_CAP + 5 }, (_, i) => `https://example.org/p/${i}`).join('\n');
		const { result } = await discover({ 'https://example.org/robots.txt': 'Sitemap: https://example.org/all.txt', 'https://example.org/all.txt': lines });
		check('addresses kept stop at the entry cap and the cap is reported',
			result.listedCount === ScannerSamplePlan.SITEMAP_ENTRY_CAP && result.limitsHit.includes('entries') && result.truncated === true);
		const cut = await discover({
			'https://example.org/robots.txt': 'Sitemap: https://example.org/huge.xml',
			'https://example.org/huge.xml': () => ({ ok: true, status: 200, bytes: new Uint8Array(Buffer.from(urlset(['https://example.org/kept']))), cut: true }),
		});
		check('a body cut at the byte cap still gives what was read, and says it was cut',
			same(cut.result.candidates, ['https://example.org/kept']) && cut.result.limitsHit.includes('bytes'));
	});

	await run('time budget', async () => {
		let clock = 0;
		const files = { 'https://example.org/robots.txt': 'Sitemap: https://example.org/a.xml\nSitemap: https://example.org/b.xml\nSitemap: https://example.org/c.xml' };
		['a', 'b', 'c'].forEach(name => {
			files[`https://example.org/${name}.xml`] = limits => {
				clock += ScannerSamplePlan.SITEMAP_TIME_BUDGET_MS / 2;
				return { ok: true, status: 200, bytes: new Uint8Array(Buffer.from(urlset([`https://example.org/${name}`]))), cut: limits.timeoutMs <= 0 };
			};
		});
		const { result, requested } = await discover(files, { now: () => clock });
		check('discovery stops starting requests once its time budget is spent, and says so',
			!requested.includes('https://example.org/c.xml') && result.limitsHit.includes('time') && result.candidates.length === 2);
	});

	await run('fair sample', async () => {
		const blog = Array.from({ length: 250 }, (_, i) => `https://example.org/blog/${i}`);
		const { result } = await discover({
			'https://example.org/robots.txt': 'Sitemap: https://example.org/sitemap.xml',
			'https://example.org/sitemap.xml': urlset(blog.concat(['https://example.org/contact', 'https://example.org/services/apply'])),
		});
		check('a large sitemap offers the cap, spread across its sections',
			result.candidates.length === ScannerSamplePlan.SITEMAP_CANDIDATE_CAP
			&& result.candidates.includes('https://example.org/contact')
			&& result.candidates.includes('https://example.org/services/apply')
			&& result.candidates.includes('https://example.org/blog/0')
			&& result.candidates.some(url => Number(url.split('/').pop()) >= 200));
		check('the counts say how many pages were listed and considered', result.listedCount === 252 && result.consideredCount === 252 && result.truncated === true);

		const dupes = await discover({
			'https://example.org/sitemap.xml': urlset(['https://example.org/a', 'https://example.org/a/', 'https://example.org/A']),
		});
		check('duplicates alone never mark the result truncated', dupes.result.truncated === false && dupes.result.listedCount === 1 && same(dupes.result.candidates, ['https://example.org/a']));
	});

	await run('already in the sample', async () => {
		const files = {
			'https://example.org/robots.txt': 'Sitemap: /sm.xml',
			'https://example.org/sm.xml': urlset(['https://example.org/a', 'https://example.org/b']),
		};
		const { result } = await discover(files, { plan: [{ workbenchId: null, name: 'A', url: 'https://example.org/A/' }] });
		check('a relative robots.txt line resolves against the site', result.sitemapUrl === 'https://example.org/sm.xml');
		check('pages already in the sample are left out before choosing',
			same(result.candidates, ['https://example.org/b']) && result.alreadyInSampleCount === 1 && result.consideredCount === 1 && result.listedCount === 2);
		const all = await discover(files, { plan: [{ url: 'https://example.org/a' }, { url: 'https://example.org/b' }] });
		check('a sitemap whose pages are all in the sample says so', all.result.outcome === OUTCOMES.ALL_IN_SAMPLE && all.result.candidates.length === 0);
	});

	await run('outcomes', async () => {
		const none = await discover({});
		check('no robots.txt and no sitemap.xml: no sitemap found',
			none.result.outcome === OUTCOMES.NO_SITEMAP && same(none.requested, ['https://example.org/robots.txt', 'https://example.org/sitemap.xml']));
		const page = await discover({ 'https://example.org/sitemap.xml': '<!doctype html><html><body>Not found</body></html>' });
		check('a web page served at sitemap.xml counts as no sitemap', page.result.outcome === OUTCOMES.NO_SITEMAP);
		const broken = await discover({ 'https://example.org/robots.txt': 'Sitemap: https://example.org/broken.xml', 'https://example.org/broken.xml': 500 });
		check('a listed sitemap that cannot be read is named', broken.result.outcome === OUTCOMES.UNREADABLE && broken.result.unreadableUrl === 'https://example.org/broken.xml'
			&& broken.result.sitemapsUnreadable[0].status === 500);
		const elsewhere = await discover({ 'https://example.org/sitemap.xml': urlset(['https://council.example/a']) });
		check('a sitemap listing only another site\'s pages: no pages on this site', elsewhere.result.outcome === OUTCOMES.NO_PAGES_ON_SITE && elsewhere.result.otherHostCount === 1);
		const found = await discover({ 'https://example.org/sitemap.xml': urlset(['https://example.org/a']) });
		check('a readable sitemap with pages: pages found', found.result.outcome === OUTCOMES.PAGES_FOUND && found.result.truncated === false);
	});

	await run('address given by hand', async () => {
		const given = await discover({
			'https://example.org/robots.txt': 'Sitemap: https://example.org/other.xml',
			'https://example.org/feeds/pages.xml': urlset(['https://example.org/given']),
		}, { sitemapUrl: 'https://example.org/feeds/pages.xml' });
		check('a sitemap address given by hand is read in place of robots.txt',
			same(given.requested, ['https://example.org/feeds/pages.xml']) && same(given.result.candidates, ['https://example.org/given']));
		const bad = await discover({}, { sitemapUrl: 'javascript:alert(1)' });
		check('an address given by hand that is not http(s) is refused without a request',
			bad.result.outcome === OUTCOMES.INVALID_ADDRESS && bad.requested.length === 0);
	});

	if (failures) {
		console.error(`${failures} sitemap discovery smoke check(s) failed.`);
		process.exit(1);
	}
	console.log('All sitemap discovery smoke checks passed.');
	process.exit(0);
})();
