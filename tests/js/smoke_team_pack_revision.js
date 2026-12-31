/* Focused smoke – a signed pack whose revision is not higher than the one in
   use requires approval that names both revisions.

   why-test: logic – a non-rising revision installs only after approval

   Proves:
   - a higher revision loads with no warning;
   - an equal or lower revision from the same publisher needs approval;
   - a pack from another publisher replaces the one in use only after
     approval, and its revision is not compared;
   - approval applies to the revision kept when the pack is stored.

   Run: node tests/js/smoke_team_pack_revision.js */
'use strict';

process.on('unhandledRejection', error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });
const path = require('path');
const { webcrypto } = require('crypto');

const ROOT = path.join(__dirname, '..', '..');
const TeamBundle = require(path.join(ROOT, 'app', 'workbench-team-bundle.js'));
const TeamPack = require(path.join(ROOT, 'app', 'workbench-team-pack.js'));
const WorkbenchQuestionPack = require(path.join(ROOT, 'app', 'workbench-question-pack.js'));
const WorkbenchProfile = require(path.join(ROOT, 'app', 'workbench-profile.js'));
const WorkbenchCopy = require(path.join(ROOT, 'app', 'workbench-copy.js'));
const Trust = require(path.join(ROOT, 'app', 'workbench-pack-trust.js'));

const subtle = webcrypto.subtle;
const encoder = new TextEncoder();
let failures = 0;
function check(label, condition, detail) {
	if (condition) console.log(`  OK ${label}`);
	else {
		failures += 1;
		console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	}
}

const bundleText = (publisher, revision) => `${JSON.stringify({
	format: 'fettle-team-bundle',
	version: 2,
	name: 'Example audit pack',
	publisher,
	revision,
	minFettleVersion: '0.1.0',
	questionPacks: [{
		schema: 'fettle-question-pack',
		schemaVersion: 1,
		layer: 'organisation',
		id: 'example',
		version: 1,
		operations: [{ op: 'reword', questionId: 'q-p2-visible-labels', text: 'Does every field carry a visible label in the house wording?' }],
	}],
}, null, 2)}\n`;

function memoryStorage() {
	const store = {};
	return {
		store,
		getItem: key => (key in store ? store[key] : null),
		setItem: (key, value) => { store[key] = String(value); },
		removeItem: key => { delete store[key]; },
	};
}

(async () => {
	console.log('Signed organisation packs: a revision that does not rise');
	const view = { WorkbenchQuestionPack, WorkbenchProfile };
	// Each key here comes with the pack, so its check code is confirmed first.
	const confirmCode = async () => true;
	const keys = {};
	for (const publisher of ['example.org', 'next.example.com']) {
		const created = await TeamBundle.createSigningKey(subtle, publisher);
		keys[publisher] = { signingKeyText: JSON.stringify(created.signingKey), keyFileText: JSON.stringify(created.keyFile) };
	}
	async function load(storage, publisher, revision, extra) {
		const signed = await TeamBundle.signBundle(subtle, encoder.encode(bundleText(publisher, revision)), keys[publisher].signingKeyText);
		return TeamPack.loadSignedPack(encoder.encode(signed.text), Object.assign({ subtle, keyFile: keys[publisher].keyFileText, fettleVersion: '0.9.0', source: 'file', view, storage, confirmCode }, extra || {}));
	}

	const storage = memoryStorage();
	const startsWithLoad = outcome => TeamPack.loadedMessage(outcome).startsWith(
		TeamPack.COPY.loadedSupplied(outcome.bundle.name, outcome.provenance.revision, outcome.provenance.publisher));
	const first = await load(storage, 'example.org', 5);
	check('the first pack loads with no warning', first.ok && !first.replacedRevision && startsWithLoad(first), JSON.stringify(first));
	const higher = await load(storage, 'example.org', 6);
	check('a higher revision loads with no warning', higher.ok && !higher.replacedRevision && startsWithLoad(higher), JSON.stringify(higher));

	const lower = await load(storage, 'example.org', 4);
	check('a lower revision without confirmation leaves the pack in use',
		!lower.ok && lower.code === 'older-revision-declined' && TeamPack.storedProvenance(storage).record.revision === 6, JSON.stringify(lower));

	const equal = await load(storage, 'example.org', 6);
	check('an equal revision also requires confirmation',
		!equal.ok && equal.code === 'older-revision-declined' && TeamPack.storedProvenance(storage).record.revision === 6, JSON.stringify(equal));

	const replaced = [];
	const keptOther = await load(storage, 'next.example.com', 1, { confirmPublisherChange: (publisher, previous) => { replaced.push([publisher, previous]); return false; } });
	check('another publisher\'s pack, checked against a key file the person chose, names the pack it would replace and leaves it when declined',
		!keptOther.ok && keptOther.code === 'publisher-change-declined' && JSON.stringify(replaced) === JSON.stringify([['next.example.com', 'example.org']])
		&& TeamPack.storedProvenance(storage).record.publisher === 'example.org', JSON.stringify([keptOther, replaced]));
	const other = await load(storage, 'next.example.com', 1, { confirmPublisherChange: () => true });
	check('a pack from another publisher is not compared with the one in use', other.ok && !other.replacedRevision && startsWithLoad(other), JSON.stringify(other));

	const askedStorage = memoryStorage();
	await load(askedStorage, 'example.org', 6);
	const before = JSON.stringify(askedStorage.store);
	const asked = [];
	const declined = await load(askedStorage, 'example.org', 4, { confirmOlderRevision: (revision, installed, publisher) => { asked.push([revision, installed, publisher]); return false; } });
	check('a lower revision is put to the person first, naming both revisions and the publisher',
		JSON.stringify(asked) === '[[4,6,"example.org"]]', JSON.stringify(asked));
	check('declined, it is not loaded and nothing stored changes',
		!declined.ok && declined.code === 'older-revision-declined' && JSON.stringify(askedStorage.store) === before
		&& TeamPack.loadFailureMessage(declined) === WorkbenchCopy.teamPack.olderRevisionDeclined(6, 'example.org', TeamPack.COPY.load), JSON.stringify(declined));
	const agreed = await load(askedStorage, 'example.org', 4, { confirmOlderRevision: async () => true });
	const agreedMessage = agreed.ok ? TeamPack.loadedMessage(agreed) : '';
	check('agreed, it loads and the confirmation names both revisions without saying it loaded anyway',
		agreed.ok && TeamPack.storedProvenance(askedStorage).record.revision === 4
		&& agreedMessage.startsWith(TeamPack.COPY.notRising(4, 6))
		&& agreedMessage.includes(TeamPack.COPY.loadedSupplied('Example audit pack', 4, 'example.org'))
		&& agreedMessage.endsWith(TeamPack.COPY.loadedEveryTab), agreedMessage || JSON.stringify(agreed));
	const risingAsked = [];
	const rising = await load(askedStorage, 'example.org', 7, { confirmOlderRevision: () => { risingAsked.push(1); return false; } });
	check('a higher revision is not put to the person', rising.ok && risingAsked.length === 0, JSON.stringify(rising));

	const raceSession = memoryStorage();
	const raceKeep = memoryStorage();
	await load(raceSession, 'example.org', 5, { keep: raceKeep });
	const raceAsked = [];
	const raced = await load(raceSession, 'example.org', 4, {
		keep: raceKeep, source: 'folder',
		async confirmOlderRevision(revision, installed) {
			raceAsked.push(installed);
			if (raceAsked.length !== 1) return false;
			await load(memoryStorage(), 'example.org', 8, { keep: raceKeep });
			return true;
		},
	});
	check('approval for the old revision cannot replace a newer revision stored by another tab',
		!raced.ok && raced.code === 'older-revision-declined' && JSON.stringify(raceAsked) === '[5,8]'
		&& TeamPack.storedProvenance(raceKeep).record.revision === 8 && TeamPack.storedProvenance(raceSession).record.revision === 5,
		JSON.stringify({ code: raced.code, raceAsked }));

	const hostFor = storage => ({ window: Object.assign({}, view, { crypto: { subtle }, sessionStorage: storage }), fettleVersion: '0.9.0', confirmCode });
	const signedFor = async () => encoder.encode((await TeamBundle.signBundle(subtle, encoder.encode(bundleText('example.org', 3)), keys['example.org'].signingKeyText)).text);
	const fromFolder = await TeamPack.loadForHost(hostFor(memoryStorage()), await signedFor(), keys['example.org'].keyFileText, { source: 'folder' });
	const fromDefault = await TeamPack.loadForHost(hostFor(memoryStorage()), await signedFor(), keys['example.org'].keyFileText);
	check('a pack applied for a host records the folder as its source when asked, and a file otherwise',
		fromFolder.ok && fromFolder.provenance.source === 'folder' && fromDefault.ok && fromDefault.provenance.source === 'file',
		`${fromFolder.ok && fromFolder.provenance.source} ${fromDefault.ok && fromDefault.provenance.source}`);

	const rollbackKeep = memoryStorage();
	const rollbackSession = memoryStorage();
	await load(rollbackKeep, 'example.org', 4);
	await load(rollbackSession, 'example.org', 4);
	const keepBefore = JSON.stringify(rollbackKeep.store);
	const sessionBefore = JSON.stringify(rollbackSession.store);
	const failingSession = {
		getItem: rollbackSession.getItem,
		removeItem: rollbackSession.removeItem,
		setItem(key, value) {
			if (key === TeamPack.PROVENANCE_KEY) {
				const err = new Error('QuotaExceededError');
				err.name = 'QuotaExceededError';
				throw err;
			}
			rollbackSession.setItem(key, value);
		},
	};
	const rolledBack = await load(failingSession, 'example.org', 6, { keep: rollbackKeep });
	check('a failing seedSession write restores prior pack keys in both keep and session storage',
		!rolledBack.ok && rolledBack.code === 'not-stored'
		&& JSON.stringify(rollbackKeep.store) === keepBefore
		&& JSON.stringify(rollbackSession.store) === sessionBefore,
		JSON.stringify(rolledBack));

	// A pack that brings a Word template of its own, with nowhere to keep its settings.
	const templateStore = first => {
		let record = first;
		return { get: async () => record, put: async next => { record = next; return true; }, remove: async () => { record = null; return true; }, held: () => record };
	};
	const templateView = Object.assign({}, view, { WorkbenchGenerate: {
		keepTemplate: async (_, store, template) => ({ ok: true, kept: !!store && await store.put(template) }),
	} });
	const withTemplate = JSON.stringify(Object.assign(JSON.parse(bundleText('example.org', 6)), { wordTemplate: { name: 'pack.docx', data: 'UEsDBA==' } }));
	const signedTemplate = await TeamBundle.signBundle(subtle, encoder.encode(withTemplate), keys['example.org'].signingKeyText);
	const loadTemplate = (storage, store) => TeamPack.loadSignedPack(encoder.encode(signedTemplate.text), { subtle, keyFile: keys['example.org'].keyFileText, fettleVersion: '0.9.0', source: 'file', view: templateView, storage, store, confirmCode });
	const ownTemplate = { name: 'ours.docx', bytes: new Uint8Array([1, 2, 3]), mapping: null };
	const keptStore = templateStore(ownTemplate);
	const emptyStore = templateStore(null);
	const refusedKept = await loadTemplate(failingSession, keptStore);
	const refusedEmpty = await loadTemplate(failingSession, emptyStore);
	check('a pack whose settings cannot be stored leaves the Word template that was there',
		refusedKept.code === 'not-stored' && keptStore.held() === ownTemplate && refusedEmpty.code === 'not-stored' && emptyStore.held() === null,
		JSON.stringify([refusedKept, refusedEmpty, keptStore.held(), emptyStore.held()]));
	const loadedStore = templateStore(ownTemplate);
	const loadedTemplate = await loadTemplate(memoryStorage(), loadedStore);
	check('a pack that loads keeps its own Word template', loadedTemplate.ok && loadedStore.held().name === 'pack.docx', JSON.stringify(loadedTemplate));

	const previousSession = memoryStorage();
	const previousKeep = memoryStorage();
	await load(previousSession, 'example.org', 4, { keep: previousKeep });
	previousKeep.removeItem(Trust.KEYS_STORE);
	const previousState = JSON.stringify([previousSession.store, previousKeep.store]);
	const noRoomForKey = Object.assign({}, previousKeep, {
		setItem(key, value) {
			if (key === Trust.KEYS_STORE) throw new Error('QuotaExceededError');
			previousKeep.setItem(key, value);
		},
	});
	const restoreStore = templateStore(ownTemplate);
	const refusedKey = await TeamPack.loadSignedPack(encoder.encode(signedTemplate.text), {
		subtle, keyFile: keys['example.org'].keyFileText, fettleVersion: '0.9.0',
		view: templateView, storage: previousSession, keep: noRoomForKey, store: restoreStore, confirmCode,
	});
	check('failure to store the full key restores the previous template and both pack stores',
		!refusedKey.ok && refusedKey.code === 'key-not-stored' && restoreStore.held() === ownTemplate
		&& JSON.stringify([previousSession.store, previousKeep.store]) === previousState
		&& TeamPack.loadFailureMessage(refusedKey) === TeamPack.COPY.keyNotStored(TeamPack.COPY.load), JSON.stringify(refusedKey));

	if (failures) { console.error(`${failures} check(s) failed`); process.exit(1); }
	console.log('All checks passed');
	process.exit(0);
})();
