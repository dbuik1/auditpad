/* Applies the Workbench's stored theme and reading settings before first
   paint. The hosted pages share the Workbench's origin, so its stored
   choices reach them. Theme: 'system', 'light' or 'dark'; only an explicit
   light or dark is set here, and System leaves each page's media query to
   follow the operating system. Reading settings need ../reading-settings.js
   loaded first. The script reads the choices and writes nothing, so a page
   that loads it still stores nothing on the device. Load it with a plain
   blocking script tag in the head, before the stylesheets, or the page
   paints once in the wrong scheme. */
(function () {
	try {
		var stored = window.localStorage.getItem('a11yTheme');
		if (stored === 'dark' || stored === 'light') document.documentElement.dataset.theme = stored;
		if (window.ReadingSettings) window.ReadingSettings.apply(document.documentElement, window.localStorage.getItem('a11yReadingSettings'));
	} catch (e) { /* storage blocked: the operating system setting applies */ }
})();
