import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';
import {indexedDB} from 'fake-indexeddb';
import {utf8Base64, unlockCredential, createCredential, recoveryAll, editorBlockHTML, renderPublishedPage} from '../editor-core.js';

const source=readFileSync(new URL('../writer.html',import.meta.url),'utf8');
const editorCSS=readFileSync(new URL('../editor.css',import.meta.url),'utf8');
const tufteCSS=readFileSync(new URL('../tufte.css',import.meta.url),'utf8');
const files=new Map();
const apiRequests=[];
let githubWrites=0;
const result=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json'}});
globalThis.fetch=async(url,options={})=>{
  const parsed=new URL(url),match=parsed.pathname.match(/^\/repos\/barasch\/(notes|writer-private)(.*)$/);
  if(!match)throw new Error(`Unexpected repository request: ${parsed.pathname}`);
  const [,repository,path]=match;
  const method=options.method||'GET';
  apiRequests.push({repository,path,method});
  if(method==='GET' && path==='/contents') return result([]);
  if(method==='GET' && /^\/contents\/drafts\/(notes|scripts)$/.test(path)) {
    const directory=path.slice('/contents/'.length);
    return result([...files.keys()].filter(name=>name.startsWith(`${directory}/`)&&name.endsWith('.json')).map(name=>({name:name.slice(directory.length+1),sha:files.get(name).sha})));
  }
  if(method==='GET' && path.startsWith('/contents/')) {
    const file=files.get(path.slice('/contents/'.length));
    return file?result({sha:file.sha,content:utf8Base64(file.text)}):result({message:'Not Found'},404);
  }
  if(method==='PUT' && path.startsWith('/contents/')) {
    const data=JSON.parse(options.body);
    const decoded=new TextDecoder().decode(Uint8Array.from(atob(data.content),c=>c.charCodeAt(0)));
    const sha=`sha-${++githubWrites}`;
    files.set(path.slice('/contents/'.length),{text:decoded,sha});
    return result({content:{sha},commit:{author:{date:'2026-09-13T12:00:00Z'}}},201);
  }
  if(method==='DELETE' && path.startsWith('/contents/')) {
    const data=JSON.parse(options.body);const name=path.slice('/contents/'.length);const file=files.get(name);
    if(!file) return result({message:'Not Found'},404);
    if(data.sha!==file.sha) return result({message:'Conflict'},409);
    files.delete(name);githubWrites++;return result({commit:{sha:`delete-${githubWrites}`}},200);
  }
  if(method==='GET' && path==='/commits') return result([
    {commit:{author:{date:'2026-09-13T12:00:00Z'}}},
    {commit:{author:{date:'2026-09-12T09:30:00Z'}}},
  ]);
  if(method==='GET' && path==='/git/ref/heads/main') return result({object:{sha:'main-head'}});
  throw new Error(`Unexpected API request: ${method} ${repository} ${path}`);
};
globalThis.indexedDB=indexedDB;

function page(url) {
  const dom=new JSDOM(source,{url,pretendToBeVisual:true});
  Object.defineProperty(dom.window,'innerWidth',{value:1280,writable:true,configurable:true});
  dom.window.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
  dom.window.HTMLDialogElement.prototype.close=function(){this.open=false;};
  for(const name of ['window','document','history','location','DOMParser','File','FileReader','FormData']) globalThis[name]=dom.window[name];
  globalThis.CSS={escape:value=>value};
  globalThis.requestAnimationFrame=dom.window.requestAnimationFrame.bind(dom.window);
  return dom;
}
async function until(predicate,timeout=3500) {
  const start=Date.now();
  while(!predicate()) {
    if(Date.now()-start>timeout) {
      const toast=document.getElementById('toast')?.textContent;
      const warning=document.getElementById('warning')?.textContent;
      throw new Error(`Timed out waiting for editor state${toast?`; toast: ${toast}`:''}${warning?`; warning: ${warning}`:''}`);
    }
    await new Promise(resolve=>setTimeout(resolve,25));
  }
}

test('setup, encrypted local autosave, and reload require a passphrase without writing to GitHub',async()=>{
  const first=page('https://barasch.github.io/notes/writer.html');
  await import('../editor.js?first');
  await until(()=>!document.getElementById('setupView').hidden);
  document.getElementById('setupToken').value='token-once';
  document.getElementById('setupPassphrase').value='a-long-example-passphrase-for-testing';
  document.getElementById('confirmPassphrase').value='a-long-example-passphrase-for-testing';
  document.getElementById('setupForm').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));
  await until(()=>!document.getElementById('dashboardView').hidden);
  assert.equal(githubWrites,1,'only setup has written to GitHub');
  assert.doesNotMatch(files.get('editor-auth.json').text,/token-once/);

  document.getElementById('newDocument').click();document.querySelector('[data-new-kind=note]').click();
  document.getElementById('noteTitle').value='A recovered note';
  document.getElementById('noteTitle').dispatchEvent(new window.Event('input',{bubbles:true}));
  document.getElementById('editorBody').innerHTML='<p>A paragraph that survives a reload.</p>';
  document.getElementById('editorBody').dispatchEvent(new window.Event('input',{bubbles:true}));
  const savedAddress=location.href;
  await until(()=>document.getElementById('menuButton').classList.contains('local-ok'));
  assert.equal(githubWrites,1,'autosaving has made no GitHub API write');
  assert.match(document.getElementById('remoteStamp').textContent,/Not yet saved/);
  document.querySelector('[data-command=save]').click();
  await until(()=>document.getElementById('remoteStamp').textContent.startsWith('Draft saved to GitHub:'));
  assert.equal(document.getElementById('contentDialog').open,false,'the title-derived address needs no second confirmation');
  await until(()=>!document.getElementById('menuSaveDraft').disabled);
  assert.equal(githubWrites,2,'Save draft is the only writing action after setup');
  assert.match(files.get('drafts/notes/a-recovered-note.json').text,/survives a reload/);
  const remoteTime=document.getElementById('remoteStamp').textContent;
  document.getElementById('editorBody').innerHTML='<p>A later paragraph, saved only in this browser.</p>';
  document.getElementById('editorBody').dispatchEvent(new window.Event('input',{bubbles:true}));
  await until(()=>document.getElementById('menuButton').classList.contains('local-ok'));
  assert.equal(document.getElementById('remoteStamp').textContent,remoteTime);
  assert.equal(githubWrites,2);
  first.window.dispatchEvent(new first.window.Event('pagehide'));
  first.window.close();

  const second=page(savedAddress);
  await import('../editor.js?second');
  await until(()=>!document.getElementById('unlockView').hidden);
  assert.equal(document.getElementById('workspace').hidden,true);
  document.getElementById('unlockPassphrase').value='a-long-example-passphrase-for-testing';
  document.getElementById('unlockForm').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));
  await until(()=>!document.getElementById('workspace').hidden);
  assert.equal(document.querySelectorAll('.toolbar-tools > button').length,0,'workspace commands are inside the menu');
  assert.equal(document.querySelectorAll('#insertMenu [data-insert]').length,8);
  assert.deepEqual(
    [...document.querySelectorAll('#commandMenu [data-command]')].map(button=>button.dataset.command),
    ['replace-token','lock','drafts','save','save-as','revert','publish','dual','scenes','export-menu','format-menu','clear-formatting','insert-menu','focus'],
  );
  assert.equal(document.querySelector('#workspace .site-wordmark span').textContent,'Writer');
  assert.equal(document.getElementById('workspaceWordmark').getAttribute('aria-label'),'All drafts');
  document.querySelector('button[data-theme=dark]').click();
  assert.equal(document.documentElement.dataset.theme,'dark');
  assert.equal(document.querySelector('button[data-theme=dark]').getAttribute('aria-checked'),'true');
  document.querySelector('button[data-theme=system]').click();
  document.getElementById('menuButton').click();document.getElementById('openInsertMenu').click();
  assert.equal(document.getElementById('insertMenu').hidden,false);
  assert.equal(document.getElementById('openInsertMenu').getAttribute('aria-expanded'),'true');
  document.dispatchEvent(new window.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
  assert.equal(document.getElementById('insertMenu').hidden,true);
  document.getElementById('menuButton').click();
  assert.equal(document.getElementById('noteTitle').value,'A recovered note');
  assert.match(document.getElementById('editorBody').textContent,/saved only in this browser/);
  assert.equal(document.getElementById('remoteStamp').textContent,remoteTime);
  assert.equal(githubWrites,2);

  document.getElementById('menuButton').click();
  document.querySelector('[data-command=drafts]').click();
  await until(()=>!document.getElementById('dashboardView').hidden);
  assert.equal(document.querySelector('.draft-kind').textContent,'Note · Unsaved browser changes');
  assert.doesNotMatch(document.getElementById('draftList').textContent,/Local recovery over/i);
  document.querySelector('.draft-title').click();
  await until(()=>!document.getElementById('workspace').hidden);
  assert.equal(document.getElementById('menuRevert').disabled,false);
  document.getElementById('menuButton').click();document.getElementById('menuRevert').click();
  await until(()=>document.getElementById('contentDialog').open);
  assert.match(document.getElementById('dialogFields').textContent,/discarded/i);
  document.getElementById('contentForm').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));
  await until(()=>/survives a reload/.test(document.getElementById('editorBody').textContent));
  assert.doesNotMatch(document.getElementById('editorBody').textContent,/saved only in this browser/);

  const editorBody=document.getElementById('editorBody');
  const selectEnd=()=>{
    const text=editorBody.querySelector('p').firstChild;
    const range=document.createRange();range.setStart(text,text.textContent.length);range.collapse(true);
    window.getSelection().removeAllRanges();window.getSelection().addRange(range);
    document.dispatchEvent(new window.Event('selectionchange'));
  };
  selectEnd();
  document.getElementById('menuButton').click();
  document.querySelector('[data-insert=sidenote]').click();
  assert.equal(editorBody.querySelectorAll('[data-note-id]').length,1);
  const noteField=document.querySelector('.rail-note .note-text');
  assert.equal(document.querySelector('.rail-note-number').textContent,'1');
  assert.equal(noteField.textContent,'','the number is not part of the editable note text');
  assert.equal(noteField.getAttribute('aria-label'),'Sidenote 1');
  noteField.innerHTML='A source with <em>emphasis</em>.';
  noteField.dispatchEvent(new window.Event('input',{bubbles:true}));

  selectEnd();
  document.getElementById('menuButton').click();
  document.querySelector('[data-insert=link]').click();
  assert.equal(document.querySelector('#dialogFields [name=url]').type,'text');
  document.querySelector('#dialogFields [name=text]').value='another note';
  document.querySelector('#dialogFields [name=url]').value='another-note.html';
  document.getElementById('contentForm').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));
  assert.equal(editorBody.querySelector('a')?.getAttribute('href'),'another-note.html');

  selectEnd();
  document.getElementById('menuButton').click();
  document.querySelector('[data-insert=table]').click();
  document.querySelector('#dialogFields [name=tsv]').value='Year\tTotal\n2025\t2,500';
  document.getElementById('contentForm').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));
  assert.equal(editorBody.querySelector('.note-table th')?.textContent,'Year');
  await until(()=>document.getElementById('menuButton').classList.contains('local-ok'));
  assert.equal(githubWrites,2,'inserting notes, links, and tables only changes local recovery');
  const {key}=await unlockCredential(JSON.parse(files.get('editor-auth.json').text),'a-long-example-passphrase-for-testing');
  const recovered=await recoveryAll(key);
  const draft=recovered.find(record=>record.document.slug==='a-recovered-note').document;
  assert.equal(Object.keys(draft.notes).length,1);
  assert.equal(Object.values(draft.objects)[0].type,'table');
  assert.match(draft.blocks[0].html,/another-note.html/);
  second.window.close();
});

test('style shortcuts follow title, subtitle, heading, subsection, body; an end reference remains editable',async()=>{
  const passphrase='a-separate-long-passphrase-for-keyboard-tests';
  const {record:encrypted}=await createCredential('token-for-keyboard-tests',passphrase);
  files.set('editor-auth.json',{text:JSON.stringify(encrypted),sha:'keyboard-auth'});
  const dom=page('https://barasch.github.io/notes/writer.html');
  await import('../editor.js?keyboard');
  await until(()=>!document.getElementById('unlockView').hidden);
  document.getElementById('unlockPassphrase').value=passphrase;
  document.getElementById('unlockForm').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));
  await until(()=>!document.getElementById('dashboardView').hidden);
  document.getElementById('newDocument').click();document.querySelector('[data-new-kind=note]').click();

  const body=document.getElementById('editorBody'),selector=document.getElementById('styleSelector');
  const title=document.getElementById('noteTitle'),subtitle=document.getElementById('noteSubtitle');
  const key=(target,value,options={})=>target.dispatchEvent(new window.KeyboardEvent('keydown',{key:value,bubbles:true,cancelable:true,...options}));
  const caret=(node,offset)=>{
    const range=document.createRange();range.setStart(node,offset);range.collapse(true);
    window.getSelection().removeAllRanges();window.getSelection().addRange(range);
    document.dispatchEvent(new window.Event('selectionchange'));
  };
  assert.equal(selector.tagName,'BUTTON','the style control is an app-styled button rather than a native select');
  assert.deepEqual([...document.querySelectorAll('#styleMenu [data-style]')].map(option=>[option.dataset.style,option.textContent]),[
    ['h2','Heading'],['h3','Subsection'],['p','Body'],
  ]);
  selector.click();assert.equal(document.getElementById('styleMenu').hidden,false);assert.equal(selector.getAttribute('aria-expanded'),'true');
  document.dispatchEvent(new window.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
  assert.equal(document.getElementById('styleMenu').hidden,true);
  assert.equal(document.querySelectorAll('#menuButton svg path').length,1,'three lines share one uniform SVG stroke');
  title.value='A new note';key(title,'Enter');assert.equal(document.activeElement,subtitle);
  subtitle.value='A subtitle';key(subtitle,'Enter');
  assert.equal(body.firstElementChild.tagName,'H2');
  assert.equal(selector.value,'h2');
  const heading=body.firstElementChild;heading.textContent='A heading';caret(heading.firstChild,heading.firstChild.length);
  key(body,'Enter');assert.deepEqual([...body.children].map(block=>block.tagName),['H2','H3']);
  assert.equal(selector.value,'h3');
  const subsection=body.lastElementChild;subsection.textContent='A subsection';caret(subsection.firstChild,subsection.firstChild.length);
  key(body,'Enter');assert.equal(body.lastElementChild.tagName,'P');assert.equal(selector.value,'p');
  const paragraph=body.lastElementChild;paragraph.textContent='Body text';caret(paragraph.firstChild,paragraph.firstChild.length);
  key(body,'Enter');assert.equal(body.lastElementChild.tagName,'P','body continues as body');
  key(body,'Tab',{shiftKey:true});assert.equal(body.lastElementChild.tagName,'H3');
  key(body,'Tab',{shiftKey:true});assert.equal(body.lastElementChild.tagName,'H2');
  key(body,'Tab');assert.equal(body.lastElementChild.tagName,'H3');
  selector.click();document.querySelector('#styleMenu [data-style=p]').click();
  assert.equal(body.lastElementChild.tagName,'P');
  assert.equal(window.getSelection().anchorNode,body.lastElementChild,'the caret stays in the restyled empty block');

  heading.innerHTML='<strong>Before after</strong>';
  caret(heading.firstChild.firstChild,6);
  key(body,'Enter');
  assert.equal(heading.textContent,'Before');
  assert.equal(heading.nextElementSibling.tagName,'H3');
  assert.equal(heading.nextElementSibling.textContent,' after','Return preserves text after the caret');

  body.innerHTML='<p>End of paragraph.</p>';
  const last=body.firstElementChild;caret(last.firstChild,last.firstChild.length);
  document.getElementById('menuButton').click();
  document.querySelector('[data-insert=sidenote]').click();
  const marker=last.querySelector('[data-note-id]');
  const tail=marker.nextSibling;
  assert.ok(marker && tail,'a caret target follows the end-of-paragraph marker');
  assert.equal(tail.nodeType,3,'the following text remains inside the Note editing host');
  assert.equal(tail.textContent,'\u200b');
  assert.equal(last.querySelector('[data-note-tail]'),null);
  body.focus();caret(tail,tail.length);
  tail.appendData(' Continuing here.');
  body.dispatchEvent(new window.Event('input',{bubbles:true}));
  await until(()=>document.getElementById('menuButton').classList.contains('local-ok'));
  const {key:recoveryKey}=await unlockCredential(encrypted,passphrase);
  const records=await recoveryAll(recoveryKey);
  const saved=records.find(record=>record.document.title==='A new note').document;
  assert.doesNotMatch(saved.blocks[0].html,/data-note-tail/);
  assert.match(saved.blocks[0].html,/Continuing here/);
  const rendered=editorBlockHTML(saved.blocks[0],saved);
  assert.doesNotMatch(rendered,/data-note-tail/,'reopened paragraphs use the Note editing host');
  saved.slug='a-new-note';
  const published=renderPublishedPage(saved);
  assert.match(published,/Continuing here/);
  assert.doesNotMatch(published,/data-note-tail|\u200b/,'the editor-only target is absent from the published note');
  caret(tail,tail.length);
  key(body,'Tab',{shiftKey:true});
  assert.equal(body.firstElementChild.tagName,'H3');
  const continued=body.firstElementChild.querySelector('[data-note-id]').nextSibling;
  caret(continued,continued.length);
  key(body,'Enter');
  assert.equal(body.firstElementChild.nextElementSibling.tagName,'P','Return splits the same Note editing host after a reference');
  assert.equal(body.firstElementChild.querySelector('[data-note-tail]'),null);
  // Add a margin note and another sidenote after the first reference.
  const addNote=type=>{
    const p=body.lastElementChild;caret(p,p.childNodes.length);
    document.getElementById('menuButton').click();document.querySelector(`[data-insert=${type}]`).click();
  };
  addNote('margin');addNote('sidenote');
  assert.deepEqual([...body.querySelectorAll('[data-note-id]')].map(el=>el.textContent),['1','⊕','2']);
  assert.deepEqual([...document.querySelectorAll('.rail-note-number')].map(el=>el.textContent),['1','2']);
  const rails=[...document.querySelectorAll('.rail-note')];
  assert.equal(rails[1].querySelector('.rail-note-number'),null,'margin notes are not numbered');
  rails[0].querySelector('button').click();
  assert.deepEqual([...body.querySelectorAll('[data-note-id]')].map(el=>el.textContent),['⊕','1']);
  assert.equal(document.querySelector('.rail-note-number').textContent,'1','rail numbers match after deleting an earlier sidenote');
  assert.equal(rails[2].querySelector('.note-text').getAttribute('aria-label'),'Sidenote 1');
  assert.equal(rails[2].querySelector('.note-text').textContent,'');
  assert.equal(body.querySelector(`[data-note-id="${rails[0].dataset.noteId}"]`),null,'a reference remains removable after restyling');
  assert.match(body.textContent,/Continuing here/,'removing a reference does not erase subsequent writing');
  await until(()=>document.getElementById('menuButton').classList.contains('local-ok'));
  dom.window.dispatchEvent(new dom.window.Event('pagehide'));
  dom.window.close();
});

test('floating controls, compact saved title, common shortcuts, and filename-based copies preserve earlier drafts',async()=>{
  const passphrase='a-third-long-passphrase-for-interface-tests';
  const {record:encrypted}=await createCredential('token-for-interface-tests',passphrase);
  files.set('editor-auth.json',{text:JSON.stringify(encrypted),sha:'interface-auth'});
  const dom=page('https://barasch.github.io/notes/writer.html');
  const commands=[];document.execCommand=command=>{commands.push(command);return true;};
  await import('../editor.js?interface');
  await until(()=>!document.getElementById('unlockView').hidden);
  document.getElementById('unlockPassphrase').value=passphrase;
  document.getElementById('unlockForm').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));
  await until(()=>!document.getElementById('dashboardView').hidden);
  document.getElementById('newDocument').click();document.querySelector('[data-new-kind=note]').click();

  const workspace=document.getElementById('workspace');
  const controls=workspace.querySelector('.floating-tools');
  assert.ok(controls);
  assert.equal(workspace.querySelector('.editor-toolbar .floating-tools'),null,'controls are independent of the sticky header');
  const title=document.getElementById('noteTitle'),subtitle=document.getElementById('noteSubtitle');
  assert.equal(title.tagName,'TEXTAREA');assert.equal(subtitle.tagName,'TEXTAREA','compose headings use wrapping fields');
  title.value='Original title';title.dispatchEvent(new window.Event('input',{bubbles:true}));
  subtitle.value='A compact subtitle';subtitle.dispatchEvent(new window.Event('input',{bubbles:true}));
  const editor=document.getElementById('editorBody');editor.innerHTML='<p>Formatted text</p>';
  const text=editor.querySelector('p').firstChild;
  const range=document.createRange();range.selectNodeContents(text);
  window.getSelection().removeAllRanges();window.getSelection().addRange(range);
  document.dispatchEvent(new window.Event('selectionchange'));
  const shortcut=(key,options={})=>editor.dispatchEvent(new window.KeyboardEvent('keydown',{key,bubbles:true,cancelable:true,metaKey:true,...options}));
  shortcut('b');shortcut('i');shortcut('u');
  assert.deepEqual(commands,['bold','italic','underline']);
  shortcut('k');assert.equal(document.getElementById('contentDialog').open,true);
  assert.equal(document.getElementById('deleteObject').hidden,true,'Remove only appears for an existing link');
  document.querySelector('#dialogFields [name=text]').value='Linked text';
  document.querySelector('#dialogFields [name=url]').value='first-note.html';
  document.getElementById('contentForm').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));
  const link=editor.querySelector('a');assert.equal(link.getAttribute('href'),'first-note.html');
  const linkRange=document.createRange();linkRange.selectNodeContents(link.firstChild);
  window.getSelection().removeAllRanges();window.getSelection().addRange(linkRange);
  document.dispatchEvent(new window.Event('selectionchange'));
  shortcut('k');assert.equal(document.querySelector('#dialogFields [name=url]').value,'first-note.html');
  assert.equal(document.getElementById('deleteObject').hidden,false);
  document.querySelector('#dialogFields [name=url]').value='revised-note.html';
  document.getElementById('contentForm').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));
  assert.equal(editor.querySelectorAll('a').length,1,'editing a link does not nest another link');
  assert.equal(link.getAttribute('href'),'revised-note.html');
  link.innerHTML='<em>Linked</em> <strong>text</strong>';
  const wholeLink=document.createRange();wholeLink.selectNode(link);
  window.getSelection().removeAllRanges();window.getSelection().addRange(wholeLink);
  document.dispatchEvent(new window.Event('selectionchange'));
  shortcut('k');assert.equal(document.querySelector('#dialogFields [name=url]').value,'revised-note.html');
  document.getElementById('deleteObject').click();
  assert.equal(document.getElementById('contentDialog').open,false);
  assert.equal(editor.querySelector('a'),null);
  assert.equal(editor.querySelector('em').textContent,'Linked');
  assert.equal(editor.querySelector('strong').textContent,'text');
  assert.equal(document.getElementById('openFormatMenu').nextElementSibling.dataset.command,'clear-formatting');
  assert.equal(document.querySelector('#formatMenu [data-command=clear-formatting]'),null);
  document.getElementById('menuButton').click();
  document.querySelector('[data-command=clear-formatting]').click();
  assert.equal(commands.at(-1),'removeFormat');
  assert.equal(document.getElementById('commandMenu').hidden,true);

  assert.equal(shortcut('z'),true,'undo is left to the browser editing history');
  assert.equal(shortcut('Z',{shiftKey:true}),true,'redo is left to the browser editing history');

  const titleRect=title.getBoundingClientRect,toolbar=workspace.querySelector('.editor-toolbar');
  title.getBoundingClientRect=()=>({bottom:0});toolbar.getBoundingClientRect=()=>({bottom:61});
  window.dispatchEvent(new window.Event('scroll'));
  await new Promise(resolve=>requestAnimationFrame(resolve));
  assert.equal(document.getElementById('collapsedNote').hidden,false,'the title collapses into the sticky header before the first remote save');

  assert.equal(document.dispatchEvent(new window.KeyboardEvent('keydown',{key:'s',bubbles:true,cancelable:true,metaKey:true})),false,'Command-S is captured by the editor');
  await until(()=>document.getElementById('remoteStamp').textContent.startsWith('Draft saved to GitHub:'));
  window.dispatchEvent(new window.Event('scroll'));
  await new Promise(resolve=>requestAnimationFrame(resolve));
  assert.equal(document.getElementById('collapsedNote').hidden,false);
  assert.equal(document.getElementById('collapsedTitle').textContent,'Original title');
  assert.equal(document.getElementById('collapsedSubtitle').textContent,'A compact subtitle');
  const original=files.get('drafts/notes/original-title.json').text;
  const originalId=JSON.parse(original).id;

  document.getElementById('menuButton').click();
  document.querySelector('[data-command=save-as]').click();
  await until(()=>document.querySelector('#dialogFields [name=slug]'));
  const newFilename=document.querySelector('#dialogFields [name=slug]');newFilename.value='working-file';
  document.getElementById('contentForm').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));
  await until(()=>!document.getElementById('workspace').hidden && location.search.includes('working-file'));
  assert.equal(files.get('drafts/notes/original-title.json').text,original,'Save as leaves the source draft byte-for-byte intact');
  const copy=JSON.parse(files.get('drafts/notes/working-file.json').text);
  assert.notEqual(copy.id,originalId,'the copy has an independent note identity');
  assert.equal(copy.title,'Original title','Save as changes the filename, not the displayed title');
  assert.equal(copy.publicationDate,'');
  assert.ok(Number(copy.createdAt),'the copy records its creation time');
  assert.equal(document.querySelector('.draft-row .save-as'),null,'Save as belongs to the editor, not the drafts list');

  title.value='Independent copy';title.dispatchEvent(new window.Event('input',{bubbles:true}));
  document.dispatchEvent(new window.KeyboardEvent('keydown',{key:'s',bubbles:true,cancelable:true,metaKey:true}));
  await until(()=>files.has('drafts/notes/independent-copy.json'));
  assert.equal(JSON.parse(files.get('drafts/notes/working-file.json').text).title,'Original title','a title change leaves the preceding draft alone');
  const renamed=JSON.parse(files.get('drafts/notes/independent-copy.json').text);
  assert.notEqual(renamed.id,copy.id,'a title change creates an independent draft');

  title.value='Original title';title.dispatchEvent(new window.Event('input',{bubbles:true}));
  document.dispatchEvent(new window.KeyboardEvent('keydown',{key:'s',bubbles:true,cancelable:true,metaKey:true}));
  await until(()=>files.has('drafts/notes/original-title-2.json'));
  const numbered=JSON.parse(files.get('drafts/notes/original-title-2.json').text);
  assert.equal(numbered.title,'Original title','matching titles are allowed and receive a numbered filename');
  document.getElementById('menuButton').click();document.querySelector('[data-command=drafts]').click();
  await until(()=>!document.getElementById('dashboardView').hidden);
  const copyRow=[...document.querySelectorAll('.draft-row')].find(row=>row.querySelector('.draft-filename')?.textContent.includes('original-title-2'));
  assert.ok(copyRow.querySelector('.draft-created').textContent.startsWith('Created '));
  assert.ok(copyRow.querySelector('.draft-saved').textContent.startsWith('Last saved '));
  copyRow.querySelector('.delete-draft').click();
  assert.equal(document.getElementById('contentDialog').open,true);
  assert.match(document.getElementById('dialogFields').textContent,/cannot be undone/i);
  document.getElementById('contentForm').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));
  await until(()=>!files.has('drafts/notes/original-title-2.json'));
  await until(()=>![...document.querySelectorAll('.draft-filename')].some(element=>element.textContent.includes('original-title-2')));
  const {key:deletionKey}=await unlockCredential(encrypted,passphrase);
  assert.equal((await recoveryAll(deletionKey)).some(record=>record.document.id===numbered.id),false,'permanent delete also removes local recovery');
  title.getBoundingClientRect=titleRect;
  dom.window.close();
});

test('external images have directly editable rich captions and side captions stack on mobile',async()=>{
  const passphrase='a-fourth-long-passphrase-for-image-tests';
  const {record:encrypted}=await createCredential('token-for-image-tests',passphrase);
  files.set('editor-auth.json',{text:JSON.stringify(encrypted),sha:'image-auth'});
  const dom=page('https://barasch.github.io/notes/writer.html');
  const commands=[];document.execCommand=command=>{commands.push(command);return true;};
  await import('../editor.js?images');
  await until(()=>!document.getElementById('unlockView').hidden);
  document.getElementById('unlockPassphrase').value=passphrase;
  document.getElementById('unlockForm').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));
  await until(()=>!document.getElementById('dashboardView').hidden);
  document.getElementById('newDocument').click();document.querySelector('[data-new-kind=note]').click();
  document.getElementById('noteTitle').value='Image note';
  document.getElementById('noteTitle').dispatchEvent(new window.Event('input',{bubbles:true}));

  const body=document.getElementById('editorBody'),block=body.firstElementChild;
  const range=document.createRange();range.selectNodeContents(block);range.collapse(true);
  window.getSelection().removeAllRanges();window.getSelection().addRange(range);
  document.dispatchEvent(new window.Event('selectionchange'));
  document.getElementById('menuButton').click();document.querySelector('[data-insert=image]').click();
  assert.ok(document.querySelector('#dialogFields [name=file]'));
  document.querySelector('#dialogFields [name=externalUrl]').value='https://images.example.org/photo.jpg';
  document.querySelector('#dialogFields [name=alt]').value='A documentary photograph';
  document.querySelector('#dialogFields [name=captionPlacement][value=side]').checked=true;
  document.getElementById('contentForm').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));

  const figure=body.querySelector('figure.image-object'),caption=figure.querySelector('figcaption');
  assert.ok(figure.classList.contains('caption-side'));
  assert.equal(figure.querySelector('img').src,'https://images.example.org/photo.jpg');
  assert.equal(caption.getAttribute('contenteditable'),'true');
  caption.innerHTML='A <em>documentary</em> image with <a href="https://example.org/source">source</a>.';
  caption.dispatchEvent(new window.Event('input',{bubbles:true}));
  const captionRange=document.createRange();captionRange.selectNodeContents(caption.querySelector('em'));
  window.getSelection().removeAllRanges();window.getSelection().addRange(captionRange);
  document.dispatchEvent(new window.Event('selectionchange'));
  caption.dispatchEvent(new window.KeyboardEvent('keydown',{key:'i',metaKey:true,bubbles:true,cancelable:true}));
  assert.deepEqual(commands,['italic'],'Command-I applies to a caption selection');
  caption.dispatchEvent(new window.KeyboardEvent('keydown',{key:'k',metaKey:true,bubbles:true,cancelable:true}));
  assert.equal(document.querySelector('#dialogFields [name=url]').value,'','Command-K opens link editing from the caption selection');
  document.querySelector('#dialogFields [name=text]').value='documentary';
  document.querySelector('#dialogFields [name=url]').value='https://example.org/documentary';
  document.getElementById('contentForm').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));
  assert.equal(caption.querySelector('a').getAttribute('href'),'https://example.org/documentary','a link can be inserted directly into a caption');
  caption.innerHTML='A <em>documentary</em> image with <a href="https://example.org/source">source</a>.';
  caption.dispatchEvent(new window.Event('input',{bubbles:true}));

  figure.querySelector('img').click();
  assert.equal(document.querySelector('#dialogFields [name=caption]'),null,'caption text is not trapped in the image dialog');
  assert.equal(document.querySelector('#dialogFields [name=captionPlacement][value=side]').checked,true);
  document.getElementById('cancelDialog').click();
  await until(()=>document.getElementById('menuButton').classList.contains('local-ok'));
  const {key}=await unlockCredential(encrypted,passphrase);
  const recovered=(await recoveryAll(key)).find(record=>record.document.title==='Image note').document;
  const image=Object.values(recovered.objects).find(object=>object.type==='image');
  assert.equal(image.external,true);
  assert.match(image.captionHTML,/<em>documentary<\/em>/);
  assert.match(renderPublishedPage({...recovered,slug:'image-note'}),/figure class="caption-side"[\s\S]*<figcaption>A <em>documentary<\/em> image with <a href="https:\/\/example.org\/source">source<\/a>\.<\/figcaption>/);
  assert.match(tufteCSS,/@media \(max-width: 1050px\)[\s\S]*figure\.caption-side \{[\s\S]*display: block;/);
  assert.match(editorCSS,/\.toast \{[^}]*top: calc\(61px \+ \.75rem\);[^}]*left: 50%;[^}]*translateX\(-50%\)/);
  dom.window.close();
});

test('New Script uses private script storage and exposes screenplay controls without Note publication',async()=>{
  const passphrase='a-fifth-long-passphrase-for-script-tests';
  const {record:encrypted}=await createCredential('token-for-script-tests',passphrase);
  files.set('editor-auth.json',{text:JSON.stringify(encrypted),sha:'script-auth'});
  const requestStart=apiRequests.length;
  const dom=page('https://barasch.github.io/notes/writer.html');
  await import('../editor.js?scripts');
  await until(()=>!document.getElementById('unlockView').hidden);
  document.getElementById('unlockPassphrase').value=passphrase;
  document.getElementById('unlockForm').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));
  await until(()=>!document.getElementById('dashboardView').hidden);

  document.getElementById('newDocument').click();
  assert.equal(document.getElementById('newDocumentMenu').hidden,false);
  document.querySelector('[data-new-kind=script]').click();
  assert.equal(document.getElementById('scriptEditor').hidden,false);
  assert.equal(document.getElementById('editorBody').hidden,true);
  assert.equal(document.getElementById('subtitleField').hidden,true);
  assert.equal(document.getElementById('menuPublish').hidden,true);
  assert.equal(document.getElementById('openExportMenu').hidden,false);
  assert.ok(document.getElementById('scriptEditor').classList.contains('script-page-view'));
  assert.equal(document.querySelector('[data-script-view=page]').classList.contains('selected'),true);
  assert.equal(document.querySelector('[data-script-view=pageless]').classList.contains('selected'),false);
  assert.deepEqual([...document.querySelectorAll('button[data-theme]')].map(button=>button.getAttribute('aria-label')),['Dark','Light','System']);
  assert.ok([...document.querySelectorAll('button[data-theme]')].every(button=>button.querySelector('svg')&&button.title===button.getAttribute('aria-label')&&!button.textContent.trim()));
  assert.deepEqual([...document.querySelectorAll('[data-script-view]')].map(button=>button.textContent),['Page view','Single Page','Pageless']);
  assert.deepEqual([...document.querySelectorAll('#styleMenu [data-style]')].map(option=>option.dataset.style),['act','scene','action','character','parenthetical','dialogue','transition']);

  document.getElementById('menuButton').click();document.querySelector('[data-script-view=pageless]').click();
  assert.ok(document.getElementById('scriptEditor').classList.contains('script-pageless-view'));
  assert.equal(document.querySelector('[data-script-view=pageless]').classList.contains('selected'),true);
  document.querySelector('[data-script-view=page]').click();
  assert.ok(document.getElementById('scriptEditor').classList.contains('script-page-view'));
  document.getElementById('menuButton').click();

  const title=document.getElementById('noteTitle');title.value='Test script';title.dispatchEvent(new window.Event('input',{bubbles:true}));
  title.getBoundingClientRect=()=>({bottom:0});
  document.querySelector('#workspace .editor-toolbar').getBoundingClientRect=()=>({bottom:61});
  window.dispatchEvent(new window.Event('scroll'));await new Promise(resolve=>requestAnimationFrame(resolve));
  assert.equal(document.getElementById('collapsedNote').hidden,false);
  assert.equal(document.getElementById('collapsedTitle').textContent,'Test script');

  let fullscreenElement=null;
  Object.defineProperty(document,'fullscreenElement',{configurable:true,get:()=>fullscreenElement});
  document.documentElement.requestFullscreen=async()=>{fullscreenElement=document.documentElement;};
  document.exitFullscreen=async()=>{fullscreenElement=null;document.dispatchEvent(new window.Event('fullscreenchange'));};
  document.getElementById('menuButton').click();document.getElementById('menuFocus').click();
  assert.equal(document.body.classList.contains('focus-mode'),true);
  assert.equal(document.getElementById('menuFocus').textContent,'Exit focus');
  assert.equal(document.getElementById('menuScenes').textContent,'Show scene list');
  document.getElementById('menuButton').click();document.getElementById('menuScenes').click();
  await new Promise(resolve=>setTimeout(resolve,0));
  assert.equal(document.body.classList.contains('focus-mode'),false);
  assert.equal(document.getElementById('menuFocus').textContent,'Focus');
  assert.equal(document.getElementById('sceneRail').hidden,false);
  assert.equal(document.getElementById('menuScenes').textContent,'Hide scene list');

  const field=()=>document.querySelector('#scriptEditor [data-script-editable]');
  const selectEnd=element=>{
    const range=document.createRange();range.selectNodeContents(element);range.collapse(false);
    element.focus();window.getSelection().removeAllRanges();window.getSelection().addRange(range);
  };
  const typeScript=(element,text)=>{element.textContent=text;selectEnd(element);element.dispatchEvent(new window.Event('input',{bubbles:true}));};
  typeScript(field(),'INT. ROOM - DAY');
  field().dispatchEvent(new window.KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));
  const last=()=>[...document.querySelectorAll('#scriptEditor [data-script-editable]')].at(-1);
  typeScript(last(),'John enters.');
  last().dispatchEvent(new window.KeyboardEvent('keydown',{key:'Tab',bubbles:true,cancelable:true}));
  typeScript(last(),'JOHN');
  last().dispatchEvent(new window.KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));
  typeScript(last(),'Hello.');

  document.dispatchEvent(new window.KeyboardEvent('keydown',{key:'s',metaKey:true,bubbles:true,cancelable:true}));
  await until(()=>files.has('drafts/scripts/test-script.json'));
  const saved=JSON.parse(files.get('drafts/scripts/test-script.json').text);
  assert.equal(saved.kind,'script');assert.deepEqual(saved.blocks.map(block=>block.type),['scene','character','dialogue']);
  assert.equal(files.has('drafts/notes/test-script.json'),false);
  const scriptRequests=apiRequests.slice(requestStart);
  assert.ok(scriptRequests.some(request=>request.repository==='writer-private'&&request.method==='PUT'&&request.path==='/contents/drafts/scripts/test-script.json'));
  assert.equal(scriptRequests.some(request=>request.repository==='writer-private'&&request.path.startsWith('/contents/diagnostics/')),false);
  assert.equal(scriptRequests.some(request=>request.repository==='notes'&&request.path.startsWith('/contents/drafts/')),false);
  assert.match(location.search,/kind=script/);

  document.getElementById('menuButton').click();document.getElementById('openExportMenu').click();
  assert.equal(document.getElementById('exportMenu').hidden,false);
  assert.deepEqual([...document.querySelectorAll('#exportMenu [data-export]')].map(button=>button.dataset.export),['fountain','pdf']);
  assert.doesNotMatch(editorCSS,/selected::before/);
  assert.match(editorCSS,/\.appearance-options button\.selected \{[^}]*background:[^}]*color:/);
  assert.match(editorCSS,/\.theme-options \{[^}]*repeat\(3,[^}]*\}/);
  assert.match(editorCSS,/\.view-options \{[^}]*repeat\(3,[^}]*\}/);
  assert.match(editorCSS,/\.editor-app\.focus-mode \.floating-tools:hover \.style-menu-holder[^}]*opacity: 1/);
  assert.match(editorCSS,/\.style-menu \{[^}]*position: absolute;[^}]*bottom: calc\(100% \+ 10px\)/);
  assert.match(editorCSS,/\.editor-app\.focus-mode \.edit-title[^}]*display: none/);
  assert.match(editorCSS,/\.editor-app\.focus-mode\.script-document \.script-editor[^}]*margin-right: auto;[^}]*margin-left: auto/);
  assert.match(editorCSS,/\.script-scene \{[^}]*font-weight: bold/);
  assert.match(editorCSS,/\.script-page \.script-scene \{[^}]*font-weight: bold/);
  assert.match(editorCSS,/\.script-pageless-view\.script-focus-mode \.script-block \{[^}]*opacity: \.15/);
  assert.match(editorCSS,/\.script-page-frame \{[^}]*position: relative;[^}]*width: 612pt;[^}]*height: 792pt/);
  assert.match(editorCSS,/@media \(max-width: 760px\)[\s\S]*\.script-editor \{[^}]*overflow-x: hidden/);
  assert.match(editorCSS,/@media \(max-width: 760px\)[\s\S]*\.script-continuous \{[^}]*width: 100%;[^}]*font-size: 16px/);
  assert.match(editorCSS,/\.gate input \{ font-size: 16px; \}/);
  assert.match(editorCSS,/\.command-menu button\[hidden\][^}]*display: none/);
  document.getElementById('workspaceWordmark').click();
  await until(()=>!document.getElementById('dashboardView').hidden);
  assert.equal(document.getElementById('unlockView').hidden,true);
  assert.equal(location.search,'');
  await new Promise(resolve=>setTimeout(resolve,150));
  dom.window.close();
});

test('equations and self-contained visualizations are editable and saved as source',async()=>{
  const passphrase='long-example-passphrase-for-equation-tests';
  const {record:encrypted}=await createCredential('token-for-equation-tests',passphrase);
  files.set('editor-auth.json',{text:JSON.stringify(encrypted),sha:'equation-auth'});
  const dom=page('https://barasch.github.io/notes/writer.html');
  await import('../editor.js?equation-visualization');
  await until(()=>!document.getElementById('unlockView').hidden);
  document.getElementById('unlockPassphrase').value=passphrase;
  document.getElementById('unlockForm').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));
  await until(()=>!document.getElementById('dashboardView').hidden);
  document.getElementById('newDocument').click();document.querySelector('[data-new-kind=note]').click();
  const editor=document.getElementById('editorBody'),title=document.getElementById('noteTitle');
  title.value='Equation visualization test';title.dispatchEvent(new window.Event('input',{bubbles:true}));
  const text=String.raw`\[\frac{1}{2}(50\%)+\frac{1}{2}(-40\%)=+5\%\]`;
  editor.innerHTML='<p></p>';editor.firstElementChild.textContent=text;
  const end=element=>{
    const range=document.createRange();range.selectNodeContents(element);range.collapse(false);
    window.getSelection().removeAllRanges();window.getSelection().addRange(range);
    document.dispatchEvent(new window.Event('selectionchange'));
  };
  end(editor.firstElementChild.firstChild);
  editor.dispatchEvent(new window.InputEvent('input',{bubbles:true,inputType:'insertText',data:']'}));
  assert.equal(editor.querySelectorAll('mfrac').length,2);
  assert.equal(editor.querySelector('.equation-display').dataset.mathSource,text.slice(2,-2));
  const insert=type=>{document.getElementById('menuButton').click();document.querySelector(`[data-insert=${type}]`).click();};
  insert('equation');
  assert.equal(document.getElementById('equationDialog').open,true);
  document.querySelector('[name=equation-placement][value=inline]').checked=true;
  document.getElementById('equationSource').value='x^2';
  document.getElementById('equationSource').dispatchEvent(new window.Event('input',{bubbles:true}));
  assert.equal(document.querySelectorAll('#equationPreview msup').length,1);
  document.getElementById('equationForm').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));
  assert.equal(editor.querySelector('.equation-inline').dataset.mathSource,'x^2');
  editor.querySelector('.equation-inline').click();
  assert.equal(document.getElementById('equationSource').value,'x^2');
  document.getElementById('equationSource').value='x_1';
  document.getElementById('equationForm').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));
  assert.equal(editor.querySelector('.equation-inline').dataset.mathSource,'x_1');
  insert('embed');
  const mode=document.querySelector('[name=embedMode][value=html]');mode.checked=true;mode.dispatchEvent(new window.Event('change',{bubbles:true}));
  const code='<button id="test">Click</button><script>document.getElementById("test").onclick=()=>{};</script>';
  document.querySelector('[name=code]').value=code;
  document.querySelector('[name=embedCaption]').value='A test chart';
  [...document.querySelectorAll('#dialogFields button')].find(el=>el.textContent==='Preview').click();
  assert.equal(document.querySelector('.visualization-preview iframe').getAttribute('sandbox'),'allow-scripts');
  document.getElementById('contentForm').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));
  const host=editor.querySelector('.visualization-host');assert.equal(host.dataset.visualizationCode,code);
  assert.equal(host.querySelector('iframe').getAttribute('sandbox'),'allow-scripts');
  assert.equal(editor.querySelector('script'),null);
  editor.querySelector('.visualization-edit').click();
  assert.equal(document.querySelector('[name=code]').value,code);
  document.getElementById('cancelDialog').click();
  document.dispatchEvent(new window.KeyboardEvent('keydown',{key:'s',metaKey:true,bubbles:true,cancelable:true}));
  await until(()=>files.has('drafts/notes/equation-visualization-test.json'));
  const draft=JSON.parse(files.get('drafts/notes/equation-visualization-test.json').text);
  assert.equal(draft.version,3);
  assert.match(draft.blocks[0].html,/data-math-source=/);
  assert.doesNotMatch(draft.blocks[0].html,/<math xmlns/);
  assert.equal(Object.values(draft.objects).find(o=>o.provider==='html').code,code);
  await until(()=>!document.getElementById('menuSaveDraft').disabled);
  await until(()=>document.getElementById('remoteStamp').textContent.startsWith('Draft saved to GitHub:'));
  await until(()=>document.getElementById('menuButton').classList.contains('local-ok'));
  dom.window.dispatchEvent(new dom.window.Event('pagehide'));dom.window.close();
});
