window.problems = [];
window.eventsLog = [];
window.remaining = 0;
const database = new Promise((resolve) => {
	window.connect = () => {
		const request = indexedDB.open('dotorixel');
		request.onsuccess = () => resolve(request.result);
	};
});

async function summarize(doc) {
	const { id, width, height, updatedAt } = doc;
	const ref = doc.layers.find(l => l.kind === 'reference');
	const [cel] = doc.layers.find(l => l.kind === 'pixel').cels;
	const pixels = [];
	for (let i = 0; i < cel.pixels.length; i += 4) {
		const rgba = cel.pixels.slice(i, i + 4);
		if (rgba.some(Boolean)) pixels.push([i / 4, ...rgba]);
	}
	const reference = ref ? {
		id: ref.id, name: ref.name, size: [ref.naturalWidth, ref.naturalHeight],
		placement: ref.placement,
		png: btoa(String.fromCharCode(...new Uint8Array(await ref.sourceBlob.arrayBuffer()))),
		rgba: ref.sourceRgba && [...ref.sourceRgba]
	} : null;
	return { id, width, height, updatedAt, bytes: cel.pixels.length, pixels, reference };
}

function read(db) {
	const tx = db.transaction(['documents', 'workspace']);
	const docs = tx.objectStore('documents').getAll();
	const order = tx.objectStore('workspace').get('current');
	return new Promise((resolve, reject) => {
		tx.onabort = () => reject(tx.error);
		tx.oncomplete = () => {
			const { tabOrder, activeTabIndex } = order.result;
			resolve(Promise.all(tabOrder.map(id => summarize(docs.result.find(d => d.id === id))))
				.then(tabs => ({ activeTabIndex, tabs, count: docs.result.length })));
		};
	});
}

function memory() {
	return Promise.all(app.workspace.tabs.map(async t => ({
		undo: t.canUndo, redo: t.canRedo, ...await summarize(t.toSnapshot())
	})));
}
window.capture = async () => ({
	active: app.workspace.activeIndex,
	tabs: await memory(), db: await read(await database),
	alerts: [...document.querySelectorAll('[role=alert]')].map(el => el.innerText),
	banner: document.querySelector('.save-banner')?.innerText ?? null,
	problems: [...problems]
});

const commit = IDBTransaction.prototype.commit;
IDBTransaction.prototype.commit = function () {
	if (!window.recording || !this.objectStoreNames.contains('documents')) return commit.call(this);
	const abort = remaining > 0;
	if (abort) remaining--;
	const tabs = memory();
	// Enqueue the read before any compensating write can start.
	const stored = read(this.db);
	eventsLog.push(new Promise(resolve => {
		for (const event of ['abort', 'complete']) this.addEventListener(event, async () => {
			resolve({event, tabs: await tabs, db: await stored});
		});
	}));
	if (abort) return this.abort();
	return commit.call(this);
};

window.stroke = (x) => {
	const {workspace: ws} = app;
	ws.shared.activeTool = 'pencil';
	ws.shared.foregroundColor = {r: 20*x, g: 100, b: 255-x, a: 255};
	const tab = ws.activeTab;
	tab.drawStart(0, 'mouse');
	tab.draw({x, y: 0}, null);
	tab.drawEnd();
};
