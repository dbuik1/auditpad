/* Auditpad Scanner — input purpose reading (WCAG 1.3.5).
   For each visible field that takes typed or chosen text, the words a person
   or a browser would go by – the label, the placeholder, the name and id
   attributes, the input type and the group the field sits in – are read for
   the kind of personal detail it asks for, and that purpose is compared with
   the field's autocomplete attribute. A field that looks like it asks for a
   personal detail is flagged when it has no autocomplete token, has "off" or
   "on", has a token browsers do not know, or has a token for another purpose.

   The tokens are the HTML autofill field names that WCAG 2.2's "Input
   Purposes for User Interface Components" lists. This module judges only the
   field name in the attribute; the full syntax of the value (section-,
   shipping and billing, contact kinds) is the scan's autocomplete-valid rule.

   The reading is evidence for the auditor: it never answers the check and is
   never saved. Words that mark a field as being about someone else (a
   recipient, a referee) or not a personal detail at all (a search, a
   message) take it out of the reading, so a field left out still needs a
   look by hand.

   The DOM half takes the document so a browser smoke can drive it on a
   fixture. Loadable in the browser (global `ScannerInputPurpose`) and in
   Node. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(require('./dom-identity.js'));
	} else {
		root.ScannerInputPurpose = factory(root.ScannerDomIdentity);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (ScannerDomIdentity) {
	'use strict';

	// WCAG 2.2, section 7.2, in the order it lists them.
	const PURPOSE_TOKENS = Object.freeze([
		'name', 'honorific-prefix', 'given-name', 'additional-name', 'family-name', 'honorific-suffix',
		'nickname', 'organization-title', 'username', 'new-password', 'current-password', 'organization',
		'street-address', 'address-line1', 'address-line2', 'address-line3', 'address-level4',
		'address-level3', 'address-level2', 'address-level1', 'country', 'country-name', 'postal-code',
		'cc-name', 'cc-given-name', 'cc-additional-name', 'cc-family-name', 'cc-number', 'cc-exp',
		'cc-exp-month', 'cc-exp-year', 'cc-csc', 'cc-type', 'transaction-currency', 'transaction-amount',
		'language', 'bday', 'bday-day', 'bday-month', 'bday-year', 'sex', 'url', 'photo', 'tel',
		'tel-country-code', 'tel-national', 'tel-area-code', 'tel-local', 'tel-local-prefix',
		'tel-local-suffix', 'tel-extension', 'email', 'impp',
	]);
	const PURPOSES = new Set(PURPOSE_TOKENS);
	// Autofill field names HTML defines beyond the WCAG list. A field carrying
	// one declares a purpose, just not a personal detail.
	const OTHER_FIELD_NAMES = new Set(['one-time-code']);

	// The order a flagged field is grouped in, most fixable first.
	const FLAGS = Object.freeze(['missing', 'off', 'mismatch', 'unknown']);
	const ROW_CAP = 300;
	const TEXT_MAX = 120;

	// Input types that never carry a personal-detail token, or that a search
	// box uses.
	const SKIPPED_TYPES = new Set(['hidden', 'submit', 'reset', 'button', 'image', 'checkbox', 'radio',
		'file', 'range', 'color', 'search']);

	/* Words as the rules read them: camelCase and digits split apart,
	   punctuation to spaces, lower case, and the filler around a label
	   ("Enter your", "(optional)") taken out. */
	const FILLER = /\b(please|enter|type|your|the|a|an|here|optional|required|mandatory|field)\b/g;
	function wordsOf(value) {
		return String(value == null ? '' : value)
			.replace(/([a-z])([A-Z])/g, '$1 $2')
			.toLowerCase()
			.replace(/([a-z])(\d)/g, '$1 $2')
			.replace(/[^a-z0-9]+/g, ' ')
			.replace(FILLER, ' ')
			.replace(/\s+/g, ' ')
			.trim();
	}

	// Fields that are not a personal detail at all, read from the field's
	// own words.
	const NOT_PERSONAL = /\b(search|query|keywords?|coupon|promo|voucher|discount|captcha|message|comments?|subject|feedback|quantity|qty|(library|membership|loyalty|gift|reward|student|identity|id|travel|rail) card)\b/;
	// Fields about someone other than the person filling the form in, read
	// from the field's words and its group's.
	const SOMEONE_ELSE = /\b(recipients?|friends?|referees?|beneficiary|beneficiaries|kin|emergency|guardian|dependants?)\b/;

	const BIRTH = /\b((date|day|month|year) of birth|birth ?date|birthday|dob|bday)\b/;
	const EXPIRY = /\b(expiry|expiration|expires|exp|valid (thru|through|until))\b/;
	const PASSWORD = /\b(pass ?word|passwd|pwd|passcode|pass phrase)\b/;
	const DAY = /\b(day|dd)\b/;
	const MONTH = /\b(month|mm)\b/;
	const YEAR = /\b(year|yy|yyyy)\b/;
	// One part of a date, where the wording names no other part: "Expiry
	// date (MM/YY)" is the whole date, "Expiry month" is one part.
	function onlyPart(text, part) {
		return part.test(text) && [DAY, MONTH, YEAR].filter(other => other !== part && other.test(text)).length === 0;
	}
	const NAME_FAMILY = ['name', 'given-name', 'additional-name', 'family-name', 'nickname', 'honorific-prefix', 'honorific-suffix'];

	function purpose(token, accepts, suggested) {
		return { purpose: token, accepts: accepts || [token], suggested: suggested || [token] };
	}

	/* Rules in the order they are tried: the first that matches names the
	   purpose. More specific wording comes before the broader wording it
	   contains ("Name on card" before "Name", "Email address" before
	   "Address"). `accepts` lists the tokens that fit the wording; where the
	   wording leaves the choice open, all of them do. */
	const RULES = [
		[/\b((dialling|dialing|calling|dial|phone|telephone|mobile) (country )?code|country (dialling|dialing|calling|dial) code)\b/, () => purpose('tel-country-code')],
		[/\barea code\b/, () => purpose('tel-area-code')],
		[/\b((phone|telephone|tel) ext(ension)?)\b|^ext(ension)?$/, () => purpose('tel-extension')],
		[/\b(cvc|cvv|cvv 2|cv 2|csc|card security code|security code|card verification( code| value)?)\b/, () => purpose('cc-csc')],
		[/\b(name on card|card ?holder( name)?|cc name|ccname)\b/, () => purpose('cc-name', ['cc-name', 'name'])],
		[text => EXPIRY.test(text) && onlyPart(text, MONTH), () => purpose('cc-exp-month')],
		[text => EXPIRY.test(text) && onlyPart(text, YEAR), () => purpose('cc-exp-year')],
		[text => EXPIRY.test(text) || /\b(cc exp|mm ?yy)\b/.test(text), () => purpose('cc-exp', ['cc-exp', 'cc-exp-month', 'cc-exp-year'])],
		[/\b(card (number|no|num)|cardnumber|cc ?num(ber)?|(credit|debit|payment|bank) card)\b/, () => purpose('cc-number')],
		[text => BIRTH.test(text) && onlyPart(text, DAY), () => purpose('bday-day')],
		[text => BIRTH.test(text) && onlyPart(text, MONTH), () => purpose('bday-month')],
		[text => BIRTH.test(text) && onlyPart(text, YEAR), () => purpose('bday-year')],
		[BIRTH, () => purpose('bday', ['bday', 'bday-day', 'bday-month', 'bday-year'])],
		[text => PASSWORD.test(text) && /\b(new|create|choose|set|confirm|repeat|re ?enter|retype|re ?type|again|verify)\b/.test(text), () => purpose('new-password')],
		[text => PASSWORD.test(text) && /\b(current|old|existing)\b/.test(text), () => purpose('current-password')],
		[PASSWORD, () => purpose('current-password', ['current-password', 'new-password'], ['current-password', 'new-password'])],
		[/\b(user ?name|user id|userid|login( id| name)?|log in|sign in( name)?|account name|screen name)\b/, () => purpose('username', ['username', 'email'])],
		[/\b(e ?mail)\b/, () => purpose('email', ['email', 'username'])],
		[/\b(phone|telephone|tel|mobile|cell( ?phone)?|landline|contact number)\b/, () => purpose('tel', ['tel', 'tel-national', 'tel-local'])],
		[/\b(website|web site|home ?page|web address|personal (url|site)|blog)\b/, () => purpose('url')],
		[/\b(post ?code|postal( code)?|zip( code)?|zipcode|pin code|eircode)\b/, () => purpose('postal-code')],
		[text => /\bcountry\b/.test(text) && !/\b(birth|nationality|citizenship)\b/.test(text), () => purpose('country', ['country', 'country-name'])],
		[text => /\b(county|province|state|region|prefecture)\b/.test(text) && text.split(' ').length <= 4 && !/\bunited states\b/.test(text), () => purpose('address-level1')],
		[/\b(town|city|suburb|locality)\b/, () => purpose('address-level2')],
		[/\b(address (line )?(3|three)|addr ?3)\b/, () => purpose('address-line3')],
		[/\b(address (line )?(2|two)|addr ?2|apartment|apt|suite|building name)\b/, () => purpose('address-line2')],
		[/\b(address (line )?(1|one)|addr ?1|street( address| name)?|house (number|name)|building number|first line)\b/, () => purpose('address-line1', ['address-line1', 'street-address'])],
		[/\b(address|addr)\b/, () => purpose('street-address', ['street-address', 'address-line1', 'address-line2', 'address-line3'])],
		[/\b(job title|job role|position|occupation)\b/, () => purpose('organization-title')],
		[/^(company|organisation|organization|employer|institution|business)( name)?$|\b(company|organisation|organization|business|employer) name\b/, () => purpose('organization')],
		// "Title" alone names a post or a document as often as a person, so
		// only a drop-down of titles counts.
		[(text, type) => /^(salutation|honorific( prefix)?)$/.test(text) || (text === 'title' && type === 'select'), () => purpose('honorific-prefix')],
		[/^(suffix|honorific suffix|name suffix)$/, () => purpose('honorific-suffix')],
		[/\bfull name\b|^(first|given) (and )?(last|family) names?$|^name (and )?surname$/, () => purpose('name', NAME_FAMILY)],
		[/\b((first|given|fore|christian) ?names?|fname)\b/, () => purpose('given-name')],
		[/\b(middle (names?|initials?)|middlename|additional names?)\b/, () => purpose('additional-name')],
		[/\b((last|family|sur|second) ?names?|lname)\b/, () => purpose('family-name')],
		[/\b(nick ?name|preferred name|known as)\b/, () => purpose('nickname', ['nickname', 'name'])],
		[/^(contact )?names?$/, () => purpose('name', NAME_FAMILY)],
		[/\b(gender|sex)\b/, () => purpose('sex')],
	];

	function matchRules(text, type) {
		if (!text) return null;
		for (const [test, make] of RULES) {
			const hit = typeof test === 'function' ? test(text, type) : test.test(text);
			if (hit) return make();
		}
		return null;
	}

	/* A lone "Day", "Month" or "Year" field takes its purpose from the group
	   it sits in: a date of birth or a card's expiry date. */
	function partOfGroup(text, context) {
		if (!context || !/^(day|dd|month|mm|year|yy|yyyy)$/.test(text)) return null;
		if (BIRTH.test(context)) {
			if (DAY.test(text)) return purpose('bday-day');
			return MONTH.test(text) ? purpose('bday-month') : purpose('bday-year');
		}
		if (EXPIRY.test(context) || /\bcard\b/.test(context)) {
			if (MONTH.test(text)) return purpose('cc-exp-month');
			if (YEAR.test(text)) return purpose('cc-exp-year');
		}
		return null;
	}

	const TYPE_PURPOSES = {
		email: () => purpose('email', ['email', 'username']),
		tel: () => purpose('tel', ['tel', 'tel-national', 'tel-local']),
		password: () => purpose('current-password', ['current-password', 'new-password'], ['current-password', 'new-password']),
	};

	/* inferPurpose({ label, placeholder, nameAttribute, id, type, context })
	     -> { purpose, accepts, suggested, source } | null
	   `label` is everything that names the field (label elements,
	   aria-labelledby, aria-label, title); `context` is the field's group
	   (its fieldset legend or labelled group). The sources are read in the
	   order a person reads them – label, placeholder, then the attributes a
	   developer wrote, then the input type – and the first that names a
	   purpose decides. Null where the field is not about the person or no
	   source names a personal detail. */
	function inferPurpose(field) {
		const f = field || {};
		const label = wordsOf(f.label);
		const placeholder = wordsOf(f.placeholder);
		const attributes = wordsOf([f.nameAttribute, f.id].filter(Boolean).join(' '));
		const context = wordsOf(f.context);
		const spoken = [label, placeholder].filter(Boolean).join(' ');
		const type = String(f.type || '').toLowerCase();
		if (NOT_PERSONAL.test(spoken) || (!spoken && NOT_PERSONAL.test(attributes))) return null;
		if (SOMEONE_ELSE.test(`${spoken} ${context}`)) return null;
		const sources = [['label', label], ['placeholder', placeholder], ['attribute', attributes]];
		for (const [source, text] of sources) {
			const found = partOfGroup(text, context) || matchRules(text, type);
			if (found) return Object.assign(found, { source });
		}
		const byType = TYPE_PURPOSES[type];
		return byType ? Object.assign(byType(), { source: 'type' }) : null;
	}

	/* declaredPurpose(value) -> { state, field }
	   `state` is 'none' (no attribute or an empty one), 'off', 'on', 'token'
	   (an autofill field name HTML defines) or 'unknown'. `field` is the
	   field name: the last token, before any trailing "webauthn". */
	function declaredPurpose(value) {
		const tokens = String(value == null ? '' : value).trim().toLowerCase().split(/\s+/).filter(Boolean);
		if (!tokens.length) return { state: 'none', field: '' };
		if (tokens.length === 1 && (tokens[0] === 'off' || tokens[0] === 'on')) return { state: tokens[0], field: tokens[0] };
		let last = tokens.length - 1;
		if (tokens[last] === 'webauthn' && last > 0) last -= 1;
		const name = tokens[last];
		return { state: PURPOSES.has(name) || OTHER_FIELD_NAMES.has(name) ? 'token' : 'unknown', field: name };
	}

	/* evaluateField(field) -> { purpose, suggested, flag, source } | null
	   `field` is what inferPurpose reads plus `autocomplete`, the attribute
	   as written. `flag` is one of FLAGS, or '' where the declared token fits
	   the purpose. A field whose wording names no personal detail but whose
	   token is one counts too, unflagged, with the token as its purpose.
	   Null for a field that is not part of the reading. */
	function evaluateField(field) {
		const inferred = inferPurpose(field);
		const declared = declaredPurpose(field && field.autocomplete);
		if (!inferred) {
			if (declared.state === 'token' && PURPOSES.has(declared.field)) {
				return { purpose: declared.field, suggested: [], flag: '', source: 'autocomplete' };
			}
			return null;
		}
		let flag = '';
		if (declared.state === 'none' || declared.state === 'on') flag = 'missing';
		else if (declared.state === 'off') flag = 'off';
		else if (declared.state === 'unknown') flag = 'unknown';
		else if (!inferred.accepts.includes(declared.field)) flag = 'mismatch';
		return { purpose: inferred.purpose, suggested: inferred.suggested.slice(), flag, source: inferred.source };
	}

	/* inputPurposeReading(rows, total) -> {
	     shown, total, truncated, flaggedCount,
	     groups: [{ flag, rows }],   flagged rows, one group per flag, in FLAGS order
	     rest: [row],                rows whose token fits
	     proposed: 'no' | null
	   }
	   The answer proposed is 'no' while any field is flagged and nothing
	   otherwise: fields the reading leaves out still need checking by hand,
	   so a clean reading is never a pass. */
	function inputPurposeReading(rows, total) {
		const shownRows = (Array.isArray(rows) ? rows : []).slice(0, ROW_CAP);
		const reported = Math.max(Number(total) || 0, shownRows.length);
		const groups = FLAGS.map(flag => ({ flag, rows: shownRows.filter(row => row.flag === flag) }))
			.filter(group => group.rows.length);
		const rest = shownRows.filter(row => !FLAGS.includes(row.flag));
		const flaggedCount = shownRows.length - rest.length;
		return {
			shown: shownRows.length,
			total: reported,
			truncated: reported > shownRows.length,
			flaggedCount,
			groups,
			rest,
			proposed: flaggedCount ? 'no' : null,
		};
	}

	// ---- The page half ----

	function cut(value) {
		return String(value == null ? '' : value).replace(/\s+/g, ' ').trim().slice(0, TEXT_MAX);
	}

	// A label's own words, without the text of a control nested inside it.
	function ownText(node) {
		const copy = node.cloneNode(true);
		copy.querySelectorAll('select, textarea, input, button, [aria-hidden="true"]').forEach(inner => inner.remove());
		return cut(copy.textContent);
	}

	function idRefText(root, el, attribute) {
		return String(el.getAttribute(attribute) || '').split(/\s+/).filter(Boolean)
			.map(id => root.getElementById(id)).filter(Boolean)
			.map(ownText).join(' ');
	}

	function groupText(root, el) {
		const fieldset = el.closest('fieldset');
		const legend = fieldset && Array.from(fieldset.children).find(child => child.tagName === 'LEGEND');
		if (legend) return ownText(legend);
		const group = el.closest('[role="group"], [role="radiogroup"]');
		if (!group) return '';
		return cut(idRefText(root, group, 'aria-labelledby') || group.getAttribute('aria-label'));
	}

	function takesText(el) {
		const tag = el.tagName.toLowerCase();
		if (tag === 'select' || tag === 'textarea') return true;
		return tag === 'input' && !SKIPPED_TYPES.has(String(el.getAttribute('type') || 'text').trim().toLowerCase());
	}

	function shown(el) {
		if (!el.getClientRects || !el.getClientRects().length) return false;
		const rect = el.getBoundingClientRect();
		if (rect.width < 1 || rect.height < 1) return false;
		return typeof el.checkVisibility !== 'function' || el.checkVisibility({ visibilityProperty: true });
	}

	/* readField(root, el) -> the facts inferPurpose and evaluateField read,
	   plus `name`, the words a person would call the field by, in the order
	   an accessible name takes them. */
	function readField(root, el) {
		const labelledBy = idRefText(root, el, 'aria-labelledby');
		const ariaLabel = cut(el.getAttribute('aria-label'));
		const labels = Array.from(el.labels || []).map(ownText).filter(Boolean).join(' ');
		const title = cut(el.getAttribute('title'));
		const placeholder = cut(el.getAttribute('placeholder'));
		return {
			name: cut(labelledBy || ariaLabel || labels || title || placeholder),
			label: cut([labelledBy, ariaLabel, labels, title].filter(Boolean).join(' ')),
			placeholder,
			nameAttribute: cut(el.getAttribute('name')),
			id: cut(el.getAttribute('id')),
			type: el.tagName.toLowerCase() === 'input' ? cut(el.getAttribute('type') || 'text').toLowerCase() : el.tagName.toLowerCase(),
			context: groupText(root, el),
			autocomplete: cut(el.getAttribute('autocomplete')),
		};
	}

	// Every field of a document and of each open shadow root inside it, in
	// tree order, with the root its id references resolve in and the path of
	// the hosts above it. A closed shadow root cannot be reached.
	function eachField(root, hostPath, visit) {
		root.querySelectorAll('*').forEach(el => {
			if (/^(input|select|textarea)$/i.test(el.tagName)) visit(el, root, hostPath);
			if (!el.shadowRoot || ScannerDomIdentity.isScannerOwn(el) || el.closest('[inert]')) return;
			eachField(el.shadowRoot, `${hostPath}${ScannerDomIdentity.cssPathFor(el)} >>> `, visit);
		});
	}

	/* collectInputPurpose(doc) -> { ok, rows, total, truncated, fields }
	   Every shown, enabled, editable field that takes text, in document
	   order, open shadow roots included. `fields` counts them; `rows` holds
	   those in the reading, capped at ROW_CAP with `total` the true count:
	     { selector, name, autocomplete, purpose, suggested, flag } */
	function collectInputPurpose(doc) {
		const rows = [];
		let total = 0;
		let fields = 0;
		eachField(doc, '', (el, root, hostPath) => {
			if (ScannerDomIdentity.isScannerOwn(el) || !takesText(el)) return;
			if (el.disabled || el.readOnly || el.closest('[inert]') || !shown(el)) return;
			fields += 1;
			const facts = readField(root, el);
			const result = evaluateField(facts);
			if (!result) return;
			total += 1;
			if (rows.length >= ROW_CAP) return;
			rows.push({
				selector: hostPath + ScannerDomIdentity.cssPathFor(el),
				name: facts.name,
				autocomplete: facts.autocomplete,
				purpose: result.purpose,
				suggested: result.suggested,
				flag: result.flag,
			});
		});
		return { ok: true, rows, total, truncated: total > rows.length, fields };
	}

	return {
		PURPOSE_TOKENS,
		FLAGS,
		ROW_CAP,
		wordsOf,
		inferPurpose,
		declaredPurpose,
		evaluateField,
		inputPurposeReading,
		readField,
		collectInputPurpose,
	};
}));
