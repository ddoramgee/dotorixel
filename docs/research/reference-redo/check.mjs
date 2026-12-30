import { readFileSync } from 'node:fs';
import { deepStrictEqual as eq, ok } from 'node:assert';

const { browser, runs } = JSON.parse(readFileSync(new URL('./raw.json', import.meta.url)));
eq(runs.length, 18);
eq(new Set(runs.map(r => [r.replace, r.mode, r.future, r.reopen].join())).size, 18);
for (const r of runs) {
	const { before, after, mode, future, replace, steps, transactions = [] } = r;
	const n = future ? 2 : 4;
	const old = before.tabs[1].reference;
	const imported = transactions[0]?.tabs[1].reference;
	if (replace) {
		eq(old.png, r.old);
		eq(old.placement, {x:3,y:4,scale:2,rotation:0});
		eq(old.rgba, Array(4).fill([101,67,33,255]).flat());
	} else eq(old, null);
	if (mode >= 0) {
		eq(imported.png, r.new);
		eq(imported.placement, {x:6.5,y:7,scale:1,rotation:0});
		eq(imported.rgba, Array(6).fill([18,52,86,255]).flat());
	}
	function verify(sample, count, ref, stored = ref) {
		const { tabs, db } = sample;
		eq(db.count, 2);
		eq(db.activeTabIndex, 1);
		eq(db.tabs[0], before.db.tabs[0]);
		eq(tabs[0].pixels, [[9,180,100,246,255]]);
		eq(tabs[0].id, db.tabs[0].id);
		eq(tabs[0].reference, null);
		if (sample !== r.restored) eq(tabs[0], before.tabs[0]);
		const pixels = Array.from({length:count}, (_,i) => [i+1,20*(i+1),100,254-i,255]);
		for (const d of [tabs[1], db.tabs[1]]) {
			eq(d.id, before.tabs[1].id);
			eq(d.bytes, 1024);
			eq(d.pixels, pixels);
		}
		eq(tabs[1].reference, ref);
		if (stored) {
			const {rgba, ...record} = stored;
			eq(db.tabs[1].reference, record);
		} else eq(db.tabs[1].reference, null);
	}
	verify(before,n,old);
	ok(before.tabs[1].undo);
	eq(before.tabs[1].redo,future);
	eq(transactions.map(t=>t.event), [[],['complete'],['abort','complete'],['abort','abort']][mode+1]);
	if (mode >= 0) {
		verify(transactions[0],n,imported,mode ? old : imported);
		eq(transactions[0].tabs[1].redo,false);
	}
	if (mode > 0) {
		eq(transactions[0].db,before.db);
		verify(transactions[1],n,old);
		ok(after.alerts.some(s=>s.includes('could not save the Reference Layer')));
		eq(r.errors.length,1);
		ok(r.errors[0].includes('AbortError'));
	} else {eq(r.errors,[]); eq(after.alerts,[])}
	eq(after.problems, mode===2 ? ['unknown'] : mode===1 ? ['unknown',null] : []);
	eq(Boolean(after.banner), mode===2);
	eq(after.tabs[1].redo,mode!==0);
	const final = mode===0 ? imported : old;
	verify(after,n,final);
	if (mode===2) {
		eq(after.db,before.db);
		verify(r.retry,n,old);
		eq(r.retry.problems,['unknown',null]);
		eq(r.retry.banner,null);
	}
	if (mode >= 0) ok((r.retry ?? after).db.tabs[1].updatedAt > before.db.tabs[1].updatedAt);
	if (r.reopen) {
		eq(steps.length,0);
		verify(r.restored,n,final);
		eq(r.restored.tabs[1].redo,false);
		eq(r.restored.tabs[1].undo,false);
	} else {
		const counts = mode===-1 ? [3,4,4,3,2,1,2,3,4] : [n,n,n,n,n-1,n-2,n-1,n,n];
		eq(steps.length, counts.length);
		steps.forEach((step,i) => verify(step,counts[i],mode>=0 && (i<3 || i===8) ? imported : old));
	}
}
console.log(browser, runs.length, 'baseline traces confirmed');
