/* Auditpad AI model catalogue — the models a service offers, shared by both
   products.

   One module, mirrored byte-identically to extension/shared/ai-model-catalogue.js,
   so the Workbench and the Scanner keep one rule for which list is on offer
   for the address of a service and a key, when that list is asked for, how a request
   the auditor's typing has overtaken is ended, and what the status line under
   the model field reports.

   The module holds state for one page (the lists asked for while it is open)
   but touches no storage and no DOM, and carries no interface sentence. The
   status line is returned as a key and its values; each product renders it
   through its own copy owner. Everything that reaches outside comes in as an
   argument: the client factory, the timers and the abort controller, so every
   path runs in Node against a stub.

   Depends on fettle-ai.js, which loads first in both products.
*/
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(require('./fettle-ai.js'));
	} else {
		root.FettleAiModels = factory(root.FettleAi);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (FettleAi) {
	'use strict';

	// How long typing in the address or the key must pause before the new
	// pair is asked for its list.
	const DEBOUNCE_MS = 600;

	// The status keys the status line can take. An empty key means the line
	// says nothing.
	const STATUS_KEYS = Object.freeze(['', 'loading', 'failed', 'loaded', 'insecure']);

	// A listing that answered with no usable model is a failure of its own,
	// with no error from the client to name it.
	const EMPTY_LIST = 'empty-list';

	function cacheKey(baseUrl, apiKey) {
		return `${FettleAi.serviceKey(baseUrl)}\n${String(apiKey || '')}`;
	}

	// What a failed listing keeps of the client's error: the code, the wait a
	// rate limit asked for, and the service's own words, which the client has
	// already cut to one line and cleared of anything key-shaped.
	function failureOf(error) {
		const source = error && typeof error === 'object' ? error : { code: 'network' };
		return Object.freeze({
			code: String(source.code || 'network'),
			retryAfterMs: Number(source.retryAfterMs) > 0 ? Number(source.retryAfterMs) : 0,
			providerMessage: String(source.providerMessage || ''),
		});
	}

	function entry(status, models, error, discovered) {
		return Object.freeze({ status, models: models || [], error: error || null, discovered: Boolean(discovered) });
	}

	const NONE = entry('none', [], null, false);

	/* The rows one picker shows: the models for its use (only those that take
	   images, where the picker sends images and the list marks any), filtered
	   by what is typed, under a first row that follows another model where the
	   picker has one. Each row carries its position for the product to build
	   an id from. `chosenName` is empty where nothing is chosen and the picker
	   has no first row; the product names that state. */
	function pickerView(models, options) {
		const settings = options || {};
		const offered = FettleAi.modelsFor(models || [], settings.images === true);
		const query = String(settings.query || '').trim();
		const chosen = String(settings.chosen || '').trim();
		const emptyLabel = String(settings.emptyLabel || '');
		const view = FettleAi.modelPickerRows(offered, { query, chosen });
		const rows = view.rows.slice();
		if (emptyLabel) rows.unshift({ kind: 'empty', id: '', label: emptyLabel, note: '' });
		rows.forEach((row, index) => { row.index = index; });
		const match = offered.find(item => item.id === chosen) || null;
		const chosenName = chosen ? ((match && match.label) || chosen) : emptyLabel;
		return { query, chosen, rows, total: view.total, shown: view.shown, chosenName };
	}

	/* With nothing typed in the filter a picker shows what is chosen and folds
	   the other listed models behind one disclosure. A picker already behind a
	   disclosure, or one being filtered, shows every row outright. */
	function foldRows(view, folds) {
		const rest = folds && !view.query ? view.rows.filter(row => row.kind === 'model' && row.id !== view.chosen) : [];
		return { head: view.rows.filter(row => !rest.includes(row)), rest };
	}

	/* What a model control holds now, whichever form it is in, and whether
	   the auditor typed that name rather than chose it from the list. The
	   control is a text input while there is no list, and the picker's hidden
	   store, marked when its name was typed, while there is one. */
	function featureModelChoice(control) {
		if (!control) return { value: '', typed: false };
		const value = String(control.value || '').trim();
		if (control.type === 'hidden') return { value, typed: value !== '' && Boolean(control.dataset) && control.dataset.typed === 'true' };
		return { value, typed: value !== '' };
	}

	/* One page's catalogue. `createClient` builds a client with listModels;
	   the timer and abort functions default to the page's own. `onSettle`
	   hears each listing that settles as the one asked for, with the address
	   and key it answers, after the catalogue holds it. */
	function createCatalogue(options) {
		const settings = options || {};
		const createClient = settings.createClient || FettleAi.createClient;
		const setTimer = settings.setTimeout || ((run, ms) => setTimeout(run, ms));
		const clearTimer = settings.clearTimeout || (timer => clearTimeout(timer));
		const Controller = settings.AbortController || (typeof AbortController === 'function' ? AbortController : null);
		const debounceMs = typeof settings.debounceMs === 'number' ? settings.debounceMs : DEBOUNCE_MS;
		const onSettle = typeof settings.onSettle === 'function' ? settings.onSettle : () => {};
		// address and key -> entry
		const discovered = new Map();
		// The one listing request in flight, so a change of address or key ends it.
		let request = null;
		let timer = null;

		/* The list on offer for one address and key. A list the product holds
		   of its own (a configuration's, or one an imported file named) belongs
		   to the address it came with, and is offered for that address alone;
		   otherwise it is what the service gave for that pair. An address left
		   undefined is the own list's address. */
		function offered(source) {
			const from = source || {};
			const own = FettleAi.normaliseModels(Array.isArray(from.ownModels) ? from.ownModels : []);
			const ownService = FettleAi.serviceKey(from.ownService);
			const address = from.baseUrl === undefined ? ownService : FettleAi.serviceKey(from.baseUrl);
			if (own.length && address && address === ownService) return entry('ready', own, null, false);
			return discovered.get(cacheKey(address, from.apiKey)) || NONE;
		}

		// `listed` is the service's listing as models, or its ids alone.
		function record(baseUrl, apiKey, listed) {
			const models = FettleAi.normaliseModels(listed || []);
			const held = models.length ? entry('ready', models, null, true) : entry('failed', [], failureOf({ code: EMPTY_LIST }), true);
			discovered.set(cacheKey(baseUrl, apiKey), held);
			return held;
		}

		// A listing asked of any address or key but the pair given is ended,
		// so its answer cannot arrive as the list for what replaced it.
		function cancelStale(baseUrl, apiKey) {
			if (!request) return false;
			if (request.key === cacheKey(baseUrl, apiKey)) return false;
			const stale = request;
			request = null;
			discovered.delete(stale.key);
			try { if (stale.controller) stale.controller.abort(); } catch (error) { /* already settled */ }
			return true;
		}

		/* Asks the service which models the key may use, when no list is on
		   offer for the pair and the address and key are both there. Each pair
		   is asked once while the page is open; a pair whose listing failed is
		   asked again. The key goes to an https address, or to an http one on
		   this machine, and an address that is not yet whole is not asked at
		   all. True when a request has started, which shows as loading. */
		function discover(source) {
			const from = source || {};
			clearTimer(timer);
			cancelStale(from.baseUrl, from.apiKey);
			const baseUrl = String(from.baseUrl || '').trim();
			const apiKey = String(from.apiKey || '');
			const localNoKey = Boolean(from.localNoKey === true);
			const authOk = typeof FettleAi.hasServiceAuth === 'function'
				? FettleAi.hasServiceAuth(baseUrl, apiKey, { localNoKey })
				: Boolean(apiKey);
			if (!baseUrl || !authOk) return false;
			const known = offered(from).status;
			if (known === 'ready' || known === 'loading') return false;
			if (FettleAi.modelListAddress(baseUrl) !== 'ok') return false;
			const key = cacheKey(baseUrl, apiKey);
			const controller = Controller ? new Controller() : null;
			const mine = { key, controller };
			request = mine;
			discovered.set(key, entry('loading', [], null, true));
			const settle = listed => {
				if (request !== mine) return;
				request = null;
				let held;
				if (listed && listed.available) held = record(baseUrl, apiKey, listed.details || listed.models);
				else {
					held = entry('failed', [], failureOf(listed && listed.error), true);
					discovered.set(key, held);
				}
				onSettle(held, { baseUrl, apiKey });
			};
			let listing;
			try {
				listing = Promise.resolve(createClient({ baseUrl, apiKey, localNoKey }).listModels(controller ? controller.signal : undefined));
			} catch (error) {
				listing = Promise.reject(error);
			}
			listing.then(settle, () => settle(null));
			return true;
		}

		// The list follows the address and the key as they are typed: the new
		// pair is asked once typing has stopped. `run` is the product's own
		// redraw-then-discover step.
		function schedule(run) {
			clearTimer(timer);
			timer = setTimer(run, debounceMs);
		}

		/* What the status line says for one address and key, as a key and its
		   values: loading, failed with the failure, loaded with the count of a
		   list the service gave, insecure where the address is plain http to
		   another machine, or nothing. */
		function status(source) {
			const from = source || {};
			const held = offered(from);
			if (held.status === 'loading') return { key: 'loading', params: {} };
			if (held.status === 'failed') return { key: 'failed', params: { error: held.error } };
			if (held.status === 'ready') return held.discovered ? { key: 'loaded', params: { count: held.models.length } } : { key: '', params: {} };
			const address = from.baseUrl === undefined ? String(from.ownService || '') : String(from.baseUrl || '');
			if (address && from.apiKey && FettleAi.modelListAddress(address) === 'insecure') return { key: 'insecure', params: {} };
			return { key: '', params: {} };
		}

		return Object.freeze({ offered, record, cancelStale, discover, schedule, status });
	}

	return Object.freeze({
		DEBOUNCE_MS,
		STATUS_KEYS,
		EMPTY_LIST,
		cacheKey,
		pickerView,
		foldRows,
		featureModelChoice,
		createCatalogue,
	});
}));
