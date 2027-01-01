import {
  AUTH_PATH, DRAFT_BRANCH, DRAFT_REPOSITORY, PUBLIC_REPOSITORY, GitHub, draftPath, documentKind,
  slugify, newNote, validateDocument, cleanInline,
  blocksFromEditor, editorBlockHTML, tableHTML, createCredential, unlockCredential, safeURL,
  safeImageURL, seal, recoveryPut, recoveryAll, recoveryDelete, localISODate, smartQuote,
  smartApostrophePrefix, sameDraftContent, normalizeEmbedCode, newVerse, versePassageHTML, renumberVerse, verseFromEditor, publicSlug, archivePath, ownsPublishedPage,
} from './editor-core.js?v=20270101-1';
import {unwrapEquation,renderMathML,equationMarkup,mathTokens,inUnclosedEquation,equationBeforeCaret} from './equations.js?v=20261228-1';
import {mountVisualizations} from './visualizations.js?v=20261228-1';
import {newScript, scriptToFountain} from './script-core.js?v=20261111-1';
import {downloadScriptPdf} from './script-pdf.js?v=20261106-1';
import {ScriptEditor} from './script-editor.js?v=20261222-1';

const $ = id => document.getElementById(id);
// Keep diagnostic instrumentation available for a targeted future test.
const SCRIPT_INPUT_DIAGNOSTICS_ENABLED=false;
const views = ['setupView','unlockView','dashboardView','workspace'];
const body = $('editorBody');
let credential = null, credentialSha = null, key = null, token = null;
let publicGithub = new GitHub('',PUBLIC_REPOSITORY), draftGithub = new GitHub('',DRAFT_REPOSITORY);
let note = null, revision = 0, localRevision = -1;
let saveTimer = null, continuousTimer = null, overdueTimer = null, localWrite = null;
let diagnosticTimer = null, diagnosticWrite = null, diagnosticPending = false, diagnosticSession = '', diagnosticSha = null;
let localStatus = '';
let selectedRange = null, selectedEditable = body, dialogContext = null, busy = false, dashboardTab='drafts', dashboardGeneration=0;
const mediaQuery=(query,fallback)=>window.matchMedia?.(query)||{get matches(){return fallback();}};
const wideNotes=mediaQuery('(min-width: 1051px)',()=>window.innerWidth>1050);
const compactMenus=mediaQuery('(max-width: 600px)',()=>window.innerWidth<=600);
const themeKey='notes-writer-theme';
let selectedTheme='system';

function applyTheme(value) {
  selectedTheme=['light','dark'].includes(value)?value:'system';
  document.documentElement.dataset.theme=selectedTheme;
  try {
    if(selectedTheme==='system') localStorage.removeItem(themeKey);
    else localStorage.setItem(themeKey,selectedTheme);
  } catch { /* Theme persistence is optional when browser storage is unavailable. */ }
  for(const button of document.querySelectorAll('button[data-theme]')) {
    const active=button.dataset.theme===selectedTheme;
    button.setAttribute('aria-checked',String(active));button.classList.toggle('selected',active);
  }
}
try {selectedTheme=localStorage.getItem(themeKey)||'system';} catch { /* Use system appearance. */ }
applyTheme(selectedTheme);

function resizeHeadingField(field) {
  field.style.height='auto';
  field.style.height=`${Math.max(field.scrollHeight,1)}px`;
}
function formatDraftTime(value) {
  const time=typeof value==='number'?value:Date.parse(value||'');
  return time ? new Date(time).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'}) : 'Unavailable';
}

function view(id) {
  if(id!=='workspace')body.querySelectorAll('iframe[data-visualization-player]').forEach(frame=>frame.remove());
  for(const name of views) $(name).hidden = name !== id;
}
function notice(message, error = false) {
  const target=$('toast'); target.textContent=message; target.hidden=false;
  target.style.background=error?'#8f2f23':'';
  clearTimeout(target.timer); target.timer=setTimeout(()=>target.hidden=true,6500);
}
function warning(message='') {
  $('warning').textContent=message; $('warning').hidden=!message;
}
function localState(state) {
  if(state===localStatus)return;
  localStatus=state;
  const button=$('menuButton');
  button.classList.remove('local-ok','local-pending','local-failed');
  button.classList.add(`local-${state}`);
  const meaning={ok:'Local copy saved',pending:'Saving locally',failed:'Local recovery failed'}[state];
  button.setAttribute('aria-label',`Menu. ${meaning}`);
  button.title=`Menu · ${meaning.toLowerCase()}`;
}
function githubStamp() {
  $('remoteStamp').textContent=note?.remoteSavedAt
    ? `Draft saved to GitHub: ${new Date(note.remoteSavedAt).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'})}`
    : 'Not yet saved to GitHub';
  updateCollapsedHeader();
  updateDocumentCommands();
}
function updateDocumentCommands() {
  if(!$('menuRevert')) return;
  $('menuRevert').disabled=!note?.slug||!note?.remoteSha||busy;
  const script=documentKind(note)==='script';
  $('menuDual').disabled=!script||!scriptEditor.canToggleDual();
  $('menuDual').textContent=scriptEditor.dualLabel();
}
function updateCollapsedHeader() {
  const collapsed=$('collapsedNote');
  if(!note || $('workspace').hidden) {collapsed.hidden=true;return;}
  const title=$('noteTitle'),toolbar=$('workspace').querySelector('.editor-toolbar');
  const scrolledPastTitle=title.getBoundingClientRect().bottom<=toolbar.getBoundingClientRect().bottom+8;
  collapsed.hidden=!scrolledPastTitle;
  if(!scrolledPastTitle) return;
  $('collapsedTitle').textContent=title.value.trim()||`Untitled ${documentKind(note)}`;
  let subtitle=documentKind(note)==='note'?$('noteSubtitle').value.trim():'';
  if(documentKind(note)==='note') {
    const line=toolbar.getBoundingClientRect().bottom+8;
    for(const heading of body.querySelectorAll(':scope > h2, :scope > h3')) {
      if(heading.getBoundingClientRect().top>line)break;
      const copy=heading.cloneNode(true);copy.querySelectorAll('[data-note-id],annotation').forEach(marker=>marker.remove());
      const text=copy.textContent.trim();if(text)subtitle=text;
    }
  }
  $('collapsedSubtitle').textContent=subtitle;
}
function localSnapshot() {
  if (!note) return null;
  note.title=$('noteTitle').value;
  if(documentKind(note)==='script') {
    note=scriptEditor.snapshot();note.title=$('noteTitle').value;note.updatedAt=Date.now();
    return structuredClone(note);
  }
  note.subtitle=$('noteSubtitle').value;
  note.blocks=blocksFromEditor(body,note.notes);
  if(note.blocks.some(block=>block.type==='verse')||JSON.stringify([note.blocks,note.notes,note.objects]).includes('writer-smallcaps')||JSON.stringify([note.blocks,note.notes,note.objects]).includes('writer-normalcaps')||note.publicSlug)note.version=Math.max(note.version,2);
  if(body.querySelector('[data-math-source]')||$('noteRail').querySelector('[data-math-source]')||
      Object.values(note.notes).some(value=>value.html?.includes('data-math-source='))||
      Object.values(note.objects).some(value=>value.provider==='html'||value.captionHTML?.includes('data-math-source=')))note.version=3;
  const used=new Set([...body.querySelectorAll('[data-note-id]')].map(el=>el.dataset.noteId));
  for (const id of Object.keys(note.notes)) if (!used.has(id)) delete note.notes[id];
  const usedObjects=new Set(note.blocks.filter(block=>block.type==='object').map(block=>block.id));
  for (const id of Object.keys(note.objects)) if (!usedObjects.has(id)) delete note.objects[id];
  note.updatedAt=Date.now();
  return structuredClone(note);
}
function markChanged() {
  if (!note || busy) return;
  revision++;
  localState('pending');
  clearTimeout(saveTimer);
  saveTimer=setTimeout(saveLocal,1500);
  if(!continuousTimer) continuousTimer=setTimeout(()=>{
    continuousTimer=null;if(revision!==localRevision)saveLocal();
  },20000);
  clearTimeout(overdueTimer);
  overdueTimer=setTimeout(()=>{
    if(revision!==localRevision) {
      localState('failed');
      warning('Local recovery has not saved your latest changes. Try Save draft or check browser storage.');
    }
  },30000);
  if(documentKind(note)==='note')requestAnimationFrame(()=>{layoutNotes();updateCollapsedHeader();});
}
async function saveLocal() {
  if(!key || !note) return;
  if(localWrite) return localWrite;
  clearTimeout(saveTimer);saveTimer=null;
  const pendingRevision=revision;
  const snapshot=localSnapshot();
  localWrite=(async()=>{
    try {
      await recoveryPut(snapshot.id,snapshot,key);
      if(revision===pendingRevision) {
        localRevision=revision; localState('ok'); warning(); clearTimeout(overdueTimer);
        clearTimeout(continuousTimer);continuousTimer=null;
      } else {
        clearTimeout(saveTimer); saveTimer=setTimeout(saveLocal,1500);
      }
    } catch(error) {
      localState('failed');
      warning(`Local recovery could not save: ${error?.message || 'browser storage unavailable'}. Your current text remains in this tab.`);
    } finally { localWrite=null; }
  })();
  return localWrite;
}
async function flushLocal() {
  clearTimeout(saveTimer);
  clearTimeout(continuousTimer);continuousTimer=null;
  if(localWrite) await localWrite;
  if(revision!==localRevision) await saveLocal();
  if(revision!==localRevision) throw new Error('Local recovery failed. Your text is still open in this tab.');
}

function focusBodyEnd() {
  const last=body.lastElementChild;
  if(!last || last.matches('[data-object-id],[data-verse-id]')) body.insertAdjacentHTML('beforeend','<p><br></p>');
  const paragraph=body.lastElementChild;
  const range=document.createRange(); range.selectNodeContents(paragraph); range.collapse(false);
  const selection=window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
  body.focus();
}
function quoteContext(target) {
  if (/^(INPUT|TEXTAREA)$/.test(target.tagName)) {
    const start=target.selectionStart,end=target.selectionEnd;
    if(start==null||end==null) return null;
    return {before:target.value.slice(0,start),after:target.value.slice(end),start,end,target};
  }
  const editable=target.closest?.('[contenteditable="true"]');
  const selection=window.getSelection();
  if(!editable||!selection.rangeCount) return null;
  const range=selection.getRangeAt(0);
  const inside=node=>node===editable||editable.contains(node.nodeType===1?node:node.parentNode);
  if(!inside(range.startContainer)||!inside(range.endContainer)) return null;
  const before=document.createRange();before.selectNodeContents(editable);before.setEnd(range.startContainer,range.startOffset);
  const after=document.createRange();after.selectNodeContents(editable);after.setStart(range.endContainer,range.endOffset);
  return {before:before.toString(),after:after.toString(),range,editable};
}
function insertSmartQuote(event) {
  if(event.isComposing||event.inputType!=='insertText'||(event.data!=="'"&&event.data!=='"')) return false;
  const context=quoteContext(event.target);if(!context||context.editable&&inUnclosedEquation(context.before)) return false;
  const replacement=smartQuote(event.data,context.before,context.after);
  event.preventDefault();
  if(document.execCommand?.('insertText',false,replacement)) return true;
  if(context.target) {
    context.target.setRangeText(replacement,context.start,context.end,'end');
    context.target.dispatchEvent(new window.InputEvent('input',{bubbles:true,inputType:'insertText',data:replacement}));
    return true;
  }
  const {range,editable}=context;range.deleteContents();
  const text=document.createTextNode(replacement);range.insertNode(text);range.setStartAfter(text);range.collapse(true);
  const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);
  editable.dispatchEvent(new window.InputEvent('input',{bubbles:true,inputType:'insertText',data:replacement}));
  return true;
}
function repairLeadingApostrophe(event) {
  if(event.isComposing) return;
  const target=event.target;
  if(/^(INPUT|TEXTAREA)$/.test(target.tagName)) {
    const caret=target.selectionStart;if(caret==null) return;
    const before=target.value.slice(0,caret),fixed=smartApostrophePrefix(before);
    if(fixed===before) return;
    const index=[...before].findIndex((char,position)=>char!==fixed[position]);
    if(index>=0) target.setRangeText('’',index,index+1,'preserve');
    return;
  }
  const selection=window.getSelection();if(!selection.rangeCount) return;
  const range=selection.getRangeAt(0),node=range.startContainer;
  if(!range.collapsed||node.nodeType!==3) return;
  const before=node.data.slice(0,range.startOffset),fixed=smartApostrophePrefix(before);
  if(inUnclosedEquation(before))return;
  if(fixed===before) return;
  const index=[...before].findIndex((char,position)=>char!==fixed[position]);
  if(index>=0) node.replaceData(index,1,'’');
}
const paragraphStyles=['h2','h3','p'];
function currentBlock() {
  const node=window.getSelection().anchorNode;
  const block=(node?.nodeType===1?node:node?.parentElement)?.closest?.('p,h2,h3');
  return block?.parentElement===body?block:null;
}
function selectStart(block) {
  const range=document.createRange();range.selectNodeContents(block);range.collapse(true);
  const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);
  body.focus();retainRange();
  setStyleValue(block.tagName.toLowerCase());
}
function restyleBlock(block,style) {
  if(block.tagName.toLowerCase()===style) return block;
  const selection=window.getSelection(),range=selection.rangeCount?selection.getRangeAt(0):null;
  // Snapshot both ends before replacing the element: moving child nodes would
  // otherwise leave a live DOM Range pointing into the discarded heading.
  const position=(node,offset)=>{
    if(!node || (node!==block && !block.contains(node))) return null;
    const path=[];
    while(node!==block) {
      const parent=node.parentNode;path.unshift([...parent.childNodes].indexOf(node));node=parent;
    }
    return {path,offset};
  };
  const start=range&&position(range.startContainer,range.startOffset);
  const end=range&&position(range.endContainer,range.endOffset);
  const replacement=document.createElement(style);replacement.innerHTML=block.innerHTML;
  block.replaceWith(replacement);
  if(start&&end) {
    const resolve=point=>{
      let node=replacement;
      for(const index of point.path) node=node.childNodes[index]||node;
      return [node,Math.min(point.offset,node.nodeType===3?node.length:node.childNodes.length)];
    };
    const next=document.createRange();next.setStart(...resolve(start));next.setEnd(...resolve(end));
    selection.removeAllRanges();selection.addRange(next);
  }
  setStyleValue(style);retainRange();markChanged();
  return replacement;
}
function advanceBlock(event) {
  if(event.isComposing) return;
  const block=currentBlock(),selection=window.getSelection();
  if(!block || !selection.rangeCount) return;
  const range=selection.getRangeAt(0);
  if(!block.contains(range.startContainer) || !block.contains(range.endContainer)) return;
  event.preventDefault();
  range.deleteContents();
  const trailingRange=document.createRange();
  trailingRange.setStart(range.startContainer,range.startOffset);
  trailingRange.setEnd(block,block.childNodes.length);
  const trailing=trailingRange.extractContents();
  const style=paragraphStyles[Math.min(paragraphStyles.indexOf(block.tagName.toLowerCase())+1,2)];
  const next=document.createElement(style);next.append(trailing);
  if(!next.hasChildNodes()) next.append(document.createElement('br'));
  if(!block.hasChildNodes()) block.append(document.createElement('br'));
  block.after(next);
  selectStart(next);
  // Splitting a paragraph after a reference must not strand its marker again.
  for(const marker of block.querySelectorAll('[data-note-id]')) ensureReferenceTail(marker);
  markChanged();
}
function focusHeading() {
  let first=body.firstElementChild;
  if(first?.tagName==='H2') {selectStart(first);return;}
  if(first?.matches('p,h3') && !first.textContent.replace(/\u200b/g,'').trim() && !first.querySelector('[data-note-id]')) {
    first=restyleBlock(first,'h2');
  } else {
    first=document.createElement('h2');first.append(document.createElement('br'));body.prepend(first);markChanged();
  }
  selectStart(first);
}
function ensureReferenceTail(marker) {
  const block=marker.closest('p,h2,h3,.verse-line');
  if(!block||!body.contains(block)) return null;
  let sibling=marker.nextSibling;
  if(sibling?.nodeType===1 && sibling.hasAttribute('data-note-tail')) {
    const text=document.createTextNode(sibling.textContent);
    sibling.replaceWith(text);sibling=text;
  }
  const after=document.createRange();after.setStartAfter(marker);after.setEnd(block,block.childNodes.length);
  if(after.toString().replace(/\u200b/g,'').trim()) return null;
  if(sibling?.nodeType===3) {
    if(!sibling.textContent)sibling.textContent='\u200b';
    return sibling;
  }
  const caret=document.createTextNode('\u200b');
  marker.after(caret);
  return caret;
}
function refreshBody() {
  body.innerHTML=note.blocks.map(block=>editorBlockHTML(block,note)).join('') || '<h2><br></h2>';
  for(const marker of body.querySelectorAll('[data-note-id]')) ensureReferenceTail(marker);
  for(const verse of body.querySelectorAll('[data-verse-id]'))renumberVerse(verse);
  for(const marker of body.querySelectorAll('[data-math-source]'))ensureEquationTail(marker);
  mountVisualizations(body);
  layoutNotes();
}
function renderNote(noteId) {
  const data=note.notes[noteId]; if(!data) return null;
  const aside=document.createElement('aside'); aside.className='rail-note'; aside.dataset.noteId=noteId;
  const remove=document.createElement('button'); remove.type='button'; remove.textContent='×'; remove.title='Remove note';
  remove.addEventListener('click',()=>{
    const current=body.querySelector(`[data-note-id="${CSS.escape(noteId)}"]`);
    const after=current?.nextSibling;
    if(after?.nodeType===3&&after.textContent.startsWith('\u200b')) {
      after.textContent=after.textContent.slice(1);
      if(!after.textContent)after.remove();
    }
    current?.remove(); delete note.notes[noteId]; aside.remove(); markChanged(); layoutNotes();
  });
  const field=document.createElement('div'); field.className='note-text'; field.contentEditable='true';
  field.setAttribute('role','textbox'); field.setAttribute('aria-label',data.type==='margin'?'Margin note':'Sidenote');
  field.setAttribute('aria-multiline','true');
  field.innerHTML=cleanInline(data.html,note.notes,{allowNotes:false,editing:true});
  for(const marker of field.querySelectorAll('[data-math-source]'))ensureEquationTail(marker);
  field.addEventListener('input',event=>{maybeConvertEquation(event);repairLeadingApostrophe(event);data.html=cleanInline(field.innerHTML,note.notes,{allowNotes:false});markChanged();});
  field.addEventListener('paste',plainTextPaste);
  field.addEventListener('beforeinput',event=>{
    if(insertSmartQuote(event)) return;
    if(event.inputType!=='insertParagraph') return;
    event.preventDefault();
    const selection=window.getSelection();
    if(!selection.rangeCount) return;
    const range=selection.getRangeAt(0);range.deleteContents();
    const breakElement=document.createElement('br');range.insertNode(breakElement);
    range.setStartAfter(breakElement);range.collapse(true);
    selection.removeAllRanges();selection.addRange(range);
    field.dispatchEvent(new window.Event('input',{bubbles:true}));
  });
  if(data.type!=='margin') {
    const number=document.createElement('span');number.className='rail-note-number';number.setAttribute('aria-hidden','true');aside.append(number);
  }
  aside.append(remove,field);
  return aside;
}
function layoutNotes() {
  if(!note || documentKind(note)!=='note' || $('workspace').hidden) return;
  const rail=$('noteRail');
  const markers=[...body.querySelectorAll('[data-note-id]')];
  const old=new Map([...rail.children].map(el=>[el.dataset.noteId,el]));
  let sidenoteNumber=0, lowerEdge=0;
  for(const marker of markers) {
    const id=marker.dataset.noteId, data=note.notes[id]; if(!data) continue;
    marker.textContent=data.type==='margin'?'⊕':String(++sidenoteNumber);
    if(!wideNotes.matches) continue;
    let aside=old.get(id); old.delete(id);
    if(!aside) {aside=renderNote(id);rail.append(aside);}
    const number=aside.querySelector('.rail-note-number');
    if(number) {
      if(number.textContent!==marker.textContent) {
        number.textContent=marker.textContent;
        aside.querySelector('.note-text').setAttribute('aria-label',`Sidenote ${marker.textContent}`);
      }
    }
    const sectionTop=$('editorSection').getBoundingClientRect().top;
    const preferred=marker.getBoundingClientRect().top-sectionTop;
    aside.style.top=`${Math.max(preferred,lowerEdge)}px`;
    lowerEdge=Math.max(preferred,lowerEdge)+aside.getBoundingClientRect().height+14;
  }
  for(const stale of old.values()) stale.remove();
  $('editorSection').style.minHeight=wideNotes.matches?`${Math.max(body.offsetHeight,lowerEdge+24)}px`:'';
}
function openNote(noteId) {
  const noteField=$('noteRail').querySelector(`[data-note-id="${CSS.escape(noteId)}"] .note-text`);
  if(wideNotes.matches && noteField) {noteField.focus();return;}
  openDialog('note',noteId);
}
const scriptEditor=new ScriptEditor({
  container:$('scriptEditor'),sceneRail:$('sceneRail'),styleSelector:$('styleSelector'),
  onChange:()=>markChanged(),onSelection:type=>{setStyleValue(type);updateDocumentCommands();},
  diagnosticsEnabled:SCRIPT_INPUT_DIAGNOSTICS_ENABLED,
  onDiagnostics:()=>{if(SCRIPT_INPUT_DIAGNOSTICS_ENABLED)scheduleInputDiagnosticUpload();},
});

function scheduleInputDiagnosticUpload() {
  if(!SCRIPT_INPUT_DIAGNOSTICS_ENABLED||documentKind(note)!=='script'||!token)return;
  clearTimeout(diagnosticTimer);diagnosticTimer=setTimeout(()=>uploadInputDiagnostics(),1200);
}

async function uploadInputDiagnostics() {
  diagnosticTimer=null;
  if(!SCRIPT_INPUT_DIAGNOSTICS_ENABLED||documentKind(note)!=='script'||!token)return;
  if(diagnosticWrite){diagnosticPending=true;return;}
  const log=scriptEditor.inputDiagnosticLog(),session=log.sessionId;
  if(session!==diagnosticSession){diagnosticSession=session;diagnosticSha=null;}
  const path=`diagnostics/writer-input-${session}.json`,savedSequence=log.entries.at(-1)?.sequence||0;
  diagnosticWrite=draftGithub.writeFile(path,JSON.stringify(log,null,2)+'\n',DRAFT_BRANCH,diagnosticSha)
    .then(result=>{if(diagnosticSession===session)diagnosticSha=result.content.sha;})
    .catch(error=>{console.error('Could not save input diagnostics.',error);notice('Input diagnostics could not be saved.',true);})
    .finally(()=>{
      diagnosticWrite=null;
      const current=scriptEditor.inputDiagnosticLog(),changed=current.sessionId!==session||(current.entries.at(-1)?.sequence||0)>savedSequence;
      if(diagnosticPending||changed){diagnosticPending=false;scheduleInputDiagnosticUpload();}
    });
  await diagnosticWrite;
}

function styleDefinitions(kind) {
  return kind==='script'
    ? [['act','Act'],['scene','Scene'],['action','Action'],['character','Character'],['parenthetical','Parenthetical'],['dialogue','Dialogue'],['transition','Transition']]
    : [['h2','Heading'],['h3','Subsection'],['p','Body']];
}

function setStyleValue(value) {
  const selector=$('styleSelector'),option=$('styleMenu').querySelector(`[data-style="${CSS.escape(value)}"]`);
  selector.value=value;
  const label=option?.textContent||value;
  $('styleSelectorLabel').textContent=label;selector.setAttribute('aria-label',`Paragraph style: ${label}`);
  for(const button of $('styleMenu').querySelectorAll('[data-style]')) {
    const selected=button.dataset.style===value;
    button.classList.toggle('selected',selected);button.setAttribute('aria-selected',String(selected));
  }
}

function styleOptions(kind) {
  const options=styleDefinitions(kind);
  $('styleMenu').replaceChildren(...options.map(([value,label])=>{
    const option=document.createElement('button');option.type='button';option.role='option';option.dataset.style=value;option.textContent=label;return option;
  }));
  setStyleValue(options[0][0]);
}

function openStyleMenu({edge='selected'}={}) {
  closeCommandMenu();
  const menu=$('styleMenu');menu.hidden=false;$('styleSelector').setAttribute('aria-expanded','true');
  const options=[...menu.querySelectorAll('[data-style]')];
  const target=edge==='first'?options[0]:edge==='last'?options.at(-1):options.find(option=>option.classList.contains('selected'))||options[0];
  target?.focus();
}
function closeStyleMenu(restoreFocus=false) {
  $('styleMenu').hidden=true;$('styleSelector').setAttribute('aria-expanded','false');
  if(restoreFocus)$('styleSelector').focus();
}
function moveStyleMenuFocus(direction) {
  const options=[...$('styleMenu').querySelectorAll('[data-style]')];if(!options.length)return;
  const index=options.indexOf(document.activeElement),next=Math.max(0,Math.min(options.length-1,(index<0?0:index)+direction));options[next].focus();
}

function updateWorkspaceMode() {
  const script=documentKind(note)==='script';
  document.body.classList.toggle('script-document',script);
  document.body.classList.toggle('single-script-view',script&&scriptEditor.view==='single');
  document.documentElement.style.setProperty('--writer-header-height',`${$('workspace').querySelector('.editor-toolbar').getBoundingClientRect().height||61}px`);
  $('paper').classList.toggle('script-mode',script);
  $('subtitleField').hidden=script;
  body.hidden=script;body.contentEditable=String(!script);
  $('scriptEditor').hidden=!script;$('noteRail').hidden=script;
  $('documentCommandHeading').textContent=script?'Script':'Note';
  $('menuPublish').hidden=script;$('menuDual').hidden=!script;$('menuScenes').hidden=!script;
  $('openExportMenu').hidden=!script;$('insertCommandGroup').hidden=script;$('formatCommandGroup').hidden=script;$('scriptViewOptions').hidden=!script;
  styleOptions(script?'script':'note');
  if(script) {
    updateSceneCommand();
    for(const button of document.querySelectorAll('[data-script-view]')) {
      const active=button.dataset.scriptView===scriptEditor.view;
      button.classList.toggle('selected',active);button.setAttribute('aria-checked',String(active));
    }
  } else $('sceneRail').hidden=true;
  updateDocumentCommands();
  if(script)requestAnimationFrame(()=>{scriptEditor.updatePageScale(true);updateCollapsedHeader();});
}

function updateSceneCommand() {
  if(documentKind(note)!=='script')return;
  const focused=document.body.classList.contains('focus-mode');
  $('menuScenes').textContent=focused||!scriptEditor.scenesVisible?'Show scene list':'Hide scene list';
}

function loadNote(next,locallySaved=false) {
  note=validateDocument(next);selectedRange=null;selectedEditable=body;
  if(note.remoteSha&&!note.savedTitle) note.savedTitle=note.title.trim();
  revision=0; localRevision=locallySaved?0:-1;
  $('noteTitle').value=note.title;
  $('noteSubtitle').value=documentKind(note)==='note'?note.subtitle:'';
  $('noteRail').replaceChildren();
  view('workspace');

  updateWorkspaceMode();
  if(documentKind(note)==='script')scriptEditor.load(note);else refreshBody();
  githubStamp();localState(locallySaved?'ok':'pending');warning();
  document.title=`${note.title || `New ${documentKind(note)}`} — Writer`;
  const query=note.slug?`?draft=${encodeURIComponent(note.slug)}&kind=${documentKind(note)}`:`?local=${encodeURIComponent(note.id)}`;
  history.replaceState(null,'',`writer.html${query}`);
  requestAnimationFrame(()=>{resizeHeadingField($('noteTitle'));if(documentKind(note)==='note')resizeHeadingField($('noteSubtitle'));layoutNotes();});
  if(!locallySaved) saveLocal();
}
function stateForCopies(localDocument,remoteDocument) {
  if(sameDraftContent(localDocument,remoteDocument)) return 'saved';
  return (localDocument.remoteSha||null)===(remoteDocument.remoteSha||null)?'unsaved':'conflict';
}
async function showDashboard(tab='drafts') {
  if(note) await flushLocal();
  view('dashboardView'); note=null;dashboardTab=tab;
  document.body.classList.remove('single-script-view');
  const generation=++dashboardGeneration;
  $('draftsTab').setAttribute('aria-selected',String(tab==='drafts'));
  $('publishedTab').setAttribute('aria-selected',String(tab==='published'));
  document.querySelector('.new-document-holder').hidden=tab==='published';
  document.title='Writer';history.replaceState(null,'','writer.html');
  const list=$('draftList');list.textContent=tab==='drafts'?'Loading drafts…':'Loading published notes…';
  try {
    const [noteFiles,scriptFiles,archives,local]=await Promise.all([
      draftGithub.drafts('note'),draftGithub.drafts('script'),draftGithub.archives(),recoveryAll(key),
    ]);
    const entries=[],published=[];
    for(const [formKind,files,archived] of [['note',noteFiles,false],['script',scriptFiles,false],['note',archives,true]]) {
      for(const file of files) {
        const slug=file.name.slice(0,-5);
        const entry={state:'saved',formKind,slug,title:slug.replace(/-/g,' '),remoteSha:file.sha||null,archived};
        (archived?published:entries).push(entry);
      }
    }
    await Promise.all([...entries,...published].map(async entry=>{
      try {
        const path=entry.archived?archivePath(entry.slug):draftPath(entry.formKind,entry.slug);
        const source=await draftGithub.file(path,'main');
        if(!source)throw new Error('Source moved.');
        const draft=validateDocument(JSON.parse(source.text));
        draft.remoteSha=source.sha;entry.document=draft;entry.remoteDocument=draft;entry.remoteSha=source.sha;
        entry.savedTitle=draft.savedTitle||draft.title;entry.title=draft.title||entry.title;
        entry.updatedAt=Date.parse(draft.remoteSavedAt||'')||0;entry.createdAt=Number(draft.createdAt)||0;
        if(!entry.createdAt||!entry.updatedAt) {
          const times=await draftGithub.fileTimes(path,'main').catch(()=>({createdAt:0,savedAt:0}));
          entry.createdAt||=times.createdAt;entry.updatedAt||=times.savedAt;
        }
        if(entry.createdAt&&!draft.createdAt)draft.createdAt=entry.createdAt;
        if(entry.formKind==='note'&&(entry.archived||draft.publicationId)) {
          try {
            const page=await publicGithub.file(`${publicSlug(draft)}.html`,'main');
            entry.publicPage=page;
            entry.publicStatus=page?(ownsPublishedPage(page,draft,{edition:Boolean(draft.publicationId)})?'live':'conflict'):'absent';
          } catch {entry.publicStatus='unknown';}
        }
      } catch {entry.damaged=true;}
    }));
    // A public commit succeeded but archival may have been interrupted.
    // Do not expose that source as an ordinary editable draft.
    for(let i=entries.length-1;i>=0;i--) {
      const entry=entries[i];
      if(entry.document?.publicationId&&['live','unknown','conflict'].includes(entry.publicStatus)) {
        entry.pendingArchive=true;published.push(entry);entries.splice(i,1);
      }
    }
    for(const record of local) {
      const doc=record.document;
      try {validateDocument(doc);}catch{continue;}
      const formKind=documentKind(doc);
      const archived=published.find(entry=>entry.document?.id===doc.id);
      if(archived) {
        if(sameDraftContent(doc,archived.remoteDocument))continue;
        // Keep divergent browser writing recoverable; never overwrite a published edition.
        entries.push({state:'browser',formKind,locallySaved:true,document:doc,slug:doc.slug,title:doc.title||'Recovered note',createdAt:doc.createdAt||record.savedAt,updatedAt:record.savedAt,recoveryCopy:true});
        continue;
      }
      const remote=entries.find(entry=>entry.formKind===formKind&&entry.remoteDocument?.id===doc.id)
        ||(doc.slug&&entries.find(entry=>entry.slug===doc.slug&&entry.formKind===formKind&&(!entry.remoteDocument||entry.remoteDocument.id===doc.id)));
      if(remote) {
        if(!doc.savedTitle&&remote.savedTitle)doc.savedTitle=remote.savedTitle;
        if(doc.slug!==remote.slug&&remote.remoteDocument?.id===doc.id) {
          const same=sameDraftContent({...doc,slug:remote.slug,publicSlug:remote.remoteDocument.publicSlug},remote.remoteDocument);
          doc.slug=remote.slug;if(remote.remoteDocument.publicSlug)doc.publicSlug=remote.remoteDocument.publicSlug;
          if(same||doc.remoteSha===remote.remoteDocument.renamedFromSha)doc.remoteSha=remote.remoteSha;
          await recoveryPut(doc.id,doc,key);
        }
        remote.state=remote.remoteDocument?stateForCopies(doc,remote.remoteDocument):'conflict';
        remote.document=remote.state==='saved'?remote.remoteDocument:doc;
        remote.locallySaved=true;remote.title=remote.document.title||remote.title;
        if(remote.state!=='saved')remote.updatedAt=record.savedAt;
        remote.createdAt=Number(doc.createdAt)||remote.createdAt||record.savedAt;
      } else entries.push({state:'browser',formKind,locallySaved:true,document:doc,slug:doc.slug,title:doc.title||`Untitled ${formKind}`,createdAt:Number(doc.createdAt)||Number(doc.updatedAt)||record.savedAt,updatedAt:record.savedAt});
    }
    if(generation!==dashboardGeneration||$('dashboardView').hidden)return;
    list.replaceChildren();
    const display=tab==='published'?published:entries;
    if(!display.length){const p=document.createElement('p');p.textContent=tab==='published'?'No published notes yet.':'No drafts yet.';list.append(p);}
    display.sort((a,b)=>(b.updatedAt||0)-(a.updatedAt||0));
    for(const entry of display) {
      const row=document.createElement('div');row.className='draft-row';
      const button=document.createElement('button');button.type='button';button.className='draft-title';button.textContent=entry.title;
      const meta=document.createElement('div');meta.className='draft-meta';
      const actions=document.createElement('div');actions.className='draft-actions';
      const action=(label,cls,callback)=>{const el=document.createElement('button');el.type='button';el.className=cls;el.textContent=label;el.addEventListener('click',callback);actions.append(el);return el;};
      const viewPage=()=>{if(entry.publicStatus==='live')window.open(`${publicSlug(entry.document)}.html`,'_blank','noopener');};
      if(tab==='published') {
        button.addEventListener('click',viewPage);button.disabled=entry.publicStatus!=='live';
        const status=document.createElement('span');status.className='draft-kind';
        status.textContent=entry.damaged?'Unreadable archived source':entry.pendingArchive?'Publication archival pending':entry.publicStatus==='absent'?'Unpublished · restoration pending':entry.publicStatus==='live'?'Published':entry.publicStatus==='conflict'?'Public edition conflict':'Publication status unavailable';
        meta.append(status);
        const date=document.createElement('span');date.textContent=entry.document?.publicationDate?new Date(entry.document.publicationDate+'T12:00:00').toLocaleDateString(undefined,{dateStyle:'medium'}):'Publication date unavailable';meta.append(date);
        if(entry.publicStatus==='live')action('View','view-published',viewPage);
        if(entry.pendingArchive&&entry.publicStatus==='live')action('Finish archive','unpublish-draft',()=>openDialog('finish-archive',null,{entry}));
        else if(entry.archived&&['live','absent'].includes(entry.publicStatus))action(entry.publicStatus==='live'?'Unpublish':'Restore draft','unpublish-draft',()=>openDialog('unpublish',null,{entry}));
      } else {
        button.addEventListener('click',()=>openDraft(entry));
        const side=document.createElement('span');side.className='draft-kind';
        const stateLabel={saved:'Saved on GitHub',unsaved:'Unsaved browser changes',browser:'Browser-only draft',conflict:'Browser and GitHub versions conflict'}[entry.state];
        side.textContent=`${entry.formKind==='script'?'Script':'Note'} · ${entry.recoveryCopy?'Browser changes to published source — recover as copy':stateLabel}`;
        const filename=document.createElement('span');filename.className='draft-filename';filename.textContent=`Filename ${entry.slug||'not yet assigned'}`;
        const created=document.createElement('span');created.className='draft-created';created.textContent=`Created ${formatDraftTime(entry.createdAt)}`;
        const saved=document.createElement('span');saved.className='draft-saved';saved.textContent=`Last saved ${formatDraftTime(entry.updatedAt)}`;
        meta.append(side,filename,created,saved);
        if(!entry.recoveryCopy&&!entry.damaged&&entry.state!=='conflict')action('Rename','rename-draft',()=>openDialog('rename-draft',null,{entry}));
        action('Delete','delete-draft',()=>openDialog('delete-draft',null,{entry}));
      }
      row.append(button,meta,actions);list.append(row);
    }
  } catch(error) {if(generation===dashboardGeneration)list.textContent=`Could not load documents: ${error.message}`;}
}
async function entryDocument(entry) {
  if(entry.document) return validateDocument(structuredClone(entry.document));
  const file=await draftGithub.file(draftPath(entry.formKind,entry.slug),'main');
  if(!file) throw new Error('That draft no longer exists on GitHub.');
  const loaded=validateDocument(JSON.parse(file.text));loaded.remoteSha=file.sha;
  return loaded;
}
async function availableSlug(value,kind=documentKind(note)) {
  const base=slugify(value);
  if(!base) throw new Error('Enter a filename containing at least one letter or number.');
  const [local,files,archives]=await Promise.all([recoveryAll(key),draftGithub.drafts(kind),kind==='note'?draftGithub.archives():[]]);
  const occupied=new Set([
    ...local.filter(record=>documentKind(record.document)===kind).map(record=>record.document.slug).filter(Boolean),
    ...files.map(file=>file.name.slice(0,-5)),...archives.map(file=>file.name.slice(0,-5)),
  ]);
  for(let number=1;number<10_000;number++) {
    const candidate=number===1?base:`${base.slice(0,90-String(number).length-1)}-${number}`;
    if(occupied.has(candidate)) continue;
    if(kind==='script'||!await publicGithub.file(`${candidate}.html`,'main')) return candidate;
  }
  throw new Error('Could not find an available filename.');
}
function independentCopy(source,slug) {
  const copy=structuredClone(source),now=Date.now();
  copy.id=crypto.randomUUID();copy.slug=slug;copy.remoteSha=null;copy.remoteSavedAt='';
  copy.savedTitle='';copy.publicationDate='';delete copy.publicSlug;delete copy.publicationId;delete copy.renamedFromSha;copy.createdAt=now;copy.updatedAt=now;
  return copy;
}
async function ensureCreatedAt(document) {
  if(Number(document.createdAt)) return;
  if(document.slug&&document.remoteSha) {
    const times=await draftGithub.fileTimes(draftPath(document),'main').catch(()=>({createdAt:0}));
    document.createdAt=times.createdAt||Date.now();return;
  }
  document.createdAt=Date.now();
}
async function openDraft(entry) {
  try {
    let loaded=await entryDocument(entry);
    if(entry.recoveryCopy) {
      const original=loaded.id;loaded=independentCopy(loaded,'');
      await recoveryPut(loaded.id,loaded,key);await recoveryDelete(original);
    }
    loadNote(loaded,Boolean(entry.locallySaved));
    if(entry.state==='conflict') warning('The browser and GitHub versions both changed. Your browser copy is open and has not been overwritten. Use Revert only if you want the latest GitHub version.');
  } catch(error) {notice(`Could not open draft: ${error.message}`,true);}
}
async function resumeRequested() {
  const params=new URLSearchParams(location.search);
  const records=await recoveryAll(key);
  const localId=params.get('local'), slug=params.get('draft');
  const requestedKind=params.get('kind')==='script'?'script':'note';
  const saved=records.find(record=>record.document.id===localId || (slug&&record.document.slug===slug&&documentKind(record.document)===requestedKind));
  if(saved) {
    let remoteDocument=null;
    if(saved.document.slug) {
      const remote=await draftGithub.file(draftPath(saved.document),'main').catch(()=>null);
      if(remote) try {
        remoteDocument=validateDocument(JSON.parse(remote.text));remoteDocument.remoteSha=remote.sha;
        if(!saved.document.savedTitle) saved.document.savedTitle=remoteDocument.title.trim();
      } catch { /* Retain the local draft even if the remote file is damaged. */ }
    }
    if(remoteDocument) {
      if(remoteDocument.publicationId) {
        const published=await publicGithub.file(`${publicSlug(remoteDocument)}.html`,'main');
        if(published)return showDashboard('published');
      }
      const state=stateForCopies(saved.document,remoteDocument);
      loadNote(state==='saved'?remoteDocument:saved.document,true);
      if(state==='conflict') warning('The browser and GitHub versions both changed. Your browser copy is open and has not been overwritten. Use Revert only if you want the latest GitHub version.');
      return;
    }
    if(saved.document.slug&&saved.document.remoteSha)return showDashboard();
    loadNote(saved.document,true);return;
  }
  if(slug && /^[a-z0-9-]+$/.test(slug)) {
    const file=await draftGithub.file(draftPath(requestedKind,slug),'main');
    if(file) {const loaded=validateDocument(JSON.parse(file.text));loaded.remoteSha=file.sha;
      if(loaded.publicationId&&await publicGithub.file(`${publicSlug(loaded)}.html`,'main'))return showDashboard('published');
      loadNote(loaded);return;}
  }
  await showDashboard();
}

async function renameEntry(entry,requested) {
  const raw=String(requested).trim(),slug=raw.toLowerCase();
  if(!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)||slug.length>90)throw new Error('Use a filename of up to 90 letters, digits and hyphens.');
  if(slug===entry.slug)return;
  const kind=entry.formKind,doc=await entryDocument(entry);
  const [files,archives,local]=await Promise.all([draftGithub.drafts(kind),kind==='note'?draftGithub.archives():[],recoveryAll(key)]);
  if([...files,...archives].some(file=>file.name===slug+'.json')||local.some(record=>record.document.id!==doc.id&&documentKind(record.document)===kind&&record.document.slug===slug))throw new Error('That filename is already in use.');
  if(kind==='note'&&!doc.publicSlug&&await publicGithub.file(slug+'.html','main'))throw new Error('That public address is already in use.');
  if(entry.remoteSha) {
    const oldSha=entry.remoteSha,base=entry.remoteDocument;
    if(!base||doc.remoteSha!==oldSha)throw new Error('The browser and GitHub versions conflict. Resolve the conflict before renaming.');
    const result=await draftGithub.moveSource(draftPath(kind,entry.slug),draftPath(kind,slug),oldSha,{
      message:`Rename ${entry.slug} to ${slug}`,transform:(source)=>({...source,slug,renamedFromSha:oldSha,remoteSha:undefined}),
    });
    doc.slug=slug;doc.remoteSha=result.sha;
    await recoveryPut(doc.id,doc,key);
  } else {
    if(doc.remoteSha)throw new Error('The remote source is unavailable. Reopen the dashboard before renaming.');
    doc.slug=slug;await recoveryPut(doc.id,doc,key);
  }
}
async function finishArchive(doc,sha) {
  const publicFile=await publicGithub.file(`${publicSlug(doc)}.html`,'main');
  if(!ownsPublishedPage(publicFile,doc,{edition:true}))throw new Error('The public edition could not be verified; the draft remains intact.');
  const result=await draftGithub.moveSource(draftPath(doc),archivePath(doc.slug),sha,{message:`Archive published Note ${doc.title}`});
  // Retain any divergent local recovery. Only an exact authored snapshot is removable.
  const records=await recoveryAll(key);
  const record=records.find(record=>record.document.id===doc.id);
  if(record&&sameDraftContent(record.document,doc))await recoveryDelete(doc.id);
  return result;
}
async function restoreArchive(entry) {
  const source=await draftGithub.file(archivePath(entry.slug),'main');
  if(!source||source.sha!==entry.remoteSha)throw new Error('Archived source changed. Reload Published.');
  const doc=validateDocument(JSON.parse(source.text));doc.remoteSha=source.sha;
  if(await draftGithub.file(draftPath(doc),'main'))throw new Error('A draft already uses this filename. Rename that draft before restoring the archive.');
  // Never remove the private archived source until the public removal succeeds.
  await publicGithub.unpublish(doc);
  const restored=await draftGithub.moveSource(archivePath(entry.slug),draftPath(doc),source.sha,{
    message:`Restore unpublished Note ${doc.title}`,transform:value=>({...value,publicationId:undefined,remoteSha:undefined}),
  });
  const locals=await recoveryAll(key),record=locals.find(record=>record.document.id===doc.id);
  if(record&&sameDraftContent(record.document,doc))await recoveryDelete(doc.id);
  // Divergent writing remains in encrypted recovery; the dashboard detects conflict.
  return restored;
}

function retainRange() {
  const selection=window.getSelection();
  if(!selection.rangeCount) return;
  const anchor=selection.anchorNode;
  const caption=anchor?.nodeType===1?anchor.closest?.('[data-image-caption]'):anchor?.parentElement?.closest('[data-image-caption]');
  const lane=(anchor?.nodeType===1?anchor:anchor?.parentElement)?.closest?.('.verse-lane,.dialog-note-field');
  const noteField=anchor?.nodeType===1?anchor.closest?.('.note-text'):anchor?.parentElement?.closest('.note-text');
  if(body.contains(anchor) || noteField || caption || lane) {
    selectedRange=selection.getRangeAt(0).cloneRange();
    selectedEditable=caption||noteField||lane||body;
  }
}
function restoreRange() {
  if(!selectedRange || !selectedEditable.isConnected || !selectedEditable.contains(selectedRange.startContainer)) {selectedEditable=body;focusBodyEnd();return;}
  selectedEditable.focus();
  const selection=window.getSelection(); selection.removeAllRanges(); selection.addRange(selectedRange);
}
function syncSelectedEditable() {
  const caption=selectedEditable.closest?.('[data-image-caption]');
  if(caption) {
    const id=caption.closest('[data-object-id]')?.dataset.objectId;
    if(id&&note.objects[id]?.type==='image') note.objects[id].captionHTML=cleanInline(caption.innerHTML,{}, {allowNotes:false});
    return;
  }
  if(selectedEditable.matches?.('.verse-lane,.dialog-note-field'))return;
  const id=selectedEditable.closest?.('[data-note-id]')?.dataset.noteId;
  if(id) note.notes[id].html=cleanInline(selectedEditable.innerHTML,note.notes,{allowNotes:false});
}
function escapeLegacyCaption(value='') {
  const holder=document.createElement('div');holder.textContent=String(value||'');return holder.innerHTML;
}
function insertNote(type) {
  if(selectedEditable!==body&&!selectedEditable.matches('.verse-lane')) {notice('Place the cursor in the main text to attach a note.',true);return;}
  restoreRange();
  const id=crypto.randomUUID();
  const marker=document.createElement('span');marker.className='editor-reference';
  marker.contentEditable='false';marker.dataset.noteId=id;marker.textContent=type==='margin'?'⊕':'·';
  const selection=window.getSelection(), range=selection.getRangeAt(0);
  range.collapse(false);range.insertNode(marker);range.setStartAfter(marker);range.collapse(true);
  const tail=ensureReferenceTail(marker);
  if(tail) range.setStart(tail,tail.length);
  selection.removeAllRanges();selection.addRange(range);
  note.notes[id]={type,html:''};
  markChanged();layoutNotes();openNote(id);
}
function insertObject(object) {
  if(selectedEditable!==body) {notice('Place the cursor in the main text to insert this item.',true);return;}
  restoreRange();
  const id=crypto.randomUUID();note.objects[id]=object;
  const parser=document.createElement('template');parser.innerHTML=editorBlockHTML({type:'object',id},note);
  const element=parser.content.firstElementChild;
  let anchor=window.getSelection().anchorNode;
  if(anchor?.nodeType===3) anchor=anchor.parentElement;
  const paragraph=anchor?.closest?.('p,h2,h3,[data-object-id]');
  if(paragraph && body.contains(paragraph)) paragraph.after(element);
  else body.append(element);
  if(!element.nextElementSibling) element.insertAdjacentHTML('afterend','<p><br></p>');
  mountVisualizations(element);
  markChanged();layoutNotes();
}
function activeVerse() {
  return selectedEditable?.closest?.('[data-verse-id]')||null;
}
function focusVerseLane(lane,end=false) {
  const range=document.createRange();range.selectNodeContents(lane);range.collapse(!end);
  lane.focus();const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);retainRange();
}
function verseLineFor(node) {return (node?.nodeType===1?node:node?.parentElement)?.closest('.verse-line');}
function normalizeVerseLane(lane) {
  // Native typing/paste may produce plain divs, paragraphs, or root text nodes.
  // Preserve live descendants and caret rather than rerender the editing host.
  for(const child of [...lane.childNodes]) {
    if(child.nodeType===1&&['DIV','P'].includes(child.tagName)) {
      child.classList.add('verse-line');child.dir='auto';
    } else {
      const line=document.createElement('div');line.className='verse-line';line.dir='auto';
      child.before(line);line.append(child);
    }
  }
  if(!lane.children.length)lane.innerHTML='<div class="verse-line" dir="auto"><br></div>';
  renumberVerse(lane.closest('[data-verse-id]'));
}
function insertVerse(mode) {
  const existing=activeVerse();
  if(existing) {
    if(existing.dataset.verseMode===mode)return;
    if(mode==='single'&&[...existing.querySelectorAll('.verse-translation')].some(lane=>lane.textContent.trim()||lane.querySelector('[data-note-id]'))) {
      notice('Remove the translation text before changing to single verse.',true);return;
    }
    if(mode==='single')existing.querySelectorAll('.verse-translation').forEach(lane=>lane.remove());
    else for(const group of existing.querySelectorAll('.verse-passage')) {
      const temp=document.createElement('template');temp.innerHTML=versePassageHTML({source:[''],translation:['']},'parallel',note.notes);
      group.append(temp.content.querySelector('.verse-translation'));
    }
    existing.dataset.verseMode=mode;markChanged();focusVerseLane(existing.querySelector('.verse-source'));return;
  }
  if(selectedEditable!==body){notice('Place the cursor in the main text.',true);return;}
  restoreRange();const selection=window.getSelection(),range=selection.rangeCount?selection.getRangeAt(0):null;
  const block=currentBlock();
  const verse=newVerse(mode);
  if(range&&!range.collapsed) {
    if(!block||block.tagName!=='P'||!block.contains(range.endContainer)) {notice('Select text within a single body paragraph, or place the cursor to insert verse.',true);return;}
    const temp=document.createElement('div');temp.append(range.cloneContents());
    const html=cleanInline(temp.innerHTML,note.notes);
    // Splitting on authored breaks is safe only when markup is independently balanced.
    const parts=html.split(/<br\s*\/?\s*>/i);
    if(parts.length>1&&/<(?!br\b)/i.test(html)){notice('Insert a verse block and paste the lines into it to retain formatting safely.',true);return;}
    verse.groups[0].source=parts;range.deleteContents();
  }
  const temp=document.createElement('template');temp.innerHTML=editorBlockHTML(verse,note);const element=temp.content.firstElementChild;
  if(block&&block.tagName==='P'&&range&&block.contains(range.startContainer)) {
    const tail=document.createRange();tail.setStart(range.startContainer,range.startOffset);tail.setEnd(block,block.childNodes.length);
    const trailing=tail.extractContents();const after=document.createElement('p');after.append(trailing);if(!after.hasChildNodes())after.append(document.createElement('br'));
    block.after(element,after);if(!block.textContent.trim()&&!block.querySelector('[data-note-id]'))block.remove();
  } else if(block)block.after(element);
  else body.append(element);
  if(!element.nextElementSibling)element.insertAdjacentHTML('afterend','<p><br></p>');
  note.version=Math.max(note.version,2);renumberVerse(element);focusVerseLane(element.querySelector('.verse-source'));markChanged();
}
function newAlignedPassage(verse,after) {
  const temp=document.createElement('template');
  temp.innerHTML=versePassageHTML({source:[''],translation:['']},verse.dataset.verseMode,note.notes);
  const next=temp.content.firstElementChild;after.after(next);renumberVerse(verse);markChanged();return next;
}
function resumeProse(verse) {
  let next=verse.nextElementSibling;
  if(!next?.matches('p')){next=document.createElement('p');next.innerHTML='<br>';verse.after(next);markChanged();}
  selectStart(next);
}
function verseKeydown(event,lane) {
  if(event.isComposing)return;
  const verse=lane.closest('[data-verse-id]'),group=lane.closest('.verse-passage');
  if((event.ctrlKey||event.metaKey)&&event.key==='Enter') {event.preventDefault();resumeProse(verse);return;}
  if(event.key==='Tab'&&verse.dataset.verseMode==='parallel'&&!event.altKey&&!event.ctrlKey&&!event.metaKey) {
    event.preventDefault();
    const source=lane.dataset.verseSide==='source';
    if(!event.shiftKey&&source)focusVerseLane(group.querySelector('.verse-translation'));
    else if(event.shiftKey&&!source)focusVerseLane(group.querySelector('.verse-source'));
    else if(event.shiftKey) {
      const previous=group.previousElementSibling;if(previous)focusVerseLane(previous.querySelector('.verse-translation'),true);
    } else {
      const next=group.nextElementSibling||newAlignedPassage(verse,group);focusVerseLane(next.querySelector('.verse-source'));
    }
  }
}
function verseDialog(verse) {
  const fields=$('dialogFields');fields.replaceChildren();
  const start=fieldHTML('start','Starting line number',verse.dataset.verseStart||'1');start.querySelector('input').type='number';start.querySelector('input').min='1';start.querySelector('input').step='1';
  fields.append(start,radioGroup('interval','Number lines',[['1','Every line'],['5','Every fifth line']],verse.dataset.verseInterval||'1'));
  dialogContext={type:'verse-options',verse};$('dialogTitle').textContent='Verse options';$('deleteObject').hidden=true;
  const submit=$('contentForm').querySelector('[type=submit]');submit.disabled=false;submit.textContent='Apply';submit.classList.remove('danger-button');
  $('contentDialog').showModal();
}
function mathEditable(node) {
  return (node?.nodeType===1?node:node?.parentElement)?.closest?.('.note-text,.dialog-note-field,.verse-lane,[data-image-caption],#editorBody')||null;
}
function makeEquation(source,display) {
  // Validate before touching the document. The generated MathML, not pasted
  // HTML, is the only markup that can enter the editable surface.
  renderMathML(source,display);
  const template=document.createElement('template');template.innerHTML=equationMarkup(source,display,{editing:true});
  return template.content.firstElementChild;
}
function ensureEquationTail(marker) {
  const next=marker.nextSibling;
  if(next?.nodeType===3&&next.data.length)return next;
  const tail=document.createTextNode('\u200b');marker.after(tail);return tail;
}
function selectAfterEquation(marker,editable) {
  const tail=ensureEquationTail(marker),range=document.createRange();
  range.setStart(tail,tail.data.startsWith('\u200b')?1:0);range.collapse(true);
  editable.focus();const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);retainRange();
}
function realBlock(node) {
  const block=(node?.nodeType===1?node:node?.parentElement)?.closest?.('p,h2,h3');
  return block?.parentElement===body?block:null;
}
function emptyProse(element) {
  return element?.isConnected&&!element.textContent.replace(/\u200b/g,'').trim()&&!element.querySelector('[data-math-source],[data-note-id],img');
}
function normalizeStandaloneDisplay(marker,display) {
  const block=realBlock(marker);
  if(!display||!block||block.tagName==='P')return;
  const clone=block.cloneNode(true);clone.querySelectorAll('[data-math-source]').forEach(el=>el.remove());
  if(!clone.textContent.replace(/\u200b/g,'').trim()&&!clone.querySelector('[data-note-id]')) {
    const p=document.createElement('p');p.append(...block.childNodes);block.replaceWith(p);
  }
}
function insertEquationRange(range,editable,source,display) {
  const marker=makeEquation(source,display);
  const start=editable===body?realBlock(range.startContainer):null;
  const end=editable===body?realBlock(range.endContainer):null;
  if(display&&start&&start===end&&emptyProse(start))range.selectNodeContents(start);
  range.deleteContents();
  if(editable===body&&range.startContainer===body) {
    const p=document.createElement('p');p.append(marker);range.insertNode(p);
  } else range.insertNode(marker);
  if(start&&end&&start!==end)for(const block of [start,end])if(block!==realBlock(marker)&&emptyProse(block))block.remove();
  normalizeStandaloneDisplay(marker,display);selectAfterEquation(marker,editable);
  if(editable.matches('.verse-lane'))normalizeVerseLane(editable);
  return marker;
}
function maybeConvertEquation(event) {
  if(event.isComposing||!note||documentKind(note)!=='note'||busy)return;
  if(event.inputType?.startsWith('delete')||event.inputType?.startsWith('history'))return;
  if(typeof event.data==='string'&&event.data&&!/[\])]/.test(event.data.slice(-1)))return;
  const selection=window.getSelection();if(!selection.rangeCount||!selection.isCollapsed)return;
  const caret=selection.getRangeAt(0),editable=mathEditable(caret.startContainer);
  if(!editable||!editable.contains(caret.startContainer))return;
  const candidate=equationBeforeCaret(editable,caret);
  if(!candidate)return;
  try {insertEquationRange(candidate.range,editable,candidate.source,candidate.display);}
  catch(error) {notice(`Equation not converted: ${error.message}`,true);}
}
function pasteMath(event,value) {
  const tokens=mathTokens(value);
  if(!tokens.some(token=>token.source!==undefined))return false;
  const selection=window.getSelection();if(!selection.rangeCount)return false;
  const range=selection.getRangeAt(0),editable=mathEditable(range.startContainer);
  if(!editable||!editable.contains(range.endContainer))return false;
  const fragment=document.createDocumentFragment(),equations=[];
  let invalid=null,last=null;
  const addText=text=>{
    const lines=text.replace(/\r\n?/g,'\n').split('\n');
    for(const [i,line] of lines.entries()){
      if(i){last=document.createElement('br');fragment.append(last);}
      if(line){last=document.createTextNode(line);fragment.append(last);}
    }
  };
  for(const token of tokens) {
    if(token.source===undefined){addText(token.text);continue;}
    try {last=makeEquation(token.source,token.display);equations.push(last);fragment.append(last);}
    catch(error){invalid=error;addText(token.raw);}
  }
  if(!equations.length){if(invalid)notice(`Equation not converted: ${invalid.message}`,true);return false;}
  // For a whole display equation use the same placement and caret operation
  // as typed input, including when the initial composing heading is empty.
  if(equations.length===1&&tokens.every(token=>token.source!==undefined||!token.text.trim())) {
    const token=tokens.find(token=>token.source!==undefined);
    insertEquationRange(range,editable,token.source,token.display);
  } else {
    range.deleteContents();
    if(editable===body&&range.startContainer===body) {
      const paragraph=document.createElement('p');paragraph.append(fragment);range.insertNode(paragraph);
    } else range.insertNode(fragment);
    for(const marker of equations)ensureEquationTail(marker);
    if(last?.matches?.('[data-math-source]'))selectAfterEquation(last,editable);
    else if(last){range.setStartAfter(last);range.collapse(true);selection.removeAllRanges();selection.addRange(range);retainRange();}
  }
  if(invalid)notice(`One equation was left as LaTeX: ${invalid.message}`,true);
  editable.dispatchEvent(new window.Event('input',{bubbles:true}));
  return true;
}

let equationContext=null;
function equationPlacement() {return $('equationForm').querySelector('[name="equation-placement"]:checked')?.value==='display';}
function previewEquation() {
  const parsed=unwrapEquation($('equationSource').value,equationPlacement()),preview=$('equationPreview'),error=$('equationError');
  // The radio choice governs placement; delimiters in the source field are
  // accepted for convenience, then discarded from the stored equation.
  const display=equationPlacement();
  preview.replaceChildren();error.hidden=true;$('saveEquation').disabled=true;
  if(!parsed.source)return;
  try {
    preview.innerHTML=renderMathML(parsed.source,display);$('saveEquation').disabled=false;
  } catch(e){error.textContent=e.message;error.hidden=false;}
}
function openEquationDialog(marker=null) {
  if(!note||documentKind(note)!=='note'||busy)return;
  retainRange();
  if(marker) {
    const editable=mathEditable(marker);
    if(!editable)return;
    equationContext={marker,editable};
  } else {
    if(!selectedRange||!selectedEditable.isConnected||!selectedEditable.contains(selectedRange.startContainer)){
      selectedEditable=body;focusBodyEnd();retainRange();
    }
    if(!selectedRange)return;
    equationContext={range:selectedRange.cloneRange(),editable:selectedEditable};
  }
  const raw=marker?.dataset.mathSource??equationContext.range?.toString()??'';
  const parsed=unwrapEquation(raw,marker?marker.dataset.mathDisplay==='display':equationContext.editable===body);
  $('equationSource').value=parsed.source;
  $('equationForm').querySelector(`[name="equation-placement"][value="${parsed.display?'display':'inline'}"]`).checked=true;
  $('equationTitle').textContent=marker?'Edit equation':'Equation';$('saveEquation').textContent=marker?'Save':'Insert';$('removeEquation').hidden=!marker;
  previewEquation();$('equationDialog').showModal();$('equationSource').focus();
}
$('equationSource').addEventListener('input',previewEquation);
$('equationForm').addEventListener('change',previewEquation);
$('cancelEquation').addEventListener('click',()=>$('equationDialog').close());
$('equationForm').addEventListener('submit',event=>{
  event.preventDefault();if(!equationContext)return;
  const {editable,marker,range}=equationContext;
  const parsed=unwrapEquation($('equationSource').value,equationPlacement()),display=equationPlacement();
  try {
    renderMathML(parsed.source,display);
    if(!editable.isConnected||marker&&!marker.isConnected||range&&!editable.contains(range.startContainer))throw new Error('The original editing position is no longer available.');
    $('equationDialog').close();
    if(marker){
      const replacement=makeEquation(parsed.source,display);marker.replaceWith(replacement);normalizeStandaloneDisplay(replacement,display);selectAfterEquation(replacement,editable);
    } else insertEquationRange(range,editable,parsed.source,display);
    editable.dispatchEvent(new window.Event('input',{bubbles:true}));
  } catch(error) {notice(error.message,true);}
});
$('removeEquation').addEventListener('click',()=>{
  const {marker,editable}=equationContext||{};if(!marker?.isConnected)return;
  const range=document.createRange();range.setStartBefore(marker);range.collapse(true);
  const tail=marker.nextSibling;marker.remove();
  if(tail?.nodeType===3&&tail.data.startsWith('\u200b')){tail.deleteData(0,1);if(!tail.data)tail.remove();}
  $('equationDialog').close();editable.focus();const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);retainRange();
  editable.dispatchEvent(new window.Event('input',{bubbles:true}));
});
document.addEventListener('click',event=>{
  const marker=event.target.closest?.('.writer-equation[data-math-source]');
  if(marker){event.preventDefault();event.stopPropagation();openEquationDialog(marker);}
},true);
document.addEventListener('keydown',event=>{
  const marker=event.target.closest?.('.writer-equation[data-math-source]');
  if(marker&&['Enter',' '].includes(event.key)){event.preventDefault();event.stopPropagation();openEquationDialog(marker);}
},true);

function plainTextPaste(event) {
  event.preventDefault();
  const value=event.clipboardData.getData('text/plain');
  if(pasteMath(event,value))return;
  if(document.execCommand?.('insertText',false,value)) return;
  const selection=window.getSelection();if(!selection.rangeCount) return;
  const range=selection.getRangeAt(0);range.deleteContents();
  const fragment=document.createDocumentFragment(),lines=value.replace(/\r\n?/g,'\n').split('\n');
  let end=null;
  lines.forEach((line,index)=>{
    if(index) {end=document.createElement('br');fragment.append(end);}
    if(line) {end=document.createTextNode(line);fragment.append(end);}
  });
  if(end) {
    range.insertNode(fragment);range.setStartAfter(end);range.collapse(true);
    selection.removeAllRanges();selection.addRange(range);
    const editable=event.target.closest?.('[contenteditable="true"]')||event.currentTarget;
    editable.dispatchEvent(new window.Event('input',{bubbles:true}));
  }
}

function fieldHTML(name,label,value='',kind='text') {
  const element=document.createElement('label');element.textContent=label;
  const field=document.createElement(kind==='textarea'?'textarea':'input');
  field.name=name;field.value=value;if(kind==='password')field.type='password';
  if(kind==='file') {field.type='file';field.accept='image/png,image/jpeg,image/gif,image/webp';}
  if(kind==='url') field.inputMode='url';
  if(['text','alt','caption','source'].includes(name)) {
    field.addEventListener('beforeinput',insertSmartQuote);
    field.addEventListener('input',repairLeadingApostrophe);
  }
  element.append(field);return element;
}
function checkbox(name,label,value=false) {
  const element=document.createElement('label');element.className='checkbox';
  const input=document.createElement('input');input.type='checkbox';input.name=name;input.checked=value;
  element.append(input,label);return element;
}
function radioGroup(name,label,options,value) {
  const fieldset=document.createElement('fieldset'),legend=document.createElement('legend');legend.textContent=label;
  fieldset.className='choice-group';fieldset.append(legend);
  for(const [optionValue,optionLabel] of options) {
    const option=document.createElement('label'),input=document.createElement('input');
    input.type='radio';input.name=name;input.value=optionValue;input.checked=optionValue===value;
    option.append(input,optionLabel);fieldset.append(option);
  }
  return fieldset;
}
function editableEmbedCode(object) {
  if(!object) return '';
  if(object.provider==='html')return object.code;
  if(object.provider==='x') return `${object.html}\n<script async src="https://platform.x.com/widgets.js" charset="utf-8"></script>`;
  const allow=object.allow?` allow="${object.allow}"`:'';
  const fullscreen=object.allowFullscreen?' allowfullscreen':'';
  return `<iframe src="${object.src}" title="${object.title||'Embedded media'}"${allow}${fullscreen}></iframe>`;
}
function openDialog(type,id=null,context={}) {
  retainRange();
  const object=type==='note'?note.notes[id]:id?note.objects[id]:null;
  dialogContext={type,id,...context};
  const fields=$('dialogFields');fields.replaceChildren();
  const heading={address:'Note address',link:'Link',image:'Image',quote:'Pull quote',table:'Table',embed:'Embed',note:'Edit note',token:'Replace GitHub token','save-as':'Save as',revert:'Revert to GitHub draft','delete-draft':'Delete draft','rename-draft':'Rename draft','unpublish':'Unpublish Note','finish-archive':'Finish archival'}[type];
  $('dialogTitle').textContent=heading;
  $('deleteObject').hidden=!id||type==='note';
  const submit=$('contentForm').querySelector('[type=submit]');submit.disabled=false;submit.textContent=id?'Save':'Insert';submit.classList.toggle('danger-button',type==='delete-draft');
  if(type==='address') {
    fields.append(fieldHTML('slug',documentKind(note)==='note'?'Filename / future public address (without .html)':'Filename (without .json)',slugify(note.title)));
    $('contentForm').querySelector('[type=submit]').textContent='Save draft';
  } else if(type==='link') {
    const start=selectedRange?.startContainer;
    const element=start?.nodeType===1?start:start?.parentElement;
    let existing=element?.closest?.('a');
    // A selection made around the entire anchor can start in its parent.
    if(!existing&&selectedRange&&!selectedRange.collapsed) {
      const children=selectedRange.cloneContents();
      if(children.childNodes.length===1&&children.firstChild?.matches?.('a')) {
        const matches=[...selectedEditable.querySelectorAll('a')].filter(anchor=>selectedRange.intersectsNode(anchor));
        if(matches.length===1)existing=matches[0];
      }
    }
    dialogContext.linkElement=existing&&selectedEditable.contains(existing)?existing:null;
    $('deleteObject').hidden=!dialogContext.linkElement;
    fields.append(
      fieldHTML('text','Link text',dialogContext.linkElement?.textContent||selectedRange?.cloneContents().textContent||''),
      fieldHTML('url','Address',dialogContext.linkElement?.getAttribute('href')||'','url'),
    );
    if(dialogContext.linkElement) $('contentForm').querySelector('[type=submit]').textContent='Save';
  } else if(type==='image') {
    if(!id) fields.append(
      fieldHTML('file','Upload image','','file'),
      fieldHTML('externalUrl','Or external HTTPS image address','','url'),
    );
    fields.append(
      fieldHTML('alt','Description (alternative text)',object?.alt||''),
      checkbox('fullwidth','Full width',object?.fullwidth),
      radioGroup('captionPlacement','Caption placement',[['below','Below image'],['side','To the side']],object?.captionPlacement==='side'?'side':'below'),
    );
  } else if(type==='quote') {
    fields.append(fieldHTML('text','Quotation',object?.text||'','textarea'),fieldHTML('source','Source (optional)',object?.source||''),fieldHTML('sourceUrl','Source link (optional)',object?.sourceUrl||'','url'));
  } else if(type==='table') {
    const hint=document.createElement('p');hint.textContent='Paste tab-separated cells. The first row contains column headings.';
    fields.append(hint,fieldHTML('tsv','Cells',object?.tsv||'','textarea'),fieldHTML('caption','Caption',object?.caption||''),checkbox('fullwidth','Full width',object?.fullwidth));
  } else if(type==='embed') {
    const mode=radioGroup('embedMode','Embed type',[['external','External embed'],['html','HTML visualization']],object?.provider==='html'?'html':'external');
    const hint=document.createElement('p');
    const source=fieldHTML('code','Embed code',editableEmbedCode(object),'textarea');
    const code=source.querySelector('textarea');code.spellcheck=false;code.setAttribute('autocapitalize','off');
    const caption=fieldHTML('embedCaption','Caption (optional)',object?.caption||'');caption.className='embed-caption';
    const previewButton=document.createElement('button');previewButton.type='button';previewButton.className='quiet-button';previewButton.textContent='Preview';
    const preview=document.createElement('div');preview.className='visualization-preview';preview.hidden=true;
    function updateMode(){
      const html=mode.querySelector(':checked').value==='html';
      hint.textContent=html?'Paste self-contained HTML, CSS, JavaScript or SVG. External resources are blocked in the isolated player.':'Paste an X post embed or a single HTTPS iframe.';
      caption.hidden=previewButton.hidden=!html;preview.hidden=true;preview.replaceChildren();
    }
    mode.addEventListener('change',updateMode);
    previewButton.addEventListener('click',()=>{
      try {
        const object=normalizeEmbedCode(code.value,{mode:'html',caption:caption.querySelector('input').value});
        const host=document.createElement('div');host.className='visualization-host';host.dataset.visualizationCode=object.code;host.dataset.visualizationTitle=object.caption||'Visualization preview';
        preview.replaceChildren(host);preview.hidden=false;mountVisualizations(preview);
      } catch(error) {notice(error.message,true);}
    });
    fields.append(mode,hint,source,caption,checkbox('fullwidth','Full width',object?.fullwidth),previewButton,preview);updateMode();

  } else if(type==='note') {
    const reference=body.querySelector(`[data-note-id="${CSS.escape(id)}"]`);
    $('dialogTitle').textContent=object.type==='margin'?'Edit margin note':`Edit sidenote ${reference?.textContent||''}`.trim();
    const formats=document.createElement('div');formats.className='dialog-format';
    const field=document.createElement('div');field.className='dialog-note-field';field.contentEditable='true';field.setAttribute('role','textbox');field.setAttribute('aria-label',object.type==='margin'?'Margin note':'Sidenote');field.innerHTML=cleanInline(object.html,note.notes,{allowNotes:false,editing:true});
    for(const marker of field.querySelectorAll('[data-math-source]'))ensureEquationTail(marker);
    field.addEventListener('input',maybeConvertEquation);field.addEventListener('paste',plainTextPaste);
    for(const [command,label] of [['bold','B'],['italic','I'],['underline','U'],['smallcaps','SC'],['superscript','x²'],['subscript','x₂']]) {
      const button=document.createElement('button');button.type='button';button.textContent=label;button.setAttribute('aria-label',command);
      button.addEventListener('pointerdown',event=>{retainRange();event.preventDefault();});
      button.addEventListener('click',()=>{if(selectedEditable!==field){focusVerseLane(field,true);}applyInlineFormat(command);});formats.append(button);
    }
    const equationButton=document.createElement('button');equationButton.type='button';equationButton.textContent='Equation';
    equationButton.addEventListener('pointerdown',event=>{retainRange();event.preventDefault();});
    equationButton.addEventListener('click',()=>{if(selectedEditable!==field)focusVerseLane(field,true);openEquationDialog();});formats.append(equationButton);
    fields.append(formats,field);$('contentForm').querySelector('[type=submit]').textContent='Save';
  } else if(type==='token') {
    fields.append(fieldHTML('token','New fine-grained GitHub token','','password'));
    $('contentForm').querySelector('[type=submit]').textContent='Replace token';
  } else if(type==='save-as') {
    const source=context.document?.slug||slugify(context.document?.title||'draft')||'draft';
    fields.append(fieldHTML('slug',documentKind(context.document)==='note'?'Filename / future public address (without .html)':'Filename (without .json)',`${source}-copy`));
    $('contentForm').querySelector('[type=submit]').textContent='Create copy';
  } else if(type==='revert') {
    const warning=document.createElement('p');warning.textContent='Replace this browser copy with the latest draft from GitHub? Unsaved browser changes will be discarded.';
    fields.append(warning);$('contentForm').querySelector('[type=submit]').textContent='Revert';
  } else if(type==='rename-draft') {
    fields.append(fieldHTML('slug','Filename (without .json)',context.entry.slug||slugify(context.entry.title)));
    submit.textContent='Rename';
  } else if(type==='unpublish'||type==='finish-archive') {
    const p=document.createElement('p');p.textContent=type==='unpublish'?'Remove the public Note and restore its editable source to Drafts?':'Move the verified published source out of Drafts and into Published?';
    fields.append(p);submit.textContent=type==='unpublish'?'Unpublish / restore':'Finish archive';
  } else if(type==='delete-draft') {
    const noun=context.entry?.formKind==='script'?'script':'note';
    const warning=document.createElement('p');warning.textContent=`Permanently delete “${context.entry?.title||`Untitled ${noun}`}”? This cannot be undone.${noun==='note'?' Any published page is unaffected.':''}`;
    fields.append(warning);$('contentForm').querySelector('[type=submit]').textContent='Delete permanently';
  }
  $('contentDialog').showModal();
  fields.querySelector('input,textarea,.dialog-note-field')?.focus();
}
async function applyDialog(event) {
  event.preventDefault();
  const {type,id}=dialogContext||{};
  const form=$('contentForm');const data=new FormData(form);
  try {
    if(type==='verse-options') {
      const start=Number(data.get('start'));if(!Number.isSafeInteger(start)||start<1)throw new Error('Enter a positive whole line number.');
      const verse=dialogContext.verse;verse.dataset.verseStart=String(start);verse.dataset.verseInterval=data.get('interval')==='5'?'5':'1';
      renumberVerse(verse);markChanged();$('contentDialog').close();return;
    }
    if(['rename-draft','unpublish','finish-archive'].includes(type)) {
      form.querySelector('[type=submit]').disabled=true;const entry=dialogContext.entry;
      if(type==='rename-draft')await renameEntry(entry,data.get('slug'));
      else if(type==='unpublish')await restoreArchive(entry);
      else await finishArchive(entry.remoteDocument,entry.remoteSha);
      $('contentDialog').close();notice(type==='rename-draft'?'Draft renamed.':type==='unpublish'?'Note restored to Drafts.':'Published source archived.');
      await showDashboard(type==='finish-archive'?'published':'drafts');return;
    }
    if(type==='delete-draft') {
      const submit=form.querySelector('[type=submit]');submit.disabled=true;
      const entry=dialogContext.entry;
      if(!entry.recoveryCopy&&entry.slug&&entry.remoteSha) await draftGithub.deleteDraft(entry.formKind,entry.slug,entry.remoteSha);
      const records=await recoveryAll(key);
      for(const record of records) if(record.document.id===entry.document?.id || (!entry.document&&!entry.recoveryCopy&&entry.slug&&record.document.slug===entry.slug&&documentKind(record.document)===entry.formKind)) await recoveryDelete(record.id);
      $('contentDialog').close();notice('Draft permanently deleted.');await showDashboard();return;
    }
    if(type==='revert') {
      const {remote,localId}=dialogContext;
      if(localId) await recoveryDelete(localId);
      $('contentDialog').close();loadNote(validateDocument(structuredClone(remote)));
      notice('Reverted to the latest GitHub draft.');return;
    }
    if(type==='save-as') {
      const submit=form.querySelector('[type=submit]');submit.disabled=true;
      const source=validateDocument(structuredClone(dialogContext.document));
      const requested=String(data.get('slug')).trim(),slug=await availableSlug(requested,documentKind(source));
      const copy=independentCopy(source,slug);
      await draftGithub.saveDraft(copy);
      await recoveryPut(copy.id,copy,key);
      $('contentDialog').close();loadNote(copy,true);notice(`Saved copy as ${slug}. The original draft is unchanged.`);
      return;
    }
    if(type==='address') {
      const slug=await availableSlug(String(data.get('slug')),documentKind(note));
      note.slug=slug;markChanged();
      $('contentDialog').close();
      if(dialogContext.intent==='publish') await publish();
      else await writeDraft();
      return;
    }
    if(type==='link') {
      const url=safeURL(data.get('url'));
      if(!url) throw new Error('Use an http(s), mailto, or relative note address.');
      const existing=dialogContext.linkElement;
      if(existing?.isConnected) {
        existing.setAttribute('href',url);
        const text=String(data.get('text'))||url;
        if(text!==existing.textContent)existing.textContent=text;
        if(selectedEditable!==body) syncSelectedEditable();
        markChanged();
        $('contentDialog').close();
        return;
      }
      restoreRange();
      const text=String(data.get('text'))||url;
      const selection=window.getSelection();
      const range=selection.getRangeAt(0);
      const blockOf=node=>node.nodeType===1?node.closest('p,h2,h3,.note-text,.verse-line'):node.parentElement?.closest('p,h2,h3,.note-text,.verse-line');
      if(!range.collapsed && blockOf(range.startContainer)!==blockOf(range.endContainer)) {
        throw new Error('Select link text within a single paragraph.');
      }
      const anchor=document.createElement('a');anchor.href=url;anchor.textContent=text;
      range.deleteContents();range.insertNode(anchor);range.setStartAfter(anchor);range.collapse(true);
      selection.removeAllRanges();selection.addRange(range);
      if(selectedEditable!==body) syncSelectedEditable();
      markChanged();
    }
    if(type==='note') {
      note.notes[id].html=cleanInline($('dialogFields').querySelector('.dialog-note-field').innerHTML,note.notes,{allowNotes:false});
      const field=$('noteRail').querySelector(`[data-note-id="${CSS.escape(id)}"] .note-text`);if(field){field.innerHTML=cleanInline(note.notes[id].html,note.notes,{allowNotes:false,editing:true});for(const marker of field.querySelectorAll('[data-math-source]'))ensureEquationTail(marker);}
      selectedEditable=body;selectedRange=null;
      markChanged();layoutNotes();
    }
    if(type==='image') {
      let imageData=id?note.objects[id].data:'',external=id?Boolean(note.objects[id].external):false;
      if(!id) {
        const file=data.get('file'),externalUrl=String(data.get('externalUrl')).trim();
        if(file instanceof File&&file.size&&externalUrl) throw new Error('Choose either an uploaded file or an external image address, not both.');
        if(externalUrl) {
          imageData=safeImageURL(externalUrl);
          if(!imageData) throw new Error('External images must use a valid HTTPS address.');
          external=true;
        } else {
          if(!(file instanceof File)||!file.size) throw new Error('Choose an uploaded image or enter an external HTTPS address.');
          if(!/^image\/(png|jpeg|gif|webp)$/.test(file.type)) throw new Error('Use PNG, JPEG, GIF, or WebP.');
          if(file.size>10_000_000) throw new Error('Images over 10 MB are not supported.');
          imageData=await new Promise((resolve,reject)=>{
            const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(reader.error);reader.readAsDataURL(file);
          });
        }
      }
      const prior=id?note.objects[id]:null;
      const object={type:'image',data:imageData,external,alt:String(data.get('alt')).trim(),captionHTML:prior?.captionHTML??escapeLegacyCaption(prior?.caption),fullwidth:data.has('fullwidth'),captionPlacement:data.get('captionPlacement')==='side'?'side':'below'};
      if(id) updateObject(id,object); else insertObject(object);
    }
    if(type==='quote' || type==='table' || type==='embed') {
      const requestedSourceUrl=String(data.get('sourceUrl')||'').trim();
      const sourceUrl=requestedSourceUrl?safeURL(requestedSourceUrl):'';
      if(requestedSourceUrl&&!sourceUrl) throw new Error('Use an http(s), mailto, or relative note address for the source link.');
      const object=type==='quote'
        ? {type:'quote',text:String(data.get('text')).trim(),source:String(data.get('source')).trim(),sourceUrl}
        : type==='table'
          ? {type:'table',tsv:String(data.get('tsv')).replace(/\r?\n+$/,''),caption:String(data.get('caption')).trim(),fullwidth:data.has('fullwidth')}
          : normalizeEmbedCode(data.get('code'),{fullwidth:data.has('fullwidth'),mode:data.get('embedMode')||'external',caption:data.get('embedCaption')});
      if(type==='quote'&&!object.text) throw new Error('Add some content first.');
      if(type==='table'&&!object.tsv.trim()) throw new Error('Add some content first.');
      if(type==='table') tableHTML(object);
      if(id) updateObject(id,object); else insertObject(object);
    }
    if(type==='token') {
      const next=String(data.get('token')).trim();
      if(!next) throw new Error('Paste a new GitHub token.');
      const replacement={...credential,...await seal(`notes-editor-v1:${next}`,key)};
      const nextPublic=new GitHub(next,PUBLIC_REPOSITORY),nextDrafts=new GitHub(next,DRAFT_REPOSITORY);
      await nextDrafts.request('/contents?ref=main');
      const result=await nextPublic.writeFile(AUTH_PATH,JSON.stringify(replacement,null,2)+'\n','main',credentialSha);
      credential=replacement;credentialSha=result.content.sha;token=next;publicGithub=nextPublic;draftGithub=nextDrafts;
      notice('GitHub token replaced. Local recovery remains available with the same passphrase.');
    }
    $('contentDialog').close();
  } catch(error) {form.querySelector('[type=submit]').disabled=false;notice(error.message,true);}
}
function updateObject(id,object) {
  note.objects[id]=object;
  const old=body.querySelector(`[data-object-id="${CSS.escape(id)}"]`);
  const parser=document.createElement('template');parser.innerHTML=editorBlockHTML({type:'object',id},note);
  const replacement=parser.content.firstElementChild;old.replaceWith(replacement);mountVisualizations(replacement);markChanged();
}

async function remoteAction(task) {
  if(busy) return;
  busy=true;
  $('menuSaveDraft').disabled=$('menuSaveAs').disabled=$('menuRevert').disabled=$('menuPublish').disabled=true;
  const initialSha=note?.remoteSha;
  const controls=$('workspace').querySelector('.floating-tools');
  controls.style.pointerEvents='none';body.contentEditable='false';
  const fields=[...$('workspace').querySelectorAll('[contenteditable="true"]')];fields.forEach(field=>field.contentEditable='false');
  $('noteTitle').disabled=$('noteSubtitle').disabled=true;
  $('noteRail').style.pointerEvents='none';$('scriptEditor').style.pointerEvents='none';
  try {
    try {await flushLocal();}
    catch(error) {warning(`${error.message} Attempting the explicit GitHub action now.`);}
    await task();
  }
  catch(error) {
    notice(error.message,true);
    if(error.conflict) warning('The GitHub draft changed elsewhere. Your local writing is intact; compare it with the draft in the repository before choosing which version to keep.');
  }
  finally {
    if(note && note.remoteSha!==initialSha) {
      githubStamp();revision++;await saveLocal();
    }
    controls.style.pointerEvents='';body.contentEditable=String(documentKind(note)==='note');
    fields.forEach(field=>{if(field.isConnected)field.contentEditable='true';});
    $('noteTitle').disabled=$('noteSubtitle').disabled=false;
    $('noteRail').style.pointerEvents='';$('scriptEditor').style.pointerEvents='';
    busy=false;$('menuSaveDraft').disabled=$('menuSaveAs').disabled=false;
    $('menuPublish').disabled=documentKind(note)==='script';updateDocumentCommands();
  }
}
async function writeDraft() {
  await remoteAction(async()=>{
    localSnapshot();
    if(note.publicationId) {
      if(await publicGithub.file(`${publicSlug(note)}.html`,'main'))throw new Error('This source has already been published. Return to Published to finish archiving it.');
      delete note.publicationId;
    }
    if(await forkChangedTitle()) return;
    await ensureCreatedAt(note);
    await draftGithub.saveDraft(note);
    githubStamp();history.replaceState(null,'',`writer.html?draft=${encodeURIComponent(note.slug)}&kind=${documentKind(note)}`);
    revision++;await saveLocal();
    notice('Draft saved to GitHub.');
  });
}
async function forkChangedTitle({publishing=false}={}) {
  const saved=String(note.savedTitle||'').trim(),current=note.title.trim();
  if(!note.remoteSha||!saved||saved===current||(documentKind(note)==='note'&&note.publicSlug)) return false;
  const sourceId=note.id,slug=await availableSlug(current,documentKind(note));
  const copy=independentCopy(note,slug);
  if(publishing) copy.publicationDate=localISODate();
  await draftGithub.saveDraft(copy);
  await recoveryPut(copy.id,copy,key);
  await recoveryDelete(sourceId);
  loadNote(copy,true);
  notice(`Title changed. Saved a new draft as ${slug}; the previous draft is unchanged.`);
  return true;
}
async function chooseAddress(intent='save') {
  localSnapshot();
  if(!note.title.trim()) {notice('Add a title before saving to GitHub.',true);$('noteTitle').focus();return false;}
  if(note.slug) return true;
  const suggested=slugify(note.title);
  if(!suggested) {
    openDialog('address');dialogContext.intent=intent;
    notice('Choose a filename for this title.',true);
    return false;
  }
  try {
    note.slug=await availableSlug(suggested,documentKind(note));markChanged();
    return true;
  } catch(error) {notice(`Could not check the address: ${error.message}`,true);return false;}
}
async function saveDraft() {if(await chooseAddress()) await writeDraft();}
async function saveAs() {
  try {
    await flushLocal();
    openDialog('save-as',null,{document:localSnapshot()});
  } catch(error) {notice(error.message,true);}
}
async function revertDraft() {
  if(!note?.slug||!note?.remoteSha) return;
  try {
    await flushLocal();
    const local=localSnapshot();
    const file=await draftGithub.file(draftPath(note),'main');
    if(!file) throw new Error('This draft no longer exists on GitHub. Your browser copy is unchanged.');
    const remote=validateDocument(JSON.parse(file.text));remote.remoteSha=file.sha;
    if(sameDraftContent(local,remote)) {
      loadNote(remote);notice('The browser copy already matches the latest GitHub draft.');return;
    }
    openDialog('revert',null,{remote,localId:local.id});
  } catch(error) {notice(`Could not revert: ${error.message}`,true);}
}
async function publish() {
  if(documentKind(note)!=='note') {notice('Scripts can be exported as Fountain or PDF.',true);return;}
  if(!await chooseAddress('publish'))return;
  let published=false;
  await remoteAction(async()=>{
    localSnapshot();
    // A previously published address always belongs to this restored edition.
    await forkChangedTitle({publishing:true});
    await ensureCreatedAt(note);
    if(await draftGithub.file(archivePath(note.slug),'main'))throw new Error('A published source already uses this filename.');
    for(const [files,archived] of [[await draftGithub.drafts('note'),false],[await draftGithub.archives(),true]])for(const file of files) {
      if(!archived&&file.name===note.slug+'.json')continue;
      // Check both shelves; a restored, renamed draft may reserve an older public URL.
      const name=file.name.slice(0,-5);
      const source=await draftGithub.file(file.path||(archived?archivePath(name):draftPath('note',name)),'main');
      if(!source)continue;
      let other;try{other=JSON.parse(source.text);}catch{continue;}
      if(other.id!==note.id&&other.publicSlug===publicSlug(note))throw new Error('Another Note retains this public address.');
    }
    if(!note.publicationDate)note.publicationDate=localISODate();
    note.publicSlug=publicSlug(note);note.version=Math.max(note.version,2);
    const current=await publicGithub.file(`${publicSlug(note)}.html`,'main');
    if(current) {
      if(ownsPublishedPage(current,note,{edition:true})) {
        published=true;await finishArchive(note,note.remoteSha);return;
      }
      if(!ownsPublishedPage(current,note))throw new Error('That public address is already in use.');
      throw new Error('A different edition of this Note is already public. Resolve it before publishing.');
    }
    note.publicationId=crypto.randomUUID();
    await draftGithub.saveDraft(note);
    revision++;await saveLocal();
    await publicGithub.publish(note);published=true;
    await finishArchive(note,note.remoteSha);
    notice('Published and archived. The print edition will be prepared automatically.');
  });
  if(!published&&note?.publicationId) {
    try {published=ownsPublishedPage(await publicGithub.file(`${publicSlug(note)}.html`,'main'),note,{edition:true});}catch{/* Status uncertain; the source and recovery remain intact. */}
  }
  if(published) {
    // remoteAction has finished all recovery writes. Clean up only a matching
    // browser snapshot, even if archival itself needs to be retried.
    const snapshot=localSnapshot(),records=await recoveryAll(key);
    if(records.some(record=>record.document.id===snapshot.id&&sameDraftContent(record.document,snapshot)))await recoveryDelete(snapshot.id);
    clearTimeout(saveTimer);clearTimeout(continuousTimer);clearTimeout(overdueTimer);note=null;await showDashboard('published');
  }
}
async function lock() {
  try {if(note) await flushLocal();}
  catch(error) {if(!confirm(`${error.message}\nLock anyway and risk losing unsaved work?`)) return;}
  token=null;key=null;publicGithub=new GitHub('',PUBLIC_REPOSITORY);draftGithub=new GitHub('',DRAFT_REPOSITORY);note=null;
  location.reload();
}
async function boot() {
  try {
    const auth=await publicGithub.file(AUTH_PATH);
    if(!auth) {view('setupView');return;}
    credential=JSON.parse(auth.text);credentialSha=auth.sha;
    view('unlockView');$('unlockPassphrase').focus();
  } catch(error) {view('unlockView');$('unlockError').textContent=`Could not load editor settings: ${error.message}`;}
}

$('setupForm').addEventListener('submit',async event=>{
  event.preventDefault();
  const input=$('setupToken'),password=$('setupPassphrase'),confirmation=$('confirmPassphrase');
  $('setupError').textContent='';
  if(password.value!==confirmation.value) {$('setupError').textContent='Passphrases do not match.';return;}
  if(password.value.length<20) {$('setupError').textContent='Use at least 20 characters, preferably randomly generated.';return;}
  const button=event.target.querySelector('[type=submit]');button.disabled=true;
  try {
    const created=await createCredential(input.value,password.value);
    const nextToken=input.value.trim();
    const publicClient=new GitHub(nextToken,PUBLIC_REPOSITORY),draftClient=new GitHub(nextToken,DRAFT_REPOSITORY);
    await draftClient.request('/contents?ref=main');
    const result=await publicClient.writeFile(AUTH_PATH,JSON.stringify(created.record,null,2)+'\n');
    credential=created.record;credentialSha=result.content.sha;
    key=created.key;token=nextToken;publicGithub=publicClient;draftGithub=draftClient;
    input.value=password.value=confirmation.value='';
    await showDashboard();
  } catch(error) {$('setupError').textContent=`Setup failed: ${error.message}`;}
  finally {button.disabled=false;}
});
$('generatePassphrase').addEventListener('click',()=>{
  const bytes=crypto.getRandomValues(new Uint8Array(24));
  const value=btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=/g,'');
  $('setupPassphrase').type='text';$('setupPassphrase').value=value;
  $('confirmPassphrase').value=value;
  $('setupPassphrase').focus();$('setupPassphrase').select();
});
$('unlockForm').addEventListener('submit',async event=>{
  event.preventDefault();$('unlockError').textContent='';
  const field=$('unlockPassphrase'),button=event.target.querySelector('button');button.disabled=true;
  try {
    const result=await unlockCredential(credential,field.value);
    key=result.key;token=result.token;
    publicGithub=new GitHub(token,PUBLIC_REPOSITORY);draftGithub=new GitHub(token,DRAFT_REPOSITORY);field.value='';
    await resumeRequested();
  } catch(error) {$('unlockError').textContent=error.message;key=null;token=null;}
  finally {button.disabled=false;}
});
$('newDocument').addEventListener('click',()=>{
  const menu=$('newDocumentMenu'),opening=menu.hidden;
  menu.hidden=!opening;$('newDocument').setAttribute('aria-expanded',String(opening));
  if(opening)menu.querySelector('button')?.focus();
});
for(const button of document.querySelectorAll('[data-new-kind]')) button.addEventListener('click',()=>{
  $('newDocumentMenu').hidden=true;$('newDocument').setAttribute('aria-expanded','false');
  loadNote(button.dataset.newKind==='script'?newScript():newNote());markChanged();$('noteTitle').focus();
});
$('dashboardLock').addEventListener('click',lock);
$('draftsTab').addEventListener('click',()=>showDashboard('drafts'));$('publishedTab').addEventListener('click',()=>showDashboard('published'));
$('workspaceWordmark').addEventListener('click',event=>{
  event.preventDefault();
  showDashboard().catch(error=>notice(error.message,true));
});
$('noteTitle').addEventListener('input',event=>{repairLeadingApostrophe(event);resizeHeadingField(event.currentTarget);markChanged();updateCollapsedHeader();});
$('noteSubtitle').addEventListener('input',event=>{repairLeadingApostrophe(event);resizeHeadingField(event.currentTarget);markChanged();updateCollapsedHeader();});
$('noteTitle').addEventListener('beforeinput',insertSmartQuote);
$('noteSubtitle').addEventListener('beforeinput',insertSmartQuote);
$('noteTitle').addEventListener('keydown',event=>{
  if(event.key==='Enter' && !event.isComposing) {
    event.preventDefault();
    if(documentKind(note)==='script')scriptEditor.focusFirst();else $('noteSubtitle').focus();
  }
});
$('noteSubtitle').addEventListener('keydown',event=>{
  if(event.key==='Enter' && !event.isComposing) {event.preventDefault();focusHeading();}
});
body.addEventListener('input',event=>{
  maybeConvertEquation(event);
  repairLeadingApostrophe(event);
  const lane=event.target.closest?.('.verse-lane');if(lane&&!event.isComposing)normalizeVerseLane(lane);
  const caption=event.target.closest?.('[data-image-caption]');
  if(caption) {
    const id=caption.closest('[data-object-id]')?.dataset.objectId;
    if(id&&note.objects[id]?.type==='image') note.objects[id].captionHTML=cleanInline(caption.innerHTML,{}, {allowNotes:false});
  }
  markChanged();layoutNotes();
});
body.addEventListener('paste',plainTextPaste);
body.addEventListener('keydown',event=>{
  const lane=event.target.closest?.('.verse-lane');if(lane){verseKeydown(event,lane);return;}
  if(event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
  if(event.key==='Tab') {
    const block=currentBlock();if(!block) return;
    event.preventDefault();
    const index=paragraphStyles.indexOf(block.tagName.toLowerCase());
    restyleBlock(block,paragraphStyles[Math.max(0,Math.min(2,index+(event.shiftKey?-1:1)))]);
  } else if(event.key==='Enter' && !event.shiftKey) advanceBlock(event);
});
// Mobile keyboards often dispatch beforeinput without a useful keydown.
body.addEventListener('beforeinput',event=>{
  if(insertSmartQuote(event)) return;
  if(event.target.closest?.('.verse-lane'))return;
  if(event.inputType==='insertParagraph') advanceBlock(event);
});
body.addEventListener('load',event=>{if(event.target.tagName==='IMG'){layoutNotes();updateCollapsedHeader();}},true);
body.addEventListener('notes-visualization-resize',()=>{layoutNotes();updateCollapsedHeader();});
document.fonts?.ready.then(()=>{layoutNotes();updateCollapsedHeader();});
body.addEventListener('click',event=>{
  const marker=event.target.closest('[data-note-id]');
  if(marker) {event.preventDefault();openNote(marker.dataset.noteId);return;}
  if(event.target.closest('[data-image-caption]')) return;
  const object=event.target.closest('[data-object-id]');
  if(object) {event.preventDefault();openDialog(note.objects[object.dataset.objectId]?.type,object.dataset.objectId);}
});
document.addEventListener('selectionchange',()=>{
  const selection=window.getSelection(),node=selection.anchorNode;
  if(!node) return;
  retainRange();
  if(!body.contains(node)) return;
  const block=currentBlock();
  if(block) setStyleValue(block.tagName.toLowerCase());
});
$('styleSelector').addEventListener('pointerdown',retainRange);
$('styleSelector').addEventListener('click',()=>{
  if($('styleMenu').hidden)openStyleMenu();else closeStyleMenu(true);
});
$('styleSelector').addEventListener('keydown',event=>{
  if(!['ArrowDown','ArrowUp','Home','End'].includes(event.key))return;
  event.preventDefault();
  openStyleMenu({edge:event.key==='End'?'last':event.key==='Home'?'first':'selected'});
  if(event.key==='ArrowUp')moveStyleMenuFocus(-1);
  if(event.key==='ArrowDown')moveStyleMenuFocus(1);
});
$('styleMenu').addEventListener('click',event=>{
  const option=event.target.closest('[data-style]');if(!option)return;
  const previous=$('styleSelector').value;let applied=false;
  if(documentKind(note)==='script')applied=scriptEditor.setStyle(option.dataset.style);
  else {restoreRange();const block=currentBlock();if(block){restyleBlock(block,option.dataset.style);applied=true;}}
  setStyleValue(applied?option.dataset.style:previous);
  closeStyleMenu();
});
$('styleMenu').addEventListener('keydown',event=>{
  if(event.key==='ArrowDown'||event.key==='ArrowUp') {event.preventDefault();moveStyleMenuFocus(event.key==='ArrowDown'?1:-1);}
  if(event.key==='Home'||event.key==='End') {event.preventDefault();const options=$('styleMenu').querySelectorAll('[data-style]');(event.key==='Home'?options[0]:options[options.length-1])?.focus();}
  if(event.key==='Escape') {event.preventDefault();closeStyleMenu(true);}
});
function clearTypingFormatting() {
  const anchor=window.getSelection()?.anchorNode;
  const element=anchor?.nodeType===1?anchor:anchor?.parentElement;
  const block=element?.closest('p,h2,h3,.verse-line,.note-text,[data-image-caption],.dialog-note-field')||selectedEditable;
  const base=window.getComputedStyle(block);
  // Match the block's default typography, not necessarily plain roman text:
  // Heading and Subsection may themselves be italic.
  if(typeof document.queryCommandState==='function')document.execCommand?.('styleWithCSS',false,false);
  const defaults={bold:Number(base.fontWeight)>=600||base.fontWeight==='bold',
    italic:base.fontStyle!=='normal',underline:base.textDecorationLine?.includes('underline')||false,
    superscript:false,subscript:false};
  for(const [command,active] of Object.entries(defaults)) {
    if(typeof document.queryCommandState==='function'&&document.queryCommandState(command)!==active) {
      document.execCommand(command,false,null);
    }
  }
  const caps=element?.closest('.writer-smallcaps,.writer-normalcaps,font[face^="writer-"]');
  const face=document.queryCommandValue?.('fontName')?.replace(/["']/g,'');
  if(face==='writer-smallcaps'||(face!=='writer-normalcaps'&&(caps?.classList.contains('writer-smallcaps')||caps?.getAttribute('face')==='writer-smallcaps'))) {
    document.execCommand('fontName',false,'writer-normalcaps');
  }
}
function applyInlineFormat(command) {
  restoreRange();
  let value=null;
  if(command==='smallcaps') {
    const anchor=window.getSelection()?.anchorNode;
    const parent=anchor?.nodeType===1?anchor:anchor?.parentElement;
    const caps=parent?.closest('.writer-smallcaps,.writer-normalcaps,font[face^="writer-"]');
    const active=caps?.classList.contains('writer-smallcaps')||caps?.getAttribute('face')==='writer-smallcaps';
    document.execCommand?.('styleWithCSS',false,false);
    value=active?'writer-normalcaps':'writer-smallcaps';command='fontName';
    if(!selectedEditable.matches('.dialog-note-field'))note.version=Math.max(note.version,2);
  }
  const clearingCaret=command==='removeFormat'&&window.getSelection()?.isCollapsed;
  const applied=document.execCommand?.(command,false,value);
  if(clearingCaret)clearTypingFormatting();
  else if(!applied) {
    notice(`This browser could not apply ${command}.`,true);return;
  }
  if(selectedEditable!==body) {
    syncSelectedEditable();
  }
  selectedEditable.dispatchEvent(new window.Event('input',{bubbles:true}));
  retainRange();
}
document.addEventListener('keydown',event=>{
  if(event.key==='Escape'&&!$('styleMenu').hidden) {
    event.preventDefault();closeStyleMenu(true);return;
  }
  if(event.key==='Escape'&&!$('newDocumentMenu').hidden) {
    event.preventDefault();$('newDocumentMenu').hidden=true;$('newDocument').setAttribute('aria-expanded','false');$('newDocument').focus();return;
  }
  if(event.key==='Escape' && (!$('commandMenu').hidden||!$('insertMenu').hidden||!$('exportMenu').hidden||!$('formatMenu').hidden)) {
    event.preventDefault();
    if(!$('insertMenu').hidden) closeInsertMenu();
    else if(!$('exportMenu').hidden) closeExportMenu();
    else if(!$('formatMenu').hidden) closeFormatMenu();
    else closeCommandMenu();
    return;
  }
  const modifier=(event.metaKey||event.ctrlKey)&&!event.altKey;
  if(!modifier || event.isComposing) return;
  const keyName=event.key.toLowerCase();
  if(keyName==='s' && !$('workspace').hidden && !$('contentDialog').open) {
    event.preventDefault();closeCommandMenu();saveDraft();return;
  }
  const surface=event.target.closest?.('.editor-body,.note-text,.script-editor,.dialog-note-field');
  if(!surface) return;
  if(surface.classList.contains('script-editor')) return;
  if(['b','i','u'].includes(keyName)) {
    event.preventDefault();retainRange();
    applyInlineFormat({b:'bold',i:'italic',u:'underline'}[keyName]);
  } else if(keyName==='k'&&!surface.matches('.dialog-note-field')) {
    event.preventDefault();retainRange();openDialog('link');
  }
  // Undo and redo retain the browser's native editing history. Their resulting
  // input events flow through the same encrypted local-autosave path.
});
function closeCommandMenu() {
  $('commandMenu').hidden=true;
  $('insertMenu').hidden=true;
  $('formatMenu').hidden=true;$('openFormatMenu').setAttribute('aria-expanded','false');
  $('exportMenu').hidden=true;
  $('openInsertMenu').setAttribute('aria-expanded','false');
  $('openExportMenu').setAttribute('aria-expanded','false');
  $('menuButton').setAttribute('aria-expanded','false');
}
function openFormatMenu() {
  const verse=activeVerse();
  for(const command of ['verse-options','verse-exit','verse-align'])$('formatMenu').querySelector(`[data-command="${command}"]`).hidden=!verse||(command==='verse-align'&&verse.dataset.verseMode!=='parallel');
  $('formatMenu').hidden=false;$('openFormatMenu').setAttribute('aria-expanded','true');
  if(compactMenus.matches)$('commandMenu').hidden=true;
  $('formatMenu').querySelector('button')?.focus();
}
function closeFormatMenu() {
  $('formatMenu').hidden=true;$('openFormatMenu').setAttribute('aria-expanded','false');
  if(compactMenus.matches)$('commandMenu').hidden=false;
  $('openFormatMenu').focus();
}
function openInsertMenu() {
  $('insertMenu').hidden=false;
  $('openInsertMenu').setAttribute('aria-expanded','true');
  if(compactMenus.matches) $('commandMenu').hidden=true;
  $('insertMenu').querySelector('button')?.focus();
}
function closeInsertMenu() {
  $('insertMenu').hidden=true;
  $('openInsertMenu').setAttribute('aria-expanded','false');
  if(compactMenus.matches) $('commandMenu').hidden=false;
  $('openInsertMenu').focus();
}
function openExportMenu() {
  $('exportMenu').hidden=false;$('openExportMenu').setAttribute('aria-expanded','true');
  if(compactMenus.matches)$('commandMenu').hidden=true;
  $('exportMenu').querySelector('button')?.focus();
}
function closeExportMenu() {
  $('exportMenu').hidden=true;$('openExportMenu').setAttribute('aria-expanded','false');
  if(compactMenus.matches)$('commandMenu').hidden=false;
  $('openExportMenu').focus();
}
function downloadText(text,filename,type='text/plain;charset=utf-8') {
  const link=document.createElement('a'),url=URL.createObjectURL(new Blob([text],{type}));
  link.href=url;link.download=filename;link.click();setTimeout(()=>URL.revokeObjectURL(url),0);
}
function exportScript(format) {
  if(documentKind(note)!=='script')return;
  const snapshot=localSnapshot(),filename=note.slug||slugify(note.title)||'script';
  if(format==='fountain')downloadText(scriptToFountain(snapshot),`${filename}.fountain`);
  else if(format==='pdf')downloadScriptPdf(scriptEditor.pageModel(),`${filename}.pdf`);
  closeCommandMenu();
}

async function toggleFocus() {
  const active=!document.body.classList.contains('focus-mode');
  document.body.classList.toggle('focus-mode',active);
  scriptEditor.setFocusMode(active&&documentKind(note)==='script');
  $('menuFocus').textContent=active?'Exit focus':'Focus';
  updateSceneCommand();
  if(active) {
    try {await document.documentElement.requestFullscreen();}
    catch {
      document.body.classList.remove('focus-mode');scriptEditor.setFocusMode(false);
      $('menuFocus').textContent='Focus';updateSceneCommand();notice('Full screen is unavailable in this browser.',true);
    }
  }
  else if(document.fullscreenElement) await document.exitFullscreen().catch(()=>{});
}

$('menuButton').addEventListener('pointerdown',retainRange);
$('menuButton').addEventListener('click',()=>{
  closeStyleMenu();
  const menu=$('commandMenu');
  if(!menu.hidden||!$('insertMenu').hidden||!$('exportMenu').hidden||!$('formatMenu').hidden) closeCommandMenu();
  else {menu.hidden=false;$('menuButton').setAttribute('aria-expanded','true');}
});
function handleCommandClick(event) {
  const theme=event.target.closest('button[data-theme]');
  if(theme) {applyTheme(theme.dataset.theme);return;}
  const scriptView=event.target.closest('button[data-script-view]');
  if(scriptView) {
    scriptEditor.setView(scriptView.dataset.scriptView);updateWorkspaceMode();if(scriptEditor.view==='single'&&window.scrollY)window.scrollTo(0,0);return;
  }
  const exportButton=event.target.closest('button[data-export]');
  if(exportButton){exportScript(exportButton.dataset.export);return;}
  const insert=event.target.closest('[data-insert]');
  if(insert) {
    closeCommandMenu();
    if(['sidenote','margin'].includes(insert.dataset.insert)) insertNote(insert.dataset.insert==='margin'?'margin':'sidenote');
    else if(insert.dataset.insert==='equation')openEquationDialog();
    else openDialog(insert.dataset.insert);
    return;
  }
  const formatting=event.target.closest('[data-format]');if(formatting){closeCommandMenu();applyInlineFormat(formatting.dataset.format);return;}
  const command=event.target.closest('[data-command]');
  if(!command) return;
  if(command.dataset.command==='format-menu'){openFormatMenu();return;}
  if(command.dataset.command==='format-back'){closeFormatMenu();return;}
  if(command.dataset.command==='insert-menu') {openInsertMenu();return;}
  if(command.dataset.command==='insert-back') {closeInsertMenu();return;}
  if(command.dataset.command==='export-menu') {openExportMenu();return;}
  if(command.dataset.command==='export-back') {closeExportMenu();return;}
  closeCommandMenu();
  if(command.dataset.command==='clear-formatting')applyInlineFormat('removeFormat');
  if(command.dataset.command==='verse')insertVerse('single');
  if(command.dataset.command==='parallel-verse')insertVerse('parallel');
  if(command.dataset.command==='verse-options'&&activeVerse())verseDialog(activeVerse());
  if(command.dataset.command==='verse-align'&&activeVerse())focusVerseLane(newAlignedPassage(activeVerse(),selectedEditable.closest('.verse-passage')).querySelector('.verse-source'));
  if(command.dataset.command==='verse-exit'&&activeVerse())resumeProse(activeVerse());
  if(command.dataset.command==='drafts') showDashboard().catch(error=>notice(error.message,true));
  if(command.dataset.command==='save') saveDraft().catch(error=>notice(error.message,true));
  if(command.dataset.command==='save-as') saveAs().catch(error=>notice(error.message,true));
  if(command.dataset.command==='revert') revertDraft().catch(error=>notice(error.message,true));
  if(command.dataset.command==='publish') publish().catch(error=>notice(error.message,true));
  if(command.dataset.command==='dual') {scriptEditor.toggleDual();updateDocumentCommands();}
  if(command.dataset.command==='scenes') {
    const focused=document.body.classList.contains('focus-mode');
    if(focused)toggleFocus().catch(error=>notice(error.message,true));
    if(focused)scriptEditor.setScenesVisible(true);else scriptEditor.toggleScenes();
    updateSceneCommand();
  }
  if(command.dataset.command==='focus') toggleFocus().catch(error=>notice(error.message,true));
  if(command.dataset.command==='replace-token') openDialog('token');
  if(command.dataset.command==='lock') lock();
}
for(const button of document.querySelectorAll('#commandMenu button, #insertMenu button, #exportMenu button, #formatMenu button')) {
  button.addEventListener('click',handleCommandClick);
}
document.addEventListener('click',event=>{
  if(!event.target.closest('.command-holder')) closeCommandMenu();
  if(!event.target.closest('.style-menu-holder')) closeStyleMenu();
  if(!event.target.closest('.new-document-holder')) {
    $('newDocumentMenu').hidden=true;$('newDocument').setAttribute('aria-expanded','false');
  }
});
$('contentForm').addEventListener('submit',applyDialog);
$('cancelDialog').addEventListener('click',()=>$('contentDialog').close());
$('contentDialog').addEventListener('close',()=>{for(const preview of $('dialogFields').querySelectorAll('.visualization-preview')){preview.replaceChildren();preview.hidden=true;}});
$('deleteObject').addEventListener('click',()=>{
  if(dialogContext?.type==='link') {
    const link=dialogContext.linkElement;
    if(link?.isConnected) {
      const range=document.createRange();range.setStartBefore(link);range.collapse(true);
      const children=[...link.childNodes];link.replaceWith(...children);
      if(children.length)range.setStartAfter(children.at(-1));
      range.collapse(true);selectedRange=range;
      syncSelectedEditable();markChanged();layoutNotes();
    }
    $('contentDialog').close();
    restoreRange();return;
  }
  const id=dialogContext?.id;
  if(id) {body.querySelector(`[data-object-id="${CSS.escape(id)}"]`)?.remove();delete note.objects[id];markChanged();}
  $('contentDialog').close();
});
document.addEventListener('fullscreenchange',()=>{
  if(!document.fullscreenElement) {
    document.body.classList.remove('focus-mode');scriptEditor.setFocusMode(false);
    $('menuFocus').textContent='Focus';updateSceneCommand();
  }
});
window.addEventListener('scroll',()=>requestAnimationFrame(updateCollapsedHeader),{passive:true});
window.addEventListener('resize',()=>requestAnimationFrame(()=>{
  if(note&&!$('workspace').hidden) {
    resizeHeadingField($('noteTitle'));if(documentKind(note)==='note')resizeHeadingField($('noteSubtitle'));
  }
  document.documentElement.style.setProperty('--writer-header-height',`${$('workspace').querySelector('.editor-toolbar').getBoundingClientRect().height||61}px`);
  layoutNotes();updateCollapsedHeader();
}));
window.addEventListener('pagehide',()=>{
  if(revision!==localRevision) saveLocal();token=null;key=null;
  publicGithub=new GitHub('',PUBLIC_REPOSITORY);draftGithub=new GitHub('',DRAFT_REPOSITORY);
});
window.addEventListener('pageshow',event=>{if(event.persisted) location.reload();});
boot();
