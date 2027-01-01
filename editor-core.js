import {validateScript} from './script-core.js?v=20261106-1';
import {equationMarkup} from './equations.js?v=20261228-1';

export const PUBLIC_REPOSITORY = 'barasch/notes';
export const DRAFT_REPOSITORY = 'barasch/writer-private';
export const REPOSITORY = PUBLIC_REPOSITORY;
export const DRAFT_BRANCH = 'main';
export const AUTH_PATH = 'editor-auth.json';
const ITERATIONS = 500_000;

export function slugify(value) {
  return value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 90).replace(/-$/, '');
}

export function escapeHTML(value = '') {
  return String(value).replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
}

export function smartQuote(mark, before = '', after = '') {
  if (mark !== "'" && mark !== '"') return mark;
  before = String(before).replace(/\u200b/g, '');
  after = String(after).replace(/\u200b/g, '');
  const previous = before.at(-1) || '';
  const next = after[0] || '';
  const opening = mark === '"' ? '“' : '‘';
  const closing = mark === '"' ? '”' : '’';

  // A single mark beside a word or number is an apostrophe. The look-ahead
  // covers an abbreviated year when text already follows the caret.
  if (mark === "'" && (/^[\p{L}\p{N}]$/u.test(previous)
    || (/^\d$/u.test(next) && (!previous || /^[\s([{<«‹“‘]$/u.test(previous))))) return closing;

  if (!previous || /^[\s([{<«‹“‘]$/u.test(previous)) return opening;
  if (/^[–—]$/u.test(previous)) {
    // A dash may introduce a quotation or end an interrupted one. An
    // unmatched smart opening mark resolves that otherwise ambiguous case.
    return before.lastIndexOf(opening) > before.lastIndexOf(closing) ? closing : opening;
  }
  return closing;
}

export function smartApostrophePrefix(value = '') {
  return String(value).replace(
    /(^|[\s([{<«‹“])‘(?=(?:\d{2}s|t(?:is|was|were|will)|cause|em|round|til|bout)$)/iu,
    '$1’',
  );
}

export function safeURL(value) {
  const url = String(value || '').trim();
  if (!url || /[\u0000-\u001f\u007f]/.test(url) || url.startsWith('//')) return '';
  if (/^(https?:|mailto:)/i.test(url)) return url;
  if (/^[a-z][a-z\d+.-]*:/i.test(url)) return '';
  return url.startsWith('/') ? '' : url;
}

export function safeImageURL(value) {
  const source=String(value||'').trim();
  if(!source || /[\u0000-\u001f\u007f]/.test(source)) return '';
  try {
    const url=new URL(source);
    return url.protocol==='https:' ? url.href : '';
  } catch { return ''; }
}

export function sameDraftContent(left, right) {
  const authored = value => value?.kind === 'script' ? ({
    version:value?.version,
    kind:'script',
    id:value?.id,
    slug:value?.slug,
    title:value?.title,
    blocks:value?.blocks,
  }) : ({
    version:value?.version,
    kind:'note',
    id:value?.id,
    slug:value?.slug,
    title:value?.title,
    subtitle:value?.subtitle,
    publicSlug:value?.publicSlug||'',
    publicationDate:value?.publicationDate,
    blocks:value?.blocks,
    notes:value?.notes,
    objects:value?.objects,
  });
  return JSON.stringify(authored(left)) === JSON.stringify(authored(right));
}

export function newNote() {
  const now = Date.now();
  return {
    version: 1, kind: 'note', id: crypto.randomUUID(), slug: '', title: '', subtitle: '',
    publicationDate: '', remoteSha: null, blocks: [{type:'h2',html:''}],
    notes: {}, objects: {}, createdAt: now, updatedAt: now,
  };
}

export function validateNote(value) {
  if (!value || ![1,2,3].includes(value.version) || (value.kind && value.kind !== 'note')
    || !Array.isArray(value.blocks) || !value.notes || !value.objects) {
    throw new Error('This draft uses a format the editor cannot read. No changes were made.');
  }
  if (typeof value.id !== 'string' || !/^[a-zA-Z0-9-]{1,80}$/.test(value.id)
    || (value.slug && !/^[a-z0-9-]{1,90}$/.test(value.slug))
     || (value.publicSlug && !/^[a-z0-9-]{1,90}$/.test(value.publicSlug))
    || Object.keys(value.notes).some(id=>!/^[a-zA-Z0-9-]{1,80}$/.test(id))
    || Object.keys(value.objects).some(id=>!/^[a-zA-Z0-9-]{1,80}$/.test(id))) {
    throw new Error('This draft has an invalid address or reference. No changes were made.');
  }
  if(value.publicationId&&!/^[a-zA-Z0-9-]{1,80}$/.test(value.publicationId))throw new Error('Invalid publication identifier.');
  if(value.blocks.some(block=>block.type==='verse'&&!validVerse(block)))throw new Error('This draft contains invalid verse.');
  value.kind='note';
  return value;
}

export function documentKind(value) { return value?.kind === 'script' ? 'script' : 'note'; }
export function validateDocument(value) {
  return documentKind(value) === 'script' ? validateScript(value) : validateNote(value);
}
export function draftPath(valueOrKind,slug) {
  const kind=typeof valueOrKind==='string'?valueOrKind:documentKind(valueOrKind);
  const name=slug ?? valueOrKind?.slug;
  return `drafts/${kind === 'script' ? 'scripts' : 'notes'}/${name}.json`;
}

// The same narrow HTML vocabulary is used for live editing, local recovery, and publication.
// In particular, pasted markup can never introduce scripts or new image URLs.
export function cleanInline(html, notes, {published = false, allowNotes = true, noteNumbers = null, editing = false, renderEquations = false} = {}) {
  const template = document.createElement('template');
  template.innerHTML = String(html || '');
  const isBlock = node => node.nodeType === 1 && /^(DIV|P)$/.test(node.tagName);
  const walkChildren = nodes => nodes.map((node,index) => {
    const previous=nodes[index-1];
    const needsBreak=index>0 && (isBlock(node)||isBlock(previous))
      && node.nodeName!=='BR' && previous.nodeName!=='BR';
    return `${needsBreak ? '<br>' : ''}${walk(node)}`;
  }).join('');
  const walk = node => {
    if (node.nodeType === 3) return escapeHTML(published ? node.nodeValue.replace(/\u200b/g,'') : node.nodeValue);
    if (node.nodeType !== 1) return '';
    const tag = node.tagName.toLowerCase();
    if (tag === 'span' && node.hasAttribute('data-math-source')) {
      return equationMarkup(node.getAttribute('data-math-source'),node.getAttribute('data-math-display')==='display',{editing,published,render:renderEquations});
    }
    if (tag === 'span' && allowNotes && node.hasAttribute('data-note-id')) {
      const id = node.getAttribute('data-note-id');
      const note = notes[id];
      if (!note || !/^[a-zA-Z0-9-]{1,80}$/.test(id)) return '';
      if (!published) return `<span class="editor-reference" data-note-id="${id}" contenteditable="false">${note.type === 'margin' ? '⊕' : '·'}</span>`;
      const prefix = note.type === 'margin' ? 'mn' : 'sn';
      const numeric=note.type==='sidenote'&&noteNumbers?.has(id)?` data-note-number="${noteNumbers.get(id)}"`:'';
      const noteId = `${prefix}-${id}`;
      const label = note.type === 'margin'
        ? `<label for="${noteId}" class="margin-toggle">&#8853;</label>`
        : `<label for="${noteId}" class="margin-toggle sidenote-number"${numeric}></label>`;
      return `${label}<input type="checkbox" id="${noteId}" class="margin-toggle"/><span class="${note.type === 'margin' ? 'marginnote' : 'sidenote'}"${numeric}>${cleanInline(note.html, notes, {allowNotes:false,published:true})}</span>`;
    }
    if (tag === 'span' && allowNotes && node.hasAttribute('data-note-tail')) {
      // Older drafts placed text after a reference inside another editing host.
      // Bring that text back into the paragraph's single editing host.
      return walkChildren([...node.childNodes]);
    }
    let inner = walkChildren([...node.childNodes]);
    if (tag === 'br') return '<br>';
    // The native editing engine can move semantic styles onto adjacent inline
    // elements when a formatting command splits a nested run. Preserve only
    // the supported typography as canonical tags, never arbitrary CSS.
    if (/^(span|font|b|strong|i|em|u|cite|sup|sub|a)$/.test(tag)) {
      const style=document.createElement('span').style;style.cssText=node.getAttribute('style')||'';
      const weight=style.fontWeight;
      if(!['b','strong'].includes(tag)&&(weight==='bold'||Number(weight)>=600))inner=`<strong>${inner}</strong>`;
      if(!['i','em'].includes(tag)&&/^(italic|oblique)/.test(style.fontStyle))inner=`<em>${inner}</em>`;
      if(tag!=='u'&&/\bunderline\b/.test(style.textDecorationLine||style.textDecoration))inner=`<u>${inner}</u>`;
      if(tag!=='sup'&&style.verticalAlign==='super')inner=`<sup>${inner}</sup>`;
      if(tag!=='sub'&&style.verticalAlign==='sub')inner=`<sub>${inner}</sub>`;
    }
    if (tag === 'span' || tag === 'font') {
      const caps = ['writer-smallcaps','writer-normalcaps'].find(cls => node.classList.contains(cls) || node.getAttribute('face')===cls || node.style?.fontFamily?.replace(/["']/g,'')===cls);
      // In the editing host use the browser’s removable fontName representation.
      // Saved and published HTML retain the canonical class-based spans.
      if(caps) return editing&&!published ? `<font face="${caps}">${inner}</font>` : `<span class="${caps}">${inner}</span>`;
    }
    if (tag === 'b' || tag === 'strong') return `<strong>${inner}</strong>`;
    if (tag === 'i' || tag === 'em') return `<em>${inner}</em>`;
    if (tag === 'u') return `<u>${inner}</u>`;
    if (tag === 'cite' || tag === 'sup' || tag === 'sub') return `<${tag}>${inner}</${tag}>`;
    if (tag === 'a') {
      const href = safeURL(node.getAttribute('href'));
      return href ? `<a href="${escapeHTML(href)}">${inner}</a>` : inner;
    }
    return inner;
  };
  return walkChildren([...template.content.childNodes]);
}

export function blocksFromEditor(editor, notes) {
  const blocks = [];
  const add = node => {
    if (node.nodeType === 3) {
      if (node.textContent.trim()) blocks.push({type:'p',html:escapeHTML(node.textContent)});
      return;
    }
    if (node.nodeType !== 1) return;
    if (node.hasAttribute('data-verse-id')) {
      blocks.push(verseFromEditor(node,notes));return;
    }
    if (node.hasAttribute('data-object-id')) {
      blocks.push({type:'object',id:node.getAttribute('data-object-id')});
      return;
    }
    const tag = node.tagName.toLowerCase();
    if (['p','h2','h3'].includes(tag)) {
      blocks.push({type:tag,html:cleanInline(node.innerHTML,notes)});
    } else if (tag === 'div' && [...node.children].some(child => /^(P|DIV|H2|H3|FIGURE)$/.test(child.tagName))) {
      [...node.childNodes].forEach(add);
    } else {
      blocks.push({type:'p',html:cleanInline(node.innerHTML,notes)});
    }
  };
  [...editor.childNodes].forEach(add);
  return blocks.length ? blocks : [{type:'p',html:''}];
}

const httpsURL = value => safeImageURL(value) || '';

function cleanTwitterChildren(nodes) {
  const walk=node=>{
    if(node.nodeType===3) return escapeHTML(node.nodeValue);
    if(node.nodeType!==1) return '';
    const tag=node.tagName.toLowerCase();
    if(tag==='script'||tag==='style') return '';
    const inner=[...node.childNodes].map(walk).join('');
    if(tag==='br') return '<br>';
    if(tag==='strong'||tag==='em') return `<${tag}>${inner}</${tag}>`;
    if(tag==='p') {
      const language=node.getAttribute('lang')||'';
      const direction=node.getAttribute('dir')||'';
      const lang=/^[a-z-]{1,20}$/i.test(language)?` lang="${escapeHTML(language)}"`:'';
      const dir=/^(ltr|rtl|auto)$/.test(direction)?` dir="${direction}"`:'';
      return `<p${lang}${dir}>${inner}</p>`;
    }
    if(tag==='a') {
      const href=httpsURL(node.getAttribute('href'));
      return href?`<a href="${escapeHTML(href)}">${inner}</a>`:inner;
    }
    return inner;
  };
  return [...nodes].map(walk).join('');
}

function twitterEmbedHTML(value='') {
  const template=document.createElement('template');template.innerHTML=String(value||'');
  const blockquote=template.content.querySelector('blockquote.twitter-tweet');
  if(!blockquote) return '';
  return `<blockquote class="twitter-tweet">${cleanTwitterChildren(blockquote.childNodes)}</blockquote>`;
}

export function normalizeEmbedCode(value, {fullwidth=false,mode='external',caption=''}={}) {
  if(mode==='html') {
    const code=String(value??'');
    if(!code.trim())throw new Error('Paste the HTML visualization source.');
    if(new TextEncoder().encode(code).length>500000)throw new Error('A visualization may contain up to 500 KB of self-contained HTML, CSS and JavaScript.');
    return {type:'embed',provider:'html',code,caption:String(caption??'').trim(),fullwidth:Boolean(fullwidth)};
  }
  const template=document.createElement('template');template.innerHTML=String(value||'').trim();
  const elements=[...template.content.children];
  const scripts=elements.filter(element=>element.tagName==='SCRIPT');
  const twitter=elements.find(element=>element.matches('blockquote.twitter-tweet'));
  if(twitter) {
    const standardScript=element=>element.tagName==='SCRIPT'&&httpsURL(element.src)==='https://platform.x.com/widgets.js';
    if(elements.some(element=>element!==twitter&&!standardScript(element))||scripts.some(script=>!standardScript(script))) {
      throw new Error('X embeds may contain only the post blockquote and the standard platform.x.com widget script.');
    }
    return {type:'embed',provider:'x',html:twitterEmbedHTML(twitter.outerHTML),fullwidth:Boolean(fullwidth)};
  }
  if(scripts.length) throw new Error('This provider’s script is not supported. X widget code and single HTTPS iframes are supported.');
  if(elements.length!==1||elements[0].tagName!=='IFRAME') throw new Error('Paste an X post embed or one HTTPS iframe.');
  const iframe=elements[0],src=httpsURL(iframe.getAttribute('src'));
  if(!src) throw new Error('Embedded media must use an HTTPS iframe address.');
  const width=Number.parseFloat(iframe.getAttribute('width'));
  const height=Number.parseFloat(iframe.getAttribute('height'));
  const aspectRatio=width>0&&height>0?Math.min(4,Math.max(.25,width/height)):16/9;
  const allow=String(iframe.getAttribute('allow')||'').replace(/[\u0000-\u001f\u007f]/g,'').slice(0,500);
  return {type:'embed',provider:'iframe',src,title:String(iframe.getAttribute('title')||'Embedded media').slice(0,300),allow,allowFullscreen:iframe.hasAttribute('allowfullscreen'),aspectRatio,fullwidth:Boolean(fullwidth)};
}

// A passage is an independently editable pair of line streams. Blank authored
// lines are retained; display wraps are never persisted as lines.
export function newVerse(mode='single',html='') {
  return {type:'verse',id:crypto.randomUUID(),mode,start:1,interval:1,groups:[{source:[html],translation:['']}]};
}
function lineHTML(line,notes,options={}) {
  return cleanInline(String(line||''),notes,options);
}
function validVerse(block) {
  return block && /^[a-zA-Z0-9-]{1,80}$/.test(block.id||'') &&
    ['single','parallel'].includes(block.mode) && Number.isSafeInteger(block.start) && block.start>=1 &&
    [1,5].includes(block.interval) && Array.isArray(block.groups) && block.groups.length>0 &&
    block.groups.every(group=>['source','translation'].every(side=>Array.isArray(group[side]) && group[side].length>0 && group[side].every(line=>typeof line==='string')));
}
export function renumberVerse(element) {
  let number=Number(element.dataset.verseStart)||1;
  const interval=Number(element.dataset.verseInterval)||1;
  for(const line of element.querySelectorAll('.verse-source .verse-line')) {
    delete line.dataset.lineNumber;
    if(!line.textContent.replace(/\u200b/g,'').trim()&&!line.querySelector('[data-note-id]'))continue;
    if(interval===1||number%interval===0)line.dataset.lineNumber=String(number);
    number++;
  }
}
export function verseFromEditor(element,notes) {
  const groups=[...element.querySelectorAll(':scope > .verse-passage')].map(group=>{
    const lane=side=>{
      const field=group.querySelector(`[data-verse-side="${side}"]`);
      if(!field)return [''];
      const lines=[...field.children].filter(child=>child.classList.contains('verse-line'));
      return lines.length?lines.map(line=>cleanInline(line.innerHTML,notes)):[''];
    };
    return {source:lane('source'),translation:lane('translation')};
  });
  return {type:'verse',id:element.dataset.verseId,mode:element.dataset.verseMode==='parallel'?'parallel':'single',
    start:Math.max(1,Number(element.dataset.verseStart)||1),interval:Number(element.dataset.verseInterval)===5?5:1,groups:groups.length?groups:[{source:[''],translation:['']}]};
}
export function versePassageHTML(group,mode,notes,{published=false,number=()=>'',noteNumbers=new Map(),annotations=[]}={}) {
  const lane=side=>{
    const lines=(group[side]||['']).map(line=>{
      let html=lineHTML(line,notes,{editing:!published,renderEquations:published});
      const template=document.createElement('template');template.innerHTML=html;
      const nonempty=template.content.textContent.replace(/\u200b/g,'').trim()||template.content.querySelector('[data-note-id]');
      const numeral=side==='source'&&nonempty?number():'';
      if(published) {
        for(const marker of template.content.querySelectorAll('[data-note-id]')) {
          const id=marker.dataset.noteId,data=notes[id];if(!data)continue;
          const ref=document.createElement('a');ref.className='verse-note-marker';ref.href=`#verse-note-${id}`;
          ref.textContent=data.type==='margin'?'⊕':String(noteNumbers.get(id)||'·');
          // Numbering is shared with prose. Advance the public CSS counter for verse sidenotes.
          if(data.type!=='margin')ref.classList.add('verse-sidenote-number');
          marker.replaceWith(ref);
          annotations.push({id,data});
        }
        html=template.innerHTML.replace(/\u200b/g,'');
      }
      return `<div class="verse-line"${numeral?` data-line-number="${numeral}"`:''} dir="auto">${html||'<br>'}</div>`;
    }).join('');
    return `<div class="verse-lane verse-${side}" data-verse-side="${side}"${published?'':' contenteditable="true" role="textbox" aria-multiline="true" aria-label="'+(side==='source'?'Verse':'Translation')+'"'}>${lines}</div>`;
  };
  return `<div class="verse-passage">${lane('source')}${mode==='parallel'?lane('translation'):''}</div>`;
}
function verseHTML(block,doc,published=false,noteNumbers=new Map()) {
  if(!validVerse(block))throw new Error('Invalid verse block.');
  let n=block.start;
  const number=()=>{const value=n++;return block.interval===1||value%block.interval===0?value:'';};
  const annotations=[];
  const parts=block.groups.map(group=>versePassageHTML(group,block.mode,doc.notes,{published,number,noteNumbers,annotations})).join('');
  const attrs=`data-verse-id="${block.id}" data-verse-mode="${block.mode}" data-verse-start="${block.start}" data-verse-interval="${block.interval}"`;
  const refs=published&&annotations.length?`<div class="verse-annotations">${annotations.map(({id,data})=>`<aside id="verse-note-${id}">${data.type==='margin'?'⊕':noteNumbers.get(id)||'·'} ${cleanInline(data.html,doc.notes,{published:true,allowNotes:false})}</aside>`).join('')}</div>`:'';
  return `<div class="verse-block" ${attrs}${published?'':' contenteditable="false"'}>${published?`<div class="verse-passages">${parts}</div>`:parts}${refs}</div>`;
}

function quoteSourceHTML(object) {
  const source=String(object.source||'').trim(),url=safeURL(object.sourceUrl);
  if(!source&&!url) return '';
  const label=escapeHTML(source||url);
  return `<footer><cite>${url?`<a href="${escapeHTML(url)}">${label}</a>`:label}</cite></footer>`;
}

function quoteTextHTML(value) {
  return escapeHTML(value).replace(/\r\n?|\n/g,'<br>');
}

function visualizationHTML(object,{editing=false,id=''}={}) {
  const validated=normalizeEmbedCode(object.code,{mode:'html',caption:object.caption,fullwidth:object.fullwidth});
  const classes=`${editing?'editor-object ':''}embed-object embed-visualization${validated.fullwidth?' fullwidth':''}`;
  const edit=editing?'<button type="button" class="visualization-edit" aria-label="Edit visualization">Edit</button>':'';
  const caption=validated.caption?`<div class="visualization-caption">${escapeHTML(validated.caption)}</div>`:'';
  const host=`<div class="visualization-host" data-visualization-title="${escapeHTML(validated.caption||'Interactive visualization')}" data-visualization-code="${escapeHTML(validated.code)}">${editing?'':'<noscript>Enable JavaScript to view the visualization.</noscript>'}</div>`;
  return `<div class="${classes}"${editing?` data-object-id="${escapeHTML(id)}" contenteditable="false"`:''}>${edit}${host}${caption}</div>`;
}
export function editorBlockHTML(block, doc) {
  if(block.type==='verse')return verseHTML(block,doc);
  if (block.type === 'object') {
    const object = doc.objects[block.id];
    if (!object) return '';
    const id = escapeHTML(block.id);
    if (object.type === 'image') {
      const placement=object.captionPlacement==='side'?'side':'below';
      const caption=cleanInline(object.captionHTML ?? escapeHTML(object.caption||''),{},{allowNotes:false,editing:true});
      return `<figure class="editor-object image-object caption-${placement} ${object.fullwidth ? 'fullwidth' : ''}" data-object-id="${id}" contenteditable="false"><img src="${escapeHTML(object.data)}" alt="${escapeHTML(object.alt)}"><figcaption data-image-caption="true" contenteditable="true" role="textbox" aria-label="Image caption" spellcheck="true">${caption}</figcaption></figure>`;
    }
    if (object.type === 'table') {
      return `<div class="editor-object editor-table ${object.fullwidth ? 'fullwidth' : ''}" data-object-id="${id}" contenteditable="false">${tableHTML(object)}</div>`;
    }
    if (object.type === 'embed') {
      if(object.provider==='html')return visualizationHTML(object,{editing:true,id:block.id});
      const classes=`editor-object embed-object embed-${object.provider==='x'?'x':'iframe'} ${object.fullwidth?'fullwidth':''}`;
      if(object.provider==='x') return `<div class="${classes}" data-object-id="${id}" contenteditable="false"><p class="embed-label">X post · static preview</p>${twitterEmbedHTML(object.html)}</div>`;
      const source=httpsURL(object.src);
      const host=source?new URL(source).hostname:'invalid address';
      return `<div class="${classes}" data-object-id="${id}" contenteditable="false"><p class="embed-label">Embedded media · ${escapeHTML(host)}</p><p>${escapeHTML(object.title||source||'External media')}</p></div>`;
    }
    return `<blockquote class="editor-object pullquote" data-object-id="${id}" contenteditable="false"><p>${quoteTextHTML(object.text)}</p>${quoteSourceHTML(object)}</blockquote>`;
  }
  const tag = ['p','h2','h3'].includes(block.type) ? block.type : 'p';
  return `<${tag}>${cleanInline(block.html,doc.notes,{editing:true}) || '<br>'}</${tag}>`;
}

export function tableHTML(object) {
  const source = String(object.tsv || '').replace(/\r?\n+$/, '');
  if (!source.trim()) return '';
  const rows = source.split(/\r?\n/).map(row => row.split('\t'));
  if (rows.length > 1001 || rows.some(row => row.length > 20)) {
    throw new Error('Tables support up to 20 columns and 1,000 data rows.');
  }
  const maxColumns = Math.max(...rows.map(row=>row.length));
  const header=`<tr>${Array.from({length:maxColumns},(_,col)=>`<th scope="col">${escapeHTML(rows[0][col] || '')}</th>`).join('')}</tr>`;
  const data=rows.slice(1).map(row=>`<tr>${Array.from({length:maxColumns},(_,col)=>{
    const value=row[col]||'';
    return `<td${/^[\s$€£−+\-\d,.%]+$/.test(value) ? ' class="numeric"' : ''}>${escapeHTML(value)}</td>`;
  }).join('')}</tr>`).join('');
  return `<table class="note-table">${object.caption ? `<caption>${escapeHTML(object.caption)}</caption>` : ''}<thead>${header}</thead><tbody>${data}</tbody></table>`;
}

export function publicSlug(note) {return note.publicSlug||note.slug;}
// Edition-specific names keep old cached PDFs from being mistaken for a republication.
export function printEditionPath(note) {
  const slug=publicSlug(note), edition=note.publicationId;
  return /^[a-z0-9-]{1,90}$/.test(slug||'')&&/^[a-zA-Z0-9-]{1,80}$/.test(edition||'') ? `print-editions/${slug}/${edition}.pdf` : '';
}
export function archivePath(slug){return `published/notes/${slug}.json`;}
export function ownsPublishedPage(file,note,{edition=false}={}) {
  return Boolean(file?.text.includes(`<meta name="notes-editor-id" content="${escapeHTML(note.id)}"/>`) &&
    (!edition||(note.publicationId&&note.remoteSha&&file.text.includes(`<meta name="notes-editor-publication" content="${escapeHTML(note.publicationId)}"/>`)&&file.text.includes(`<meta name="notes-editor-source" content="${escapeHTML(note.remoteSha)}"/>`))));
}

export function imagePath(note, id, object) {
  const subtype = object.data.match(/^data:image\/(png|jpeg|gif|webp);base64,/i)?.[1]?.toLowerCase();
  if (!subtype) throw new Error('Unsupported image format. Use PNG, JPEG, GIF, or WebP.');
  return `img/${publicSlug(note)}/${id}.${subtype === 'jpeg' ? 'jpg' : subtype}`;
}

function imageCaptionHTML(object,{published=false}={}) {
  return cleanInline(object.captionHTML ?? escapeHTML(object.caption||''),{},{published,allowNotes:false});
}

export function publishedBlockHTML(block, doc,noteNumbers=new Map()) {
  if(block.type==='verse')return verseHTML(block,doc,true,noteNumbers);
  if (block.type === 'object') {
    const object = doc.objects[block.id];
    if (!object) return '';
    if (object.type === 'image') {
      const source=object.external?safeImageURL(object.data):imagePath(doc,block.id,object);
      if(!source) throw new Error('An external image must use a valid HTTPS address.');
      const placement=object.captionPlacement==='side'?'side':'below';
      const classes=[object.fullwidth?'fullwidth':'',`caption-${placement}`].filter(Boolean).join(' ');
      const caption=imageCaptionHTML(object,{published:true});
      const hasCaption=caption.replace(/<br\s*\/?\s*>/gi,'').trim();
      return `<figure class="${classes}"><img src="${escapeHTML(source)}" alt="${escapeHTML(object.alt)}" loading="lazy" decoding="async"/>${hasCaption?`<figcaption>${caption}</figcaption>`:''}</figure>`;
    }
    if (object.type === 'table') return `<div class="table-wrapper editor-published-table ${object.fullwidth ? 'fullwidth' : ''}">${tableHTML(object)}</div>`;
    if (object.type === 'embed') {
      if(object.provider==='html')return visualizationHTML(object);
      const classes=`embed-object embed-${object.provider==='x'?'x':'iframe'} ${object.fullwidth?'fullwidth':''}`;
      if(object.provider==='x') {
        const fallback=twitterEmbedHTML(object.html);
        if(!fallback) throw new Error('This X embed is missing its quoted post.');
        return `<div class="${classes}">${fallback}</div>`;
      }
      const source=httpsURL(object.src);
      if(!source) throw new Error('Embedded media must use an HTTPS iframe address.');
      const ratio=Number.isFinite(object.aspectRatio)?Math.min(4,Math.max(.25,object.aspectRatio)):16/9;
      const allow=String(object.allow||'').replace(/[\u0000-\u001f\u007f]/g,'').slice(0,500);
      return `<div class="${classes}" style="--embed-ratio:${ratio}"><iframe src="${escapeHTML(source)}" title="${escapeHTML(object.title||'Embedded media')}" loading="lazy" referrerpolicy="strict-origin-when-cross-origin"${allow?` allow="${escapeHTML(allow)}"`:''}${object.allowFullscreen?' allowfullscreen':''}></iframe></div>`;
    }
    return `<blockquote class="pullquote"><p>${quoteTextHTML(object.text)}</p>${quoteSourceHTML(object)}</blockquote>`;
  }
  const tag = ['p','h2','h3'].includes(block.type) ? block.type : 'p';
  return `<${tag}>${cleanInline(block.html,doc.notes,{published:true,noteNumbers})}</${tag}>`;
}

export function renderPublishedPage(doc) {
  validateNote(doc);
  if (!doc.slug || !doc.title.trim()) throw new Error('Add a title and save a draft before publishing.');
  const noteNumbers=new Map();let nextNumber=0;
  for(const block of doc.blocks) {
    const strings=block.type==='verse'?block.groups.flatMap(group=>[...group.source,...(block.mode==='parallel'?group.translation:[])]):[block.html||''];
    for(const text of strings) {
      const template=document.createElement('template');template.innerHTML=text;
      for(const marker of template.content.querySelectorAll('[data-note-id]')) {
        const id=marker.dataset.noteId;
        if(doc.notes[id]?.type!=='margin'&&doc.notes[id]&&!noteNumbers.has(id))noteNumbers.set(id,++nextNumber);
      }
    }
  }
  const sections = ['<section>'];
  for (const block of doc.blocks) {
    if (block.type === 'h2') sections.push('</section>','<section>');
    sections.push(publishedBlockHTML(block,doc,noteNumbers));
  }
  sections.push('</section>');
  const title = escapeHTML(doc.title.trim());
  const subtitle = doc.subtitle.trim();
  const date = doc.publicationDate || localISODate();
  const printPath=printEditionPath(doc);
  const printControl=printPath?`<div class="note-print-control"><a class="note-print-link" data-note-print href="${printPath}" target="_blank" rel="noopener" title="Print or save PDF" aria-label="Print or save PDF"><svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9V3h12v6M6 17H4a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-2"/><path d="M6 14h12v7H6zM18 12h1"/></svg></a><span class="note-print-status" role="status" hidden></span></div>`:'';
  const printScript=printPath?'\n  <script type="module" src="notes-print-link.js?v=20270101-1"></script>':'';
  const visualizationScript=doc.blocks.some(block=>block.type==='object'&&doc.objects[block.id]?.provider==='html')
    ? '\n  <script type="module" src="visualizations.js?v=20261228-1"></script>' : '';
  const twitterScript=Object.values(doc.objects).some(object=>object.type==='embed'&&object.provider==='x')
    ? '\n  <script async src="https://platform.x.com/widgets.js" charset="utf-8"></script>' : '';
  return `<!DOCTYPE html>\n<html lang="en">\n<head>\n  <meta charset="utf-8"/>\n  <meta name="viewport" content="width=device-width, initial-scale=1">\n  <meta name="date" content="${escapeHTML(date)}"/>\n  <meta name="notes-editor" content="1"/>\n  <meta name="notes-editor-id" content="${escapeHTML(doc.id)}"/>${doc.publicationId?`\n  <meta name="notes-editor-publication" content="${escapeHTML(doc.publicationId)}"/>\n  <meta name="notes-editor-source" content="${escapeHTML(doc.remoteSha||'')}"/>`: ''}\n  <meta name="description" content="${escapeHTML(subtitle || doc.title)}"/>\n  <title>${title} — Notes</title>\n  <link rel="stylesheet" href="tufte.css?v=20270101-1"/>\n  <link rel="icon" type="image/png" href="favicon.png"/>\n</head>\n<body>\n  <header class="site-header" id="top"><div class="site-identity"><a class="site-mark-link" href="https://barasch.github.io/index/" aria-label="SB home"><img src="favicon.png" alt=""/></a><a class="site-wordmark" href="index.html" aria-label="Notes home"><span>Notes</span></a></div>${printControl}</header>\n  <article>\n    <h1 class="page-title">${title}</h1>\n    ${subtitle ? `<p class="subtitle">${escapeHTML(subtitle)}</p>` : ''}\n    <p class="publication-date"><time datetime="${escapeHTML(date)}">${escapeHTML(formatDate(date))}</time></p>\n    ${sections.join('\n    ')}\n  </article>\n  <footer class="site-footer"><nav class="footer-links" aria-label="Footer"><a href="#top">Top</a><a href="index.html">Notes</a><a href="https://github.com/barasch/notes">Source</a><span>© 2026 SB</span></nav></footer>${twitterScript}${visualizationScript}${printScript}\n</body>\n</html>\n`;
}

export function localISODate() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}

export function formatDate(date) {
  const [y,m,d] = date.split('-').map(Number);
  return new Date(y,m-1,d).toLocaleDateString(undefined,{year:'numeric',month:'long',day:'numeric'});
}

export function updateIndex(html, note) {
  const parser = new DOMParser();
  const page = parser.parseFromString(html,'text/html');
  const list = page.querySelector('.notes-list');
  if (!list) throw new Error('The notes index has no published-notes list.');
  const previous = [...list.children].find(li => li.getAttribute('data-note-slug') === publicSlug(note));
  const item = previous || page.createElement('li');
  item.setAttribute('data-note-slug',publicSlug(note));
  item.replaceChildren();
  const link = page.createElement('a'); link.href = `${publicSlug(note)}.html`; link.textContent = note.title.trim();
  const time = page.createElement('time'); time.className = 'publication-date';
  time.dateTime = note.publicationDate; time.textContent = formatDate(note.publicationDate);
  item.append(link,time);
  if (!previous) { const before=[...list.children].find(row=>(row.querySelector('time')?.dateTime||'')<note.publicationDate); list.insertBefore(item,before||null); }
  return `<!DOCTYPE html>\n${page.documentElement.outerHTML}\n`;
}

const bytesToBase64 = bytes => {
  let binary = '';
  for (let i=0;i<bytes.length;i+=8192) binary += String.fromCharCode(...bytes.subarray(i,i+8192));
  return btoa(binary);
};
const base64ToBytes = text => Uint8Array.from(atob(text.replace(/\s/g,'')),c=>c.charCodeAt(0));
export const utf8Base64 = value => bytesToBase64(new TextEncoder().encode(value));
export const base64UTF8 = value => new TextDecoder().decode(base64ToBytes(value));

export function freshSalt() { return bytesToBase64(crypto.getRandomValues(new Uint8Array(16))); }
export async function keyFromPassphrase(passphrase,salt,iterations=ITERATIONS) {
  const material = await crypto.subtle.importKey('raw',new TextEncoder().encode(passphrase),'PBKDF2',false,['deriveKey']);
  return crypto.subtle.deriveKey({name:'PBKDF2',salt:base64ToBytes(salt),iterations,hash:'SHA-256'},material,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}
export async function seal(value,key) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt({name:'AES-GCM',iv},key,new TextEncoder().encode(value));
  return {iv:bytesToBase64(iv),data:bytesToBase64(new Uint8Array(cipher))};
}
export async function unseal(record,key) {
  const plaintext = await crypto.subtle.decrypt({name:'AES-GCM',iv:base64ToBytes(record.iv)},key,base64ToBytes(record.data));
  return new TextDecoder().decode(plaintext);
}
export async function createCredential(token,passphrase) {
  const salt=freshSalt(); const key=await keyFromPassphrase(passphrase,salt);
  return {record:{version:1,salt,iterations:ITERATIONS,...await seal(`notes-editor-v1:${token.trim()}`,key)},key};
}
export async function unlockCredential(record,passphrase) {
  if (record?.version !== 1 || !record.salt || !record.iterations) throw new Error('Unknown credential format.');
  const key=await keyFromPassphrase(passphrase,record.salt,record.iterations);
  let value;
  try { value=await unseal(record,key); } catch { throw new Error('Incorrect passphrase.'); }
  if (!value.startsWith('notes-editor-v1:')) throw new Error('Incorrect credential format.');
  return {key,token:value.slice('notes-editor-v1:'.length)};
}

export class GitHub {
  constructor(token='',repository=PUBLIC_REPOSITORY) {
    this.token=token;this.repository=repository;
    this.apiRoot=`https://api.github.com/repos/${repository}`;
  }
  async request(path,{method='GET',body,allow404=false}={}) {
    const response=await fetch(`${this.apiRoot}${path}`,{
      method,cache:'no-store',headers:{Accept:'application/vnd.github+json',...(this.token?{Authorization:`Bearer ${this.token}`} : {}),...(body?{'Content-Type':'application/json'}:{})},
      ...(body?{body:JSON.stringify(body)}:{}),
    });
    if (allow404 && response.status===404) return null;
    if (!response.ok) {
      const json=await response.json().catch(()=>({}));
      const error=new Error(json.message || `GitHub returned ${response.status}.`);
      error.status=response.status; throw error;
    }
    return response.json();
  }
  async file(path,branch='main') {
    const file=await this.request(`/contents/${path}?ref=${encodeURIComponent(branch)}`,{allow404:true});
    if (!file) return null;
    // The contents endpoint omits inline content for files over 1 MB. Images can
    // make an editable JSON draft that large; the Git blob still holds it.
    const content=file.content || (await this.request(`/git/blobs/${file.sha}`)).content;
    return {sha:file.sha,text:base64UTF8(content)};
  }
  async writeFile(path,text,branch='main',sha) {
    return this.request(`/contents/${path}`,{method:'PUT',body:{message:`Save ${path}`,content:utf8Base64(text),branch,...(sha?{sha}:{})}});
  }
  async ref(branch) { return this.request(`/git/ref/heads/${branch}`,{allow404:true}); }
  async drafts(kind) {
    const directory=kind==='script'?'scripts':'notes';
    const files=await this.request(`/contents/drafts/${directory}?ref=${DRAFT_BRANCH}`,{allow404:true});
    return Array.isArray(files) ? files.filter(file=>file.name.endsWith('.json')).map(file=>({...file,kind})) : [];
  }
  async archives() {
    const files=await this.request(`/contents/published/notes?ref=${DRAFT_BRANCH}`,{allow404:true});
    return Array.isArray(files)?files.filter(file=>file.name.endsWith('.json')):[];
  }
  async moveSource(from,to,expectedSha,{transform=null,message='Move draft'}={}) {
    const head=await this.ref(DRAFT_BRANCH);
    if(!head?.object?.sha)throw new Error('Could not read the private repository branch.');
    const parentSha=head.object.sha;
    const [source,destination,parent]=await Promise.all([this.file(from,parentSha),this.file(to,parentSha),this.request(`/git/commits/${parentSha}`)]);
    if(!source||source.sha!==expectedSha||destination) {
      const error=new Error(destination?'That filename is already in use.':'The source changed or moved elsewhere. Reload the list.');error.conflict=true;throw error;
    }
    const replacement=transform?transform(JSON.parse(source.text),source):null;
    const tree=[
      {path:from,mode:'100644',type:'blob',sha:null},
      {path:to,mode:'100644',type:'blob',...(replacement?{content:JSON.stringify(replacement,null,2)+'\n'}:{sha:source.sha})},
    ];
    const next=await this.request('/git/trees',{method:'POST',body:{base_tree:parent.tree.sha,tree}});
    const commit=await this.request('/git/commits',{method:'POST',body:{message,tree:next.sha,parents:[parentSha]}});
    await this.request(`/git/refs/heads/${DRAFT_BRANCH}`,{method:'PATCH',body:{sha:commit.sha,force:false}});
    const saved=await this.file(to,commit.sha);
    if(!saved)throw new Error('Move committed but could not verify the destination. Reload the list.');
    return saved;
  }
  async fileTimes(path,branch=DRAFT_BRANCH) {
    const commits=await this.request(`/commits?sha=${encodeURIComponent(branch)}&path=${encodeURIComponent(path)}&per_page=100`,{allow404:true});
    if(!Array.isArray(commits) || !commits.length) return {createdAt:0,savedAt:0};
    const timestamp=commit=>Date.parse(commit?.commit?.author?.date || commit?.commit?.committer?.date || '')||0;
    return {createdAt:timestamp(commits.at(-1)),savedAt:timestamp(commits[0])};
  }
  async saveDraft(document) {
    const path=draftPath(document);
    const existing=await this.file(path,DRAFT_BRANCH);
    if ((existing?.sha || null)!==(document.remoteSha || null)) {
      const error=new Error('The GitHub draft changed elsewhere. Your local copy is intact.');
      error.conflict=true; throw error;
    }
    const savedAt=new Date().toISOString(),savedTitle=document.title.trim();
    const source={...document,savedTitle,remoteSha:undefined,renamedFromSha:undefined,remoteSavedAt:savedAt};
    const result=await this.writeFile(path,JSON.stringify(source,null,2)+'\n',DRAFT_BRANCH,existing?.sha);
    document.remoteSha=result.content.sha;
    document.remoteSavedAt=savedAt;
    document.savedTitle=savedTitle;delete document.renamedFromSha;
    return result;
  }
  async deleteDraft(kind,slug,expectedSha=null) {
    const path=draftPath(kind,slug);
    const current=await this.file(path,DRAFT_BRANCH);
    if(!current) return false;
    if(expectedSha && current.sha!==expectedSha) {
      const error=new Error('The GitHub draft changed elsewhere. Reload the Drafts page before deleting it.');
      error.conflict=true;throw error;
    }
    await this.request(`/contents/${path}`,{method:'DELETE',body:{message:`Delete ${path}`,sha:current.sha,branch:DRAFT_BRANCH}});
    return true;
  }
  async publish(note) {
    const main=await this.ref('main');
    const current=await this.file(`${publicSlug(note)}.html`,main.object.sha);
    if (current && !ownsPublishedPage(current,note)) {
      throw new Error('That public address belongs to another note. Choose another filename.');
    }
    const parent=await this.request(`/git/commits/${main.object.sha}`);
    const index=await this.file('index.html',main.object.sha);
    const tree=[
      {path:`${publicSlug(note)}.html`,mode:'100644',type:'blob',content:renderPublishedPage(note)},
      {path:'index.html',mode:'100644',type:'blob',content:updateIndex(index.text,note)},
    ];
    for(const [id,object] of Object.entries(note.objects)) {
      if(object.type!=='image'||object.external) continue;
      const data=object.data.split(',')[1];
      const blob=await this.request('/git/blobs',{method:'POST',body:{content:data,encoding:'base64'}});
      tree.push({path:imagePath(note,id,object),mode:'100644',type:'blob',sha:blob.sha});
    }
    const nextTree=await this.request('/git/trees',{method:'POST',body:{base_tree:parent.tree.sha,tree}});
    const commit=await this.request('/git/commits',{method:'POST',body:{message:`Publish ${note.title.trim()}`,tree:nextTree.sha,parents:[main.object.sha]}});
    await this.request('/git/refs/heads/main',{method:'PATCH',body:{sha:commit.sha,force:false}});
    return commit;
  }
  async unpublish(note) {
    const main=await this.ref('main'),head=main.object.sha;
    const [current,index,parent]=await Promise.all([this.file(`${publicSlug(note)}.html`,head),this.file('index.html',head),this.request(`/git/commits/${head}`)]);
    if(current&&!ownsPublishedPage(current,note,{edition:Boolean(note.publicationId)}))throw new Error('The public page belongs to a different edition. No changes made.');
    const page=new DOMParser().parseFromString(index.text,'text/html');
    const entry=[...page.querySelectorAll('.notes-list [data-note-slug]')].find(item=>item.getAttribute('data-note-slug')===publicSlug(note));
    if(!current&&!entry)return;
    // If the page is already gone, an old index entry is safe to remove only
    // when it points at the archived address.
    entry?.remove();
    const tree=[{path:'index.html',mode:'100644',type:'blob',content:'<!DOCTYPE html>\n'+page.documentElement.outerHTML+'\n'}];
    if(current)tree.push({path:`${publicSlug(note)}.html`,mode:'100644',type:'blob',sha:null});
    const pdf=printEditionPath(note);
    if(pdf&&current?.text.includes(`data-note-print href="${pdf}"`)) {
      const existing=await this.request(`/contents/${pdf}?ref=${encodeURIComponent(head)}`,{allow404:true});
      if(existing?.type==='file')tree.push({path:pdf,mode:'100644',type:'blob',sha:null});
    }
    const next=await this.request('/git/trees',{method:'POST',body:{base_tree:parent.tree.sha,tree}});
    const commit=await this.request('/git/commits',{method:'POST',body:{message:`Unpublish ${note.title}`,tree:next.sha,parents:[head]}});
    await this.request('/git/refs/heads/main',{method:'PATCH',body:{sha:commit.sha,force:false}});
    return commit;
  }

}

export function openRecoveryDB() {
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open('notes-editor-recovery',1);
    request.onupgradeneeded=()=>request.result.createObjectStore('drafts',{keyPath:'id'});
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error);
  });
}
export async function recoveryPut(id,document,key) {
  const db=await openRecoveryDB();
  const envelope=await seal(JSON.stringify(document),key);
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('drafts','readwrite');
    tx.objectStore('drafts').put({id,...envelope,savedAt:Date.now()});
    tx.oncomplete=()=>{db.close();resolve();};
    tx.onerror=()=>{db.close();reject(tx.error);};
    tx.onabort=()=>{db.close();reject(tx.error);};
  });
}
export async function recoveryAll(key) {
  const db=await openRecoveryDB();
  const records=await new Promise((resolve,reject)=>{
    const request=db.transaction('drafts').objectStore('drafts').getAll();
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error);
  });
  db.close();
  const drafts=[];
  for(const record of records) {
    try { drafts.push({...record,document:validateDocument(JSON.parse(await unseal(record,key)))}); }
    catch { /* A replaced credential may leave old local copies unreadable. */ }
  }
  return drafts;
}
export async function recoveryDelete(id) {
  const db=await openRecoveryDB();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('drafts','readwrite');
    tx.objectStore('drafts').delete(id);
    tx.oncomplete=()=>{db.close();resolve();};
    tx.onerror=()=>{db.close();reject(tx.error);};
    tx.onabort=()=>{db.close();reject(tx.error);};
  });
}
