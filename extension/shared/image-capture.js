/* Auditpad Scanner – the image copy the alt-text image reading sends.

   One image at a time, made smaller inside the extension: the longest edge
   at most MAX_EDGE pixels, drawn on white and encoded as JPEG. Two routes
   give the pixels. The first reads the image file itself from the worker,
   which sees the real image at full size whatever is drawn over the page.
   The second, used only where the file cannot be read, cuts the image out
   of a capture of the tab at its own edges; the caller supplies that cut
   and this module only makes it smaller. No route draws the image into the
   page's own canvas, and no route sends anything but the encoded copy.

   Pure apart from the primitives it is handed (fetch, createImageBitmap
   and OffscreenCanvas), so the same code runs in the worker, under Node
   with stand-ins, and in a real browser smoke. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory();
	} else {
		root.ScannerImageCapture = factory();
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
	'use strict';

	const MAX_EDGE = 1024;
	const JPEG_QUALITY = 0.85;
	// Below this many pixels on a side an image is a spacer or a tracking
	// pixel and is not sent.
	const MIN_EDGE = 24;
	// A file larger than this is refused rather than decoded.
	const MAX_BYTES = 10 * 1024 * 1024;

	const ROUTES = Object.freeze(['fetch', 'tab', 'skip']);

	/* Which route one image takes. An image drawn smaller than the minimum
	   on either side, or not drawn at all, is skipped. One with a readable address whose file has
	   loaded at a usable size is read from the file; anything else (a lazy
	   placeholder, an inline SVG, a role="img" element, an image with no
	   readable address) is cut from the tab. */
	function routeFor(image) {
		const entry = image || {};
		const drawnW = Number(entry.width) || 0;
		const drawnH = Number(entry.height) || 0;
		const measured = entry.sized === true || (drawnW > 0 && drawnH > 0);
		if (measured && (drawnW < MIN_EDGE || drawnH < MIN_EDGE)) return 'skip';
		const address = String(entry.address || '');
		const usable = /^https?:\/\//i.test(address) || /^data:image\//i.test(address);
		if (!usable) return 'tab';
		const naturalW = Number(entry.naturalWidth) || 0;
		const naturalH = Number(entry.naturalHeight) || 0;
		if (entry.loaded === false) return 'tab';
		if (naturalW && naturalH && (naturalW < MIN_EDGE || naturalH < MIN_EDGE)) return 'tab';
		return 'fetch';
	}

	// The drawn size of a copy whose longest edge is at most maxEdge.
	function fittedSize(width, height, maxEdge) {
		const edge = Number(maxEdge) || MAX_EDGE;
		const w = Math.max(1, Math.round(Number(width) || 1));
		const h = Math.max(1, Math.round(Number(height) || 1));
		const scale = Math.min(1, edge / Math.max(w, h));
		return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
	}

	function base64Of(buffer) {
		const bytes = new Uint8Array(buffer);
		let binary = '';
		for (let i = 0; i < bytes.length; i += 0x8000) {
			binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
		}
		if (typeof btoa === 'function') return btoa(binary);
		return Buffer.from(binary, 'binary').toString('base64');
	}

	function fail(reason) {
		return { ok: false, reason };
	}

	/* The encoded copy of the image at `address`: a web address the worker
	   may read, or a data URI such as a cut from a tab capture. Anything that
	   is not an image, is too large to decode, or decodes smaller than the
	   minimum is a failure with a reason, never pixels. */
	async function copyFrom(address, primitives) {
		const tools = primitives || {};
		const source = String(address || '');
		if (!/^https?:\/\//i.test(source) && !/^data:image\//i.test(source)) return fail('no-address');
		let response;
		try {
			response = await tools.fetch(source, { credentials: 'omit', redirect: 'follow', signal: tools.signal });
		} catch (err) {
			return fail(tools.signal && tools.signal.aborted ? 'aborted' : 'unreadable');
		}
		if (!response || !response.ok) return fail('unreadable');
		const declared = Number(response.headers && response.headers.get ? response.headers.get('content-length') : 0) || 0;
		if (declared > MAX_BYTES) return fail('too-large');
		let blob;
		try { blob = await response.blob(); } catch (err) { return fail('unreadable'); }
		const type = String((blob && blob.type) || (response.headers && response.headers.get ? response.headers.get('content-type') : '') || '').toLowerCase();
		if (!type.startsWith('image/')) return fail('not-an-image');
		if (!blob.size) return fail('unreadable');
		if (blob.size > MAX_BYTES) return fail('too-large');
		let bitmap;
		try { bitmap = await tools.createImageBitmap(blob); } catch (err) { return fail('undecodable'); }
		try {
			if (bitmap.width < MIN_EDGE || bitmap.height < MIN_EDGE) return fail('too-small');
			const size = fittedSize(bitmap.width, bitmap.height, MAX_EDGE);
			const canvas = new tools.OffscreenCanvas(size.width, size.height);
			const context = canvas.getContext('2d');
			// Transparent pixels would turn black as JPEG.
			context.fillStyle = '#ffffff';
			context.fillRect(0, 0, size.width, size.height);
			context.drawImage(bitmap, 0, 0, bitmap.width, bitmap.height, 0, 0, size.width, size.height);
			const encoded = await canvas.convertToBlob({ type: 'image/jpeg', quality: JPEG_QUALITY });
			const data = `data:image/jpeg;base64,${base64Of(await encoded.arrayBuffer())}`;
			return { ok: true, data, width: size.width, height: size.height };
		} catch (err) {
			return fail('undecodable');
		} finally {
			if (bitmap && typeof bitmap.close === 'function') bitmap.close();
		}
	}

	return Object.freeze({
		MAX_EDGE,
		JPEG_QUALITY,
		MIN_EDGE,
		MAX_BYTES,
		ROUTES,
		routeFor,
		fittedSize,
		copyFrom,
	});
}));
