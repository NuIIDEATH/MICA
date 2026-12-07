// ====== utils.js ======
// ============================================================
function escHtml(s){return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;')}
function highlightSV(el,code){
  if(!el)return;
  if(!code){el.innerHTML='<span class="no-content">No source available.</span>';return;}
  if(el.dataset.needsHighlight==='0'&&el.textContent===code)return;
  delete el.dataset.needsHighlight;
  el.textContent=code;
  if(code.length>200000)return;
  requestAnimationFrame(()=>{
    requestAnimationFrame(()=>{
      if(typeof Prism==='undefined')return;
      const lang=Prism.languages.verilog||Prism.languages.clike;
      el.innerHTML=Prism.highlight(code,lang,'verilog');
    });
  });
}
function toast(msg,type='info',duration=2500){
  const t=document.getElementById('toast');
  t.textContent=msg;t.className=type+' show';
  clearTimeout(t._tid);t._tid=setTimeout(()=>t.className='',duration);
}
const _TIPS=[
  'Tip: Drag a module from the module list onto the canvas to instantiate it',
  'Tip: Ctrl+click instances to select multiple at once',
  'Tip: Drag a group header from one instance to another to auto-connect all ports',
  'Tip: Ctrl+G runs auto-group on selected instances',
  'Tip: Press Delete to remove selected connections or instances',
  'Tip: Press Escape to cancel a connection you\'re drawing',
  'Tip: Ctrl+D to duplicate the selected instance',
  'Tip: Ctrl+A to select all instances on the canvas',
  'Tip: Right-click an instance for quick actions (Duplicate, Auto Group, Delete)',
  'Tip: Right-click a connected port dot to jump to the connected instance',
  'Tip: Right-click a waypoint dot to delete it; drag it to continue the route',
  'Tip: Use the bus connection panel to filter, batch-add, or recover connections',
  'Tip: Select two instances and click Auto Connect to connect ports',
  'Tip: Ctrl+click modules in the list to drag multiple onto the canvas',
  'Tip: Drag the corner handles of a wrapper to resize it',
  'Tip: Click the minimap to quickly navigate to any area of the canvas',
  'Tip: Custom protocols can be defined in Configuration → Custom Protocol',
  'Tip: Export modes: Auto picks .sv or ZIP based on module count',
  'Tip: Channel-aware splitting separates AXI write (WR) and read (RD) channels',
  'Tip: Click Auto Layout in the toolbar to arrange instances',
  'Tip: Drag a port onto a user module\'s drop area to auto-create and connect',
  'Tip: Ctrl+scroll zooms, Shift+scroll pans horizontally',
  'Tip: Click a wrapper in the Outline panel to expand/collapse its children',
  'Tip: Use Ctrl+Z to undo the last action, Ctrl+Y to redo',
  'Tip: Click a module in the module list to view its RTL source',
  'Tip: Tie values let you set unconnected inputs to 0, 1, top-level, or user-defined',
  'Tip: User-defined modules can be spliced into existing connections',
  'Tip: Drag the bottom panel resizer to resize the source/view area',
  'Tip: Protocol groups show role (master/slave/monitor) — use it for correct auto-connect',
  'Tip: Click the 🧹 Clear button in the tie section to remove all ties',
  'Tip: The minimap shows a live preview — green dots are connected ports',
  'Tip: Use the bus connection panel\'s filter to quickly find specific signals',
  'Tip: Save and Load your workspace as JSON to resume later',
  'Tip: Select instances and click Add Wrap to group them into a sub-module',
  'Tip: Toggle all port groups expanded or collapsed with the Toggle All Groups button',
  'Tip: Switch to Select mode to draw a selection rectangle around instances',
  'Tip: Click Fit to view to zoom the canvas to show all instances',
  'Tip: Type in the module filter to quickly find modules by name',
  'Tip: Switch between Source, Output, Outline, Log, and Errors tabs in the bottom panel',
  'Tip: Switch between Dark and Light themes in Configuration',
  'Tip: Toggle the background grid on or off in Configuration',
  'Tip: Configure top-level port naming in Configuration → Top Signal Arrangement',
  'Tip: Check the Errors tab for validation warnings before export',
  'Tip: Click the MICA logo in the toolbar to view version info and credits',
];
let _tipIdx=Math.floor(Math.random()*_TIPS.length);
function showTip(){
  const el=document.getElementById('bottom-tips');
  if(!el)return;
  el.style.display='block';
  document.getElementById('tip-text').textContent=_TIPS[_tipIdx];
}
function nextTip(){
  _tipIdx=(_tipIdx+1)%_TIPS.length;
  showTip();
}
function logMsg(msg){
  const el=document.getElementById('bottom-log');
  const time=new Date().toLocaleTimeString();
  if(el.querySelector('.no-content'))el.innerHTML='';
  el.innerHTML+=`[${time}] ${escHtml(msg)}\n`;
  el.scrollTop=el.scrollHeight;
}
// File loading - placed early for inline handler access
function loadFiles(files){
  const proms=[];
  for(const f of files){
    proms.push(new Promise(res=>{
      const r=new FileReader();r.onload=()=>{try{parser.parseFile(f.name,r.result)}catch(e){console.error(e)}res();};r.readAsText(f);
    }));
  }
  Promise.all(proms).then(()=>{refreshModuleList();updateBottomSource();_deferHighlight();const n=Object.keys(parser.modules).length;toast(`Loaded ${files.length} file(s), ${n} module(s)`,'success');logMsg(`Loaded ${files.length} file(s) → ${n} module(s)`);});
}
let selModKeys=new Set(); // multi-selected modules (Ctrl+click)
function refreshModuleList(){
  const tree=document.getElementById('module-tree'),fl=document.getElementById('file-list');
  const mods=parser.getModules();
  const files=new Set([
    ...Object.keys(parser.sourceFiles||{}).filter(f=>f!=='__user__'),
    ...mods.map(m=>m.filename).filter(f=>f&&f!=='__user__'),
  ]);
  fl.innerHTML='';
  let flHTML='';
  for(const f of files){
    const fm=mods.filter(m=>m.filename===f);
    const badge=fm.length>0?`${fm.length}m`:'pkg';
    flHTML+=`<div class="file-item" onclick="showSourceFile('${escHtml(f)}')" data-tip="Click to view source">📄 ${escHtml(f)} <span style="font-size:10px;color:#666">${badge}</span><span class="del-btn" onclick="event.stopPropagation();removeFile('${escHtml(f)}')">&times;</span></div>`;
  }
  fl.innerHTML=flHTML;
  tree.innerHTML='';mods.sort((a,b)=>a.name.localeCompare(b.name));
  for(const mod of mods){
    if(mod.key.startsWith('__user__::'))continue;
    const div=document.createElement('div');div.className='mod-item';div.draggable=true;
    div.dataset.modName=mod.name.toLowerCase();div.dataset.key=mod.key;
    if(selModKeys.has(mod.key))div.classList.add('mod-selected');
    div.innerHTML=`<span>${mod.isInterface?'🔌':'💠'}</span> ${escHtml(mod.name)} <span class="mod-badge">${mod.isInterface?(mod.modports?Object.keys(mod.modports).length+'mp':'if'):mod.ports.length+'p'}</span>`;
    div.addEventListener('dragstart',e=>{
      // If this module is in multi-select, drag all selected
      const keys=selModKeys.size>0&&selModKeys.has(mod.key)?[...selModKeys]:[mod.key];
      e.dataTransfer.setData('text/plain',JSON.stringify(keys));e.dataTransfer.effectAllowed='copy';
      const g=document.createElement('div');g.className='drag-ghost';g.textContent=keys.length>1?keys.length+' modules':mod.name;document.body.appendChild(g);
      e.dataTransfer.setDragImage(g,0,0);setTimeout(()=>g.remove(),100);
    });
    div.addEventListener('click',e=>{
      if(e.target.closest('.mod-badge'))return;
      if(e.ctrlKey||e.metaKey){
        if(selModKeys.has(mod.key))selModKeys.delete(mod.key);
        else selModKeys.add(mod.key);
        refreshModuleList();
      }else{
        selModKeys.clear();refreshModuleList();
        showModuleSource(mod);
      }
    });
    tree.appendChild(div);
  }
}
function filterModuleList(){
  const q=document.getElementById('module-search').value.trim();
  const tree=document.getElementById('module-tree');
  let re=null;if(q)try{re=new RegExp(q,'i')}catch(e){}
  tree.querySelectorAll('.mod-item').forEach(el=>{
    const name=el.dataset.modName||'';
    el.style.display=(!re||re.test(name))?'':'none';
  });
}
function removeFile(fn){
  const ks=Object.keys(parser.modules).filter(k=>k.startsWith(fn+'::'));
  const affected=Object.values(instances).filter(inst=>ks.includes(inst.moduleKey));
  if(affected.length>0&&!confirm(`Remove ${fn} and delete ${affected.length} instance(s) that reference it from the canvas?`))return;
  saveSnapshot({includeParser:true});
  const affectedKeys=new Set(ks);
  for(const inst of affected)deleteInstance(inst.id,{skipSnapshot:true});
  for(const k of ks){delete parser.modules[k];if(typeof corpus!=='undefined'&&corpus)corpus.removeModule(k);}delete parser.sourceFiles[fn];
  parser.packages={};
  if(typeof parser._parsePackages==='function'){
    for(const code of Object.values(parser.sourceFiles||{})){
      parser._parsePackages(parser._stripCommentsPreserve(parser._preprocess(code||'')));
    }
  }
  for(const inst of Object.values(instances))inst.invalidateMeta?.();
  refreshModuleList();updateBottomSource();renderAllInstances();
  toast(`Removed ${fn}${affected.length?` and ${affected.length} instance(s)`:''}`,'info');
  logMsg(`Removed file: ${fn}${affected.length?`, deleted ${affected.length} instance(s)`:''}`);
}
function showSourceFile(fn){
  document.querySelectorAll('#bottom-tabs .btab').forEach(t=>t.classList.remove('active'));
  document.querySelector('#bottom-tabs .btab[data-tab="source"]').classList.add('active');
  document.getElementById('bottom-source').style.display='block';
  document.getElementById('bottom-output').style.display='none';
  document.getElementById('bottom-log').style.display='none';
  document.getElementById('bottom-outline').style.display='none';
  const tp=document.getElementById('bottom-topports');if(tp)tp.style.display='none';
  document.getElementById('bottom-errors').style.display='none';
  if(!bottomVisible){document.getElementById('bottom-panel').style.display='flex';bottomVisible=true;}
  if(parser.sourceFiles[fn]){highlightSV(document.getElementById('bottom-source').querySelector('code'),parser.sourceFiles[fn]);}
}
function showModuleSource(modDef){
  document.querySelectorAll('#bottom-tabs .btab').forEach(t=>t.classList.remove('active'));
  document.querySelector('#bottom-tabs .btab[data-tab="source"]').classList.add('active');
  document.getElementById('bottom-source').style.display='block';
  document.getElementById('bottom-output').style.display='none';
  document.getElementById('bottom-log').style.display='none';
  document.getElementById('bottom-errors').style.display='none';
  document.getElementById('bottom-outline').style.display='none';
  const tp=document.getElementById('bottom-topports');if(tp)tp.style.display='none';
  if(!bottomVisible){document.getElementById('bottom-panel').style.display='flex';bottomVisible=true;}
  const el=document.getElementById('bottom-source');
  const fullSrc=parser.sourceFiles[modDef.filename];
  highlightSV(el.querySelector('code'),fullSrc||'');
  if(fullSrc&&modDef.srcPos!=null){
    const pos=modDef.srcPos;
    setTimeout(()=>{
      const ratio=pos/fullSrc.length;
      const container=document.getElementById('bottom-content');
      if(container)container.scrollTop=ratio*container.scrollHeight;
    });
  }
}
function showModuleSourceQuiet(modDef){
  const el=document.getElementById('bottom-source');
  const fullSrc=parser.sourceFiles[modDef.filename];
  highlightSV(el.querySelector('code'),fullSrc||'');
  if(fullSrc&&modDef.srcPos!=null){
    const pos=modDef.srcPos;
    setTimeout(()=>{
      const ratio=pos/fullSrc.length;
      const container=document.getElementById('bottom-content');
      if(container)container.scrollTop=ratio*container.scrollHeight;
    });
  }
}
let _highlightTimer=null;
function _deferHighlight(){
  clearTimeout(_highlightTimer);
  _highlightTimer=setTimeout(()=>{
    const code=document.querySelector('#bottom-source code');
    if(code&&code.dataset.needsHighlight==='1'){
      const txt=code.textContent;
      if(txt&&txt.length<=200000&&typeof Prism!=='undefined'){
        const lang=Prism.languages.verilog||Prism.languages.clike;
        code.innerHTML=Prism.highlight(txt,lang,'systemverilog');
        code.dataset.needsHighlight='0';
      }
    }
  },500);
}
function updateBottomSource(){
  const code=document.querySelector('#bottom-source code');
  if(!code)return;
  const fns=Object.keys(parser.sourceFiles);
  if(fns.length===0){code.innerHTML='<span class="no-content">No files loaded.</span>';return;}
  // Only highlight if source tab is visible; otherwise just store text
  const srcTab=document.querySelector('#bottom-tabs .btab[data-tab="source"]');
  const isVisible=srcTab&&srcTab.classList.contains('active');
  let txt='';
  for(const fn of fns){txt+=`// ========== ${fn} ==========\n${parser.sourceFiles[fn]}\n\n`;}
  if(isVisible){
    highlightSV(code,txt);
  }else{
    code.textContent=txt;
    code.dataset.needsHighlight='1';
  }
}
// [v3.1 1.4] OS File Drag-and-Drop Import (.v/.sv/.vh/.svh RTL & .json Workspace)
(function _initOsFileDrop(){
  const hasFiles=e=>Array.from(e.dataTransfer?.types||[]).includes('Files');
  window.addEventListener('dragover',e=>{if(hasFiles(e))e.preventDefault();});
  window.addEventListener('drop',e=>{if(hasFiles(e))e.preventDefault();});
  const lp=document.getElementById('left-panel');
  if(!lp)return;
  let dragDepth=0;
  lp.addEventListener('dragenter',e=>{
    if(!hasFiles(e))return;
    e.preventDefault();dragDepth++;lp.classList.add('drop-highlight');
  });
  lp.addEventListener('dragover',e=>{
    if(!hasFiles(e))return;
    e.preventDefault();e.dataTransfer.dropEffect='copy';lp.classList.add('drop-highlight');
  });
  lp.addEventListener('dragleave',e=>{
    if(!hasFiles(e))return;
    dragDepth=Math.max(0,dragDepth-1);
    if(dragDepth===0)lp.classList.remove('drop-highlight');
  });
  lp.addEventListener('drop',e=>{
    if(!hasFiles(e))return;
    e.preventDefault();e.stopPropagation();dragDepth=0;lp.classList.remove('drop-highlight');
    const all=[...(e.dataTransfer?.files||[])];
    const jsonFile=all.find(f=>/\.json$/i.test(f.name));
    const rtlFiles=all.filter(f=>/\.(v|sv|vh|svh)$/i.test(f.name));
    if(jsonFile&&typeof loadWorkspaceFromFile==='function')loadWorkspaceFromFile(jsonFile);
    if(rtlFiles.length>0)loadFiles(rtlFiles);
    if(!jsonFile&&rtlFiles.length===0)toast('Drop .v/.sv/.vh/.svh or .json files','info');
  });
})();
