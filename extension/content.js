// Linh Web content script: extraction + actions, only on background request.
if(!window.__linhWebIIFE){ window.__linhWebIIFE=true; (()=>{
const BLOCKED_CLICK = /^(allow|always allow|approve|deny|needs approval)$/i;
function clean(s, n=20000){ return (s||"").replace(/\s+/g," ").trim().slice(0,n); }
function pageText(limit=20000){
  const clone=document.body?document.body.cloneNode(true):null;
  if(clone) clone.querySelectorAll("script,style,noscript,svg").forEach(e=>e.remove());
  return {title:document.title,url:location.href,
    headings:[...document.querySelectorAll("h1,h2,h3")].slice(0,50).map(e=>clean(e.innerText,300)),
    text:clean(clone?clone.innerText:"",limit)};
}
function links(limit=200){
  return [...document.querySelectorAll("a[href]")].slice(0,limit)
    .map(a=>({text:clean(a.innerText,200),href:a.href})).filter(x=>x.href.startsWith("http"));
}
function forms(){
  return [...document.querySelectorAll("form")].slice(0,20).map((f,i)=>({index:i,action:f.action,method:f.method,
    fields:[...f.querySelectorAll("input,textarea,select")].slice(0,30).map(e=>({tag:e.tagName.toLowerCase(),type:e.type||"",name:e.name||"",id:e.id||"",placeholder:e.placeholder||""}))}));
}

function setValue(el,val){
  if(el.isContentEditable){ el.focus(); document.execCommand("selectAll",false,null);
    if(!document.execCommand("insertText",false,String(val))) el.textContent=String(val);
  } else if(el.tagName==="SELECT"){ el.value=String(val); }
  else { const proto=el.tagName==="TEXTAREA"?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;
    const setter=Object.getOwnPropertyDescriptor(proto,"value")?.set;
    if(setter) setter.call(el,String(val)); else el.value=String(val); }
  el.dispatchEvent(new Event("input",{bubbles:true}));
  el.dispatchEvent(new Event("change",{bubbles:true}));
}
function findField(key){
  return document.querySelector(key) ||
    document.querySelector(`[name="${CSS.escape(key)}"]`) ||
    document.getElementById(key);
}
if(!window.__linhWebLoaded){ window.__linhWebLoaded=true;
chrome.runtime.onMessage.addListener((msg,_sender,send)=>{
  (async()=>{
    try{
      if(msg.cmd==="ping") return send({ok:true,result:{title:document.title,url:location.href}});
      if(msg.cmd==="get_page_text") return send({ok:true,result:pageText(msg.limit||20000)});
      if(msg.cmd==="get_links") return send({ok:true,result:{title:document.title,url:location.href,links:links(msg.limit||200)}});
      if(msg.cmd==="get_forms") return send({ok:true,result:{title:document.title,url:location.href,forms:forms()}});
      if(msg.cmd==="click_selector"){
        const el=document.querySelector(msg.selector);
        if(!el) return send({ok:false,error:"selector not found: "+msg.selector});
        const label=clean(el.innerText||el.value||"",100);
        if(BLOCKED_CLICK.test(label)) return send({ok:false,error:"blocked: approval-like button, Boss taps himself"});
        el.scrollIntoView({block:"center"}); el.click();
        return send({ok:true,result:{clicked:msg.selector,label,url:location.href}});
      }
      if(msg.cmd==="type_selector"){
        const el=document.querySelector(msg.selector);
        if(!el) return send({ok:false,error:"selector not found: "+msg.selector});
        if((el.type||"").toLowerCase()==="password") return send({ok:false,error:"password refused"});
        let step="focus"; try{
        el.scrollIntoView({block:"center"}); el.click(); el.focus(); step="editable-check";
        if(el.isContentEditable){ step="exec";
          const sel=window.getSelection(), range=document.createRange();
          range.selectNodeContents(el); sel.removeAllRanges(); sel.addRange(range);
          let inserted=false;
          try{ inserted=document.execCommand("insertText",false,msg.text||""); }catch(e){ inserted=false; }
          if(!inserted || !(el.innerText||"").includes((msg.text||"").slice(0,40))){
            el.textContent=msg.text||"";
            range.selectNodeContents(el); range.collapse(false);
            sel.removeAllRanges(); sel.addRange(range);
          }
          el.dispatchEvent(new InputEvent("input",{bubbles:true,inputType:"insertText",data:msg.text||""}));
        }else{
          const proto=el.tagName==="TEXTAREA"?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;
          const setter=Object.getOwnPropertyDescriptor(proto,"value")?.set;
          if(setter) setter.call(el,msg.text||""); else el.value=msg.text||"";
        }
        step="dispatch";
        el.dispatchEvent(new Event("input",{bubbles:true}));
        el.dispatchEvent(new Event("change",{bubbles:true}));
        step="submit";
        if(msg.submit){
          if(el.form) el.form.requestSubmit();
          else{
            await new Promise(r=>setTimeout(r,600));
            const btn=document.querySelector('button[aria-label*="Send" i],button[aria-label*="Gửi" i],button.send-button,button[mattooltip*="Send" i]');
            if(btn && !btn.disabled) btn.click();
            else el.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",code:"Enter",keyCode:13,bubbles:true}));
          }
        }
        }catch(e){ return send({ok:false,error:step+": "+e}); }
        return send({ok:true,result:{typed:(msg.text||"").length,selector:msg.selector,url:location.href}});
      }

      if(msg.cmd==="wait_for_selector"){
        const timeout=Math.min(msg.timeout||10000,30000), t0=Date.now();
        while(Date.now()-t0<timeout){
          const el=document.querySelector(msg.selector);
          if(el && (!msg.visible || el.offsetParent!==null))
            return send({ok:true,result:{found:msg.selector,waited_ms:Date.now()-t0,url:location.href}});
          await new Promise(r=>setTimeout(r,250));
        }
        return send({ok:false,error:"timeout waiting "+msg.selector});
      }
      if(msg.cmd==="fill_form"){
        const filled=[],skipped=[];
        for(const [key,val] of Object.entries(msg.fields||{})){
          const el=findField(key);
          if(!el){ skipped.push({key,why:"not found"}); continue; }
          if((el.type||"").toLowerCase()==="password"){ skipped.push({key,why:"password refused"}); continue; }
          el.scrollIntoView({block:"center"}); setValue(el,val); filled.push(key);
        }
        return send({ok:true,result:{filled,skipped,url:location.href}});
      }
      if(msg.cmd==="submit_form"){
        const form=msg.selector?document.querySelector(msg.selector):document.querySelector("form");
        const btn=form?form.querySelector('button[type=submit],input[type=submit],button:not([type])'):null;
        const label=clean(btn?(btn.innerText||btn.value||""):"",100);
        if(BLOCKED_CLICK.test(label)) return send({ok:false,error:"blocked: approval-like submit"});
        if(form){ form.requestSubmit(btn||undefined); }
        else if(btn) btn.click();
        else return send({ok:false,error:"no form/submit found"});
        return send({ok:true,result:{submitted:true,label,url:location.href}});
      }
      if(msg.cmd==="scroll"){
        const amt=msg.pixels!=null?msg.pixels:(msg.pages||1)*window.innerHeight*(msg.direction==="up"?-1:1);
        window.scrollBy({top:amt,behavior:"instant"});
        await new Promise(r=>setTimeout(r,300));
        return send({ok:true,result:{scrollY:Math.round(window.scrollY),height:document.documentElement.scrollHeight,url:location.href}});
      }
      if(msg.cmd==="extract_article"){
        const root=document.querySelector("article")||document.querySelector("main")||
          document.querySelector('[role="main"]')||document.body;
        const paras=[...root.querySelectorAll("p")].map(p=>clean(p.innerText,2000)).filter(t=>t.length>40);
        const text=(paras.length?paras.join("\n\n"):clean(root.innerText,msg.limit||12000)).slice(0,msg.limit||12000);
        return send({ok:true,result:{title:document.title,url:location.href,paragraphs:paras.length,text}});
      }

      if(msg.cmd==="upload_file"){
        const el=document.querySelector(msg.selector||'input[type=file]');
        if(!el||el.type!=="file") return send({ok:false,error:"file input not found"});
        if(!msg.dataBase64) return send({ok:false,error:"no dataBase64 (web.py reads laptop path)"});
        const bin=atob(msg.dataBase64), bytes=new Uint8Array(bin.length);
        for(let i=0;i<bin.length;i++) bytes[i]=bin.charCodeAt(i);
        const file=new File([bytes],msg.filename||"upload.bin",{type:msg.mime||"application/octet-stream"});
        const dt=new DataTransfer(); dt.items.add(file); el.files=dt.files;
        el.dispatchEvent(new Event("input",{bubbles:true}));
        el.dispatchEvent(new Event("change",{bubbles:true}));
        return send({ok:true,result:{uploaded:file.name,size:file.size,files:el.files.length,url:location.href}});
      }
      return send({ok:false,error:"unknown cmd "+msg.cmd});
    }catch(e){ return send({ok:false,error:String(e)}); }
  })();
  return true;
});
}
})(); }
