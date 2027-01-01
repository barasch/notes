// A first Pages deployment can precede the print-edition build. Never send a
// reader to a known missing PDF; recheck while the article is open.
const link=document.querySelector('[data-note-print]');
if(link) {
  const status=link.parentElement.querySelector('.note-print-status');
  let checking=null, ready=false;
  link.dataset.pending='';
  async function check() {
    if(ready)return true;
    if(checking)return checking;
    checking=(async()=>{
      try {
        const response=await fetch(link.href,{method:'HEAD',cache:'no-store'});
        ready=response.ok&&/application\/pdf/i.test(response.headers.get('content-type')||'');
      } catch { ready=false; }
      if(ready) {
        delete link.dataset.pending;
        link.title='Print or save PDF';
        status.hidden=true;
      } else {
        link.title='Print edition is being prepared';
      }
      return ready;
    })().finally(()=>checking=null);
    return checking;
  }
  link.addEventListener('click',event=>{
    if(ready)return;
    event.preventDefault();
    status.textContent='The print edition is being prepared. Checking…';
    status.hidden=false;
    check().then(ok=>{
      if(ok){status.textContent='Print edition ready. Select the printer again.';status.hidden=false;}
      else status.textContent='The print edition is not available yet. Try again shortly.';
    });
  });
  check();
  const timer=setInterval(async()=>{if(await check())clearInterval(timer);},15000);
  addEventListener('pagehide',()=>clearInterval(timer),{once:true});
  addEventListener('focus',check);
}
