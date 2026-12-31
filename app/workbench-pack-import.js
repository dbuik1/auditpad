/* Auditpad — client-side pack source parsers.

   Turns the text of existing files (JSON, HTML, CSV/TSV, Markdown and plain
   text) into what the report setup can take from them. classifyJson is
   the one in workbench-file-kind.js. Runs entirely in the browser with no
   server and no AI service. */
(function (root, factory) {
	const node = typeof module === 'object' && module.exports;
	const api = factory(node ? require('./workbench-file-kind.js') : root.WorkbenchFileKind);
	if (node) {
		module.exports = api;
	}
	if (root) {
		root.FettlePackImport = api;
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (FileKind) {
	'use strict';

	const WCAG_CODE_RE = /\b([1-4]\.[1-5]\.[1-9][0-3]?)\b/g;
	const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
	const URL_RE = /(?:\bhttps?:\/\/|(?<!:)\/\/|(?:\bwww\.))[^\s<>"')]+/gi;
	const PHONE_RE = /(?:\+?\d[\d\s().-]{7,}\d)/g;

	const MAX_CANDIDATE_QUESTIONS = 80;
	const MAX_GUIDANCE_CHARS = 200;
	const MAX_GUIDANCE_PER_GROUP = 8;

	const STANDARD_PSBAR_HEADINGS = new Set([
		'accessibility statement',
		'how accessible this website is',
		'how accessible this mobile application is',
		'how accessible this service is',
		'feedback and contact information',
		'reporting accessibility problems with this website',
		'enforcement procedure',
		'technical information about this website’s accessibility',
		'technical information about this website\'s accessibility',
		'compliance status',
		'non-accessible content',
		'non-compliance with the accessibility regulations',
		'disproportionate burden',
		'content that is not within the scope of the accessibility regulations',
		'content that’s not within the scope of the accessibility regulations',
		'what we’re doing to improve accessibility',
		'what we are doing to improve accessibility',
		'preparation of this accessibility statement',
	]);

	function str(value) {
		return typeof value === 'string' ? value.trim() : '';
	}

	function cleanPlainText(value) {
		return str(value).replace(/[<>]/g, '').replace(/\s+/g, ' ').trim();
	}

	function slugify(value, fallback) {
		const slug = String(value || '')
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, '-')
			.replace(/^-+|-+$/g, '')
			.slice(0, 48);
		return slug || (fallback || 'item');
	}

	function decodeEntities(text) {
		return String(text || '')
			.replace(/&nbsp;/gi, ' ')
			.replace(/&amp;/gi, '&')
			.replace(/&lt;/gi, '<')
			.replace(/&gt;/gi, '>')
			.replace(/&quot;/gi, '"')
			.replace(/&#39;|&apos;/gi, '\'')
			.replace(/&#(\d+);/g, (_, num) => {
				const code = Number(num);
				return Number.isFinite(code) && code >= 32 && code < 0x110000 ? String.fromCodePoint(code) : '';
			});
	}

	function extractWcagCodes(text) {
		const seen = new Set();
		const out = [];
		const source = String(text || '');
		WCAG_CODE_RE.lastIndex = 0;
		let match;
		while ((match = WCAG_CODE_RE.exec(source)) !== null) {
			if (!seen.has(match[1])) {
				seen.add(match[1]);
				out.push(match[1]);
			}
		}
		return out;
	}

	/* ---- HTML / text structure extraction ---- */

	function extractHtmlStructure(html) {
		const raw = String(html || '');
		const headings = [];
		const paragraphs = [];
		const links = [];

		if (typeof DOMParser === 'function') {
			try {
				const doc = new DOMParser().parseFromString(raw, 'text/html');
				doc.querySelectorAll('script, style, noscript, template').forEach(el => el.remove());
				const root = doc.querySelector('main') || doc.body;
				if (root) {
					root.querySelectorAll('h1, h2, h3, h4, p, li').forEach(el => {
						const tag = el.tagName.toLowerCase();
						const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
						if (!text) return;
						if (tag.startsWith('h')) {
							headings.push({ level: Number(tag.slice(1)), text, sectionIndex: paragraphs.length });
						} else {
							paragraphs.push(text);
						}
					});
					root.querySelectorAll('a[href]').forEach(a => {
						const href = str(a.getAttribute('href'));
						const label = (a.textContent || '').replace(/\s+/g, ' ').trim();
						if (href && label && /^https?:\/\//i.test(href)) {
							links.push({ label: cleanPlainText(label), url: href });
						}
					});
					return { headings, paragraphs, links, plainText: [headings.map(h => h.text).join('\n'), paragraphs.join('\n')].filter(Boolean).join('\n') };
				}
			} catch (_) {
				// Fall through to tag-stripping parser when DOMParser is unavailable or fails.
			}
		}

		const stripped = raw
			.replace(/<(script|style|noscript|template)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ');
		const linkRe = /<a\b[^>]*href=["'](https?:\/\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
		let linkMatch;
		while ((linkMatch = linkRe.exec(stripped)) !== null) {
			const label = cleanPlainText(decodeEntities(linkMatch[2].replace(/<[^>]+>/g, ' ')));
			if (label) links.push({ label, url: linkMatch[1].trim() });
		}
		const blockRe = /<(h[1-4]|p|li)\b[^>]*>([\s\S]*?)<\/\1>/gi;
		let blockMatch;
		while ((blockMatch = blockRe.exec(stripped)) !== null) {
			const tag = blockMatch[1].toLowerCase();
			const text = decodeEntities(blockMatch[2].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
			if (!text) continue;
			if (tag.startsWith('h')) {
				headings.push({ level: Number(tag.slice(1)), text, sectionIndex: paragraphs.length });
			} else {
				paragraphs.push(text);
			}
		}
		const plainText = headings.length || paragraphs.length
			? headings.map(h => h.text).concat(paragraphs).join('\n')
			: decodeEntities(stripped.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
		return { headings, paragraphs, links, plainText };
	}

	function extractMarkdownOrTextStructure(text) {
		const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
		const headings = [];
		const paragraphs = [];
		const links = [];
		const mdLinkRe = /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g;

		lines.forEach(rawLine => {
			const line = rawLine.trim();
			if (!line) return;
			mdLinkRe.lastIndex = 0;
			let lm;
			while ((lm = mdLinkRe.exec(line)) !== null) {
				links.push({ label: cleanPlainText(lm[1]), url: lm[2].trim() });
			}
			const headingMatch = line.match(/^(#{1,4})\s+(.+)$/);
			if (headingMatch) {
				headings.push({
					level: headingMatch[1].length,
					text: cleanPlainText(headingMatch[2].replace(/\s+#+$/, '')),
					sectionIndex: paragraphs.length,
				});
			} else {
				paragraphs.push(line.replace(/^[-*+]\s+/, '').replace(/^\d+[.)]\s+/, ''));
			}
		});
		return { headings, paragraphs, links, plainText: String(text || '').trim() };
	}

	/* ---- Published statement parser ---- */

	function detectStatementPreset(fullText) {
		const lower = fullText.toLowerCase();
		if (lower.includes('equality commission for northern ireland')) return 'uk-psbar-ni';
		if (lower.includes('equality and human rights commission')
			|| lower.includes('equality advisory and support service')
			|| lower.includes('public sector bodies (websites and mobile applications)')) {
			return 'uk-psbar-gb';
		}
		if (lower.includes('en 301 549') || lower.includes('2016/2102') || lower.includes('web accessibility directive')) {
			return 'eu-wad';
		}
		if (lower.includes('section 508') || lower.includes('americans with disabilities act') || /\bada\b/.test(lower)) {
			return 'us-ada';
		}
		return 'voluntary';
	}

	function detectSubjectTerm(fullText) {
		const lower = fullText.toLowerCase();
		if (/\bmobile app(?:lication)?\b/.test(lower)) return 'mobile application';
		if (/\bweb app(?:lication)?\b/.test(lower)) return 'web application';
		if (/\bintranet\b/.test(lower)) return 'intranet';
		if (/\bdigital service\b/.test(lower)) return 'service';
		return 'website';
	}

	function parseStatementSource(source, format) {
		const mode = format || (/<[a-z][\s\S]*>/i.test(String(source || '')) ? 'html' : 'text');
		const structure = mode === 'html'
			? extractHtmlStructure(source)
			: extractMarkdownOrTextStructure(source);
		const fullText = structure.plainText || '';
		if (!fullText) {
			return { ok: false, error: 'Nothing to read – paste or choose an accessibility statement.' };
		}

		const profileCandidates = {};
		const localOnly = {};

		// Organisation name heuristics.
		const runByMatch = fullText.match(/(?:is\s+run\s+by|is\s+published\s+by|is\s+maintained\s+by|is\s+operated\s+by)\s+([A-Z][^.\n,]{2,80}?)(?:\.|,|\s+and\s+we|\s+We\b)/);
		if (runByMatch) {
			profileCandidates.organisationName = cleanPlainText(runByMatch[1]);
		}

		// Contact details remain strictly local for review and are never sent to AI.
		const emails = fullText.match(EMAIL_RE) || [];
		if (emails.length) localOnly.contactEmail = emails[0];
		const phones = (fullText.match(PHONE_RE) || []).filter(p => p.replace(/\D/g, '').length >= 9);
		if (phones.length) localOnly.contactPhone = phones[0].trim();

		const urls = fullText.match(URL_RE) || [];
		if (urls.length) localOnly.pageAddresses = Array.from(new Set(urls)).slice(0, 12);

		// Response days heuristic (e.g. "within 5 working days").
		const daysMatch = fullText.match(/\bwithin\s+(\d{1,2})\s+(?:working\s+|business\s+)?days?\b/i);
		if (daysMatch) {
			const days = Number(daysMatch[1]);
			if (days >= 1 && days <= 60) profileCandidates.statementResponseDays = days;
		}

		// Review cadence heuristic.
		const monthsMatch = fullText.match(/\bevery\s+(\d{1,2})\s+months?\b/i);
		if (monthsMatch) {
			const months = Number(monthsMatch[1]);
			if (months >= 1 && months <= 36) profileCandidates.accessibilityStatementReviewMonths = months;
		} else if (/\b(?:annually|every\s+year|once\s+a\s+year|12\s+months)\b/i.test(fullText)) {
			profileCandidates.accessibilityStatementReviewMonths = 12;
		}

		const preset = detectStatementPreset(fullText);
		const subjectTerm = detectSubjectTerm(fullText);

		// Collect custom sections whose headings fall outside the standard PSBAR skeleton.
		const customSections = [];
		structure.headings.forEach((heading, index) => {
			const norm = heading.text.toLowerCase().replace(/[’']/g, '\'').trim();
			if (heading.level === 1 || STANDARD_PSBAR_HEADINGS.has(norm)) return;
			const nextHeading = structure.headings[index + 1];
			const endIndex = nextHeading ? nextHeading.sectionIndex : structure.paragraphs.length;
			const bodyParas = structure.paragraphs.slice(heading.sectionIndex, endIndex)
				.map(p => cleanPlainText(p))
				.filter(Boolean)
				.slice(0, 6);
			if (bodyParas.length) {
				customSections.push({
					heading: cleanPlainText(heading.text).slice(0, 120),
					body: bodyParas.join('\n\n').slice(0, 1500),
				});
			}
		});

		const dedupedLinks = [];
		const seenUrls = new Set();
		structure.links.forEach(link => {
			if (!link.url || seenUrls.has(link.url)) return;
			seenUrls.add(link.url);
			dedupedLinks.push(link);
		});

		return {
			ok: true,
			kind: 'statement',
			preset,
			subjectTerm,
			profileCandidates,
			localOnly,
			standardLinks: dedupedLinks.slice(0, 12),
			customSections: customSections.slice(0, 8),
			headings: structure.headings.map(h => ({ level: h.level, text: h.text })),
		};
	}

	/* ---- Checklist parser (CSV / TSV / Markdown / plain text) ---- */

	function parseDelimitedTable(text, delimiter) {
		const rows = [];
		let row = [];
		let cell = '';
		let inQuotes = false;
		const src = String(text || '').replace(/\r\n?/g, '\n');

		for (let i = 0; i < src.length; i += 1) {
			const ch = src[i];
			if (inQuotes) {
				if (ch === '"') {
					if (src[i + 1] === '"') {
						cell += '"';
						i += 1;
					} else {
						inQuotes = false;
					}
				} else {
					cell += ch;
				}
			} else if (ch === '"') {
				inQuotes = true;
			} else if (ch === delimiter) {
				row.push(cell.trim());
				cell = '';
			} else if (ch === '\n') {
				row.push(cell.trim());
				if (row.some(Boolean)) rows.push(row);
				row = [];
				cell = '';
			} else {
				cell += ch;
			}
		}
		row.push(cell.trim());
		if (row.some(Boolean)) rows.push(row);
		return rows;
	}

	function guessSectionId(sectionText) {
		const lower = String(sectionText || '').toLowerCase();
		if (/keyboard|focus|tab|shortcut|modal|dialog|form|error|input|captcha|timeout|validation/.test(lower)) return 'p2-keyboard';
		if (/zoom|reflow|contrast|colour|color|spacing|magnif|motion|resize/.test(lower)) return 'p3-magnification';
		if (/screen\s*reader|aria|heading|landmark|table|label|semantic|assistive/.test(lower)) return 'p4-at';
		if (/media|video|audio|caption|transcript|pdf|document/.test(lower)) return 'p5-media';
		if (/visual|alt|image|link|title|page/.test(lower)) return 'p1-visual';
		return 'p5-compliance';
	}

	function buildCandidateQuestion(raw, usedIds, index) {
		const text = cleanPlainText(raw.text);
		if (!text || text.length < 4) return null;
		let baseSlug = slugify(raw.id ? raw.id.replace(/^qx-/, '') : (raw.shortName || text.slice(0, 42)), `custom-check-${index + 1}`);
		// Question pack schema requires at least two hyphen-separated segments after qx-.
		if (!baseSlug.includes('-')) baseSlug = `custom-${baseSlug}`;
		let id = `qx-${baseSlug}`;
		let suffix = 2;
		while (usedIds.has(id)) {
			id = `qx-${baseSlug.slice(0, 40)}-${suffix}`;
			suffix += 1;
		}
		usedIds.add(id);

		const criteria = extractWcagCodes(`${raw.criteria || ''} ${text} ${raw.tip || ''}`);
		const shortWords = cleanPlainText(raw.shortName || text.replace(/[?:.]+$/, '')).split(/\s+/).filter(Boolean).slice(0, 8).join(' ');
		const shortName = shortWords.slice(0, 60).trim() || `Custom check ${index + 1}`;
		const heading = cleanPlainText(raw.heading || shortName).slice(0, 100);
		const question = {
			id,
			text: text.slice(0, 320),
			failOn: raw.failOn === 'yes' ? 'yes' : 'no',
			shortName,
			heading,
		};
		const tip = cleanPlainText(raw.tip);
		if (tip) question.tip = tip.slice(0, 240);
		const passText = cleanPlainText(raw.passText);
		if (passText) question.passText = passText.slice(0, 320);
		if (criteria.length) question.criteria = criteria;

		return {
			op: 'add',
			section: guessSectionId(raw.section || text),
			question,
		};
	}

	function parseChecklistSource(source, format) {
		const text = String(source || '').trim();
		if (!text) return { ok: false, error: 'Nothing to read – paste or choose a checklist.' };

		const warnings = [];
		const usedIds = new Set();
		const candidates = [];
		const detected = format || (text.includes('\t') ? 'tsv' : (/,/.test(text.split('\n')[0] || '') && text.split('\n').length >= 2 ? 'csv' : 'markdown'));

		if (detected === 'csv' || detected === 'tsv') {
			const rows = parseDelimitedTable(text, detected === 'tsv' ? '\t' : ',');
			if (!rows.length) return { ok: false, error: 'No rows found in that table.' };
			const header = rows[0].map(h => h.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim());
			const findCol = patterns => header.findIndex(h => patterns.some(p => p.test(h)));
			const textCol = findCol([/^question$/, /^check$/, /^text$/, /^requirement$/, /^item$/, /^description$/, /^title$/]);
			const hasHeader = textCol >= 0 || findCol([/^wcag$/, /^criteria/, /^section$/, /^category$/, /^tip$/, /^guidance$/]) >= 0;
			const startRow = hasHeader ? 1 : 0;
			const colText = textCol >= 0 ? textCol : 0;
			const colId = hasHeader ? findCol([/^id$/, /^code$/, /^ref/]) : -1;
			const colShort = hasHeader ? findCol([/^short/, /^name$/, /^title$/]) : -1;
			const colTip = hasHeader ? findCol([/^tip$/, /^guidance$/, /^how to/, /^notes?$/, /^help$/]) : -1;
			const colPass = hasHeader ? findCol([/^pass/, /^compliant/]) : -1;
			const colCriteria = hasHeader ? findCol([/wcag/, /criteri/, /^sc$/]) : -1;
			const colSection = hasHeader ? findCol([/^section$/, /^phase$/, /^category$/, /^area$/, /^group$/]) : -1;

			for (let r = startRow; r < rows.length; r += 1) {
				if (candidates.length >= MAX_CANDIDATE_QUESTIONS) {
					warnings.push(`Imported the first ${MAX_CANDIDATE_QUESTIONS} checks; trim the source file to import more.`);
					break;
				}
				const cells = rows[r];
				const item = buildCandidateQuestion({
					id: colId >= 0 ? cells[colId] : '',
					text: cells[colText] || cells.find(Boolean) || '',
					shortName: colShort >= 0 && colShort !== colText ? cells[colShort] : '',
					tip: colTip >= 0 ? cells[colTip] : '',
					passText: colPass >= 0 ? cells[colPass] : '',
					criteria: colCriteria >= 0 ? cells[colCriteria] : cells.join(' '),
					section: colSection >= 0 ? cells[colSection] : '',
				}, usedIds, candidates.length);
				if (item) candidates.push(item);
			}
		} else {
			const lines = text.replace(/\r\n?/g, '\n').split('\n');
			let currentSection = '';
			for (let i = 0; i < lines.length; i += 1) {
				const line = lines[i].trim();
				if (!line) continue;
				if (/^#{1,4}\s+/.test(line)) {
					currentSection = line.replace(/^#{1,4}\s+/, '').trim();
					continue;
				}
				if (/^\|?[\s:-]+\|[\s|:-]+$/.test(line)) continue;
				if (candidates.length >= MAX_CANDIDATE_QUESTIONS) {
					warnings.push(`Imported the first ${MAX_CANDIDATE_QUESTIONS} checks; trim the source text to import more.`);
					break;
				}
				if (line.startsWith('|') && line.endsWith('|')) {
					const cells = line.slice(1, -1).split('|').map(c => c.trim());
					if (cells.length >= 1 && !/^(id|check|question|item|criterion)$/i.test(cells[0])) {
						const item = buildCandidateQuestion({
							text: cells[0],
							tip: cells[1] || '',
							criteria: cells.join(' '),
							section: currentSection,
						}, usedIds, candidates.length);
						if (item) candidates.push(item);
					}
					continue;
				}
				const cleaned = line.replace(/^[-*+]\s*(?:\[[ xX]\]\s*)?/, '').replace(/^\d+[.)]\s+/, '').trim();
				if (!cleaned) continue;
				const split = cleaned.split(/\s+[–—-]\s+|\s*:\s+/);
				const item = buildCandidateQuestion({
					text: split[0],
					tip: split.length > 1 ? split.slice(1).join(' – ') : '',
					criteria: cleaned,
					section: currentSection,
				}, usedIds, candidates.length);
				if (item) candidates.push(item);
			}
		}

		if (!candidates.length) {
			return { ok: false, error: 'No checklist items were found in that text.' };
		}
		return {
			ok: true,
			kind: 'checklist',
			operations: candidates,
			warnings,
		};
	}

	/* ---- Style guide parser ---- */

	function guessStyleGroup(line) {
		const lower = String(line || '').toLowerCase();
		if (/\bstatement\s+issue|\bnon-compliance/.test(lower)) return 'statementIssue';
		if (/\bstatements?\b|\bpsbar\b|\bpublic\s+statement\b|\bimprovements?\b|\bnarrative/.test(lower)) return 'statementNarrative';
		if (/\bfollow[- ]?up|\baction\s+point|\brecommendation/.test(lower)) return 'actionPoint';
		if (/\bsummar(?:y|ies)\b|\bexecutive\b|\boverview\b/.test(lower)) return 'summary';
		return 'finding';
	}

	function parseStyleGuideSource(source) {
		const text = String(source || '').trim();
		if (!text) return { ok: false, error: 'Nothing to read – paste or choose writing guidance.' };

		const lines = text.replace(/\r\n?/g, '\n').split('\n');
		const guidance = { summary: [], finding: [], actionPoint: [], statementIssue: [], statementNarrative: [] };
		const warnings = [];
		let activeGroup = 'finding';

		lines.forEach(rawLine => {
			const line = rawLine.trim();
			if (!line) return;
			if (/^#{1,4}\s+/.test(line)) {
				activeGroup = guessStyleGroup(line.replace(/^#{1,4}\s+/, ''));
				return;
			}
			const rule = cleanPlainText(line.replace(/^[-*+]\s+/, '').replace(/^\d+[.)]\s+/, ''));
			if (rule.length < 6) return;
			const specific = guessStyleGroup(rule);
			const group = specific !== 'finding' ? specific : activeGroup;
			if (guidance[group].length >= MAX_GUIDANCE_PER_GROUP) {
				warnings.push(`Skipped extra lines in ${group} (maximum ${MAX_GUIDANCE_PER_GROUP} per section).`);
				return;
			}
			if (rule.length > MAX_GUIDANCE_CHARS) {
				warnings.push(`Shortened a ${group} rule to ${MAX_GUIDANCE_CHARS} characters.`);
				guidance[group].push(rule.slice(0, MAX_GUIDANCE_CHARS - 1).trimEnd() + '…');
			} else {
				guidance[group].push(rule);
			}
		});

		const cleaned = {};
		Object.keys(guidance).forEach(group => {
			if (guidance[group].length) cleaned[group] = guidance[group];
		});
		const total = Object.values(cleaned).reduce((n, list) => n + list.length, 0);
		if (!total) {
			return { ok: false, error: 'No writing rules were found in that text.' };
		}
		return {
			ok: true,
			kind: 'styleGuide',
			guidance: cleaned,
			totalLines: total,
			warnings: Array.from(new Set(warnings)),
		};
	}

	return Object.freeze({
		extractWcagCodes,
		classifyJson: FileKind.classifyJson,
		parseStatementSource,
		parseChecklistSource,
		parseStyleGuideSource,
	});
}));
