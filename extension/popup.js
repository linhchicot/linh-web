const btn=document.getElementById("toggle"), st=document.getElementById("status");
async function render(){
  const s=await chrome.storage.local.get({enabled:false});
  btn.textContent=s.enabled?"BẬT":"TẮT";
  btn.className=s.enabled?"on":"off";
  try{ const j=await chrome.runtime.sendMessage({type:"bridge_health"}); if(j.error) throw new Error(j.error);
    st.textContent="Bridge: sống · extension "+(j.extension_seen?"đã nối":"chưa nối");
  }catch(e){ st.textContent="Bridge: chưa chạy (start-bridge.bat)"; }
}
btn.onclick=async()=>{ const s=await chrome.storage.local.get({enabled:false});
  await chrome.storage.local.set({enabled:!s.enabled}); render(); };
render();
