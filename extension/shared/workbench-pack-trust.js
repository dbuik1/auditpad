/* Auditpad Workbench – which publishing keys this browser trusts for an
   organisation pack, and the check code a person compares.

   The publisher's website is asked first. A missing key file blocks a
   publisher whose keys this browser has seen on its website. When the file
   cannot be read, a previously confirmed key needs the auditor's approval
   and a new key needs its check code compared. Only the publisher's site
   can withdraw a confirmed key or restore a withdrawn key. Withdrawal
   applies to the full public key and survives a change of confirmed key.

   The keys kept here belong to this browser. They never go in a setup file
   or a pack.

   UMD: browser global `WorkbenchPackTrust`, module in Node
   (tests/js/smoke_pack_trust.js). The scripts it uses may load after it, so
   each is looked up when it is needed. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(() => require('./workbench-team-bundle.js'), () => require('./picker-markup.js'));
	} else {
		root.WorkbenchPackTrust = factory(() => root.WorkbenchTeamBundle, () => root.FettlePicker);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (teamBundle, pickerMarkup) {
	'use strict';

	const KEYS_STORE = 'a11yPackKeys';
	// Set when saved keys could not be read. No publisher name is empty.
	const KEYS_LOST = '';
	const WORKING_WITH_STORE = 'a11yWorkingWith';
	const CODE = /^[0-9a-f]{24}$/;

	const COPY = Object.freeze({
		pack: (name, revision) => `${name}, revision ${revision}`,
		saysFrom: publisher => `It says it is from ${publisher}.`,
		codeLabel: 'Check code',
		signatureLabel: 'Auditpad pack signature',
		publisherKeyLabel: 'Publisher’s key file',
		question: 'Is this the check code in your message?',
		yes: 'Yes, use this Auditpad pack',
		no: 'No',
		refusedHeading: 'This Auditpad pack was not used',
		refused: 'Nothing has changed. Ask the person who sent the message for the right code.',
		differentHeading: 'This Auditpad pack has a different key',
		different: 'This Auditpad pack was signed with a different key from the one you use now. Ask the person who looks after the pack before you go on.',
		differentRefused: 'This Auditpad pack was signed with a different key, so it was not used. Ask the person who looks after the pack. If they changed the key, remove the pack you use now, then import this one.',
		keep: 'Keep the Auditpad pack I have',
		doNotUse: 'Do not use this Auditpad pack',
		checkNew: 'Check the new code',
		keptHeading: 'This Auditpad pack was not used',
		kept: 'Nothing has changed.',
		replacePublisher: (publisher, previous) => `Use the Auditpad pack from ${publisher} in place of the pack from ${previous}?`,
		warningHeading: 'Could not check this Auditpad pack’s key',
		siteUnreadable: () => 'Auditpad could not read the key file on its website, so this key may have been withdrawn.',
		doNotUseUnverified: 'Do not use',
		keysUnreadable: publisher => `Auditpad could not read the key file on ${publisher}’s website or the keys saved in this browser, so it can’t tell whether this key has been withdrawn.`,
		siteLastListed: date => `The website last listed it on ${date}.`,
		siteNeverListed: 'Auditpad has never found this key in the website’s key file.',
		siteDateUnknown: 'Auditpad has no record of when the website last listed this key.',
		usePack: 'Use this Auditpad pack',
	});

	const NOTES = Object.freeze({
		organisation: ['an Auditpad pack', 'An Auditpad pack lets your team share audit questions, report wording and settings. Open one your team gives you.'],
		question: ['an Auditpad question pack', 'A question pack changes the checks used in an audit. Use one when your team has its own checks or wording.'],
		signature: ['signing an Auditpad pack', 'Signing adds a mark that Auditpad uses to check who signed the Auditpad pack and whether it has changed. Sign it before sharing.'],
		code: ['the check code', 'This code helps you check who sent the Auditpad pack. Compare it with a message from someone you know before you use the pack.'],
		keyId: ['the key ID', 'The key ID helps you check who signed the Auditpad pack. Compare it with the ID your organisation gives you.'],
		privateKey: ['the Auditpad pack key', 'This private file lets you sign new versions of the Auditpad pack. Keep it somewhere only the people who sign the pack can open it.'],
		publisherKey: ['the publisher’s key file', 'Auditpad uses this file to check who signed the Auditpad pack and whether it has changed. Share it alongside the pack.'],
		locked: ['settings set by an Auditpad pack', 'The Auditpad pack controls this setting for your team. To change it, use a revised pack or remove the one in use.'],
		verified: ['checking an Auditpad pack’s signature', 'Auditpad checks the signature against a file from the organisation’s website or one you choose. Ask the organisation if you are unsure who sent it.'],
		folder: ['the shared Auditpad pack folder', 'Choose the folder where your team saves its Auditpad pack. Auditpad can look there for newer versions.'],
		revision: ['Auditpad pack revisions', 'A revision is a new version of the same Auditpad pack. Make one when your team needs to change its questions or settings.'],
		web: ['the web team note', 'Send this note to whoever runs your website. It tells them where to put the file Auditpad uses to check who signed the Auditpad pack.'],
		passphrase: ['the Auditpad pack’s passphrase page', 'Some Auditpad packs open on a page that asks for a passphrase. Ask the team that shared the pack for the page and passphrase.'],
	});

	function infoParts(id, term) {
		const [name, text] = NOTES[term];
		const picker = pickerMarkup();
		return { button: picker.infoButtonHTML(id, `About ${name}`), note: picker.infoNoteHTML(id, text) };
	}

	function infoHTML(id, term, anchorHTML) {
		const { button, note } = infoParts(id, term);
		return `<div class="format-row">${anchorHTML}${button}</div>${note}`;
	}

	function withInfo(anchor, id, term) {
		const doc = anchor.ownerDocument;
		const markup = infoParts(id, term);
		const button = node(doc, 'span');
		button.innerHTML = markup.button;
		const note = node(doc, 'div');
		note.innerHTML = markup.note;
		return node(doc, 'div', {}, [node(doc, 'div', { class: 'format-row' }, [anchor, button]), note]);
	}

	/* ---- Working alone or with a team ---- */

	function readText(storage, key) {
		try { return storage ? storage.getItem(key) : null; } catch (error) { return null; }
	}

	// What the person chose: 'alone', 'team', or '' before they have.
	function workingWith(storage) {
		const value = readText(storage, WORKING_WITH_STORE);
		return value === 'alone' || value === 'team' ? value : '';
	}

	// Resolves to whether the browser kept the choice.
	function setWorkingWith(storage, value) {
		if (value !== 'alone' && value !== 'team') return false;
		try { storage.setItem(WORKING_WITH_STORE, value); } catch (error) { return false; }
		return true;
	}

	/* Whether team features show. `signs` is { packInUse, folder,
	   hostSupplies }: before the person has chosen, any of them means a
	   team, and a pack in use means one whatever was chosen. */
	function withTeam(storage, signs) {
		const seen = signs || {};
		if (seen.packInUse) return true;
		const chosen = workingWith(storage);
		return chosen ? chosen === 'team' : !!(seen.folder || seen.hostSupplies);
	}

	/* ---- The keys this browser has confirmed ---- */

	function isObject(value) {
		return !!value && typeof value === 'object' && !Array.isArray(value);
	}

	function readKeys(storage) {
		let raw;
		try {
			raw = storage?.getItem(KEYS_STORE);
		} catch (error) {
			return null;
		}
		try {
			const value = JSON.parse(raw || 'null');
			if (isObject(value)) return value;
			if (value === null) return {};
		} catch (error) { /* Text that is not JSON is lost too. */ }
		return { [KEYS_LOST]: true };
	}

	function fullKey(value) {
		const raw = teamBundle().decodeBase64(value);
		return raw?.length === 32 ? teamBundle().encodeBase64(raw) : null;
	}

	function listedDate(value) {
		if (value === '') return '';
		if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
		const parsed = new Date(value);
		return Number.isNaN(parsed.valueOf()) || parsed.toISOString().slice(0, 10) !== value ? null : value;
	}

	function readPublisher(storage, publisher) {
		const keys = readKeys(storage);
		const entry = keys && Object.prototype.hasOwnProperty.call(keys, publisher) ? keys[publisher] : undefined;
		const saved = isObject(entry) ? entry : {};
		const publicKey = fullKey(saved.publicKey);
		const confirmed = typeof saved.confirmed === 'string' ? saved.confirmed : '';
		const lastListed = listedDate(saved.lastListed);
		const list = Array.isArray(saved.withdrawnKeys) ? saved.withdrawnKeys.map(fullKey) : [];
		const withdrawnKeys = [...new Set(list.filter(Boolean))];
		const previous = Array.isArray(saved.previousKeys) ? saved.previousKeys.map(fullKey) : [];
		const previousKeys = [...new Set(previous.filter(key => key && key !== publicKey))];
		const legacy = saved.siteSeen === undefined && saved.lastListed === undefined && saved.withdrawnKeys === undefined;
		const withdrawalUnknown = !keys || saved.withdrawalUnknown === true
			|| (!legacy && (!Array.isArray(saved.withdrawnKeys) || list.includes(null)))
			|| (saved.previousKeys !== undefined && (!Array.isArray(saved.previousKeys) || previous.includes(null)));
		const siteSeen = !keys || (entry !== undefined
			&& (saved.siteSeen !== false || (lastListed === null && saved.lastListed !== null) || !!lastListed || withdrawnKeys.length > 0 || withdrawalUnknown));
		const unreadable = entry === undefined ? !!keys?.[KEYS_LOST] : !isObject(entry) || (!!saved.publicKey && !publicKey);
		const token = !keys ? '' : unreadable && entry === undefined ? 'unreadable' : (JSON.stringify(entry) ?? 'undefined');
		return { token, publicKey, confirmed, siteSeen, lastListed, withdrawnKeys, withdrawalUnknown, unreadable,
			...(previousKeys.length ? { previousKeys } : {}) };
	}

	function confirmedKey(storage, publisher) {
		const { token, withdrawalUnknown, unreadable, ...entry } = readPublisher(storage, publisher);
		return entry.publicKey ? entry : null;
	}

	function writePublisher(storage, publisher, expected, entry) {
		const keys = readKeys(storage);
		if (!keys || readPublisher(storage, publisher).token !== expected) return false;
		if (JSON.stringify(entry) === expected) return true;
		try {
			storage.setItem(KEYS_STORE, JSON.stringify({ ...keys, [publisher]: entry }));
		} catch (error) {
			return false;
		}
		return true;
	}

	function writeHistory(storage, publisher, state, changes) {
		const { token, withdrawalUnknown, unreadable, ...entry } = state;
		if (withdrawalUnknown) entry.withdrawalUnknown = true;
		return writePublisher(storage, publisher, token, { ...entry, ...changes });
	}

	/* `held` is the record as it was before the website was asked. If another
	   tab has changed the record since, this answer may be the older one, so
	   it can add a withdrawal but not clear one or move the date. Returns
	   false when a withdrawal could not be saved. */
	function observeWebsite(storage, publisher, held, keys, date) {
		const current = new Set(keys.filter(entry => entry.status === 'current').map(entry => teamBundle().encodeBase64(entry.raw)));
		const state = readPublisher(storage, publisher);
		const changed = state.token !== held.token;
		const withdrawn = new Set(state.withdrawnKeys.filter(key => changed || !current.has(key)));
		for (const key of [held.publicKey, ...(held.previousKeys || [])]) {
			if (key && !current.has(key)) withdrawn.add(key);
		}
		const stillListed = !changed && current.has(state.publicKey);
		const saved = writeHistory(storage, publisher, state, {
			siteSeen: true,
			lastListed: stillListed ? date : state.lastListed,
			withdrawnKeys: [...withdrawn],
		});
		return saved || [...withdrawn].every(key => state.withdrawnKeys.includes(key));
	}

	/* Forget which keys were confirmed, as when a pack is taken out, but not
	   what each website said. Taking a pack out must not let a withdrawn key
	   back in. Returns false when that could not be saved. */
	function forgetConfirmed(storage) {
		const keys = readKeys(storage);
		if (!keys) return false;
		if (keys[KEYS_LOST]) return true;
		const kept = {};
		Object.keys(keys).forEach(publisher => {
			const { token, publicKey, unreadable, withdrawalUnknown, ...entry } = readPublisher(storage, publisher);
			if (unreadable) { kept[publisher] = keys[publisher]; return; }
			if (!entry.siteSeen && !withdrawalUnknown) return;
			kept[publisher] = { ...entry, ...(publicKey ? { previousKeys: [...new Set([...(entry.previousKeys || []), publicKey])] } : {}), publicKey: null, confirmed: '', lastListed: null, ...(withdrawalUnknown ? { withdrawalUnknown } : {}) };
		});
		try { storage.setItem(KEYS_STORE, JSON.stringify(kept)); } catch (error) { return false; }
		return true;
	}

	async function signedWithWithdrawnKey(subtle, read, withdrawnKeys) {
		const { ALGORITHM, decodeBase64, keyIdFor } = teamBundle();
		for (const key of withdrawnKeys) {
			const raw = decodeBase64(key);
			try {
				if (await keyIdFor(subtle, raw) !== read.envelope.keyId) continue;
				const imported = await subtle.importKey('raw', raw, { name: ALGORITHM }, false, ['verify']);
				if (await subtle.verify({ name: ALGORITHM }, imported, read.signature, read.bytes)) return true;
			} catch (error) {
				continue;
			}
		}
		return false;
	}

	async function checkCodeFor(subtle, rawPublicKey) {
		return (await teamBundle().sha256Hex(subtle, rawPublicKey)).slice(0, 24);
	}

	/* ---- The key choice ---- */

	/* Ask the publisher's website, and say how it answered. `outcome` is
	   openSignedPack's. `answer` is 'file' when the site gave a key file,
	   'none' when it has none, 'unreachable' when nothing came back, and
	   'refused' for any other reply, which does not show that the site has
	   no key file. */
	async function askWebsite(value, options) {
		let status = 0;
		let text = null;
		const fetcher = options.fetch;
		const watched = typeof fetcher !== 'function' ? null : async (url, init) => {
			const response = await fetcher(url, init);
			status = response && Number.isInteger(response.status) ? response.status : 0;
			return {
				ok: status >= 200 && status < 300 && !!response.ok,
				text: async () => { text = await response.text(); return text; },
			};
		};
		const outcome = await teamBundle().openSignedPack(value, Object.assign({}, options, { keyFile: null, fetch: watched }));
		const answer = text !== null ? 'file'
			: !status ? 'unreachable'
				: status === 404 || status === 410 ? 'none' : 'refused';
		return { outcome, answer, keyFile: text };
	}

	// The outcomes that say a key file is the wrong one, rather than that
	// the pack must not be used.
	const WRONG_KEY_FILE = Object.freeze(['key-file-invalid', 'key-file-other-publisher', 'key-not-listed', 'chosen-key-mismatch']);

	/* Check a pack against the key file beside it, or, where that is missing
	   or is the wrong one, against the key this browser confirmed for its
	   publisher. A key file that lists the key as revoked is final. */
	async function openWithSuppliedKey(value, options, envelope, held, unreachable) {
		let outcome = unreachable;
		if (options.keyFile !== undefined && options.keyFile !== null && options.keyFile !== '') {
			outcome = await teamBundle().openSignedPack(value, options);
			if (outcome.ok || !WRONG_KEY_FILE.includes(outcome.code)) return { outcome, keyFile: options.keyFile };
		}
		if (held) {
			const keyId = await teamBundle().keyIdFor(options.subtle, teamBundle().decodeBase64(held.publicKey));
			if (keyId === envelope.keyId) {
				const keyFile = teamBundle().keyFileForSigningKey({ publisher: envelope.publisher, keyId, publicKey: held.publicKey }, held.confirmed || '1970-01-01');
				const again = await teamBundle().openSignedPack(value, Object.assign({}, options, { keyFile }));
				if (again.ok || !WRONG_KEY_FILE.includes(again.code)) return { outcome: again, keyFile };
			}
		}
		return { outcome, keyFile: options.keyFile };
	}

	/* Open a signed pack and settle whether its key may be used. `options`
	   are those of WorkbenchTeamBundle.openSignedPack, where `keyFile` is the
	   one found beside the pack or chosen by the person, plus:
	     storage      where the confirmed keys are kept
	     inUse        the provenance record of the pack in use, or null
	     rejectKeyChange  refuse a different key even if the person agrees
	     withKeys     (task) => runs `task` where a change it makes to `storage`
	                  is kept before anything is asked, for a storage that is a
	                  copy. Resolves to what `task` returned
	     check        (opened) => a refusal or null before the key question
	     confirmCode  answers the check code or unverified-key warning
	   With no `confirmCode` a pack that needs a question is refused. The
	   website can update key history before a pack is accepted.
	   The result's `remember()` confirms the key when the pack is kept. */
	async function open(value, options) {
		const opts = options || {};
		if (!opts.subtle) return { ok: false, code: 'unsupported' };
		const read = teamBundle().readEnvelope(value);
		if (!read.ok) return read;
		const { publisher, keyId } = read.envelope;
		const held = readPublisher(opts.storage, publisher);
		const inUse = opts.inUse?.publisher === publisher ? opts.inUse : null;
		const wasOnSite = state => state.siteSeen || (!!inUse && !inUse.keyRoute);

		const site = await askWebsite(value, opts);
		let outcome = site.outcome;
		let keyFile = site.keyFile;
		const siteUnreadable = site.answer === 'none' || site.answer === 'unreachable';
		let keys = null;
		const websiteRefusal = (code, url) => ({ ok: false, code, publisher, keyId, keyRoute: 'publisher', url });
		const fallbackRefusal = state => {
			if (site.answer === 'none' && wasOnSite(state)) return websiteRefusal('key-file-missing', site.outcome.url);
			if (state.withdrawalUnknown) return websiteRefusal('key-history-unreadable');
			return null;
		};
		if (site.answer === 'file') {
			keys = await teamBundle().readKeyFile(opts.subtle, keyFile);
			if (keys.ok && keys.publisher === publisher) {
				const time = outcome.provenance?.importedAt || (typeof opts.now === 'function' ? opts.now() : new Date()).toISOString();
				const withKeys = opts.withKeys || (task => task());
				if (!await withKeys(() => observeWebsite(opts.storage, publisher, held, keys.keys, time.slice(0, 10)))) {
					return outcome.ok ? websiteRefusal('withdrawal-not-saved') : { ...outcome, withdrawalNotSaved: true };
				}
			}
		}
		if (site.answer === 'refused') return Object.assign({}, outcome, { keyRoute: 'publisher' });
		if (siteUnreadable && outcome.code === 'key-file-unreachable') {
			const current = readPublisher(opts.storage, publisher);
			const refused = fallbackRefusal(current);
			if (refused) return refused;
			({ outcome, keyFile } = await openWithSuppliedKey(value, opts, read.envelope, current.publicKey ? current : null, outcome));
			if (!outcome.ok && await signedWithWithdrawnKey(opts.subtle, read, readPublisher(opts.storage, publisher).withdrawnKeys)) {
				return websiteRefusal('key-withdrawn');
			}
		}
		if (!outcome.ok) return outcome;

		keys = keys || await teamBundle().readKeyFile(opts.subtle, keyFile);
		const used = keys.ok ? keys.keys.find(entry => entry.keyId === keyId) : null;
		if (!used) return { ok: false, code: 'key-not-listed', publisher, keyId, keyRoute: outcome.keyRoute };
		const publicKey = teamBundle().encodeBase64(used.raw);
		if (readPublisher(opts.storage, publisher).withdrawnKeys.includes(publicKey)) return websiteRefusal('key-withdrawn');

		if (typeof opts.check === 'function') {
			const refused = await opts.check(outcome);
			if (refused) return refused;
		}

		let reviewed;
		const keyIsCurrent = () => readPublisher(opts.storage, publisher).token === reviewed?.token;
		async function confirmCurrentKey() {
			while (!keyIsCurrent()) {
				const current = readPublisher(opts.storage, publisher);
				if (current.withdrawnKeys.includes(publicKey)) return websiteRefusal('key-withdrawn');
				const refused = siteUnreadable ? fallbackRefusal(current) : null;
				if (refused) return refused;
				const known = current.publicKey === publicKey;
				const different = current.publicKey ? !known : !!inUse && (opts.rejectKeyChange || outcome.keyRoute === 'chosen') && inUse.keyId !== keyId;
				const details = { publisher, name: outcome.bundle.name, revision: outcome.bundle.revision, different, inUse: !!opts.inUse, siteUnreadable, keysUnreadable: siteUnreadable && current.unreadable };
				if (different && opts.rejectKeyChange) {
					if (typeof opts.confirmCode === 'function') await opts.confirmCode(details);
					return { ok: false, code: 'different-key', publisher, name: details.name, revision: details.revision };
				}
				let declined;
				if (known && siteUnreadable) {
					details.question = 'unverified-key';
					details.lastListed = current.lastListed;
					declined = 'unverified-key-declined';
				} else if (different || (!known && outcome.keyRoute === 'chosen') || reviewed) {
					const code = await checkCodeFor(opts.subtle, used.raw);
					if (different && current.publicKey && await checkCodeFor(opts.subtle, teamBundle().decodeBase64(current.publicKey)) === code) {
						return { ok: false, code: 'same-code-other-key', publisher, keyId };
					}
					details.question = 'check-code';
					details.code = code;
					declined = different ? 'different-key' : 'code-declined';
				}
				if (declined) {
					const agreed = typeof opts.confirmCode === 'function' && await opts.confirmCode(details) === true;
					if (!agreed) return { ok: false, code: declined, publisher, name: details.name, revision: details.revision };
				}
				reviewed = current;
			}
			return null;
		}
		const refused = await confirmCurrentKey();
		return refused || Object.assign({}, outcome, {
			publicKey, keyIsCurrent, confirmCurrentKey,
			remember() {
				const date = outcome.provenance.importedAt.slice(0, 10);
				const same = reviewed.publicKey === publicKey;
				const siteSeen = wasOnSite(reviewed);
				const lastListed = same ? reviewed.lastListed : siteSeen || reviewed.unreadable ? null : '';
				const previousKeys = new Set(reviewed.previousKeys);
				if (!same && reviewed.publicKey) previousKeys.add(reviewed.publicKey);
				previousKeys.delete(publicKey);
				return writeHistory(opts.storage, publisher, reviewed, {
					publicKey, confirmed: same ? reviewed.confirmed : date,
					siteSeen: site.answer === 'file' || siteSeen,
					lastListed: site.answer === 'file' ? date : lastListed,
					previousKeys: previousKeys.size ? [...previousKeys] : undefined,
				});
			},
		});
	}

	/* ---- The cards ---- */

	// All 24 characters in groups of four, or '' for anything else, so part
	// of a code is never shown as if it were the whole.
	function grouped(code) {
		return CODE.test(String(code || '')) ? String(code).match(/.{4}/g).join(' ') : '';
	}

	function node(doc, tag, attrs, children) {
		const made = doc.createElement(tag);
		Object.entries(attrs || {}).forEach(([name, value]) => {
			if (name === 'text') made.textContent = value;
			else made.setAttribute(name, value);
		});
		(children || []).forEach(child => made.appendChild(child));
		return made;
	}

	function drawCard(card, heading, lines, buttons, info) {
		const doc = card.ownerDocument;
		const title = node(doc, 'h4', { class: 'pack-trust-heading', tabindex: '-1', text: heading });
		card.replaceChildren(title, ...lines);
		if (info) {
			const mark = info.querySelector('.format-note-btn');
			const note = info.querySelector('.format-note');
			const text = lines[0];
			if (text && mark && note) {
				text.append(' ', mark);
				text.after(note);
			} else card.appendChild(info);
		}
		if (buttons.length) {
			card.appendChild(node(doc, 'div', { class: 'pack-trust-actions' }, buttons.map(([label, act, kind, press]) => {
				const button = node(doc, 'button', { type: 'button', class: `btn btn-${kind}`, 'data-trust': act, text: label });
				button.addEventListener('click', press);
				return button;
			})));
		}
		return title;
	}

	const line = (doc, text) => node(doc, 'p', { text });

	/* The card that shows a pack's check code and asks whether it matches.
	   Returns its element. The first answer counts and no other is taken.
	   `name` and `revision` are shown when given. Everything shown comes from
	   a file nobody has vouched for, so it is only ever set as text. */
	function checkCodeCard({ publisher, code, onYes, onNo, siteUnreadable, keysUnreadable, name = '', revision = 0, document: given } = {}) {
		const shown = grouped(code);
		if (!shown) throw new Error('checkCodeCard needs the full 24-character check code');
		const doc = given || document;
		const card = node(doc, 'section', { class: 'pack-trust-card' });
		const packLine = name && revision ? [line(doc, COPY.pack(name, revision))] : [];
		let answered = false;
		const answer = (then, after) => () => {
			if (answered) return;
			answered = true;
			if (typeof then === 'function' && then() === false) return;
			after();
		};
		const accept = kind => [COPY.yes, 'yes', kind, answer(onYes, () => {
			card.querySelectorAll('button').forEach(button => button.setAttribute('aria-disabled', 'true'));
		})];
		const decline = (label, kind) => [label, 'no', kind, answer(onNo, () => {
			drawCard(card, COPY.refusedHeading, [...packLine.map(entry => entry.cloneNode(true)), line(doc, COPY.refused)], []).focus();
		})];
		drawCard(card, COPY.question, [
			node(doc, 'p', { class: 'pack-trust-code' }, [
				node(doc, 'span', { class: 'visually-hidden', text: `${COPY.codeLabel}: ` }),
				node(doc, 'code', { text: shown }),
			]),
			...packLine,
			line(doc, COPY.saysFrom(publisher)),
			...(keysUnreadable ? [line(doc, COPY.keysUnreadable(publisher))] : siteUnreadable ? [line(doc, COPY.siteUnreadable())] : []),
		], [
			...(keysUnreadable ? [decline(COPY.doNotUse, 'primary'), accept('secondary')] : [accept('primary'), decline(COPY.no, 'secondary')]),
		], withInfo(node(doc, 'span', { text: COPY.codeLabel }), 'pack-trust-code-note', 'code'));
		return card;
	}

	const longDate = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

	function unverifiedKeyCard({ publisher, name, revision, lastListed, onYes, onNo, document: doc }) {
		const card = node(doc, 'section', { class: 'pack-trust-card' });
		const listed = lastListed ? COPY.siteLastListed(longDate.format(new Date(lastListed)))
			: lastListed === '' ? COPY.siteNeverListed : COPY.siteDateUnknown;
		drawCard(card, COPY.warningHeading, [
			line(doc, COPY.pack(name, revision)),
			line(doc, COPY.saysFrom(publisher)),
			line(doc, COPY.siteUnreadable()),
			line(doc, listed),
		], [
			[COPY.doNotUseUnverified, 'no', 'primary', () => {
				if (!onNo()) return;
				drawCard(card, COPY.keptHeading, [line(doc, COPY.kept)], []).focus();
			}],
			[COPY.usePack, 'yes', 'secondary', () => {
				if (!onYes()) return;
				card.querySelectorAll('button').forEach(button => button.setAttribute('aria-disabled', 'true'));
			}],
		], withInfo(node(doc, 'span', { text: COPY.signatureLabel }), 'pack-trust-unverified-note', 'verified'));
		return card;
	}

	// The card for a pack signed with a key other than the one confirmed.
	function differentKeyCard({ onKeep, onCheck, inUse = true, document: given } = {}) {
		const doc = given || document;
		const card = node(doc, 'section', { class: 'pack-trust-card' });
		const buttons = [
			[inUse ? COPY.keep : COPY.doNotUse, 'keep', 'primary', () => {
				if (onKeep() === false) return;
				drawCard(card, COPY.keptHeading, [line(doc, COPY.kept)], []).focus();
			}],
		];
		if (onCheck) buttons.push([COPY.checkNew, 'check-new', 'secondary', onCheck]);
		drawCard(card, COPY.differentHeading, [line(doc, onCheck ? COPY.different : COPY.differentRefused)], buttons,
			withInfo(node(doc, 'span', { text: COPY.publisherKeyLabel }), 'pack-trust-other-key-note', 'publisherKey'));
		return card;
	}

	/* A `confirmCode` for `open` that asks inside `container`, putting focus
	   on each card's heading. A second question answers the first with no. */
	function askIn(container, { signal, rejectKeyChange } = {}) {
		let settle = null;
		const ask = details => new Promise(resolve => {
			if (signal?.aborted) { resolve(false); return; }
			if (settle) settle(false);
			const doc = container.ownerDocument;
			const show = card => {
				if (settle !== finish) return;
				container.replaceChildren(card);
				card.querySelector('.pack-trust-heading').focus();
			};
			const finish = value => {
				if (settle !== finish) return false;
				settle = null;
				signal?.removeEventListener('abort', cancel);
				resolve(value);
				return true;
			};
			const cancel = () => finish(false);
			settle = finish;
			signal?.addEventListener('abort', cancel, { once: true });
			const cardDetails = {
				...details,
				document: doc,
				onYes: () => finish(true),
				onNo: () => finish(false),
			};
			if (details.question === 'unverified-key') { show(unverifiedKeyCard(cardDetails)); return; }
			const askCode = () => {
				if (settle === finish) show(checkCodeCard(cardDetails));
			};
			if (!details.different) { askCode(); return; }
			show(differentKeyCard({ document: doc, inUse: details.inUse, onKeep: cancel, onCheck: rejectKeyChange ? null : askCode }));
		});
		ask.decline = () => { settle?.(false); };
		return ask;
	}

	return Object.freeze({
		infoHTML, withInfo,
		COPY,
		KEYS_STORE,
		WORKING_WITH_STORE,
		askIn,
		checkCodeCard,
		checkCodeFor,
		confirmedKey,
		differentKeyCard,
		forgetConfirmed,
		grouped,
		open,
		setWorkingWith,
		withTeam,
		workingWith,
	});
}));
