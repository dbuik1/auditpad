/* Auditpad Scanner – panel controls for the walkthrough log and pasted pages. */
(function (root) {
	'use strict';

	const kindNames = {
		plain: 'Plain text', formatted: 'Formatted text', code: 'Code or HTML',
		pictures: 'Pictures', links: 'Links', documents: 'Documents', media: ScannerContent.text('pageTypes.name.video'),
	};
	const pictureAnswers = { yes: 'Yes', no: 'No', '': 'Not checked' };

	function wireMenu(actions) {
		const wrap = document.getElementById('guided-log');
		const trigger = document.getElementById('guided-log-btn');
		const menu = document.getElementById('guided-log-menu');
		const items = Array.from(menu.querySelectorAll('[role="menuitem"]'));
		function close(restore) {
			menu.hidden = true;
			trigger.setAttribute('aria-expanded', 'false');
			if (restore) trigger.focus();
		}
		function open(last) {
			menu.hidden = false;
			trigger.setAttribute('aria-expanded', 'true');
			items[last ? items.length - 1 : 0].focus();
		}
		trigger.onclick = () => menu.hidden ? open(false) : close(true);
		trigger.onkeydown = event => {
			if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
			event.preventDefault();
			open(event.key === 'ArrowUp');
		};
		menu.onkeydown = event => {
			event.stopPropagation();
			const index = items.indexOf(document.activeElement);
			if (event.key === 'Tab') return close(true);
			if (event.key === 'Escape') { event.preventDefault(); return close(true); }
			const positions = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: -1 };
			let target = items[(positions[event.key] + items.length) % items.length];
			if (!target && event.key.length === 1 && !event.ctrlKey && !event.altKey && !event.metaKey) {
				const order = items.slice(index + 1).concat(items.slice(0, index + 1));
				target = order.find(item => item.textContent.trim().toLowerCase().startsWith(event.key.toLowerCase()));
			}
			if (target) { event.preventDefault(); target.focus(); }
		};
		items.forEach(item => {
			item.onclick = () => {
				close(true);
				actions[item.id]();
			};
		});
		wrap.onfocusout = event => {
			if (!menu.hidden && !wrap.contains(event.relatedTarget)) close(false);
		};
		document.addEventListener('pointerdown', event => {
			if (!menu.hidden && !wrap.contains(event.target)) close(menu.contains(document.activeElement));
		}, true);
	}

	function wireLog({ getSession, currentPage, scope, commit, problem, resumeProblem, element, escapeHtml, showFieldError, clearFieldError }) {
		const trigger = document.getElementById('guided-log-btn');
		const form = document.getElementById('guided-log-form');
		const manager = document.getElementById('guided-people');
		const list = document.getElementById('guided-people-list');
		const undo = document.getElementById('guided-people-undo');
		const contributors = AuditQuestionBank.contentContributors.map(item => item.id === 'staff' ? { ...item, label: 'Staff' } : item);
		const kinds = AuditQuestionBank.contentKinds;
		const entries = () => getSession()?.guided?.peopleContent || [];
		let previous = null;
		let owner = scope();
		let drawn = '';

		function pages() {
			const session = getSession() || {};
			const result = new Map();
			function add(url, name) {
				if (!ScannerSamplePlan.isRecordablePageUrl(url)) return;
				const key = ScannerSamplePlan.normalisePageUrl(url);
				if (!result.has(key)) result.set(key, { url: ScannerSamplePlan.stripFragment(url), name: name || url });
			}
			(session.samplePlan || []).forEach(page => add(page.url, page.name));
			Object.entries(session.pages || {}).forEach(([url, page]) => add(url, page.title));
			const current = currentPage();
			add(current.url, current.name);
			entries().forEach(entry => add(entry.pageId));
			return Array.from(result.values());
		}

		function close() {
			form.hidden = true;
			form.replaceChildren();
			render();
			resumeProblem();
			trigger.focus();
		}

		function edit(entry) {
			const openedIn = scope();
			if (!form.hidden) { form.querySelector('textarea, select')?.focus(); return; }
			const selected = entry?.pageId || currentPage().url;
			const option = (value, label, active) => `<option value="${escapeHtml(value)}"${active ? ' selected' : ''}>${escapeHtml(label)}</option>`;
			const pageOptions = pages().map(page => {
				const same = url => ScannerSamplePlan.normalisePageUrl(page.url) === ScannerSamplePlan.normalisePageUrl(url);
				return option(page.url, same(currentPage().url) ? `${page.name}, the page you are on` : page.name, same(selected));
			});
			pageOptions.push(option('site-wide', 'Site-wide', selected === 'site-wide'));
			form.innerHTML = `
				<h3 class="guided-step-heading">${entry ? 'Edit what people can add' : 'What people can add'}</h3>
				<label>Where<select id="log-page">${pageOptions.join('')}</select></label>
				<div><label for="log-who">Who can add it</label>
					<select id="log-who" required>${option('', 'Choose who', !entry)}${contributors.map(item => option(item.id, item.label, item.id === entry?.who)).join('')}</select>
				</div>
				<fieldset id="log-kinds"><legend>What can they add?</legend>
					<p id="log-suggestion" hidden></p>
					<div class="log-choices">${kinds.map(kind => `<label class="checkbox-label"><input type="checkbox" value="${kind.id}"${entry?.kinds.includes(kind.id) ? ' checked' : ''}>${kindNames[kind.id]}</label>`).join('')}</div>
				</fieldset>
				<fieldset id="log-picture"><legend>Can they add a text description to a picture?</legend>
					<div class="log-choices">${Object.entries(pictureAnswers).map(([id, label]) => `<label class="checkbox-label"><input type="radio" name="log-picture" value="${id}"${(entry?.pictureText || '') === id ? ' checked' : ''}>${label}</label>`).join('')}</div>
				</fieldset>
				<div class="scan-actions"><button type="button" class="btn btn-primary" data-log-save>Save</button>
					<button type="button" class="btn btn-secondary" data-log-cancel>Cancel</button></div>`;
			const page = form.querySelector('#log-page');
			const who = form.querySelector('#log-who');
			const group = form.querySelector('#log-kinds');
			const chosen = () => Array.from(group.querySelectorAll('input:checked'), box => box.value);
			const picture = form.querySelector('#log-picture');
			const answers = () => ({
				pageId: page.value, who: who.value, kinds: chosen(),
				pictureText: picture.hidden ? '' : picture.querySelector(':checked').value,
			});
			let opened;
			// Another window can save the entry while this form is open. What was
			// changed here goes over what is stored now, and the rest stays.
			function saved(latest) {
				const mine = answers();
				if (!latest) return mine;
				const pick = key => mine[key] === opened[key] ? latest[key] : mine[key];
				const both = kinds.map(kind => kind.id).filter(id => (mine.kinds.includes(id) === opened.kinds.includes(id) ? latest : mine).kinds.includes(id));
				const kept = both.length ? both : mine.kinds;
				return { pageId: pick('pageId'), who: pick('who'), kinds: kept, pictureText: kept.includes('pictures') ? pick('pictureText') || '' : '' };
			}
			function suggest() {
				const note = form.querySelector('#log-suggestion');
				const scanned = Object.entries(getSession()?.pages || {}).filter(([url]) => page.value === 'site-wide'
					|| ScannerSamplePlan.normalisePageUrl(url) === ScannerSamplePlan.normalisePageUrl(page.value));
				const signals = ScannerGuided.detectedAuthoringSignals({ pages: Object.fromEntries(scanned) });
				const possible = kinds.filter(kind => kind.capabilities.some(id => signals[id]?.length));
				note.hidden = !possible.length;
				note.textContent = possible.length ? `Check whether people can add these items: ${possible.map(kind => kindNames[kind.id]).join(', ')}` : '';
			}
			function update() {
				picture.hidden = !chosen().includes('pictures');
				if (chosen().length) clearFieldError(group);
			}
			group.onchange = update;
			page.onchange = suggest;
			form.querySelector('[data-log-cancel]').onclick = () => {
				close();
				const index = entries().findIndex(item => item.id === entry?.id);
				list.children[index]?.querySelector('[data-edit]')?.focus();
			};
			form.querySelector('[data-log-save]').onclick = () => {
				if (openedIn !== scope()) { render(); return; }
				if (!who.value) {
					showFieldError(who, 'Choose who can add it', Boolean, { alert: false });
					who.focus();
					return;
				}
				if (!chosen().length) {
					showFieldError(group, 'Choose at least one thing people can add', () => !!chosen().length, { alert: false });
					group.querySelector('input').focus();
					return;
				}
				const id = entry?.id || crypto.randomUUID();
				const next = entries().slice();
				const index = next.findIndex(item => item.id === id);
				if (index >= 0) previous = { index, entry: next[index], edited: true };
				next.splice(index < 0 ? next.length : index, index < 0 ? 0 : 1, { id, ...saved(next[index]) });
				close();
				commit(next, 'Saved');
			};
			suggest();
			update();
			opened = answers();
			manager.hidden = true;
			undo.hidden = true;
			form.hidden = false;
			page.focus();
		}

		function render() {
			if (owner !== scope()) {
				owner = scope();
				previous = null;
				form.hidden = true;
				form.replaceChildren();
			}
			undo.hidden = !previous || !!form.querySelector('#log-who');
			undo.querySelector('span').textContent = previous?.edited ? 'Entry updated' : 'Entry removed';
			manager.hidden = !entries().length || !!form.querySelector('#log-who');
			if (!entries().length) { list.replaceChildren(); drawn = ''; return; }
			const destinations = pages();
			const rows = entries().map(entry => {
				const page = destinations.find(item => ScannerSamplePlan.normalisePageUrl(item.url) === ScannerSamplePlan.normalisePageUrl(entry.pageId));
				const name = entry.pageId === 'site-wide' ? 'Site-wide' : page?.name || entry.pageId;
				const label = `${name}, ${contributors.find(item => item.id === entry.who)?.label}, ${entry.kinds.map(id => kindNames[id]).join(', ')}`;
				return `<li><span>${escapeHtml(label)}</span><div class="scan-actions">
					<button type="button" class="btn btn-secondary btn-sm" data-edit aria-label="Edit ${escapeHtml(label)}">Edit</button>
					<button type="button" class="btn btn-ghost btn-sm" data-remove aria-label="Remove ${escapeHtml(label)}">Remove</button>
				</div></li>`;
			}).join('');
			if (drawn !== rows) {
				list.innerHTML = rows;
				drawn = rows;
			}
		}
		list.onclick = event => {
			const button = event.target.closest('button');
			if (!button) return;
			const index = Array.from(list.children).indexOf(button.closest('li'));
			const next = entries().slice();
			if (button.hasAttribute('data-edit')) return edit(next[index]);
			previous = { index, entry: next.splice(index, 1)[0] };
			commit(next, 'Entry removed');
			undo.querySelector('button').focus();
		};
		undo.querySelector('button').onclick = () => {
			if (!previous) return;
			const next = entries().slice();
			const index = next.findIndex(item => item.id === previous.entry.id);
			if (index < 0) next.splice(previous.index, 0, previous.entry);
			else if (previous.edited) next[index] = previous.entry;
			previous = null;
			commit(next, 'Entry restored');
			manager.open = true;
			(manager.hidden ? form.querySelector('select') : manager.querySelector('summary')).focus();
		};
		form.addEventListener('keydown', event => {
			event.stopPropagation();
			// Cancel deletes an unfinished finding with its screenshot, so only
			// the button does that.
			if (event.key === 'Escape' && form.querySelector('#log-who')) form.querySelector('[data-log-cancel]').click();
		});
		wireMenu({
			'guided-problem-btn': problem,
			'guided-element-btn': element,
			'guided-people-btn': () => edit(),
		});
		return render;
	}

	function wirePaste({ src, existingPages, addPages, fail }) {
		const trigger = document.getElementById('add-several-btn');
		const box = document.getElementById('sample-paste');
		const field = document.getElementById('sample-paste-text');
		const count = document.getElementById('sample-paste-count');
		const list = document.getElementById('sample-paste-pages');
		const add = document.getElementById('sample-paste-add');
		let loading;
		function parser() {
			if (root.WorkbenchSamplePageList) return Promise.resolve(root.WorkbenchSamplePageList);
			if (!loading) loading = new Promise((resolve, reject) => {
				// The parser uses only the address matcher from WorkbenchEvidence.
				if (!root.WorkbenchEvidence) root.WorkbenchEvidence = matcher;
				const script = document.createElement('script');
				script.src = src;
				script.onload = () => root.WorkbenchSamplePageList ? resolve(root.WorkbenchSamplePageList) : reject();
				script.onerror = reject;
				document.head.appendChild(script);
			}).finally(() => {
				if (root.WorkbenchEvidence === matcher) delete root.WorkbenchEvidence;
				loading = null;
			});
			return loading;
		}
		const matcher = { normaliseImportUrl: WorkbenchPageIdentity.normalisePageUrl };
		function close() {
			box.hidden = true;
			trigger.setAttribute('aria-expanded', 'false');
			field.value = count.textContent = '';
			list.replaceChildren();
			add.disabled = true;
			add.textContent = 'Add pages';
			trigger.focus();
		}
		function update() {
			const parsed = root.WorkbenchSamplePageList.parseSamplePageList(field.value, { existingPages: existingPages(), limit: 200 });
			const pages = [];
			let inSample = 0;
			let missing = 0;
			let unsupported = 0;
			for (const page of parsed.entries) {
				if (page.inSample) inSample++;
				else if (!page.url) missing++;
				else if (!ScannerSamplePlan.isRecordablePageUrl(page.url)) unsupported++;
				else pages.push(page);
			}
			const total = pages.length;
			const noun = total === 1 ? 'page' : 'pages';
			const summary = [];
			if (total || !inSample) summary.push(`${total || 'No'} ${noun} found.`);
			if (inSample) summary.push(`${inSample} ${inSample === 1 ? 'page' : 'pages'} already in the sample.`);
			if (parsed.repeatedCount) summary.push(`${parsed.repeatedCount} duplicate ${parsed.repeatedCount === 1 ? 'page' : 'pages'}.`);
			if (missing) summary.push(`${missing} ${missing === 1 ? 'line' : 'lines'} left out – no URL.`);
			if (unsupported) summary.push(`The Scanner cannot open ${unsupported} ${unsupported === 1 ? 'address' : 'addresses'}.`);
			if (parsed.leftOutCount) summary.push(`Add these pages, then paste the list again for the remaining ${parsed.leftOutCount}.`);
			count.textContent = field.value.trim() ? summary.join(' ') : '';
			list.replaceChildren(...pages.map(page => {
				const row = document.createElement('li');
				const url = document.createElement('span');
				url.textContent = page.url;
				row.append(page.name, url);
				return row;
			}));
			add.disabled = !total;
			add.textContent = total ? `Add ${total} ${noun}` : 'Add pages';
			return pages;
		}
		trigger.onclick = async () => {
			if (!box.hidden) return close();
			try { await parser(); } catch { fail(); return; }
			box.hidden = false;
			trigger.setAttribute('aria-expanded', 'true');
			field.focus();
		};
		field.oninput = update;
		box.onkeydown = event => {
			if (event.key === 'Escape') { event.stopPropagation(); close(); }
		};
		document.getElementById('sample-paste-cancel').onclick = close;
		add.onclick = () => {
			const pages = update();
			if (!pages.length) { field.focus(); return; }
			close();
			addPages(pages);
		};
	}

	root.ScannerPanelLog = { wireLog, wirePaste };
})(globalThis);
