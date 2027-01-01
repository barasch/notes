import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {indexedDB} from 'fake-indexeddb';
import {
  GitHub, slugify, newNote, renderPublishedPage, updateIndex, createCredential,
  unlockCredential, recoveryPut, recoveryAll, utf8Base64, cleanInline,
  smartQuote, smartApostrophePrefix, normalizeEmbedCode, sameDraftContent, editorBlockHTML,
} from '../editor-core.js';

const dom=new JSDOM('<!doctype html><html><body></body></html>',{url:'https://barasch.github.io/notes/writer.html'});
globalThis.document=dom.window.document;
globalThis.DOMParser=dom.window.DOMParser;
globalThis.indexedDB=indexedDB;

test('smart quotation marks follow prose context',()=>{
  assert.equal(smartQuote('"','',''),'“');
  assert.equal(smartQuote('"','He said ','No'),'“');
  assert.equal(smartQuote('"','He said “No.',''),'”');
  assert.equal(smartQuote('"','He stopped—',''),'“');
  assert.equal(smartQuote('"','“He stopped—',''),'”');
  assert.equal(smartQuote("'",'can','t'),'’');
  assert.equal(smartQuote("'",'the ','90s'),'’');
  assert.equal(smartQuote("'",'“He said, ',''),'‘');
  assert.equal(smartApostrophePrefix('In the ‘90s'),'In the ’90s');
  assert.equal(smartApostrophePrefix('“‘Tis'),'“’Tis');
  assert.equal(smartApostrophePrefix('A ‘quotation'),'A ‘quotation');
});

test('slug and generated article preserve note anchors and reject pasted scripts',()=>{
  assert.equal(slugify('Memory & Identity: Notes'), 'memory-identity-notes');
  const note=newNote(); note.slug='memory-identity';note.title='Memory & Identity';
  note.subtitle='An example';note.publicationDate='2026-09-13';
  note.notes['a1']={type:'sidenote',html:'Source: <a href="https://example.org/paper">paper</a>'};
  note.notes['b2']={type:'margin',html:'Context'};
  note.blocks=[{type:'p',html:'Claim<span class="editor-reference" data-note-id="a1"></span> and another<span data-note-id="b2"></span>. <script>alert(1)</script><a href="javascript:alert(1)">bad link</a>'}];
  const page=renderPublishedPage(note);
  assert.match(page,/label for="sn-a1" class="margin-toggle sidenote-number"/);
  assert.match(page,/input type="checkbox" id="sn-a1" class="margin-toggle"/);
  assert.match(page,/span class="sidenote" data-note-number="1">Source: <a href="https:\/\/example.org\/paper">paper<\/a>/);
  assert.match(page,/label for="mn-b2" class="margin-toggle"/);
  assert.doesNotMatch(page,/<script|href="javascript:/);
  assert.match(page,/&amp; Identity/);
  assert.equal(cleanInline('<img src=x onerror=alert(1)>Safe',{}),'Safe');
  assert.equal(cleanInline('First<div>Second</div><div>Third</div>',{}),'First<br>Second<br>Third');
  assert.equal(cleanInline('<u>Underlined</u>',{}),'<u>Underlined</u>');
});

test('older Note drafts unwrap text after a sidenote into the paragraph',()=>{
  const note=newNote();note.title='A note';note.slug='a-note';
  note.notes.n1={type:'sidenote',html:'Source'};
  note.blocks=[{type:'p',html:'Before<span data-note-id="n1">·</span><span class="editor-note-tail" data-note-tail="true" contenteditable="true">&#8203; after <em>emphasis</em></span>'}];
  const html=editorBlockHTML(note.blocks[0],note);
  assert.match(html,/Before<span class="editor-reference"[^>]*>·<\/span>\u200b after <em>emphasis<\/em>/);
  assert.doesNotMatch(html,/data-note-tail|editor-note-tail/);
  assert.doesNotMatch(renderPublishedPage(note),/data-note-tail|\u200b/);
});

test('tables, images, and index entries publish as semantic HTML without duplicate links',()=>{
  const note=newNote();note.slug='numbers';note.title='Numbers';note.publicationDate='2026-09-13';
  note.objects.t1={type:'table',caption:'Annual figures',tsv:'Year\tTotal\n2024\t1,200\n2025\t2,500',fullwidth:true};
  note.objects.i1={type:'image',data:'data:image/png;base64,aGVsbG8=',alt:'A chart',captionHTML:'Figure <em>one</em> with <a href="https://example.org/source">source</a>.',captionPlacement:'side',fullwidth:false};
  note.objects.i2={type:'image',data:'https://images.example.org/chart.jpg',external:true,alt:'External chart',captionHTML:'External figure',captionPlacement:'below',fullwidth:true};
  note.blocks=[{type:'object',id:'t1'},{type:'object',id:'i1'},{type:'object',id:'i2'}];
  const page=renderPublishedPage(note);
  assert.match(page,/<th scope="col">Year<\/th>/);
  assert.match(page,/<caption>Annual figures<\/caption>/);
  assert.match(page,/<td class="numeric">2,500<\/td>/);
  assert.match(page,/src="img\/numbers\/i1.png" alt="A chart"/);
  assert.match(page,/class="caption-side"/);
  assert.match(page,/Figure <em>one<\/em> with <a href="https:\/\/example.org\/source">source<\/a>\./);
  assert.match(page,/class="fullwidth caption-below"/);
  assert.match(page,/src="https:\/\/images.example.org\/chart.jpg" alt="External chart"/);
  assert.throws(()=>renderPublishedPage({...note,objects:{t1:{type:'table',tsv:'A\n'+Array.from({length:1001},()=>1).join('\n')}}}),/1,000 data rows/);
  const template='<!doctype html><html><body><ul class="notes-list"></ul></body></html>';
  const once=updateIndex(template,note),twice=updateIndex(once,note);
  assert.equal((twice.match(/data-note-slug="numbers"/g)||[]).length,1);
  assert.match(twice,/href="numbers.html"/);
});

test('pull-quote sources and supported embeds publish safely',()=>{
  const xCode='<blockquote class="twitter-tweet"><p lang="en" dir="ltr" onclick="alert(1)">A quoted <strong>post</strong>.</p>&mdash; Writer <a href="https://x.com/example/status/1">October 4, 2026</a></blockquote><script async src="https://platform.x.com/widgets.js" charset="utf-8"></script>';
  const xEmbed=normalizeEmbedCode(xCode);
  assert.equal(xEmbed.provider,'x');
  assert.doesNotMatch(xEmbed.html,/script|onclick/);
  const iframe=normalizeEmbedCode('<iframe src="https://player.example.org/video/1" title="A video" width="1600" height="900" allow="fullscreen" allowfullscreen></iframe>',{fullwidth:true});
  assert.equal(iframe.provider,'iframe');assert.equal(iframe.aspectRatio,1600/900);assert.equal(iframe.fullwidth,true);
  assert.throws(()=>normalizeEmbedCode('<script src="https://unknown.example/widget.js"></script>'),/not supported/);
  assert.throws(()=>normalizeEmbedCode('<iframe src="http://example.org/video"></iframe>'),/HTTPS/);

  const note=newNote();note.slug='sources';note.title='Sources';
  note.objects.quote={type:'quote',text:'First line\nSecond line\n\nSecond stanza & <safe>',source:'Original source',sourceUrl:'https://example.org/source'};
  note.objects.x=xEmbed;note.objects.video=iframe;
  note.blocks=[{type:'object',id:'quote'},{type:'object',id:'x'},{type:'object',id:'video'}];
  assert.match(editorBlockHTML(note.blocks[0],note),/<p>First line<br>Second line<br><br>Second stanza &amp; &lt;safe&gt;<\/p>/);
  const page=renderPublishedPage(note);
  assert.match(page,/<blockquote class="pullquote"><p>First line<br>Second line<br><br>Second stanza &amp; &lt;safe&gt;<\/p>/);
  assert.match(page,/<cite><a href="https:\/\/example\.org\/source">Original source<\/a><\/cite>/);
  assert.equal((page.match(/platform\.x\.com\/widgets\.js/g)||[]).length,1,'the X widget script is loaded once');
  assert.doesNotMatch(page,/onclick/);
  assert.match(page,/<iframe src="https:\/\/player\.example\.org\/video\/1"[^>]*allowfullscreen>/);
  assert.match(page,/href="index\.html">Notes<\/a>/);
  assert.doesNotMatch(page,/href="writer\.html">Writer<\/a>/);
});

test('draft comparison ignores save metadata but detects authored changes',()=>{
  const remote=newNote();remote.slug='comparison';remote.title='A note';remote.remoteSha='sha-2';remote.updatedAt=20;
  const local=structuredClone(remote);local.remoteSha='sha-1';local.updatedAt=30;local.remoteSavedAt='later';
  assert.equal(sameDraftContent(local,remote),true);
  local.blocks=[{type:'p',html:'A browser-only edit.'}];
  assert.equal(sameDraftContent(local,remote),false);
});

test('credential and local recovery are encrypted with the passphrase',async()=>{
  const {record,key}=await createCredential('github-token-example','six-words-is-only-an-example-passphrase');
  assert.doesNotMatch(JSON.stringify(record),/github-token-example|six-words/);
  const unlocked=await unlockCredential(record,'six-words-is-only-an-example-passphrase');
  assert.equal(unlocked.token,'github-token-example');
  await assert.rejects(unlockCredential(record,'incorrect-password'),/Incorrect passphrase/);
  const doc=newNote();doc.title='A local paragraph';
  await recoveryPut(doc.id,doc,key);
  const records=await recoveryAll(unlocked.key);
  assert.equal(records.find(r=>r.id===doc.id).document.title,'A local paragraph');
  assert.equal((await recoveryAll(await createCredential('other','another-long-example-passphrase').then(x=>x.key))).length,0);
});

test('GitHub draft save uses the selected branch and rejects an intervening change',async()=>{
  class Fake extends GitHub {
    constructor() {super('test');this.files=new Map();this.writes=0;}
    async file(path) {return this.files.get(path)||null;}
    async writeFile(path,text,branch,sha) {
      assert.equal(branch,'main');
      assert.equal(sha,this.files.get(path)?.sha);
      this.writes++;this.files.set(path,{sha:`sha-${this.writes}`,text});
      return {content:{sha:`sha-${this.writes}`},commit:{author:{date:'2026-09-13T12:00:00Z'}}};
    }
  }
  const fake=new Fake(),doc=newNote();doc.slug='example';
  await fake.saveDraft(doc);
  assert.equal(fake.writes,1);assert.equal(doc.remoteSha,'sha-1');
  assert.match(fake.files.get('drafts/notes/example.json').text,/"slug": "example"/);
  fake.files.set('drafts/notes/example.json',{sha:'another-device',text:'{}'});
  await assert.rejects(fake.saveDraft(doc),/changed elsewhere/);
  assert.equal(fake.writes,1);
  assert.equal(utf8Base64('é'),'w6k=');
});

test('publication writes the article, index, and images in one fast-forward commit',async()=>{
  class Fake extends GitHub {
    constructor() {super('test');this.writes=[];this.publicPage=null;}
    async file(path) {
      if(path==='index.html') return {text:'<!doctype html><html><body><ul class="notes-list"></ul></body></html>'};
      if(path==='numbers.html') return this.publicPage;
      throw new Error(`Unexpected file: ${path}`);
    }
    async ref() {return {object:{sha:'main-sha'}};}
    async request(path,options={}) {
      this.writes.push({path,...options});
      if(path==='/git/commits/main-sha') return {tree:{sha:'base-tree'}};
      if(path==='/git/blobs') return {sha:'image-blob'};
      if(path==='/git/trees') return {sha:'next-tree'};
      if(path==='/git/commits') return {sha:'next-commit'};
      if(path==='/git/refs/heads/main') return {};
      throw new Error(`Unexpected request: ${path}`);
    }
  }
  const fake=new Fake(),doc=newNote();doc.slug='numbers';doc.title='Numbers';doc.publicationDate='2026-09-13';
  doc.objects.img={type:'image',data:'data:image/png;base64,aGVsbG8=',alt:'Chart'};
  doc.objects.remote={type:'image',data:'https://images.example.org/remote.png',external:true,alt:'Remote'};
  doc.blocks=[{type:'p',html:'A new article.'},{type:'object',id:'img'},{type:'object',id:'remote'}];
  await fake.publish(doc);
  const tree=fake.writes.find(write=>write.path==='/git/trees');
  assert.equal(tree.body.base_tree,'base-tree');
  assert.deepEqual(tree.body.tree.map(entry=>entry.path),['numbers.html','index.html',`img/numbers/img.png`]);
  assert.match(tree.body.tree[0].content,new RegExp(`notes-editor-id" content="${doc.id}`));
  assert.match(tree.body.tree[1].content,/href="numbers.html"/);
  assert.equal(tree.body.tree[2].sha,'image-blob');
  assert.equal(tree.body.tree.length,3,'external images remain external and are not uploaded as blobs');
  const commit=fake.writes.find(write=>write.path==='/git/commits');
  assert.deepEqual(commit.body.parents,['main-sha']);
  const update=fake.writes.find(write=>write.path==='/git/refs/heads/main');
  assert.equal(update.body.force,false);
  fake.publicPage={text:'<!doctype html><html><head><title>Handwritten page</title></head></html>'};
  const priorWrites=fake.writes.length;
  await assert.rejects(fake.publish(doc),/belongs to another note/);
  assert.equal(fake.writes.length,priorWrites);
  fake.publicPage={text:renderPublishedPage(doc)};
  await fake.publish(doc);
});

test('large draft JSON is read from the Git blob when GitHub omits inline contents',async()=>{
  class Fake extends GitHub {
    async request(path) {
      if(path.includes('/contents/')) return {sha:'large-sha',content:'',encoding:'none'};
      if(path==='/git/blobs/large-sha') return {content:utf8Base64('{"title":"Large draft"}')};
      throw new Error(`Unexpected request: ${path}`);
    }
  }
  assert.equal((await new Fake('test').file('drafts/large.json','drafts')).text,'{"title":"Large draft"}');
});

test('verse passages preserve authored lines, arbitrary translation alignment, notes and formatting through publication',async()=>{
  const {newVerse,blocksFromEditor,renumberVerse,validateDocument}=await import('../editor-core.js');
  const note=newNote();note.title='Verse';note.slug='verse';note.version=2;
  note.notes.ref={type:'sidenote',html:'<em>Source</em>'};
  note.notes.prose={type:'sidenote',html:'A prose source'};
  const block=newVerse('parallel');block.start=4;block.interval=5;
  block.groups=[{source:['<font face="writer-smallcaps">A Line</font>','<em>δεύτερος</em><span data-note-id="ref"></span>',''],translation:['Un','Deux','Trois']},{source:['שלישי<sup>2</sup>'],translation:['Third<sub>x</sub>']}];
  note.blocks=[{type:'p',html:'Claim<span data-note-id="prose"></span>'},block];
  const body=document.createElement('div');body.innerHTML=note.blocks.map(b=>editorBlockHTML(b,note)).join('');
  assert.equal(body.querySelector('font[face=writer-smallcaps]').textContent,'A Line','live caps use the native removable representation');
  const verse=body.querySelector('.verse-block');renumberVerse(verse);
  assert.deepEqual([...verse.querySelectorAll('[data-line-number]')].map(el=>el.dataset.lineNumber),['5']);
  note.blocks=blocksFromEditor(body,note.notes);validateDocument(note);
  assert.deepEqual(note.blocks[1].groups[0].source.map(line=>line.replace(/<br>/g,'')),['<span class="writer-smallcaps">A Line</span>','<em>δεύτερος</em><span class="editor-reference" data-note-id="ref" contenteditable="false">·</span>','']);
  const html=renderPublishedPage(note);
  assert.match(html,/class="writer-smallcaps">A Line/);assert.match(html,/שלישי<sup>2<\/sup>/);
  assert.match(html,/href="#verse-note-ref">2<\/a>/);assert.match(html,/id="verse-note-ref">2 <em>Source<\/em>/);
  assert.equal(cleanInline('<span style="color:red" onclick="x()">plain</span>',{}),'plain');
});

test('private moves use a pinned source blob and atomic move; changed source or occupied destination stops before writes',async()=>{
  const {archivePath}=await import('../editor-core.js');
  class Fake extends GitHub {
    constructor(){super('test');this.writes=[];this.src={sha:'blob1',text:'{"id":"original","slug":"draft"}'};this.dest=null;}
    async ref(){return {object:{sha:'head'}};}
    async file(path,ref){assert.ok(['head','commit'].includes(ref));return path==='drafts/notes/draft.json'?this.src:ref==='commit'?{sha:'blob2',text:'{"id":"original","slug":"renamed"}'}:this.dest;}
    async request(path,options={}){this.writes.push({path,...options});if(path==='/git/commits/head')return {tree:{sha:'base'}};if(path==='/git/trees')return {sha:'tree'};if(path==='/git/commits')return {sha:'commit'};if(path==='/git/refs/heads/main')return {};throw Error(path);}
  }
  const gh=new Fake(),from='drafts/notes/draft.json',to=archivePath('draft');
  await assert.rejects(gh.moveSource(from,to,'stale'),/changed/);
  assert.ok(!gh.writes.some(w=>w.method==='POST'||w.method==='PATCH'));
  gh.dest={sha:'occupied',text:'{}'};await assert.rejects(gh.moveSource(from,to,'blob1'),/already in use/);
  gh.dest=null;await gh.moveSource(from,to,'blob1');
  const tree=gh.writes.find(w=>w.path==='/git/trees').body;
  assert.deepEqual(tree.tree,[{path:from,mode:'100644',type:'blob',sha:null},{path:to,mode:'100644',type:'blob',sha:'blob1'}]);
  assert.equal(gh.writes.at(-1).body.force,false);
});

test('unpublication verifies the exact edition and removes only the managed page and its index entry',async()=>{
  const note=newNote();note.slug='private-renamed';note.publicSlug='public-address';note.publicationId='edition-1';note.remoteSha='source-blob';note.title='Edition';note.publicationDate='2026-01-01';
  class Fake extends GitHub {
    constructor(){super('test');this.writes=[];this.page={text:renderPublishedPage(note)};}
    async ref(){return {object:{sha:'head'}};}
    async file(path,ref){assert.equal(ref,'head');return path==='public-address.html'?this.page:{text:'<html><body><ul class="notes-list"><li data-note-slug="public-address"><a href="public-address.html">Edition</a></li><li data-note-slug="another">Other note</li></ul></body></html>'};}
    async request(path,options={}){this.writes.push({path,...options});if(path==='/git/commits/head')return {tree:{sha:'base'}};if(path==='/contents/print-editions/public-address/edition-1.pdf?ref=head')return this.pdfExists===false?null:{type:'file',sha:'pdf'};if(path==='/git/trees')return {sha:'tree'};if(path==='/git/commits')return {sha:'commit'};if(path==='/git/refs/heads/main')return {};throw Error(path);}
  }
  const gh=new Fake();
  await assert.rejects(gh.unpublish({...note,remoteSha:'different-source'}),/different edition/);
  assert.ok(!gh.writes.some(w=>w.method==='POST'||w.method==='PATCH'));
  await gh.unpublish(note);
  const tree=gh.writes.find(w=>w.path==='/git/trees').body.tree;
  assert.equal(tree.length,3);assert.equal(tree[1].path,'public-address.html');assert.equal(tree[1].sha,null);
  assert.deepEqual(tree[2],{path:'print-editions/public-address/edition-1.pdf',mode:'100644',type:'blob',sha:null});
  assert.match(tree[0].content,/Other note/);assert.doesNotMatch(tree[0].content,/public-address/);
  gh.pdfExists=false;gh.writes=[];await gh.unpublish(note);assert.equal(gh.writes.find(w=>w.path==='/git/trees').body.tree.length,2,'pending print build does not block unpublish');
});

test('inline styles emitted when clearing nested formatting survive sanitization as semantic tags',()=>{
  assert.equal(cleanInline('<em style="font-weight: bold;">A</em>x<em style="font-weight: bold;">B</em>',{}),'<em><strong>A</strong></em>x<em><strong>B</strong></em>');
  assert.equal(cleanInline('<span style="font-style:italic; text-decoration:underline; color:red">text</span>',{}),'<u><em>text</em></u>');
});
