// Linh Web background v0.3: websocket push primary, polling fallback.
// WS keeps MV3 SW alive (message activity resets idle timer, Chrome 116+);
// bridge pings every 20s. If WS drops, short-poll loop takes over until
// reconnect. Boss toggle checked fresh per command. No auto-approve:
// content.js click_selector still refuses approval-like buttons.
const BRIDGE = "http://127.0.0.1:8792";
const WS_URL = "ws://127.0.0.1:8792/ws";
let polling = false, ws = null, wsReady = false, reconnectTimer = null;
async function enabled(){
  const s = await chrome.storage.local.get({enabled:false});
  return !!s.enabled;
}
async function targetTab(){
  const tabs = await chrome.tabs.query({active:true,lastFocusedWindow:true});
  const web = t => t && t.id && t.url && /^https?:/.test(t.url);
  if(web(tabs[0])) return tabs[0];
  const all = await chrome.tabs.query({});
  return all.find(t=>web(t)&&t.active) || all.find(web) || tabs[0];
}
async function run(cmd){
  if(cmd.cmd === "navigate"){
    const tab = await targetTab();
    if(tab?.id) await chrome.tabs.update(tab.id,{url:cmd.url});
    else await chrome.tabs.create({url:cmd.url});
    return {ok:true,result:{navigated:cmd.url}};
  }
  if(cmd.cmd === "open_tab"){
    const tab = await chrome.tabs.create({url:cmd.url, active:cmd.active!==false});
    return {ok:true,result:{tabId:tab.id,url:cmd.url}};
  }
  if(cmd.cmd === "screenshot_small"){
    const tab = await targetTab();
    const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId,{format:"jpeg",quality:35});
    let out=dataUrl;
    try{ // downscale to <=800px wide to save tokens
      const blob=await (await fetch(dataUrl)).blob();
      const bmp=await createImageBitmap(blob);
      const scale=Math.min(1,800/bmp.width);
      const cv=new OffscreenCanvas(Math.round(bmp.width*scale),Math.round(bmp.height*scale));
      cv.getContext("2d").drawImage(bmp,0,0,cv.width,cv.height);
      const small=await cv.convertToBlob({type:"image/jpeg",quality:0.5});
      const buf=new Uint8Array(await small.arrayBuffer());
      let bin=""; for(let i=0;i<buf.length;i+=8192) bin+=String.fromCharCode(...buf.subarray(i,i+8192));
      out="data:image/jpeg;base64,"+btoa(bin);
    }catch(e){}
    return {ok:true,result:{dataUrl:out,bytes:out.length,note:"optional, token-heavy; prefer text"}};
  }
  if(cmd.cmd === "get_tabs"){
    const tabs = await chrome.tabs.query({});
    return {ok:true,result:{tabs:tabs.map(t=>({id:t.id,title:t.title,url:t.url,active:t.active}))}};
  }
  const tab = cmd.tabId ? await chrome.tabs.get(cmd.tabId) : await targetTab();
  if(!tab?.id || !/^https?:/.test(tab.url||""))
    return {ok:false,error:"no web tab (open a normal http/https page)"};
  try{
    return await chrome.tabs.sendMessage(tab.id, cmd);
  }catch(e){
    await chrome.scripting.executeScript({target:{tabId:tab.id},files:["content.js"]});
    return await chrome.tabs.sendMessage(tab.id, cmd);
  }
}
async function handle(cmd){
  const en = await enabled();
  let out;
  if(!en) out = {ok:false,error:"disabled by Boss toggle in Linh Web popup"};
  else { try{ out = await run(cmd); }catch(e){ out={ok:false,error:String(e)}; } }
  const msg = {type:"result", id:cmd.id, ...out};
  if(wsReady && ws && ws.readyState === WebSocket.OPEN){
    try{ ws.send(JSON.stringify(msg)); return; }catch(e){}
  }
  await fetch(BRIDGE+"/result",{method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify(msg)});
}
function connectWS(){
  if(ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
  try{ ws = new WebSocket(WS_URL); }catch(e){ scheduleReconnect(); return; }
  ws.onopen = async ()=>{
    wsReady = true;
    try{ ws.send(JSON.stringify({type:"hello", enabled: await enabled()})); }catch(e){}
  };
  ws.onmessage = ev=>{
    let cmd; try{ cmd = JSON.parse(ev.data); }catch(e){ return; }
    if(cmd && cmd.id && cmd.cmd) handle(cmd);
  };
  ws.onclose = ()=>{ wsReady = false; ws = null; pollLoop(); scheduleReconnect(); };
  ws.onerror = ()=>{ try{ ws.close(); }catch(e){} };
}
function scheduleReconnect(){
  if(reconnectTimer) return;
  reconnectTimer = setTimeout(()=>{ reconnectTimer = null; connectWS(); }, 2000);
}
async function pollLoop(){
  if(polling) return; polling = true;
  try{
    while(!wsReady){
      try{
        const en = await enabled();
        const r = await fetch(BRIDGE+"/poll?wait=8&src=sw&enabled="+(en?1:0), {cache:"no-store"});
        if(r.ok){
          const cmd = await r.json();
          if(cmd && cmd.id) await handle(cmd);
        }
      }catch(e){ await new Promise(r=>setTimeout(r,3000)); }
      await new Promise(r=>setTimeout(r,100));
    }
  }finally{ polling=false; }
}
function wake(){
  chrome.alarms.create("linh-poll",{periodInMinutes:0.5});
  connectWS();
  if(!wsReady) pollLoop();
}
chrome.runtime.onInstalled.addListener(wake);
chrome.runtime.onStartup.addListener(wake);
chrome.alarms.onAlarm.addListener(a=>{ if(a.name==="linh-poll") wake(); });
chrome.storage.onChanged.addListener(async (chg, area)=>{
  if(area==="local" && chg.enabled && wsReady && ws){
    try{ ws.send(JSON.stringify({type:"hello", enabled: !!chg.enabled.newValue})); }catch(e){}
  }
});
chrome.runtime.onMessage.addListener((msg,_sender,send)=>{
  (async()=>{
    try{
      if(msg.type==="bridge_health"){
        wake();
        const r=await fetch(BRIDGE+"/health"); return send(await r.json());
      }
      return send({error:"unknown msg"});
    }catch(e){ return send({error:String(e)}); }
  })();
  return true;
});
wake();
