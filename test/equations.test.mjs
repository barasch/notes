import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {unwrapEquation,renderMathML,equationMarkup,mathTokens,inUnclosedEquation,equationBeforeCaret} from '../equations.js';
import {newNote,validateNote,cleanInline,editorBlockHTML,blocksFromEditor,renderPublishedPage,normalizeEmbedCode} from '../editor-core.js';

const dom=new JSDOM('<!doctype html><html><body></body></html>');
globalThis.document=dom.window.document;
globalThis.DOMParser=dom.window.DOMParser;
const math=String.raw`\frac{1}{2}(50\%)+\frac{1}{2}(-40\%)=+5\%`;

test('native MathML typesets LaTeX, with original source retained and no rendering script',()=>{
  const m=unwrapEquation('\\[\n'+math+'\n\\]');
  assert.deepEqual(m,{source:math,display:true});
  const markup=renderMathML(math,true);
  const container=document.createElement('div');container.innerHTML=markup;
  assert.equal(container.querySelectorAll('mfrac').length,2);
  assert.equal(container.querySelector('math').getAttribute('display'),'block');
  assert.equal(container.querySelector('annotation').textContent,math);
  assert.throws(()=>renderMathML('\\frac{'),/KaTeX|ParseError/);
  assert.throws(()=>renderMathML('x'.repeat(20001)),/20,000/);
  const untrusted=renderMathML(String.raw`\href{javascript:alert(1)}{x}\htmlClass{evil}{y}`);
  container.innerHTML=untrusted;
  assert.equal(container.querySelector('script,[href],.evil'),null);
});
test('equations survive inline sanitization, verse, note references, captions and publication',()=>{
  const note=newNote();note.version=3;note.slug='equations';note.title='Equations';
  const inline=equationMarkup('E=mc^2');
  const display=equationMarkup(math,true);
  note.notes.n={type:'sidenote',html:'Source '+inline};
  note.objects.image={type:'image',data:'https://example.org/image.png',external:true,alt:'Image',captionHTML:'Caption '+inline};
  note.blocks=[{type:'p',html:'Before '+inline+'<span data-note-id="n"></span> after.'},
    {type:'p',html:display},{type:'verse',id:'v',mode:'parallel',start:1,interval:1,groups:[{source:[inline],translation:['One']}]},
    {type:'object',id:'image'}];
  assert.equal(validateNote(note).version,3);
  const body=document.createElement('div');body.innerHTML=note.blocks.map(b=>editorBlockHTML(b,note)).join('');
  assert.equal(body.querySelectorAll('[data-math-source] math').length,4);
  assert.equal(body.querySelector('[data-math-source]').getAttribute('contenteditable'),'false');
  const stored=blocksFromEditor(body,note.notes);
  assert.equal(stored[0].html.includes(inline),true);
  assert.equal(stored[1].html,display);
  assert.doesNotMatch(JSON.stringify(stored),/<math xmlns/);
  const tainted='<span data-math-source="x" data-math-display="inline"><script>alert(1)</script><a href="javascript:x">bad</a></span>';
  assert.equal(cleanInline(tainted,{}),equationMarkup('x'));
  const html=renderPublishedPage(note);const page=new DOMParser().parseFromString(html,'text/html');
  assert.equal(page.querySelectorAll('math').length,5);
  assert.equal(page.querySelectorAll('.sidenote math,figcaption math,.verse-line math').length,3);
  assert.equal(page.querySelectorAll('script').length,0);
  assert.equal(page.querySelector('[data-math-source]'),null);
  assert.throws(()=>renderPublishedPage({...note,blocks:[{type:'p',html:equationMarkup('\\frac{')}] }),/Invalid equation/);
});
test('pasted and typed delimiters preserve preceding prose and multiline source',()=>{
  assert.deepEqual(mathTokens(String.raw`Before \(x^2\) after \[\sqrt{2}\]`).map(t=>t.source??t.text),['Before ','x^2',' after ',String.raw`\sqrt{2}`]);
  assert.equal(mathTokens(String.raw`escaped \\(x\\)`).some(t=>t.source!==undefined),false);
  assert.equal(inUnclosedEquation(String.raw`Before \(f'`),true);
  assert.equal(inUnclosedEquation(String.raw`Before \(x\) after`),false);
  const root=document.createElement('div');root.id='editorBody';
  root.innerHTML='<p>Before</p><p>\\[</p><p>\\frac{1}{2}</p><p>\\]</p>';
  const caret=document.createRange();caret.selectNodeContents(root.lastElementChild);caret.collapse(false);
  const found=equationBeforeCaret(root,caret);
  assert.equal(found.display,true);
  assert.equal(found.source,String.raw`\frac{1}{2}`);
  assert.equal(found.range.startContainer.parentElement,root.children[1]);
  root.innerHTML='<p>\\(x<span contenteditable="false">ref</span>\\)</p>';
  caret.selectNodeContents(root.firstElementChild);caret.collapse(false);
  assert.equal(equationBeforeCaret(root,caret),null);
});
test('HTML visualization source is inert in both draft markup and publication',()=>{
  const code='<!doctype html><html><body><button>Run</button><script>top.document.body.textContent="bad";</script></body></html>';
  const object=normalizeEmbedCode(code,{mode:'html',caption:'A figure',fullwidth:true});
  assert.deepEqual(object,{type:'embed',provider:'html',code,caption:'A figure',fullwidth:true});
  assert.throws(()=>normalizeEmbedCode(' ',{mode:'html'}),/Paste/);
  assert.throws(()=>normalizeEmbedCode('x'.repeat(500001),{mode:'html'}),/500 KB/);
  assert.throws(()=>normalizeEmbedCode(code),/not supported|Paste/);
  const note=newNote();note.version=3;note.slug='visualization';note.title='Visualization';
  note.objects.v=object;note.blocks=[{type:'object',id:'v'}];
  const editor=document.createElement('div');editor.innerHTML=editorBlockHTML(note.blocks[0],note);
  assert.equal(editor.querySelector('.visualization-host').dataset.visualizationCode,code);
  assert.equal(editor.querySelector('script,iframe'),null);
  assert.ok(editor.querySelector('.visualization-edit'));
  const page=new DOMParser().parseFromString(renderPublishedPage(note),'text/html');
  assert.equal(page.querySelector('.visualization-host').dataset.visualizationCode,code);
  assert.equal(page.querySelectorAll('script').length,1);
  assert.match(page.querySelector('script').getAttribute('src'),/^visualizations\.js/);
  assert.equal(page.querySelector('script').textContent,'');
  assert.equal(page.querySelector('.visualization-caption').textContent,'A figure');
  assert.equal(page.querySelector('.embed-visualization').classList.contains('fullwidth'),true);
  assert.equal(page.querySelector('iframe,.visualization-edit'),null);
});
