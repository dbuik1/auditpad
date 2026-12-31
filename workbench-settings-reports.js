/* Auditpad Workbench – the Version and dates page of Settings.
   Which parts a report's version has and in what order, which dates the
   report prints, and the way to Report setup. The version belongs to this
   person and the dates to the content profile, so a pack turns the dates off
   and leaves the version alone.

   page(given) gives the page WorkbenchSettings registers. `given` is what
   the Workbench lends it:
     profile()                the content profile's values in force
     locked()                 why those values cannot change here, or ''
     saveProfile(key, change) keeps what change(old value) gives; resolves
                              to true, false where the browser refused it,
                              or null where the person already knows
     versionFormat()          the version format in force
     saveVersionFormat(it)    false where the browser refused it
     nextVersion()            the version the next changed report takes
     openReportSetup()

   UMD: browser global `WorkbenchSettingsReports`, module in Node. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(require('./workbench-utils.js'), require('./workbench-settings.js'), require('./workbench-report-version.js'), require('./question-bank.js'), require('./workbench-copy.js'), require('./workbench-environment.js'));
	} else {
		root.WorkbenchSettingsReports = factory(root.WorkbenchUtils, root.WorkbenchSettings, root.WorkbenchReportVersion, root.AuditQuestionBank, root.WorkbenchCopy, root.WorkbenchEnvironment);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (WorkbenchUtils, Settings, ReportVersion, Bank, WorkbenchCopy, Environment) {
	'use strict';

	const { escapeHtml, icon } = WorkbenchUtils;

	const PRESENTATION = WorkbenchCopy.reportPresentation;

	const COPY = Object.freeze({
		title: 'Version and dates',
		searchWords: 'report version draft final date number format template word statement planned fix quarter',
		version: 'Report version',
		parts: Object.freeze({ status: 'Draft, then final', date: 'Date', number: 'Number' }),
		numbers: Object.freeze({ decimal: '1.0, 1.1, 1.2', whole: '1, 2, 3' }),
		formatOf: part => `${part} format`,
		earlier: part => `Move ${part} earlier`,
		later: part => `Move ${part} later`,
		next: 'The next report will say',
		noVersion: 'The next report will have no version',
		dates: 'Report and statement dates',
		testing: 'Testing carried out',
		testingRequired: 'Testing date must be filled in',
		issued: 'Report issued',
		issuedRequired: 'Issue date must be filled in',
		fixes: WorkbenchCopy.fixDateSetting.name,
		fixesRequired: 'Require planned fix dates',
		show: Object.freeze({ month: 'Month and year', day: 'Full date', range: 'From and to', none: 'Leave out' }),
		wording: 'Format and wording',
		reportFormat: 'Report format',
		openSetup: 'Open Report setup',
		setByPack: 'Set by your Auditpad pack',
		practising: 'Exit the tutorial to change these',
	});

	// Each date's choices in the order they are offered, and whether it must
	// be filled in while nobody has said.
	const DATES = Object.freeze({
		testing: Object.freeze({ show: ['month', 'day', 'range', 'none'], defaultShow: 'month', required: true }),
		issued: Object.freeze({ show: ['month', 'day', 'none'], defaultShow: 'month', required: false }),
		fixes: Object.freeze({ show: Bank.REPORT_DATE_OPTIONS.fixes, defaultShow: 'words', required: false }),
	});

	/* ---- The version ---- */

	// Every part once: the ones in the format in its order, then the rest.
	function partRows(format) {
		const ticked = format.parts.map(part => ({ ...part, on: true }));
		return ticked.concat(ReportVersion.PART_TYPES
			.filter(type => !ticked.some(part => part.type === type))
			.map(type => ({ type, format: (ReportVersion.PART_FORMATS[type] || [])[0], on: false })));
	}

	function partHTML(part) {
		const name = COPY.parts[part.type];
		const id = `settings-version-${part.type}`;
		const today = ReportVersion.first('date', new Date());
		const formats = ReportVersion.PART_FORMATS[part.type];
		const select = formats ? `<select aria-label="${escapeHtml(COPY.formatOf(name))}"${part.on ? '' : ' disabled'}>${formats.map(format => `<option value="${format}"${format === part.format ? ' selected' : ''}>${escapeHtml(part.type === 'date' ? ReportVersion.writtenDate(today, format) : COPY.numbers[format])}</option>`).join('')}</select>` : '';
		const move = (by, words, glyph) => `<button type="button" class="btn btn-secondary settings-part-move" data-move="${by}" aria-label="${escapeHtml(words)}">${icon(glyph)}</button>`;
		return `<li class="settings-part" data-part="${part.type}">
			<input type="checkbox" id="${id}"${part.on ? ' checked' : ''}><label for="${id}">${escapeHtml(name)}</label>${select}
			<span class="settings-part-moves">${move(-1, COPY.earlier(name), 'arrowUp')}${move(1, COPY.later(name), 'arrowDown')}</span>
		</li>`;
	}

	const exampleHTML = version => (version ? `${escapeHtml(COPY.next)} <strong>${escapeHtml(version)}</strong>` : escapeHtml(COPY.noVersion));

	function versionCard(given) {
		return Settings.card({
			title: COPY.version,
			rows: `<div class="settings-version" data-words="${escapeHtml(Object.values(COPY.parts).join(' '))}">
				<ul class="settings-parts">${partRows(given.versionFormat()).map(partHTML).join('')}</ul>
				<p class="settings-version-example" aria-live="polite">${exampleHTML(given.nextVersion())}</p>
			</div>`,
		});
	}

	function bindVersion(body, given) {
		const list = body.querySelector('.settings-parts');
		const rows = () => Array.from(list.children);
		// A button at the end of the list keeps its place and its focus.
		const settle = () => rows().forEach((row, index, all) => {
			const [up, down] = row.querySelectorAll('[data-move]');
			Settings.setSteady(up, index === 0);
			Settings.setSteady(down, index === all.length - 1);
			const select = row.querySelector('select');
			if (select) select.disabled = !row.querySelector('input').checked;
		});
		const read = () => ({
			version: 1,
			parts: rows().filter(row => row.querySelector('input').checked).map(row => {
				const select = row.querySelector('select');
				return select ? { type: row.dataset.part, format: select.value } : { type: row.dataset.part };
			}),
		});
		const save = () => {
			const kept = given.saveVersionFormat(read());
			if (!kept) list.innerHTML = partRows(given.versionFormat()).map(partHTML).join('');
			settle();
			const example = body.querySelector('.settings-version-example');
			const next = exampleHTML(given.nextVersion());
			if (example.innerHTML !== next) example.innerHTML = next;
			Settings.saved(kept);
			return kept;
		};
		list.addEventListener('change', event => {
			const { id } = event.target;
			if (!save() && id) body.querySelector(`#${id}`).focus();
		});
		list.addEventListener('click', event => {
			const button = event.target.closest('[data-move]');
			if (!button || button.getAttribute('aria-disabled') === 'true') return;
			const row = button.closest('li');
			const earlier = button.dataset.move === '-1';
			const beside = earlier ? row.previousElementSibling : row.nextElementSibling;
			// The part moved past is the one that moves on the page, so focus
			// never leaves the button.
			list.insertBefore(beside, earlier ? row.nextElementSibling : row);
			if (row.querySelector('input').checked && beside.querySelector('input').checked) {
				if (!save()) list.querySelector(`[data-part="${row.dataset.part}"] [data-move="${button.dataset.move}"]`)?.focus();
			} else settle();
		});
		settle();
	}

	/* ---- The dates ---- */

	const dateSetting = (values, date) => ({ show: DATES[date].defaultShow, required: DATES[date].required, ...(values || {})[date] });

	function dateRows(date, values, locked) {
		const { show, required } = dateSetting(values, date);
		const id = `settings-date-${date}`;
		const labels = date === 'fixes' ? WorkbenchCopy.fixDateSetting.choices : COPY.show;
		return Settings.settingRow({
			name: COPY[date],
			controlId: id,
			control: `<select id="${id}" data-date="${date}"${locked ? ' disabled' : ''}>${DATES[date].show.map(choice => `<option value="${choice}"${choice === show ? ' selected' : ''}>${escapeHtml(labels[choice])}</option>`).join('')}</select>`,
		}) + Settings.switchRow({
			name: COPY[`${date}Required`],
			checked: show !== 'none' && required,
			attrs: { 'data-date-required': date, disabled: !!locked || show === 'none' },
		});
	}

	function datesHTML(given) {
		const locked = given.locked();
		const values = given.profile().reportDates;
		return Settings.card({
			title: COPY.dates,
			head: locked ? WorkbenchUtils.fieldInfo(`<p class="settings-card-lock">${escapeHtml(locked)}</p>`, 'dates-lock-info', given.packLocked() ? 'locked' : '') : '',
			rows: Object.keys(DATES).map(date => dateRows(date, values, locked)).join(''),
		});
	}

	function bindDates(body, given) {
		body.addEventListener('change', async event => {
			const date = event.target.dataset.date || event.target.dataset.dateRequired;
			if (!date) return;
			const select = body.querySelector(`[data-date="${date}"]`);
			const box = body.querySelector(`[data-date-required="${date}"]`);
			if (event.target === select) {
				// A date the report leaves out cannot be asked for, and one that
				// comes back is asked for as it was at first.
				if (box.disabled && select.value !== 'none') box.checked = DATES[date].required;
				box.disabled = select.value === 'none';
				if (box.disabled) box.checked = false;
			}
			const value = { show: select.value, required: box.checked };
			const kept = await given.saveProfile('reportDates', before => ({ ...before, [date]: value }));
			if (!kept) {
				const held = dateSetting(given.profile().reportDates, date);
				select.value = held.show;
				box.disabled = held.show === 'none';
				box.checked = !box.disabled && held.required;
			}
			if (kept !== null) Settings.saved(kept);
		});
	}

	const presentationValues = given => ({ ...Bank.REPORT_PRESENTATION, ...given.profile().reportPresentation });

	const VERSION_KEYS = ['browserVersions', 'screenReaderVersions', 'brailleVersions'];

	function versionExample(values) {
		const record = {
			browsers: [{ id: 'browser', name: 'Chrome', version: '143.0.7499.41' }],
			at: [
				{ id: 'reader', name: 'NVDA', version: '2026.2', browsers: ['browser'] },
				{ id: 'display', name: 'Cedar Braille', version: '5.3', browsers: ['browser'] },
			],
		};
		const environment = Environment.reportLines(record, { labels: WorkbenchCopy.environment.groups, presentation: values });
		return environment.map(line => `<p>${escapeHtml(line.text)}</p>`).join('');
	}

	function checkAndFindingExample(values) {
		const C = PRESENTATION;
		return `<p><strong>${C.check}</strong> ${C.checkName}${values.showCheckCriterion ? `<br><strong>${C.wcag}</strong>` : ''}</p>
			<p><strong>${C.finding}</strong> ${C.findingExample}${values.showFindingCriterion ? `<br>${C.criterion}` : ''}</p>`;
	}

	function missingDetailExample(values) {
		const C = PRESENTATION;
		return `<dl><div><dt>${C.missingDetail} – ${C.pass}</dt><dd>${values.requirePassDetail ? C.incomplete : C.pass}</dd></div>
				<div><dt>${C.missingDetail} – ${C.fail}</dt><dd>${values.requireFailDetail ? C.incomplete : C.fail}</dd></div></dl>`;
	}

	const examples = {
		versions: versionExample,
		checks: values => checkAndFindingExample(values) + missingDetailExample(values),
	};

	function presentationPage(given) {
		const C = PRESENTATION;
		return {
			id: 'report-presentation', group: 'reports', order: 0, title: C.title, icon: 'clipboardCheck',
			words: 'versions browser screen reader braille detail pass fail wcag criterion finding',
			render: () => {
				const values = presentationValues(given);
				const locked = given.locked();
				const row = key => {
					const id = `settings-report-${key}`;
					const boolean = typeof values[key] === 'boolean';
					if (locked) {
						const value = boolean ? (values[key] ? C.on : C.off) : C.levels[values[key]];
						return Settings.settingRow({
							name: C[key], hint: locked, hintId: `${id}-lock`, locked: true,
							info: key === VERSION_KEYS[0] && given.packLocked() ? 'locked' : '',
							control: `<span id="${id}" class="settings-row-value" aria-describedby="${id}-lock">${escapeHtml(value)}</span>`,
						});
					}
					const label = { requirePassDetail: C.passDetailName, requireFailDetail: C.failDetailName }[key] || C[key];
					const control = boolean
						? `<input type="checkbox" role="switch" id="${id}" data-presentation="${key}" aria-label="${escapeHtml(label)}"${values[key] ? ' checked' : ''}>
							<span class="settings-report-switch-value" aria-hidden="true"><span>${C.on}</span><span>${C.off}</span></span>`
						: `<select id="${id}" data-presentation="${key}">${Object.entries(C.levels).map(([value, label]) => `<option value="${value}"${value === values[key] ? ' selected' : ''}>${escapeHtml(label)}</option>`).join('')}</select>`;
					return Settings.settingRow({ name: C[key], controlId: id, control });
				};
				const example = (key, title = '') => Settings.card({
					title, rows: `<div class="settings-report-example" data-presentation-example="${key}" aria-live="polite">${examples[key](values)}</div>`,
				});
				return Settings.card({ title: C.versions, info: 'versions', rows: VERSION_KEYS.map(row).join('') })
					+ (locked ? '' : example('versions', C.example))
					+ Settings.card({ title: C.detail, rows: ['requirePassDetail', 'requireFailDetail'].map(row).join('') })
					+ Settings.card({ title: C.shows, info: 'printCriterion', rows: ['showCheckCriterion', 'showFindingCriterion'].map(row).join('') })
					+ (locked ? Settings.card({
						title: C.example,
						rows: `<div class="settings-report-example">${versionExample(values)}${examples.checks(values)}</div>`,
					}) : example('checks'));
			},
			bind: body => body.addEventListener('change', async event => {
				const control = event.target;
				const key = control.dataset.presentation;
				if (!key || control.disabled) return;
				const checkbox = control.type === 'checkbox';
				const value = checkbox ? control.checked : control.value;
				const kept = await given.saveProfile('reportPresentation', before => ({ ...before, [key]: value }));
				const values = presentationValues(given);
				if (!kept) control[checkbox ? 'checked' : 'value'] = values[key];
				const group = VERSION_KEYS.includes(key) ? 'versions' : 'checks';
				body.querySelector(`[data-presentation-example="${group}"]`).innerHTML = examples[group](values);
				if (kept !== null) Settings.saved(kept);
			}),
		};
	}

	function page(given) {
		return {
			id: 'version', group: 'reports', order: 1, title: COPY.title, icon: 'history',
			words: COPY.searchWords,
			rows: '.settings-row, .settings-version',
			render: () => versionCard(given) + datesHTML(given) + Settings.card({
				title: COPY.wording,
				rows: Settings.settingRow({ name: COPY.reportFormat, words: 'template word', control: Settings.steadyButton({ label: COPY.openSetup, act: 'open-report-setup' }) }),
			}),
			bind: body => {
				bindVersion(body, given);
				bindDates(body, given);
				body.querySelector('[data-act="open-report-setup"]').addEventListener('click', given.openReportSetup);
			},
		};
	}

	return Object.freeze({ COPY, page, presentationPage });
}));
