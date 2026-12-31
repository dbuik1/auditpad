/* Settings and the panel's Find command share one index of control names.
   Only labels enter the index. Field values can include keys or audit data. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) module.exports = factory();
	else root.ScannerSettingsCards = factory();
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
	'use strict';

	function pages() {
		return Array.from(document.querySelectorAll('#settings-body > .settings-group'));
	}

	function showAdvanced(show) {
		document.getElementById('ai-advanced').checked = show;
		document.querySelectorAll('#ai-settings-content .ai-advanced').forEach(el => { el.hidden = !show; });
	}

	function reveal(target) {
		const group = target?.closest('.settings-group');
		for (const page of pages()) page.open = page === group;
		if (target?.closest('.ai-advanced')) showAdvanced(true);
		for (let el = target?.parentElement; el && el !== group; el = el.parentElement) {
			if (el.tagName === 'DETAILS') el.open = true;
		}
		return group;
	}

	function setTeam(visible) {
		const group = document.getElementById('settings-group-organisation');
		const host = document.getElementById(visible ? 'settings-body-organisation' : 'settings-body-setup');
		const address = document.getElementById('settings-part-workbench');
		if (address.parentElement === host && group.hidden === !visible) return;
		const active = document.activeElement;
		const moving = address.contains(active);
		const losingFocus = !visible && group.contains(active);
		group.hidden = !visible;
		if (!visible) group.open = false;
		host.append(address);
		if (moving || losingFocus) {
			const target = moving ? active : document.getElementById('set-team');
			reveal(target);
			target.focus();
		}
	}

	function entries(text, contentText, escape) {
		const results = [];
		for (const page of pages()) {
			if (page.hidden) continue;
			const title = text(page.querySelector('.section-title'));
			const add = (el, name, selector, detail = title, id = selector) => {
				if (!name || !el || el.disabled || el.closest('[hidden]:not(.ai-advanced, #settings-body, #settings-modal-overlay)')) return;
				results.push({
					id: 'setting:' + id, kind: 'setting', name, selector, criteria: [], group: 'settings',
					detail: detail ? contentText('find.settingIn', { group: detail }) : '',
				});
			};
			add(page, title, '#' + page.id + ' > summary', '');
			for (const [heading, selector] of [
				['settings-file-heading', '#settings-export-btn'],
				['settings-heading-sample', '#set-keep-repeats'],
				['sample-targets-label', '[data-sample-target]'],
				['settings-part-heading-packs', '#question-pack-import-btn'],
			]) {
				const target = page.querySelector(selector);
				if (target) add(target, text(page.querySelector('#' + heading)), selector, title, heading);
			}
			for (const label of page.querySelectorAll('label')) {
				const control = label.control;
				if (!control || control.type === 'radio' || control.type === 'file') continue;
				const name = text(label.querySelector('.option-card-name, .setting-name') || (label.matches('.setting-choice') && label.firstElementChild) || label);
				let selector = control.id && '#' + escape(control.id);
				if (control.dataset.sampleTarget) selector = '[data-sample-target="' + escape(control.dataset.sampleTarget) + '"]';
				if (control.name === 'set-card-chip') selector = '[name="set-card-chip"][value="' + escape(control.value) + '"]';
				if (control.matches('.ai-feature-toggle')) selector = '.ai-feature-toggle[value="' + escape(control.value) + '"]';
				if (control.matches('.ai-context-option')) selector = '.ai-context-option[data-feature="' + escape(control.dataset.feature) + '"][value="' + escape(control.value) + '"]';
				if (selector) add(control, name, selector);
			}
			for (const field of page.querySelectorAll('fieldset > legend')) {
				const radio = field.parentElement.querySelector(':scope > .option-stack input[type=radio], :scope > label input[type=radio]');
				if (radio?.name) add(radio, text(field), 'input[name="' + escape(radio.name) + '"]:checked');
			}
			for (const button of page.querySelectorAll('button.btn[id]')) add(button, text(button), '#' + escape(button.id));
			for (const button of page.querySelectorAll('#ai-feedback-actions button')) {
				add(button, text(button), '[data-ai-feedback-act="' + escape(button.dataset.aiFeedbackAct) + '"]');
			}
			for (const model of page.querySelectorAll('.ai-feature-model-body input[id][aria-label]')) {
				add(model, model.getAttribute('aria-label'), '#' + escape(model.id));
			}
			for (const summary of page.querySelectorAll('details[id] > summary')) add(summary, text(summary), '#' + escape(summary.parentElement.id) + ' > summary');
			for (const row of page.querySelectorAll('.keyboard-binding')) {
				const surface = text(row.closest('.keyboard-bindings').querySelector('h3'));
				add(row, text(row.querySelector('.keyboard-binding-name')), '#' + escape(row.id) + ' [data-binding-edit]', surface);
			}
			for (const feature of page.querySelectorAll('.ai-feature')) {
				const name = text(feature.querySelector('.option-card-name'));
				for (const summary of feature.querySelectorAll('.ai-feature-detail > summary, .ai-feature-model-disclosure > summary, .ai-prompt-edit > summary')) {
					const parent = summary.parentElement;
					const selector = '.ai-feature[data-feature="' + escape(feature.dataset.feature) + '"] .' + parent.classList[0] + ' > summary';
					add(summary, text(summary).split(' – ')[0] + ' – ' + name, selector);
				}
			}
		}
		return results;
	}

	function bind({ icon, index, contentText, scroll, onOpen }) {
		const input = document.getElementById('settings-search');
		const matches = document.getElementById('settings-matches');
		const status = document.getElementById('settings-search-status');
		const body = document.getElementById('settings-body');
		const advanced = document.getElementById('ai-advanced');
		advanced.addEventListener('change', () => showAdvanced(advanced.checked));
		for (const group of pages()) {
			const summary = group.firstElementChild;
			summary.insertAdjacentHTML('afterbegin', icon(group.dataset.glyph, 'setting-icon'));
			summary.insertAdjacentHTML('beforeend', icon('chevronDown', 'setting-chevron'));
			group.addEventListener('toggle', () => {
				if (!group.isConnected) return;
				if (!group.open) return;
				// Older engines ignore the shared details name.
				for (const other of pages()) if (other !== group) other.open = false;
				if (document.activeElement === summary) scroll(summary);
				onOpen(group);
			});
		}
		function clear() {
			input.value = '';
			matches.replaceChildren();
			matches.hidden = true;
			body.hidden = false;
			status.textContent = '';
		}
		function choose(selector) {
			clear();
			const target = body.querySelector(selector);
			if (!target || target.disabled || target.closest('[hidden]:not(.ai-advanced)')) {
				input.focus();
				return;
			}
			reveal(target);
			target.focus({ preventScroll: true });
			scroll(target);
			return target;
		}
		input.addEventListener('input', () => {
			const query = input.value.trim().toLowerCase();
			if (!query) { clear(); return; }
			const hits = index().filter(entry => entry.name.toLowerCase().includes(query));
			hits.sort((a, b) => Number(b.name.toLowerCase() === query) - Number(a.name.toLowerCase() === query));
			body.hidden = true;
			matches.hidden = !hits.length;
			matches.replaceChildren();
			for (const hit of hits) {
				const button = document.createElement('button');
				button.type = 'button';
				button.className = 'btn btn-ghost';
				button.textContent = hit.name;
				if (hit.detail) {
					const detail = document.createElement('small');
					detail.textContent = hit.detail;
					button.append(detail);
				}
				button.addEventListener('click', () => choose(hit.selector));
				matches.append(button);
			}
			status.textContent = !hits.length ? contentText('settings.noMatches')
				: hits.length === 1 ? contentText('settings.oneMatch') : contentText('settings.matches', { count: hits.length });
		});
		input.addEventListener('keydown', event => {
			if (event.key === 'Enter' && !event.isComposing) {
				event.preventDefault();
				matches.firstElementChild?.click();
			}
		});
		return clear;
	}

	return { pages, entries, bind, setTeam, reveal, showAdvanced };
}));
