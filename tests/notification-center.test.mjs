import {test} from 'node:test';
import assert from 'node:assert/strict';

async function fixture(t) {
  const {createNotificationCenter} = await import('../src/notification-center.js');
  t.mock.timers.enable({apis:['setTimeout']});
  const center = createNotificationCenter({setTimeout, clearTimeout, now: () => 100});
  const source = center.registerSource({id:'fixture.tool', label:'Fixture'});
  t.after(() => center.dispose());
  return {center, source};
}

test('the exact foreground task contributes no notification and can become visible while continuing', async t => {
  const {center, source} = await fixture(t);
  source.setForeground('first', true);
  source.upsertTask('first', {title:'First'});
  source.upsertTask('second', {title:'Second'});
  assert.deepEqual(center.getSnapshot().tasks.map(x=>x.id), ['second']);
  assert.deepEqual(center.getSnapshot().groups[0].entries.map(x=>x.id), ['second']);
  source.setForeground('first', false);
  assert.deepEqual(center.getSnapshot().tasks.map(x=>x.id), ['first', 'second']);
  source.setForeground('first', true);
  source.finishTask('first', {status:'success', title:'Finished'}, {retain:true});
  assert.deepEqual(center.getSnapshot().groups[0].entries.map(x=>x.id), ['second']);
  assert.equal(center.getSnapshot().unread, 0);
  assert.equal(center.getSnapshot().preview, null);
});

test('background results preview before increasing the badge and dismissing a result leaves a task running', async t => {
  const {center, source} = await fixture(t);
  source.upsertTask('running', {title:'Running'});
  source.pushTemporary('done', {title:'Finished', status:'success'});
  const key = center.getSnapshot().preview.key;
  assert.equal(center.getSnapshot().unread, 0);
  t.mock.timers.tick(3500);
  assert.equal(center.getSnapshot().preview, null);
  assert.equal(center.getSnapshot().unread, 1);
  center.dismiss(key);
  assert.deepEqual(center.getSnapshot().tasks.map(x=>x.id), ['running']);
  assert.equal(center.getSnapshot().unread, 0);
});

test('the sixty-first temporary notification preserves an older unread notice from another source', async t => {
  const {center, source} = await fixture(t);
  const neighbor = center.registerSource({id:'fixture.neighbor'});
  center.open();
  neighbor.pushTemporary('keep', {title:'Keep this notice'});
  source.upsertTask('active', {title:'Active work', progress:0.42});
  for (let index = 0; index < 60; index++) source.pushTemporary('notice-' + index, {title:'New notice ' + index});
  const current = center.getSnapshot();
  assert.equal(current.unread, 61);
  assert.deepEqual(current.groups.find(group => group.id === 'fixture.neighbor').entries.map(entry => entry.title), ['Keep this notice']);
  assert.equal(current.tasks[0].progress, 0.42);
  center.markAllRead();
  assert.equal(center.getSnapshot().unread, 0);
  center.close();
  center.open();
  assert.equal(center.getSnapshot().groups.find(group => group.id === 'fixture.neighbor').entries.length, 1);
  source.dispose();
  assert.deepEqual(center.getSnapshot().groups.map(group => group.id), ['fixture.neighbor']);
});

test('opening a precise target never executes its actions and releasing a source revokes actions', async t => {
  const {center, source} = await fixture(t);
  let runs = 0;
  source.pushTemporary('try', {actions:[{label:'Try', run:()=>runs++}]});
  const entry = center.getSnapshot().preview;
  center.open(entry.key);
  assert.equal(center.getSnapshot().target.key, entry.key);
  assert.equal(center.getSnapshot().unread, 0);
  assert.equal(runs, 0);
  entry.actions[0].run();
  assert.equal(runs, 1);
  source.dispose();
  entry.actions[0].run();
  assert.equal(runs, 1);
  assert.deepEqual(center.getSnapshot().groups, []);
});

test('a source may retain a completed task and remove it through the completion lifecycle', async t => {
  const {center, source} = await fixture(t);
  let remove;
  source.upsertTask('retain', {title:'Before'});
  source.finishTask('retain', {status:'success'}, {retain:true, notify:false, onComplete:lifecycle=>{remove=lifecycle.remove;}});
  assert.equal(center.getSnapshot().tasks[0].status, 'success');
  assert.equal(center.getSnapshot().tasks[0].title, 'Before');
  remove();
  assert.equal(center.getSnapshot().tasks.length, 0);
});

test('an author can keep a custom panel without creating a running task or unread item', async t => {
  const {center, source} = await fixture(t);
  const renderExpanded = () => {};
  source.upsertPanel('settings', {renderExpanded});
  const state = center.getSnapshot();
  assert.deepEqual(state.tasks, []);
  assert.equal(state.preview, null);
  assert.equal(state.unread, 0);
  assert.equal(state.groups[0].entries[0].kind, 'panel');
  assert.equal(state.groups[0].entries[0].renderExpanded, renderExpanded);
  center.dismiss(state.groups[0].entries[0].key);
  assert.equal(center.getSnapshot().groups.length, 1);
  source.removePanel('settings');
  assert.deepEqual(center.getSnapshot().groups, []);
});

test('withdrawing a temporary item affects only its own source, queue and unread count', async t => {
  const {center, source} = await fixture(t);
  const other = center.registerSource({id:'fixture.other'});
  source.upsertTask('same', {title:'Running'});
  source.pushTemporary('same', {title:'Withdraw preview'});
  source.pushTemporary('queued', {title:'Withdraw queued item'});
  other.pushTemporary('same', {title:'Keep preview'});
  assert.equal(other.removeTemporary('queued'), false);
  assert.equal(source.removeTemporary('queued'), true);
  assert.equal(source.removeTemporary('same'), true);
  assert.equal(source.removeTemporary('same'), false);
  assert.equal(center.getSnapshot().preview.title, 'Keep preview');
  assert.equal(center.getSnapshot().tasks[0].title, 'Running');
  t.mock.timers.tick(3500);
  assert.equal(center.getSnapshot().unread, 1);
  assert.equal(other.removeTemporary('same'), true);
  assert.equal(center.getSnapshot().unread, 0);
  assert.equal(center.getSnapshot().preview, null);
  source.dispose();
  assert.equal(source.removeTemporary('same'), false);
});

test('independent long identifiers remain distinct while a source updates and retires tasks', async t => {
  const {center}=await fixture(t);
  const prefix='测'.repeat(180);
  const accent='rgb('+' '.repeat(81)+'20 30 40)';
  const source=center.registerSource({id:prefix+'来源',accent});
  for (const suffix of ['甲','乙']) assert.equal(source.upsertTask(prefix+suffix,{title:suffix}),true);
  assert.equal(source.finishTask(prefix+'甲',{status:'success'},{notify:false}),true);
  assert.deepEqual(center.getSnapshot().tasks.map(row=>[row.id,row.accent]),[[prefix+'乙',accent]]);
});
