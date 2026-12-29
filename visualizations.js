// The same isolated player is used for draft, dialog preview and published
// notes. The host never interprets the supplied visualization as page markup.
const FRAME_URL='visualization-frame.html?v=20261228-1';
const installed=new WeakMap();
function selectedTheme(doc) {
  const theme=doc.documentElement.dataset.theme;
  if(theme==='light'||theme==='dark')return theme;
  return doc.defaultView?.matchMedia?.('(prefers-color-scheme: dark)').matches?'dark':'light';
}
function frames(doc) {return [...doc.querySelectorAll('.visualization-host > iframe[data-visualization-player]')];}
function send(frame,message) {frame.contentWindow?.postMessage(message,'*');}
function install(doc) {
  if(installed.has(doc)||!doc.defaultView)return;
  const win=doc.defaultView;
  function updateTheme() {
    const theme=selectedTheme(doc);
    for(const frame of frames(doc)) {
      frame.style.colorScheme=theme;
      send(frame,{type:'notes-visualization-theme',theme});
    }
  }
  const observer=new win.MutationObserver(updateTheme);
  observer.observe(doc.documentElement,{attributes:true,attributeFilter:['data-theme']});
  win.matchMedia?.('(prefers-color-scheme: dark)')?.addEventListener?.('change',updateTheme);
  win.addEventListener('message',event=>{
    // The frame uses an opaque origin. Authenticate the source WindowProxy,
    // not the string "null"; accept only its finite, bounded height.
    if(event.data?.type!=='notes-visualization-height')return;
    const frame=frames(doc).find(candidate=>candidate.contentWindow===event.source);
    const height=event.data.height;
    if(!frame||event.origin!=='null'||typeof height!=='number'||!Number.isFinite(height))return;
    const next=`${Math.min(2200,Math.max(80,Math.ceil(height)))}px`;
    if(frame.style.height!==next){frame.style.height=next;frame.dispatchEvent(new win.CustomEvent('notes-visualization-resize',{bubbles:true}));}
  });
  installed.set(doc,observer);
}
export function mountVisualizations(root=document) {
  const doc=root.ownerDocument||root;
  const hosts=[...(root.matches?.('.visualization-host')?[root]:[]),...root.querySelectorAll('.visualization-host')];
  if(!hosts.length)return;
  install(doc);
  for(const host of hosts) {
    if(host.querySelector(':scope > iframe[data-visualization-player]'))continue;
    const frame=doc.createElement('iframe');
    frame.dataset.visualizationPlayer='true';
    frame.title=host.dataset.visualizationTitle||'Interactive visualization';
    frame.setAttribute('sandbox','allow-scripts');
    frame.setAttribute('referrerpolicy','no-referrer');
    frame.style.colorScheme=selectedTheme(doc);
    frame.addEventListener('load',()=>{
      if(!frame.isConnected)return;
      send(frame,{type:'notes-visualization-init',code:host.dataset.visualizationCode||'',theme:selectedTheme(doc)});
    });
    frame.src=FRAME_URL;host.append(frame);
  }
}
// Only published notes load this file as a standalone script. Writer calls
// mountVisualizations explicitly after restoring or changing a draft.
if(typeof document!=='undefined'&&!document.body?.classList.contains('editor-app'))mountVisualizations(document);
