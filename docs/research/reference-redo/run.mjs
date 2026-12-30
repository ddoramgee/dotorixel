import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import {readFileSync, writeFileSync} from 'node:fs';

const dir = 'docs/research/reference-redo/';
const origin = 'http://localhost:43827';
const browser = await chromium.launch();
const report = {browser: browser.version(), baseline: '891ed0e', runs: []};
async function trial(replace, mode, reopen, future) {
	const run = {replace, mode, reopen, future, errors: [], steps: []};
	const page = await browser.newPage({locale: 'en-US'});
	page.setDefaultTimeout(5000);
	page.on('pageerror', error => run.errors.push(error.message));
	page.on('console', msg => {
		if (msg.type() === 'error') run.errors.push(msg.text().split('\n')[0]);
	});
	await page.addInitScript({path: dir+'probe.js'});
	await page.route('**/*', route => {
		const u = new URL(route.request().url());
		if (u.origin !== origin) return route.fulfill({body: '', contentType:'text/css'});
		const path = 'build'+(u.pathname === '/editor' ? '/index.html' : u.pathname);
		if (!path.endsWith('.js')) return route.fulfill({path});
		// Observe the existing openSession result and save problem callback.
		const body = readFileSync(path,'utf8')
			.replace(/\.then\((\w+)=>\{(?=[^{}]{0,40}\.workspace,[^{}]{0,80}\.session\);for)/,
				'.then($1=>{window.app=$1;')
			.replace(/onSaveProblemChange:(\w+)=>\{/, 'onSaveProblemChange:$1=>{window.problems.push($1);');
		return route.fulfill({body, contentType:'text/javascript'});
	});
	const ready = async () => {
		await page.waitForFunction(() => window.app && document.documentElement.dataset.sessionState === 'restored');
		await page.evaluate(() => connect());
	};
	await page.goto(origin+'/editor');
	await ready();
	const snap = () => page.evaluate(() => capture());
	const flush = () => page.evaluate(() => app.session.flush());
	async function load(name) {
		const src = await page.evaluate(name => {
			const c = document.createElement('canvas');
			c.width = name === 'old' ? 2 : 3;
			c.height = 2;
			const ctx = c.getContext('2d');
			ctx.fillStyle = name === 'old' ? '#654321' : '#123456';
			ctx.fillRect(0,0,c.width,2);
			return c.toDataURL().split(',')[1];
		},name);
		run[name] = src;
		await page.locator('input[type=file][accept^="image/png"]:not([multiple])').setInputFiles({
			name:name+'.png', mimeType:'image/png', buffer:Buffer.from(src,'base64')
		});
		await page.waitForFunction(() => (window.recording ? eventsLog.length > 0 :
			app.workspace.activeTab.toSnapshot().layers.some(l => l.kind === 'reference')));
	}
	await page.evaluate(() => {stroke(9); app.workspace.addTab()});
	await flush();
	if (replace) {
		await load('old');
		await flush();
		await page.evaluate(() => {
			const t = app.workspace.activeTab;
			t.setActiveLayer(t.toSnapshot().layers.find(l=>l.kind==="pixel").id);
			t.setReferencePlacement(t.toSnapshot().layers.find(l=>l.kind==='reference').id,
				{x:3,y:4,scale:2,rotation:0});
		});
	}
	for (const x of [1,2,3,4]) await page.evaluate(x=>stroke(x),x);
	if (future) await page.evaluate(() => {app.workspace.activeTab.undo(); app.workspace.activeTab.undo()});
	await flush();
	run.before = await snap();
	assert.equal(run.before.tabs[1].pixels.length, future ? 2 : 4);
	const failures = Math.max(0,mode);
	if (mode >= 0) {
		await page.evaluate(n=>{window.remaining=n; window.recording=true}, failures);
		await load('new');
		await page.waitForFunction(n => eventsLog.length >= (n ? 2 : 1) &&
			(!n || document.querySelector('.toast')), failures);
		run.transactions = await page.evaluate(()=>Promise.all(eventsLog));
		await page.evaluate(()=>{window.recording=false});
	}
	run.after = await snap();
	if (mode === 2) {
		await page.locator('.retry-save').click();
		await page.waitForSelector('.save-banner',{state:'hidden'});
		run.retry = await snap();
	}
	if (reopen) {
		await page.reload();
		await ready();
		run.restored = await snap();
	} else {
		for (const op of ['redo','redo','redo','undo','undo','undo','redo','redo','redo']) {
			await page.evaluate(op=>app.workspace.activeTab[op](),op);
			await flush();
			run.steps.push({op,...await snap()});
		}
	}
	await page.close();
	return run;
}
try {
	for (const replace of [false, true]) {
		for (const mode of [-1, 0, 1, 2]) {
			for (const reopen of [false, true]) {
				const histories = mode === 1 && !reopen ? [true, false] : [true];
				for (const future of histories) {
					console.log({replace, mode, reopen, future});
					report.runs.push(await trial(replace, mode, reopen, future));
				}
			}
		}
	}
	writeFileSync(dir+'raw.json', JSON.stringify(report, null, 2)+'\n');
} finally {
	await browser.close();
}
