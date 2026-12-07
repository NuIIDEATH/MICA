// ====== state.js ======
// ============================================================
const parser=new VerilogParser(); const grouper=new PortGrouper();
let instances={}; let connections=[]; let selectedId=null;
let multiSelected=new Set(); let selectedConnId=null; // single connection selection for deletion
let zoom=1, panX=0, panY=0; let nextId=1; let wrappers=[],selectedWrapper=null;
let wrapperIdCounter=0;
let userModuleIdx=0;
function addWrapperBox(){
  saveSnapshot();
  rebuildWrapperHierarchy(); // ensure parent relationships and sizes are current
  const selIds=getSelectedIds();
  let x=100,y=100,w=500,h=350;
  if(selIds.size>0){
    // Find wrappers that contain EXACTLY the selected instances (and nothing else)
    const exactWrappers=wrappers.filter(cw=>cw.instances.size===selIds.size&&[...cw.instances].every(id=>selIds.has(id)));
    // Find the highest-level (most ancestral) among them
    let topW=null;
    if(exactWrappers.length>0){
      const depth=w=>{let d=0,p=w.parent;while(p){d++;const pw=wrappers.find(x=>x.id===p);if(!pw)break;p=pw.parent;}return d;};
      exactWrappers.sort((a,b)=>depth(a)-depth(b)); // shallow first
      topW=exactWrappers[0];
    }
    if(topW){
      const pad=30;x=topW.x-pad;y=topW.y-pad;w=topW.w+pad*2;h=topW.h+pad*2;
    }else{
      let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
      for(const id of selIds){
        const inst=instances[id];if(!inst)continue;
        const dom=document.getElementById('inst-'+id);
        const iw=dom?dom.getBoundingClientRect().width/zoom:220;
        const ih=dom?dom.getBoundingClientRect().height/zoom:60;
        minX=Math.min(minX,inst.x);minY=Math.min(minY,inst.y);
        maxX=Math.max(maxX,inst.x+iw);maxY=Math.max(maxY,inst.y+ih);
      }
      if(minX<Infinity){const pad=30;x=minX-pad;y=minY-pad;w=maxX-minX+pad*2;h=maxY-minY+pad*2;}
    }
  }
  // Prevent header overlap with existing wrappers
  const HEADER_H=30,MIN_GAP=5;
  var maxAttempts=10;
  for(var attempt=0;attempt<maxAttempts;attempt++){
    var overlap=false;
    for(var wi=0;wi<wrappers.length;wi++){
      var ow=wrappers[wi];
      if(!(x+w+MIN_GAP<=ow.x||ow.x+ow.w+MIN_GAP<=x||y+HEADER_H+MIN_GAP<=ow.y||ow.y+HEADER_H+MIN_GAP<=y)){
        overlap=true;break;
      }
    }
    if(!overlap)break;
    y-=HEADER_H+MIN_GAP;h+=HEADER_H+MIN_GAP;
  }
  // If instances are inside a parent wrapper, ensure new wrapper doesn't cover its header
  let commonParent=null;
  for(const id of selIds){
    for(const pw of wrappers){
      if(pw.instances.has(id)){
        if(!commonParent)commonParent=pw;
        else if(commonParent!==pw){commonParent=null;break;}
      }
    }
    if(!commonParent)break;
  }
  if(commonParent){
    const bottom=y+h;
    y=Math.max(y,commonParent.y+30);
    h=Math.max(80,bottom-y);
  }
  const wObj={
    id:'wrap_'+(wrapperIdCounter++),
    name:'wrapper_'+wrapperIdCounter,
    instanceName:'u_wrapper_'+wrapperIdCounter,
    x,y,w,h,
    instances:new Set(selIds),
    parent:null,
    collapsed:false,
    portRenames:{},
    params:[]
  };
  wrappers.push(wObj);
  rebuildWrapperHierarchy();
  selectedWrapper=wObj;
  renderWrappers();renderAllInstances();updateProps();
  toast(`Wrapper "${wObj.instanceName}" added`,'success');
  logMsg(`Added wrapper: ${wObj.instanceName} (${selIds.size} inst)`);
}
function toggleWrapperCollapse(wid){
  const w=wrappers.find(x=>x.id===wid);if(!w)return;
  saveSnapshot();
  w.collapsed=!w.collapsed;
  renderWrappers();renderAllInstances();renderAllConnectionsRaf();updateProps();
}
function renderWrappers(){
  instancesLayer.querySelectorAll('.wrapper-box').forEach(d=>d.remove());
  // Sort by depth: innermost (deepest nesting) rendered last = on top
  function depth(w){let d=0;let p=w.parent;const seen=new Set();while(p){if(seen.has(p))break;seen.add(p);d++;const pw=wrappers.find(x=>x.id===p);if(!pw)break;p=pw.parent;}return d;}
  function hasCollapsedAncestor(w){let p=w.parent;const seen=new Set();while(p&&!seen.has(p)){seen.add(p);const pw=wrappers.find(x=>x.id===p);if(!pw)break;if(pw.collapsed)return true;p=pw.parent;}return false;}
  const sorted=[...wrappers].sort((a,b)=>depth(a)-depth(b));
  for(const w of sorted){
    if(hasCollapsedAncestor(w))continue;
    const div=document.createElement('div');
    div.className='wrapper-box'+(w.collapsed?' wrapper-collapsed':'');div.id=w.id;
    div.style.left=w.x+'px';div.style.top=w.y+'px';
    div.style.width=(w.collapsed?Math.min(w.w,260):w.w)+'px';
    if(!w.collapsed)div.style.height=w.h+'px';
    let bodyHtml='';
    if(w.collapsed&&typeof computeWrapperBoundaryPorts==='function'){
      const bPorts=computeWrapperBoundaryPorts(w);
      const leftP=bPorts.filter(ep=>ep.direction!=='output');
      const rightP=bPorts.filter(ep=>ep.direction==='output');
      const rows=Math.max(leftP.length,rightP.length,1);
      let rowsHtml='';
      for(let i=0;i<rows;i++){
        const lp=leftP[i],rp=rightP[i];
        rowsHtml+=`<div class="wrap-port-row">
          <div class="wrap-port-l">${lp?`<span class="wrap-dot" data-wrap-port="${escHtml(lp.autoName)}" style="background:var(--port-${lp.direction==='input'?'in':'inout'})"></span><span title="${escHtml(lp.autoName)}">${escHtml(lp.portName)}${lp.width?' '+escHtml(lp.width):''}</span>`:''}</div>
          <div class="wrap-port-r">${rp?`<span title="${escHtml(rp.autoName)}">${escHtml(rp.portName)}${rp.width?' '+escHtml(rp.width):''}</span><span class="wrap-dot" data-wrap-port="${escHtml(rp.autoName)}" style="background:var(--port-out)"></span>`:''}</div>
        </div>`;
      }
      bodyHtml=`<div class="wrapper-bbox-body">${rowsHtml}</div>`;
    }
    div.innerHTML=`<div class="wrapper-header"><span class="wrapper-collapse" onclick="event.stopPropagation();toggleWrapperCollapse('${w.id}')" title="Collapse/Expand black-box" style="cursor:pointer;margin-right:4px;font-size:10px">${w.collapsed?'▶':'▼'}</span><span class="wrapper-name" contenteditable="true">${escHtml(w.instanceName)}</span><span class="wrapper-type" contenteditable="true">${escHtml(w.name)}</span><span style="font-size:9px;color:#666;margin-left:4px">${wrapperTotalInsts(w)} inst</span><span style="font-size:11px;color:#888;cursor:pointer;margin-left:4px;padding:1px 3px;border-radius:3px;line-height:1" class="wrapper-sel-all" onmouseover="this.style.background='rgba(97,175,239,.15)';this.style.color='var(--accent)'" onmouseout="this.style.background='transparent';this.style.color='#888'" onclick="event.stopPropagation();selectAllInWrapper('${w.id}',event.ctrlKey||event.metaKey)" title="Select all (Ctrl+click to add)">🎯</span><span class="wrapper-del" title="Delete wrapper">&times;</span></div>
      ${bodyHtml}
      ${w.collapsed?'':'<div class="wrapper-resize-se"></div><div class="wrapper-resize-sw"></div><div class="wrapper-resize-ne"></div><div class="wrapper-resize-nw"></div>'}`;
    // Click to select wrapper
    div.addEventListener('mousedown',e=>{
      if(e.target.closest('.wrapper-del')||e.target.closest('.wrapper-name')||e.target.closest('.wrapper-type')||e.target.closest('.wrapper-resize')||e.target.closest('.wrapper-sel-all')||e.target.closest('.wrapper-collapse'))return;
      selectedWrapper=w;
      selectedId=null;multiSelected.clear();
      document.querySelectorAll('.instance').forEach(d=>d.classList.remove('selected','multi-selected'));
      updateProps();
    });
    // Blur handlers for both fields
    div.querySelector('.wrapper-name').addEventListener('blur',()=>{
      const nn=div.querySelector('.wrapper-name').textContent.trim();
      if(nn&&nn!==w.instanceName){saveSnapshot();w.instanceName=nn;}
      renderWrappers();updateProps();
    });
    div.querySelector('.wrapper-type').addEventListener('blur',()=>{
      const nt=div.querySelector('.wrapper-type').textContent.trim();
      if(nt&&nt!==w.name){
        saveSnapshot();
        w.name=nt;
        w.instanceName='u_'+nt.toLowerCase().replace(/[^a-z0-9_]/g,'_');
        renderWrappers();updateProps();
      }
    });
    // Drag header
    const hdr=div.querySelector('.wrapper-header');
    hdr.addEventListener('mousedown',e=>{
      if(e.target.closest('.wrapper-del')||e.target.closest('.wrapper-name')||e.target.closest('.wrapper-type')||e.target.closest('.wrapper-resize')||e.target.closest('.wrapper-sel-all')||e.target.closest('.wrapper-collapse'))return;
      e.stopPropagation();e.preventDefault();
      selectedWrapper=w;selectedId=null;multiSelected.clear();
      document.querySelectorAll('.instance').forEach(d=>d.classList.remove('selected','multi-selected'));
      updateProps();
      dragInfo={type:'wrapper',wrapper:w,startSX:e.clientX,startSY:e.clientY,origX:w.x,origY:w.y};
      initWrapperDrag(w,dragInfo);
    });
    // Delete
    div.querySelector('.wrapper-del').addEventListener('click',e=>{
      e.stopPropagation();deleteWrapper(w);
    });
    // Resize handles
    div.querySelectorAll('.wrapper-resize-se,.wrapper-resize-sw,.wrapper-resize-ne,.wrapper-resize-nw').forEach(handle=>{
      handle.addEventListener('mousedown',e=>{
        e.stopPropagation();e.preventDefault();
        dragInfo={type:'wrapper-resize',wrapper:w,startSX:e.clientX,startSY:e.clientY,origX:w.x,origY:w.y,origW:w.w,origH:w.h,handle:handle.className};
        dragInfo._snapshotTaken=false;dragInfo._didMove=false;
        selectedWrapper=w;selectedId=null;multiSelected.clear();updateProps();
      });
    });
    instancesLayer.appendChild(div);
  }
}
function selectAllInWrapper(wid,additive){
  const w=wrappers.find(wr=>wr.id===wid);if(!w||w.instances.size===0)return;
  const arr=[...w.instances].filter(id=>instances[id]);
  if(arr.length===0)return;
  if(additive){
    // Add to existing selection
    const existing=new Set(getSelectedIds());
    for(const id of arr){if(!existing.has(id))multiSelected.add(id);}
    if(!selectedId||multiSelected.has(selectedId)){
      selectedId=arr[0];multiSelected.delete(selectedId);
    }
  }else{
    selectedId=arr[0];multiSelected=new Set(arr.slice(1));
  }
  selectedWrapper=additive?w:null;
  updateProps();renderAllInstances();
  toast(`Selected ${arr.length} instance(s)`+(additive?' (added)':''),'info');
}
function deleteWrapper(w){
  saveSnapshot();
  // Move instances out to top level
  for(const id of w.instances){} // instances stay
  // Reassign children to parent or top level
  for(const cw of wrappers){
    if(cw.parent===w.id)cw.parent=w.parent||null;
  }
  wrappers=wrappers.filter(x=>x.id!==w.id);
  // Clean parent refs
  rebuildWrapperHierarchy();
  renderWrappers();renderAllInstances();updateProps();
  toast(`Wrapper deleted`,'info');
}
function updateWrapperModuleType(newName){
  if(!selectedWrapper)return;
  selectedWrapper.name=newName;
  selectedWrapper.instanceName='u_'+newName.toLowerCase().replace(/[^a-z0-9_]/g,'_');
  renderWrappers();
  updateProps();
}
// Recount instances + nested wrapper counts
function wrapperTotalInsts(w){
  return w.instances.size;
}
// Rebuild parent-child from spatial containment
function rebuildWrapperHierarchy(){
  for(const w of wrappers)w.parent=null;
  const sorted=[...wrappers].sort((a,b)=>(b.w*b.h)-(a.w*a.h));
  for(const w of sorted){
    const wSet=new Set([...w.instances]);
    let best=null,bestSize=Infinity;
    for(const ow of wrappers){
      if(ow.id===w.id)continue;
      const owSet=new Set([...ow.instances]);
      if(![...wSet].every(id=>owSet.has(id)))continue;
      if(owSet.size===wSet.size&&ow.w*ow.h<=w.w*w.h)continue; // equal set: must be larger
      const better=!best
        ||owSet.size<bestSize
        ||(owSet.size===bestSize&&owSet.size===wSet.size&&ow.w*ow.h<best.w*best.h) // equal sets: tighter fit
        ||(owSet.size===bestSize&&owSet.size>wSet.size&&ow.w*ow.h>best.w*best.h); // superset: larger wins
      if(better){best=ow;bestSize=owSet.size;}
    }
    w.parent=best?best.id:null;
  }
  // Break any remaining cycles
  for(const w of wrappers){
    const path=new Set();let cur=w,prev=null;
    while(cur){
      if(path.has(cur.id)){if(prev)prev.parent=null;break;}
      path.add(cur.id);
      prev=cur;cur=wrappers.find(x=>x.id===cur.parent);
    }
  }
}

// Find the innermost wrapper containing a point
function getWrapperAt(x,y){
  let best=null;
  for(const w of wrappers){
    if(x>=w.x&&x<=w.x+w.w&&y>=w.y&&y<=w.y+w.h){
      if(!best||(w.w*w.h<best.w*best.h))best=w; // pick innermost (smallest area)
    }
  }
  return best;
}
// Assign instance to all wrappers containing its center
function assignToWrapper(inst){
  if(typeof _getOuterCollapsedWrapper==='function'&&_getOuterCollapsedWrapper(inst.id))return;
  const dom=document.getElementById('inst-'+inst.id);
  const iw=dom?dom.getBoundingClientRect().width/zoom:220;
  const ih=dom?dom.getBoundingClientRect().height/zoom:60;
  const cx=inst.x+iw/2,cy=inst.y+ih/2;
  // Clear from all non-collapsed wrappers
  for(const w2 of wrappers){if(!w2.collapsed)w2.instances.delete(inst.id);}
  // Add to all wrappers containing this point (not just innermost)
  for(const w of wrappers){
    if(w.collapsed)continue;
    if(cx>=w.x&&cx<=w.x+w.w&&cy>=w.y&&cy<=w.y+w.h){
      w.instances.add(inst.id);
    }
  }
  rebuildWrapperHierarchy();
  renderWrappers();
}
function wrapperSubtree(w){
  const ids=new Set([w.id]);
  let changed=true;
  while(changed){
    changed=false;
    for(const cw of wrappers){
      if(cw.parent&&ids.has(cw.parent)&&!ids.has(cw.id)){ids.add(cw.id);changed=true;}
    }
  }
  return wrappers.filter(x=>ids.has(x.id));
}
function initWrapperDrag(w,info){
  const subtree=wrapperSubtree(w);
  info._wrapperOrigins=subtree.map(x=>({wrapper:x,x:x.x,y:x.y}));
  const instIds=new Set(subtree.flatMap(x=>[...x.instances]));
  info._instOrigins=Object.fromEntries([...instIds].filter(id=>instances[id]).map(id=>[id,{x:instances[id].x,y:instances[id].y}]));
  info._waypointOrigins=waypoints.filter(wp=>instIds.has(wp.srcInstId)).map(wp=>({wp,x:wp.x,y:wp.y}));
  info._busWaypoints=[];
  canvasWrap.querySelectorAll('.waypoint-dot').forEach(dot=>{
    if(!instIds.has(dot._busSrc))return;
    info._busWaypoints.push({dot,left:parseFloat(dot.style.left)||0,top:parseFloat(dot.style.top)||0});
  });
  info._snapshotTaken=false;
  info._didMove=false;
}
function applyWrapperDrag(dx,dy){
  if(!dragInfo||dragInfo.type!=='wrapper')return;
  if(!dragInfo._didMove&&Math.hypot(dx,dy)>2){
    dragInfo._didMove=true;
    if(!dragInfo._snapshotTaken){saveSnapshot();dragInfo._snapshotTaken=true;}
  }
  for(const item of dragInfo._instOrigins?Object.entries(dragInfo._instOrigins):[]){
    const [id,orig]=item,inst=instances[id];if(!inst)continue;
    inst.x=orig.x+dx;inst.y=orig.y+dy;
    const dom=document.getElementById('inst-'+id);
    if(dom){dom.style.left=inst.x+'px';dom.style.top=inst.y+'px';}
  }
  for(const item of dragInfo._wrapperOrigins||[]){
    item.wrapper.x=item.x+dx;item.wrapper.y=item.y+dy;
    if(item.wrapper!==dragInfo.wrapper){item.wrapper._dragX=item.wrapper.x;item.wrapper._dragY=item.wrapper.y;}
  }
  for(const item of dragInfo._waypointOrigins||[]){
    item.wp.x=item.x+dx;item.wp.y=item.y+dy;
    if(item.wp.dotElem){item.wp.dotElem.style.left=(item.wp.x-7)+'px';item.wp.dotElem.style.top=(item.wp.y-7)+'px';}
    if(item.wp.updateLine)item.wp.updateLine();
  }
  for(const item of dragInfo._busWaypoints||[]){
    item.dot.style.left=(item.left+dx)+'px';
    item.dot.style.top=(item.top+dy)+'px';
  }
  resizeCanvasExtent();
  renderWrappers();
  renderAllConnectionsRaf();
}
let connIdCounter=0; let bottomVisible=true; let instHueCounter=0;
// ============================================================
// UNDO / REDO
// ============================================================
const MAX_UNDO=100;
let undoStack=[], redoStack=[];
function captureState(opts={}){
  const snap={
    instances:{}, connections:connections.map(c=>({...c})),
    wrappers:wrappers.map(w=>({id:w.id,name:w.name,instanceName:w.instanceName,parent:w.parent||null,
      x:w.x,y:w.y,w:w.w,h:w.h,instances:[...w.instances],
      collapsed:!!w.collapsed,portRenames:{...(w.portRenames||{})},params:JSON.parse(JSON.stringify(w.params||[]))})),
    confTopParams:typeof confTopParams!=='undefined'?JSON.parse(JSON.stringify(confTopParams||[])):[],
    wrapperIdCounter,
    nextId, connIdCounter, instHueCounter, userModuleIdx,
    selectedId, multiSelected:[...multiSelected], selectedConnId,
    selectedWrapperId:selectedWrapper?.id||null,
    pbeRules:typeof matcher!=='undefined'&&matcher?matcher.captureRules():null,
    userModules:JSON.parse(JSON.stringify(Object.fromEntries(
      Object.entries(parser.modules).filter(([key])=>key.startsWith('__user__::'))
    )))
  };
  if(opts.includeParser){
    snap.parserModules=JSON.parse(JSON.stringify(parser.modules));
    snap.sourceFiles=JSON.parse(JSON.stringify(parser.sourceFiles));
    snap.parserDefines=JSON.parse(JSON.stringify(parser.defines));
    snap.parserPackages=JSON.parse(JSON.stringify(parser.packages||{}));
  }
  // [D8] Strip derived memory-only caches (_meta, _diffPair) from snapshots/exports
  const stripPortDerived=p=>{const c={...p};delete c._meta;delete c._diffPair;return c;};
  const stripGrpDerived=g=>({...g,portNames:[...(g.portNames||[])]});
  for(const [id,inst] of Object.entries(instances)){
    snap.instances[id]={
      id:inst.id, moduleKey:inst.moduleKey, moduleName:inst.moduleName,
      instanceName:inst.instanceName, params:{...inst.params},
      portGroups:inst.portGroups.map(stripGrpDerived),
      clocks:[...inst.clocks], resets:[...inst.resets],
      ungroupedPorts:[...inst.ungroupedPorts], _ties:{...inst._ties}, _tiesKind:inst._tiesKind?{...inst._tiesKind}:null,
      _exposeTop:{...(inst._exposeTop||{})},
      _dstDefaultFill:{...(inst._dstDefaultFill||{})},
      _constSlices:JSON.parse(JSON.stringify(inst._constSlices||{})),
      clockGroups:inst.clockGroups?inst.clockGroups.map(stripGrpDerived):null,
      resetGroups:inst.resetGroups?inst.resetGroups.map(stripGrpDerived):null,
      _clkOpen:inst._clkOpen,_rstOpen:inst._rstOpen,_clkCollapsed:inst._clkCollapsed,_rstCollapsed:inst._rstCollapsed,
      _tieTopPat:inst._tieTopPat,_tieTopPatOut:inst._tieTopPatOut,_tieRegex:inst._tieRegex,_tieRegexOut:inst._tieRegexOut,
      _userContent:inst._userContent,
      ports:inst.ports.map(stripPortDerived),x:inst.x, y:inst.y, hue:inst.hue
    };
  }
  return snap;
}
let _isDirty=false;
function saveSnapshot(opts={}){
  const snap=captureState(opts);
  undoStack.push(snap);redoStack=[];
  if(undoStack.length>MAX_UNDO)undoStack.shift();
  _isDirty=true;
  if(typeof _scheduleAutoSave==='function')_scheduleAutoSave();
  updateUndoButtons();
}
function undo(){
  if(undoStack.length===0){toast('Nothing to undo','info');return;}
  const nextSnap=undoStack.pop();
  redoStack.push(captureState({includeParser:!!nextSnap?.parserModules}));
  _restoreSnapshot(nextSnap);
  _isDirty=true;if(typeof _scheduleAutoSave==='function')_scheduleAutoSave();
  updateUndoButtons();toast('Undo','info',1200);
}
function redo(){
  if(redoStack.length===0){toast('Nothing to redo','info');return;}
  const nextSnap=redoStack.pop();
  undoStack.push(captureState({includeParser:!!nextSnap?.parserModules}));
  _restoreSnapshot(nextSnap);
  _isDirty=true;if(typeof _scheduleAutoSave==='function')_scheduleAutoSave();
  updateUndoButtons();toast('Redo','info',1200);
}
function _restoreSnapshot(snap){
  if(typeof clearAllWaypoints==='function')clearAllWaypoints();
  if(!snap){
    // Empty state
    instancesLayer.querySelectorAll('.instance').forEach(d=>d.remove());
    instances={};connections=[];nextId=1;connIdCounter=0;instHueCounter=0;
    wrappers=[];wrapperIdCounter=0;
    selectedId=null;multiSelected.clear();selectedConnId=null;
    renderAllInstances();renderAllConnectionsRaf();updateProps();
    return;
  }
    // Clear DOM
  instancesLayer.querySelectorAll('.instance').forEach(d=>d.remove());
  // Restore wrappers
  wrappers=(snap.wrappers||[]).map(w=>({id:w.id,name:w.name,
    instanceName:w.instanceName||('u_'+String(w.name||'wrapper').toLowerCase().replace(/[^a-z0-9_]/g,'_')),
    parent:w.parent||null,x:w.x,y:w.y,w:w.w,h:w.h,instances:new Set(w.instances||[]),
    collapsed:!!w.collapsed,portRenames:{...(w.portRenames||{})},params:JSON.parse(JSON.stringify(w.params||[]))}));
  if(typeof confTopParams!=='undefined'&&Array.isArray(snap.confTopParams)){
    confTopParams=JSON.parse(JSON.stringify(snap.confTopParams));
  }
  wrapperIdCounter=snap.wrapperIdCounter||wrappers.length;
  userModuleIdx=snap.userModuleIdx||0;
  for(const key of Object.keys(parser.modules))if(key.startsWith('__user__::'))delete parser.modules[key];
  for(const [key,mod] of Object.entries(snap.userModules||{}))parser.modules[key]=JSON.parse(JSON.stringify(mod));
  if(snap.parserModules){
    parser.modules=JSON.parse(JSON.stringify(snap.parserModules));
    parser.sourceFiles=JSON.parse(JSON.stringify(snap.sourceFiles||{}));
    parser.defines=JSON.parse(JSON.stringify(snap.parserDefines||{}));
    parser.packages=JSON.parse(JSON.stringify(snap.parserPackages||{}));
    if(typeof corpus!=='undefined'&&corpus)corpus.rebuild(parser.modules);
  }
  if(typeof matcher!=='undefined'&&matcher)matcher.restoreRules(snap.pbeRules||null);
  // Restore instances from snapshot
  instances={};connections=snap.connections.map(c=>({...c}));
  const restoreCounters={nextId:snap.nextId,connIdCounter:snap.connIdCounter,instHueCounter:snap.instHueCounter};
  for(const [id,idata] of Object.entries(snap.instances)){
    const modDef=parser.getModule(idata.moduleKey);
    if(!modDef)continue;
    const inst=new Instance(modDef,idata.x,idata.y);
    inst.id=idata.id;inst.instanceName=idata.instanceName;
    inst.params={...idata.params};inst.portGroups=JSON.parse(JSON.stringify(idata.portGroups));
    inst.clocks=[...idata.clocks];inst.resets=[...idata.resets];
    inst.ungroupedPorts=[...idata.ungroupedPorts];inst._ties={...idata._ties};inst._tiesKind=idata._tiesKind?{...idata._tiesKind}:undefined;
    inst._exposeTop={...(idata._exposeTop||{})};
    inst._dstDefaultFill={...(idata._dstDefaultFill||{})};
    inst._constSlices=JSON.parse(JSON.stringify(idata._constSlices||{}));
    inst.clockGroups=idata.clockGroups?JSON.parse(JSON.stringify(idata.clockGroups)):null;
    inst.resetGroups=idata.resetGroups?JSON.parse(JSON.stringify(idata.resetGroups)):null;
    inst._clkOpen=idata._clkOpen;inst._rstOpen=idata._rstOpen;inst._clkCollapsed=idata._clkCollapsed;inst._rstCollapsed=idata._rstCollapsed;
    inst._tieTopPat=idata._tieTopPat;inst._tieTopPatOut=idata._tieTopPatOut;
    inst._tieRegex=idata._tieRegex;inst._tieRegexOut=idata._tieRegexOut;
    if(Array.isArray(idata.ports))inst.ports=JSON.parse(JSON.stringify(idata.ports));
    inst._userContent=idata._userContent;
    if(idata.hue!=null)inst.hue=idata.hue;
    inst.invalidateMeta?.(); // [v3 #9] Rebuild PortMeta & diff-pair protection after Undo/Redo
    instances[id]=inst;
  }
  nextId=restoreCounters.nextId;connIdCounter=restoreCounters.connIdCounter;instHueCounter=restoreCounters.instHueCounter;
  selectedId=snap.selectedId;
  multiSelected=new Set(snap.multiSelected||[]);
  selectedConnId=snap.selectedConnId;
  selectedWrapper=wrappers.find(w=>w.id===snap.selectedWrapperId)||null;
  refreshConnectionWarnings();
  refreshModuleList();updateBottomSource();
  renderAllInstances();renderAllConnectionsRaf();updateProps();
}
function updateUndoButtons(){
  const ub=document.getElementById('btn-undo'),rb=document.getElementById('btn-redo');
if(ub){ub.style.opacity=undoStack.length>0?'1':'0.4';ub.dataset.tip=`Undo (Ctrl+Z) — ${undoStack.length} steps`;}
if(rb){rb.style.opacity=redoStack.length>0?'1':'0.4';rb.dataset.tip=`Redo (Ctrl+Y) — ${redoStack.length} steps`;}
}
