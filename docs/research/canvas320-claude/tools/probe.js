// Injected before the app. Records input receipt and main canvas submission.
// The oracle below reimplements composition and display without app code.
(() => {
	const now = () => performance.now();
	const log = (window.log = { renders: [], events: [], ticks: [], puts: [], saves: [], fails: [], checks: 0, maxDiff: 0 });
	window.phase = 'boot';
	window.verify = false;
	for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'keydown', 'click'])
		addEventListener(
			type,
			(e) => {
				if (type === 'pointermove' && !e.buttons) return;
				const list = e.getCoalescedEvents?.() ?? [];
				log.events.push({
					type, phase, t: now(), stamp: e.timeStamp, trusted: e.isTrusted, kind: e.pointerType,
					xy: (list.length ? list : [e]).map((p) => [p.clientX, p.clientY])
				});
			},
			true
		);
	const put = IDBObjectStore.prototype.put;
	IDBObjectStore.prototype.put = function (...args) {
		if (this.name === 'documents') {
			const row = { phase, t: now() };
			log.saves.push(row);
			this.transaction.addEventListener('complete', () => (row.done = now()));
			this.transaction.addEventListener('abort', () => (row.aborted = true));
		}
		return put.apply(this, args);
	};
	window.tick = () => {
		if (phase !== 'play') return;
		requestAnimationFrame((t) => {
			log.ticks.push(t);
			tick();
		});
	};

	const f = Math.fround;
	const u8 = (v) => Math.floor(v + 0.5);
	/** Independent f32 source-over of all visible pixel layers. */
	window.compose = (doc, frame) => {
		const layers = doc.layers_metadata();
		const out = new Uint8Array(doc.width * doc.height * 4);
		layers.forEach((layer, l) => {
			if (!layer.visible) return;
			const src = doc.cel_pixels_at(l, frame);
			const opacity = f(layer.opacity);
			for (let i = 0; i < out.length; i += 4) {
				const sa = f(f(src[i + 3] / 255) * opacity);
				if (sa === 0) continue;
				if (sa === 1) {
					for (let c = 0; c < 4; c++) out[i + c] = src[i + c];
					continue;
				}
				const da = f(out[i + 3] / 255), rest = f(1 - sa);
				const oa = f(sa + f(da * rest));
				for (let c = 0; c < 3; c++) {
					const s = f(f(src[i + c] / 255) * sa);
					const d = f(f(f(out[i + c] / 255) * da) * rest);
					out[i + c] = u8(f(f(f(s + d) / oa) * 255));
				}
				out[i + 3] = u8(f(oa * 255));
			}
		});
		return out;
	};
	const neighbours = new Map();
	/** Only the active frame is ever edited, so neighbouring composites can be kept. */
	function neighbour(doc, id) {
		if (!neighbours.has(id)) neighbours.set(id, compose(doc, id));
		return neighbours.get(id);
	}
	/** Expected display colour per artwork pixel, at integer scale, on the checker. */
	function expected(doc, frame, viewport, playing) {
		const { width: w, height: h } = doc;
		const art = compose(doc, frame);
		const ghosts = [];
		if (viewport.showOnionSkin && !playing) {
			const ids = doc.frames_metadata().map((x) => x.id), at = ids.indexOf(frame);
			if (ids[at - 1]) ghosts.push([neighbour(doc, ids[at - 1]), [229, 72, 77]]);
			if (ids[at + 1]) ghosts.push([neighbour(doc, ids[at + 1]), [59, 130, 246]]);
		}
		const out = new Float64Array(w * h * 3);
		for (let p = 0; p < w * h; p++)
			for (let c = 0; c < 3; c++) {
				let v = ((p % w) + Math.floor(p / w)) % 2 ? 224 : 255;
				for (const [g, tint] of ghosts) {
					const a = (g[p * 4 + 3] / 255) * 0.4;
					v = v * (1 - a) + (g[p * 4 + c] * 0.4 + tint[c] * 0.6) * a;
				}
				const a = art[p * 4 + 3] / 255;
				out[p * 3 + c] = v * (1 - a) + art[p * 4 + c] * a;
			}
		return { art, out };
	}
	/**
	 * Same layering rebuilt here from the oracle's own pixels, on a fresh Canvas2D.
	 * It shares the browser's 8-bit rounding, so the comparison with the app is exact.
	 */
	function replay(doc, frame, art, vp, W, H, s, ox, oy) {
		const { width: w, height: h } = doc;
		const make = (width, height) => new OffscreenCanvas(width, height).getContext('2d');
		const raster = (px) => {
			const c = make(w, h);
			c.putImageData(new ImageData(new Uint8ClampedArray(px), w, h), 0, 0);
			return c;
		};
		const out = make(W, H);
		out.imageSmoothingEnabled = false;
		out.translate(ox, oy);
		const checker = new Uint8Array(w * h * 4).fill(255);
		for (let p = 0; p < w * h; p++) if (((p % w) + Math.floor(p / w)) % 2) checker.fill(224, p * 4, p * 4 + 3);
		out.drawImage(raster(checker).canvas, 0, 0, w * s, h * s);
		const ids = doc.frames_metadata().map((x) => x.id), at = ids.indexOf(frame);
		for (const [step, tint] of [[-1, '#E5484D'], [1, '#3B82F6']]) {
			if (!ids[at + step]) continue;
			const g = raster(neighbour(doc, ids[at + step]));
			g.globalCompositeOperation = 'source-atop';
			g.globalAlpha = 0.6;
			g.fillStyle = tint;
			g.fillRect(0, 0, w, h);
			out.globalAlpha = 0.4;
			out.drawImage(g.canvas, 0, 0, w * s, h * s);
			out.globalAlpha = 1;
		}
		out.drawImage(raster(art).canvas, 0, 0, w * s, h * s);
		return out.getImageData(0, 0, W, H).data;
	}
	window.audit = (ctx, tag) => {
		const tab = ws.activeTab, doc = tab.document, vp = tab.viewport;
		const play = tab.playheadFrameId, frame = play ?? doc.active_frame_id();
		const { art, out } = expected(doc, frame, vp, !!play);
		const actual = play ? doc.composite_at(play) : doc.composite();
		let rgba = 0;
		for (let i = 0; i < art.length; i++) if (art[i] !== actual[i]) rgba++;
		const { width: W, height: H } = ctx.canvas;
		const shown = ctx.getImageData(0, 0, W, H).data;
		const s = Math.round(vp.pixelSize * vp.zoom), ox = Math.round(vp.panX), oy = Math.round(vp.panY);
		let worst = 0, outside = 0, seen = 0;
		for (let y = 0; y < H; y++)
			for (let x = 0; x < W; x++) {
				const ax = Math.floor((x - ox) / s), ay = Math.floor((y - oy) / s), i = (y * W + x) * 4;
				if (ax < 0 || ay < 0 || ax >= doc.width || ay >= doc.height) {
					if (shown[i + 3]) outside++;
					continue;
				}
				seen++;
				const p = (ay * doc.width + ax) * 3;
				for (let c = 0; c < 3; c++) worst = Math.max(worst, Math.abs(shown[i + c] - out[p + c]));
				if (shown[i + 3] !== 255) outside++;
			}
		let replayed = 0;
		if (vp.showOnionSkin && !play) {
			const again = replay(doc, frame, art, vp, W, H, s, ox, oy);
			for (let i = 0; i < shown.length; i++) if (shown[i] !== again[i]) replayed++;
			log.replays = (log.replays ?? 0) + 1;
		}
		log.checks++;
		log.maxDiff = Math.max(log.maxDiff, worst);
		if (rgba || outside || replayed || worst > (vp.showOnionSkin && !play ? 4 : 1) || seen !== doc.width * doc.height * s * s)
			log.fails.push({ tag, phase, rgba, outside, replayed, worst, seen });
	};
	window.probe = {
		render(fn, ctx, ...rest) {
			const tab = ws.activeTab;
			const row = {
				phase, t: now(), frameTime: document.timeline.currentTime, play: tab.playheadFrameId,
				ghosts: rest[4]?.length, ev: log.events.length - 1, w: rest[0].width, h: rest[0].height
			};
			fn(ctx, ...rest);
			row.end = now();
			log.renders.push(row);
			if (verify) audit(ctx, 'render');
		}
	};

	window.fixture = ({ w, h, mode }) => {
		const id = (n) => '10000000-0000-4000-8000-' + String(n).padStart(12, '0');
		const frames = Array.from({ length: 24 }, (_, i) => ({ id: id(i + 1), durationMs: 50 }));
		const soft = mode === 'translucent';
		const opacity = soft ? [1, 0.15, 0.5, 0.85] : [1, 1, 1, 1];
		let seed = 20261228;
		const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 8;
		const layers = opacity.map((o, l) => ({
			id: id(100 + l), name: 'Plane ' + l, visible: true, opacity: o, kind: 'pixel',
			cels: frames.map(({ id: frameId }, n) => {
				const pixels = new Uint8Array(w * h * 4);
				for (let y = 0; y < h; y++)
					for (let x = 0; x < w; x++) {
						const noise = rand(), i = (y * w + x) * 4;
						const cell = ((x + n * 3) & 31) ^ (y & 31);
						// Back to front: full field, 5/8 blocks, half noise, sparse marks.
						if (l === 0 && soft && x % 64 < 12) continue;
						if (l === 1 && (x + n * 5) % 64 >= 40) continue;
						if (l === 2 && noise & 1) continue;
						if (l === 3 && cell % 13) continue;
						pixels[i] = l === 2 ? noise >> 16 : cell * 6;
						pixels[i + 1] = l === 2 ? noise >> 8 : 90 + l * 30;
						pixels[i + 2] = l === 2 ? noise : 220 - cell * 4;
						pixels[i + 3] = soft ? [255, 128, 38][(x + y + l) % 3] : 255;
					}
				return { frameId, pixels };
			})
		}));
		return {
			id: crypto.randomUUID(), name: `Study ${w}x${h}`, width: w, height: h, frames, layers,
			activeFrameId: id(13), activeLayerId: id(101), automaticLayerNames: {}, nextLayerNumber: 5,
			timelinePanelCollapsed: false,
			viewport: {
				pixelSize: 2, zoom: 1, panX: 0, panY: 0, showGrid: false, gridColor: '#ECE5D9',
				showOnionSkin: false, showCenterGuides: false, centerGuideAxes: 'both'
			}
		};
	};
	const hash = async (data) =>
		Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)), (b) => b.toString(16).padStart(2, '0')).join('');
	/** Hash of every Cel, plus one over structure, order, active targets and all Cels. */
	window.digest = async () => {
		const s = ws.activeTab.toSnapshot(), cels = {};
		for (const [l, layer] of s.layers.entries())
			for (const [n, c] of layer.cels.entries()) cels[l + ':' + n] = await hash(c.pixels);
		const shape = [
			s.id, s.name, s.width, s.height, s.frames, s.activeFrameId, s.activeLayerId, s.nextLayerNumber,
			s.layers.map(({ cels: _, ...rest }) => Object.entries(rest).sort()), cels
		];
		return { cels, all: await hash(new TextEncoder().encode(JSON.stringify(shape))) };
	};
	window.activeCel = () => ws.activeTab.document.cel_pixels_at(1, ws.activeTab.document.active_frame_id()).slice();
})();
