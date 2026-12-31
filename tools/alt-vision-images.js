/* Auditpad — draw the invented images of the alt-text image reading's
   development set, as PNG, in plain Node.

   Developer tooling only; no product file loads this. Each fixture image is
   described in its fixture record as a few shapes on a plain background –
   bars, rectangles, circles, polygons, lines and capital-letter text in a
   built-in 5 by 7 pixel face – so the set needs no binary files and no
   image library, and what each image shows is written down beside its
   label. The encoder writes 8-bit RGB PNG with zlib, which Node carries.

   Used by tools/eval_alt_vision.js and by the browser capture smoke. */
'use strict';

const zlib = require('zlib');

// The 5 by 7 face: one string of five bits per row, top row first.
const GLYPHS = Object.freeze({
	A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
	B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
	C: ['01110', '10001', '10000', '10000', '10000', '10001', '01110'],
	D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
	E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
	F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
	G: ['01110', '10001', '10000', '10111', '10001', '10001', '01111'],
	H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
	I: ['01110', '00100', '00100', '00100', '00100', '00100', '01110'],
	J: ['00111', '00010', '00010', '00010', '00010', '10010', '01100'],
	K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
	L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
	M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
	N: ['10001', '10001', '11001', '10101', '10011', '10001', '10001'],
	O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
	P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
	Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
	R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
	S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
	T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
	U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
	V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
	W: ['10001', '10001', '10001', '10101', '10101', '10101', '01010'],
	X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
	Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
	Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
	0: ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
	1: ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
	2: ['01110', '10001', '00001', '00010', '00100', '01000', '11111'],
	3: ['11111', '00010', '00100', '00010', '00001', '10001', '01110'],
	4: ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
	5: ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
	6: ['00110', '01000', '10000', '11110', '10001', '10001', '01110'],
	7: ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
	8: ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
	9: ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
	' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
	'.': ['00000', '00000', '00000', '00000', '00000', '01100', '01100'],
	',': ['00000', '00000', '00000', '00000', '01100', '00100', '01000'],
	'%': ['11000', '11001', '00010', '00100', '01000', '10011', '00011'],
	'-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
	':': ['00000', '01100', '01100', '00000', '01100', '01100', '00000'],
	'!': ['00100', '00100', '00100', '00100', '00100', '00000', '00100'],
	'/': ['00001', '00001', '00010', '00100', '01000', '10000', '10000'],
});

// The most pixels one fixture image may hold, so a mistyped size cannot
// exhaust memory.
const MAX_PIXELS = 2048 * 2048;

function colourOf(value) {
	const hex = /^#?([0-9a-f]{6})$/i.exec(String(value || ''));
	if (!hex) return [0, 0, 0];
	const number = parseInt(hex[1], 16);
	return [(number >> 16) & 255, (number >> 8) & 255, number & 255];
}

function createCanvas(width, height, background) {
	const w = Math.max(1, Math.floor(Number(width) || 1));
	const h = Math.max(1, Math.floor(Number(height) || 1));
	if (w * h > MAX_PIXELS) throw new Error(`A fixture image of ${w} by ${h} pixels is larger than allowed.`);
	const pixels = new Uint8Array(w * h * 3);
	const canvas = { width: w, height: h, pixels };
	fillRect(canvas, 0, 0, w, h, colourOf(background || '#ffffff'));
	return canvas;
}

function setPixel(canvas, x, y, rgb) {
	if (x < 0 || y < 0 || x >= canvas.width || y >= canvas.height) return;
	const at = (y * canvas.width + x) * 3;
	canvas.pixels[at] = rgb[0];
	canvas.pixels[at + 1] = rgb[1];
	canvas.pixels[at + 2] = rgb[2];
}

function fillRect(canvas, x, y, w, h, rgb) {
	const x0 = Math.max(0, Math.round(x));
	const y0 = Math.max(0, Math.round(y));
	const x1 = Math.min(canvas.width, Math.round(x + w));
	const y1 = Math.min(canvas.height, Math.round(y + h));
	for (let row = y0; row < y1; row += 1) {
		for (let col = x0; col < x1; col += 1) setPixel(canvas, col, row, rgb);
	}
}

function fillCircle(canvas, cx, cy, r, rgb) {
	for (let row = Math.floor(cy - r); row <= Math.ceil(cy + r); row += 1) {
		for (let col = Math.floor(cx - r); col <= Math.ceil(cx + r); col += 1) {
			if ((col - cx) ** 2 + (row - cy) ** 2 <= r * r) setPixel(canvas, col, row, rgb);
		}
	}
}

// Even-odd fill of a closed polygon, sampled at pixel centres.
function fillPolygon(canvas, points, rgb) {
	if (!Array.isArray(points) || points.length < 3) return;
	const ys = points.map(point => point[1]);
	for (let row = Math.max(0, Math.floor(Math.min(...ys))); row <= Math.min(canvas.height - 1, Math.ceil(Math.max(...ys))); row += 1) {
		const y = row + 0.5;
		const crossings = [];
		for (let i = 0; i < points.length; i += 1) {
			const [x1, y1] = points[i];
			const [x2, y2] = points[(i + 1) % points.length];
			if ((y1 <= y && y2 > y) || (y2 <= y && y1 > y)) crossings.push(x1 + ((y - y1) / (y2 - y1)) * (x2 - x1));
		}
		crossings.sort((a, b) => a - b);
		for (let i = 0; i + 1 < crossings.length; i += 2) {
			for (let col = Math.max(0, Math.ceil(crossings[i] - 0.5)); col <= Math.min(canvas.width - 1, Math.floor(crossings[i + 1] - 0.5)); col += 1) {
				setPixel(canvas, col, row, rgb);
			}
		}
	}
}

function drawLine(canvas, x1, y1, x2, y2, width, rgb) {
	const steps = Math.max(1, Math.ceil(Math.hypot(x2 - x1, y2 - y1)));
	const radius = Math.max(0.5, (Number(width) || 1) / 2);
	for (let i = 0; i <= steps; i += 1) {
		const t = i / steps;
		fillCircle(canvas, x1 + (x2 - x1) * t, y1 + (y2 - y1) * t, radius, rgb);
	}
}

// The points of a five-pointed star.
function starPoints(cx, cy, outer, inner) {
	const points = [];
	for (let i = 0; i < 10; i += 1) {
		const radius = i % 2 === 0 ? outer : inner;
		const angle = -Math.PI / 2 + (i * Math.PI) / 5;
		points.push([cx + radius * Math.cos(angle), cy + radius * Math.sin(angle)]);
	}
	return points;
}

// Capital letters, digits and a little punctuation; anything else draws
// as a space. `scale` is the size of one font pixel.
function drawText(canvas, x, y, value, scale, rgb) {
	const size = Math.max(1, Math.floor(Number(scale) || 1));
	String(value || '').toUpperCase().split('').forEach((char, index) => {
		const glyph = GLYPHS[char] || GLYPHS[' '];
		const left = x + index * 6 * size;
		glyph.forEach((row, rowIndex) => {
			row.split('').forEach((bit, colIndex) => {
				if (bit === '1') fillRect(canvas, left + colIndex * size, y + rowIndex * size, size, size, rgb);
			});
		});
	});
}

function textWidth(value, scale) {
	return String(value || '').length * 6 * Math.max(1, Math.floor(Number(scale) || 1));
}

/* One fixture's drawing: { width, height, background, shapes: [...] },
   where each shape is one of
     { rect: [x, y, w, h], colour }
     { circle: [cx, cy, r], colour }
     { polygon: [[x, y], ...], colour }
     { line: [x1, y1, x2, y2], width, colour }
     { star: [cx, cy, outer], filled, colour }
     { text: 'WORDS', at: [x, y], scale, colour }
     { bars: [values], box: [x, y, w, h], colour }   a bar chart on a baseline */
function render(drawing) {
	const spec = drawing || {};
	const canvas = createCanvas(spec.width, spec.height, spec.background);
	(spec.shapes || []).forEach(shape => {
		const rgb = colourOf(shape.colour);
		if (shape.rect) fillRect(canvas, ...shape.rect, rgb);
		else if (shape.circle) fillCircle(canvas, ...shape.circle, rgb);
		else if (shape.polygon) fillPolygon(canvas, shape.polygon, rgb);
		else if (shape.line) drawLine(canvas, ...shape.line, shape.width, rgb);
		else if (shape.star) {
			const [cx, cy, outer] = shape.star;
			const points = starPoints(cx, cy, outer, outer * 0.45);
			if (shape.filled === false) {
				points.forEach((point, index) => {
					const next = points[(index + 1) % points.length];
					drawLine(canvas, point[0], point[1], next[0], next[1], 2, rgb);
				});
			} else fillPolygon(canvas, points, rgb);
		} else if (shape.text !== undefined) drawText(canvas, shape.at[0], shape.at[1], shape.text, shape.scale, rgb);
		else if (shape.bars) {
			const [x, y, w, h] = shape.box;
			const values = shape.bars.map(Number);
			const top = Math.max(1, ...values);
			const slot = w / values.length;
			values.forEach((value, index) => {
				const barHeight = (value / top) * (h - 4);
				fillRect(canvas, x + index * slot + slot * 0.15, y + h - barHeight, slot * 0.7, barHeight, rgb);
			});
			fillRect(canvas, x, y + h, w, 2, colourOf('#222222'));
		}
	});
	return canvas;
}

const CRC_TABLE = (() => {
	const table = new Uint32Array(256);
	for (let n = 0; n < 256; n += 1) {
		let c = n;
		for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		table[n] = c >>> 0;
	}
	return table;
})();

function crc32(buffer) {
	let c = 0xffffffff;
	for (let i = 0; i < buffer.length; i += 1) c = CRC_TABLE[(c ^ buffer[i]) & 255] ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
	const length = Buffer.alloc(4);
	length.writeUInt32BE(data.length);
	const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
	const crc = Buffer.alloc(4);
	crc.writeUInt32BE(crc32(body));
	return Buffer.concat([length, body, crc]);
}

function encodePng(canvas) {
	const header = Buffer.alloc(13);
	header.writeUInt32BE(canvas.width, 0);
	header.writeUInt32BE(canvas.height, 4);
	header[8] = 8; // bit depth
	header[9] = 2; // colour type: RGB
	const stride = canvas.width * 3;
	const raw = Buffer.alloc((stride + 1) * canvas.height);
	for (let row = 0; row < canvas.height; row += 1) {
		raw[row * (stride + 1)] = 0; // no filter
		Buffer.from(canvas.pixels.buffer, canvas.pixels.byteOffset + row * stride, stride).copy(raw, row * (stride + 1) + 1);
	}
	return Buffer.concat([
		Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
		chunk('IHDR', header),
		chunk('IDAT', zlib.deflateSync(raw)),
		chunk('IEND', Buffer.alloc(0)),
	]);
}

function pngDataUri(drawing) {
	return `data:image/png;base64,${encodePng(render(drawing)).toString('base64')}`;
}

module.exports = {
	GLYPHS,
	MAX_PIXELS,
	colourOf,
	render,
	encodePng,
	pngDataUri,
	textWidth,
	crc32,
};
