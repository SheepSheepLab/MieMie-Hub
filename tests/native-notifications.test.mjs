import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {createNotificationCenter} from '../src/notification-center.js';

async function nativeFixture(t) {
  const {connectTavernNotifications} = await import('../src/native-notifications.js');
  const center = createNotificationCenter();
  const eventSource = new EventEmitter();
  const names = ['GENERATION_STARTED','GENERATION_AFTER_COMMANDS','GENERATION_STOPPED','GENERATION_ENDED','CHAT_CHANGED','MESSAGE_RECEIVED','CHARACTER_MESSAGE_RENDERED','CHARACTER_DUPLICATED'];
  const eventTypes = Object.fromEntries(names.map(name => [name,name.toLowerCase()]));
  const context = {eventSource,eventTypes,chatId:'current-fixture',characterId:'character-fixture',chat:[],canPerformToolCalls:()=>false,streamingProcessor:null};
  const visibility = {reply:false, tavern:true};
  const host = {SillyTavern:{getContext:()=>context}, document:{get hidden(){return !visibility.tavern;}}};
  const disconnect = connectTavernNotifications({host,center,isReplyVisible:()=>visibility.reply});
  t.after(()=>{disconnect();center.dispose();});
  const emit=(name,...args)=>eventSource.emit(eventTypes[name],...args);
  const start=()=>{emit('GENERATION_STARTED','normal',{},false);emit('GENERATION_AFTER_COMMANDS','normal',{},false);};
  const render = (type='normal') => {
    const index = context.chat.length;
    context.chat.push({is_user:false, gen_started:Date.now()-1, gen_finished:Date.now()+1, get mes(){throw Error('chat body must never be read');}});
    emit('CHARACTER_MESSAGE_RENDERED',index,type);
    return index;
  };
  return {center,eventSource,emit,start,context,render,visibility,disconnect};
}

test('Tavern background reply requires a verified generation render and discloses no chat content', async t=>{
  const {center,emit,start,render,visibility} = await nativeFixture(t);
  start();emit('GENERATION_ENDED',2);emit('MESSAGE_RECEIVED',1,'normal');
  assert.deepEqual(center.getSnapshot().native,[]);
  const index=render();emit('CHARACTER_MESSAGE_RENDERED',index,'normal');
  assert.equal(center.getSnapshot().native.length,1);
  assert.equal(center.getSnapshot().native[0].title,'酒馆回复已生成');
  visibility.reply=true;start();render();assert.equal(center.getSnapshot().native.length,1);
});

test('Tavern filters first messages, stopped and switched chats and error/intermediate streaming renders', async t=>{
  const {center,emit,start,context,render,disconnect,eventSource} = await nativeFixture(t);
  start();render('first_message');assert.deepEqual(center.getSnapshot().native,[]);
  emit('GENERATION_STOPPED');render();
  start();context.chatId='changed';emit('CHAT_CHANGED','changed');render();
  start();context.streamingProcessor={messageId:context.chat.length,isFinished:false,isStopped:true,abortController:new AbortController(),toolCalls:[]};render();
  start();context.streamingProcessor={messageId:context.chat.length,isFinished:true,isStopped:false,abortController:new AbortController(),toolCalls:[{}]};render();
  assert.deepEqual(center.getSnapshot().native,[]);
  start();context.streamingProcessor={messageId:context.chat.length,isFinished:true,isStopped:false,abortController:new AbortController(),toolCalls:[]};render();
  assert.equal(center.getSnapshot().native.length,1);
  disconnect();assert.deepEqual(eventSource.eventNames(),[]);
});

test('confirmed Tavern character duplication is only surfaced if the native notice was hidden', async t=>{
  const {center,emit,visibility} = await nativeFixture(t);
  const result={oldAvatar:'avatar original',newAvatar:'avatar copy'};
  emit('CHARACTER_DUPLICATED',result);
  visibility.tavern=false;emit('CHARACTER_DUPLICATED',result);
  assert.deepEqual(center.getSnapshot().native,[]);
  emit('CHARACTER_DUPLICATED',{...result,newAvatar:'second avatar'});
  assert.equal(center.getSnapshot().native.length,1);
  assert.equal(center.getSnapshot().native[0].title,'酒馆角色已复制');
});
