/* Auditpad Workbench — the HTML report and the CSV findings list.

   Two exports that sit beside the Word report and need no Python: both are
   built in plain JavaScript, so they work from a served Workbench and from
   a file:// copy alike.

   The HTML report renders the page model report-document.js composes
   (FettleReportDocument.reportModel) – the Word report's sections, wording
   and evidence. This module owns only the page: the document shell, its
   stylesheet, the escaping and the safety rules every value passes
   through, and the block renderer the Workbench's report previews share
   (renderBlocks). It never reads audit data and holds no report wording,
   so a page rendered here can say nothing the composition did not.

   The findings list turns one record per finding into RFC 4180 CSV: comma
   separated, CRLF between records, every field quoted, a quote doubled
   inside a field, and a UTF-8 byte order mark so a spreadsheet opened on
   Windows reads accented text correctly. A cell a spreadsheet would read
   as a formula is prefixed with an apostrophe.

   Loads after workbench-utils.js. UMD: browser global
   `FettleReportExports`, module in Node (tests/js/smoke_report_exports.js). */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(require('./workbench-utils.js'), () => ({ picker: require('./picker-markup.js'), copy: require('./workbench-copy.js') }));
	} else {
		// index.html loads these two after this file, so they are read when used.
		root.FettleReportExports = factory(root.WorkbenchUtils, () => ({ picker: root.FettlePicker, copy: root.WorkbenchCopy }));
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (WorkbenchUtils, laterModules) {
	'use strict';

	if (!WorkbenchUtils) {
		throw new Error('report-exports.js needs workbench-utils.js loaded first');
	}

	const escapeHtml = WorkbenchUtils.escapeHtml;
	// ---- The HTML report ----

	function slug(text, used) {
		const base = String(text || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'section';
		let id = base;
		let n = 2;
		while (used.has(id)) { id = `${base}-${n}`; n += 1; }
		used.add(id);
		return id;
	}

	// How blocks are drawn. The page draws headings as headings and links in
	// place; a preview inside the Workbench (renderBlocks) draws a heading as
	// a styled line, so the page's own outline is untouched, and opens links
	// in a new tab, so following one keeps the audit open.
	const PAGE_VIEW = Object.freeze({ headingClass: '', newTab: false, figureClass: '' });

	function newTabText(text) {
		const { picker, copy } = laterModules();
		return picker.newTabTextHTML(text, copy.checklistActions.opensInNewTab, WorkbenchUtils.icon('external'));
	}

	// Inline content: a plain string, or a list of parts where a part with a
	// followable href becomes a link. Anything else renders as text.
	function inlineHTML(content, view) {
		if (Array.isArray(content)) {
			const newTab = !!(view && view.newTab);
			const target = newTab ? ' target="_blank" rel="noopener noreferrer"' : '';
			return content.map(part => {
				const text = escapeHtml(part && part.text);
				const href = WorkbenchUtils.safeLinkHref(part && part.href);
				const inner = href ? `<a href="${escapeHtml(href)}"${target}>${newTab ? newTabText(part.text) : text}</a>` : text;
				return part && part.strong ? `<strong>${inner}</strong>` : inner;
			}).join('');
		}
		return escapeHtml(content);
	}

	function itemContent(item) {
		if (item && typeof item === 'object' && !Array.isArray(item)) return item.parts || item.text || '';
		return item;
	}

	function listHTML(items, view, ordered) {
		const rows = (items || []).map(item => {
			const children = item && typeof item === 'object' && Array.isArray(item.items) && item.items.length ? listHTML(item.items, view) : '';
			return `<li>${inlineHTML(itemContent(item), view)}${children}</li>`;
		}).join('\n');
		const tag = ordered ? 'ol' : 'ul';
		return rows ? `<${tag}>\n${rows}\n</${tag}>` : '';
	}

	function figureHTML(block, view) {
		const src = WorkbenchUtils.safeImageSrc(block.src);
		if (!src) return '';
		const alt = String(block.alt || '').trim() || 'Screenshot';
		const caption = inlineHTML(block.captionParts || String(block.caption || '').trim(), view);
		return `<figure${view.figureClass ? ` class="${escapeHtml(view.figureClass)}"` : ''}>
<img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}">
${caption ? `<figcaption>${caption}</figcaption>\n` : ''}</figure>`;
	}

	function tableHTML(block, view) {
		const columns = Array.isArray(block.columns) ? block.columns : [];
		const rows = Array.isArray(block.rows) ? block.rows : [];
		const shares = Array.isArray(block.shares) ? block.shares.map(Number).filter(share => share > 0) : [];
		const widths = shares.length === columns.length
			? `<colgroup>${shares.map(share => `<col style="width: ${Math.round(share * 1000) / 10}%">`).join('')}</colgroup>\n`
			: '';
		const cell = lines => (lines && lines.fail ? cell(lines.lines) : lines && Array.isArray(lines.blocks) ? blocksHTML(lines.blocks, { level: 6 }, view) : (Array.isArray(lines) ? lines : [lines]).map(line => escapeHtml(line)).join('<br>'));
		return `<table>
${block.caption ? `<caption>${escapeHtml(block.caption)}</caption>\n` : ''}${widths}<thead><tr>${columns.map(col => `<th scope="col">${inlineHTML(col, view)}</th>`).join('')}</tr></thead>
<tbody>
${rows.map(row => `<tr>${row.map((value, index) => index === 0
		? `<th scope="row">${cell(value)}</th>`
		: `<td${value && value.fail ? ' class="report-fail"' : ''}>${cell(value)}</td>`).join('')}</tr>`).join('\n')}
</tbody>
</table>`;
	}

	// Headings never skip a level: a block asking for a deeper level than
	// the one above it allows is drawn one level below its parent.
	function blocksHTML(blocks, state, view) {
		const drawn = view || PAGE_VIEW;
		const draw = block => {
			if (!block || typeof block !== 'object') return '';
			switch (block.type) {
				case 'heading': {
					const content = inlineHTML(block.parts || block.text, drawn);
					if (drawn.headingClass) return `<p class="${escapeHtml(drawn.headingClass)}">${content}</p>`;
					const wanted = Math.max(3, Math.min(6, Number(block.level) || 3));
					const level = Math.min(wanted, state.level + 1);
					state.level = level;
					return `<h${level}${block.pageBreakBefore ? ' class="report-new-page"' : ''}>${content}</h${level}>`;
				}
				case 'paragraph': {
					// A paragraph given as lines keeps the auditor's line
					// breaks, as a single newline does in the Word report.
					const inner = Array.isArray(block.lines)
						? block.lines.map(line => escapeHtml(line)).join('<br>')
						: inlineHTML(block.parts || block.text, drawn);
					return `<p${block.strong ? ' class="report-strong"' : ''}>${inner}</p>`;
				}
				case 'list':
					return listHTML(block.items, drawn, block.ordered);
				case 'figure':
					return figureHTML(block, drawn);
				case 'table':
					return tableHTML(block, drawn);
				default:
					return '';
			}
		};
		return (blocks || []).map(block => {
			const html = draw(block);
			return drawn.parts && html && block.part ? html.replace(/^<\w+/, tag => `${tag} data-part="${escapeHtml(block.part)}"`) : html;
		}).filter(Boolean).join('\n');
	}

	/**
	 * Blocks drawn for a preview inside the Workbench: options.headingClass
	 * is the class of the line a heading becomes, options.figureClass the
	 * class of each screenshot's figure; links open in a new tab.
	 * options.headings keeps headings as headings, from level 3 down, and
	 * options.parts gives each block its `part` as data-part.
	 */
	function renderBlocks(blocks, options) {
		const o = options && typeof options === 'object' ? options : {};
		return blocksHTML(blocks, { level: 2 }, {
			headingClass: o.headings ? '' : String(o.headingClass || 'report-preview-question'),
			newTab: true,
			figureClass: String(o.figureClass || ''),
			parts: o.parts === true,
		});
	}

	const STYLE = `:root {
	color-scheme: light dark;
	--report-text: #1a1a1a;
	--report-background: #ffffff;
	--report-muted: #4a4a4a;
	--report-link: #0b57a4;
	--report-border: #6b6b6b;
	--report-head: #f0f0f0;
	--report-focus: #0b57a4;
}
@media (prefers-color-scheme: dark) {
	:root {
		--report-text: #f0f0f0;
		--report-background: #121212;
		--report-muted: #c8c8c8;
		--report-link: #8ab4f8;
		--report-border: #8a8a8a;
		--report-head: #262626;
		--report-focus: #8ab4f8;
	}
}
html { background: var(--report-background); color: var(--report-text); }
body { font-family: Arial, Helvetica, sans-serif; font-size: 1rem; line-height: 1.5; max-width: 48rem; margin: 0 auto; padding: 2rem 1rem 4rem; }
h1 { font-size: 2rem; line-height: 1.2; margin: 0 0 0.25rem; }
h2 { font-size: 1.5rem; line-height: 1.25; margin: 2.5rem 0 0.75rem; padding-top: 1rem; border-top: 1px solid var(--report-border); }
h3 { font-size: 1.25rem; margin: 2rem 0 0.5rem; }
h4 { font-size: 1.1rem; margin: 1.5rem 0 0.5rem; }
h5, h6 { font-size: 1rem; margin: 1.25rem 0 0.5rem; }
p, ul, ol { margin: 0 0 0.75rem; }
li > ul, li > ol { margin: 0.25rem 0 0.25rem; }
a { color: var(--report-link); text-underline-offset: 0.15em; }
a:focus-visible { outline: 3px solid var(--report-focus); outline-offset: 2px; }
.report-subtitle { font-size: 1.25rem; margin: 0 0 1rem; }
.report-byline { color: var(--report-muted); margin: 0; }
.report-strong { font-weight: bold; }
.report-alt-format { font-weight: bold; margin-top: 1rem; }
nav ol { margin: 0 0 1rem; padding-left: 1.5rem; }
nav ul { margin: 0 0 1rem; padding-left: 0; list-style: none; }
figure { margin: 1rem 0 1.5rem; }
figure img { display: block; max-width: 100%; height: auto; border: 1px solid var(--report-border); }
figcaption { font-weight: bold; margin-top: 0.5rem; }
table { border-collapse: collapse; width: 100%; margin: 1rem 0 1.5rem; }
caption { text-align: left; font-weight: bold; margin-bottom: 0.5rem; }
th, td { border: 1px solid var(--report-border); padding: 0.4rem 0.6rem; text-align: left; vertical-align: top; }
thead th { background: var(--report-head); }
tbody th { font-weight: normal; }
th > :last-child, td > :last-child { margin-bottom: 0; }
td figure, th figure { margin: 0 0 0.75rem; }
.report-fail { border-left: 3px solid var(--report-text); font-weight: bold; }
@media print {
	:root { color-scheme: light; --report-text: #000000; --report-background: #ffffff; --report-muted: #333333; --report-link: #000000; --report-border: #555555; --report-head: #eeeeee; }
	body { max-width: none; padding: 0; font-size: 11pt; }
	nav { display: none; }
	h2 { border-top: none; padding-top: 0; }
	h2, h3, h4, h5, h6 { break-after: avoid; }
	figure, tr, li { break-inside: avoid; }
	caption { break-after: avoid; }
	.report-new-page { break-before: page; }
	a[href^="http"]::after { content: " (" attr(href) ")"; font-size: 0.9em; }
}`;

	/**
	 * The whole report as one self-contained page: inline styles, the
	 * screenshots embedded as data URLs, no script.
	 *
	 * The model is FettleReportDocument.reportModel's: model.title,
	 * model.titleHref, model.subtitle, model.bylines[], model.altFormatLead
	 * with model.altFormatParts[], model.contentsLabel, model.language,
	 * model.numberedHeadings and model.sections[] – each section a heading and
	 * its blocks (paragraph, list, heading, figure, table). A table cell is
	 * text, a list of lines, or { blocks }.
	 */
	function buildReportPage(model) {
		const m = model && typeof model === 'object' ? model : {};
		const title = String(m.title || '').trim() || 'Untitled project';
		const subtitle = String(m.subtitle || '').trim();
		const used = new Set(['report-title', 'report-contents']);
		const sections = (Array.isArray(m.sections) ? m.sections : [])
			.filter(section => section && String(section.heading || '').trim())
			.map(section => ({ ...section, id: slug(section.heading, used) }));
		const titleHref = WorkbenchUtils.safeLinkHref(m.titleHref);
		const titleInner = titleHref ? `<a href="${escapeHtml(titleHref)}">${escapeHtml(title)}</a>` : escapeHtml(title);
		const bylines = (Array.isArray(m.bylines) ? m.bylines : []).map(line => String(line || '').trim()).filter(Boolean);
		const altFormat = Array.isArray(m.altFormatParts) && m.altFormatParts.length
			? `<p class="report-alt-format">${escapeHtml(m.altFormatLead || '')}${inlineHTML(m.altFormatParts)}</p>`
			: '';
		// Headings that carry their own numbers would be numbered twice.
		const contentsTag = m.numberedHeadings ? 'ul' : 'ol';
		const contents = sections.length
			? `<nav aria-labelledby="report-contents">
<h2 id="report-contents">${escapeHtml(m.contentsLabel || '')}</h2>
<${contentsTag}>
${sections.map(section => `<li><a href="#${section.id}">${escapeHtml(section.heading)}</a></li>`).join('\n')}
</${contentsTag}>
</nav>`
			: '';
		const draw = wanted => sections.filter(wanted).map(section => {
			const state = { level: 2 };
			return `<section${section.pageBreakBefore ? ' class="report-new-page"' : ''} aria-labelledby="${section.id}">
<h2 id="${section.id}">${inlineHTML(section.headingParts || section.heading)}</h2>
${blocksHTML(section.blocks, state)}
</section>`;
		}).join('\n');
		return `<!DOCTYPE html>
<html lang="${escapeHtml(String(m.language || '').trim() || 'en-GB')}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${escapeHtml(title)} – ${escapeHtml(subtitle)}</title>
<style>
${STYLE}
</style>
</head>
<body>
<main>
<header>
<h1 id="report-title">${titleInner}</h1>
<p class="report-subtitle">${escapeHtml(subtitle)}</p>
${bylines.map(line => `<p class="report-byline">${escapeHtml(line)}</p>`).join('\n')}
${altFormat}
</header>
${draw(section => section.cover)}
${contents}
${draw(section => !section.cover)}
</main>
</body>
</html>
`;
	}

	// ---- The CSV findings list ----

	// The columns, in order. Each is a field of the issue record script.js
	// builds; a tracker import maps them by header.
	const ISSUE_COLUMNS = Object.freeze([
		Object.freeze({ key: 'id', label: 'Issue ID' }),
		Object.freeze({ key: 'type', label: 'Type' }),
		Object.freeze({ key: 'title', label: 'Title' }),
		Object.freeze({ key: 'status', label: 'Status' }),
		Object.freeze({ key: 'severity', label: 'Severity' }),
		Object.freeze({ key: 'criteria', label: 'WCAG criteria' }),
		Object.freeze({ key: 'levels', label: 'WCAG level' }),
		Object.freeze({ key: 'section', label: 'Report section' }),
		Object.freeze({ key: 'check', label: 'Check' }),
		Object.freeze({ key: 'pages', label: 'Pages' }),
		Object.freeze({ key: 'urls', label: 'Page URLs' }),
		Object.freeze({ key: 'pageState', label: 'Page state' }),
		Object.freeze({ key: 'component', label: 'Component' }),
		Object.freeze({ key: 'description', label: 'Description' }),
		Object.freeze({ key: 'observed', label: 'Observed behaviour' }),
		Object.freeze({ key: 'impact', label: 'User impact' }),
		Object.freeze({ key: 'browsers', label: 'Browsers' }),
		Object.freeze({ key: 'tool', label: 'Tool' }),
		Object.freeze({ key: 'recommendation', label: 'Recommendation' }),
		Object.freeze({ key: 'screenshots', label: 'Screenshots' }),
	]);

	const BOM = '﻿';
	const RECORD_SEPARATOR = '\r\n';
	// A spreadsheet reads a cell opening with one of these – after any
	// leading space – as a formula, and a tab or line break at the start
	// can carry one past a trimming import.
	const FORMULA_START = /^(?:[\t\r\n]|\s*[=+\-@])/;

	function csvField(value) {
		let text = value == null ? '' : Array.isArray(value) ? value.join('; ') : String(value);
		text = text.replace(/\r\n?/g, '\n');
		if (FORMULA_START.test(text)) text = `'${text}`;
		return `"${text.replace(/"/g, '""')}"`;
	}

	function toCsv(columns, records) {
		const header = columns.map(column => csvField(column.label)).join(',');
		const rows = (records || []).map(record => columns.map(column => csvField(record ? record[column.key] : '')).join(','));
		return BOM + [header].concat(rows).join(RECORD_SEPARATOR) + RECORD_SEPARATOR;
	}

	function buildIssueCsv(issues) {
		return toCsv(ISSUE_COLUMNS, issues);
	}

	return Object.freeze({
		ISSUE_COLUMNS,
		BOM,
		buildReportPage,
		renderBlocks,
		csvField,
		toCsv,
		buildIssueCsv,
	});
}));
