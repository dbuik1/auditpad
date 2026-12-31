/* Auditpad known words: the wordings audit reports and their templates
   commonly use, and the Auditpad part or value each one means.

     topicOf(heading)          the topic a heading names, or null
     valuesFor(label, scope)   the values a label, column heading or
                               placeholder name can mean where `scope` lists
                               the enclosing repeats, the likeliest first
     isKnownHeading(text)      whether a heading is ordinary report wording,
                               so it can name no client
     itemOf(text)              the browser, assistive technology, criterion,
                               severity or principle a text names, or null
     segments(text)            fixed text and the placeholders in it
     isInstruction(text)       whether a text tells the author what to write
     repeatDirective(text)     the source in "repeat this for each browser"
     isNone(text)              whether a text says nothing was found
     isArea(text)              whether a heading names only subjects that
                               checks are grouped by

   Nothing here reads a document or holds an organisation's own wording: a
   word belongs here only when many organisations would use it the same way.

   Loads in the browser as a classic script (window.FettleKnownWords) and in
   Node through require. */
(function (root, factory) {
	const api = factory();
	if (typeof module === 'object' && module.exports) module.exports = api;
	else root.FettleKnownWords = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
	'use strict';

	const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
	const plain = text => String(text || '').normalize('NFKC').toLowerCase()
		.replace(/['’]/g, '').replace(/&/g, ' and ')
		.replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/organiz/g, 'organis').replace(/customiz/g, 'customis');
	const list = text => text.split('|').map(entry => entry.trim());

	/* A topic's heading is one of `names`, or holds one of `within`. `block`
	   is the block Auditpad fills it with, and `over` what its tables and lists
	   go through. */
	const TOPICS = {
		'document-control': { block: 'document-control', names: list('document control|document history|version history|about this document|document information|document details|report details|audit details|version control|revision history') },
		summary: { block: 'summary', names: list('summary|executive summary|management summary|overview|summary of findings|summary of results|key messages|overall result|overall outcome|at a glance|headline results|outcome|overall summary|audit summary|our conclusion|conclusion|in brief') },
		scope: { block: 'scope', names: list('scope|audit scope|scope of the audit|scope of this audit|scope of testing|scope of the evaluation|what we tested|what was tested|scope and conformance target|conformance target|what we audited|what was audited|standard and scope|scope and standard|scope and standards|what we were asked to test') },
		methodology: { block: 'methodology', names: list('methodology|method|approach|our approach|how we tested|test approach|testing approach|audit approach|audit method|testing methodology|audit methodology|how we carried out the audit|how we carry out audits|how the audit was done|how we work|evaluation method') },
		'test-environments': { block: 'test-environments', names: list('test environment|test environments|testing environment|testing environments|browsers and assistive technology|browsers and assistive technologies|browsers and assistive technologies used|technology used|test setup|test setups|testing setup|tools and assistive technology|tools and technology|assistive technology and browsers|tools and environments|devices and software|what we tested with') },
		sample: { block: 'sample', over: 'page', names: list('sample|pages|page sample|pages tested|sample pages|pages sampled|pages in scope|audit sample|the sample|pages and processes tested|pages we tested|pages audited|test sample|pages and journeys|pages reviewed|pages in the sample|representative sample|screens tested|pages and screens tested') },
		'conformance-table': { block: 'conformance-table', over: 'criterion', names: list('conformance|conformance summary|conformance table|wcag conformance|wcag results|wcag checklist|results by success criterion|results by criterion|success criteria|wcag 2 2 results|compliance summary|wcag compliance|success criteria results|criteria results|conformance results|full wcag results|results against wcag|wcag summary|wcag scorecard') },
		'automated-testing': { block: 'automated-testing', over: 'finding', method: 'automated', names: list('automated testing|automated checks|automated test results|automated testing findings|automated testing results|automated scan|automated scans|automated scan results|automated results|automated findings|results from automated tools|automated tool results') },
		'browser-customisation': { block: 'browser-customisation', over: 'browser', names: list('browser customisation|customisation|customised browsers|browser customisation testing|user customisation|custom styles|user styles|browser settings|display customisation|changing browser settings|personalised settings|user preferences|browser customisation results|customised display|customised browser settings') },
		'severity-scale': { block: 'severity-scale', over: 'severity', names: list('severity|severity definitions|severity ratings|severity scale|severity levels|priority ratings|priority levels|priorities|how we rate issues|issue ratings|issue severity|severity rating|rating scale|how we prioritise issues|priority definitions|how we rate severity|what the severity ratings mean|what the priorities mean|impact ratings|severity key') },
		limitations: { block: 'limitations', names: list('limitations|limitations of testing|limitations and exclusions|exclusions|what we did not test|what we did not review|what we did not check|what we did not cover|what this audit did not cover|what was not tested|out of scope|limits of this audit|caveats|not tested|limits of testing|limitations of this audit') },
		'retest-changes': { block: 'retest-changes', names: list('changes since the last audit|changes since last audit|changes since the previous report|retest results|retest|progress since last audit|changes since the previous audit|progress since the last audit') },
		'follow-up': { block: 'follow-up', names: list('next steps|follow up|areas to follow up|follow up actions|recommended next steps|what to do next|what happens next|further work|further testing') },
		'alternative-formats': { block: 'alternative-formats', names: list('alternative formats|accessible formats|other formats|this report in other formats|getting this report in another format|request another format|report formats') },
		findings: { over: 'finding', names: list('findings|what we found|detailed findings|issues|issues found|audit findings|barriers|barriers found|accessibility issues|the issues|problems found|detailed issues|manual findings|manual testing|manual testing findings|manual testing results|findings and recommendations|issues and recommendations|detailed results|results|issue details|finding details|issue log|accessibility barriers|findings in detail|issues in detail|audit results|accessibility findings') },
		pages: { over: 'page', names: list('results by page|findings by page|page by page results|page by page|page results|page findings|page reports|issues by page') },
		criteria: { over: 'criterion', names: list('findings by success criterion|findings by criterion|issues by success criterion|results by wcag criterion|success criterion results in detail') },
		principles: { over: 'principle', names: list('findings by principle|results by principle|issues by principle') },
		contact: { value: 'contact.line', names: list('contact|contact us|contact details|contacts|questions|questions about this report|who to contact|get in touch|further information|get help with this report') },
	};
	// Looked up by words from a document, so nothing is inherited.
	const TOPIC_NAMES = Object.create(null);
	Object.keys(TOPICS).forEach(id => TOPICS[id].names.forEach(name => { TOPIC_NAMES[name] = id; }));

	// Headings that name no topic of their own and still name no client.
	const COMMON_HEADINGS = new Set(list('before|before customisation|default|default view|default settings|default appearance|after|after customisation|standard view|original view|introduction|background|purpose|about this report|about this audit|about us|about the audit|appendix|appendices|glossary|references|description|details|recommendation|recommendations|impact|who is affected|what we found|how to fix it|how to fix|evidence|screenshots|screenshot|notes|terms used|contents|what this report covers|accessibility statement|accessibility statement inputs|high priority|medium priority|low priority|good practice|what works well|positive findings|disclaimer|copyright|how to use this report|how to read this report|reading this report|issue summary|summary of issues|tools used|standards used|legal background|legislation|the standard|wcag|steps to reproduce|result|affected pages|where we found it|the problem|the fix|purpose of this report|purpose of the report|who this report is for|who should read this report|audience|legal duty|legal duties|legal requirements|standard and legal duty|the law|your accessibility statement|scope and approach|criteria not met|failed criteria'));

	/* What each value is called, as a label, a column heading or a
	   placeholder's name. Earlier values win where two share a name. */
	const LABELS = {
		'project.title': list('project|project name|project title|service|service name|name of service|name of the service|service title|website|website name|site|site name|name of website|name of the website|product|product name|application|application name|app|app name|system|system name|service tested|website tested|product tested|service or website|website or service|website or app name|website or app|digital service|service audited|website audited|name of service or website|platform'),
		'project.address': list('url|website address|web address|site address|website url|service url|service address|site url|address tested|address of the service|service web address|start url|start address|address|link|link to service'),
		'project.summary': list('service description|description of the service|description of service|project summary|about the service|project description|description of the website|what the service does|service summary|scope|scope of audit|scope of the audit|audit scope|what was in scope'),
		'project.target': list('conformance target|target|standard|standards|target standard|target level|audit target|standard tested against|conformance standard|wcag version|wcag version and level|target conformance|standard used|tested against|target conformance level|wcag target|standard and level|conformance level'),
		'tester.names': list('auditor|auditors|tester|testers|author|authors|prepared by|tested by|written by|report author|auditor name|auditors name|name of auditor|names of auditors|auditor names|tester name|tester names|testers name|consultant|consultants|lead auditor|audited by|assessor|assessors|carried out by|audit carried out by|audit by|your name|consultant name|author name|lead consultant|report by'),
		'tester.departments': list('department|team|auditors team|testing team|auditor team'),
		'audit.month': list('month|report month|month and year|month year|month of audit|month of report|audit month'),
		'audit.testingDate': list('testing date|testing dates|date of testing|dates of testing|test date|test dates|date tested|dates tested|audit date|audit dates|date of audit|dates of audit|date of the audit|tested on|testing period|audit period|date of test|review date|review dates|dates of review|date of review|when we tested|testing carried out|testing took place|date range|fieldwork dates|dates of fieldwork|evaluation date|start and end dates|dates of the audit'),
		'audit.issued': list('report date|date of report|date of the report|date issued|issue date|issued|issued on|date of issue|publication date|published|date published|report issued|date of publication|report issue date|date reported'),
		'audit.version': list('version|report version|version number|document version|version no|document version number'),
		'audit.browsers': list('browsers|browsers used|browsers tested|browser|browsers and versions|browser versions|browser and version|list of browsers|browsers in scope'),
		'audit.assistiveTechnology': list('assistive technology|assistive technologies|assistive technology used|assistive technologies used|assistive tech|list of assistive technologies|assistive technology and versions|screen readers and other assistive technology'),
		'audit.tools': list('tools|tools used|testing tools|automated tools|automated tools used|tool|automated tool|test tools|names of tools|automated testing tools|automated tool names|tool names|audit tools|name of tool|tool name'),
		'device.ios': list('ios|ios device|ios devices|iphone|ios version'),
		'device.android': list('android|android device|android devices|android version'),
		'contact.line': list('contact|contact details|contact us|contact name|contact email|email|email address|contact name and email|contact person|our contact|queries|questions|team email|auditor email|contact for questions|contact address'),
		'contact.altFormat': list('alternative formats|alternative format contact|alternative format|contact for alternative formats|alternative formats contact|accessible format contact|alternative format email|accessible format requests'),
		'summary.text': list('summary|executive summary|overall outcome|summary of results|key messages|overall result|summary of findings|overall summary|summary text|audit summary|short summary|headline result|overall conclusion|outcome of the audit|main findings|key findings'),
		'browser.name': list('browser|browser name|name|name of browser|browsers|browser tested'),
		'browser.version': list('version|browser version|version number|version tested'),
		'browser.customisationResult': list('result|results|what happened|outcome|notes|observations|observation|what changed|after|customisation result|effect|what we saw|after customisation|customised|comments|behaviour|findings|finding|what we found|result of customisation|what happened when we changed the settings|how the page behaved|what happened in this browser|details|description'),
		'assistiveTechnology.name': list('assistive technology|name|screen reader|assistive technologies|technology|assistive technology name|software|assistive technology and version|name and version|name of assistive technology'),
		'page.name': list('page|page name|name|page title|title|screen|page or screen|page tested|name of page|screen name|pages|page or process|page or journey|page or step|template|title of page|page or component|page or view|journey step|pages tested'),
		'page.address': list('url|address|web address|link|location|page address|page url|page link|address of page|url of page|web address url'),
		'page.reason': list('reason|why chosen|why we chose it|reason for inclusion|reason chosen|why selected|rationale|why included|reason for selection|why it was chosen|why it was included|reason for choosing|why this page|reason included|why we included it|why we picked it|why we tested it|reason selected|reason for choosing it|why it is in the sample'),
		'area.name': list('area|test area|category|area name|topic|theme|name'),
		'check.name': list('check|check name|test|test name|name|checkpoint'),
		'check.result': list('result|outcome|status|pass or fail|check result'),
		'check.text': list('notes|observation|observations|comments|what we found|details|finding|findings|description'),
		'check.recommendation': list('recommendation|recommendations|how to fix|how to fix it|fix|suggested fix'),
		'check.criteria': list('wcag|success criterion|success criteria|criterion|criteria|wcag criteria|wcag reference|wcag success criteria'),
		'check.pages': list('pages|page|pages tested|tested on'),
		'finding.position': list('number|no|ref|reference|id|issue number|issue no|issue id|finding number|issue ref|issue reference|finding id|finding ref|finding reference|n|num|barrier number|reference number|1|nn|issue|finding'),
		'finding.name': list('issue title|issue name|finding title|finding name|short title|title|name|issue|finding|problem|barrier|issue heading|title of issue|title of the issue|name of issue|name of the issue|short name|short description|issue summary|finding summary|barrier title|barrier name|problem title|one line summary|short title of the issue|short issue title|brief title|issue short title|title of finding|summary|short title for the issue|name of the barrier|short title of the problem'),
		'finding.description': list('description|what is wrong and who it affects|what is wrong and who is affected|what is wrong and why it matters|issue description|what we found|details|detail|what is wrong|whats wrong|the problem|observation|observations|issue details|finding description|description of the issue|description of issue|describe the issue|describe the problem|describe the barrier|describe what you found|explain the problem|explain the issue|what happens|what happened|current behaviour|description of the problem|description of finding|problem description|describe the finding|evidence|explain what is wrong|describe what happens|describe what is wrong|barrier description|description of the barrier|describe what happens and who it affects|describe the problem and who it affects|finding|findings|problem|issue|the issue|notes|results'),
		'finding.scope': list('where|location|page|pages|pages affected|affected pages|where found|found on|affects|where it occurs|where we found it|page or pages|page affected|page or component|where it happens|page name|pages where found|where seen|locations|pages where this happens|page names|where this happens|list of pages|which pages|page or pages affected|found at|location of issue|page tested|affected page|page or screen'),
		'finding.criteria': list('wcag|wcag reference|success criterion|success criteria|criterion|criteria|wcag criterion|wcag criteria|wcag success criterion|wcag success criteria|guideline|wcag sc|sc|wcag 2 2 reference|wcag 2 2 criterion|wcag 2 2 success criterion|wcag ref|wcag 2 2|criterion number|criterion number and name|success criterion number and name|failed criterion|criteria failed|criterion failed|relevant criteria|wcag number and name|success criteria failed|wcag criterion number and name|success criterion failed|number and name|wcag 2 2 criteria'),
		'finding.recommendation': list('recommendation|recommendations|how to fix|fix|fixes|suggested fix|suggested fixes|how to fix it|remediation|solution|what to do|recommended action|advice|suggested solution|recommended fix|how to put it right|what to change|what needs to change|explain how to fix it|describe the fix|describe how to fix it|describe how to fix the issue|our recommendation|we recommend|what we recommend|the fix|say how to fix it|action|action needed|suggested remedy|how to resolve|proposed fix|how it can be fixed|explain how to fix the problem|recommended change'),
		'finding.severity': list('severity|priority|rating|severity rating|impact rating|severity level|issue severity|priority level|priority rating|severity label|impact level|critical serious moderate minor|critical serious moderate or minor|high medium low|high medium or low|level of severity'),
		'finding.tool': list('tool|found by|detected by|tool used|found with|tool name|reported by|rule and tool'),
		'severity.name': list('severity|level|rating|priority|severity level|priority level|name|severity rating|priority rating|label'),
		'severity.definition': list('definition|meaning|description|what it means|what this means|explanation|impact|how we define it'),
		'criterion.number': list('number|ref|sc|reference|no|criterion number|sc number|criterion no|wcag ref|wcag number|wcag reference|id'),
		'criterion.name': list('success criterion|criterion|name|criterion name|title|wcag success criterion|requirement|wcag criterion|success criterion name|success criteria|criteria|wcag criteria|wcag 2 2 success criterion|wcag 2 2 criterion|success criterion title|wcag'),
		'criterion.level': list('level|conformance level|wcag level|a or aa|level a or aa'),
		'criterion.result': list('result|outcome|status|conformance|met|pass or fail|supported|compliance|met or not met|pass fail|conformance result|pass fail not applicable|pass fail or not applicable|result pass fail or not applicable|conforms|verdict|finding'),
		'criterion.reasons': list('notes|comments|reason|remarks|reasons|explanation|comment|note|details|supporting notes|remarks and explanations|why|evidence|what we found|observations'),
		'principle.name': list('principle|name|wcag principle|principle name'),
	};
	const LABEL_INDEX = Object.create(null);
	Object.keys(LABELS).forEach(value => LABELS[value].forEach(name => (LABEL_INDEX[name] = LABEL_INDEX[name] || []).push(value)));
	// Who the report is for has no value in a report.
	const CLIENT_LABELS = new Set(list('client|client name|customer|customer name|organisation|organisation name|name of client|name of organisation|client organisation|commissioned by|prepared for|company|company name|name of the organisation|name of the client|service owner|for|clients name|audited organisation|the client|requested by|report for|your organisation'));
	// One kind of a thing a report lists whole: the value holds more than it names.
	const NARROWER = { 'audit.assistiveTechnology': new Set(list('screen reader|screen readers|screen readers used|screen reader used|magnifier|screen magnifier|screen magnification|magnification software|speech recognition|voice control|voice recognition|switch|switch access')), 'audit.browsers': new Set(list('desktop browser|desktop browsers|mobile browser|mobile browsers|main browser|other browsers')) };
	const DATE_LABELS = new Set(list('date|dates|insert date|day month year|dd mm yyyy|dd mm yy|dd month yyyy|dd mmm yyyy|d month yyyy|start date|end date|day month and year'));
	// Never sent to a value by a generic name when no repeat encloses it.
	const VALUE_SOURCE = name => (/^(project|tester|audit|device|contact|summary)\./.test(name) ? null : name.split('.')[0]);

	const LEADS = /^(?:(?:please|insert|enter|add|type|write|state|provide|give|include|put|fill in|complete|record|set out|names? of|select|choose|say|your|the|a|an|this|each|in full|here|full)\s+)+/;
	const TAILS = /(?:\s+(?:here|goes here|eg .*|e g .*|for example .*|if known|if any|of the audit|tested|in full|\d+))+$/;
	/* A label without what carries no meaning: an instruction's verb, an
	   article, "here". The whole label is tried first. */
	function readings(label) {
		// Nothing this long is a label, and the patterns here are slow on it.
		if (String(label || '').length > 200) return [];
		const name = plain(String(label || '').replace(/\([^)]*\)/g, ' ').replace(/[,;](?:\s*(?:e\.g\.|for example|such as)).*$/i, ' '));
		return Array.from(new Set([plain(label), name, name.replace(TAILS, ''), name.replace(LEADS, ''), name.replace(LEADS, '').replace(TAILS, '')])).filter(Boolean);
	}

	function valuesFor(label, scope) {
		const inner = (scope || []).slice().reverse();
		const rank = value => {
			const source = VALUE_SOURCE(value);
			return source === null ? inner.length : inner.indexOf(source);
		};
		for (const name of readings(label)) {
			const found = (LABEL_INDEX[name] || []).filter(value => rank(value) >= 0).sort((a, b) => rank(a) - rank(b));
			if (found.length) return found;
		}
		return [];
	}
	const inSet = (label, set) => readings(label).some(name => set.has(name));
	const broader = label => Object.keys(NARROWER).find(value => inSet(label, NARROWER[value])) || null;
	/* A gap for one thing a list or heading goes through, as its values:
	   "Browser and version". */
	function slotItem(label) {
		const name = plain(label).replace(/^(?:name of (?:the )?|the |a |an |each |insert |enter |add )+/, '');
		if (/^browsers?(?: names?)?(?: (?:and )?versions?(?: number)?)$/.test(name)) return { over: 'browser', text: '{browser.name} {browser.version}' };
		if (/^browsers?(?: names?)?$/.test(name)) return { over: 'browser', text: '{browser.name}' };
		if (/^(?:screen readers?|assistive technolog(?:y|ies))(?: names?)?(?: (?:and )?versions?)?$/.test(name)) return { over: 'assistiveTechnology', text: '{assistiveTechnology.name}' };
		return null;
	}
	const isClient = label => inSet(label, CLIENT_LABELS);
	const isDate = label => inSet(label, DATE_LABELS);
	// What an organisation calls a group of checks varies; the subjects don't.
	const AREA_WORDS = new Set(list('image|images|picture|pictures|graphics|icons|non|text|content|media|multimedia|audio|video|videos|captions|colour|color|colours|contrast|resize|resizing|reflow|zoom|magnification|spacing|structure|headings|heading|landmarks|semantics|page|layout|tables|table|lists|keyboard|access|focus|order|links|link|buttons|controls|navigation|menus|forms|form|errors|error|inputs|labels|screen|reader|readers|assistive|technology|pointer|touch|gestures|motion|animation|time|timing|limits|movement|documents|pdf|pdfs|language|reading|visual|design|mobile'));
	const isArea = heading => {
		const found = plain(heading).split(' ').filter(word => word && !/^(?:and|or|of|the|with|on|to|in|for|\d+)$/.test(word));
		return found.length > 0 && found.length < 8 && found.every(word => AREA_WORDS.has(word));
	};

	function topicOf(heading) {
		const name = plain(heading).replace(/^(?:appendix|annex|section|part) (?:[a-z]|\d+) /, '').replace(/^(?:the|our|my) /, '').replace(/\bi\b/g, 'we');
		if (!name) return null;
		const exact = TOPIC_NAMES[name] || TOPIC_NAMES[name.replace(/ (?:of|for) (?:the )?(?:audit|report|evaluation|testing)$/, '')] || TOPIC_NAMES[plain(heading)];
		if (exact) return Object.assign({ id: exact, exact: true }, TOPICS[exact]);
		// A longer heading that plainly holds a topic's own words.
		if (name.split(' ').length > 9) return null;
		const inside = Object.keys(TOPIC_NAMES).filter(entry => entry.includes(' ') && ` ${name} `.includes(` ${entry} `)).sort((a, b) => b.length - a.length)[0];
		return inside ? Object.assign({ id: TOPIC_NAMES[inside], exact: false }, TOPICS[TOPIC_NAMES[inside]]) : null;
	}

	const BROWSERS = [
		['Google Chrome', /^(?:google )?chrome$/], ['Firefox', /^(?:mozilla )?firefox$/], ['Microsoft Edge', /^(?:microsoft |ms )?edge$/],
		['Safari', /^(?:apple |mobile )?safari$/], ['Opera', /^opera$/], ['Samsung Internet', /^samsung internet$/], ['Brave', /^brave$/], ['Internet Explorer', /^(?:microsoft )?internet explorer(?: 11)?$/],
	];
	const ASSISTIVE = [
		['JAWS', /^jaws$/], ['NVDA', /^nvda$/], ['Narrator', /^(?:windows |microsoft )?narrator$/], ['VoiceOver', /^(?:apple )?voice ?over(?: (?:on|for) .*)?$/],
		['TalkBack', /^(?:android )?talk ?back$/], ['ZoomText', /^zoom ?text$/], ['Dragon', /^(?:nuance )?dragon(?: naturallyspeaking| professional)?$/], ['Read&Write', /^read(?: and |)write$/],
		['Windows Magnifier', /^(?:windows )?magnifier$/], ['Voice Control', /^(?:apple )?voice (?:control|access)$/], ['Fusion', /^fusion$/], ['Orca', /^orca$/],
	];
	const PRINCIPLES = ['Perceivable', 'Operable', 'Understandable', 'Robust'];
	const SEVERITIES = ['critical', 'serious', 'moderate', 'minor'];
	const OTHER_SEVERITIES = ['high', 'medium', 'low', 'major', 'blocker', 'urgent', 'very high', 'severe', 'advisory', 'best practice'];

	/* A thing a report repeats a part for, named by a heading or a first
	   cell: { over, pattern, bind }, where `pattern` is the text with the
	   thing's values as tokens. */
	function itemOf(text) {
		const value = String(text || '').trim();
		if (!value || value.length > 160 || value.includes('\n')) return null;
		const criterion = /^((?:WCAG(?: 2\.\d)?|SC|Success criterion|Criterion)\s+)?([1-4]\.[1-5]\.\d{1,2})(\s*[:.–-]?\s*)(.*?)((?:\s*[(:,–-]\s*|\s+)(Level )?(A{1,3})\s*\)?)?$/i.exec(value);
		if (criterion && (criterion[4] || criterion[1])) {
			const level = criterion[7] && criterion[7] === criterion[7].toUpperCase() ? criterion[7] : '';
			const name = criterion[4].trim();
			const tail = level ? criterion[5].replace(criterion[7], '{criterion.level}') : (criterion[5] || '');
			return { over: 'criterion', pattern: `${criterion[1] || ''}{criterion.number}${name ? `${criterion[3] || ' '}{criterion.name}` : ''}${tail}`, bind: Object.assign({ 'criterion.number': criterion[2] }, name && { 'criterion.name': name }, level && { 'criterion.level': level }) };
		}
		const principle = /^((?:Principle\s+)?)(?:([1-4])([.:\s–-]+))?(Perceivable|Operable|Understandable|Robust)$/i.exec(value);
		if (principle) return { over: 'principle', pattern: `${principle[1]}${principle[2] ? `{principle.position}${principle[3]}` : ''}{principle.name}`, bind: { 'principle.name': principle[4] } };
		const severity = /^((?:Severity|Priority)\s*[:–-]?\s*)?([A-Za-z]+(?: high)?)((?:[\s-](?:severity|priority|impact))?(?:\s(?:issues|findings|barriers|problems))?)$/i.exec(value);
		if (severity && SEVERITIES.concat(OTHER_SEVERITIES).includes(severity[2].toLowerCase())) {
			return { over: 'severity', pattern: `${severity[1] || ''}{severity.name}${severity[3]}`, bind: { 'severity.name': severity[2] }, foreign: !SEVERITIES.includes(severity[2].toLowerCase()) };
		}
		const versioned = /^(.*?)(?:(\s*(?:version|v)?\.?\s*)(\d+(?:\.\d+)*))?((?:\s+(?:on|for)\s+.+)?)$/i.exec(value);
		const named = plain(versioned[1]);
		if (BROWSERS.some(([, pattern]) => pattern.test(named))) {
			return { over: 'browser', pattern: `{browser.name}${versioned[3] ? `${versioned[2]}{browser.version}` : ''}`, bind: Object.assign({ 'browser.name': versioned[1].trim() }, versioned[3] && { 'browser.version': versioned[3] }) };
		}
		if (ASSISTIVE.some(([, pattern]) => pattern.test(named))) return { over: 'assistiveTechnology', pattern: '{assistiveTechnology.name}', bind: { 'assistiveTechnology.name': value } };
		const numbered = /^(Issue|Finding|Barrier|Problem|Defect|Observation|Page|Screen)(\s*(?:no\.?|#|number)?\s*)(\d+|[A-Z]{1,4}-?\d+)(?:(\s*[:.)–-]\s*|\s+)(.+))?$/i.exec(value);
		if (numbered) {
			const over = /^(page|screen)$/i.test(numbered[1]) ? 'page' : 'finding';
			return { over, pattern: `${numbered[1]}${numbered[2]}{${over}.position}${numbered[5] ? `${numbered[4]}{${over}.name}` : ''}`, bind: numbered[5] ? { [`${over}.name`]: numbered[5] } : {}, numbered: true };
		}
		const labelled = /^(Page|Issue|Finding|Barrier)(\s*[:–]\s*)(.+)$/i.exec(value);
		if (labelled) {
			const over = /^page$/i.test(labelled[1]) ? 'page' : 'finding';
			return { over, pattern: `${labelled[1]}${labelled[2]}{${over}.name}`, bind: { [`${over}.name`]: labelled[3] }, numbered: true };
		}
		return null;
	}

	const INSTRUCTION = /^(?:please\s+)?(?:insert|add|describe|enter|list|summari[sz]e|explain|include|write|state|provide|give|outline|record|type|set out|say|note any|use (?:this|the) (?:[\w-]+ ){0,2}(?:section|table|space|layout)|delete|replace|copy|repeat|complete|fill in|attach|paste|show|one (?:paragraph|sentence|row|section)|briefly|(?:a )?(?:short|brief) (?:summary|description|paragraph)|(?:two|three|2|3)(?: or (?:three|four|3|4))? (?:sentences|paragraphs))\b/i;
	/* A note to whoever fills the template in, which no report keeps. One that
	   says when to delete a part is a rule about the part, not a note. */
	const isNote = text => {
		const value = String(text || '').trim().replace(/^\W+/, '');
		const told = /\b(?:delete|remove) (?:this|these|the above|all) (?:\w+ )?(?:paragraph|section|text|note|notes|box|line|lines|page|guidance|instructions?|wording)\b(.{0,24})/i.exec(value);
		if (told && /^\W*(?:if|unless|where|for)\b/i.test(told[1])) return false;
		return !!told || /^(?:instructions?|guidance|guidance notes?|(?:note|notes) (?:to|for) (?:the )?(?:author|auditor|writer|editor|tester|consultant)s?|(?:author|auditor|editor|writer|drafting|template)(?:['’]?s)? (?:note|notes|guidance|instructions?))\s*[:–-]/i.test(value);
	};
	// "If a page has no issues write: We found none." gives the words itself.
	const whenNone = text => {
		const match = /^(?:if|where|when)\b[^:]{0,80}\b(?:no|none|nothing|not)\b[^:]{0,60}?\b(?:write|say|state|enter|put|use|insert|add)\b\s*:?\s*["'“‘]?(.+?)["'”’]?$/i.exec(String(text || '').trim());
		return match && isNone(match[1]) ? match[1].trim() : null;
	};
	const isInstruction = text => INSTRUCTION.test(String(text || '').trim());

	const ELEMENT = /^(?:h[1-6]|a|p|b|i|img|div|span|main|nav|header|footer|aside|section|article|ul|ol|li|dl|dt|dd|table|thead|tbody|tr|th|td|caption|form|input|button|select|option|textarea|fieldset|legend|iframe|svg|canvas|video|audio|track|html|head|body|meta|link|script|style|br|hr|em|strong)(?:\s+[a-z-]+=.*)?$/;
	const PLACEHOLDER = /\{\{\s*([^{}\n]+?)\s*\}\}|«\s*([^«»\n]{1,600}?)\s*»|\[\[?([^[\]]{2,600})\]\]?|<<?([A-Za-z][^<>]{0,600})>>?|(_{3,}|\.{6,}|…{2,})|\b(X{2,}(?:[/. -]X{2,})*)\b|\b((?:DD?|dd?)[ /.-](?:M{2,4}|mm|Month)[ /.-](?:YYYY|yyyy|YY|yy))\b|\b(TBC|TBD)\b|(Click (?:or tap )?(?:here )?to (?:enter|add|choose)[^.\n]*\.?)/g;
	/* Fixed text and the places in it somebody fills in: { text } and
	   { slot, shown }, the placeholder's name and the text it stands as. */
	function segments(text) {
		const out = [];
		const value = String(text || '');
		let from = 0;
		let match;
		PLACEHOLDER.lastIndex = 0;
		while ((match = PLACEHOLDER.exec(value))) {
			const name = match.slice(1).find(entry => entry !== undefined) || '';
			// A bracketed number is a reference, not a gap to fill.
			if (match[3] !== undefined && /^\s*\d+\s*$/.test(match[3])) continue;
			// Angle brackets round an element's name are code being described.
			if (match[4] !== undefined && ELEMENT.test(match[4])) continue;
			if (match.index > from) out.push({ text: value.slice(from, match.index) });
			const blank = match[5] || match[8] || match[9] || (match[6] && !/\//.test(match[6]));
			out.push({ slot: blank ? '' : match[6] ? 'date' : name.trim(), shown: match[0] });
			from = match.index + match[0].length;
		}
		if (from < value.length) out.push({ text: value.slice(from) });
		return out;
	}

	const SOURCE_WORDS = [['browser', /\bbrowsers?\b/i], ['assistiveTechnology', /\b(?:assistive technolog(?:y|ies)|screen readers?)\b/i], ['finding', /\b(?:issues?|findings?|barriers?|problems?)\b/i], ['page', /\b(?:pages?|screens?)\b/i], ['criterion', /\b(?:success )?criteri(?:on|a)\b/i], ['principle', /\bprinciples?\b/i], ['severity', /\b(?:severity|priority)\b/i]];
	const sourceIn = text => (SOURCE_WORDS.find(([, pattern]) => pattern.test(String(text || ''))) || [null])[0];
	function repeatDirective(text) {
		const match = /\b(?:repeat|copy|duplicate|use one|one|add (?:a|one|another)|complete (?:a|one)|fill in (?:a|one))\b[^.]*?\b(?:for (?:each|every)|per)\b([^.]*)/i.exec(String(text || ''));
		return match ? sourceIn(match[1]) : null;
	}

	const isNone = text => /^(?:no|none|nothing|there (?:are|were|is|was) no(?:ne|thing)?|we (?:found|did not find|didn.t find))\b/i.test(String(text || '').trim()) && /\b(?:no|none|nothing|not|didn.t)\b/i.test(text) && /\b(?:issues?|findings?|barriers?|problems?|found|failures?)\b/i.test(text) && String(text).trim().length < 120;
	const isPicture = name => /\b(?:screenshots?|screen ?shots?|image|picture|photo)\b/i.test(String(name || ''));
	const isKnownHeading = text => {
		const name = plain(text).replace(/\bi\b/g, 'we');
		const topic = topicOf(text);
		return COMMON_HEADINGS.has(name) || !!broader(text) || !!(topic && topic.exact) || (own(LABEL_INDEX, name) && !/^\d+$/.test(name));
	};

	return { plain, topicOf, topics: () => Object.keys(TOPICS), valuesFor, isClient, isDate, broader, slotItem, isNote, whenNone, isArea, isKnownHeading, itemOf, segments, isInstruction, repeatDirective, sourceIn, isNone, isPicture, SEVERITIES, PRINCIPLES };
}));
