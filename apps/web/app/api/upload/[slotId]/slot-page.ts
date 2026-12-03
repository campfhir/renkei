/**
 * The upload link's page: self-contained, served for any slot id (a
 * missing slot still explains itself), carrying only non-secret fields.
 * The token rides the URL fragment and is lifted into the Authorization
 * header by the script; it is never sent as part of a URL.
 */

/**
 * The page's script. A file within `direct` bytes is one POST; a larger
 * one, where the slot takes it (`parts`), is started, sent a part at a
 * time with `file.slice` (a part that fails is sent again, three times
 * at most) and completed.
 */
const PAGE_SCRIPT = `
  const cfg=JSON.parse(document.getElementById('cfg').textContent);
  const btn=document.getElementById('go');
  const units=['B','KB','MB','GB','TB','PB'];
  const size=(n)=>{let i=0;while(n>=1024&&i<units.length-1){n/=1024;i++}return (i&&n<10?n.toFixed(1):Math.round(n))+' '+units[i]};
  const words=(body,res)=>body.detail||body.error||('Unexpected response ('+res.status+')');
  if(btn)btn.addEventListener('click',async()=>{
    const out=document.getElementById('out');
    const say=(text,cls)=>{out.textContent=text;out.className=cls||''};
    const token=location.hash.slice(1);
    if(!token){say('The link is missing its access token fragment (#…). Use the full link you were given.','err');return}
    const file=document.getElementById('file').files[0];
    if(!file){say('Pick a file first.','err');return}
    if(file.size>cfg.max||(file.size>cfg.direct&&!cfg.parts)){say('The file is '+size(file.size)+'; this upload takes up to '+size(cfg.parts?cfg.max:Math.min(cfg.max,cfg.direct))+'.','err');return}
    const auth={Authorization:'Bearer '+token};
    const json=(res)=>res.json().catch(()=>({}));
    btn.disabled=true;say('Uploading…');
    try{
      if(file.size<=cfg.direct){
        const res=await fetch(location.pathname,{method:'POST',headers:auth,body:file});
        const body=await json(res);
        say(words(body,res),res.ok&&body.ok?'ok':'err');
        return;
      }
      const base=location.pathname.replace(/[/]$/,'');
      const started=await fetch(base+'/parts',{method:'POST',headers:{...auth,'Content-Type':'application/json'},body:JSON.stringify({sizeBytes:file.size})});
      const startedBody=await json(started);
      const plan=startedBody.upload;
      if(!started.ok||!plan){say(words(startedBody,started),'err');return}
      for(let i=0;i<plan.partCount;i++){
        const from=i*plan.partBytes;
        const part=file.slice(from,Math.min(from+plan.partBytes,file.size));
        let sent=false,why='';
        for(let attempt=0;attempt<3&&!sent;attempt++){
          try{
            const res=await fetch(base+'/parts/'+i,{method:'PUT',headers:{...auth,'Content-Type':'application/octet-stream'},body:part});
            if(res.ok){sent=true;break}
            why=words(await json(res),res);
            if(res.status<500&&res.status!==408&&res.status!==429)break;
          }catch(e){why=String(e)}
          await new Promise((r)=>setTimeout(r,1000*(attempt+1)));
        }
        if(!sent){say('The upload stopped at '+size(from)+' of '+size(file.size)+': '+why,'err');return}
        say('Uploading… '+size(Math.min(from+plan.partBytes,file.size))+' of '+size(file.size));
      }
      const done=await fetch(base+'/complete',{method:'POST',headers:auth});
      const body=await json(done);
      say(words(body,done),done.ok&&body.ok?'ok':'err');
    }catch(e){say(String(e),'err');btn.disabled=false}
  });
`;

export function slotPage(page: {
  heading: string;
  note: string;
  /** No file input: the slot is missing, used or expired. */
  disabled: boolean;
  /** `{ max, direct, parts }` as JSON: what the script goes by. */
  config: string;
}): string {
  const { heading, note, disabled, config } = page;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Renkei upload</title>
<style>
  body{font-family:system-ui,sans-serif;max-width:28rem;margin:4rem auto;padding:0 1rem;color:#111}
  h1{font-size:1.1rem} button{padding:.5rem 1rem;font-size:1rem;margin-top:1rem}
  #out{margin-top:1rem;white-space:pre-wrap;font-family:ui-monospace,monospace;font-size:.85rem}
  .err{color:#b91c1c}.ok{color:#15803d}
</style></head><body>
<h1>${heading.replace(/</g, '&lt;')}</h1>
<p>${note}</p>
${disabled ? '' : '<input type="file" id="file"><br><button id="go">Upload</button><div id="out"></div>'}
<script type="application/json" id="cfg">${config}</script>
<script>${PAGE_SCRIPT}</script>
</body></html>`;
}
