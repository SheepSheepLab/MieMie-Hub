import {mountHubCapsule} from './hub-capsule.js';

const releaseMessages={
  missing:'该版本暂无公开更新日志。',identity:'发行记录与该版本不符，请在 GitHub 核对。',
  limited:'GitHub 暂时限制了访问，请稍后再试。',unavailable:'暂时无法读取更新日志，请稍后再试。',
};

function releaseDate(entry) {
  const time=Date.parse(entry.publishedAt);
  return Number.isFinite(time)?new Date(time).toLocaleDateString('zh-CN'):'';
}

// Render publisher text, never publisher HTML. External images stay text and
// links only cause a navigation after a deliberate click.
function appendReleaseText(parent, text, page) {
  const doc=parent.ownerDocument;
  const inline=/\x60([^\x60\n]+)\x60|\*\*([^*\n]+)\*\*|(!?)\[([^\[\]\n]+)\]\(([^()\s]+)\)/g;
  let end=0;
  for (const match of text.matchAll(inline)) {
    const [raw,code,bold,image,label,destination]=match;
    parent.append(text.slice(end,match.index));
    if (code||bold) {
      const node=doc.createElement(code?'code':'strong');
      node.textContent=code||bold;parent.append(node);
    } else {
      let url;
      try {url=new URL(destination,page);} catch {}
      if (!image && url?.protocol==='https:' && !url.username && !url.password) {
        const a=doc.createElement('a');
        a.href=url.href;a.target='_blank';a.rel='noopener noreferrer';
        a.textContent=label;a.title=url.href;parent.append(a);
      } else parent.append(raw);
    }
    end=match.index+raw.length;
  }
  parent.append(text.slice(end));
}

function renderReleaseBody(host, article, body, page, signal) {
  const doc=article.ownerDocument, lines=body.matchAll(/[^\r\n]+|(?:\r\n?|\n)/g);
  let block=null, code=null, lineBreaks=0;
  function batch() {
    if (signal.aborted) return;
    const fragment=doc.createDocumentFragment(),start=host.performance.now();
    for (let next=lines.next(); !next.done; next=lines.next()) {
      const line=next.value[0];
      if (line[0]==='\r'||line[0]==='\n') {lineBreaks++;continue;}
      if (/^\s*\x60\x60\x60/.test(line)) {
        if (code) code=null;
        else {code=doc.createElement('pre');fragment.append(code);}
        block=null;lineBreaks=0;
      } else if (code) {
        code.append('\n'.repeat(Math.max(0,lineBreaks-(code.firstChild?0:1)))+line);lineBreaks=0;
      } else {
        const heading=/^\s*#{1,6}[ \t]+(.+)/.exec(line);
        const item=/^\s*[-*+][ \t]+(.+)/.exec(line);
        if (heading||item||!block||lineBreaks>1) {
          block=doc.createElement(heading?'h3':'p');
          if (item) block.className='mm-release-item';
          fragment.append(block);
        } else if (lineBreaks) block.append('\n');
        appendReleaseText(block,heading?.[1]||item?.[1]||line,page);
        if (heading||item) block=null;
        lineBreaks=0;
      }
      // Long release histories are progressively typeset, without truncation.
      if (host.performance.now()-start>6 && host.requestAnimationFrame) {
        article.append(fragment);host.requestAnimationFrame(batch);return;
      }
    }
    article.append(fragment);
  }
  batch();
}

// The card already names the release. Keep the same first line on expansion.
// The independent reader always shows the publisher's complete original.
function inlineBody(body,name,target) {
  const titles=new Set([name+' '+target.version,name+' v'+target.version,'更新说明','更新说明：','更新说明:']);
  for (const match of body.matchAll(/[^\r\n]+/g)) {
    const text=match[0].trim();
    if (!text) continue;
    const heading=/^#{1,6}[ \t]+(.+)/.exec(text);
    if (!heading || !titles.has(heading[1])) return body.slice(match.index);
  }
  return body;
}

// A fifth line is enough to measure overflow in a four-line preview.
function releaseExcerpt(sample, body, target) {
  const doc=sample.ownerDocument,fragment=doc.createDocumentFragment();
  let lines=0,code=false;
  for (const [raw] of body.matchAll(/[^\r\n]+/g)) {
    if (!raw.trim()) continue;
    if (/^\s*\x60\x60\x60/.test(raw)) {code=!code;continue;}
    const heading=!code && /^\s*#{1,6}[ \t]+(.+)/.exec(raw);
    const item=!code && /^\s*[-*+][ \t]+(.+)/.exec(raw);
    const node=doc.createElement(heading?'strong':'span');
    if (item) node.className='mm-release-item';
    if (code) node.textContent=raw;
    else appendReleaseText(node,heading?.[1]||item?.[1]||raw,target.page);
    fragment.append(node);
    if (++lines===5) break;
  }
  if (!lines) fragment.append(body);
  sample.replaceChildren(fragment);
}

function releaseGlyph(doc,path) {
  const svg=doc.createElementNS('http://www.w3.org/2000/svg','svg');
  const outline=doc.createElementNS(svg.namespaceURI,'path');
  svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
  outline.setAttribute('d',path||'M6 3h13v18H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm-2 16a2 2 0 0 1 2-2h13M8 8h7m-7 4h5');
  svg.append(outline);return svg;
}

export function createReleaseNotesView(host,container,info) {
  const doc=host.document;
  let current;
  function el(tag,className,text) {
    const node=doc.createElement(tag);
    if(className)node.className=className;
    if(text!=null)node.textContent=text;
    return node;
  }
  function close(restore=true) {
    if (!current) return false;
    const {dialog,controller,opener}=current;
    current.render?.abort();
    current=null;controller?.abort();
    if (dialog.open) dialog.close();
    dialog.remove();
    if (restore) {
      const anchor=opener.isConnected?opener:[...container.querySelectorAll('[data-release-key]')]
        .find(node=>node.dataset.releaseKey===opener.dataset.releaseKey);
      anchor?.focus({preventScroll:true});
    }
    return true;
  }
  function show(opener,name,target,notify) {
    close(false);
    const dialog=el('dialog','mm-description-dialog mm-catalog-detail-dialog mm-release-dialog');
    dialog.setAttribute('aria-label',name+' '+target.version+' 更新日志');
    const header=el('header','mm-catalog-detail-header'),copy=el('div'),title=el('h2','','更新日志');
    const product=el('small','',name+' · '+target.version);
    product.title=product.textContent;title.tabIndex=-1;
    const badge=el('span','mm-identity-badge');badge.hidden=true;
    copy.append(title,product);header.append(releaseGlyph(doc),copy,badge);
    const body=el('div','mm-description-full'),meta=el('div','mm-release-meta');
    const date=el('time'),link=el('a','','GitHub 发行页 ↗'),refresh=el('button','','刷新');
    refresh.type='button';refresh.setAttribute('aria-label','刷新更新日志');
    link.href=target.page;link.target='_blank';link.rel='noopener noreferrer';
    meta.append(date,link,refresh);
    const status=el('p','mm-release-message'),article=el('article','mm-release-article');
    status.setAttribute('role','status');body.tabIndex=0;body.append(meta,status,article);
    const footer=el('footer'),back=el('button','mm-return','返回');
    back.type='button';back.onclick=()=>close();footer.append(back);
    dialog.append(header,body);mountHubCapsule(dialog,footer);
    const view=current={opener,dialog};
    dialog.addEventListener('cancel',event=>{event.preventDefault();if(current===view)close();});
    dialog.addEventListener('close',()=>{if(current===view)close();});
    container.append(dialog);dialog.showModal();title.focus({preventScroll:true});
    function display(entry,signal) {
      badge.textContent=entry.prerelease===true?'预发布':entry.prerelease===false?'正式版':'发行状态待核实';
      badge.hidden=false;
      date.textContent=releaseDate(entry);
      article.replaceChildren();
      status.hidden=!!entry.body?.trim();
      status.textContent=status.hidden?'':'该版本暂无公开更新日志。';
      if (!status.hidden) return;
      renderReleaseBody(host,article,entry.body,target.page,signal);
    }
    async function read(reload) {
      if (view.reading) return;
      const controller=view.controller=new AbortController(),{signal}=controller;
      view.reading=true;
      refresh.setAttribute('aria-busy','true');
      status.hidden=false;status.textContent='正在读取更新日志…';
      const result=await info.readRelease(target,signal,reload).catch(()=>({error:'unavailable'}));
      if (signal.aborted || current!==view) return;
      view.reading=false;
      refresh.removeAttribute('aria-busy');
      const {error,entry}=result;
      notify?.(result,reload);
      if (entry) {
        view.render?.abort();view.render=controller;
        link.href=target.page;link.textContent='GitHub 发行页 ↗';
        display(entry,signal);return;
      }
      const absent=error==='missing'||error==='identity';
      if (absent) {
        view.render?.abort();article.replaceChildren();date.textContent='';badge.hidden=true;
        link.href=target.repo.url+'/releases';link.textContent='GitHub 发行列表 ↗';
      }
      status.textContent=releaseMessages[error];
      if (article.childNodes.length) status.textContent+=' 下方保留上次读取的内容。';
    }
    refresh.onclick=()=>void read(true);
    void read(false);
  }
  function button(name,target,label='更新日志') {
    const button=el('button','mm-release-open');
    button.type='button';button.dataset.releaseKey=target.key;
    button.setAttribute('aria-label','查看 '+name+' '+target.version+' 的更新日志');
    button.setAttribute('aria-haspopup','dialog');
    button.append(releaseGlyph(doc),el('span','',label),el('small','',target.version));
    button.onclick=()=>show(button,name,target);
    return button;
  }
  // Each detail owns its readers. Preserve the live nodes, selection and
  // requests when the installed list reports a change to an unrelated row.
  function previews() {
    const root=el('div','mm-release-links');
    let cards=new Map();
    function update(name,installed,latest) {
      const next=new Map();
      const targets=[[installed,'更新日志']];
      if (latest && latest.key!==installed?.key) targets.push([latest,installed?'最新发行':'更新日志']);
      for (const [target,label] of targets) {
        if (!target) continue;
        const key=JSON.stringify([name,label,target.key,target.releaseId,target.updatedAt]);
        next.set(key,cards.get(key)??preview(name,target,label));
      }
      for (const [key,card] of cards) if (!next.has(key)) card.dispose();
      cards=next;
      let i=0;
      for (const card of cards.values()) {
        if (root.children[i]!==card.node) root.insertBefore(card.node,root.children[i]??null);
        i++;
      }
      return root;
    }
    return {root,update,clear:()=>update()};
  }
  function preview(name,target,label) {
    const node=el('section','mm-release-preview');
    const head=el('div','mm-release-heading'),title=el('h3','',label);
    const version=el('span','mm-release-version',target.version);
    const date=el('time'),type=el('span','mm-release-channel');
    const reader=button(name,target);
    reader.title='在独立窗口阅读';
    reader.replaceChildren(releaseGlyph(doc,'M9 4H4v5m11-5h5v5M4 15v5h5m6 0h5v-5'));
    head.append(releaseGlyph(doc),title,version,type,date,reader);
    const status=el('div','mm-release-hint','正在读取更新日志…');
    status.setAttribute('role','status');
    const excerpt=el('div','mm-release-window'),sample=el('div','mm-release-sample');
    const article=el('article','mm-release-article');
    const more=el('button','mm-release-more','展开');
    more.type='button';more.setAttribute('aria-expanded','false');
    more.setAttribute('aria-label','展开 '+name+' '+target.version+' 的更新日志');
    type.hidden=more.hidden=excerpt.hidden=true;
    excerpt.append(sample);node.append(head,status,excerpt,more);
    const lifetime=new AbortController();
    let entry,render,reading=false,visibility,resize,frame,expanded=false,body='',openedAt=0;
    function measure() {
      if (expanded || excerpt.hidden || lifetime.signal.aborted || !excerpt.clientWidth) return;
      const clipped=sample.scrollHeight>excerpt.clientHeight+1;
      more.hidden=!clipped;
      excerpt.classList.toggle('is-clipped',clipped);
      // A clipped link must never become a keyboard scroll target.
      for (const link of sample.querySelectorAll('a')) link.tabIndex=clipped?-1:0;
    }
    function scheduleMeasure() {
      if (!host.requestAnimationFrame) {measure();return;}
      if (frame==null) frame=host.requestAnimationFrame(()=>{frame=null;measure();});
    }
    function expand(open) {
      expanded=open;
      more.textContent=open?'收起':'展开';
      more.setAttribute('aria-expanded',String(open));
      more.setAttribute('aria-label',more.textContent+' '+name+' '+target.version+' 的更新日志');
      excerpt.hidden=open||!body;
      render?.abort();article.remove();article.replaceChildren();
      if (open) {
        render=new AbortController();
        more.before(article);
        renderReleaseBody(host,article,body,target.page,render.signal);
      } else if (!excerpt.hidden) scheduleMeasure();
      else more.hidden=true;
    }
    more.onclick=()=>{
      const scroll=node.closest('.mm-description-full,.mm-hub-body,.mm-center-main');
      const top=scroll && node.getBoundingClientRect().top-scroll.getBoundingClientRect().top;
      const before=scroll?.scrollTop;
      if (scroll && !expanded) openedAt=top;
      expand(!expanded);
      // Restore the reader's position in this panel, never pan the tavern.
      if (scroll) scroll.scrollTop=expanded?before:before+top-openedAt;
    };
    function present(result) {
      if (lifetime.signal.aborted) return;
      const {entry:next,error}=result;
      const keep=!next && entry && error!=='missing' && error!=='identity';
      if (next && next===entry && status.hidden) return;
      // A slow load above the visible area must not move the player's target.
      const scroll=node.closest('.mm-description-full,.mm-hub-body,.mm-center-main');
      const anchor=scroll?.scrollTop>0 && node.getBoundingClientRect().bottom<=scroll.getBoundingClientRect().top;
      const bottom=anchor && node.getBoundingClientRect().bottom;
      if (!keep && next!==entry) {
        entry=next;
        type.textContent=entry?.prerelease?'预发布':'';
        type.hidden=!type.textContent;
        date.textContent=entry?releaseDate(entry):'';
        body=entry?.body?.trim()?inlineBody(entry.body,name,target):'';
        if (body) {
          releaseExcerpt(sample,body,target);
          if (!resize && host.ResizeObserver) {
            resize=new host.ResizeObserver(measure);
            resize.observe(sample);
          } else if (!resize) host.addEventListener('resize',scheduleMeasure);
        } else sample.replaceChildren();
        expand(expanded && !!body);
      }
      status.hidden=!!next && !!body;
      status.textContent=status.hidden?'':releaseMessages[error||'missing'];
      if (keep && body) status.append(' 下方保留上次读取的内容。');
      if (error && !['missing','identity'].includes(error)) {
        const retry=el('button','mm-release-retry','重试');
        retry.type='button';retry.onclick=()=>void load(true);status.append(retry);
      }
      if (anchor) scroll.scrollTop+=node.getBoundingClientRect().bottom-bottom;
    }
    async function load(reload=false) {
      if (reading || lifetime.signal.aborted) return;
      reading=true;
      if (reload) status.textContent='正在读取更新日志…';
      const data=await info.readRelease(target,lifetime.signal,reload).catch(()=>({error:'unavailable'}));
      reading=false;present(data);
    }
    reader.onclick=()=>show(reader,name,target,present);
    if (host.IntersectionObserver) {
      visibility=new host.IntersectionObserver(entries=>{
        if (!entries.some(e=>e.isIntersecting)) return;
        visibility.disconnect();void load();
      });
      visibility.observe(node);
    } else if (host.requestAnimationFrame) {
      frame=host.requestAnimationFrame(()=>{frame=null;if(node.isConnected)void load();});
    }
    return {node,dispose(){
      lifetime.abort();render?.abort();visibility?.disconnect();resize?.disconnect();
      if (!resize) host.removeEventListener('resize',scheduleMeasure);
      if (frame!=null) host.cancelAnimationFrame(frame);
      node.remove();
    }};
  }
  return {button,close,previews,isOpen:()=>!!current};
}
