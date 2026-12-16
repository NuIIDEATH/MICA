// ============================================================
// FILE INPUT
// ============================================================
document.getElementById('btn-toggle-all-groups').addEventListener('click',()=>{
  const ids=Object.keys(instances);if(ids.length===0)return;
  const anyExpanded=Object.values(instances).some(i=>
    i.portGroups.some(g=>!g._collapsed)
    ||(i.clocks?.length>0&&!i._clkCollapsed)
    ||(i.resets?.length>0&&!i._rstCollapsed)
  );
  const hasActiveBusWaypoint=(instId,groupName)=>[...document.querySelectorAll('.waypoint-dot')]
    .some(dot=>dot._busSrc===instId&&dot._busGrp===groupName);
  for(const [id,inst] of Object.entries(instances)){
    for(const g of inst.portGroups){
      if(anyExpanded&&hasActiveBusWaypoint(id,g.name))continue;
      g._collapsed=anyExpanded;
    }
    if(inst.clocks?.length>0){
      inst._clkCollapsed=anyExpanded;
      if(inst.clockGroups)for(const cg of inst.clockGroups)cg._collapsed=anyExpanded;
    }
    if(inst.resets?.length>0){
      inst._rstCollapsed=anyExpanded;
      if(inst.resetGroups)for(const rg of inst.resetGroups)rg._collapsed=anyExpanded;
    }
  }
  const btn=document.getElementById('btn-toggle-all-groups');
  const label=anyExpanded?'📖 Expand':'📘 Collapse';
  btn.dataset.full=label;
  const split=label.indexOf(' ');
  btn.firstChild.nodeValue=label.slice(0,split);
  btn.querySelector('.tb-label').textContent=label.slice(split);
  renderAllInstances();updateProps();
  toast(`All groups ${anyExpanded?'collapsed':'expanded'}`,'info');
});
document.getElementById('btn-auto-group').addEventListener('click',autoGroupSelected);
// ============================================================
// KEYBOARD
// ============================================================
function showAbout(){
  const ex=document.querySelector('.modal-overlay');if(ex)ex.remove();
  const ov=document.createElement('div');ov.className='modal-overlay';
  const el=document.createElement('div');el.className='modal';
  el.style.maxWidth='540px';
  el.innerHTML=`<div style="text-align:center;padding:8px 0 16px">
      <div style="font-size:32px;margin-bottom:4px">🪨</div>
      <h3 style="margin:0 0 4px;font-size:18px">MICA</h3>
      <p style="font-size:11px;color:var(--accent2);margin:0">Module Instantiate &amp; Connect Assistant</p>
      <p style="font-size:10px;color:#666;margin:6px 0 0">MICA is a lightweight Verilog integration platform. It streamlines RTL front-end workflows by enabling seamless module instantiation, intelligent signal grouping, and automated connectivity.</p>
    </div>
    <div style="background:var(--bg2);border-radius:8px;padding:12px 16px;margin-bottom:12px">
      <p style="font-weight:600;color:var(--accent);margin:0 0 8px;font-size:12px">📜 MIT License</p>
      <p style="font-size:10px;line-height:1.6;margin:0;color:var(--text)">Copyright © 2026 NullDEATH☆ &lt;luyuhang1577@gmail.com&gt;</p>
      <p style="font-size:10px;line-height:1.6;margin:4px 0 0;color:#888">Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:</p>
      <p style="font-size:10px;line-height:1.6;margin:4px 0 0;color:#888">The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.</p>
      <p style="font-size:10px;line-height:1.6;margin:4px 0 0;color:#888">THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.</p>
    </div>
    <div style="background:var(--bg2);border-radius:8px;padding:12px 16px;margin-bottom:12px">
      <p style="font-weight:600;color:var(--accent);margin:0 0 4px;font-size:12px">📚 Third-Party Notices</p>
      <p style="font-size:10px;color:#888;margin:0 0 8px">This software uses the following open-source packages. We acknowledge the contributions of the following projects:</p>
      <div style="display:flex;flex-direction:column;gap:6px">
        <div style="font-size:10px;color:var(--text);display:flex;align-items:center;gap:8px"><span style="background:var(--success);color:#fff;font-size:9px;padding:1px 6px;border-radius:3px;flex-shrink:0">MIT</span><span>fflate 0.8.2 © 2020 Arjun Barrett</span></div>
        <div style="font-size:10px;color:var(--text);display:flex;align-items:center;gap:8px"><span style="background:var(--success);color:#fff;font-size:9px;padding:1px 6px;border-radius:3px;flex-shrink:0">MIT</span><span>Prism.js 1.29.0 © 2012 Lea Verou</span></div>
        <div style="font-size:10px;color:var(--text);display:flex;align-items:center;gap:8px"><span style="background:var(--success);color:#fff;font-size:9px;padding:1px 6px;border-radius:3px;flex-shrink:0">MIT</span><span>Prism One Dark theme — prism-themes</span></div>
      </div>
    </div>
    <div class="modal-actions"><button onclick="this.closest('.modal-overlay').remove()">Close</button></div>`;
  ov.appendChild(el);
  document.body.appendChild(ov);ov.addEventListener('click',e=>{if(e.target===ov)ov.remove();});
}
function showModal(title,content,actionsHtml){
  const ex=document.querySelector('.modal-overlay');if(ex)ex.remove();
  const ov=document.createElement('div');ov.className='modal-overlay';
  if(actionsHtml!==undefined){
    ov.innerHTML=`<div class="modal"><h3>${escHtml(title)}</h3><div class="modal-body">${content}</div><div class="modal-actions">${actionsHtml}</div></div>`;
  }else{
    ov.innerHTML=`<div class="modal"><h3>${escHtml(title)}</h3><textarea readonly>${escHtml(content)}</textarea>
      <div class="modal-actions"><button onclick="navigator.clipboard.writeText(this.closest('.modal').querySelector('textarea').value);toast('Copied!','success')">📋 Copy</button>
      <button class="primary" onclick="this.closest('.modal-overlay').remove()">Close</button></div></div>`;
  }
  document.body.appendChild(ov);ov.addEventListener('click',e=>{if(e.target===ov)ov.remove();});
  return ov;
}
