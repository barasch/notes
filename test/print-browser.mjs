// Optional integration smoke test: npx playwright install chromium, then
// node test/print-browser.mjs. Uses synthetic public Notes; no GitHub access.
import assert from 'node:assert/strict';
import {mkdtemp,cp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname,resolve,join} from 'node:path';
import {JSDOM} from 'jsdom';
import {chromium} from 'playwright';
import {newNote,renderPublishedPage,printEditionPath,newVerse,normalizeEmbedCode} from '../editor-core.js';
import {equationMarkup} from '../equations.js';
import {editionFromHTML,generatePDF} from '../tools/print-notes.mjs';
const repo=resolve(new URL('..',import.meta.url).pathname);
const root=await mkdtemp(join(tmpdir(),'print-fixture-'));
const out=process.env.NOTES_PRINT_TEST_OUTPUT||await mkdtemp(join(tmpdir(),'print-test-pdf-'));
const dom=new JSDOM('<!doctype html>');
globalThis.document=dom.window.document;globalThis.DOMParser=dom.window.DOMParser;
const prose='The text of this synthetic note is set in a proportional serif face. Each page is composed at its final dimensions. References to sources are kept with the text to which they apply. ';
const n={...newNote(),version:3,slug:'proof',title:'A Note on the Printed Page',subtitle:'A specimen of the layout',publicationDate:'2027-01-01',publicationId:'test-edition',remoteSha:'test-source'};
n.notes.one={type:'sidenote',html:'FIRSTNOTE. <span class="writer-smallcaps">An author</span>, <em>A source</em> (2026). '+prose.repeat(2)};
n.notes.two={type:'sidenote',html:'LONGNOTE. '+prose.repeat(18)+' ENDLONGNOTE.'};
n.notes.three={type:'sidenote',html:'THIRDNOTE. '+prose.repeat(4)};
n.notes.four={type:'sidenote',html:'VERSEANNOTATION. Greek and translation.'};
n.notes.five={type:'margin',html:'MARGINNOTE. Additional explanation.'};
const verse=newVerse('parallel');verse.start=1;verse.interval=1;verse.groups=[
  {source:['Ἐν ἀρχῇ ἦν ὁ λόγος<span data-note-id="four"></span>.','Καὶ ὁ λόγος ἦν πρὸς τὸν θεόν.'],translation:['In the beginning was the word.','And the word was with God.']},
  {source:Array.from({length:50},(_,i)=>'Στίχος '+(i+3)),translation:Array.from({length:50},(_,i)=>'Translation '+(i+3))}];
const chart='<!doctype html><html><body><svg viewBox="0 0 400 150" width="100%" role="img"><rect width="400" height="150" fill="white"/><rect x="80" y="20" width="240" height="30" fill="#935645"/><rect x="80" y="80" width="120" height="30" fill="#527b9b"/><text x="5" y="40" font-size="14">A</text><text x="5" y="100" font-size="14">B</text></svg><script>document.body.dataset.ready="yes";</script></body></html>';
n.objects.chart=normalizeEmbedCode(chart,{mode:'html',caption:'CHARTCAPTION. Static visual snapshot.',fullwidth:true});
n.objects.remote={type:'embed',provider:'iframe',src:'https://example.org/player',title:'VIDEOLINK',aspectRatio:16/9};
n.objects.external={type:'image',external:true,data:'https://example.org/photo.png',alt:'EXTERNALIMAGE',captionHTML:'EXTERNALCAPTION.'};
n.objects.img={type:'image',data:'data:image/png;base64,'+(await readFile(join(repo,'favicon.png'))).toString('base64'),alt:'Local mark',captionHTML:'IMAGECAPTION. A side caption.',captionPlacement:'side'};
n.objects.table={type:'table',fullwidth:true,caption:'TABLECAPTION.',tsv:'ROW\tTotal\n'+Array.from({length:72},(_,i)=>'TableRow'+(i+1)+'\t'+i).join('\n')};
n.blocks=[
  {type:'h2',html:'Section one'},
  {type:'p',html:'STARTPROSE. '+prose.repeat(2)+'<span data-note-id="one"></span> '+prose.repeat(3)+'<span data-note-id="two"></span> '+prose.repeat(4)+'<span data-note-id="three"></span> '+prose.repeat(5)+' ENDPROSE.'},
  {type:'p',html:'MATHSTART '+equationMarkup(String.raw`\frac{1}{2}(50\%)+\frac{1}{2}(-40\%)=+5\%`,true)+' MATHEND.'},
  {type:'h2',html:'Section two'},
  {type:'p',html:'Some body text. <span data-note-id="five"></span> '+prose.repeat(3)},
  verse,{type:'object',id:'img'},{type:'object',id:'table'},{type:'object',id:'chart'},{type:'object',id:'remote'},{type:'object',id:'external'},
  {type:'h3',html:'Last subsection'},{type:'p',html:prose.repeat(3)+' FINALMARK.'}
];
const html=renderPublishedPage(n);
let browser;
try {
  await mkdir(out,{recursive:true});
  for(const name of ['tufte.css','notes-print.css','notes-layout.js','notes-print-link.js','visualizations.js','visualization-frame.html','et-book','favicon.png'])await cp(join(repo,name),join(root,name),{recursive:true});
  await mkdir(join(root,'img/proof'),{recursive:true});
  await cp(join(repo,'favicon.png'),join(root,'img/proof/img.png'));
  await writeFile(join(root,'proof.html'),html);
  browser=await chromium.launch({headless:true,...(process.env.NOTES_CHROMIUM_PATH?{executablePath:process.env.NOTES_CHROMIUM_PATH}:{}),args:process.env.NOTES_CHROMIUM_ARGS?JSON.parse(process.env.NOTES_CHROMIUM_ARGS):[]});
  const pdf=join(out,'proof.pdf');
  const result=await generatePDF(browser,root,editionFromHTML('proof.html',html),pdf,{debugHTML:true});
  assert.ok(result.pages>=5);assert.equal(result.notes,5);
  const composed=new JSDOM(await readFile(pdf+'.html','utf8')).window.document;
  assert.equal(composed.querySelectorAll('.print-sheet').length,result.pages);
  assert.equal(composed.querySelectorAll('[data-print-ref]').length,5);
  assert.equal(composed.querySelectorAll('.print-snapshot').length,1,'self-contained visualization captured');
  assert.equal(composed.querySelectorAll('tbody > tr').length,72);
  assert.equal(composed.querySelectorAll('.verse-source > .verse-line').length,52);
  assert.equal(composed.querySelectorAll('math').length,1);
  assert.ok(composed.querySelectorAll('.print-rail-note').length>5,'long annotation continues');
  for(const word of ['STARTPROSE','ENDPROSE','ENDLONGNOTE','FINALMARK','VIDEOLINK','EXTERNALIMAGE'])assert.ok(composed.querySelector('.print-document').textContent.includes(word),word);
  console.log({pdf,...result});
} finally {
  await browser?.close();await rm(root,{recursive:true,force:true});
}
