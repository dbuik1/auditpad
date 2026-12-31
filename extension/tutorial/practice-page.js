(function () {
	'use strict';
	const opener = document.getElementById('open-library-notice');
	const dialog = document.getElementById('library-notice-dialog');
	const closer = document.getElementById('close-library-notice');
	if (!opener || !dialog || typeof dialog.showModal !== 'function') return;
	opener.addEventListener('click', () => {
		if (!dialog.open) dialog.showModal();
	});
	if (closer) {
		closer.addEventListener('click', () => dialog.close());
	}
}());
