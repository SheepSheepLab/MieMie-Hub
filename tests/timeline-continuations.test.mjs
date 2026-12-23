import test from 'node:test';
import assert from 'node:assert/strict';
import * as timeline from '../extensions/timeline/timeline.js';

const body='<world_timeline>事件一：交接（60年3月15日）</world_timeline>';
const entry=(uid,comment,content=body)=>({uid,comment,content});
function plan(...entries){
 assert.equal(typeof timeline.discoverTimelineContinuations,'function');
 return timeline.discoverTimelineContinuations(entries).map(({from,to})=>[from,to]).sort((a,b)=>a[0]-b[0]);
}

test('explicit consecutive number fields match across dash variants and the multi-choice suffix',()=>{
 assert.deepEqual(plan(
  entry(3,'时间线-第2季'),
  entry(4,'时间线-7-别的篇名'),
  entry(2,'时间线 — １０ — 达成承诺（多选一）'),
  entry(1,'时间线-9-竞争者亮相'),
  entry(5,'时间线-12-后面的篇名'),
  entry(6,'旁注-时间线-11-错误前缀'),
  entry(7,'时间线9-序号没有独立分隔'),
  entry(8,'时间线-99号列车'),
 ),[[1,2]]);
});

test('segments advance only within the same name, allow two parts, and never cross season or unrelated title',()=>{
 assert.deepEqual(plan(
  entry(5,'时间线-第一季+第二季-下'),
  entry(1,'时间线-第一季+第二季-上'),
  entry(3,'时间线-第三季+第四季-上'),
  entry(4,'时间线-第三季+第四季-下'),
  entry(6,'时间线-大赛-上'),
  entry(7,'时间线-大赛-中上'),
  entry(8,'时间线-大赛-中'),
  entry(9,'时间线-大赛-中下'),
  entry(10,'时间线-大赛-下'),
  entry(11,'时间线-前传'),
  entry(12,'时间线-第一部'),
  entry(13,'时间线-疾风传'),
  entry(14,'时间线-博人传'),
  entry(15,'时间线-上'),
  entry(16,'时间线-下（多选一）'),
 ),[[1,5],[3,4],[6,7],[7,8],[8,9],[9,10],[15,16]]);
});

test('numbered volumes join consecutive same-series slots, including mixed scripts and parts',()=>{
 assert.deepEqual(plan(
  entry(1,'时间线-第二十五卷'),
  entry(2,'时间线-第26卷-上'),
  entry(3,'时间线-第二十六卷-下'),
  entry(4,'时间线-蛇足篇-第一卷'),
  entry(5,'时间线-蛇足篇-第二卷'),
  entry(6,'时间线-EVA ANIMA第一卷'),
  entry(7,'时间线-EVA ANIMA—第2卷'),
  entry(8,'时间线-EVA ANIMA-第四卷'),
  entry(9,'时间线EVA-第二卷'),
  entry(10,'时间线-第26卷-同日的不同标题'),
  entry(11,'时间线-第2十卷'),
 ),[[1,2],[2,3],[4,5],[6,7]]);
});

test('empty, truncated and duplicate positions hold their slots without joining around them',()=>{
 assert.deepEqual(plan(
  entry(1,'时间线-A-上'), entry(2,'时间线-A-中','<world_timeline> </world_timeline>'), entry(3,'时间线-A-下'),
  entry(4,'时间线-B-上'), entry(5,'时间线-B-中','<world_timeline>有开没有关'), entry(6,'时间线-B-下'),
  entry(7,'时间线-C-上'), entry(8,'时间线-C-中'), entry(9,'时间线 — C — 中（多选一）'), entry(10,'时间线-C-下'),
  entry(11,'时间线-D-第1卷'), entry(12,'时间线-D-第2卷-上'), entry(13,'时间线-D-第2卷'), entry(14,'时间线-D-第3卷'),
  entry(15,'时间线-第一季'), entry(16,'时间线-第二季'),
  entry(17,'时间线-E-上'), entry(18,'时间线-E-下','</world_timeline>'+body),
 ),[]);
});

test('one merge fills and replaces matching sources, preserves unrelated targets and skips cycles',()=>{
 assert.equal(typeof timeline.mergeTimelineContinuations,'function');
 const existing=Object.freeze([{from:2,to:1},{from:5,to:4},{from:9,to:11}]);
 const candidates=[{from:1,to:2},{from:2,to:3},{from:4,to:5},{from:8,to:9},{from:9,to:11}];
 const result=timeline.mergeTimelineContinuations(existing,candidates);
 assert.deepEqual(result,{links:[{from:2,to:3},{from:5,to:4},{from:9,to:11},{from:1,to:2},{from:8,to:9}],added:2,replaced:1,blocked:1});
 assert.deepEqual(existing,[{from:2,to:1},{from:5,to:4},{from:9,to:11}]);
 assert.deepEqual(timeline.mergeTimelineContinuations(result.links,candidates),{links:result.links,added:0,replaced:0,blocked:1});
});
