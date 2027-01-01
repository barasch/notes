import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {mkdtemp,writeFile,readFile,mkdir,unlink,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {newNote,renderPublishedPage,printEditionPath} from '../editor-core.js';
import {editionFromHTML,pendingEditions,installPDFs} from '../tools/print-notes.mjs';
const dom=new JSDOM('<!doctype html>');
globalThis.document=dom.window.document;
globalThis.DOMParser=dom.window.DOMParser;
function note() {
  return {...newNote(),slug:'renamed-draft',publicSlug:'public-note',title:'A Note',publicationId:'edition-one',publicationDate:'2027-01-01',remoteSha:'source-1',blocks:[{type:'p',html:'Content.'}]};
}
test('the published template has an accessible, edition-specific PDF icon only for a publication',()=>{
  const n=note(),html=renderPublishedPage(n),doc=new JSDOM(html).window.document;
  assert.equal(printEditionPath(n),'print-editions/public-note/edition-one.pdf');
  const link=doc.querySelector('header a[data-note-print]');
  assert.equal(link.getAttribute('href'),printEditionPath(n));assert.equal(link.target,'_blank');
  assert.equal(link.getAttribute('aria-label'),'Print or save PDF');
  assert.ok(link.querySelector('svg'));assert.ok(doc.querySelector('script[src^="notes-print-link.js"]'));
  assert.equal(printEditionPath({...n,publicationId:'../evil'}),'');
  assert.equal(new JSDOM(renderPublishedPage({...n,publicationId:undefined})).window.document.querySelector('a[data-note-print]'),null);
  assert.throws(()=>editionFromHTML('public-note.html',html.replace(printEditionPath(n),'print-editions/other/edition-one.pdf')),/Invalid print edition path/);
});
test('a PDF build installs only the matching live immutable edition, ignoring stale and unpublished articles',async()=>{
  const root=await mkdtemp(join(tmpdir(),'notes-edition-')),out=await mkdtemp(join(tmpdir(),'notes-artifact-'));
  try {
    const n=note(),html=renderPublishedPage(n),file=join(root,'public-note.html'),pdf=printEditionPath(n);
    await writeFile(file,html);await writeFile(join(root,'index.html'),'<html><p>Unmanaged.</p></html>');
    const pending=await pendingEditions(root);assert.equal(pending.length,1);
    await mkdir(dirname(join(out,pdf)),{recursive:true});
    const bytes=Buffer.from('%PDF-1.7\n'+'x'.repeat(120));await writeFile(join(out,pdf),bytes);
    await writeFile(join(out,'manifest.json'),JSON.stringify({editions:pending,failures:[]}));
    // An in-flight build for a previous publication must not be installed.
    await writeFile(file,renderPublishedPage({...n,publicationId:'edition-two'}));
    assert.deepEqual((await installPDFs(root,out)).paths,[]);
    await unlink(file);assert.deepEqual((await installPDFs(root,out)).paths,[]);
    await writeFile(file,html);
    assert.deepEqual((await installPDFs(root,out)).paths,[pdf]);
    assert.deepEqual(await readFile(join(root,pdf)),bytes);
    assert.deepEqual(await pendingEditions(root),[]);
    await writeFile(join(out,pdf),Buffer.from('%PDF-1.7\n'+'z'.repeat(120)));
    assert.deepEqual((await installPDFs(root,out)).paths,[]);assert.deepEqual(await readFile(join(root,pdf)),bytes);
  } finally {await rm(root,{recursive:true,force:true});await rm(out,{recursive:true,force:true});}
});
