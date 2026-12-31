/* Keep the Workbench usable when the browser blocks site storage.
   With site data blocked, every read of localStorage or sessionStorage
   throws, and the many reads made while the page loads would stop it
   before anything renders. Each area that throws is replaced, for this
   page only, by one held in memory, so the Workbench works for the visit
   and the save status can say that nothing is kept once the page closes.
   Loaded before every script that reads storage. */
(function (root) {
	'use strict';

	function memoryStorage() {
		const entries = new Map();
		return {
			get length() { return entries.size; },
			key(index) { return Array.from(entries.keys())[index] ?? null; },
			getItem(key) { return entries.has(String(key)) ? entries.get(String(key)) : null; },
			setItem(key, value) { entries.set(String(key), String(value)); },
			removeItem(key) { entries.delete(String(key)); },
			clear() { entries.clear(); },
		};
	}

	function blocked(name) {
		try {
			const area = root[name];
			if (!area) return true;
			area.getItem('fettle-storage-probe');
			return false;
		} catch (error) {
			return true;
		}
	}

	const replaced = [];
	['localStorage', 'sessionStorage'].forEach(name => {
		if (!blocked(name)) return;
		try {
			Object.defineProperty(root, name, { configurable: true, enumerable: true, value: memoryStorage() });
			replaced.push(name);
		} catch (error) {
			/* A browser that refuses the replacement keeps its own behaviour. */
		}
	});

	root.FettleStorageFallback = Object.freeze({
		localStorageBlocked: replaced.includes('localStorage'),
		sessionStorageBlocked: replaced.includes('sessionStorage'),
	});
})(typeof window !== 'undefined' ? window : globalThis);
