// Only completed host actions belong here. Generation start/stop and chat
// changes record correlation state and never publish a notification.
export function connectTavernNotifications({host, center, isReplyVisible = () => false}) {
  const context = () => {try {return host.SillyTavern?.getContext?.();} catch (_) {return undefined;}};
  const {eventSource, eventTypes} = context() ?? {};
  if (!eventTypes || typeof eventSource?.on !== 'function' || typeof eventSource?.removeListener !== 'function') return () => {};
  const subscriptions = [];
  const seenDuplicates = new Set();
  let generation = null, serial = 0;
  const listen = (name, handler) => {
    const event = eventTypes[name];
    if (typeof event !== 'string') return;
    eventSource.on(event, handler); subscriptions.push([event, handler]);
  };
  const reset = () => {generation = null;};
  const chatKey = ctx => ctx?.chatId == null || ctx.groupId || ctx.characterId == null ? null : JSON.stringify([ctx.characterId, ctx.chatId]);
  const time = value => typeof value === 'string' ? Date.parse(value) : Number(value);
  const plainReply = type => type === 'normal' || type === undefined;

  if (['GENERATION_STARTED','GENERATION_AFTER_COMMANDS','GENERATION_STOPPED','CHAT_CHANGED','CHARACTER_MESSAGE_RENDERED'].every(name => typeof eventTypes[name] === 'string')) {
    listen('GENERATION_STARTED', reset);
    listen('GENERATION_STOPPED', reset);
    listen('CHAT_CHANGED', reset);
    listen('GENERATION_AFTER_COMMANDS', (type, options, dryRun) => {
      const ctx = context(), key = chatKey(ctx);
      reset();
      if (!plainReply(type) || dryRun !== false || !key || !Array.isArray(ctx.chat) || options?.signal?.aborted) return;
      let noTools = false;
      try {noTools = ctx.canPerformToolCalls?.(type) === false;} catch (_) {}
      generation = {key, firstIndex:ctx.chat.length, signal:options?.signal, openedAt:Date.now(), noTools};
    });
    listen('CHARACTER_MESSAGE_RENDERED', (messageId, type) => {
      const active = generation;
      if (!active || !plainReply(type) || !Number.isSafeInteger(messageId) || messageId < active.firstIndex || active.signal?.aborted) return;
      const ctx = context(), message = ctx?.chat?.[messageId];
      if (chatKey(ctx) !== active.key || messageId !== ctx.chat.length-1 || message?.is_user !== false || message.is_system) return;
      const started = time(message.gen_started), finished = time(message.gen_finished);
      if (!Number.isFinite(started) || !Number.isFinite(finished) || started <= 0 || finished < Math.max(started,active.openedAt)) return;
      // 1.18/1.19 also emit this event for streaming errors and intermediate
      // tool calls. Accept only evidence from a healthy, finished stream or a
      // non-stream response that could not have a pending tool handoff.
      const stream = ctx.streamingProcessor;
      if (stream === null) {
        if (!active.noTools || ctx.powerUserSettings?.auto_swipe) return;
      } else if (stream?.messageId !== messageId || stream.isFinished !== true || stream.isStopped !== false ||
        stream.abortController?.signal?.aborted !== false || !Array.isArray(stream.toolCalls) || stream.toolCalls.length ||
        ctx.powerUserSettings?.auto_swipe) return;
      reset();
      if (isReplyVisible(messageId)) return;
      center.pushNative('reply-'+(++serial), {title:'酒馆回复已生成',detail:'聊天中有一条新的角色回复。',status:'success'});
    });
  }
  listen('CHARACTER_DUPLICATED', result => {
    const {oldAvatar,newAvatar} = result ?? {};
    if (typeof newAvatar !== 'string' || !newAvatar || typeof oldAvatar !== 'string' || !oldAvatar ||
        oldAvatar === newAvatar || seenDuplicates.has(newAvatar)) return;
    seenDuplicates.add(newAvatar);
    if (seenDuplicates.size > 32) seenDuplicates.delete(seenDuplicates.values().next().value);
    // The host already shows its success toast in the current document.
    if (host.document.hidden) center.pushNative('duplicate-'+(++serial), {title:'酒馆角色已复制',status:'success'});
  });
  return () => {
    for (const [event, handler] of subscriptions.splice(0)) eventSource.removeListener(event, handler);
    reset(); seenDuplicates.clear();
  };
}
