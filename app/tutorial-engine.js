/* Auditpad — the interactive tutorial's chapter walk, shared by both products.

   A tutorial is a list of chapters, each a list of steps. Everything that is
   true of any such list lives here: the position walk (start / next / back /
   skip), the repair of a stored position written by another build, the step
   reading a renderer paints, and the storage-key indirection that keeps a
   practice run off real data. What a step means — the control it outlines,
   the surface it runs on, the copy it shows — belongs to the product that
   defines the chapters.

   No browser APIs, so this loads in a page, in a service worker (global
   `FettleTutorialEngine`) and directly in Node smokes. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory();
	} else {
		root.FettleTutorialEngine = factory();
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
	'use strict';

	function copyStep(step) {
		const copy = Object.assign({}, step);
		if (Array.isArray(step.keys)) copy.keys = step.keys.map(entry => Object.assign({}, entry));
		return copy;
	}

	/* One tutorial. `chapters` is the product's own definition list: each
	   chapter carries an id, a title and a steps array, and may carry any
	   further fields its renderer reads — they travel through to the step
	   reading untouched. */
	function create(chapters) {
		const CHAPTERS = Array.isArray(chapters) ? chapters : [];

		function chapterIndex(id) {
			return CHAPTERS.findIndex(chapter => chapter.id === String(id || ''));
		}

		function chapterCount() {
			return CHAPTERS.length;
		}

		/* Repair a stored position. A position written by a newer build can
		   name a chapter this build does not carry, and a downgraded build
		   must land somewhere valid rather than throw: an unknown chapter
		   restarts at the first chapter, an out-of-range step clamps into its
		   chapter's range. Returns null when nothing is running. */
		function clamp(state) {
			if (!state || typeof state !== 'object' || !state.active) return null;
			if (!CHAPTERS.length) return null;
			let index = chapterIndex(state.chapter);
			const knownChapter = index >= 0;
			if (!knownChapter) index = 0;
			const chapter = CHAPTERS[index];
			// A step number recorded against a chapter this build does not
			// carry means nothing here, so an unknown chapter restarts at its
			// first step rather than landing at an arbitrary position.
			let step = knownChapter ? Number(state.step) : 0;
			if (!Number.isFinite(step)) step = 0;
			step = Math.floor(step);
			if (step < 0) step = 0;
			if (step > chapter.steps.length - 1) step = chapter.steps.length - 1;
			return {
				active: true,
				chapter: chapter.id,
				step,
				startedAt: state.startedAt || '',
			};
		}

		function positionAt(chapterIdx, step, startedAt) {
			return { active: true, chapter: CHAPTERS[chapterIdx].id, step, startedAt: startedAt || '' };
		}

		function start(startedAt) {
			return positionAt(0, 0, startedAt || new Date().toISOString());
		}

		// One step on. Rolls into the next chapter at its first step; past the
		// last step of the last chapter the tutorial is finished, so null.
		function next(state) {
			const here = clamp(state);
			if (!here) return null;
			const index = chapterIndex(here.chapter);
			if (here.step < CHAPTERS[index].steps.length - 1) return positionAt(index, here.step + 1, here.startedAt);
			if (index < CHAPTERS.length - 1) return positionAt(index + 1, 0, here.startedAt);
			return null;
		}

		// One step back. Rolls back to the previous chapter's last step; at the
		// very first step the position does not move.
		function back(state) {
			const here = clamp(state);
			if (!here) return null;
			const index = chapterIndex(here.chapter);
			if (here.step > 0) return positionAt(index, here.step - 1, here.startedAt);
			if (index > 0) return positionAt(index - 1, CHAPTERS[index - 1].steps.length - 1, here.startedAt);
			return here;
		}

		// The next chapter's first step. Skipping the last chapter finishes.
		function skipChapter(state) {
			const here = clamp(state);
			if (!here) return null;
			const index = chapterIndex(here.chapter);
			if (index < CHAPTERS.length - 1) return positionAt(index + 1, 0, here.startedAt);
			return null;
		}

		function isLastStep(state) {
			const here = clamp(state);
			if (!here) return false;
			const index = chapterIndex(here.chapter);
			return index === CHAPTERS.length - 1 && here.step === CHAPTERS[index].steps.length - 1;
		}

		function isActive(state) {
			return !!(state && state.active);
		}

		/* Everything a renderer needs for one position: the step's own fields,
		   the chapter it belongs to, and where it sits in the walk. The copy
		   is the renderer's to keep or discard, so a caller can never mutate a
		   chapter definition through it. */
		function stepAt(state) {
			const here = clamp(state);
			if (!here) return null;
			const index = chapterIndex(here.chapter);
			const chapter = CHAPTERS[index];
			return Object.assign(copyStep(chapter.steps[here.step]), {
				host: chapter.host || null,
				view: chapter.view || null,
				chapterId: chapter.id,
				chapterTitle: chapter.title,
				chapterNumber: index + 1,
				chapterCount: CHAPTERS.length,
				stepNumber: here.step + 1,
				stepCount: chapter.steps.length,
				last: isLastStep(here),
			});
		}

		// The steps still ahead in this chapter, as copies.
		function remainingSteps(state) {
			const here = clamp(state);
			if (!here) return [];
			const chapter = CHAPTERS[chapterIndex(here.chapter)];
			return chapter.steps.slice(here.step + 1).map(copyStep);
		}

		// A stable key for one position, so a re-render that did not move the
		// tutorial can leave focus alone.
		function stepKey(state) {
			const here = clamp(state);
			return here ? `${here.chapter}:${here.step}` : '';
		}

		function progressLine(state) {
			const position = stepAt(state);
			if (!position) return '';
			return `Chapter ${position.chapterNumber} of ${position.chapterCount} – step ${position.stepNumber} of ${position.stepCount}`;
		}

		function resumeLine(state) {
			const position = stepAt(state);
			if (!position) return '';
			return `Tutorial resumed at chapter ${position.chapterNumber} – ${position.chapterTitle}.`;
		}

		return {
			CHAPTERS,
			chapterIndex,
			chapterCount,
			clamp,
			start,
			next,
			back,
			skipChapter,
			isLastStep,
			isActive,
			stepAt,
			stepKey,
			remainingSteps,
			progressLine,
			resumeLine,
		};
	}

	/* A step may name a key its own browser holds rather than a key the
	   product chose, so the instruction carries a `{key}` placeholder and an
	   unbound variant for the case where nothing is bound. */
	function stepInstruction(position, commandKeys) {
		if (!position) return '';
		if (!position.command) return position.instruction;
		const key = String((commandKeys || {})[position.command] || '').trim();
		if (!key) return position.instructionUnbound || position.instruction;
		return position.instruction.replace('{key}', key);
	}

	/* THE isolation invariant. Every read and write of the data a tutorial
	   would otherwise touch resolves its key here: while the tutorial runs the
	   scratch key is the only one resolved, so an interrupted tutorial — a
	   crash, a closed tab, a reload — cannot have damaged the real data. */
	function storageKeyFor(tutorialActive, scratchKey, liveKey) {
		return tutorialActive ? scratchKey : liveKey;
	}

	return { create, stepInstruction, storageKeyFor };
}));
