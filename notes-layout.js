// Physical pagination for published Notes. All measurements are performed in
// the rendering browser with the actual typefaces, not estimated from characters.
// A page has independent text and annotation tracks. Only full-width objects
// reserve space in both tracks.
const PX=96, NOTE_GAP=8, EPS=.4;
const atomic='.writer-equation, [data-print-ref], img, br, math, svg';
const tag=(doc,name,cls)=>{const el=doc.createElement(name);if(cls)el.className=cls;return el;};
const contentful=node=>Boolean(node.textContent.trim()||node.querySelector('img,math,br,[data-print-ref],tr,.verse-line'));
function cloneShell(node){const copy=node.cloneNode(false);copy.removeAttribute('id');return copy;}
function copyRange(root,end,start=false) {
  const range=root.ownerDocument.createRange();range.selectNodeContents(root);
  if(start)range.setStart(end.node,end.offset);else range.setEnd(end.node,end.offset);
  const part=cloneShell(root);part.append(range.cloneContents());return part;
}
// The segmenter also supports alphabets without inter-word spaces. Noneditable
// equations, a line break and reference markers are indivisible atoms.
function inlineCuts(root) {
  const out=[], segmenter=new Intl.Segmenter(undefined,{granularity:'word'});
  function walk(node) {
    if(node.nodeType===3) {
      for(const segment of segmenter.segment(node.data))out.push({node,offset:segment.index+segment.segment.length,word:segment.isWordLike});
    } else if(node.nodeType===1) {
      if(node.matches(atomic)) {
        const parent=node.parentNode,offset=Array.prototype.indexOf.call(parent.childNodes,node)+1;
        // Don't leave the anchor alone at the beginning of a continuation.
        if(node.matches('[data-print-ref]')&&out.length) {
          while(out.length&&out.at(-1).word===false)out.pop();
          if(out.length)out.pop();
        }
        out.push({node:parent,offset});
      } else for(const child of node.childNodes)walk(child);
    }
  }
  for(const child of root.childNodes)walk(child);
  return out;
}
function splitInline(root) {
  const cuts=inlineCuts(root);
  return {length:cuts.length,at(i){const cut=cuts[i];return [copyRange(root,cut),copyRange(root,cut,true)];}};
}
function splitRows(root) {
  const rows=[...root.querySelectorAll('tbody > tr')];
  const make=(part,continued)=>{
    const result=root.cloneNode(true), body=result.querySelector('tbody');
    body.replaceChildren(...part.map(row=>row.cloneNode(true)));
    if(continued)result.querySelector('caption')?.remove();
    return result;
  };
  return {length:Math.max(0,rows.length-1),at(i){return [make(rows.slice(0,i+1),false),make(rows.slice(i+1),true)];}};
}
function splitVerse(root) {
  const lanes=[...root.querySelectorAll('.verse-lane')], lines=lanes.map(lane=>[...lane.children]);
  const n=Math.max(0,...lines.map(list=>list.length));
  function make(start,end){
    const result=root.cloneNode(true);
    [...result.querySelectorAll('.verse-lane')].forEach((lane,i)=>lane.replaceChildren(...lines[i].slice(start,end).map(line=>line.cloneNode(true))));
    return result;
  }
  return {length:Math.max(0,n-1),at(i){return [make(0,i+1),make(i+1,n)];}};
}
// Return the longest useful split satisfying the measured fit predicate.
function bestSplit(source,split,test,minRest=()=>true) {
  let low=0,high=split.length-1,best=-1;
  while(low<=high) {
    const mid=(low+high)>>1,[part,rest]=split.at(mid);
    if(contentful(part)&&test(part)){best=mid;low=mid+1;}else high=mid-1;
  }
  for(let i=best;i>=0;i--) {
    const [part,rest]=split.at(i);
    if(contentful(rest)&&minRest(part,rest)&&test(part))return {part,rest};
  }
  return null;
}

export function composeNote(article) {
  if(!article)throw Error('No published article to typeset.');
  const doc=article.ownerDocument, title=article.querySelector('h1')?.textContent.trim()||'Note';
  const records=new Map();let noteId=0;
  const source=article.cloneNode(true);
  function ref(node,label,body) {
    const id='r'+(++noteId), sup=tag(doc,'sup','print-ref');
    sup.dataset.printRef=id;sup.textContent=label;
    const content=tag(doc,'div');content.append(...[...body.childNodes].map(el=>el.cloneNode(true)));
    records.set(id,{id,label,content,continued:false});node.replaceWith(sup);
  }
  for(const label of [...source.querySelectorAll('label.margin-toggle')]) {
    const toggle=label.nextElementSibling,body=toggle?.nextElementSibling;
    if(!body?.matches('.sidenote,.marginnote'))continue;
    ref(label,label.dataset.noteNumber||body.dataset.noteNumber||'⊕',body);toggle.remove();body.remove();
  }
  for(const block of source.querySelectorAll('.verse-block')) {
    const annotations=new Map([...block.querySelectorAll('.verse-annotations > aside')].map(el=>[el.id,el]));
    for(const link of [...block.querySelectorAll('.verse-note-marker')]) {
      const annotation=annotations.get(link.getAttribute('href')?.slice(1));if(!annotation)continue;
      const label=link.textContent.trim(), text=annotation.cloneNode(true);
      if(text.firstChild?.nodeType===3)text.firstChild.data=text.firstChild.data.replace(new RegExp('^'+(label==='⊕'?'⊕':label)+'\\s*'),'');
      ref(link,label,text);
    }
    block.querySelector('.verse-annotations')?.remove();
  }
  // All remote media must already have been converted to a local static
  // snapshot or a printable link by the build runner.
  if(source.querySelector('iframe,.visualization-host'))throw Error('Unprepared media in print source.');
  const blocks=[];
  for(const node of [...source.children].flatMap(el=>el.tagName==='SECTION'?[...el.children]:[el])) {
    if(node.matches('.verse-block')) {
      for(const passage of node.querySelectorAll('.verse-passage')) {
        const one=cloneShell(node);one.append(passage.cloneNode(true));blocks.push(one);
      }
    } else blocks.push(node);
  }
  doc.documentElement.classList.add('print-typeset');doc.documentElement.dataset.theme='light';
  const output=tag(doc,'main','print-document');doc.body.replaceChildren(output);
  let page, heading='', seenCount=0;
  const pages=[];
  // A separate off-page measurement track has exactly the same styling.
  const measuring=tag(doc,'div','print-body print-measuring');
  measuring.style.width='9.6in';measuring.style.height='7.06in';doc.body.append(measuring);
  const bodyH=measuring.getBoundingClientRect().height;
  const maxPages=1500;
  function fitMath(wrap) {
    // A newly cloned <img> may not have decoded yet, even when the source
    // image is cached. Explicit dimensions make measurement and PDF painting
    // identical, including inside a two-column figure.
    for(const img of wrap.querySelectorAll('img')) {
      const w=Number(img.getAttribute('width')),h=Number(img.getAttribute('height'));
      if(!(w>0&&h>0))continue;
      const available=img.closest('figure.caption-side')?5.7*PX:wrap.clientWidth;
      const factor=Math.min(1,available/w,5.8*PX/h);
      img.style.width=(w*factor)+'px';img.style.height=(h*factor)+'px';
      img.style.maxWidth='none';img.style.maxHeight='none';
    }
    for(const equation of wrap.querySelectorAll('.writer-equation')) {
      const math=equation.querySelector('math');if(!math)continue;
      const available=wrap.clientWidth, width=math.getBoundingClientRect().width;
      if(width>available-2&&available>0)equation.style.zoom=Math.max(.12,(available-3)/width);
    }
  }
  function wrapItem(node,wide=false) {
    const wrap=tag(doc,'div','print-item'+(wide?' print-wide':''));
    wrap.append(node.cloneNode(true));return wrap;
  }
  function wrapNote(record) {
    const wrap=tag(doc,'aside','print-rail-note'), label=tag(doc,'span','print-note-label');
    label.textContent=record.label+(record.continued?' (continued)':'')+' ';
    wrap.dataset.printNote=record.id;
    wrap.append(label,...[...record.content.childNodes].map(el=>el.cloneNode(true)));return wrap;
  }
  function size(wrap) {
    wrap.style.top='0';measuring.append(wrap);fitMath(wrap);
    const height=wrap.getBoundingClientRect().height;wrap.remove();return height;
  }
  function itemHeight(node,wide=false){return size(wrapItem(node,wide));}
  function noteHeight(record){return size(wrapNote(record));}
  function drop(body,wrap,top,created) {
    wrap.style.top=top+'px';body.append(wrap);fitMath(wrap);created.push(wrap);
    return top+wrap.getBoundingClientRect().height;
  }
  // Draining the rail always precedes any new anchor. A long note retains its
  // number and gets a continuation label; an unstarted deferred note doesn't.
  function layNote(body,record,anchor,rail,created,allowCarry) {
    const top=Math.max(anchor,rail?rail+NOTE_GAP:0), room=bodyH-top;
    const height=noteHeight(record);
    if(height<=room+EPS) {
      return {rail:drop(body,wrapNote(record),top,created),rest:null};
    }
    if(!allowCarry&&height<=bodyH+EPS)return null;
    if(room>=26*PX/72) {
      const split=bestSplit(record.content,splitInline(record.content),part=>noteHeight({...record,content:part})<=room+EPS);
      if(split) {
        return {rail:drop(body,wrapNote({...record,content:split.part}),top,created),rest:{...record,content:split.rest,continued:true}};
      }
    }
    if(!allowCarry)return null;
    return {rail,rest:record};
  }
  let carry=[];
  function newPage() {
    if(pages.length>=maxPages)throw Error('Print edition exceeds the page limit.');
    const sheet=tag(doc,'div','print-sheet'+(!pages.length?' print-first':''));
    const header=tag(doc,'div','print-header'),titleEl=tag(doc,'span'),sectionEl=tag(doc,'span');
    titleEl.textContent=title;sectionEl.textContent=heading;header.append(titleEl,sectionEl);
    const footer=tag(doc,'div','print-footer');footer.textContent=String(pages.length+1);
    const body=tag(doc,'div','print-body');sheet.append(header,body,footer);output.append(sheet);
    page={sheet,body,sectionEl,cursor:0,rail:0,items:0,bodyText:false,lastHeading:false};pages.push(page);
    const old=carry;carry=[];
    for(let i=0;i<old.length;i++) {
      const next=layNote(body,old[i],0,page.rail,[],true);
      page.rail=next.rail;
      if(next.rest){carry.push(next.rest,...old.slice(i+1));break;}
    }
    if(old.length&&page.rail===0)throw Error('An annotation contains an element too large to typeset.');
  }
  newPage();
  const wide=node=>node.matches('.fullwidth,figure.caption-side');
  const isHeading=node=>node.matches('h1,h2,h3');
  const gap=node=>node.matches('h1')?10:node.matches('h2,h3')?8:node.matches('.publication-date')?19:node.matches('.subtitle')?5:node.matches('.verse-block')?10:node.matches('figure,.embed-object,.table-wrapper,blockquote')?13:10;
  function trial(node,{commit=false,allowCarry=false,continuation=false}={}) {
    const full=wide(node), made=[];
    const base=full?Math.max(page.cursor,page.rail? page.rail+NOTE_GAP:0):page.cursor;
    if(full&&carry.length)return false;
    const wrap=wrapItem(node,full), end=drop(page.body,wrap,base,made);
    let rail=page.rail,queue=[...carry],ok=end<=bodyH+EPS;
    if(ok) {
      const bodyTop=page.body.getBoundingClientRect().top;
      for(const marker of wrap.querySelectorAll('[data-print-ref]')) {
        const record=records.get(marker.dataset.printRef);if(!record)continue;
        if(queue.length){if(!allowCarry){ok=false;break;}queue.push(record);continue;}
        const at=Math.max(0,marker.getBoundingClientRect().top-bodyTop);
        const placed=layNote(page.body,record,at,rail,made,allowCarry);
        if(!placed){ok=false;break;}
        rail=placed.rail;if(placed.rest)queue.push(placed.rest);
      }
    }
    // Horizontal overflow of a whole item must not disappear off the sheet.
    if(ok&&wrap.scrollWidth>wrap.clientWidth+2)ok=false;
    if(!ok||!commit){for(const el of made)el.remove();return ok;}
    page.cursor=end+gap(node);
    page.rail=full?Math.max(end,rail):rail;carry=queue;
    if(node.matches('h2,h3')) {
      heading=node.textContent.trim();
      if(page.items===0)page.sectionEl.textContent=heading;
    }
    page.items++;page.lastHeading=isHeading(node);
    if(!isHeading(node)&&!node.matches('.subtitle,.publication-date'))page.bodyText=true;
    seenCount+=wrap.querySelectorAll('[data-print-ref]').length;
    return true;
  }
  function strategy(node) {
    if(node.matches('.table-wrapper'))return splitRows(node);
    if(node.matches('.verse-block'))return splitVerse(node);
    if(node.matches('p,blockquote,.embed-x'))return splitInline(node);
    return null;
  }
  function minRest(node,part,rest) {
    if(!node.matches('p,blockquote'))return true;
    const h=itemHeight(node,wide(node)), minimum=2*16*PX/72-1;
    // Two lines on either side whenever the paragraph is long enough.
    return h<minimum*2|| (itemHeight(part,wide(node))>=minimum&&itemHeight(rest,wide(node))>=minimum);
  }
  function leadHeight(node) {
    if(!node)return 0;
    if(node.matches('h1,h2,h3,.subtitle,.publication-date'))return itemHeight(node,wide(node))+gap(node);
    if(strategy(node))return Math.min(itemHeight(node,wide(node)),2*16*PX/72);
    return itemHeight(node,wide(node));
  }
  function adjustOversize(node) {
    // Large images already use a physical height cap. Exceptionally long
    // captions or a single giant table row are scaled only as a last resort.
    const h=itemHeight(node,wide(node));
    if(h<=bodyH+EPS)return node;
    const factor=(bodyH-2)/h;
    if(factor<.62)return null;
    const copy=node.cloneNode(true);copy.style.zoom=factor;return copy;
  }
  for(let i=0;i<blocks.length;i++) {
    let node=blocks[i],continuation=false, attempts=0;
    if(isHeading(node)&&page.items) {
      let reserve=itemHeight(node,wide(node))+gap(node);
      for(let n=i+1;n<blocks.length;n++) {
        reserve+=leadHeight(blocks[n]);
        if(!blocks[n].matches('h1,h2,h3,.subtitle,.publication-date'))break;
      }
      let next=blocks[i+1];
      if(next&&wide(next)) {
        // Do not strand a heading above a full-width object whose space is
        // occupied by a carried annotation.
        while(carry.length)newPage();
        reserve=Math.max(reserve,page.rail-page.cursor+NOTE_GAP+leadHeight(next)+itemHeight(node)+gap(node));
      }
      if(page.cursor+reserve>bodyH+EPS)newPage();
    }
    while(node) {
      if(++attempts>maxPages*2)throw Error('Pagination did not converge.');
      if(trial(node,{commit:true,continuation}))break;
      const split=strategy(node);
      const select=allowCarry=>split&&bestSplit(node,split,part=>trial(part,{allowCarry,continuation}),(part,rest)=>minRest(node,part,rest));
      let cut=select(false);
      // If the page is effectively fresh, use rail continuation rather than
      // creating a succession of almost empty pages or detaching a heading.
      const fresh=!page.bodyText||page.lastHeading;
      if(!cut&&fresh) {
        if(trial(node,{commit:true,allowCarry:true,continuation}))break;
        cut=select(true);
      }
      if(cut) {
        if(!trial(cut.part,{commit:true,allowCarry:fresh,continuation}))throw Error('Print placement changed during measurement.');
        node=cut.rest;continuation=true;newPage();continue;
      }
      if(page.items||page.rail) { newPage();continue; }
      // Empty page, indivisible oversized content: keep it whole if readable.
      const adjusted=adjustOversize(node);
      if(adjusted&&adjusted!==node&&trial(adjusted,{commit:true,allowCarry:true}))break;
      throw Error('A '+node.tagName.toLowerCase()+' block cannot fit a print page without losing content.');
    }
  }
  while(carry.length)newPage();
  measuring.remove();
  if(seenCount!==records.size)throw Error('Reference count changed during print composition.');
  assertPrintGeometry(doc);
  return {pages:pages.length,notes:records.size};
}

// Repeat after font and image decoding: the PDF is never written if final
// geometry disagrees with the measured page composition.
export function assertPrintGeometry(doc=document) {
  for(const body of doc.querySelectorAll('.print-sheet > .print-body')) {
    const rect=body.getBoundingClientRect(),items=[...body.children];
    const boxes=items.map(el=>el.getBoundingClientRect());
    for(let i=0;i<items.length;i++) {
      const el=items[i],r=boxes[i];
      if(r.bottom>rect.bottom+1||r.right>rect.right+1||el.scrollWidth>el.clientWidth+2)throw Error('Print page overflow.');
      for(const img of el.querySelectorAll('img')) {
        const child=img.getBoundingClientRect();
        if(child.bottom>r.bottom+1||child.right>r.right+1)throw Error('Print image exceeds its reserved space.');
      }
      for(let j=0;j<i;j++) {
        const q=boxes[j];
        if(Math.min(r.right,q.right)-Math.max(r.left,q.left)>1&&Math.min(r.bottom,q.bottom)-Math.max(r.top,q.top)>1)throw Error('Overlapping print elements.');
      }
    }
  }
}
