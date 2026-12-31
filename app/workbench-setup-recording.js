/* Auditpad Workbench – what a report setup takes from a recording of an audit:
   still pictures from the video, and what was said from its transcript.

   - readVideo(file, host) opens the video on this page and gives
     { stills, passages: [], speakers: [] }, each still { at, held, image }:
     the second it shows, how many seconds the screen stayed like it, and a
     JPEG data address. It rejects where the browser can't play the file.
   - readTranscript(text) gives { stills: [], passages, speakers } from a
     WebVTT or SubRip file, each passage { at, text } a sentence. `speakers`
     are the names the transcript gives the people talking, which never stay
     in a passage.
   - pickMoments(samples, limit) chooses which moments of a video to keep.

   The video itself is read where it is and never copied, stored or sent.

   UMD: browser global `WorkbenchSetupRecording`, module in Node. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) module.exports = factory();
	else root.WorkbenchSetupRecording = factory();
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
	'use strict';

	const VIDEO_FILE = /\.(?:webm|mp4|m4v|mov|ogv)$/i;
	const TRANSCRIPT_FILE = /\.(?:vtt|srt)$/i;
	const STILLS = 12;
	// Wide enough to read a document's body text in a full-screen recording.
	const STILL_WIDTH = 1280;
	const QUALITY = 0.72;
	// Looking at a video: how many moments at most, and how close together.
	const LOOKS = 300;
	const CLOSEST = 1;
	const SEEK_LIMIT = 15000;
	const THUMB = Object.freeze({ width: 96, height: 54 });
	// The difference in grey that counts a cell as changed, and the share of
	// cells that makes another screen of it rather than typing or a pointer. Two
	// pages of one document differ in under a tenth of the cells.
	const CELL_CHANGED = 20;
	const ANOTHER_SCREEN = 0.03;
	const SAME_AGAIN = 0.02;
	const LONGEST_PASSAGE = 200;

	// ---- pictures ----

	function changed(a, b) {
		let cells = 0;
		for (let at = 0; at < a.length; at += 1) if (Math.abs(a[at] - b[at]) > CELL_CHANGED) cells += 1;
		return cells / a.length;
	}

	/* The moments to keep of `samples`, each { at, held, thumb }, as
	   { at, held } in time order. A screen that stays much the same is kept
	   once, as it was last seen, since a document is fullest then. Where there
	   are more screens than `limit`, those shown longest are kept. */
	function pickMoments(samples, limit) {
		let scenes = [];
		samples.forEach(sample => {
			const last = scenes[scenes.length - 1];
			const same = last && changed(last.thumb, sample.thumb) < ANOTHER_SCREEN ? last : scenes.find(scene => changed(scene.thumb, sample.thumb) < SAME_AGAIN);
			scenes = scenes.filter(scene => scene !== same).concat({ at: sample.at, held: sample.held + (same ? same.held : 0), thumb: sample.thumb });
		});
		return scenes.slice().sort((a, b) => b.held - a.held || a.at - b.at).slice(0, limit)
			.sort((a, b) => a.at - b.at).map(({ at, held }) => ({ at, held }));
	}

	/* `host` is { window, going(), seen(share) }; reading stops once `going`
	   is false, and `seen` gets the share of the video looked at so far. */
	async function readVideo(file, host) {
		const view = host.window;
		const doc = view.document;
		const address = view.URL.createObjectURL(file);
		const video = doc.createElement('video');
		video.muted = true;
		video.preload = 'auto';
		video.playsInline = true;
		const until = (event, start) => new Promise((resolve, reject) => {
			let timer = 0;
			const end = (settle, value) => {
				view.clearTimeout(timer);
				video.removeEventListener(event, done);
				video.removeEventListener('error', failed);
				settle(value);
			};
			const done = () => end(resolve);
			const failed = () => end(reject, new Error('The browser cannot play this video.'));
			timer = view.setTimeout(failed, SEEK_LIMIT);
			video.addEventListener(event, done);
			video.addEventListener('error', failed);
			start();
		});
		const goTo = async at => {
			if (!host.going()) throw new Error('Reading the video was stopped.');
			await until('seeked', () => { video.currentTime = at; });
		};
		const draw = (width, height) => {
			const canvas = doc.createElement('canvas');
			canvas.width = width;
			canvas.height = height;
			const context = canvas.getContext('2d', { willReadFrequently: true });
			context.drawImage(video, 0, 0, width, height);
			return { canvas, context };
		};
		try {
			await until('loadeddata', () => { video.src = address; });
			// A recording made in a browser gives no length until it is sought
			// past its end.
			if (!Number.isFinite(video.duration)) await goTo(Number.MAX_SAFE_INTEGER);
			const length = Number.isFinite(video.duration) ? video.duration : video.currentTime;
			if (!video.videoWidth || !(length > 0)) throw new Error('The video has no picture.');
			const step = Math.max(CLOSEST, length / LOOKS);
			const samples = [];
			for (let at = Math.min(step, length) / 2; at < length; at += step) {
				await goTo(at);
				const { data } = draw(THUMB.width, THUMB.height).context.getImageData(0, 0, THUMB.width, THUMB.height);
				const thumb = new Uint8Array(THUMB.width * THUMB.height);
				for (let cell = 0; cell < thumb.length; cell += 1) thumb[cell] = (data[cell * 4] * 3 + data[cell * 4 + 1] * 6 + data[cell * 4 + 2]) / 10;
				samples.push({ at, held: step, thumb });
				host.seen(at / length);
			}
			const scale = Math.min(1, STILL_WIDTH / video.videoWidth);
			const stills = [];
			for (const moment of pickMoments(samples, STILLS)) {
				await goTo(moment.at);
				const { canvas } = draw(Math.round(video.videoWidth * scale), Math.round(video.videoHeight * scale));
				stills.push({ at: moment.at, held: moment.held, image: canvas.toDataURL('image/jpeg', QUALITY) });
			}
			return { stills, passages: [], speakers: [] };
		} finally {
			video.removeAttribute('src');
			video.load();
			view.URL.revokeObjectURL(address);
		}
	}

	// ---- speech ----

	const CUE = /^\s*(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})\s+-->/;
	const ENTITIES = Object.freeze({ '&amp;': '&', '&lt;': '<', '&gt;': '>', '&nbsp;': ' ', '&lrm;': '', '&rlm;': '' });

	/* The lines of a cue with who said them taken off: WebVTT's <v Name>, or
	   "Name:" in front of a line. */
	function spoken(lines, speakers) {
		const note = name => { const clean = name.trim(); if (clean && !speakers.includes(clean)) speakers.push(clean); };
		return lines.map(line => line
			.replace(/<v(?:\.[^\s>]*)?\s+([^>]+)>/g, (_, name) => { note(name); return ''; })
			.replace(/<[^>]*>/g, '')
			.replace(/&(?:amp|lt|gt|nbsp|lrm|rlm);/g, found => ENTITIES[found])
			.replace(/^\s*[-–]?\s*(\p{Lu}[\p{L}\p{N}.'’-]*(?: \p{Lu}[\p{L}\p{N}.'’-]*){0,3}(?: \d+)?)\s*:\s+/u, (_, name) => { note(name); return ''; })).join(' ').replace(/\s+/g, ' ').trim();
	}

	function readTranscript(text) {
		const speakers = [];
		const cues = [];
		String(text || '').replace(/^﻿/, '').replace(/\r\n?/g, '\n').split(/\n{2,}/).forEach(block => {
			const lines = block.split('\n');
			const timed = lines.findIndex(line => CUE.test(line));
			if (timed < 0) return;
			const [, hours, minutes, seconds, parts] = CUE.exec(lines[timed]);
			const words = spoken(lines.slice(timed + 1), speakers);
			if (words) cues.push({ at: Number(hours || 0) * 3600 + Number(minutes) * 60 + Number(seconds) + Number(`0.${parts}`), text: words });
		});
		// A sentence can run over several cues, and a cue hold several.
		const passages = [];
		let open = null;
		const close = () => { if (open) passages.push(open); open = null; };
		cues.forEach(cue => cue.text.split(/(?<=[.?!])\s+/).forEach(piece => {
			if (open && open.text.length + piece.length >= LONGEST_PASSAGE) close();
			if (open) open.text += ` ${piece}`;
			else open = { at: cue.at, text: piece };
			if (/[.?!]["”’)]?$/.test(piece)) close();
		}));
		close();
		return { stills: [], passages, speakers };
	}

	/* Whether a transcript writes its sentences with capitals. Names can't be
	   told from other words in one that doesn't. */
	function hasCapitals(passages) {
		const opened = passages.filter(passage => /^["“‘(]?\p{L}/u.test(passage.text));
		const capital = opened.filter(passage => /^["“‘(]?\p{Lu}/u.test(passage.text));
		const shouted = opened.filter(passage => passage.text.length > 8 && passage.text === passage.text.toUpperCase());
		return opened.length > 0 && capital.length >= opened.length * 0.6 && shouted.length < opened.length * 0.3;
	}

	// A moment as a player shows it, such as 4:05 or 1:02:09.
	function clock(seconds) {
		const whole = Math.floor(seconds);
		const two = value => String(value).padStart(2, '0');
		const hours = Math.floor(whole / 3600);
		const minutes = Math.floor(whole / 60) % 60;
		return hours ? `${hours}:${two(minutes)}:${two(whole % 60)}` : `${minutes}:${two(whole % 60)}`;
	}

	const isVideo = name => VIDEO_FILE.test(name);
	const isTranscript = name => TRANSCRIPT_FILE.test(name);

	return Object.freeze({ isVideo, isTranscript, readVideo, readTranscript, pickMoments, hasCapitals, clock });
}));
