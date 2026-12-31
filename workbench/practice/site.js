/* Fennick Libraries, the practice site for the Workbench tutorial. The join
   form's answers live in this tab's session storage only: the form's fields
   carry no name, so submitting it puts nothing in an address or a server
   log. Code marked "fails on purpose" carries an accessibility failure that
   answers.json lists under the id it names. */
(function () {
	'use strict';

	const STORE_KEY = 'fennick-practice-join';
	const FIELDS = {
		fullName: 'full-name',
		email: 'email',
		birthYear: 'birth-year',
		postcode: 'postcode',
		branch: 'branch',
	};

	function readDetails() {
		try {
			return JSON.parse(sessionStorage.getItem(STORE_KEY) || '{}') || {};
		} catch (e) {
			return {};
		}
	}

	function writeDetails(details) {
		try {
			sessionStorage.setItem(STORE_KEY, JSON.stringify(details));
		} catch (e) {
			// Storage blocked: the check page shows "Not given" for each answer.
		}
	}

	// The search page lists every title until a search narrows it.
	const results = document.getElementById('results');
	const query = (new URLSearchParams(location.search).get('q') || '').trim();
	if (results && query) {
		document.getElementById('q').value = query;
		const words = query.toLowerCase().split(/\s+/);
		let count = 0;
		results.querySelectorAll('.result').forEach(item => {
			const text = `${item.querySelector('.result-text').textContent} ${item.dataset.subjects}`.toLowerCase();
			item.hidden = !words.every(word => text.includes(word));
			if (!item.hidden) count += 1;
		});
		results.hidden = !count;
		document.getElementById('no-results').hidden = count > 0;
		document.getElementById('results-heading').textContent = count
			? `${count} ${count === 1 ? 'result' : 'results'} for ${query}`
			: `Nothing found for ${query}`;
	}

	const form = document.getElementById('join-form');
	if (form) {
		const saved = readDetails();
		Object.keys(FIELDS).forEach(key => {
			if (saved[key]) document.getElementById(FIELDS[key]).value = saved[key];
		});
		form.addEventListener('submit', event => {
			event.preventDefault();
			const details = {};
			Object.keys(FIELDS).forEach(key => {
				details[key] = document.getElementById(FIELDS[key]).value.trim();
			});
			const valid = details.fullName
				&& /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(details.email)
				&& /^(19|20)\d\d$/.test(details.birthYear)
				&& details.postcode;
			if (!valid) {
				// Fails on purpose (answers.json: join-error-unlinked).
				document.getElementById('join-error').hidden = false;
				return;
			}
			writeDetails(details);
			location.href = form.getAttribute('action');
		});
	}

	const summary = document.querySelectorAll('[data-detail]');
	if (summary.length) {
		const details = readDetails();
		summary.forEach(cell => {
			const value = details[cell.dataset.detail];
			if (value) cell.textContent = value;
		});
	}

	// Fails on purpose (answers.json: check-div-button).
	const change = document.getElementById('change-details');
	if (change) change.addEventListener('click', () => { location.href = 'join.html'; });

	if (document.querySelector('.library-card')) {
		try { sessionStorage.removeItem(STORE_KEY); } catch (e) { /* nothing was stored */ }
	}
}());
