/* Auditpad – keyboard chords, shared by the Workbench and the Scanner.
   How a key binding is written, read from text and from a key press, shown
   and announced, and which chords belong to typing or to the browser. The
   Scanner's keyboard-bindings.js and the Workbench's workbench-keyboard.js
   build their own actions and checks on it, so both products parse,
   compare and refuse chords the same way.
   A chord is stored with its modifiers first, always in the order Ctrl,
   Alt, Shift, and one key last: a letter, a digit, a full stop or Enter. On macOS a
   stored Ctrl is pressed, shown and announced as Command.
   Pure logic – no browser APIs are called here – so Node smoke tests can
   drive it directly. The Scanner carries a byte-identical copy under
   extension/shared/ (tools/sync-mirrors.js).
   Loadable in the browser (global `FettleChords`) and in Node. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory();
	} else {
		root.FettleChords = factory();
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
	'use strict';

	/* A chord read from text: the stored form, the browser's
	   ("Ctrl+Shift+Y", "Command+Shift+Y") and macOS's symbols ("⇧⌘Y"), or an
	   object of modifier flags and a key. Null when the text is not one
	   modifier set and one key a binding can take. */
	const MODIFIER_NAMES = {
		ctrl: 'ctrl', control: 'ctrl', macctrl: 'ctrl', '⌃': 'ctrl',
		alt: 'alt', option: 'alt', '⌥': 'alt',
		shift: 'shift', '⇧': 'shift',
		command: 'meta', cmd: 'meta', meta: 'meta', '⌘': 'meta',
	};

	function bindableKey(text) {
		const key = String(text || '').trim();
		if (/^[a-z]$/i.test(key)) return key.toUpperCase();
		if (/^[0-9]$/.test(key)) return key;
		if (key === '.') return key;
		if (/^enter$/i.test(key)) return 'Enter';
		return '';
	}

	function parseChord(text) {
		if (text && typeof text === 'object') {
			const key = bindableKey(text.key);
			return key ? { ctrl: !!text.ctrl, alt: !!text.alt, shift: !!text.shift, meta: !!text.meta, key } : null;
		}
		const parts = String(text || '').replace(/([⌃⌥⇧⌘])/g, '$1+').split('+').map(part => part.trim()).filter(Boolean);
		if (!parts.length) return null;
		const chord = { ctrl: false, alt: false, shift: false, meta: false, key: '' };
		for (let i = 0; i < parts.length; i += 1) {
			const modifier = MODIFIER_NAMES[parts[i].toLowerCase()];
			if (i < parts.length - 1) {
				if (!modifier) return null;
				chord[modifier] = true;
			} else {
				chord.key = bindableKey(parts[i]);
			}
		}
		return chord.key ? chord : null;
	}

	function chordText(chord, names) {
		const parsed = parseChord(chord);
		if (!parsed) return '';
		const n = names || {};
		return []
			.concat(parsed.ctrl ? [n.ctrl || 'Ctrl'] : [], parsed.alt ? ['Alt'] : [], parsed.shift ? ['Shift'] : [], parsed.meta ? [n.meta || 'Meta'] : [], [parsed.key])
			.join('+');
	}

	// The stored and compared form, which is also how a chord is shown.
	function normaliseChord(chord) {
		return chordText(chord);
	}

	// The form aria-keyshortcuts takes: ARIA names the Ctrl key "Control".
	function ariaChord(chord) {
		return chordText(chord, { ctrl: 'Control' });
	}

	// A binding that acts with no Ctrl, Alt or Command.
	function isSingleKey(chord) {
		const parsed = parseChord(chord);
		return !!parsed && !parsed.ctrl && !parsed.alt && !parsed.meta;
	}

	/* The chord a key press makes. A letter is read as typed, so a binding
	   follows the letters printed on the keyboard. A digit typed as a digit
	   ignores Shift, which some layouts need to type one. With a modifier
	   held the typed character can change (Shift+1 types "!", Option+E a
	   dead key on macOS), so the physical key is read instead. */
	function eventChord(event) {
		if (!event) return '';
		const mods = { ctrl: !!event.ctrlKey, alt: !!event.altKey, shift: !!event.shiftKey, meta: !!event.metaKey };
		const typed = String(event.key || '');
		let key = '';
		if (event.code === 'Period') key = '.';
		else if (typed === 'Enter') key = 'Enter';
		else if (/^[a-z]$/i.test(typed)) key = typed.toUpperCase();
		else if (/^[0-9]$/.test(typed)) { key = typed; mods.shift = false; }
		else if (mods.ctrl || mods.alt || mods.shift || mods.meta) {
			const code = String(event.code || '');
			const letter = /^Key([A-Z])$/.exec(code);
			const digit = /^(?:Digit|Numpad)([0-9])$/.exec(code);
			key = letter ? letter[1] : (digit ? digit[1] : '');
		}
		return key ? normaliseChord(Object.assign(mods, { key })) : '';
	}

	/* macOS puts the browser's Ctrl chords on Command, and Auditpad's keys
	   follow it: a stored Ctrl+K is pressed as Command+K there. The Control
	   key of a Mac then reads as the Meta a binding may not take. */
	function isMac(nav) {
		if (!nav) return false;
		const platform = (nav.userAgentData && nav.userAgentData.platform) || nav.platform || '';
		return /mac/i.test(String(platform));
	}

	function eventChordOnMac(event) {
		if (!event) return '';
		return eventChord(Object.assign({}, {
			key: event.key, code: event.code, altKey: event.altKey, shiftKey: event.shiftKey,
			ctrlKey: !!event.metaKey, metaKey: !!event.ctrlKey,
		}));
	}

	// The chord a key press makes, with Command read as a stored Ctrl on a Mac.
	function pressedChord(event, mac) {
		return mac ? eventChordOnMac(event) : eventChord(event);
	}

	// How a chord is shown: the stored form, or Cmd for Ctrl on a Mac.
	function chordLabel(chord, mac) {
		return mac ? chordText(chord, { ctrl: 'Cmd' }) : normaliseChord(chord);
	}

	// The aria-keyshortcuts value, naming the key a Mac presses.
	function ariaChordFor(chord, mac) {
		return mac ? chordText(chord, { ctrl: 'Meta' }) : ariaChord(chord);
	}

	/* Chords that belong to typing: a binding that took one would stop it
	   working in every text field the key is heard from. */
	const TEXT_EDITING = {
		'Ctrl+A': 'selects all text',
		'Ctrl+C': 'copies text',
		'Ctrl+V': 'pastes text',
		'Ctrl+X': 'cuts text',
		'Ctrl+Z': 'undoes typing',
		'Ctrl+Y': 'redoes typing',
		'Ctrl+Shift+Z': 'redoes typing',
		'Ctrl+Shift+V': 'pastes plain text',
		'Shift+Enter': 'starts a new line in report wording',
	};

	/* The browser's own chords, from Chrome's and Edge's published shortcuts
	   on Windows and Linux. A page can take some of them (BROWSER_FIXED
	   lists the ones it cannot); the Scanner's panel refuses all of them. */
	const BROWSER_RESERVED = {
		'Ctrl+D': 'bookmarks the page',
		'Ctrl+E': 'searches from the address bar',
		'Ctrl+F': 'finds text in the page',
		'Ctrl+G': 'finds the next match',
		'Ctrl+H': 'opens the history',
		'Ctrl+J': 'opens the downloads',
		'Ctrl+L': 'selects the address bar',
		'Ctrl+N': 'opens a new window',
		'Ctrl+O': 'opens a file',
		'Ctrl+P': 'prints the page',
		'Ctrl+R': 'reloads the page',
		'Ctrl+S': 'saves the page',
		'Ctrl+T': 'opens a new tab',
		'Ctrl+U': 'shows the page source',
		'Ctrl+W': 'closes the tab',
		'Ctrl+0': 'resets the zoom',
		'Ctrl+9': 'switches to the last tab',
		'Ctrl+Shift+A': 'searches your tabs',
		'Ctrl+Shift+B': 'shows or hides the bookmarks bar',
		'Ctrl+Shift+C': 'inspects an element',
		'Ctrl+Shift+D': 'bookmarks every tab',
		'Ctrl+Shift+G': 'finds the previous match',
		'Ctrl+Shift+I': 'opens the developer tools',
		'Ctrl+Shift+J': 'opens the developer console',
		'Ctrl+Shift+M': 'switches profile',
		'Ctrl+Shift+N': 'opens a private window',
		'Ctrl+Shift+O': 'opens the bookmarks manager',
		'Ctrl+Shift+Q': 'quits the browser',
		'Ctrl+Shift+R': 'reloads the page without its cache',
		'Ctrl+Shift+T': 'reopens the last closed tab',
		'Ctrl+Shift+U': 'reads the page aloud in Edge',
		'Ctrl+Shift+W': 'closes the window',
		'Alt+D': 'selects the address bar',
		'Alt+E': 'opens the browser menu',
		'Alt+F': 'opens the browser menu',
		'Alt+Shift+A': 'moves focus to a waiting browser dialog',
		'Alt+Shift+I': 'opens the browser’s feedback form',
		'Alt+Shift+T': 'moves focus to the browser toolbar',
	};
	['1', '2', '3', '4', '5', '6', '7', '8'].forEach(digit => {
		BROWSER_RESERVED[`Ctrl+${digit}`] = 'switches to a tab';
		BROWSER_RESERVED[`Alt+${digit}`] = 'switches to a tab on Linux';
	});

	/* Chords the browser or the system takes before any page sees them, in
	   the stored form, so a Ctrl here is Command on a Mac: the window and
	   tab chords no browser lets a page cancel, Firefox's own, and macOS's
	   quit, hide, minimise and screenshot keys. A binding on one of them
	   would never reach Auditpad on some browser it is used in. */
	const BROWSER_FIXED = {
		'Ctrl+N': 'opens a new window',
		'Ctrl+T': 'opens a new tab',
		'Ctrl+W': 'closes the tab',
		'Ctrl+Q': 'quits the browser on a Mac and in Firefox',
		'Ctrl+H': 'opens the history, and hides the browser on a Mac',
		'Ctrl+M': 'minimises the window on a Mac',
		'Ctrl+Shift+N': 'opens a private window',
		'Ctrl+Shift+P': 'opens a private window in Firefox',
		'Ctrl+Shift+Q': 'quits the browser',
		'Ctrl+Shift+T': 'reopens the last closed tab',
		'Ctrl+Shift+W': 'closes the window',
		'Ctrl+Shift+3': 'takes a screenshot on a Mac',
		'Ctrl+Shift+4': 'takes a screenshot on a Mac',
		'Ctrl+Shift+5': 'takes a screenshot on a Mac',
	};
	['1', '2', '3', '4', '5', '6', '7', '8', '9'].forEach(digit => {
		BROWSER_FIXED[`Ctrl+${digit}`] = 'switches to a tab';
	});

	/* The Scanner's page-wide chords: the manifest's suggested command keys,
	   which the browser takes on every tab while the Scanner is installed. */
	const DEFAULT_COMMANDS = [
		{ label: '', key: 'Ctrl+Shift+Y' },
		{ label: '', key: 'Ctrl+Shift+X' },
		{ label: '', key: 'Ctrl+Shift+E' },
		{ label: '', key: 'Ctrl+Shift+K' },
	];

	// Command chords compare with Command read as Ctrl: on macOS the
	// manifest's Ctrl is Command, and the browser reports it that way.
	function commandForm(chord) {
		const parsed = parseChord(chord);
		if (!parsed) return '';
		return normaliseChord(Object.assign(parsed, { ctrl: parsed.ctrl || parsed.meta, meta: false }));
	}

	return {
		bindableKey,
		parseChord,
		chordText,
		normaliseChord,
		ariaChord,
		isSingleKey,
		eventChord,
		isMac,
		eventChordOnMac,
		pressedChord,
		chordLabel,
		ariaChordFor,
		commandForm,
		TEXT_EDITING,
		BROWSER_RESERVED,
		BROWSER_FIXED,
		DEFAULT_COMMANDS,
	};
}));
