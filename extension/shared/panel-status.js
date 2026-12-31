/* Auditpad Scanner – one live status line per action. The buttons alongside
   a failure must stay outside the live region. */
(function (root) {
	'use strict';

	function create(icon, fallback) {
		const failures = new WeakMap();
		const openers = new WeakMap();
		const context = line => line.closest('[data-finding-id], .helper-card, [role="dialog"], [role="tabpanel"], main') || document;
		document.addEventListener('click', event => {
			const button = event.target.closest?.('button, summary, input, select');
			if (button && !button.closest('.panel-failure')) openers.set(context(button), button);
		}, true);

		function usable(control) {
			const closed = control?.closest('details:not([open])');
			return control?.isConnected && !control.disabled && !control.closest('[hidden], [inert]')
				&& (!closed || closed.querySelector('summary')?.contains(control));
		}

		function clear(line) {
			const failure = failures.get(line);
			if (!failure) return;
			if (failure.card?.contains(document.activeElement)) failure.restore();
			failure.card?.remove();
			failures.delete(line);
			line.classList.remove('failure-announcement');
		}

		function restoreIn(container) {
			container.querySelectorAll('.is-error[role="status"]').forEach(line => {
				if (line.textContent) show(line, line.textContent, true);
			});
		}

		function show(line, message, error, options = {}) {
			if (!line) return;
			const text = String(message || '');
			const format = options.format || (value => [value]);
			const old = failures.get(line);
			if (old && error && old.text === text && !options.repeat) return;
			clear(line);
			line.classList.toggle('is-error', !!error);
			if (line.textContent !== text) line.replaceChildren(...format(text));
			if (!text || !error) return;

			const scan = line.id === 'scan-status' || line.dataset.role === 'guided-scan-status';
			const target = options.target || (scan ? (line.id === 'scan-status' ? document.getElementById('scan-btn')
				: line.parentElement.querySelector('[data-guided-scan-page]')) : openers.get(context(line)));
			const card = document.createElement('span');
			card.className = 'coverage-callout is-fail panel-failure';
			card.innerHTML = icon('warning', 'banner-icon');
			// The original live region already contains the complete error.
			const visual = document.createElement('span');
			visual.setAttribute('aria-hidden', 'true');
			const heading = document.createElement('strong');
			heading.className = 'banner-title';
			const parts = text.match(/^(.{1,90}?)(?: – |[.!?]\s+)(.+)$/s);
			const scope = line.closest('[role="dialog"]') ? 'Check the settings'
				: line.closest('.helper-card') ? 'The tool could not finish'
				: line.closest('[data-finding-id]') ? 'Check the finding' : 'Could not finish this action';
			heading.append(...format(parts ? parts[1] : scope));
			const detail = parts ? parts[2] : text;
			visual.append(heading, ...format(detail.charAt(0).toUpperCase() + detail.slice(1)));
			card.append(visual);
			const actions = document.createElement('span');
			actions.className = 'scan-actions';
			const dismiss = document.createElement('button');
			dismiss.type = 'button';
			dismiss.className = 'btn btn-ghost btn-sm';
			dismiss.textContent = 'Dismiss';
			const restore = () => {
				const next = usable(target) ? target : fallback(line);
				next?.focus();
			};
			dismiss.onclick = () => {
				restore();
				clear(line);
				failures.set(line, { text });
				line.textContent = '';
				line.classList.remove('is-error');
			};
			const returnLabel = target?.textContent?.trim().replace(/\s+/g, ' ');
			if (options.retry !== false && (scan || options.action || (returnLabel && returnLabel.length <= 45 && !target.closest('[role="menu"]')))) {
				const action = document.createElement('button');
				action.type = 'button';
				action.className = 'btn btn-secondary btn-sm';
				action.textContent = options.label || (scan ? 'Scan again' : `Back to ${returnLabel}`);
				action.onclick = event => {
					restore();
					if (scan || options.action) {
						clear(line);
						if (options.action) options.action(event);
						else target?.click();
					}
				};
				actions.append(action);
			}
			actions.append(dismiss);
			card.append(actions);
			line.classList.add('failure-announcement');
			line.after(card);
			failures.set(line, { card, restore, text });
			if (document.activeElement === document.body && target?.disabled) dismiss.focus();
		}
		return { clear, show, restoreIn };
	}

	root.ScannerPanelStatus = { create };
})(globalThis);
