// Generate from public article HTML only. No draft repository, user credentials,
// external scripts, remote images or arbitrary local files are made available
// to the rendering browser. The output is an immutable PDF per edition.
import {createServer} from 'node:http';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFile,writeFile,readdir,mkdir,stat,copyFile,realpath} from 'node:fs/promises';
import {resolve,join,dirname,extname} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {JSDOM} from 'jsdom';
const ROOT=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const slugPattern=/^[a-z0-9-]{1,90}\.html$/;
const pdfPattern=/^print-editions\/[a-z0-9-]{1,90}\/[a-zA-Z0-9-]{1,80}\.pdf$/;
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const exists=async path=>{try{return (await stat(path)).isFile();}catch(error){if(error.code==='ENOENT')return false;throw error;}};
const publicOrigin='https://barasch.github.io/notes/';
export function editionFromHTML(file,html) {
  if(!slugPattern.test(file))return null;
  const doc=new JSDOM(html).window.document;
  if(doc.querySelector('meta[name="notes-editor"]')?.content!=='1')return null;
  const id=doc.querySelector('meta[name="notes-editor-publication"]')?.content;
  const path=doc.querySelector('a[data-note-print]')?.getAttribute('href');
  if(!id||!path)return null;
  if(!pdfPattern.test(path)||path!==`print-editions/${file.slice(0,-5)}/${id}.pdf`)throw Error('Invalid print edition path in '+file);
  return {article:file,path,hash:hash(html)};
}
export async function pendingEditions(root=ROOT) {
  const result=[];
  for(const file of (await readdir(root)).sort()) {
    if(!slugPattern.test(file))continue;
    const text=await readFile(join(root,file),'utf8'), edition=editionFromHTML(file,text);
    if(edition&&!await exists(join(root,edition.path)))result.push(edition);
  }
  return result;
}
const mime={'.html':'text/html; charset=utf-8','.js':'application/javascript','.css':'text/css','.woff':'font/woff','.ttf':'font/ttf','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.gif':'image/gif','.webp':'image/webp'};
function assetAllowed(file,edition) {
  if(file===edition.article||['tufte.css','notes-print.css','notes-layout.js','notes-print-link.js','visualizations.js','visualization-frame.html','favicon.png'].includes(file))return true;
  if(/^et-book\/[a-z0-9-]+\/[a-z0-9-]+\.(woff|ttf)$/.test(file))return true;
  return file.startsWith('img/'+edition.article.slice(0,-5)+'/')&&/^img\/[a-z0-9-]+\/[a-zA-Z0-9-]+\.(png|jpe?g|gif|webp)$/i.test(file);
}
async function serve(root,edition) {
  const rootReal=await realpath(root);
  const server=createServer(async(req,res)=>{
    try {
      const name=decodeURIComponent(new URL(req.url,'http://localhost').pathname.slice(1));
      if(!['GET','HEAD'].includes(req.method)||!assetAllowed(name,edition))throw Error('Not a print asset');
      const path=await realpath(join(rootReal,name));
      if(!path.startsWith(rootReal+'/'))throw Error('Not a print asset');
      const bytes=await readFile(path);
      res.writeHead(200,{'Content-Type':mime[extname(path)]||'application/octet-stream','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
      res.end(req.method==='HEAD'?'':bytes);
    } catch {res.writeHead(404);res.end();}
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  return {origin:'http://127.0.0.1:'+server.address().port,close:()=>new Promise(resolve=>server.close(resolve))};
}
export async function generatePDF(browser,root,edition,dest,{debugHTML=false}={}) {
  const server=await serve(root,edition);
  const context=await browser.newContext({viewport:{width:1152,height:900},deviceScaleFactor:2,colorScheme:'light',serviceWorkers:'block',acceptDownloads:false});
  let page;
  try {
    await context.route('**/*',route=>{
      let url,name;try{url=new URL(route.request().url());name=decodeURIComponent(url.pathname.slice(1));}catch{return route.abort();}
      return url.origin===server.origin&&assetAllowed(name,edition)?route.continue():route.abort();
    });
    page=await context.newPage();
    await page.goto(server.origin+'/'+edition.article,{waitUntil:'domcontentloaded',timeout:25000});
    await page.evaluate(()=>{document.documentElement.dataset.theme='light';});
    // Capture code-driven visualizations at their actual printable widths.
    const captureStyle=await page.addStyleTag({content:`
      body { margin:0!important; padding:24px!important; width:1000px!important; max-width:none!important; background:white!important; }
      article { padding:0!important; }
      article section > .embed-visualization { width:5.7in!important; max-width:none!important; }
      article section > .embed-visualization.fullwidth { width:9.6in!important; max-width:none!important; }
      .visualization-host { background:white!important; }
    `});
    const mediaURL=publicOrigin+edition.article;
    // Remote iframe content is not executed. X's original fallback quotation
    // remains text; videos and external images retain their descriptive links.
    await page.evaluate(({mediaURL})=>{
      function link(text,url) {
        const p=document.createElement('p');p.className='print-media-link';
        const a=document.createElement('a');a.textContent=text;a.href=url;p.append(a);
        p.append(document.createTextNode(' ('+url+')'));return p;
      }
      for(const iframe of document.querySelectorAll('article .embed-iframe iframe')) {
        const wrap=iframe.closest('.embed-iframe');wrap.classList.remove('embed-iframe');wrap.style.removeProperty('--embed-ratio');
        iframe.replaceWith(link(iframe.title||'Embedded media — view online',iframe.src));
      }
      for(const image of document.querySelectorAll('article figure > img')) {
        image.loading='eager';
        if(new URL(image.src).origin!==location.origin) {
          const caption=image.alt||'External image — view online';
          image.replaceWith(link(caption,image.src));
        }
      }
      document.querySelectorAll('article .embed-x script').forEach(script=>script.remove());
      for(const a of document.querySelectorAll('article a[href]')) {
        const value=a.getAttribute('href');
        if(!value.startsWith('#')&&new URL(a.href).origin===location.origin)
          a.href=new URL(value,mediaURL).href;
      }
    },{mediaURL});
    await page.evaluate(async()=>{
      await Promise.all([...document.querySelectorAll('article img')].map(async image=>{
        try {await image.decode();image.width=image.naturalWidth;image.height=image.naturalHeight;}catch {
          const a=document.createElement('a');a.textContent=image.alt||'Image unavailable — view online';
          a.href=new URL(image.getAttribute('src'), 'https://barasch.github.io/notes/').href;image.replaceWith(a);
        }
      }));
    });
    const hosts=page.locator('article .visualization-host');
    const total=await hosts.count();
    for(let i=0;i<total;i++) {
      // Replacing a host would change locator indices; mark it as converted but
      // leave the wrapper until all captures have been collected.
      const host=hosts.nth(i);
      let image=null;
      try {
        await host.locator('iframe[data-visualization-player]').waitFor({timeout:9000});
        const handle=await host.locator('iframe[data-visualization-player]').elementHandle();
        const outer=await handle.contentFrame();
        await outer.locator('iframe').waitFor({timeout:9000});
        const nested=await (await outer.locator('iframe').elementHandle()).contentFrame();
        await nested.locator('body').waitFor({state:'attached',timeout:7000});
        await nested.evaluate(async()=>{await document.fonts.ready;});
        await page.waitForTimeout(350);
        // Let the published player size itself first; its async height message
        // can lag an off-screen frame on a headless renderer. Independently
        // measure the actual visible document and set the frame's height.
        for(let pass=0;pass<3;pass++) {
          const desired=await nested.evaluate(()=>Math.ceil(Math.max(document.body.getBoundingClientRect().height,...[...document.body.children].map(el=>el.getBoundingClientRect().bottom))));
          if(desired>2200)throw Error('Visualization exceeds the snapshot height limit.');
          await handle.evaluate((frame,height)=>{frame.style.height=Math.max(80,height+4)+'px';},desired);
          await page.waitForTimeout(100);
        }
        const dims=await host.boundingBox();
        const visible=await nested.evaluate(()=>({scroll:document.body.scrollHeight,height:innerHeight}));
        if(!dims||dims.width<10||dims.height<10||visible.scroll>visible.height+12)throw Error('Visualization is not entirely visible: '+JSON.stringify({dims,visible}));
        const png=await host.screenshot({animations:'disabled',timeout:10000});
        image={src:'data:image/png;base64,'+png.toString('base64'),width:Math.round(dims.width),height:Math.round(dims.height)};
      } catch(error) {console.warn('Print visualization fallback:',error.message.slice(0,180));}
      await host.evaluate((element,{image,mediaURL})=>{
        const figure=document.createElement('div');figure.className='print-rendered-visualization';
        if(image) {
          const img=document.createElement('img');img.className='print-snapshot';img.src=image.src;
          img.width=image.width;img.height=image.height;img.alt=element.dataset.visualizationTitle||'Visualization';
          figure.append(img);
        } else {
          const a=document.createElement('a');a.className='print-media-link';a.href=mediaURL;a.textContent='Interactive visualization — view online';figure.append(a,document.createTextNode(' ('+mediaURL+')'));
        }
        element.replaceChildren(figure);
      },{image,mediaURL});
    }
    await page.evaluate(async()=>{
      for(const host of document.querySelectorAll('article .visualization-host'))host.replaceWith(...host.childNodes);
      await Promise.all([...document.querySelectorAll('article img')].map(img=>img.decode().catch(()=>{})));
    });
    await captureStyle.evaluate(el=>el.remove());
    await page.addStyleTag({url:server.origin+'/notes-print.css'});
    await page.evaluate(async()=>{
      // Load before measuring, including weights first introduced by the print CSS.
      await Promise.all(['12pt et-book','italic 12pt et-book','bold 12pt et-book','10pt et-book-roman-old-style'].map(style=>document.fonts.load(style)));
      await document.fonts.ready;
    });
    const stats=await page.evaluate(async()=>{const mod=await import('/notes-layout.js');return mod.composeNote(document.querySelector('article'));});
    await page.evaluate(async()=>{await document.fonts.ready;await Promise.all([...document.images].map(img=>img.decode().catch(()=>{})));(await import('/notes-layout.js')).assertPrintGeometry();});
    await mkdir(dirname(dest),{recursive:true});
    if(debugHTML)await writeFile(dest+'.html',await page.content());
    await page.pdf({path:dest,preferCSSPageSize:true,printBackground:true,displayHeaderFooter:false,tagged:true,outline:true});
    // Check the actual PDF, not merely the DOM sheet count, when Poppler is
    // installed (it is part of the publication workflow).
    const info=spawnSync('pdfinfo',[dest],{encoding:'utf8'});
    if(!info.error&&(info.status!==0||Number(info.stdout.match(/^Pages:\s+(\d+)/m)?.[1])!==stats.pages||!/^Page size:\s+792 x 612 pts/m.test(info.stdout)))throw Error('PDF page count or physical paper size differs from the composed edition.');
    return stats;
  } finally {
    await context.close();await server.close();
  }
}
async function build(root,out) {
  const pending=await pendingEditions(root), manifest={editions:[],failures:[]};
  await mkdir(out,{recursive:true});
  if(pending.length) {
    const {chromium}=await import('playwright');
    const browser=await chromium.launch({headless:true,
      ...(process.env.NOTES_CHROMIUM_PATH?{executablePath:process.env.NOTES_CHROMIUM_PATH}:{}),
      args:process.env.NOTES_CHROMIUM_ARGS?JSON.parse(process.env.NOTES_CHROMIUM_ARGS):[]});
    try {
      for(const edition of pending) {
        try {
          const stats=await generatePDF(browser,root,edition,join(out,edition.path),{debugHTML:false});
          manifest.editions.push({...edition,...stats});
          console.log(edition.article+': '+stats.pages+' pages, '+stats.notes+' annotations');
        } catch(error) {
          console.error(edition.article+': '+error.message);
          manifest.failures.push({article:edition.article,message:error.message.slice(0,500)});
        }
      }
    } finally {await browser.close();}
  }
  await writeFile(join(out,'manifest.json'),JSON.stringify(manifest,null,2)+'\n');
  return manifest;
}
// Revalidate against the *current* branch immediately before any git push.
// A new publication ID, removal, or concurrent edit invalidates a candidate.
// Never regenerate or overwrite an existing edition.
export async function installPDFs(root,out) {
  const manifest=JSON.parse(await readFile(join(out,'manifest.json'),'utf8'));
  const paths=[];
  for(const entry of manifest.editions) {
    if(!slugPattern.test(entry.article)||!pdfPattern.test(entry.path))throw Error('Invalid print artifact manifest.');
    const article=join(root,entry.article);
    if(!await exists(article))continue;
    const current=editionFromHTML(entry.article,await readFile(article,'utf8'));
    if(!current||current.path!==entry.path||current.hash!==entry.hash||await exists(join(root,entry.path)))continue;
    const from=join(out,entry.path),data=await readFile(from);
    if(data.length<100||data.length>95*1024*1024||data.subarray(0,5).toString()!=='%PDF-')throw Error('Invalid or oversized PDF artifact.');
    await mkdir(dirname(join(root,entry.path)),{recursive:true});
    await copyFile(from,join(root,entry.path));paths.push(entry.path);
  }
  return {paths,failures:manifest.failures||[]};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  const command=process.argv[2],out=resolve(process.argv[3]||'.print-build');
  if(command==='pending')console.log((await pendingEditions()).length?'yes':'no');
  else if(command==='build'){const result=await build(ROOT,out);console.log(JSON.stringify(result));}
  else if(command==='install'){const result=await installPDFs(ROOT,out);console.log(JSON.stringify(result));}
  else throw Error('Use pending, build, or install.');
}
