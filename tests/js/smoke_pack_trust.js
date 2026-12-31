/* why-test: security – which publishing key an organisation pack may be opened with

   Focused smoke – the key choice, driven through the shared folder, the route
   on which a pack and a key file from nobody in particular arrive together.

   Proves, one case each:
   - the website lists the key: the pack opens with no question;
   - the website answers without the key: refused, though the folder has a
     good key file;
   - the website lists the key as revoked: refused, though the folder lists
     it as current;
   - the website answers with an error rather than saying it has no key file:
     refused in the same way;
   - the website cannot be reached: the check code is asked for, and nothing
     is stored before Yes or after No;
   - a confirmed key needs approval when the website cannot be read;
   - only the publisher's website can withdraw or restore a confirmed key;
   - a different key is refused, and the pack in use and the confirmed key
     stay;
   - the card shows the whole code, never part of one.

   Run: node tests/js/smoke_pack_trust.js   (requires jsdom) */
'use strict';

process.on('unhandledRejection', error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });
const path = require('path');
const { createHash } = require('crypto');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..', '..');
const Trust = require(path.join(ROOT, 'app', 'workbench-pack-trust.js'));
const TeamPack = require(path.join(ROOT, 'app', 'workbench-team-pack.js'));
const WorkbenchPackFolder = require(path.join(ROOT, 'app', 'workbench-pack-folder.js'));
const WorkbenchQuestionPack = require(path.join(ROOT, 'app', 'workbench-question-pack.js'));
const WorkbenchProfile = require(path.join(ROOT, 'app', 'workbench-profile.js'));
const fixture = require(path.join(ROOT, 'extension', 'tests', 'helpers', 'signed-pack-fixture.js'));
require(path.join(ROOT, 'app', 'workbench-report-kits.js'));
const { restoreKeptPack } = globalThis.FettleKeptPack;
const checkCode = signer => createHash('sha256').update(Buffer.from(signer.keyFile.keys[0].publicKey, 'base64')).digest('hex').slice(0, 24);

let failures = 0;
function check(label, condition, detail) {
	if (condition) console.log(`  OK ${label}`);
	else {
		failures += 1;
		console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	}
}

function memoryStorage() {
	const store = {};
	return {
		store,
		getItem: key => (key in store ? store[key] : null),
		setItem: (key, value) => { store[key] = String(value); },
		removeItem: key => { delete store[key]; },
	};
}

const folderOf = files => ({
	name: 'Packs',
	async queryPermission() { return 'granted'; },
	async* values() {
		for (const [name, text] of Object.entries(files)) {
			yield { kind: 'file', name, getFile: async () => ({ size: text.length, text: async () => text }) };
		}
	},
});

const unreachable = async () => { throw new TypeError('Failed to fetch'); };
const answers = (status, text) => async () => ({ ok: status === 200, status, text: async () => text });

// One browser: its storage lasts from one pack to the next.
function browser(subtle = fixture.subtle, localStorage = memoryStorage()) {
	const window = {
		WorkbenchPackFolder, WorkbenchQuestionPack, WorkbenchProfile,
		crypto: { subtle },
		sessionStorage: memoryStorage(),
		localStorage,
	};
	const stored = () => JSON.stringify([window.sessionStorage.store, window.localStorage.store]);
	return {
		window,
		stored,
		async open(site, folder, answer) {
			const asked = [];
			window.fetch = site;
			const offered = WorkbenchPackFolder.survey(Object.entries(folder).map(([name, text]) => ({ name, text })), null);
			const outcome = await TeamPack.loadFromFolder({ window, fettleVersion: '0.9.0' }, folderOf(folder), offered.offer, async details => {
				asked.push(Object.assign({ storedThen: stored() }, details));
				return answer === true;
			});
			return { outcome, asked };
		},
		revision() {
			const kept = TeamPack.storedProvenance(window.localStorage);
			return kept ? kept.record.revision : 0;
		},
	};
}

(async () => {
	console.log('Which key an organisation pack may be opened with');
	const PUBLISHER = 'publisher.example';
	const own = await fixture.publisher(PUBLISHER);
	const other = await fixture.publisher(PUBLISHER);
	const folder = async (signer, revision, keyFileText) => ({
		'auditpad-keys.json': keyFileText ?? signer.keyFileText,
		'pack.signed.json': await signer.sign({ revision }),
	});
	const goodFolder = await folder(own, 1);
	const empty = browser().stored();

	const listed = browser();
	const byWebsite = await listed.open(answers(200, own.keyFileText), goodFolder, false);
	check('the website lists the key: the pack opens with no question, and is not marked as a folder key',
		byWebsite.outcome.ok && !byWebsite.asked.length && !byWebsite.outcome.provenance.keyRoute && listed.revision() === 1, JSON.stringify(byWebsite));

	const nextFolder = await folder(own, 2);
	const otherFolder = await folder(other, 2);
	const direct = (page, fetch, keyFile, extra = {}) => TeamPack.loadSignedPack(nextFolder['pack.signed.json'], {
		view: page.window, storage: page.window.sessionStorage, keep: page.window.localStorage,
		subtle: fixture.subtle, fettleVersion: '0.9.0', fetch, keyFile, ...extra,
	});
	const entry = page => Trust.confirmedKey(page.window.localStorage, PUBLISHER);
	const savedKeys = page => page.window.localStorage.getItem(Trust.KEYS_STORE);
	const noStatus = async () => ({ ok: false, status: 0 });
	const withdrawnCode = 'key-withdrawn';
	const missingCode = 'key-file-missing';
	for (const [route, site] of [['folder', unreachable], ['website', answers(200, own.keyFileText)]]) {
		const legacy = browser();
		await legacy.open(answers(200, own.keyFileText), goodFolder, false);
		const storage = legacy.window.localStorage;
		storage.removeItem(Trust.KEYS_STORE);
		const before = legacy.stored();
		const setItem = storage.setItem;
		storage.setItem = (key, value) => {
			if (key === Trust.KEYS_STORE) throw new Error('QuotaExceededError');
			setItem(key, value);
		};
		const { outcome, asked } = await legacy.open(site, nextFolder, true);
		check(`a legacy pack uses the full key check on the ${route} route`,
			asked.length === (route === 'folder' ? 1 : 0) && asked.every(entry => entry.code === checkCode(own) && !entry.different), JSON.stringify(asked));
		check(`a key storage failure on the ${route} route leaves the old pack exactly as kept`,
			!outcome.ok && outcome.code === 'key-not-stored' && legacy.stored() === before, JSON.stringify(outcome.code));
	}

	async function refusedOutright(label, site, code, seen = false) {
		const page = browser();
		const { outcome, asked } = await page.open(site, goodFolder, true);
		const history = JSON.parse(savedKeys(page) || '{}')[PUBLISHER];
		const rightStorage = seen ? history?.siteSeen === true && history.withdrawnKeys?.length === 0
			&& !entry(page) && page.revision() === 0 : page.stored() === empty;
		check(label, !outcome.ok && outcome.code === code && !asked.length && rightStorage, JSON.stringify({ code: outcome.code, asked }));
		return page;
	}
	const seenWithoutConfirmation = await refusedOutright(
		'the website answers without signing key: refuse the pack and record that the website listed a key',
		answers(200, other.keyFileText), 'key-not-listed', true);
	check('a website’s earlier listing counts for 404 even when no pack could be confirmed',
		(await seenWithoutConfirmation.open(answers(404, ''), nextFolder, true)).outcome.code === missingCode);
	const revoked = JSON.stringify(Object.assign({}, own.keyFile, { keys: own.keyFile.keys.map(entry => Object.assign({}, entry, { status: 'revoked' })) }));
	await refusedOutright('the website lists the key as revoked: refuse the pack and do not withdraw an unconfirmed key',
		answers(200, revoked), 'key-revoked', true);
	await refusedOutright('the website answers with an error: refused, whatever the folder says', answers(503, ''), 'key-file-unreachable');

	// Only the current file name counts, in the pack's folder and on the publisher's website.
	const keyFileName = require(path.join(ROOT, 'app', 'workbench-team-bundle.js')).KEY_FILE_NAME;
	for (const name of ['fettle-keys', 'auditpad-keys', 'other-keys'].map(stem => `${stem}.json`).filter(name => name !== keyFileName)) {
		const misnamed = { [name]: own.keyFileText, 'pack.signed.json': goodFolder['pack.signed.json'] };
		const asked = [];
		const siteWithOtherName = async url => {
			asked.push(String(url));
			return String(url).endsWith(`/${name}`) ? { ok: true, status: 200, text: async () => own.keyFileText } : { ok: false, status: 404, text: async () => '' };
		};
		for (const [place, site] of [['folder', unreachable], ['website', siteWithOtherName]]) {
			const strict = browser();
			const { outcome, asked: questions } = await strict.open(site, misnamed, true);
			check(`a key file found only as ${name} is refused: ${place}`,
				!outcome.ok && /^key-file-/.test(outcome.code) && !questions.length && strict.stored() === empty, JSON.stringify(outcome));
		}
		check(`the website is never asked for ${name}`,
			asked.length > 0 && asked.every(url => url.endsWith(`/${keyFileName}`)), JSON.stringify(asked));
	}

	const page = browser();
	const declined = await page.open(unreachable, goodFolder, false);
	check('the website cannot be reached: the whole check code is asked for with nothing stored yet',
		declined.asked.length === 1 && declined.asked[0].code === checkCode(own) && own.keyId.length === 16
		&& declined.asked[0].publisher === PUBLISHER && declined.asked[0].storedThen === empty, JSON.stringify(declined.asked));
	check('No leaves nothing behind', !declined.outcome.ok && declined.outcome.code === 'code-declined' && page.stored() === empty, page.stored());

	const agreed = await page.open(unreachable, goodFolder, true);
	const held = Trust.confirmedKey(page.window.localStorage, PUBLISHER);
	check('Yes opens the pack and keeps the whole public key',
		agreed.outcome.ok && page.revision() === 1 && !!held && held.publicKey === own.keyFile.keys[0].publicKey, JSON.stringify(held));

	for (const [route, site, supplied] of [['no file', unreachable, null], ['folder file', unreachable, own.keyFileText], ['no HTTP status', noStatus, null]]) {
		const visited = browser();
		await visited.open(answers(200, own.keyFileText), goodFolder, false);
		const prior = visited.stored();
		const questions = [];
		for (const yes of [false, true]) {
			const outcome = await direct(visited, site, supplied, {
				confirmCode: details => { questions.push({ ...details, beforeAnswer: visited.stored() }); return yes; },
			});
			check(`${route}: ${yes ? 'Yes uses the revision' : 'No keeps all storage'}`,
				yes ? outcome.ok && visited.revision() === 2 && outcome.provenance.keyRoute === 'chosen'
					: !outcome.ok && outcome.code === 'unverified-key-declined' && visited.stored() === prior);
		}
		check(`${route}: both questions are warnings without a code and precede storage`,
			questions.length === 2 && questions.every(question => question.question === 'unverified-key'
				&& question.code === undefined && question.beforeAnswer === prior));
	}
	const next = await page.open(unreachable, nextFolder, true);
	check('a supplied-only key has no last-listed date and still needs a warning',
		next.outcome.ok && next.asked.length === 1 && next.asked[0].lastListed === '' && page.revision() === 2);

	const before = page.stored();
	const swapped = await page.open(unreachable, await folder(other, 3), false);
	check('a different key is refused, and the pack in use and the confirmed key stay',
		!swapped.outcome.ok && swapped.outcome.code === 'different-key' && swapped.asked.length === 1 && swapped.asked[0].different === true
		&& swapped.asked[0].code === checkCode(other) && swapped.asked[0].siteUnreadable === true
		&& page.stored() === before, JSON.stringify(swapped));

	const racing = browser();
	const remote = browser();
	await remote.open(answers(200, other.keyFileText), await folder(other, 1), false);
	const remoteKey = remote.window.localStorage.getItem(Trust.KEYS_STORE);
	racing.window.fetch = unreachable;
	let codeQuestions = 0;
	const verified = await TeamPack.loadForHost({
		window: racing.window,
		fettleVersion: '0.9.0',
		confirmCode: async () => {
			codeQuestions += 1;
			if (codeQuestions === 1) {
				racing.window.localStorage.setItem(Trust.KEYS_STORE, remoteKey);
				return true;
			}
			return false;
		},
	}, goodFolder['pack.signed.json'], own.keyFileText);
	check('a key replaced by another tab during confirmation must be checked again before the pack writes',
		codeQuestions === 2 && !verified.ok && racing.revision() === 0
		&& racing.window.localStorage.getItem(Trust.KEYS_STORE) === remoteKey);

	const newPublisher = 'other.publisher.example';
	const otherOrganisation = await fixture.publisher(newPublisher);
	const nextOrganisation = await otherOrganisation.sign({ revision: 1 });
	const replacement = browser();
	await replacement.open(answers(200, own.keyFileText), goodFolder, false);
	const prior = JSON.parse(replacement.stored());
	replacement.window.fetch = answers(200, otherOrganisation.keyFileText);
	const questions = [];
	const host = {
		window: replacement.window,
		fettleVersion: '0.9.0',
		confirm: async question => { questions.push(question); return false; },
	};
	const refusedReplacement = await TeamPack.loadForHost(host, nextOrganisation);
	const afterReplacement = JSON.parse(replacement.stored());
	const publisherHistory = JSON.parse(afterReplacement[1][Trust.KEYS_STORE]);
	const observed = publisherHistory[newPublisher];
	delete publisherHistory[newPublisher];
	afterReplacement[1][Trust.KEYS_STORE] = JSON.stringify(publisherHistory);
	check('declining a publisher change records only that its website listed a key',
		!refusedReplacement.ok && JSON.stringify(afterReplacement) === JSON.stringify(prior)
		&& observed?.siteSeen === true && !observed.publicKey && observed.withdrawnKeys.length === 0 && questions.length === 1
		&& questions[0].message === TeamPack.COPY.replacePublisherMessage(newPublisher, PUBLISHER));

	// Inject matching ID prefixes while keeping real signatures and distinct code suffixes.
	const digestWithMatchingId = async (algorithm, raw) => {
		const digest = await fixture.subtle.digest(algorithm, raw);
		if (raw.byteLength === 32) new Uint8Array(digest).set(Buffer.from(own.keyId, 'hex'));
		return digest;
	};
	const matchingIdDigest = {
		digest: digestWithMatchingId,
		importKey: fixture.subtle.importKey.bind(fixture.subtle),
		verify: fixture.subtle.verify.bind(fixture.subtle),
	};
	const matchingIdText = JSON.stringify(Object.assign({}, other.keyFile, { keys: [Object.assign({}, other.keyFile.keys[0], { keyId: own.keyId })] }));
	const matchingIdPack = await folder(other, 3, matchingIdText);
	matchingIdPack['pack.signed.json'] = JSON.stringify(Object.assign(JSON.parse(matchingIdPack['pack.signed.json']), { keyId: own.keyId }));
	const matching = browser(matchingIdDigest);
	await matching.open(answers(200, own.keyFileText), goodFolder, false);
	const changed = await matching.open(unreachable, matchingIdPack, true);
	const newCode = own.keyId + checkCode(other).slice(16);
	check('the same file ID still allows comparison of different full check codes',
		changed.outcome.ok && changed.asked.length === 1 && changed.asked[0].different && changed.asked[0].code === newCode
		&& Trust.confirmedKey(matching.window.localStorage, PUBLISHER).publicKey === other.keyFile.keys[0].publicKey,
		JSON.stringify({ code: changed.outcome.code, asked: changed.asked }));

	for (const status of [404, 410]) {
		const site = answers(status, '');
		const listedBefore = browser();
		await listedBefore.open(answers(200, own.keyFileText), goodFolder, false);
		const saved = listedBefore.stored();
		for (const [label, files] of [['known key', nextFolder], ['different key', otherFolder]]) {
			const result = await listedBefore.open(site, files, true);
			check(`${status}: ${label} cannot use a folder file after the website listed a key`,
				result.outcome.code === missingCode && !result.asked.length && listedBefore.stored() === saved);
		}
		const onlyHandedOver = browser();
		await onlyHandedOver.open(unreachable, goodFolder, true);
		const known = await onlyHandedOver.open(site, nextFolder, true);
		const first = await browser().open(site, goodFolder, true);
		check(`${status}: a supplied-only key asks the warning, and a new publisher asks for the code with the warning`,
			known.outcome.ok && known.asked[0]?.question === 'unverified-key'
			&& first.outcome.ok && first.asked[0]?.code === checkCode(own) && first.asked[0]?.siteUnreadable === true);
		const oldKey = browser();
		oldKey.window.localStorage.setItem(Trust.KEYS_STORE, JSON.stringify({
			[PUBLISHER]: { publicKey: own.keyFile.keys[0].publicKey, confirmed: '2026-12-01' },
		}));
		check(`${status}: an older stored key with no website history is treated as once listed`,
			(await oldKey.open(site, nextFolder, true)).outcome.code === missingCode);
	}

	const released = browser();
	const releasedStorage = released.window.localStorage;
	// The released loader keeps these seed documents and this website-route provenance.
	const releasedBytes = Buffer.from(JSON.parse(goodFolder['pack.signed.json']).bundle, 'base64');
	releasedStorage.setItem('fettleQuestionPackDocuments', JSON.stringify([fixture.questionPack()]));
	releasedStorage.setItem('fettleTeamBundleProvenance', JSON.stringify({
		name: fixture.PACK_NAME, publisher: PUBLISHER, revision: 1, sha256: createHash('sha256').update(releasedBytes).digest('hex'),
		keyId: own.keyId, source: 'file', importedAt: '2026-12-01T12:00:00.000Z', kept: true,
	}));
	restoreKeptPack(released.window.sessionStorage, releasedStorage);
	const oldPack = TeamPack.storedProvenance(released.window.sessionStorage);
	check('a new window restores the released version’s pack and documents with no confirmed-key store',
		oldPack?.kept && oldPack.record.revision === 1 && !oldPack.record.keyRoute && !savedKeys(released)
		&& released.window.sessionStorage.getItem('fettleQuestionPackDocuments') === releasedStorage.getItem('fettleQuestionPackDocuments'));
	const releasedBefore = released.stored();
	const missingAfterUpgrade = await released.open(answers(404, ''), nextFolder, true);
	check('a released-version website pack with no stored key still makes 404 final',
		missingAfterUpgrade.outcome.code === missingCode && !missingAfterUpgrade.asked.length && released.stored() === releasedBefore);
	const nextAfterUpgrade = await released.open(unreachable, nextFolder, true);
	check('the released pack’s next revision needs the code and warning when the site cannot be read',
		nextAfterUpgrade.outcome.ok && nextAfterUpgrade.asked[0]?.code === checkCode(own)
		&& nextAfterUpgrade.asked[0]?.siteUnreadable === true && released.revision() === 2);
	check('site history inferred from the released pack survives a supplied revision',
		(await released.open(answers(404, ''), await folder(own, 3), true)).outcome.code === missingCode);

	const rotated = browser();
	await rotated.open(answers(200, own.keyFileText), goodFolder, false);
	const beforeFolderRevocation = savedKeys(rotated);
	const folderRevoked = await rotated.open(unreachable, await folder(own, 2, revoked), true);
	check('a folder can refuse a pack as revoked but cannot record a withdrawal',
		folderRevoked.outcome.code === 'key-revoked' && savedKeys(rotated) === beforeFolderRevocation
		&& TeamPack.loadFailureMessage(folderRevoked.outcome) === TeamPack.COPY.suppliedKeyRevoked?.(PUBLISHER));
	const nowRevoked = await rotated.open(answers(200, revoked), nextFolder, true);
	const ownFullKey = own.keyFile.keys[0].publicKey;
	check('a refused revision records the full confirmed key as withdrawn by the website',
		nowRevoked.outcome.code === 'key-revoked' && entry(rotated)?.withdrawnKeys?.includes(ownFullKey) && rotated.revision() === 1);
	const restarted = browser(fixture.subtle, rotated.window.localStorage);
	check('the restarted window starts with empty session storage',
		restarted.window.sessionStorage.getItem(TeamPack.PROVENANCE_KEY) === null);
	for (const file of [null, own.keyFileText, revoked]) {
		const sinceWithdrawn = await direct(restarted, unreachable, file, { confirmCode: () => true });
		check(`the withdrawn key stays refused after restart, ${file === null ? 'with no file' : file === revoked ? 'with a revoked folder key' : 'with a current folder key'}`,
			sinceWithdrawn.code === withdrawnCode && entry(restarted)?.withdrawnKeys?.includes(ownFullKey));
	}
	const replaced = await restarted.open(answers(200, other.keyFileText), otherFolder, true);
	const third = await folder(own, 3);
	check('confirming another key preserves the old withdrawal and the website history',
		replaced.outcome.ok && entry(restarted)?.withdrawnKeys?.includes(ownFullKey)
		&& (await restarted.open(unreachable, third, true)).outcome.code === withdrawnCode
		&& (await restarted.open(answers(410, ''), third, true)).outcome.code === missingCode);
	const restored = await restarted.open(answers(200, own.keyFileText), third, true);
	check('only the publisher website listing the same full key as current clears the withdrawal',
		restored.outcome.ok && !entry(restarted)?.withdrawnKeys?.includes(ownFullKey));
	check('restoring the first key records the withdrawal of the other confirmed key',
		entry(restarted)?.withdrawnKeys?.length === 1
		&& entry(restarted).withdrawnKeys[0] === other.keyFile.keys[0].publicKey);
	const bothKeys = JSON.stringify({ ...own.keyFile, keys: [...own.keyFile.keys, ...other.keyFile.keys] });
	const oldAndRevoked = JSON.stringify({ ...other.keyFile, keys: [...JSON.parse(revoked).keys, ...other.keyFile.keys] });
	const rotatedBack = await folder(own, 3);
	for (const [label, changedList] of [['drops', other.keyFileText], ['revokes', oldAndRevoked]]) {
		const page = browser();
		await page.open(answers(200, bothKeys), goodFolder, false);
		const switched = await page.open(answers(200, bothKeys), otherFolder, true);
		const stillCurrent = await page.open(answers(200, bothKeys), rotatedBack, false);
		check(`switching between listed keys asks before using either replacement (${label})`,
			switched.outcome.ok && switched.asked[0]?.question === 'check-code'
			&& stillCurrent.outcome.code === 'different-key' && stillCurrent.asked[0]?.question === 'check-code');

		const currentRevision = await folder(other, 3);
		for (const incomplete of [unreachable, answers(404, ''), answers(500, ''), answers(200, '{')]) {
			const throughError = await page.open(incomplete, currentRevision, false);
			check(`a missing or unreadable answer does not record an older key as withdrawn (${label})`,
				!throughError.outcome.ok && !entry(page)?.withdrawnKeys?.includes(ownFullKey));
		}
		const sawChange = await page.open(answers(200, changedList), currentRevision, false);
		const afterRestart = browser(fixture.subtle, page.window.localStorage);
		const oldAgain = await afterRestart.open(unreachable, await folder(own, 4), true);
		check(`the website ${label} an older confirmed key and it stays withdrawn while offline`,
			sawChange.outcome.ok && entry(afterRestart)?.withdrawnKeys?.includes(ownFullKey)
			&& oldAgain.outcome.code === withdrawnCode && !oldAgain.asked.length);
	}
	const takenOut = browser();
	await takenOut.open(answers(200, own.keyFileText), goodFolder, false);
	const forgot = Trust.forgetConfirmed(takenOut.window.localStorage);
	const newKeyOpened = await takenOut.open(answers(200, other.keyFileText), otherFolder, true);
	const forgottenKey = await browser(fixture.subtle, takenOut.window.localStorage).open(unreachable, await folder(own, 4), true);
	check('a key forgotten with its pack is withdrawn when the website lists only another, and is refused offline with no question',
		forgot && newKeyOpened.outcome.ok && entry(takenOut)?.withdrawnKeys?.includes(ownFullKey)
		&& forgottenKey.outcome.code === withdrawnCode && !forgottenKey.asked.length, JSON.stringify([newKeyOpened.outcome.code, forgottenKey.outcome.code]));
	const unavailableStorage = browser();
	await unavailableStorage.open(answers(200, own.keyFileText), goodFolder, false);
	const write = unavailableStorage.window.localStorage.setItem;
	unavailableStorage.window.localStorage.setItem = (key, value) => {
		if (key === Trust.KEYS_STORE) throw new Error('Storage unavailable');
		write(key, value);
	};
	check('failed storage cannot make a withdrawal from the live site usable',
		(await unavailableStorage.open(answers(200, other.keyFileText), nextFolder, true)).outcome.code === 'key-not-listed');

	const savingFails = await unavailableStorage.open(answers(200, revoked), nextFolder, true);
	check('a withdrawal that could not be saved refuses the pack and says so',
		savingFails.outcome.code === 'key-revoked'
		&& TeamPack.loadFailureMessage(savingFails.outcome) === `${TeamPack.COPY.keyRevoked(PUBLISHER)} ${TeamPack.COPY.withdrawalNotSaved(PUBLISHER, TeamPack.COPY.load)}`);
	const unsavedRotation = await unavailableStorage.open(answers(200, other.keyFileText), otherFolder, true);
	check('a new key is not used while the old key’s withdrawal cannot be saved',
		unsavedRotation.outcome.code === 'withdrawal-not-saved' && unavailableStorage.revision() === 1 && !unsavedRotation.asked.length);

	const otherFullKey = other.keyFile.keys[0].publicKey;
	const thirdKey = (await fixture.publisher(PUBLISHER)).keyFile.keys[0].publicKey;
	for (const [label, change] of [
		['the date', { lastListed: '2026-12-20' }],
		['the confirmed key', { publicKey: otherFullKey }],
		['the withdrawn keys', { withdrawnKeys: [thirdKey] }],
	]) {
		const tab = browser();
		await tab.open(answers(200, own.keyFileText), goodFolder, false);
		const records = JSON.parse(savedKeys(tab));
		Object.assign(records[PUBLISHER], change);
		const during = await tab.open(async () => {
			tab.window.localStorage.setItem(Trust.KEYS_STORE, JSON.stringify(records));
			return answers(200, revoked)();
		}, nextFolder, true);
		const now = JSON.parse(savedKeys(tab))[PUBLISHER];
		const expected = { ...records[PUBLISHER], withdrawnKeys: [...records[PUBLISHER].withdrawnKeys, ownFullKey] };
		check(`another tab changes ${label} while the website is read: the withdrawal is added and nothing else changes`,
			during.outcome.code === 'key-revoked'
			&& Object.keys(now).length === Object.keys(expected).length
			&& Object.keys(expected).every(key => JSON.stringify(now[key]) === JSON.stringify(expected[key])), JSON.stringify(now));
		check(`after another tab changed ${label}, the withdrawn key is refused when the website cannot be read`,
			(await tab.open(unreachable, nextFolder, true)).outcome.code === withdrawnCode);
	}
	const lateListing = browser();
	await lateListing.open(answers(200, own.keyFileText), goodFolder, false);
	const withdrawnMeanwhile = JSON.parse(savedKeys(lateListing));
	withdrawnMeanwhile[PUBLISHER].withdrawnKeys = [ownFullKey];
	const late = await lateListing.open(async () => {
		lateListing.window.localStorage.setItem(Trust.KEYS_STORE, JSON.stringify(withdrawnMeanwhile));
		return answers(200, own.keyFileText)();
	}, nextFolder, true);
	check('a listing that may be older cannot clear a withdrawal, and the next listing does',
		late.outcome.code === withdrawnCode && (await lateListing.open(answers(200, own.keyFileText), nextFolder, true)).outcome.ok);

	for (const [label, text] of [['broken text', '{"publisher'], ['text that is not a record', '[1]']]) {
		const lost = browser();
		lost.window.localStorage.setItem(Trust.KEYS_STORE, text);
		const unasked = await direct(lost, unreachable, own.keyFileText);
		const declined = await direct(lost, unreachable, own.keyFileText, { confirmCode: () => false });
		check(`${label}: no answer and No both refuse, and the saved text stays`,
			unasked.code === 'code-declined' && declined.code === 'code-declined' && savedKeys(lost) === text && lost.revision() === 0);
		for (const site of [unreachable, answers(404, '')]) {
			const page404 = browser();
			page404.window.localStorage.setItem(Trust.KEYS_STORE, text);
			const accepted = await page404.open(site, goodFolder, true);
			check(`${label}: the code question says the saved keys could not be read, and Yes saves the key`,
				accepted.outcome.ok && accepted.asked[0]?.code === checkCode(own) && accepted.asked[0]?.keysUnreadable === true
				&& entry(page404)?.publicKey === ownFullKey && entry(page404).lastListed === null);
			check(`${label}: a publisher only ever handed over can be used again`,
				(await page404.open(site, nextFolder, true)).asked[0]?.question === 'unverified-key' && page404.revision() === 2);
		}
		const readable = await lost.open(answers(200, own.keyFileText), goodFolder, false);
		check(`${label}: the website listing the key opens the pack with no question and writes the record again`,
			readable.outcome.ok && !readable.asked.length && entry(lost)?.publicKey === ownFullKey);
		const elsewhereAsked = [];
		await TeamPack.loadSignedPack(nextOrganisation, {
			view: lost.window, storage: lost.window.sessionStorage, keep: lost.window.localStorage, subtle: fixture.subtle,
			fettleVersion: '0.9.0', fetch: unreachable, keyFile: otherOrganisation.keyFileText,
			confirmPublisherChange: () => true, confirmCode: details => { elsewhereAsked.push(details); return false; },
		});
		check(`${label}: writing one publisher’s record does not hide that another’s was lost`,
			elsewhereAsked[0]?.keysUnreadable === true, JSON.stringify(elsewhereAsked));
	}

	const dated = browser();
	await direct(dated, answers(200, own.keyFileText), null, { now: () => new Date('2026-12-03T12:00:00Z') });
	const revision3 = await own.sign({ revision: 3 });
	await TeamPack.loadSignedPack(revision3, {
		view: dated.window, storage: dated.window.sessionStorage, keep: dated.window.localStorage,
		subtle: fixture.subtle, fettleVersion: '0.9.0', fetch: answers(200, own.keyFileText), now: () => new Date('2026-12-04T12:00:00Z'),
	});
	check('a newer revision refreshes the last-listed date without resetting the date confirmed',
		dated.revision() === 3 && entry(dated)?.confirmed === '2026-12-03' && entry(dated)?.lastListed === '2026-12-04');

	const noFile = await direct(browser(), unreachable, '', { confirmCode: () => true });
	const noFileConfirmed = await direct(listed, unreachable, '', { confirmCode: details => details.question === 'unverified-key' });
	check('an empty key file behaves like no supplied file with or without a confirmed key',
		noFile.code === 'key-file-unreachable' && noFileConfirmed.ok);
	const damaged = browser();
	await damaged.open(unreachable, goodFolder, true);
	const damagedHistory = JSON.parse(savedKeys(damaged));
	damagedHistory[PUBLISHER].withdrawnKeys = [1];
	damaged.window.localStorage.setItem(Trust.KEYS_STORE, JSON.stringify(damagedHistory));
	check('damage to a confirmed key’s withdrawal history cannot permit a pack while the site cannot be read',
		(await direct(damaged, unreachable, own.keyFileText, { confirmCode: () => true })).code === 'key-history-unreadable'
		&& (await direct(damaged, answers(410, ''), own.keyFileText, { confirmCode: () => true })).code === missingCode);
	const noHostQuestion = browser();
	await noHostQuestion.open(answers(200, own.keyFileText), goodFolder, false);
	const beforeNoHost = noHostQuestion.stored();
	check('a host without a way to ask declines the warning',
		(await direct(noHostQuestion, unreachable, null)).code === 'unverified-key-declined' && noHostQuestion.stored() === beforeNoHost);

	const wrongSite = 'https://publisher.example/.well-known/auditpad-keys.json';
	const { COPY } = TeamPack;
	const failureCases = [
		['could not read the website', unreachable, null, false, () => COPY.keyFileUnreachable(wrongSite, COPY.load)],
		['website key file missing', answers(404, ''), own.keyFileText, true, () => COPY.keyFileMissing(PUBLISHER, wrongSite)],
		['website refused the request', answers(403, ''), own.keyFileText, true, () => COPY.keyFileRefused(PUBLISHER, COPY.load)],
		['website returned an error', answers(503, ''), own.keyFileText, true, () => COPY.keyFileRefused(PUBLISHER, COPY.load)],
		['website returned a page', answers(200, '<html></html>'), own.keyFileText, false, result => COPY.keyFileInvalid(PUBLISHER, TeamPack.joinErrors(result.errors))],
		['website returned another publisher’s file', answers(200, otherOrganisation.keyFileText), own.keyFileText, false,
			() => COPY.websiteKeyOtherPublisher(PUBLISHER, newPublisher)],
		['website does not list the key', answers(200, other.keyFileText), own.keyFileText, false, () => COPY.keyNotListed(PUBLISHER)],
		['website lists the key as revoked', answers(200, revoked), own.keyFileText, false, () => COPY.keyRevoked(PUBLISHER)],
		['earlier withdrawal', unreachable, own.keyFileText, 'withdrawn', () => COPY.keyWithdrawn(PUBLISHER)],
		['supplied file is wrong', unreachable, other.keyFileText, false, () => COPY.chosenKeyMismatch(PUBLISHER)],
		['supplied file cannot be read', unreachable, '<html></html>', false, result => COPY.suppliedKeyInvalid(PUBLISHER, TeamPack.joinErrors(result.errors))],
		['supplied file is for another publisher', unreachable, otherOrganisation.keyFileText, false,
			() => COPY.keyFileOtherPublisher(PUBLISHER, newPublisher)],
	];
	for (const [label, site, file, history, expected] of failureCases) {
		const scenario = browser();
		if (history) await scenario.open(answers(200, own.keyFileText), goodFolder, false);
		if (history === 'withdrawn') await scenario.open(answers(200, revoked), nextFolder, true);
		const result = await direct(scenario, site, file);
		const actual = TeamPack.loadFailureMessage(result);
		let correct = false;
		try { correct = actual === expected(result); } catch (error) { /* Missing copy key. */ }
		check(`the refusal names the right cause: ${label}`, !result.ok && correct, actual);
	}

	const { window } = new JSDOM('<!doctype html><body><div></div></body>');
	const { document } = window;
	const cardArgs = { publisher: PUBLISHER, code: checkCode(own), document };
	check('a first-time code card includes the unreadable website warning',
		Trust.checkCodeCard({ ...cardArgs, siteUnreadable: true }).textContent.includes(Trust.COPY.siteUnreadable?.(PUBLISHER)));
	const lostCard = Trust.checkCodeCard({ ...cardArgs, siteUnreadable: true, keysUnreadable: true });
	check('the code card for unreadable saved keys says so, with Do not use this pack as the main button',
		lostCard.textContent.includes(Trust.COPY.keysUnreadable(PUBLISHER)) && !!lostCard.querySelector('code')
		&& lostCard.querySelector('.btn-primary').dataset.trust === 'no' && lostCard.querySelector('.btn-primary').textContent === Trust.COPY.doNotUse
		&& lostCard.querySelector('.btn-secondary').dataset.trust === 'yes');
	let shown = '';
	try { shown = Trust.checkCodeCard(cardArgs).querySelector('code').textContent; } catch (error) { shown = error.message; }
	check('the card shows all 24 characters in six groups of four',
		/^[0-9a-f]{4}( [0-9a-f]{4}){5}$/.test(shown) && shown.replace(/ /g, '') === cardArgs.code, shown);
	for (const code of [own.keyId, cardArgs.code.slice(0, 23), cardArgs.code + '0']) {
		let refused = false;
		try { Trust.checkCodeCard(Object.assign({}, cardArgs, { code })); } catch (error) { refused = true; }
		check(`the card refuses a ${code.length}-character code`, refused);
	}
	if (shown.replace(/ /g, '') === cardArgs.code) {
		const slot = document.querySelector('div');
		const answer = Trust.askIn(slot)(Object.assign({}, cardArgs, { different: true }));
		const focused = () => document.activeElement === slot.querySelector('h4');
		check('the different-key step focuses its heading', focused());
		slot.querySelector('[data-trust="check-new"]').click();
		check('the check code step focuses its heading', focused());
		slot.querySelector('[data-trust="no"]').click();
		check('the refused step focuses its heading and declines', focused() && await answer === false);
	}
	const slot = document.querySelector('div');
	const ask = Trust.askIn(slot);
	const firstQuestion = ask({ ...cardArgs, different: true });
	const staleCheck = slot.querySelector('[data-trust="check-new"]');
	const staleKeep = slot.querySelector('[data-trust="keep"]');
	const warningDetails = { ...cardArgs, question: 'unverified-key', name: fixture.PACK_NAME, revision: 2, lastListed: '2026-12-03' };
	let secondAnswers = 0;
	const secondQuestion = ask(warningDetails).then(value => { secondAnswers++; return value; });
	const secondCard = slot.firstElementChild;
	staleKeep.click();
	staleCheck.click();
	await Promise.resolve();
	check('late presses on a superseded card leave the second question on screen and unanswered',
		await firstQuestion === false && slot.firstElementChild === secondCard && secondAnswers === 0);
	const secondYes = secondCard.querySelector('[data-trust="yes"]');
	const secondNo = secondCard.querySelector('[data-trust="no"]');
	secondYes?.click();
	secondNo?.click();
	check('the second warning answers only once even after late presses',
		!!secondYes && !!secondNo && await secondQuestion === true && secondAnswers === 1
		&& secondCard.textContent.includes(Trust.COPY.siteLastListed?.('3 December 2026')));
	let shownWarning;
	noHostQuestion.window.document = document;
	noHostQuestion.window.fetch = unreachable;
	const closed = await TeamPack.loadForHost({
		window: noHostQuestion.window, fettleVersion: '0.9.0',
		openModal(overlay) {
			const card = overlay.querySelector('.pack-trust-card');
			shownWarning = card?.querySelector('.btn-primary')?.dataset.trust === 'no'
				&& card?.querySelector('.btn-secondary')?.dataset.trust === 'yes'
				&& overlay.querySelector('[role="dialog"]').getAttribute('aria-label') === Trust.COPY.warningHeading;
			overlay.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
		},
		closeModal: overlay => overlay.remove(),
	}, nextFolder['pack.signed.json']);
	check('closing a warning in the host dialog declines and leaves storage unchanged',
		shownWarning && closed.code === 'unverified-key-declined' && noHostQuestion.stored() === beforeNoHost);
	window.close();

	console.log(failures ? `\nFAILED (${failures})` : '\nAll key choice checks passed');
	process.exit(failures ? 1 : 0);
})();
