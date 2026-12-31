/* Auditpad Workbench – the Team page of Settings: who the person audits with,
   the organisation pack in use, and making the next one.

   Alone, the page is one row. With a team it names the pack in use, looks in
   the shared folder for a newer revision, opens a pack file, and makes a
   pack; the tools few people need sit behind one disclosure.

   Loading settles whose key signed the pack (workbench-pack-trust.js), which
   can mean asking the person to compare its check code, refuses a pack made
   for a newer Auditpad, runs every document through the validators the
   Workbench runs at load, puts any Word template through the same check and
   store as one the auditor chooses (WorkbenchGenerate.keepTemplate), then
   writes the documents to the keys the team gate seeds, with the pack's
   provenance record beside them, in this tab's session and in this browser's
   localStorage, and reloads. workbench-report-kits.js copies the kept pack
   into every new tab's session keys. The pack is kept only after every
   check and question. The publisher's website can update key history during
   the checks.
   A pack whose revision is not higher than the one in use loads only once
   the person agrees in the host's confirmation dialog, and its
   confirmation names both revisions. Where the page supplies its own
   organisation AI settings, the pack's are not written and the
   confirmation says so; its other documents load as usual. A pack
   checked against a key file from the folder or the person, rather than the
   one the publisher's website serves, sets an AI service only once the person
   agrees to that service's host in the host's confirmation dialog.

   Making a pack (makePack) builds it with workbench-pack-wizard.js, makes or
   takes the publisher's private key, signs, and saves the pack with its
   public key file. The private key is in memory from the moment it is made
   or chosen until the pack is signed. It is saved once, where the person
   says, and is never stored, logged or written beside the pack.

   UMD: browser global `WorkbenchTeamPack`, module in Node
   (tests/js/smoke_team_bundle_signing.js, tests/js/smoke_team_pack_export.js).
   script.js supplies the host: the window, the dialog helpers, the
   template store, the practice-mode refusal, the save flush, the
   deliberate reload and the session message queue, so this module holds
   no Workbench state. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(require('./workbench-team-bundle.js'), require('./workbench-generate.js'), require('./workbench-copy.js'), require('./workbench-utils.js'), require('./picker-markup.js'), require('./workbench-pack-trust.js'), require('./workbench-setup-file.js'), require('./workbench-key-check.js'));
	} else {
		root.WorkbenchTeamPack = factory(root.WorkbenchTeamBundle, root.WorkbenchGenerate, root.WorkbenchCopy, root.WorkbenchUtils, root.FettlePicker, root.WorkbenchPackTrust, root.WorkbenchSetupFile, root.WorkbenchKeyCheck);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (TeamBundle, Generate, WorkbenchCopy, WorkbenchUtils, FettlePicker, Trust, SetupFile, KeyCheck) {
	'use strict';

	const PACK_COPY = WorkbenchCopy.teamPack;

	const PAGE_CLASS = 'team-pack-overlay';
	const { SEED_KEYS, PROVENANCE_KEY } = TeamBundle;
	const JSON_ACCEPT = '.json,application/json';
	const JSON_MEDIA_TYPE = 'application/json';

	// The label of the control that opens a pack file, which the sentences
	// that tell the person to try again name. Remove this Auditpad pack is the Scanner's
	// label too, and `signed` names the control each product has for a pack;
	// tests/js/smoke_cross_product_contracts.js holds them in step.
	const IMPORT = 'Open an Auditpad pack';
	const EVERY_TAB = 'Every tab in this browser now uses its questions, wording and settings until you remove it – carry on with your audit.';

	const unsupportedSignatureText = again => `This Auditpad pack was signed for a newer Auditpad. Update Auditpad, then select ${again} again.`;
	const needsNewerFettleText = (needs, running, again) => `This Auditpad pack needs Auditpad ${needs} or later, and this Workbench is ${running}. Update Auditpad, then select ${again} again.`;
	const notStoredText = again => `This browser would not store the Auditpad pack. Turn off private browsing or allow site data, then select ${again} again.`;
	const keyNotStoredText = again => `The Auditpad pack was not used. Your browser had no room to save its key. Free some space in your browser’s site data, then select ${again} again.`;

	const COPY = Object.freeze({
		workingWith: 'Who you audit with',
		alone: 'On my own',
		team: 'With a team',
		aloneOff: 'Remove your Auditpad pack first',
		packHeading: 'Auditpad pack',
		usePack: 'Use our Auditpad pack',
		makeOne: 'Make one for the team',
		make: 'Make an Auditpad pack',
		makeHint: 'Set your team’s report format in Report setup, then make an Auditpad pack to share it with the team.',
		makeNeedsReport: 'Set up your report format first. Open Tools, then Report setup.',
		inUse: (revision, checkedToday) => `Revision ${revision}${checkedToday ? ', checked today' : ''}`,
		load: IMPORT,
		changePack: 'Change the Auditpad pack',
		makeNext: 'Make the next Auditpad pack revision',
		packNotReadable: 'Auditpad could not read the Auditpad pack in use, so it cannot make the next revision from it. Open the pack file again first.',
		remove: 'Remove this Auditpad pack',
		removeHeading: name => `Remove the Auditpad pack ${name}?`,
		removeMessage: folderName => `Auditpad removes the Auditpad pack from every tab and stops checking the folder ${folderName}. The Workbench then reloads.`,
		keepPack: 'Keep this Auditpad pack',
		removed: name => `The Auditpad pack ${name} has been removed. The Workbench runs the standard question set – carry on with your audit.`,
		removedTemplate: 'Word reports use Auditpad’s template again.',
		notRemoved: 'This browser would not remove the Auditpad pack. Allow site data, then remove it again.',
		loaded: (name, revision, publisher) => `Loaded the Auditpad pack ${name}, revision ${revision}, signed by ${publisher}. ${EVERY_TAB}`,
		loadedSupplied: (name, revision, publisher) => `Loaded the Auditpad pack ${name}, revision ${revision}. It says it is from ${publisher}.`,
		loadedEveryTab: EVERY_TAB,
		loadedWithTeam: 'Settings › Team is now set to With a team.',
		notRising: (revision, installed) => `Auditpad pack revision ${revision} replaced revision ${installed} in this browser.`,
		olderRevisionMessage: (revision, installed, publisher) => `This browser has revision ${installed}. Use Auditpad pack revision ${revision} only if ${publisher} asked you to.`,
		replacePublisherHeading: publisher => `Use the Auditpad pack from ${publisher}?`,
		replacePublisherMessage: (publisher, previous) => `The Auditpad pack from ${publisher} replaces the pack from ${previous}.`,
		replacePublisherDeclined: 'The Auditpad pack in use was kept.',
		loadedTemplate: 'Word reports now use its Word template.',
		loadedAiService: host => `AI features now use ${host}, the AI service the Auditpad pack sets.`,
		loadedAiKeyNeeded: host => `To use them, enter your key for ${host} on Settings › AI help.`,
		openAiPage: 'Open Settings › AI help',
		loadedAiByHost: 'The Auditpad pack’s AI settings were not used, so AI features keep the settings this Workbench was set up with.',
		unsupported: 'This browser cannot check signed Auditpad packs. Update it to a current version of Chrome, Edge, Firefox or Safari, then try again.',
		unreadableFile: 'The file could not be read. Choose it again.',
		unreadableJson: name => `Auditpad could not read ${name} as JSON. Choose another file.`,
		notSignedPack: 'This file is not a signed Auditpad pack or a question pack. Choose the signed pack file your organisation gave you, or a question pack JSON file.',
		unsigned: 'This Auditpad pack is not signed. Ask its publisher for the signed copy, or sign it under More Auditpad pack tools.',
		unsupportedSignature: unsupportedSignatureText(IMPORT),
		unsupportedSignatureAgain: unsupportedSignatureText,
		tampered: 'This Auditpad pack has been changed since it was signed. Ask for a new copy.',
		codeDeclined: `${Trust.COPY.refusedHeading}. ${Trust.COPY.refused}`,
		unverifiedKeyDeclined: `${Trust.COPY.keptHeading}. ${Trust.COPY.kept}`,
		differentKey: Trust.COPY.different,
		sameCodeOtherKey: publisher => `This Auditpad pack was not used. Its check code matches your pack from ${publisher}, but its key does not. Tell the person who looks after the pack.`,
		keyFileUnreachable: (url, again) => `The key file at ${url} could not be fetched, and the Auditpad pack was not loaded. Check your connection, then select ${again} again, or ask the publisher for its key file and choose it here.`,
		keyFileRefused: (publisher, again) => `The website of ${publisher} answered but did not give its key file, so the Auditpad pack was not loaded. Try ${again} again later, or tell the person who looks after the pack.`,
		keyFileMissing: (publisher, url) => `${publisher}’s website no longer has its key file, so the Auditpad pack was not used. Ask ${publisher} to put the file back at ${url}.`,
		keyFileInvalid: (publisher, details) => `The key file for ${publisher} could not be read: ${details}. Ask ${publisher} to correct its key file.`,
		suppliedKeyInvalid: (publisher, details) => `Auditpad could not read the key file you supplied: ${details}. Ask ${publisher} for the key file that goes with this Auditpad pack.`,
		keyFileOtherPublisher: (publisher, other) => `This key file is for ${other}, not ${publisher}. Choose the key file for ${publisher}.`,
		websiteKeyOtherPublisher: (publisher, other) => `${publisher}’s website gave Auditpad the key file for ${other}. Ask ${publisher} to put its own key file on its website.`,
		keyNotListed: publisher => `The key file for ${publisher} does not list the key that signed this Auditpad pack. Ask ${publisher} for a copy signed with a current key.`,
		chosenKeyMismatch: publisher => `The key file does not match this Auditpad pack, and the pack was not loaded. Ask ${publisher} for the key file that goes with it, then choose it here.`,
		keyRevoked: publisher => `${publisher} has revoked the key that signed this Auditpad pack. Ask ${publisher} for a copy signed with its current key.`,
		suppliedKeyRevoked: publisher => `The key file you supplied lists this Auditpad pack’s key as revoked. Ask ${publisher} for a copy signed with its current key.`,
		keyWithdrawn: publisher => `${publisher}’s website withdrew this key when Auditpad last read its key file. Ask ${publisher} for a copy signed with its current key.`,
		packNotUsed: 'The Auditpad pack was not used.',
		withdrawalNotSaved: (publisher, again) => `Auditpad could not save that ${publisher} withdrew the key you confirmed before. Free some space in your browser’s site data, then select ${again} again.`,
		keyHistoryUnreadable: (publisher, again) => `Auditpad could not read the saved key history for ${publisher}. Check that its website has a key file, then select ${again} again.`,
		needsNewerFettle: (needs, running) => needsNewerFettleText(needs, running, IMPORT),
		needsNewerFettleAgain: needsNewerFettleText,
		invalidPack: (publisher, details) => `This Auditpad pack could not be used: ${details}. Ask ${publisher} to correct the pack and sign it again.`,
		publisherMismatch: (publisher, named) => `This Auditpad pack names ${named} but was signed for ${publisher}, and was not loaded. Ask ${publisher} for a corrected pack.`,
		templateCheckerMissing: 'This copy of Auditpad is missing its Word template checker, so it cannot use or sign an Auditpad pack that carries a Word template. Reload the page. If this message returns, get a fresh copy of Auditpad.',
		templateRefused: (publisher, details) => `This Auditpad pack’s Word template did not pass the template check: ${details} Ask ${publisher} for a pack with a corrected template.`,
		hostSupplies: 'This copy of the Workbench is set up with its own organisation documents. Ask whoever set it up to add the Auditpad pack to it.',
		notStored: notStoredText(IMPORT),
		notStoredAgain: notStoredText,
		keyNotStored: keyNotStoredText,
		folderRow: 'Shared folder',
		folderOfferText: replaces => (replaces ? 'A newer Auditpad pack is in the shared folder.' : 'An Auditpad pack is in the shared folder.'),
		folderApply: revision => `Use Auditpad pack revision ${revision}`,
		folderPermissionText: name => `Your browser needs permission to read ${name} again`,
		folderAllow: 'Allow folder access',
		folderCheck: 'Check now',
		folderChange: 'Change',
		folderChoose: 'Choose a folder',
		folderSet: name => `Folder set to ${name}.`,
		folderNotRemembered: 'Auditpad could not remember the folder, so you will need to choose it again next time.',
		folderNotForgotten: 'Auditpad could not forget the folder, so it may offer its Auditpad packs again.',
		folderChanged: 'The folder has changed since Auditpad last looked.',
		folderCurrent: (name, revision) => `Checked the folder ${name}: Auditpad pack revision ${revision} is the newest.`,
		folderOffered: (name, revision) => `Auditpad pack revision ${revision} is in the folder ${name}.`,
		folderEmpty: name => `No signed Auditpad pack is in the folder ${name}. Ask your organisation where it saves its packs, then select Change.`,
		folderOtherSigner: (name, publishers, inUse) => `The Auditpad packs in ${name} name ${publishers}. The pack in use names ${inUse}. Select Change and choose another folder.`,
		folderMixedSigners: (name, publishers) => `The Auditpad packs in ${name} name different publishers (${publishers}). Select Change and choose another folder.`,
		folderNotFound: name => `Auditpad cannot find the folder ${name}. Select Change and choose it again.`,
		folderUnreadable: name => `Auditpad could not read the folder ${name}. Select Check now to try again, or Change to choose it again.`,
		folderRefused: 'The browser did not give permission to read the folder. Select Allow folder access to try again.',
		folderPickerFailed: 'The browser could not open that folder. Choose a different folder.',
		folderMorePublishers: (shown, more) => `${shown} and ${more} more`,
		folderPackDiffers: 'This Auditpad pack is not the revision the folder offered, and nothing has changed. Select Check now to look again.',
		markHeaderUpdate: '1 update',
		markHeaderAction: 'Action needed',
		markName: (label, badge) => `${label}, ${badge.charAt(0).toLowerCase()}${badge.slice(1)}`,
		markRevision: revision => `Auditpad pack revision ${revision} available`,
		markPermission: 'Folder needs permission',
		toolsSummary: 'More Auditpad pack tools',
		editorRow: 'Checks in a question pack',
		openEditor: 'Edit a question pack',
		signRow: 'Auditpad pack made elsewhere',
		sign: 'Sign the Auditpad pack',
		aiRow: 'AI settings for your team',
		aiOpen: 'Set these up',
		webRow: 'Key file on your website',
		webCopy: 'Copy web team note',
		webNote: url => `Please put our Auditpad key file, auditpad-keys.json, at this address:\n${url}\n\nServe it with this header:\nAccess-Control-Allow-Origin: *`,
		webNoteExample: 'your-website.example',
		signingKeyFileName: publisher => `auditpad-signing-key-${publisher}.json`,
		signedFileName: (stem, revision) => `${stem}-revision-${revision}.signed.json`,
		signed: fileName => `Signed Auditpad pack downloaded as ${fileName}. On Settings › Team, choose ${IMPORT} in the Workbench or Open an Auditpad pack in the Scanner.`,
		notBundle: 'This file is not an Auditpad pack. Choose the pack’s JSON file, whose format is fettle-team-bundle at version 2.',
		alreadySigned: 'This Auditpad pack is already signed. To sign a new revision, choose the unsigned pack file.',
		invalidBundle: details => `This Auditpad pack could not be signed: ${details}. Correct the pack file, then sign it again.`,
		templateNotSignable: details => `This Auditpad pack’s Word template did not pass the template check: ${details} Correct the template, then sign the pack again.`,
		notSigningKey: 'This file is not an Auditpad pack key. Choose the file you saved as your pack key.',
		keyForOtherPublisher: (keyPublisher, publisher) => `This Auditpad pack key is for ${keyPublisher}, but the pack names ${publisher}. Choose the pack key for ${publisher}.`,
		builtFileName: (stem, revision) => `${stem}-revision-${revision}.json`,
		holdsKey: (where, kind) => kind ? `it contains a credential ${where} (${kind})` : `it seems to hold a key or password ${where}`,
		buildRefused: details => `The Auditpad pack was not built: ${details}. Correct it, then try again.`,
		maker: Object.freeze({
			heading: 'Make an Auditpad pack',
			packName: 'Auditpad pack name',
			packNameExample: 'Example Organisation',
			website: 'Our website',
			websiteExample: 'example.org',
			nameMissing: 'Enter a name for the Auditpad pack.',
			nameTooLong: max => `Use ${max} characters or fewer.`,
			websiteWrong: 'Enter your organisation’s own website, such as example.org.',
			contents: 'In this Auditpad pack',
			contentReport: 'Report format and wording',
			contentTemplate: name => `Word template (${name})`,
			includeTemplate: name => `Include Word template (${name})`,
			contentChecks: 'Changes to the checks',
			contentStyle: 'AI writing style',
			contentAi: 'AI settings for your team',
			contentLicence: name => `Licence (${name})`,
			templateMissing: 'The Word template from this Auditpad pack is not on this device, so the new revision would not have it. Open the pack file again first to keep the template.',
			back: 'Back',
			next: 'Next',
			keyHeading: 'Save your Auditpad pack key',
			keyText: 'Save this file somewhere private.',
			keyLost: 'Every colleague will be asked to check a new code.',
			useKey: 'Use the key I have',
			saveKey: 'Save my Auditpad pack key',
			keyNotSaved: 'The key was not saved. Press Save my Auditpad pack key again.',
			chooseHeading: 'Choose your Auditpad pack key',
			dropKey: 'Drop your Auditpad pack key here',
			chooseFile: 'Choose a file',
			lost: 'I have lost it',
			folderHeading: 'Put the Auditpad pack in a shared folder',
			saveHere: 'Save it to this device',
			saveIn: name => `Save it in ${name}`,
			chooseFolder: 'Choose a folder',
			keyInFolder: 'Your Auditpad pack key is in the shared folder. Move it somewhere private first.',
			newerInFolder: revision => `The folder already has revision ${revision}. Use that Auditpad pack first, then make the next revision.`,
			otherPublisher: publisher => `A file in this folder names ${publisher}. Choose another folder.`,
			keyRevoked: 'The key file in this folder lists your Auditpad pack key as revoked, so nothing was saved. Start again and make a new key.',
			keyFileUnreadable: 'Auditpad could not read auditpad-keys.json in this folder, so nothing was saved. Move that file somewhere else, then try again.',
			keyIdInUse: 'The folder’s key file uses this key ID for a different key. Make a new key, then try again.',
			packNameTaken: name => `There is already a file called ${name}. Move it somewhere else or choose another folder.`,
			packFileUnreadable: name => `Auditpad could not read ${name} in this folder. Move that file somewhere else or choose another folder.`,
			folderIncomplete: 'The Auditpad pack was not saved. Auditpad could not check every JSON file for a newer revision. Choose another folder.',
			filesChanged: 'The Auditpad pack was not saved. A file in the folder changed during the save. Try again.',
			notAllowed: 'The browser did not give permission to save in the folder. Try again, or save the Auditpad pack to this device.',
			notWritten: 'The Auditpad pack could not be saved in this folder. Try again, or choose another folder.',
			savedHeading: 'Auditpad pack saved',
			savedIn: (name, revision, folder) => `${name}, revision ${revision}, is in ${folder}.`,
			savedHere: 'Share it together with auditpad-keys.json, which was downloaded too.',
			message: 'Message for your team',
			messageFolder: folder => `In Auditpad, open Settings, then Team. Under ${COPY.workingWith}, select ${COPY.team}.\nThen open Tools, select Open a file, then ${PACK_COPY.openFolder}. Choose ${folder}.`,
			messageFiles: (pack, keys) => `To use our Auditpad pack: in Auditpad, open Tools, then Open a file, and choose ${pack} and ${keys} together.`,
			messageCode: code => `Check code: ${code}`,
			copyMessage: 'Copy message for my team',
			copied: 'Copied.',
			copyFailed: 'The browser did not copy it. The text is selected, so copy it from there.',
			done: 'Done',
		}),
	});

	const el = Generate.el;

	// The Word report's own file read and save.
	const readFileBytes = Generate.readFile;
	async function readChosenJson(file) {
		const unreadable = { ok: false, message: COPY.unreadableJson(file.name) };
		try {
			const bytes = await readFileBytes(file);
			const parsed = TeamBundle.readJson(bytes);
			return parsed.ok ? { ok: true, bytes, value: parsed.value } : unreadable;
		} catch (error) {
			return unreadable;
		}
	}

	const download = (view, fileName, text) => Generate.downloadDocument(view, text, fileName, JSON_MEDIA_TYPE);
	// Key files are written tab-indented, as every JSON file Auditpad writes.
	const downloadJson = (view, fileName, value) => download(view, fileName, `${JSON.stringify(value, null, '\t')}\n`);

	function joinErrors(errors) {
		const list = (errors || []).map(error => (error && typeof error === 'object' ? error.message : String(error))).filter(Boolean);
		return list.slice(0, 3).join('; ') + (list.length > 3 ? `; and ${list.length - 3} more` : '');
	}

	// The template check's problems are whole sentences.
	function joinSentences(errors) {
		const list = (errors || []).map(error => (error && typeof error === 'object' ? error.message : String(error))).filter(Boolean)
			.map(text => (/[.!?]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`));
		return list.slice(0, 3).join(' ');
	}

	function fileStem(name) {
		return String(name || 'organisation-pack').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'organisation-pack';
	}

	/* The message for a refused load. `from` is { again } for a pack applied
	   from the folder, where `again` names the Apply button the retry
	   sentences point at; a pack imported from a file names the import
	   button. */
	function loadFailureMessage(outcome, from) {
		const { withdrawalNotSaved, ...refusal } = outcome;
		if (withdrawalNotSaved) {
			return `${loadFailureMessage(refusal, from)} ${COPY.withdrawalNotSaved(outcome.publisher, from ? from.again : IMPORT)}`;
		}
		const publisher = outcome.publisher || '';
		const again = from ? from.again : IMPORT;
		switch (outcome.code) {
			case 'unsupported': return COPY.unsupported;
			case 'unsigned': return COPY.unsigned;
			case 'unsupported-signature': return COPY.unsupportedSignatureAgain(again);
			case 'tampered': return COPY.tampered;
			case 'code-declined': return COPY.codeDeclined;
			case 'unverified-key-declined': return COPY.unverifiedKeyDeclined;
			case 'different-key': return COPY.differentKey;
			case 'same-code-other-key': return COPY.sameCodeOtherKey(publisher);
			case 'chosen-key-mismatch': return COPY.chosenKeyMismatch(publisher);
			case 'key-file-unreachable': return outcome.keyRoute === 'publisher' ? COPY.keyFileRefused(publisher, again) : COPY.keyFileUnreachable(outcome.url, again);
			case 'key-file-missing': return COPY.keyFileMissing(publisher, outcome.url);
			case 'key-file-invalid': return outcome.keyRoute === 'chosen'
				? COPY.suppliedKeyInvalid(publisher, joinErrors(outcome.errors)) : COPY.keyFileInvalid(publisher, joinErrors(outcome.errors));
			case 'key-file-other-publisher': return outcome.keyRoute === 'chosen'
				? COPY.keyFileOtherPublisher(publisher, outcome.keyPublisher) : COPY.websiteKeyOtherPublisher(publisher, outcome.keyPublisher);
			case 'key-not-listed': return outcome.keyRoute === 'chosen' ? COPY.chosenKeyMismatch(publisher) : COPY.keyNotListed(publisher);
			case 'key-revoked': return outcome.keyRoute === 'chosen' ? COPY.suppliedKeyRevoked(publisher) : COPY.keyRevoked(publisher);
			case 'withdrawal-not-saved': return `${COPY.packNotUsed} ${COPY.withdrawalNotSaved(publisher, again)}`;
			case 'key-withdrawn': return COPY.keyWithdrawn(publisher);
			case 'key-history-unreadable': return COPY.keyHistoryUnreadable(publisher, again);
			case 'needs-newer-fettle': return COPY.needsNewerFettleAgain(outcome.needs, outcome.running, again);
			case 'fettle-version-unknown': return PACK_COPY.fettleVersionUnknown(outcome.needs, again);
			case 'ai-service-declined': return PACK_COPY.aiServiceDeclined(publisher, again);
			case 'older-revision-declined': return PACK_COPY.olderRevisionDeclined(outcome.installed, publisher, again);
			case 'publisher-change-declined': return COPY.replacePublisherDeclined;
			case 'invalid-bundle': return COPY.invalidPack(publisher, joinErrors(outcome.errors));
			case 'not-bundle': return COPY.invalidPack(publisher, 'its content is not an Auditpad pack');
			case 'publisher-mismatch': return COPY.publisherMismatch(publisher, outcome.bundlePublisher);
			case 'template': return COPY.templateRefused(publisher, joinSentences(outcome.errors));
			case 'template-checker-missing': return COPY.templateCheckerMissing;
			case 'not-stored': return COPY.notStoredAgain(again);
			case 'key-not-stored': return COPY.keyNotStored(again);
			case 'not-offered': return COPY.folderPackDiffers;
			default: return COPY.notSignedPack;
		}
	}

	function signFailureMessage(outcome) {
		switch (outcome.code) {
			case 'unsupported': return COPY.unsupported;
			case 'already-signed': return COPY.alreadySigned;
			case 'invalid-bundle': return COPY.invalidBundle(joinErrors(outcome.errors));
			case 'template': return COPY.templateNotSignable(joinSentences(outcome.errors));
			case 'template-checker-missing': return COPY.templateCheckerMissing;
			case 'not-signing-key': return COPY.notSigningKey;
			case 'publisher-mismatch': return COPY.keyForOtherPublisher(outcome.keyPublisher, outcome.publisher);
			default: return COPY.notBundle;
		}
	}

	function layerModules(view) {
		return {
			questionPack: view.WorkbenchQuestionPack,
			profile: view.WorkbenchProfile,
			aiStyle: view.WorkbenchAiStyle,
			reportContent: view.FettleReportContent,
		};
	}

	// The layer validators, then the check that no key is in the text.
	function checkLayers(view, bundle) {
		const layers = TeamBundle.validateLayers(bundle, layerModules(view));
		if (!layers.ok) return { ok: false, code: 'invalid-bundle', errors: layers.errors };
		const key = KeyCheck.inValue(bundle);
		return key ? { ok: false, code: 'invalid-bundle', guess: key.sure ? null : key, errors: [COPY.holdsKey(KeyCheck.place(key), key.sure && key.kind)] } : { ok: true };
	}

	/* Every check a bundle's content takes before it is applied or signed:
	   its layers, then the Word template check. The person is asked about
	   anything that may be a key. A template that
	   passes is kept only when `store` is given. */
	async function checkContent(view, bundle, store) {
		const layers = await KeyCheck.settle(() => checkLayers(view, bundle));
		if (!layers.ok) return layers;
		const template = TeamBundle.templateFromBundle(bundle);
		if (!template) return { ok: true, template: null };
		const generate = view.WorkbenchGenerate;
		if (!generate || typeof generate.keepTemplate !== 'function') {
			return { ok: false, code: 'template-checker-missing' };
		}
		const kept = await KeyCheck.settle(() => generate.keepTemplate(view, store || null, template));
		if (!kept.ok) return { ok: false, code: 'template', errors: kept.errors };
		return { ok: true, template: { name: template.name, kept: kept.kept } };
	}

	/* The host of the AI service a loaded pack sets, and whether the key held
	   here cannot be sent to it; null when the pack sets no service or the
	   host supplies the AI settings itself. `aiKeyNeeded` is the host's
	   check of the key. */
	function loadedAiService(outcome, aiKeyNeeded) {
		if (outcome.aiSkipped) return null;
		const aiOrganisation = outcome.bundle && outcome.bundle.aiOrganisation;
		const host = TeamBundle.aiServiceHost(aiOrganisation);
		if (!host) return null;
		return { host, keyNeeded: typeof aiKeyNeeded === 'function' && !!aiKeyNeeded(aiOrganisation) };
	}

	/* The confirmation for a loaded pack: what it is, and what it changed. */
	function loadedMessage(outcome, aiKeyNeeded) {
		const provenance = outcome.provenance;
		const name = outcome.bundle.name;
		const message = [];
		// Leads the confirmation, so it is read before the next step.
		if (outcome.replacedRevision) {
			message.push(COPY.notRising(provenance.revision, outcome.replacedRevision));
		}
		if (provenance.keyRoute === 'chosen') {
			// Only a key from the publisher's own website earns "signed by"
			// that website.
			message.push(COPY.loadedSupplied(name, provenance.revision, provenance.publisher));
			message.push(COPY.loadedEveryTab);
		} else {
			message.push(COPY.loaded(name, provenance.revision, provenance.publisher));
		}
		if (outcome.joinedTeam) message.push(COPY.loadedWithTeam);
		if (outcome.template) message.push(COPY.loadedTemplate);
		if (outcome.aiSkipped) {
			message.push(COPY.loadedAiByHost);
			return message.join(' ');
		}
		const ai = loadedAiService(outcome, aiKeyNeeded);
		if (ai) {
			message.push(COPY.loadedAiService(ai.host));
			if (ai.keyNeeded) message.push(COPY.loadedAiKeyNeeded(ai.host));
		}
		return message.join(' ');
	}

	/* The confirmation's one action: where a key is still needed for the
	   pack's AI service, it opens Settings › AI help, the page the key goes on.
	   Null otherwise. */
	function loadedAction(outcome, aiKeyNeeded) {
		const ai = loadedAiService(outcome, aiKeyNeeded);
		if (!ai || !ai.keyNeeded) return null;
		return { label: COPY.openAiPage, settingsPage: 'ai' };
	}

	/* The pack in force in this tab, from the provenance record the load
	   stored; null when none is. `kept` is true for the pack this browser
	   keeps until Remove pack. `templateName` names the Word template that
	   pack put in the template store, and `templateSha256` identifies it:
	   another template can have the same name. */
	function storedProvenance(storage) {
		let raw = null;
		try { raw = storage ? storage.getItem(PROVENANCE_KEY) : null; } catch (error) { raw = null; }
		if (!raw) return null;
		let parsed;
		try { parsed = JSON.parse(raw); } catch (error) { return null; }
		const record = TeamBundle.normaliseProvenance(parsed);
		if (!record) return null;
		return {
			name: parsed && typeof parsed.name === 'string' ? parsed.name : record.publisher,
			record,
			kept: parsed.kept === true,
			templateName: typeof parsed.templateName === 'string' ? parsed.templateName : '',
			templateSha256: typeof parsed.templateSha256 === 'string' ? parsed.templateSha256 : '',
		};
	}

	/* Write a loaded pack where the Workbench reads it at boot. A kind the
	   pack does not carry is cleared, so an earlier pack leaves nothing
	   behind. `marks` adds `kept`, `templateName`, `templateSha256`, `licence` and
	   `aiOrganisation` to the provenance record; the export reads only the
	   provenance fields. With `skipAiOrganisation` the pack's organisation
	   AI settings are not written where the Workbench reads them. */
	function packEntries(bundle, provenance, marks, skipAiOrganisation) {
		const documents = TeamBundle.seedDocuments(bundle);
		if (skipAiOrganisation) documents.aiOrganisation = [];
		const entries = Object.entries(SEED_KEYS).map(([kind, key]) => [key, documents[kind].length ? JSON.stringify(documents[kind]) : null]);
		entries.push([PROVENANCE_KEY, JSON.stringify(Object.assign({ name: bundle.name }, provenance, marks || {}))]);
		return entries;
	}

	function seedSession(storage, bundle, provenance, marks, skipAiOrganisation) {
		for (const [key, value] of packEntries(bundle, provenance, marks, skipAiOrganisation)) {
			if (value === null) storage.removeItem(key);
			else storage.setItem(key, value);
		}
	}

	function clearPack(storage) {
		Object.keys(SEED_KEYS).forEach(kind => storage.removeItem(SEED_KEYS[kind]));
		storage.removeItem(PROVENANCE_KEY);
	}

	// The stored Word template when it is the one `pack` put there, or null.
	async function packTemplate(pack, store) {
		const held = pack?.templateSha256 && store && typeof store.get === 'function' ? await store.get() : null;
		const subtle = globalThis.crypto?.subtle;
		if (!subtle || !held?.bytes?.length) return null;
		return await TeamBundle.sha256Hex(subtle, new Uint8Array(held.bytes)) === pack.templateSha256 ? held : null;
	}

	/* Remove the pack this browser keeps: its keys in `keep` and in this
	   tab's `storage`, and the Word template it put in `store` while that is
	   still the one kept there. Every other key stays. Resolves to { ok,
	   name, templateRemoved }. */
	async function removeKeptPack(storage, keep, store) {
		const kept = storedProvenance(keep) || storedProvenance(storage);
		try {
			if (keep) clearPack(keep);
			if (storage) clearPack(storage);
		} catch (error) {
			return { ok: false, code: 'not-removed' };
		}
		const templateRemoved = await packTemplate(kept, store) ? await store.remove() : false;
		return { ok: true, name: kept ? kept.name : '', templateRemoved };
	}

	/* Open a signed pack and apply it. `options` are those of
	   WorkbenchPackTrust.open, whose `confirmCode` asks the key question, plus
	   `view`, `store`, `storage`
	   (this tab's session keys), `keep` (the browser's localStorage, which
	   holds the pack until it is removed) and `skipAiOrganisation` (the page
	   supplies its own organisation AI settings) and `confirmAiService(host,
	   publisher)`, which resolves true once the person agrees to the AI
	   service a pack checked against a key file they chose sets, and
	   `confirmOlderRevision(revision, installed, publisher)`, which resolves
	   true once the person agrees to a revision that is not higher than the
	   one in use, and `expected` ({ publisher, revision }), which refuses a
	   pack whose verified publisher or revision differs, before anything is
	   kept. Resolves to { ok: true, bundle, provenance, template,
	   aiSkipped, revisionConfirmed } or { ok: false, code, … } with the
	   installed pack still in place. `replacedRevision` is its revision when
	   the pack's own is not higher, else 0. */
	async function loadSignedPack(bytes, options) {
		const opts = options || {};
		const view = opts.view;
		const keptPack = () => storedProvenance(opts.keep) || storedProvenance(opts.storage);
		const installed = keptPack();
		const joinedTeam = !!opts.keep && !Trust.withTeam(opts.keep, { packInUse: !!installed, folder: opts.source === 'folder' });
		const opened = await Trust.open(bytes, Object.assign({}, opts, {
			storage: opts.keep === undefined ? opts.storage : opts.keep,
			inUse: installed && installed.record,
			// A pack that would be refused anyway is refused before the
			// person is asked to compare anything.
			async check(pack) {
				const { publisher, revision } = pack.provenance;
				if (opts.expected && (publisher.toLowerCase() !== String(opts.expected.publisher).toLowerCase() || revision !== opts.expected.revision)) {
					return { ok: false, code: 'not-offered', publisher };
				}
				const content = await checkContent(view, pack.bundle, null);
				return content.ok ? null : Object.assign({ publisher }, content);
			},
		}));
		if (!opened.ok) return opened;
		const { publisher, revision } = opened.provenance;
		// A key file the person chose proves only that its holder signed the
		// pack, and the AI service receives audit text, so that service is
		// used only once the person agrees to its host. Asked before anything
		// is kept, so declining changes nothing.
		const askHost = opened.keyRoute === 'chosen' && !opts.skipAiOrganisation
			? TeamBundle.aiServiceHost(opened.bundle.aiOrganisation) : '';
		if (askHost) {
			const agreed = typeof opts.confirmAiService === 'function' && await opts.confirmAiService(askHost, publisher) === true;
			if (!agreed) return { ok: false, code: 'ai-service-declined', publisher, host: askHost };
		}
		const revisionInUse = () => {
			const current = keptPack();
			return TeamBundle.replacedRevision(current && current.record, opened.provenance);
		};
		const otherPublisher = () => {
			const current = keptPack()?.record.publisher;
			return current && current !== publisher ? current : '';
		};
		let replacedRevision;
		let templateBefore;
		let template;
		const restoreTemplate = async () => {
			if (template && template.kept) await (templateBefore ? opts.store.put(templateBefore) : opts.store.remove());
		};
		const hasTemplate = !!TeamBundle.templateFromBundle(opened.bundle);
		if (hasTemplate && !opts.store) return { ok: false, code: 'not-stored', publisher };
		let approvedPublisher;
		let approvedRevision;
		for (;;) {
			if (!opened.keyIsCurrent()) {
				const refused = await opened.confirmCurrentKey();
				if (refused) return refused;
			}
			const previous = otherPublisher();
			const replacing = revisionInUse();
			if (previous && previous !== approvedPublisher) {
				const agreed = typeof opts.confirmPublisherChange === 'function' && await opts.confirmPublisherChange(publisher, previous) === true;
				if (!agreed) return { ok: false, code: 'publisher-change-declined', publisher };
				approvedPublisher = previous;
			}
			if (replacing && replacing !== approvedRevision) {
				const agreed = typeof opts.confirmOlderRevision === 'function' && await opts.confirmOlderRevision(revision, replacing, publisher) === true;
				if (!agreed) return { ok: false, code: 'older-revision-declined', publisher, revision, installed: replacing };
				approvedRevision = replacing;
			}
			if (!opened.keyIsCurrent() || otherPublisher() !== previous || revisionInUse() !== replacing) continue;
			try {
				templateBefore = hasTemplate && typeof opts.store.get === 'function' ? await opts.store.get() : null;
				const content = await checkContent(view, opened.bundle, opts.store);
				if (!content.ok) return Object.assign({ publisher }, content);
				template = content.template;
			} catch (error) {
				return { ok: false, code: 'not-stored', publisher };
			}
			if (template && !template.kept) return { ok: false, code: 'not-stored', publisher };
			// Another tab can store a pack during confirmation or template I/O.
			replacedRevision = revisionInUse();
			if (opened.keyIsCurrent() && otherPublisher() === previous && replacedRevision === replacing) break;
			await restoreTemplate();
		}
		const skipAi = !!opts.skipAiOrganisation;
		const marks = opts.keep ? { kept: true } : {};
		if (opts.keep && template && template.kept) {
			marks.templateName = template.name;
			marks.templateSha256 = await TeamBundle.sha256Hex(opts.subtle, TeamBundle.templateFromBundle(opened.bundle).bytes);
		}
		// The next revision is built from what is stored here, so the pack's
		// licence is kept, and so are AI settings this page does not use.
		if (typeof opened.bundle.licence === 'string') marks.licence = opened.bundle.licence;
		if (skipAi && opened.bundle.aiOrganisation) marks.aiOrganisation = opened.bundle.aiOrganisation;
		const env = { localStorage: opts.keep || opts.storage, sessionStorage: opts.storage };
		let storeFailure = 'not-stored';
		let keyChanged = false;
		let connection;
		try {
			const entries = packEntries(opened.bundle, opened.provenance, marks, skipAi);
			const ai = entries.find(([key]) => key === SEED_KEYS.aiOrganisation)[1];
			if (!skipAi && opts.keep && ai !== (env.localStorage.getItem(SEED_KEYS.aiOrganisation) || env.sessionStorage.getItem(SEED_KEYS.aiOrganisation))) {
				const settings = JSON.parse(env.localStorage.getItem('a11yAiSettings') || '{}') || {};
				const baseUrl = opened.bundle.aiOrganisation?.service.baseUrl || settings.baseUrl;
				connection = SetupFile.connectionPlan(env, settings, { baseUrl, keepDevice: true });
			}
			const local = opts.keep && Trust.workingWith(opts.keep) !== 'team' ? [...entries, [Trust.WORKING_WITH_STORE, 'team']] : entries;
			const committed = SetupFile.writeStorage(env, { local, session: opts.keep ? entries : [], connection }, () => {
				if (opened.remember()) return true;
				keyChanged = !opened.keyIsCurrent();
				storeFailure = 'key-not-stored';
				return false;
			});
			if (committed.ok) storeFailure = '';
		} catch (error) {
			storeFailure = 'not-stored';
		}
		if (storeFailure) {
			await restoreTemplate();
			if (keyChanged) return loadSignedPack(bytes, opts);
			return { ok: false, code: storeFailure };
		}
		const aiSkipped = skipAi && !!(opened.bundle && opened.bundle.aiOrganisation);
		return { ok: true, bundle: opened.bundle, provenance: opened.provenance, template, replacedRevision, revisionConfirmed: !!replacedRevision, aiSkipped, aiConnectionChanged: !!connection, joinedTeam };
	}

	const sessionArea = view => { try { return view.sessionStorage; } catch (error) { return null; } };
	const localArea = view => { try { return view.localStorage; } catch (error) { return null; } };
	const subtleOf = view => (view.crypto && view.crypto.subtle ? view.crypto.subtle : null);

	/* Why a pack may not be loaded on this page at all, before a file is
	   chosen or a pack in hand: '' when it may, 'practising' while a
	   practice audit is open (the host has already told the person), or
	   'host-supplies' when the page is set up with its own documents. */
	function loadBlocked(host) {
		if (typeof host.refuseWhilePractising === 'function' && host.refuseWhilePractising()) return 'practising';
		if (typeof host.hostSuppliesDocuments === 'function' && host.hostSuppliesDocuments()) return 'host-supplies';
		return '';
	}

	/* Shows the key question in a dialog. Closing the dialog declines. */
	function askInDialog(host) {
		if (!host.window.document || typeof host.openModal !== 'function' || typeof host.closeModal !== 'function') return null;
		return details => new Promise(resolve => {
			const doc = host.window.document;
			const slot = el(doc, 'div', { className: 'pack-trust-slot' });
			const ask = Trust.askIn(slot);
			const label = details.question === 'unverified-key' ? Trust.COPY.warningHeading : Trust.COPY.question;
			const overlay = el(doc, 'div', { className: 'modal-overlay' }, [
				el(doc, 'div', { className: 'modal pack-trust-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-label': label }, [slot]),
			]);
			let settled = false;
			const settle = value => {
				if (settled) return;
				settled = true;
				ask.decline();
				host.closeModal(overlay, { remove: true });
				resolve(value);
			};
			overlay.addEventListener('modal-closed', () => settle(false));
			overlay.addEventListener('keydown', event => {
				if (event.key !== 'Escape') return;
				event.stopPropagation();
				settle(false);
			});
			doc.body.appendChild(overlay);
			ask(details).then(settle);
			host.openModal(overlay, '.pack-trust-heading');
		});
	}

	/* Open a signed pack for `host`, the object the dialog is opened with,
	   and queue its confirmation. The caller closes its own surface and
	   reloads once this resolves ok, because the documents are in storage
	   only for the next boot. `keyFile` is the one found beside the pack or
	   chosen by the person, used only when the publisher's website has none
	   or cannot be reached. `from` is { source, expected, confirmCode }: where
	   the pack came from (a value of WorkbenchTeamBundle.SOURCES, `file` when
	   absent or unknown), loadSignedPack's `expected`, and how to ask the
	   key question (WorkbenchPackTrust.askIn); without one the host's own is
	   used, else a dialog. Resolves as loadSignedPack does. */
	async function loadForHost(host, bytes, keyFile, from) {
		const view = host.window;
		const outcome = await loadSignedPack(bytes, {
			subtle: subtleOf(view),
			fetch: typeof view.fetch === 'function' ? view.fetch.bind(view) : null,
			keyFile,
			confirmCode: (from && from.confirmCode) || host.confirmCode || askInDialog(host),
			fettleVersion: host.fettleVersion,
			source: from && TeamBundle.SOURCES.includes(from.source) ? from.source : 'file',
			expected: from && from.expected ? from.expected : null,
			view,
			store: host.templateStore || null,
			storage: sessionArea(view),
			keep: localArea(view),
			skipAiOrganisation: typeof host.hostSuppliesAi === 'function' && !!host.hostSuppliesAi(),
			confirmAiService: typeof host.confirm === 'function'
				? (aiHost, publisher) => host.confirm({
					heading: PACK_COPY.aiServiceHeading(aiHost),
					message: PACK_COPY.aiServiceMessage(aiHost, publisher),
					confirmLabel: PACK_COPY.aiServiceConfirm,
					initialAction: 'cancel',
				})
				: null,
			confirmOlderRevision: typeof host.confirm === 'function'
				? (revision, installed, publisher) => host.confirm({
					heading: PACK_COPY.olderRevisionHeading(revision, installed),
					message: COPY.olderRevisionMessage(revision, installed, publisher),
					confirmLabel: PACK_COPY.olderRevisionConfirm(revision),
					initialAction: 'cancel',
				})
				: null,
			confirmPublisherChange: typeof host.confirm === 'function'
				? (publisher, previous) => host.confirm({
					heading: COPY.replacePublisherHeading(publisher),
					message: COPY.replacePublisherMessage(publisher, previous),
					confirmLabel: COPY.load,
					initialAction: 'cancel',
				})
				: null,
		});
		if (!outcome.ok) return outcome;
		if (outcome.aiConnectionChanged) host.aiConnectionChanged?.();
		if (typeof host.queueSessionMessage === 'function') host.queueSessionMessage(loadedMessage(outcome, host.aiKeyNeeded), 'success', null, loadedAction(outcome, host.aiKeyNeeded));
		if (typeof host.flushPendingStateSave === 'function') host.flushPendingStateSave();
		return outcome;
	}

	/* Apply the pack a folder offered, for `host`. The folder is read again and
	   the offer applied only if the same file still gives the same one, with
	   the key file beside it. Resolves as loadForHost does, or to { ok: false,
	   code: 'folder-changed', result } with what the folder holds now. Any
	   other refusal has the pack's `bytes`, to try with another key file. */
	async function loadFromFolder(host, handle, offer, confirmCode) {
		const folder = host.window.WorkbenchPackFolder;
		const installed = installedPack(sessionArea(host.window));
		const read = await folder.readFolder(handle);
		let result;
		if (!read.ok) result = read.code === 'not-allowed' ? { state: 'needs-permission' } : { state: 'unreadable', code: read.code };
		else result = folder.survey(read.files, installed);
		const same = result.state === 'offer' && result.offer.fileName === offer.fileName
			&& result.offer.revision === offer.revision && result.offer.publisher === offer.publisher;
		if (!same) return { ok: false, code: 'folder-changed', result };
		const file = read.files.find(entry => entry.name === offer.fileName);
		const bytes = new TextEncoder().encode(file.text);
		const outcome = await loadForHost(host, bytes, folder.keyFileIn(read.files), {
			source: folder.SOURCE,
			expected: { publisher: offer.publisher, revision: offer.revision },
			confirmCode,
		});
		return outcome.ok ? outcome : Object.assign({ bytes }, outcome);
	}

	/* Build an unsigned pack from separate documents and run it through
	   every check signing runs: assembleBundle checks the pack's own fields,
	   then the layer validators check its documents. A built pack carries no
	   Word template, so the template check has nothing to take. `input` is
	   WorkbenchTeamBundle.assembleBundle's. Resolves to { ok, bundle, text,
	   bytes, fileName } or { ok: false, code: 'invalid-bundle', errors }. */
	async function buildPackFile(view, input) {
		const assembled = TeamBundle.assembleBundle(input);
		if (!assembled.ok) return { ok: false, code: 'invalid-bundle', errors: assembled.errors };
		const layers = await KeyCheck.settle(() => checkLayers(view, assembled.bundle));
		if (!layers.ok) return layers;
		return {
			ok: true,
			bundle: assembled.bundle,
			text: assembled.text,
			bytes: new TextEncoder().encode(assembled.text),
			fileName: COPY.builtFileName(fileStem(assembled.bundle.name), assembled.bundle.revision),
		};
	}

	function buildFailureMessage(outcome) {
		return COPY.buildRefused(joinErrors(outcome.errors));
	}

	/* Check a pack file's content and sign its bytes. */
	async function signPackFile(view, subtle, bundleBytes, signingKeyText) {
		const read = TeamBundle.readBundleBytes(bundleBytes);
		if (!read.ok) return read;
		const content = await checkContent(view, read.bundle, null);
		if (!content.ok) return content;
		return TeamBundle.signBundle(subtle, read.bytes, signingKeyText);
	}

	/* The pack folder, when this page can use one: the browser can show a
	   folder picker, the host keeps a folder handle, and the page does not
	   supply its own organisation documents (a pack from the folder would be
	   refused). Resolves to the shared folder module or null. */
	function packFolderModule(host) {
		const view = host && host.window;
		const folder = view && view.WorkbenchPackFolder;
		if (!folder || !folder.supported(view)) return null;
		if (typeof host.packFolderHandle !== 'function' || typeof host.setPackFolderHandle !== 'function' || typeof host.clearPackFolderHandle !== 'function') return null;
		if (typeof host.hostSuppliesDocuments === 'function' && host.hostSuppliesDocuments()) return null;
		return folder;
	}

	// The pack in use in this tab, as the folder module compares it.
	function installedPack(storage) {
		const stored = storedProvenance(storage);
		return stored ? { publisher: stored.record.publisher, revision: stored.record.revision } : null;
	}

	/* What the Settings button and the Organisation row show for a folder
	   check: { state: 'offer', revision } or { state: 'needs-permission' },
	   else null. */
	function markOf(result) {
		if (result && result.state === 'offer') return { state: 'offer', revision: result.offer.revision };
		if (result && result.state === 'needs-permission') return { state: 'needs-permission' };
		return null;
	}

	/* The mark to show at start: the remembered folder is looked in without
	   prompting. Resolves to markOf's value; any failure is no mark. */
	async function packFolderMarkAtStart(host) {
		try {
			const folder = packFolderModule(host);
			if (!folder) return null;
			const view = host.window;
			if (!Trust.withTeam(localArea(view), { packInUse: !!installedPack(sessionArea(view)), folder: true })) return null;
			const handle = await host.packFolderHandle();
			if (!handle || typeof handle.queryPermission !== 'function') return null;
			return markOf(await folder.check(handle, installedPack(sessionArea(host.window))));
		} catch (error) {
			return null;
		}
	}

	/* The words of a mark: { badge, name }, where `name` is the accessible
	   name of the control that carries it. `label` is the control's own
	   name. */
	function markWords(mark, label, forPage) {
		if (!mark) return null;
		const badge = mark.state === 'offer'
			? (forPage ? COPY.markRevision(mark.revision) : COPY.markHeaderUpdate)
			: (forPage ? COPY.markPermission : COPY.markHeaderAction);
		return { badge, name: COPY.markName(label, badge) };
	}

	// At most three publishers are named.
	function publisherList(publishers) {
		const list = Array.isArray(publishers) ? publishers : [];
		const shown = list.slice(0, 3).join(', ');
		return list.length > 3 ? COPY.folderMorePublishers(shown, list.length - 3) : shown;
	}

	/* The status sentence for a folder check, or '' when the card needs none.
	   `ctx` is { name, installed, opening }: the folder's name, the pack in
	   use and whether the page has only just opened, when a current folder
	   and the rows that speak for themselves stay quiet. The values named
	   come from files nobody has verified and are only ever set as text. */
	function folderSentence(result, ctx) {
		switch (result.state) {
			case 'current': return ctx.opening ? '' : COPY.folderCurrent(ctx.name, ctx.installed ? ctx.installed.revision : '');
			case 'offer': return ctx.opening ? '' : COPY.folderOffered(ctx.name, result.offer.revision);
			case 'empty': return COPY.folderEmpty(ctx.name);
			case 'other-signer': return COPY.folderOtherSigner(ctx.name, publisherList(result.publishers), ctx.installed ? ctx.installed.publisher : '');
			case 'mixed-signers': return COPY.folderMixedSigners(ctx.name, publisherList(result.publishers));
			case 'unreadable': return result.code === 'not-found' ? COPY.folderNotFound(ctx.name) : COPY.folderUnreadable(ctx.name);
			case 'needs-permission': return ctx.opening ? '' : COPY.folderRefused;
			default: return '';
		}
	}

	/* ---- Making a pack ---- */

	// A website as it is typed or pasted, cut to its domain: no scheme, no
	// www, no path. An email address gives its domain.
	function websiteOf(text) {
		return String(text || '').trim().toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/^.*@/, '').replace(/[/?#:].*$/, '').replace(/^www\./, '').replace(/\.$/, '');
	}

	/* The next revision of the pack in use, as a wizard state with its Word
	   template put back from the template store: { state, templateMissing }.
	   `state` is null when no pack is in use or it cannot be read. */
	async function nextRevision(host) {
		const view = host.window;
		const state = view.WorkbenchPackWizard.fromPackInUse(sessionArea(view));
		if (!state || !state.templateName) return { state, templateMissing: false };
		const held = await packTemplate(storedProvenance(sessionArea(view)), host.templateStore);
		const added = held ? withStoredTemplate(view.WorkbenchPackWizard, state, held) : null;
		return added?.ok ? { state: added.state, templateMissing: false } : { state, templateMissing: true };
	}

	async function storedTemplate(host) {
		const store = host.templateStore;
		const held = store && typeof store.get === 'function' ? await store.get() : null;
		return held?.bytes?.length && held.name ? held : null;
	}

	function withStoredTemplate(wizard, state, held) {
		return wizard.withWordTemplate(state, {
			name: held.name, data: TeamBundle.encodeBase64(new Uint8Array(held.bytes)), mapping: held.mapping || undefined,
		});
	}

	// A kept template can start the maker and is included only by choice.
	async function firstPack(host) {
		const wizard = host.window.WorkbenchPackWizard;
		const kept = wizard.fromLocalSetup(localArea(host.window));
		return kept || (await storedTemplate(host) ? wizard.fromBlank() : null);
	}

	/* A wizard state for `setup`: one already, or a setup as
	   workbench-setup-file.js reads it, put over the pack in use when there
	   is one so its number, publisher and AI settings carry on. Resolves to
	   { ok, state, templateMissing } or { ok: false, errors }. */
	async function makerState(host, setup) {
		const view = host.window;
		const wizard = view.WorkbenchPackWizard;
		const parts = setup && setup.parts;
		if (setup && !parts) return { ok: true, state: setup, templateMissing: !!setup.templateName && !setup.wordTemplate };
		const next = await nextRevision(host);
		let state = next.state || wizard.fromBlank();
		if (!parts) return { ok: true, state, templateMissing: next.templateMissing };
		const report = parts.report || {};
		if (!state.name && setup.name) state = wizard.withPack(state, { name: setup.name });
		const documents = [['reportKit', report.reportKit], ['profile', report.profile], ['questionPack', parts.checks], ['aiStyle', parts.writingStyle]];
		for (const [kind, document] of documents) {
			if (!document) continue;
			const added = wizard.fromImport({ ok: true, kind, document }, state, view.FettleReportContent);
			if (!added.ok) return { ok: false, errors: added.errors || [added.code] };
			state = added.state;
		}
		if (report.wordTemplate) {
			const added = wizard.withWordTemplate(state, report.wordTemplate);
			if (!added.ok) return { ok: false, errors: [added.code] };
			state = added.state;
		}
		if (parts.ai) state = Object.assign({}, state, { aiLeftOut: false, carried: Object.assign({}, state.carried, { aiOrganisation: parts.ai }) });
		return { ok: true, state, templateMissing: next.templateMissing && !state.wordTemplate };
	}

	async function copyFrom(view, field, status) {
		try {
			await view.navigator.clipboard.writeText(field.value);
			status.textContent = COPY.maker.copied;
		} catch (error) {
			field.focus();
			field.select();
			status.textContent = COPY.maker.copyFailed;
		}
	}

	/* Makes a pack from `setup` (see makerState) and returns the element it is
	   done in: its name and website, the pack key, the shared folder, and the
	   message for the team. `options`:
	     host       the host settingsPage takes; the window alone will do, and
	                then the folder is not remembered
	     onBack     Back on the first step, with whether the pack details changed
	     onDone     Done, with { publisher, name, revision, folder }
	     contact    contact address from a blank template
	     bundle     { bytes, bundle } of an unsigned pack made elsewhere, which
	                is signed as it stands
	   The private key passes through `useKey` as an argument and is never
	   held between steps. */
	function makePack(setup, options) {
		const opts = options || {};
		const host = opts.host || { window: globalThis };
		const view = host.window;
		const doc = view.document;
		const subtle = subtleOf(view);
		const words = COPY.maker;
		const root = el(doc, 'section', { className: 'settings-card pack-maker' });
		const state = { pack: null, templateMissing: false, optionalTemplate: null, includeTemplate: false, revising: false, signed: null, busy: false };
		let initialDetails = null;
		const button = (label, press, kind, act) => {
			const made = el(doc, 'button', { type: 'button', className: `btn btn-${kind || 'secondary'}`, 'data-make': act, text: label });
			made.addEventListener('click', press);
			return made;
		};
		const actions = (...buttons) => el(doc, 'div', { className: 'pack-trust-actions' }, buttons);
		const say = text => el(doc, 'p', { text });

		// Each step ends in its buttons, with any problem said above them.
		let problem = null;
		function step(name, heading, children, buttons, info) {
			const title = el(doc, 'h4', { tabindex: '-1', text: heading });
			problem = el(doc, 'p', { className: 'field-error', role: 'alert' });
			root.setAttribute('data-step', name);
			root.replaceChildren(info ? Trust.withInfo(title, `pack-maker-${name}-note`, info) : title, ...children.filter(Boolean), problem, buttons);
			title.focus();
		}
		const fail = message => { problem.textContent = message; };
		const back = changed => { if (!state.busy && typeof opts.onBack === 'function') opts.onBack(changed === true); };

		async function once(work) {
			if (state.busy) return;
			state.busy = true;
			root.setAttribute('aria-busy', 'true');
			try { await work(); } finally {
				state.busy = false;
				root.removeAttribute('aria-busy');
			}
		}

		const packName = () => (opts.bundle ? opts.bundle.bundle.name : String(state.pack.name).trim());
		const publisher = () => (opts.bundle ? opts.bundle.bundle.publisher : state.pack.publisher);

		// The bundle to sign, checked as signing checks it, so a pack with a
		// fault is named before any key is made.
		async function build() {
			if (opts.bundle) return { ok: true, bytes: opts.bundle.bytes };
			const wizard = view.WorkbenchPackWizard;
			let pack = state.pack;
			if (state.includeTemplate) {
				const added = withStoredTemplate(wizard, pack, state.optionalTemplate);
				if (!added.ok) return { ok: false, message: COPY.packNotReadable };
				pack = added.state;
			}
			const ai = pack.carried && pack.carried.aiOrganisation;
			if (ai && view.WorkbenchTeamAi) {
				pack = Object.assign({}, pack, { carried: Object.assign({}, pack.carried, { aiOrganisation: view.WorkbenchTeamAi.nameForPack(ai, pack) }) });
			}
			pack = wizard.withOutputMode(pack, 'sign').state;
			const built = await KeyCheck.settle(() => wizard.buildBundle(pack, { fettleVersion: host.fettleVersion || WorkbenchUtils.WORKBENCH_VERSION, reportContent: view.FettleReportContent }));
			if (!built.ok) return { ok: false, message: COPY.buildRefused(joinErrors([].concat(...built.problems.map(entry => entry.errors || [entry.code])))) };
			const content = await checkContent(view, built.bundle, null);
			return content.ok ? built : { ok: false, message: signFailureMessage(content) };
		}

		function field(id, label, value, placeholder) {
			const input = el(doc, 'input', { type: 'text', id, className: 'text-input', autocomplete: 'off', spellcheck: 'false', placeholder, 'aria-describedby': `${id}-error` });
			const error = el(doc, 'p', { className: 'field-error', id: `${id}-error` });
			input.value = value;
			input.addEventListener('input', () => { error.textContent = ''; input.removeAttribute('aria-invalid'); });
			const refuse = message => { error.textContent = message; input.setAttribute('aria-invalid', 'true'); };
			return { input, refuse, node: el(doc, 'div', { className: 'pack-maker-field' }, [el(doc, 'label', { className: 'settings-row-name', for: id, text: label }), input, error]) };
		}

		function contents() {
			const pack = state.pack;
			const bundle = opts.bundle?.bundle;
			const own = pack ? view.WorkbenchPackWizard.documents(pack) : {};
			const carried = pack?.carried || {};
			const enabled = part => pack?.modules?.[part] !== false;
			const profile = bundle ? bundle.profileLayers?.length : enabled('profile') && (own.profile || carried.profileLayers?.length);
			const report = profile || (bundle ? bundle.reportKits?.length : enabled('report') && (pack.reportKit.own || carried.reportKits?.length));
			const template = bundle ? bundle.wordTemplate : enabled('report') && pack.wordTemplate;
			const checks = bundle ? bundle.questionPacks?.length : enabled('questions') && (own.questionPack || carried.questionPacks?.length);
			const style = bundle ? bundle.aiStyles?.length : enabled('style') && (own.style || carried.aiStyles?.length);
			const ai = bundle ? bundle.aiOrganisation : !pack.aiLeftOut && carried.aiOrganisation;
			const licence = bundle ? bundle.licence : pack.licence;
			const lines = [
				report ? words.contentReport : '',
				template ? words.contentTemplate(template.name || template.filename) : '',
				checks ? words.contentChecks : '',
				style ? words.contentStyle : '',
				ai ? words.contentAi : '',
				licence ? words.contentLicence(licence) : '',
			].filter(Boolean).map(text => el(doc, 'li', { text }));
			let choice = null;
			if (state.optionalTemplate) {
				const tick = el(doc, 'input', { type: 'checkbox' });
				tick.checked = state.includeTemplate;
				tick.addEventListener('change', () => { state.includeTemplate = tick.checked; });
				choice = el(doc, 'label', { className: 'checkbox-label' }, [
					tick, el(doc, 'span', { text: words.includeTemplate(state.optionalTemplate.name) }),
				]);
			}
			return lines.length || choice ? el(doc, 'div', { className: 'pack-maker-contents' }, [
				el(doc, 'p', { className: 'settings-row-name', text: words.contents }),
				lines.length ? el(doc, 'ul', {}, lines) : null,
				choice,
			]) : null;
		}

		function showDetails() {
			const wizard = view.WorkbenchPackWizard;
			const profile = state.pack.profile || {};
			// The name a setup kept on this device has when nobody named it.
			const given = state.pack.name === 'Local setup' ? '' : state.pack.name;
			const name = field('pack-maker-name', words.packName, given || profile.statementOrganisationName || '', words.packNameExample);
			const website = field('pack-maker-website', words.website, state.pack.publisher || websiteOf(profile.statementEmail || opts.contact), words.websiteExample);
			if (!initialDetails) initialDetails = [name.input.value, website.input.value];
			const backFromDetails = () => back(name.input.value !== initialDetails[0] || website.input.value !== initialDetails[1] || state.includeTemplate);
			const next = () => once(async () => {
				state.pack = wizard.withPack(state.pack, { name: name.input.value, publisher: websiteOf(website.input.value) });
				const faults = wizard.checkStep(wizard.withOutputMode(state.pack, 'sign').state, 'start');
				const nameFault = faults.find(entry => entry.field === 'name');
				const siteFault = faults.find(entry => entry.field === 'publisher');
				if (nameFault) name.refuse(nameFault.code === 'too-long' ? words.nameTooLong(nameFault.max) : words.nameMissing);
				if (siteFault) website.refuse(words.websiteWrong);
				if (nameFault || siteFault) { (nameFault ? name : website).input.focus(); return; }
				const built = await build();
				if (!built.ok) { fail(built.message); return; }
				showKey(false);
			});
			step('details', words.heading, [
				name.node,
				website.node,
				contents(),
				state.templateMissing ? say(words.templateMissing) : null,
			], actions(button(words.back, backFromDetails, 'secondary', 'back'), button(words.next, next, 'primary', 'next')));
		}

		function showKey(lost) {
			// A pack made elsewhere and a next revision have no details step.
			const before = lost ? showChooseKey : opts.bundle ? back : showDetails;
			step('key', words.keyHeading, [
				say(words.keyText),
				lost ? say(words.keyLost) : null,
				lost || opts.bundle ? contents() : null,
			], actions(
				button(words.back, before, 'secondary', 'back'),
				lost ? null : button(words.useKey, showChooseKey, 'secondary', 'use-key'),
				button(words.saveKey, () => once(saveKey), 'primary', 'save-key'),
			), 'privateKey');
		}

		/* Makes a key and has it saved before anything is signed with it.
		   Where the browser can say whether the file was written, the key is
		   used only once it was; elsewhere the download has to have started. */
		async function saveKey() {
			fail('');
			if (!subtle) { fail(COPY.unsupported); return; }
			const created = await TeamBundle.createSigningKey(subtle, publisher());
			if (!created.ok) { fail(COPY.unsupported); return; }
			const text = `${JSON.stringify(created.signingKey, null, '\t')}\n`;
			const fileName = COPY.signingKeyFileName(publisher());
			let handle = null;
			try {
				if (typeof view.showSaveFilePicker === 'function') {
					handle = await view.showSaveFilePicker({ id: 'fettle-pack-key', suggestedName: fileName, types: [{ accept: { [JSON_MEDIA_TYPE]: ['.json'] } }] });
					const folder = typeof host.packFolderHandle === 'function' ? await host.packFolderHandle() : null;
					if (folder && typeof folder.resolve === 'function' && await folder.resolve(handle) !== null) {
						fail(words.keyInFolder);
						return;
					}
					const stream = await handle.createWritable();
					try {
						await stream.write(text);
						await stream.close();
					} catch (error) {
						try { await stream.abort(); } catch (failed) { /* the first error is the one to report */ }
						throw error;
					}
				} else {
					download(view, fileName, text);
				}
			} catch (error) {
				if (!(error && error.name === 'AbortError')) fail(words.keyNotSaved);
				return;
			}
			return useKey(text, handle);
		}

		function showChooseKey() {
			const input = el(doc, 'input', { type: 'file', accept: JSON_ACCEPT, className: 'is-hidden', tabindex: '-1', 'aria-label': words.chooseFile, 'data-input': 'signing-key' });
			const take = (file, handle) => once(async () => {
				if (!file) return;
				fail('');
				const read = await readChosenJson(file);
				if (!read.ok) { fail(read.message); return; }
				return useKey(read.bytes, handle);
			});
			input.addEventListener('change', () => {
				const file = input.files && input.files[0];
				input.value = '';
				take(file, null);
			});
			const choose = async () => {
				if (typeof view.showOpenFilePicker !== 'function') { input.click(); return; }
				let handle;
				let file;
				try {
					[handle] = await view.showOpenFilePicker({ id: 'fettle-pack-key', types: [{ accept: { [JSON_MEDIA_TYPE]: ['.json'] } }] });
					file = await handle.getFile();
				} catch (error) {
					if (!(error && error.name === 'AbortError')) fail(handle ? COPY.unreadableJson(handle.name) : COPY.unreadableFile);
					return;
				}
				await take(file, handle);
			};
			const drop = el(doc, 'div', { className: 'pack-maker-drop' }, [say(words.dropKey), button(words.chooseFile, choose, 'primary', 'choose-key'), input]);
			drop.addEventListener('dragover', event => { event.preventDefault(); drop.classList.add('is-over'); });
			drop.addEventListener('dragleave', () => drop.classList.remove('is-over'));
			drop.addEventListener('drop', event => {
				event.preventDefault();
				drop.classList.remove('is-over');
				const file = event.dataTransfer.files[0];
				const item = event.dataTransfer.items && event.dataTransfer.items[0];
				// The handle has to be asked for while the drop is being handled.
				const asked = item && typeof item.getAsFileSystemHandle === 'function' ? item.getAsFileSystemHandle() : Promise.resolve(null);
				asked.then(handle => take(file, handle), () => take(file, null));
			});
			step('choose-key', words.chooseHeading, [
				state.revising ? contents() : null,
				drop,
				state.templateMissing && state.revising ? say(words.templateMissing) : null,
			], actions(
				button(words.back, state.revising ? back : () => showKey(false), 'secondary', 'back'),
				button(words.lost, () => showKey(true), 'secondary', 'lost'),
			), 'privateKey');
		}

		// Signs with the private key and keeps only what may be shared.
		async function useKey(keyText, keyHandle) {
			if (!subtle) { fail(COPY.unsupported); return; }
			const { ok, publisher: keyPublisher, keyId, raw } = await TeamBundle.readSigningKey(subtle, keyText);
			if (!ok) { fail(COPY.notSigningKey); return; }
			if (keyPublisher !== publisher()) { fail(COPY.keyForOtherPublisher(keyPublisher, publisher())); return; }
			const built = await build();
			if (!built.ok) { fail(built.message); return; }
			const signed = await signPackFile(view, subtle, built.bytes, keyText);
			keyText = null;
			if (!signed.ok) { fail(signFailureMessage(signed)); return; }
			const keyFile = TeamBundle.keyFileForSigningKey({ publisher: keyPublisher, keyId, publicKey: TeamBundle.encodeBase64(raw) }, new Date().toISOString().slice(0, 10));
			state.signed = {
				text: signed.text,
				revision: signed.bundle.revision,
				code: await Trust.checkCodeFor(subtle, raw),
				fileName: COPY.signedFileName(fileStem(signed.bundle.name), signed.bundle.revision),
				keyFileText: `${JSON.stringify(keyFile, null, '\t')}\n`,
				keyHandle: keyHandle || null,
			};
			await showFolder();
		}

		async function showFolder() {
			const folderApi = view.WorkbenchPackFolder;
			const canSave = !!folderApi && folderApi.supported(view);
			const kept = canSave && typeof host.packFolderHandle === 'function' ? await host.packFolderHandle() : null;
			const remembered = kept && typeof kept.getFileHandle === 'function' ? kept : null;
			const choose = () => once(async () => {
				let handle;
				try {
					handle = await view.showDirectoryPicker({ id: 'fettle-packs', mode: 'readwrite' });
				} catch (error) {
					if (!(error && error.name === 'AbortError')) fail(COPY.folderPickerFailed);
					return;
				}
				await saveInto(handle);
			});
			step('folder', words.folderHeading, [], actions(
				button(words.saveHere, saveHere, canSave ? 'secondary' : 'primary', 'save-here'),
				canSave ? button(words.chooseFolder, choose, remembered ? 'secondary' : 'primary', 'choose-folder') : null,
				remembered ? button(words.saveIn(remembered.name), () => once(() => saveInto(remembered)), 'primary', 'save-remembered') : null,
			));
			// Where the browser still allows writing there, a next revision
			// needs no press of its own.
			if (!state.revising || !remembered) return;
			let allowed = false;
			try { allowed = await remembered.queryPermission({ mode: 'readwrite' }) === 'granted'; } catch (error) { allowed = false; }
			if (allowed) await saveInto(remembered);
		}

		async function saveInto(handle) {
			fail('');
			const signed = state.signed;
			const saved = await view.WorkbenchPackFolder.savePack(handle, {
				subtle,
				publisher: publisher(),
				revision: signed.revision,
				fileName: signed.fileName,
				text: signed.text,
				keyFileText: signed.keyFileText,
				keyHandle: signed.keyHandle,
			});
			if (!saved.ok) {
				fail({
					'key-in-folder': words.keyInFolder,
					'newer-in-folder': words.newerInFolder(saved.revision),
					'other-publisher': words.otherPublisher(saved.publisher),
					'key-revoked': words.keyRevoked,
					'key-file-unreadable': words.keyFileUnreadable,
					'key-id-in-use': words.keyIdInUse,
					'pack-name-taken': words.packNameTaken(signed.fileName),
					'pack-file-unreadable': words.packFileUnreadable(signed.fileName),
					'folder-incomplete': words.folderIncomplete,
					'files-changed': words.filesChanged,
					'not-allowed': words.notAllowed,
				}[saved.code] || words.notWritten);
				return;
			}
			let remembered = false;
			if (typeof host.setPackFolderHandle === 'function') {
				try { remembered = await host.setPackFolderHandle(handle) === true; } catch (error) { remembered = false; }
			}
			showSaved([words.savedIn(packName(), signed.revision, handle.name), remembered ? '' : COPY.folderNotRemembered], words.messageFolder(handle.name), handle.name);
		}

		function saveHere() {
			const signed = state.signed;
			download(view, signed.fileName, signed.text);
			download(view, TeamBundle.KEY_FILE_NAME, signed.keyFileText);
			showSaved([COPY.signed(signed.fileName), words.savedHere], words.messageFiles(signed.fileName, TeamBundle.KEY_FILE_NAME), '');
		}

		function showSaved(lines, how, folderName) {
			const signed = state.signed;
			state.signed = null;
			const message = el(doc, 'textarea', { id: 'pack-maker-message', className: 'text-input', rows: 4, readonly: true });
			message.value = `${how}\n${words.messageCode(Trust.grouped(signed.code))}`;
			const status = el(doc, 'p', { className: 'status-line', role: 'status' });
			const done = () => {
				if (typeof opts.onDone === 'function') opts.onDone({ publisher: publisher(), name: packName(), revision: signed.revision, folder: folderName });
			};
			step('saved', words.savedHeading, [
				...lines.filter(Boolean).map(say),
				Trust.withInfo(el(doc, 'label', { className: 'settings-row-name', for: message.id, text: words.message }), 'pack-maker-check-code-note', 'code'),
				message,
				status,
			], actions(
				button(words.copyMessage, () => copyFrom(view, message, status), 'primary', 'copy'),
				button(words.done, done, 'secondary', 'done'),
			));
		}

		const stop = message => {
			step('details', words.heading, [], actions(button(words.back, back, 'secondary', 'back')));
			fail(message);
		};
		async function start() {
			if (opts.bundle) { showKey(false); return; }
			const made = await makerState(host, setup);
			if (!made.ok) { stop(COPY.buildRefused(joinErrors(made.errors))); return; }
			state.pack = made.state;
			state.templateMissing = made.templateMissing;
			state.revising = made.state.source === 'in-use';
			if (!state.pack.wordTemplate && state.pack.modules?.report !== false) {
				const own = state.revising && state.pack.templateName
					? await packTemplate(storedProvenance(sessionArea(view)), host.templateStore) : null;
				const added = own ? withStoredTemplate(view.WorkbenchPackWizard, state.pack, own) : null;
				if (added?.ok) {
					state.pack = added.state;
					state.templateMissing = false;
				} else state.optionalTemplate = await storedTemplate(host);
			}
			if (state.revising) showChooseKey(); else showDetails();
		}
		Promise.resolve().then(start).catch(() => stop(COPY.packNotReadable));
		return root;
	}

	/* Builds the page and returns it. `host` is { window, openModal,
	   closeModal, closeSettings, confirm, templateStore, persistenceSuspended,
	   refuseWhilePractising, refuseRemoveWhilePractising, hostSuppliesDocuments, hostSuppliesAi,
	   flushPendingStateSave, reloadDeliberately,
	   queueSessionMessage, fettleVersion, returnFocus, aiKeyNeeded,
	   openPackEditor, openReportSetup, openFile }.
	   `openPackEditor(opener)` opens the question pack editor over this
	   page, returning focus to `opener` when it closes.
	   `openReportSetup(opener)` opens Report setup, where a first pack's
	   report format is made.
	   `aiKeyNeeded(document)` says whether the key held here cannot be sent
	   to the service an organisation AI settings document names.
	   `hostSuppliesAi()` says whether the page sets its own organisation AI
	   settings, which then win over a pack's.
	   `packFolderHandle()` resolves to the folder handle the person chose,
	   or nothing; `setPackFolderHandle(handle)` keeps one and
	   `clearPackFolderHandle()` forgets it, each resolving true once done
	   and false when the browser would not. `packFolderMark(mark)` is told
	   what the folder check found, as markOf gives it, so the host can mark
	   its Settings controls.
	   `closeSettings()` closes the Settings window. The page looks in the
	   organisation's folder each time it hears settings-page-shown, so
	   building the page reads nothing. */
	function settingsPage(host) {
		const options = host || {};
		const view = options.window;
		const doc = view.document;
		const storage = sessionArea(view);
		const keep = localArea(view);
		const state = { busy: false };

		const inForce = storedProvenance(storage);
		const installed = installedPack(storage);
		const folderApi = packFolderModule(options);
		const folder = { handle: null, ready: false, result: null };
		const hostSupplies = !!(options.hostSuppliesDocuments?.() || options.hostSuppliesAi?.());
		const withTeam = () => Trust.withTeam(keep, { packInUse: !!inForce, folder: !!folder.handle, hostSupplies });

		const button = (act, label, kind, attrs) => el(doc, 'button', Object.assign({ type: 'button', className: `btn btn-${kind || 'secondary'}`, 'data-act': act, text: label }, attrs));
		const row = (name, controls, under) => el(doc, 'div', { className: 'settings-row' }, [
			el(doc, 'div', { className: 'settings-row-text' }, [typeof name === 'string' ? el(doc, 'span', { className: 'settings-row-name', text: name }) : name, under]),
			el(doc, 'div', { className: 'settings-row-control' }, controls),
		]);
		const term = (id, kind, text) => Trust.withInfo(el(doc, 'span', { className: 'settings-row-name', text }), id, kind);

		/* ---- Who the person audits with ---- */
		const choice = el(doc, 'select', { id: 'team-working-with', 'aria-describedby': inForce ? 'team-working-with-off' : null }, [
			el(doc, 'option', { value: 'alone', disabled: !!inForce, text: COPY.alone }),
			el(doc, 'option', { value: 'team', text: COPY.team }),
		]);
		const choiceCard = el(doc, 'section', { className: 'settings-card' }, [el(doc, 'div', { className: 'settings-card-rows' }, [
			row(el(doc, 'label', { className: 'settings-row-name', for: choice.id, text: COPY.workingWith }), [choice],
				inForce ? Trust.withInfo(el(doc, 'p', { className: 'field-hint', id: 'team-working-with-off', text: COPY.aloneOff }), 'team-working-with-note', 'locked') : null),
		])]);

		/* ---- The pack ---- */
		const line = el(doc, 'p', { className: 'team-pack-line', text: inForce ? COPY.inUse(inForce.record.revision, false) : '' });
		// Only the pack this browser keeps can be removed here; the team
		// gate's pack lasts as long as its tab.
		const removeButton = button('remove', COPY.remove, 'secondary', { hidden: !(inForce && inForce.kept) });
		// The banner takes focus after a refused pack from the folder, whose
		// retry button is not the control the person last used.
		const loadFailure = el(doc, 'div', { className: 'banner is-fail team-pack-failure', role: 'alert', tabindex: '-1', hidden: true }, [el(doc, 'div', { className: 'banner-body' }, [el(doc, 'p')])]);
		loadFailure.insertAdjacentHTML('afterbegin', WorkbenchUtils.icon('fail'));
		const loadStatus = el(doc, 'p', { className: 'team-pack-status', role: 'status', 'aria-live': 'polite' });
		// Where a folder can be chosen, that is the page's one primary
		// control and opening a file is the secondary route.
		const loadButton = button('load', COPY.load, folderApi || inForce ? 'secondary' : 'primary');
		const folderTop = el(doc, 'div', { className: 'pack-top has-rule', role: 'group', hidden: true });
		const folderControls = el(doc, 'span', { className: 'team-pack-folder-controls' });
		const folderName = () => (folder.handle && typeof folder.handle.name === 'string' ? folder.handle.name : '');
		const folderLabel = el(doc, 'p', { className: 'field-hint team-pack-folder-name' });

		const rows = inForce
			? [
				row(inForce.name, [removeButton], line),
				folderApi ? row(term('team-pack-folder-note', 'folder', COPY.folderRow), [folderControls], folderLabel) : null,
				row(term('team-pack-revision-note', 'revision', COPY.changePack), [button('make-next', COPY.makeNext), loadButton]),
			]
			: [
				row(folderApi ? term('team-pack-folder-note', 'folder', COPY.usePack) : COPY.usePack, [folderApi ? folderControls : null, loadButton], folderApi ? folderLabel : null),
				row(COPY.makeOne, [button('make', COPY.make)], el(doc, 'p', { className: 'field-hint', text: COPY.makeHint })),
			];
		const packCard = el(doc, 'section', { className: 'settings-card pack-card' }, [
			el(doc, 'div', { className: 'settings-card-head' }, [Trust.withInfo(el(doc, 'h4', { text: COPY.packHeading }), 'team-pack-organisation-note', 'organisation')]),
			loadFailure,
			loadStatus,
			folderTop,
			el(doc, 'div', { className: 'settings-card-rows' }, rows),
		]);

		/* ---- More pack tools ---- */
		const toolStatus = el(doc, 'p', { className: 'status-line', role: 'status' });
		const note = el(doc, 'textarea', { className: 'text-input', rows: 5, readonly: true, hidden: true, 'aria-label': COPY.webRow });
		const tools = el(doc, 'details', { className: 'team-pack-build', id: 'team-pack-tools' }, [
			el(doc, 'summary', { text: COPY.toolsSummary }),
			el(doc, 'div', { className: 'settings-card-rows' }, [
				// The question pack editor opens over this page, so closing it
				// comes back here. It is offered only where the host can open it.
				typeof options.openPackEditor === 'function' ? row(term('team-pack-question-note', 'question', COPY.editorRow), [button('pack-editor', COPY.openEditor, 'secondary', { id: 'pack-editor-btn' })]) : null,
				row(term('team-pack-sign-note', 'signature', COPY.signRow), [button('sign', COPY.sign)]),
				row(COPY.aiRow, [button('team-ai', COPY.aiOpen)]),
				row(term('team-pack-web-note', 'web', COPY.webRow), [button('web-note', COPY.webCopy)]),
			]),
			note,
			toolStatus,
		]);

		const teamArea = el(doc, 'div', { className: 'team-pack-team' }, [packCard, tools]);
		// Making a pack and the AI settings take the page's place while open.
		const flow = el(doc, 'div', { className: 'team-pack-flow', hidden: true });
		const overlay = el(doc, 'div', { className: PAGE_CLASS }, [choiceCard, teamArea, flow]);

		function renderChoice() {
			const team = withTeam();
			choice.value = team ? 'team' : 'alone';
			teamArea.hidden = !team || !flow.hidden;
		}

		function openFlow(node) {
			flow.replaceChildren(node);
			flow.hidden = false;
			teamArea.hidden = true;
			choiceCard.hidden = true;
			const heading = node.querySelector('[tabindex="-1"]');
			if (heading) heading.focus();
		}
		function closeFlow(act) {
			flow.replaceChildren();
			flow.hidden = true;
			choiceCard.hidden = false;
			renderChoice();
			const opener = overlay.querySelector(`[data-act="${act}"]`);
			if (opener) opener.focus();
		}

		function showFailure(message) {
			loadStatus.textContent = '';
			loadFailure.querySelector('p').innerHTML = FettlePicker.bannerTextHTML(message);
			loadFailure.hidden = !message;
		}
		function showStatus(message) {
			loadFailure.hidden = true;
			loadFailure.querySelector('p').textContent = '';
			loadStatus.textContent = message;
		}
		let touched = false;
		let imports = 0;
		const loadFail = message => { imports += 1; showFailure(message); };

		function close() {
			if (typeof options.closeSettings === 'function') options.closeSettings();
		}


		// Removing the pack also forgets the folder: left in place, the
		// folder would offer the removed pack again at the next start. That
		// side effect is why a stored folder gets a confirmation first; the
		// stored handle is read here when the card has not finished opening
		// it, so the decision never waits on the page's timing.
		async function remove() {
			if (state.busy) return;
			state.busy = true;
			let stored = folder.handle;
			if (!folder.ready && typeof options.packFolderHandle === 'function') stored = await options.packFolderHandle();
			state.busy = false;
			if (stored && typeof options.confirm === 'function') {
				const agreed = await options.confirm({
					heading: COPY.removeHeading(inForce ? inForce.name : ''),
					message: COPY.removeMessage(typeof stored.name === 'string' ? stored.name : ''),
					confirmLabel: COPY.remove,
					cancelLabel: COPY.keepPack,
					initialAction: 'cancel',
				});
				if (agreed !== true) { removeButton.focus(); return; }
			}
			state.busy = true;
			const outcome = await removeKeptPack(storage, keep, options.templateStore || null);
			state.busy = false;
			if (!outcome.ok) {
				loadFail(COPY.notRemoved);
				removeButton.focus();
				return;
			}
			let forgotten = false;
			if (typeof options.clearPackFolderHandle === 'function') {
				// The pack is already removed, so a failure here only adds a sentence.
				try { forgotten = await options.clearPackFolderHandle() === true; } catch (error) { forgotten = false; }
			}
			if (typeof options.packFolderMark === 'function') options.packFolderMark(null);
			const message = [COPY.removed(outcome.name)];
			if (outcome.templateRemoved) message.push(COPY.removedTemplate);
			if (stored && !forgotten) message.push(COPY.folderNotForgotten);
			if (typeof options.queueSessionMessage === 'function') options.queueSessionMessage(message.join(' '));
			if (typeof options.flushPendingStateSave === 'function') options.flushPendingStateSave();
			close();
			if (typeof options.reloadDeliberately === 'function') options.reloadDeliberately();
		}

		/* ---- Making a pack, signing one and the AI settings ---- */
		function openMaker(setup, act, bundle) {
			openFlow(makePack(setup, {
				host: options,
				bundle,
				onBack: () => closeFlow(act),
				// The maker may have put a pack in the folder.
				onDone: () => {
					closeFlow(act);
					if (folderApi) openFolder();
				},
			}));
		}

		async function make(act) {
			if (state.busy) return;
			state.busy = true;
			const setup = act === 'make-next' ? (await nextRevision(options)).state : await firstPack(options);
			state.busy = false;
			if (setup) openMaker(setup, act);
			else if (act === 'make-next') loadFail(COPY.packNotReadable);
			else if (typeof options.openReportSetup === 'function') options.openReportSetup(overlay.querySelector('[data-act="make"]'));
			else showStatus(COPY.makeNeedsReport);
		}


		async function openTeamAi(given) {
			const pack = inForce ? (await nextRevision(options)).state : await firstPack(options);
			const base = pack || view.WorkbenchPackWizard.fromBlank();
			const carried = base.carried || {};
			openFlow(view.WorkbenchTeamAi.form({
				window: view,
				document: given || carried.aiOrganisation || null,
				pack: { name: base.name, publisher: base.publisher },
				download: (fileName, text, type) => Generate.downloadDocument(view, text, fileName, type),
				onCancel: () => closeFlow('team-ai'),
				onAdd: ai => openMaker(Object.assign({}, base, { aiLeftOut: false, carried: Object.assign({}, carried, { aiOrganisation: ai }) }), 'team-ai'),
			}));
		}

		async function copyWebNote() {
			note.value = COPY.webNote(TeamBundle.keyFileUrl(inForce ? inForce.record.publisher : COPY.webNoteExample));
			note.hidden = false;
			await copyFrom(view, note, toolStatus);
		}

		/* ---- The shared folder ----
		   The folder's name and everything read from its files are unverified
		   text, so each is set with textContent or an element's text. */
		const sentenceContext = opening => ({ name: folderName(), installed, opening });

		function focusFolder(selector) {
			if (!overlay.closest('dialog')?.contains(doc.activeElement)) return;
			const target = teamArea.hidden ? null : packCard.querySelector(selector);
			if (target) target.focus();
		}
		const PRIMARY_FOLDER_CONTROL = '[data-act="apply"], [data-act="allow"], [data-act="choose-folder"]';

		function renderFolder() {
			const result = folder.result;
			folderTop.textContent = '';
			const offering = !!result && result.state === 'offer';
			const asking = !!result && result.state === 'needs-permission';
			folderTop.hidden = !(offering || asking);
			if (offering || asking) {
				folderTop.setAttribute('aria-labelledby', 'team-pack-folder-text');
				folderTop.appendChild(el(doc, 'div', { className: 'pack-row' }, [
					el(doc, 'p', { className: 'pack-row-text', id: 'team-pack-folder-text', text: offering ? COPY.folderOfferText(result.offer.replaces) : COPY.folderPermissionText(folderName()) }),
					button(offering ? 'apply' : 'allow', offering ? COPY.folderApply(result.offer.revision) : COPY.folderAllow, 'primary'),
				]));
			}
			folderControls.textContent = '';
			if (!folder.ready) return;
			folderLabel.textContent = folderName();
			if (inForce) line.textContent = COPY.inUse(inForce.record.revision, !!result && (offering || result.state === 'current'));
			if (!folder.handle) {
				folderControls.appendChild(button('choose-folder', COPY.folderChoose, 'primary'));
				return;
			}
			folderControls.appendChild(button('check', COPY.folderCheck));
			folderControls.appendChild(button('change-folder', COPY.folderChange));
		}

		// Draws a check's result and tells the host, whose Settings controls
		// carry the mark for an offer or a permission request. With no message
		// given, what the page last said stays.
		function showResult(result, message) {
			folder.result = result;
			renderFolder();
			renderChoice();
			if (typeof options.packFolderMark === 'function') options.packFolderMark(withTeam() ? markOf(result) : null);
			if (message !== undefined) showStatus(message);
		}

		async function checkFolder() {
			try {
				return await folderApi.check(folder.handle, installed);
			} catch (error) {
				return { state: 'unreadable', code: 'unreadable' };
			}
		}

		async function openFolder() {
			// A slow folder can answer after an import has been refused, and
			// must not wipe the reason or move the focus.
			const before = imports;
			const handle = await options.packFolderHandle();
			if (handle && typeof handle.queryPermission === 'function') {
				folder.handle = handle;
				folder.ready = true;
				const result = await checkFolder();
				showResult(result, imports === before ? folderSentence(result, sentenceContext(true)) : undefined);
			} else {
				folder.ready = true;
				showResult(null, imports === before ? '' : undefined);
			}
			// Focus moves to the card's action only while the person has not
			// yet moved it themselves.
			if (!touched && imports === before) focusFolder(PRIMARY_FOLDER_CONTROL);
		}

		// A page kept open behind another Settings page looks in the folder
		// again when it is shown.
		async function refreshFolder() {
			if (!folder.ready || !folder.handle || state.busy) return;
			const before = imports;
			const result = await checkFolder();
			showResult(result, imports === before ? folderSentence(result, sentenceContext(true)) : undefined);
		}

		async function chooseFolder() {
			if (state.busy) return;
			if (options.refuseTeamChangeWhilePractising?.()) { close(); return; }
			let handle;
			try {
				handle = await view.showDirectoryPicker({ id: 'fettle-packs', mode: 'read' });
			} catch (error) {
				// A cancelled picker is the person's choice, not a failure.
				if (error && error.name === 'AbortError') return;
				showStatus(COPY.folderPickerFailed);
				return;
			}
			state.busy = true;
			let remembered = false;
			try { remembered = await options.setPackFolderHandle(handle) === true; } catch (error) { remembered = false; }
			folder.handle = handle;
			folder.ready = true;
			const result = await checkFolder();
			state.busy = false;
			const said = [COPY.folderSet(folderName()), folderSentence(result, sentenceContext(false))];
			if (!remembered) said.push(COPY.folderNotRemembered);
			showResult(result, said.filter(Boolean).join(' '));
			if (!folderTop.hidden) focusFolder(PRIMARY_FOLDER_CONTROL);
			else focusFolder('[data-act="change-folder"]');
		}

		async function checkNow() {
			if (state.busy || !folder.handle) return;
			state.busy = true;
			if (await folderApi.permission(folder.handle) !== 'granted') await folderApi.request(folder.handle);
			const result = await checkFolder();
			state.busy = false;
			showResult(result, folderSentence(result, sentenceContext(false)));
			focusFolder('[data-act="check"]');
		}

		async function allowAccess() {
			if (state.busy || !folder.handle) return;
			state.busy = true;
			const granted = await folderApi.request(folder.handle) === 'granted';
			if (!granted) {
				state.busy = false;
				showStatus(COPY.folderRefused);
				focusFolder('[data-act="allow"]');
				return;
			}
			const result = await checkFolder();
			state.busy = false;
			showResult(result, folderSentence(result, sentenceContext(false)));
			focusFolder(result.state === 'offer' ? '[data-act="apply"]' : '[data-act="check"]');
		}

		function applyOffer(opener) {
			if (state.busy || !folder.result || folder.result.state !== 'offer') return;
			const blocked = loadBlocked(options);
			if (blocked === 'practising') { close(); return; }
			if (blocked === 'host-supplies') { loadFail(COPY.hostSupplies); return; }
			options.openFile?.(opener, { handle: folder.handle, offer: folder.result.offer });
		}

		choice.addEventListener('change', () => {
			if (options.refuseTeamChangeWhilePractising?.()) { renderChoice(); close(); return; }
			const kept = Trust.setWorkingWith(keep, choice.value);
			renderChoice();
			if (kept) options.workingWithChanged?.();
			if (typeof options.packFolderMark === 'function') options.packFolderMark(withTeam() ? markOf(folder.result) : null);
			const settings = view.WorkbenchSettings;
			if (settings && typeof settings.saved === 'function') { settings.saved(kept); settings.refreshList(); }
		});

		overlay.addEventListener('click', event => {
			const pressed = event.target.closest('[data-act]');
			if (!pressed || flow.contains(pressed)) return;
			const act = pressed.getAttribute('data-act');
			if (act === 'pack-editor') options.openPackEditor(pressed);
			else if (act === 'load') {
				const blocked = loadBlocked(options);
				if (blocked === 'practising') { close(); return; }
				if (blocked === 'host-supplies') { loadFail(COPY.hostSupplies); return; }
				options.openFile?.(pressed);
			}
			else if (act === 'remove') {
				if (typeof options.refuseRemoveWhilePractising === 'function' && options.refuseRemoveWhilePractising()) { close(); return; }
				remove();
			}
			else if (act === 'apply') applyOffer(pressed);
			else if (act === 'allow') allowAccess();
			else if (act === 'check') checkNow();
			else if (act === 'choose-folder' || act === 'change-folder') chooseFolder();
			else if (act === 'make' || act === 'make-next') make(act);
			else if (act === 'sign') options.openFile?.(pressed);
			else if (act === 'team-ai') openTeamAi(null);
			else if (act === 'web-note') copyWebNote();
		});

		overlay.addEventListener('team-file', async ({ detail }) => {
			if (detail.ai) { await openTeamAi(detail.ai); return; }
			const read = TeamBundle.readBundleBytes(detail.bundle);
			const content = read.ok ? await checkContent(view, read.bundle, null) : read;
			if (!content.ok) {
				tools.open = true;
				toolStatus.textContent = signFailureMessage(content);
				return;
			}
			openMaker(null, 'sign', { bytes: read.bytes, bundle: read.bundle });
		});

		renderChoice();
		if (folderApi) {
			['pointerdown', 'keydown'].forEach(type => overlay.addEventListener(type, () => { touched = true; }, true));
			let looked = false;
			overlay.addEventListener('settings-page-shown', () => {
				if (looked) refreshFolder();
				else openFolder();
				looked = true;
			});
		}
		return overlay;
	}

	return Object.freeze({
		PROVENANCE_KEY,
		markWords,
		packFolderMarkAtStart,
		SEED_KEYS,
		COPY,
		buildFailureMessage,
		buildPackFile,
		checkContent,
		download,
		downloadJson,
		fileStem,
		joinErrors,
		loadBlocked,
		loadFailureMessage,
		loadForHost,
		loadFromFolder,
		loadedMessage,
		makePack,
		loadSignedPack,
		seedSession,
		sessionArea,
		settingsPage,
		signFailureMessage,
		signPackFile,
		storedProvenance,
		subtleOf,
	});
}));
