// Opens a page of the Workbench's Settings window the way an auditor does:
// the header's Settings control for the current mode, then the page's entry in
// the list. `key` is the page's id, or one of the names in `ids` below.
// Returns false when the page is not in the list.
//
// Usage in jsdom:
//   const { openSettingsPage, closeSettings } = require('./helpers/settings-pages');
//   openSettingsPage(document, 'ai');
//   closeSettings(document);
// In a browser, evaluate `openSettingsPageScript('ai')`.
'use strict';

function openSettingsPage(document, key) {
	const ids = { workspace: 'screen', organisation: 'team' };
	const view = document.defaultView;
	const click = element => element.dispatchEvent(new view.MouseEvent('click', { bubbles: true, cancelable: true }));
	const linear = document.getElementById('linear-workspace-settings-btn');
	const opener = linear && !linear.hidden && !linear.closest('[hidden]')
		&& view.getComputedStyle(linear).display !== 'none' ? linear : document.getElementById('settings-btn');
	if (!opener) return false;
	click(opener);
	const entry = document.querySelector(`[data-settings-tab="${ids[key] || key}"]`);
	if (!entry) return false;
	click(entry);
	return true;
}

function closeSettings(document) {
	document.querySelector('.settings-close').click();
}

// The same steps as one browser expression that returns true once the page's
// entry has been pressed.
function openSettingsPageScript(key) {
	return `(${openSettingsPage.toString()})(document, ${JSON.stringify(key)})`;
}

module.exports = { openSettingsPage, openSettingsPageScript, closeSettings };
