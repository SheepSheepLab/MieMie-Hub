import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';

const read = name => readFile(new URL('../' + name, import.meta.url), 'utf8');
const version = JSON.parse(await read('package.json')).version;
const built = JSON.parse(await read('build/咩咩Hub-' + version + '.json'));
const timeline = await read('extensions/timeline/timeline.js');

test('Core contains no Polisher business implementation, assets or settings', () => {
  for (const value of ['meeme_translation_v1', 'meeme_translation_key_v1', 'mountPolisherTool', 'requestMessages(', 'POLISHER_ASSETS']) {
    assert.equal(built.content.includes(value), false, value);
  }
});

test('Timeline retains the historical identity, event and guarded worldbook behavior alongside the new interface', async () => {
  const golden=await read('tests/fixtures/toolbox-timeline-business.txt');
  const section=(source,start,end)=>{
    const first=source.indexOf(start),last=source.indexOf(end,first);
    assert.ok(first>=0&&last>first,start);
    return source.slice(first,last);
  };
  const dateBlock=/  function parseDatePart\([\s\S]*?(?=  function wlogDate\()/;
  assert.match(timeline,dateBlock);
  assert.match(golden,dateBlock);
  for(const [start,end] of [
    ['  function identify(','  function chapters('],
    ['  function compareDate(','  function controls()'],
    ['  function settings()','  function readBookSettings()'],
    ['  function cancelGeneration(','  function messageKey('],
    ['  function streamFailed(','  function generationStart('],
    ['  function received(','  function assertRun('],
  ]){
    const priorEnd=end==='  function readBookSettings()'?'  function saveSettings(':end==='  function chapters('?'  const stable =':end;
    // Ordinary status messages now use the non-layout live region; errors stay visible.
    const business=section(timeline,start,end)
      .replace('filter(e=>e&&timelineInfo','filter(e=>timelineInfo')
      .replace('    syncIdentityWatch();\n','')
      .replace('      syncIdentityWatch(id.key);\n','')
      .replace('cancelGeneration(message,report=announceAuto)','cancelGeneration(message)')
      .replace('if(message)report(message)','if(message)autoNote(message)')
      .replace('cancelGeneration(error.message,autoNote)','cancelGeneration(error.message)')
      .replaceAll("announceAuto('","autoNote('");
    assert.equal(business.replace(dateBlock,()=>golden.match(dateBlock)[0]),section(golden,start,priorEnd),start);
  }
  const installEvents=/  function installEvents\(\) \{[\s\S]*?\n  \}\n/;
  const handlers=timeline.match(installEvents)?.[0].replace("writeStatus(root.querySelector('[data-event-error]'),error.message)","autoNote(error.message)");
  assert.equal(handlers.replace("()=>{cancelGeneration('聊天已切换；等待新回复，不扫描历史消息。');if(!panel.hidden||busy)checkIdentity();}","()=>cancelGeneration('聊天已切换；等待新回复，不扫描历史消息。')"),golden.match(installEvents)?.[0]);
  const start='  async function writeBook(',end='  async function switchTo(';
  // Whole-book snapshot equality was replaced by field-level conflict detection.
  // Assert ordering against the executable writer in addition to the two-writer tests.
  const writer=section(timeline,start,end);
  const stages=['guard();','await read(name)','guard();','await native.loadWorldInfo(name)','guard();',
    'mergeBookEdits(localBase,cached,latest)','checkHandoff?.(merged)','switchPlan(merged,uid,expected)',
    'guard();','await native.saveWorldInfo(name,updated,true)','await read(name)','chapters(saved)',
    '!!entry.disable!==(id!==uid)','recheck.delete(name)'];
  let cursor=0;
  for(const stage of stages){const index=writer.indexOf(stage,cursor);assert.ok(index>=0,stage);cursor=index+stage.length;}
  assert.match(writer,/if\(submitted\)recheck\.add\(name\)/);
  assert.match(writer,/host\.navigator\.locks\.request\('timeline-switcher:'\+name,perform\)/);
  const lifecycle=section(timeline,'  function generationStart(','  async function finishGeneration(');
  assert.match(lifecycle,/disposed\|\|busy\|\|dryRun/);
  assert.match(lifecycle,/baseline:messageKey\(chat\[chat\.length-1\],chat\.length-1\)/);
  assert.match(lifecycle,/generation!==run\|\|identity\(\)\?\.key!==run\.key/);
  assert.match(lifecycle,/equalBranch\(autoSettings\(settings\(\),run\.books\),run\.config\)/);
  assert.match(lifecycle,/equalBranch\(messageKey\(message,run\.candidate\),run\.fingerprint\)/);
});

test('worldbook identity and selective switches match the frozen behavior without copying unrelated entries',async()=>{
  const prior=await read('tests/fixtures/toolbox-timeline-business.txt');
  const functions=source=>source.slice(source.indexOf('  function identity('),source.indexOf('  function compareDate('));
  const ctx={characterId:1,characters:[{}, {avatar:'a.png',name:'A'}],chatId:'chat'};
  const names=()=>({primary:'world',additional:['world','second']});
  const load=source=>vm.runInNewContext(functions(source)+';({identity,choose:typeof switchPlan==="function"?(data,uid)=>switchPlan(data,uid,data):choose})',{context:()=>ctx,getCharWorldbookNames:names});
  const old=load(prior),current=load(timeline);
  for(const groupId of [null,'group']){
    ctx.groupId=groupId;assert.equal(JSON.stringify(current.identity()),JSON.stringify(old.identity()));
  }
  const timelineEntry=uid=>({uid,content:'<world_timeline>chapter</world_timeline>',disable:uid!==1,extra:{nested:true}});
  const entries=[timelineEntry(1),timelineEntry(2),timelineEntry(3),{uid:4,content:'other',extra:'z'.repeat(1024*1024)}];
  for(const source of [entries,Object.fromEntries(entries.map((e,i)=>['entry-'+i,e]))]){
    const data={entries:source,metadata:{x:'keep'}},before=JSON.stringify(data);
    const updated=current.choose(data,2),frozen=old.choose(data,2);
    assert.equal(JSON.stringify(updated),JSON.stringify(frozen));
    assert.equal(updated.metadata,data.metadata);
    assert.equal(Object.values(updated.entries)[3],entries[3]);
    assert.equal(Object.values(updated.entries)[2],entries[2]);
    assert.equal(Object.values(updated.entries)[1].extra,entries[1].extra);
    assert.equal(JSON.stringify(data),before);
  }
  for(const impl of [old,current]){
    assert.throws(()=>impl.choose({entries},7),impl===current?/目标条目已改变/:/编号重复/);
    assert.throws(()=>impl.choose({entries:[...entries,entries[0]]},1),/编号重复/);
  }
});

test('Hub artifact preserves the original script identity and export metadata', async () => {
  const original = JSON.parse(await read('tests/fixtures/legacy-export-metadata.json'));
  for (const [key, value] of Object.entries(original)) assert.deepEqual(built[key], value, key);
  assert.equal(built.name, '咩咩Hub ' + version);
  assert.doesNotThrow(() => new vm.Script(built.content));
});

test('only the Shell owns the orb handlers and old position key', async () => {
  const root = await read('src/hub-root.js');
  assert.ok(root.includes("'meeme_timeline_dock_v1'"));
  assert.ok(root.includes('pointerdown: pointerDown'));
  assert.equal(timeline.includes('pointerDown'), false);
  assert.equal(timeline.includes('DOCK_KEY'), false);
  assert.equal(timeline.includes('hubShell'), false);
  assert.equal(timeline.includes('root.remove()'), true);
});
