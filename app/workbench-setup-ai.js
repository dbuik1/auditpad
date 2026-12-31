/* Auditpad Workbench – AI help with the questions a report setup leaves open.

   The rules in report-draft.js settle what the documents show and ask about
   the rest. The report-setup-assist feature (fettle-ai.js) asks an AI model
   which of the answers on offer fits each question, and the
   report-setup-recording feature asks the same with a recording of an audit
   to answer from. This module holds
   everything about that request that is not transport, so the Workbench and
   the evaluation tool (tools/eval_report_setup.js) build and check it the
   same way:

   - outline() reduces a draft to what the request may carry: the headings of
     the drafted report, each open question with its answers, and the start of
     the passages it is about. Names, addresses and contact details are
     replaced, and whatever still holds one is left out. `safe` is false
     where one is left in what remains, and then nothing may be sent. What
     someone says in a recording is treated the same way; its pictures go as
     they are.
   - request() builds the request from an outline, inside the context fields
     the person's settings allow.
   - verify() checks a reply against the outline. An answer to a question that
     was not asked, or one the question does not offer, is dropped on its own.
     One that says a moment of the recording settled it, where there is no
     such moment, is not taken as sure.

   The model picks from the answers offered and writes no text. A question's
   key quotes the documents, so questions travel under ids of their own.

   Nothing here changes a setup: WorkbenchReportSetup.withSuggestions does.

   UMD: browser global `WorkbenchSetupAi`, loaded after fettle-ai.js,
   workbench-redaction.js and workbench-setup-recording.js; module in Node. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(require('./fettle-ai.js'), require('./workbench-redaction.js'), require('./workbench-setup-recording.js'));
	} else {
		root.WorkbenchSetupAi = factory(root.FettleAi, root.WorkbenchRedaction, root.WorkbenchSetupRecording);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (FettleAi, Redaction, Recording) {
	'use strict';
	if (!FettleAi || !Redaction || !Recording) throw new Error('workbench-setup-ai.js needs fettle-ai.js, workbench-redaction.js and workbench-setup-recording.js loaded first');

	const FEATURE_ID = 'report-setup-assist';
	const RECORDING_FEATURE_ID = 'report-setup-recording';
	const entry = FettleAi.featureById(FEATURE_ID);
	const MAX_ITEMS = entry.cap.items;
	const EXCERPT_CHARS = entry.cap.charsPerItem;
	const EXCERPTS_EACH = 3;
	const WITHHELD = '[Withheld]';
	const MAX_STILLS = FettleAi.featureById(RECORDING_FEATURE_ID).cap.images;

	const flat = text => String(text || '').replace(/\s+/g, ' ').trim();
	const excerpt = text => (text.length > EXCERPT_CHARS ? `${text.slice(0, EXCERPT_CHARS - 1).trim()}…` : text);
	// What a redaction put in, which is not a name left behind.
	const PLACEHOLDERS = /\[(?:Organisation|Service|Person|Place|Page|Detail|URL|Email|Phone)(?: \d+)?\]/g;

	// A field of the format, such as {page.name}.
	const FIELDS = /\{[\w.]+\}/g;

	/* Why the rules left each kind of question open, in the model's terms.
	   The interface's own reasons speak to the person and are not sent. */
	const WHY = Object.freeze({
		'no-client-value': 'The files name the client here. Auditpad records a project title, not a client name.',
		'only-in-copies': 'Filled-in reports have this part and the template does not.',
		'which-date': 'The files give a date here.',
		varies: 'The wording differs between the reports.',
		'names-client': 'The passage names a client, so its words cannot be kept.',
		unproven: 'Only reports for one client show this wording, so nothing shows it suits every client.',
		'some-criteria': 'The files list some of the success criteria here.',
		'some-findings': 'The files list some of the findings here.',
		heading: 'Nothing shows this heading is the same in every report.',
		shared: 'Every report has this wording.',
		'severity-names': 'The files name the severity levels their own way.',
		'unknown-gap': 'Auditpad records nothing known to fill this gap.',
		table: 'This table matches none that Auditpad prints exactly.',
		'unknown-label': 'Auditpad records nothing known to match this label.',
		'unknown-column': 'Auditpad records nothing known to match this column.',
		placeholder: 'The template leaves a gap to fill here.',
		replaced: 'The reports replace this part of the template.',
		'copies-differ': 'The reports reword this part of the template.',
		instruction: 'The passage reads as a note to the person writing the report.',
		'severity-scale': 'The files explain severity in their own words.',
		picture: 'The files have a picture here.',
		empty: 'The heading has nothing under it in the files.',
		repeats: 'This part reads as one entry of a list.',
	});
	// Which kinds of file a question's places were read from.
	function readFrom(sources) {
		const { templates = 0, reports = 0 } = sources || {};
		const filled = reports === 1 ? 'one filled-in report' : `${reports} filled-in reports`;
		if (templates && reports) return `the template and ${filled}`;
		if (templates) return 'the template';
		return reports ? filled : '';
	}

	// ---- what a recording gives ----

	// What an auditor says that a report records, whatever the questions ask.
	const RECORDED = /\b(?:nvda|jaws|voiceover|talkback|narrator|zoomtext|magnif\w+|screen readers?|keyboard|chrome|firefox|safari|edge|windows|macos|ios|iphone|ipad|android|versions?|critical|serious|moderate|minor|high|medium|low|priority|severity|pass(?:es|ed)?|fail(?:s|ed)?|dates?|reports?|templates?|sections?|tables?|columns?|leave|fill)\b/gi;
	const longWords = text => new Set((flat(text).toLowerCase().match(/\p{L}{4,}/gu) || []));

	/* The pictures a request may carry, in order. Over the limit, those the
	   recording shows longest are kept. */
	function stillsOf(recordings) {
		const all = recordings.flatMap((file, index) => file.stills.map(still => ({ index, name: file.name, at: still.at, held: still.held, image: still.image })));
		const kept = new Set(all.slice().sort((a, b) => b.held - a.held || a.index - b.index || a.at - b.at).slice(0, MAX_STILLS));
		return all.filter(still => kept.has(still));
	}
	/* What was said, in order, limited to the sentences nearest to what is
	   asked. A transcript without capitals gives none: a name in it can't be
	   told from any other word. */
	function speechOf(recordings, about) {
		const all = recordings.flatMap((file, index) => (Recording.hasCapitals(file.passages) ? file.passages.map(passage => ({ index, name: file.name, at: passage.at, text: passage.text })) : []));
		const wanted = longWords(about);
		const weight = passage => [...longWords(passage.text)].filter(word => wanted.has(word)).length + (passage.text.match(RECORDED) || []).length;
		const ranked = all.map((passage, order) => ({ passage, order, weight: weight(passage) })).sort((a, b) => b.weight - a.weight || a.order - b.order);
		// Twice the limit, since a sentence with a name in it is left out later.
		const kept = new Set(ranked.slice(0, MAX_ITEMS * 2).map(entry => entry.passage));
		return all.filter(passage => kept.has(passage)).map(passage => Object.assign({ weight: weight(passage) }, passage));
	}

	/* The outline of a draft: { safe, headings, questions, ids }. A heading is
	   { level, text }; a question is { id, ask, why, from, under, answers,
	   excerpts }, with each answer { id, label, likely }: `likely` marks the
	   answers the rules found fit, and the rest are what else Auditpad could
	   print there. `why` says why the rules left it open and `from` which
	   kinds of file it was read from; neither carries any of the documents.
	   `ids` gives the setup's own id for each question, and stays on the
	   device.

	   `draft` is { headings, questions } as WorkbenchReportSetup.draft gives
	   them, `privacy` its privacy(), and `wording` { ask(question),
	   answer(question, choice) } the interface's own words for each.

	   With `recordings`, the files WorkbenchReportSetup.recordings gives, the
	   outline also has `stills`, each { id, recording, time, image, file, at },
	   and `speech`, each { id, recording, time, text }; `moments` gives the
	   { name, at } each of those ids stands for, and stays on the device. */
	function outline(draft, privacy, wording, recordings) {
		const asked = draft.questions.filter(question => !question.answer).slice(0, MAX_ITEMS);
		const headings = draft.headings.slice(0, MAX_ITEMS);
		// Every string that came from a document, redacted as one job so a
		// name is found wherever it appears.
		const texts = [];
		const titles = new Set();
		const put = text => texts.push(flat(text)) - 1;
		const putTitle = text => { const at = put(text); titles.add(at); return at; };
		const headingAt = headings.map(heading => putTitle(heading.heading));
		const placed = asked.map(question => ({
			under: (question.items[0] ? question.items[0].at : []).map(putTitle),
			excerpts: question.items.filter(item => item.text).slice(0, EXCERPTS_EACH).map(item => put(item.text)),
		}));
		const heard = speechOf(recordings || [], asked.map(question => [wording.ask(question)].concat(question.items.flatMap(item => item.at.concat(item.text || ''))).join(' ')).join(' '))
			.map(passage => Object.assign(passage, { put: put(passage.text) }));
		const options = { terms: privacy.terms, blankPages: true };
		const first = Redaction.redactDocuments(texts, options);
		const run = Redaction.redactDocuments(texts, Object.assign({ registry: first.registry }, options));
		const shown = run.texts.map((text, index) => {
			const rest = text.replace(PLACEHOLDERS, ' ').replace(FIELDS, ' ');
			const named = run.survivors[index].length > 0 || privacy.mentions(rest) || privacy.couldName(rest, titles.has(index));
			return named ? WITHHELD : excerpt(text);
		});
		const ids = new Map();
		const questions = asked.map((question, index) => {
			const id = `q${index + 1}`;
			ids.set(id, question.id);
			return {
				id,
				ask: wording.ask(question),
				under: placed[index].under.map(at => shown[at]),
				why: WHY[question.reason] || '',
				from: readFrom(question.sources),
				answers: question.choices.concat(question.also || []).filter(choice => choice !== 'text').map(choice => ({ id: choice, label: wording.answer(question, choice), likely: question.choices.includes(choice) })),
				excerpts: placed[index].excerpts.map(at => shown[at]).filter(text => text !== WITHHELD),
			};
		});
		const sent = { headings: headings.map((heading, index) => ({ level: heading.at.length, text: shown[headingAt[index]] })), questions };
		const left = Redaction.survivors(JSON.stringify(shown), run.registry, { terms: privacy.terms });
		if (!recordings || !recordings.length) return Object.assign({ safe: left.length === 0, ids }, sent);
		const moments = new Map();
		// A video and its transcript share a name, and are one recording.
		const stems = recordings.map(file => file.name.replace(/\.[^.]+$/, ''));
		const placeOf = (id, part) => {
			moments.set(id, { name: part.name, at: part.at });
			return { id, recording: 1 + [...new Set(stems)].indexOf(stems[part.index]), time: Recording.clock(part.at) };
		};
		const stills = stillsOf(recordings).map((still, index) => Object.assign(placeOf(`s${index + 1}`, still), { image: still.image, file: recordings[still.index].id, at: still.at }));
		const clear = heard.filter(passage => shown[passage.put] !== WITHHELD);
		const said = new Set(clear.slice().sort((a, b) => b.weight - a.weight).slice(0, MAX_ITEMS));
		const speech = clear.filter(passage => said.has(passage)).map((passage, index) => Object.assign(placeOf(`p${index + 1}`, passage), { text: shown[passage.put] }));
		return Object.assign({ safe: left.length === 0, ids, moments, stills, speech }, sent);
	}

	// Ids travel as plain strings rather than enumerations, so one answer the
	// question does not offer is dropped without failing the whole reply.
	const SCHEMA = Object.freeze({
		type: 'object',
		additionalProperties: false,
		required: ['answers'],
		properties: {
			answers: {
				type: 'array',
				maxItems: MAX_ITEMS,
				items: {
					type: 'object',
					additionalProperties: false,
					required: ['question', 'answer', 'sure'],
					properties: {
						question: { type: 'string', maxLength: 10 },
						answer: { type: 'string', maxLength: 60 },
						sure: { type: 'boolean' },
					},
				},
			},
		},
	});

	const answerItem = SCHEMA.properties.answers.items;
	const RECORDING_SCHEMA = Object.freeze(Object.assign({}, SCHEMA, {
		properties: {
			answers: Object.assign({}, SCHEMA.properties.answers, {
				items: Object.assign({}, answerItem, {
					required: answerItem.required.concat('moment'),
					properties: Object.assign({}, answerItem.properties, { moment: { type: 'string', maxLength: 10 } }),
				}),
			}),
		},
	}));

	const TASK = [
		'Help set up the format of an organisation\'s accessibility audit reports. The format will be used for every future client. It was drafted from the organisation\'s files: a blank template, reports filled in for past clients, or both. The data is an outline of the draft and the questions it leaves open, not the files.',
		'setupHeadings lists the headings of the drafted report in order, with their levels. setupQuestions lists the open questions by id: what is asked, why the draft could not settle it, which files the place was read from, the headings it sits under, the answers that fit best in answers and what else Auditpad could print there in otherAnswers. Each answer has an id and a label saying what it does. setupExcerpts, where present, gives the start of the passages each question is about. Names and addresses in them are replaced with words in square brackets, and a passage that might still name someone is left out.',
		'For each question, choose the one answer that gives the right report for any future client. Give its id exactly as it appears in that question\'s answers or otherAnswers, or an empty string where none fits.',
		'How to choose:',
		'- Most questions are answered from answers. Choose from otherAnswers only where an excerpt is plainly what that answer prints: the same subject as an Auditpad section, or a table with the same columns.',
		'- Words read from filled-in reports were written for those clients. Keep them only where every report has them. Otherwise choose a recorded value or an Auditpad section that plainly prints the same thing, and failing that leave the part to be completed.',
		'- Words from the template are the organisation\'s own. Keep them where they would be true for every client: a heading, a method, a definition, a standard notice.',
		'- Where Auditpad records nothing that matches a label or a gap, leave it to be completed rather than print a value that only comes close.',
		'- Leave a part out where it is a note to the person writing the report, a chart or picture to insert, or text written for one kind of client only.',
		'- Repeat a part for each finding or criterion only where the excerpt is laid out as one entry of a list, such as a table row or one finding\'s details.',
		'sure: true only where an excerpt shows the passage and it plainly is what the answer gives, such as a labelled date, or a table with the same columns as Auditpad\'s. Give sure false where no excerpt is given, where the answer is from otherAnswers or repeats a part, and wherever a careful person would want to check.',
	].join('\n');
	const RECORDING_TASK = [
		TASK,
		'The data also comes from a recording of someone carrying out one audit and writing it up. recordingStills lists the pictures given with this message, in the same order, by id, with the recording each is from and its time in it. recordingSpeech, where present, lists sentences spoken in the recording, by id and time, with names replaced as above.',
		'Use the recording to see what the person puts in each place a question is about, which things they test with, how they rate issues, and what they say they leave out or keep. The audit recorded is one example: its names, dates, results and wording belong to that client, so never choose an answer that keeps them for every report.',
		'moment: the id of the one picture or sentence that settled the answer, or an empty string where the recording did not settle it. Never give an id that is not listed.',
	].join('\n');

	/* The request for one outline. `allowed` lists the context fields the
	   person's settings allow (FettleAi.contextFieldsFor) for featureFor()'s
	   feature, and
	   `clientMaterial` is the setup's own word on its files. Returns what
	   FettleAi's client.complete takes, less the signal. */
	function request(view, allowed, clientMaterial) {
		if (!view.safe) throw new Error('A name is left in the outline.');
		const may = name => allowed.includes(name);
		const recorded = !!view.stills;
		const stills = recorded && may('recordingStills') ? view.stills : [];
		const context = {};
		if (may('setupHeadings')) context.setupHeadings = view.headings;
		const offered = answers => answers.map(({ id, label }) => ({ id, label }));
		if (may('setupQuestions')) {
			context.setupQuestions = view.questions.map(({ id, ask, why, from, under, answers }) => Object.assign(
				{ id, ask },
				why ? { why } : {},
				from ? { from } : {},
				{ under, answers: offered(answers.filter(answer => answer.likely)) },
				answers.some(answer => !answer.likely) ? { otherAnswers: offered(answers.filter(answer => !answer.likely)) } : {},
			));
		}
		if (may('setupExcerpts')) context.setupExcerpts = view.questions.filter(question => question.excerpts.length).map(question => ({ question: question.id, text: question.excerpts }));
		if (stills.length) context.recordingStills = stills.map(({ id, recording, time }) => ({ id, recording, time }));
		if (recorded && may('recordingSpeech')) context.recordingSpeech = view.speech.map(({ id, recording, time, text }) => ({ id, recording, time, text }));
		Object.keys(context).forEach(key => { if (!FettleAi.contextValueCarries(context[key])) delete context[key]; });
		return Object.assign({
			feature: recorded ? RECORDING_FEATURE_ID : FEATURE_ID,
			clientMaterial: clientMaterial !== false,
			context,
			system: FettleAi.systemPrompt(recorded ? RECORDING_TASK : TASK),
			user: FettleAi.wrapUntrusted('REPORT-SETUP', JSON.stringify(context)),
			schema: recorded ? RECORDING_SCHEMA : SCHEMA,
			schemaName: recorded ? RECORDING_FEATURE_ID : FEATURE_ID,
			// A model that reasons first spends this limit on its working too.
			maxTokens: 1200 + 200 * view.questions.length,
			temperature: 0,
		}, stills.length ? { images: stills.map(still => still.image) } : {});
	}

	// The feature that asks, with a recording to answer from or without.
	const featureFor = recordings => (recordings && recordings.length ? RECORDING_FEATURE_ID : FEATURE_ID);

	/* A reply checked against the outline it answers: { suggestions,
	   discarded }, each suggestion { id, choice, sure, moment } with the
	   setup's own question id, `moment` being the { name, at } of a recording or
	   null. Null for a reply that is not an object. */
	function verify(reply, view) {
		if (!reply || typeof reply !== 'object' || Array.isArray(reply)) return null;
		const asked = new Map(view.questions.map(question => [question.id, question]));
		const suggestions = [];
		let discarded = 0;
		(Array.isArray(reply.answers) ? reply.answers : []).forEach(item => {
			const id = item && typeof item.question === 'string' ? item.question.trim() : '';
			const choice = item && typeof item.answer === 'string' ? item.answer.trim() : '';
			const question = asked.get(id);
			if (question && !choice) return;
			if (!question || !question.answers.some(answer => answer.id === choice) || suggestions.some(given => given.id === view.ids.get(id))) { discarded += 1; return; }
			const cited = view.moments && typeof item.moment === 'string' ? item.moment.trim() : '';
			const moment = (cited && view.moments.get(cited)) || null;
			suggestions.push({ id: view.ids.get(id), choice, sure: item.sure === true && (!cited || !!moment), moment });
		});
		return { suggestions, discarded };
	}

	return Object.freeze({ FEATURE_ID, RECORDING_FEATURE_ID, featureFor, SCHEMA, TASK, RECORDING_TASK, EXCERPT_CHARS, MAX_ITEMS, outline, request, verify });
}));
