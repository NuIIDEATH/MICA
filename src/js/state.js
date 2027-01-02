// ====== state.js ======
// ============================================================
const parser=new VerilogParser(); const grouper=new PortGrouper();
let instances={}; let connections=[]; let selectedId=null;
let multiSelected=new Set(); let selectedConnId=null; // single connection selection for deletion
let zoom=1, panX=0, panY=0; let nextId=1; let wrappers=[],selectedWrapper=null;
let wrapperIdCounter=0;
function _allocWrapId(){let cid;do{cid='wrap_'+(wrapperIdCounter++);}while(wrappers.some(x=>x.id===cid));return cid;}
let userModuleIdx=0;
function addWrapperBox(){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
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
      const depth=wrapper=>{let d=0,p=wrapper.parent;while(p){d++;const pw=wrappers.find(parent=>parent.id===p);if(!pw)break;p=pw.parent;}return d;};
      exactWrappers.sort((a,b)=>depth(a)-depth(b)); // shallow first
      topW=exactWrappers[0];
    }
    if(topW){
      const pad=30;x=topW.x-pad;y=topW.y-pad;w=topW.w+pad*2;h=topW.h+pad*2;
    }else{
      let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
      for(const id of selIds){
        const inst=instances[id];if(!inst)continue;
        const dom=typeof document!=='undefined'?document.getElementById('inst-'+id):null;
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
    id:_allocWrapId(),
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
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  const w=wrappers.find(x=>x.id===wid);if(!w)return;
  saveSnapshot();
  w.collapsed=!w.collapsed;
  renderWrappers();renderAllInstances();renderAllConnectionsRaf();updateProps();
}
function renderWrappers(){
  if(typeof document==='undefined'||typeof instancesLayer==='undefined'||!instancesLayer)return;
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
    const ro=typeof isReadOnlyView==='function'&&isReadOnlyView();
    div.innerHTML=`<div class="wrapper-header"><span class="wrapper-collapse" onclick="event.stopPropagation();toggleWrapperCollapse('${w.id}')" title="Collapse/Expand black-box" style="cursor:pointer;margin-right:4px;font-size:10px">${w.collapsed?'▶':'▼'}</span><span class="wrapper-name"${ro?'':' contenteditable="true"'}>${escHtml(w.instanceName)}</span><span class="wrapper-type"${ro?'':' contenteditable="true"'}>${escHtml(w.name)}</span><span style="font-size:9px;color:#666;margin-left:4px">${wrapperTotalInsts(w)} inst</span><span style="font-size:11px;color:#888;cursor:pointer;margin-left:4px;padding:1px 3px;border-radius:3px;line-height:1" class="wrapper-sel-all" onmouseover="this.style.background='rgba(97,175,239,.15)';this.style.color='var(--accent)'" onmouseout="this.style.background='transparent';this.style.color='#888'" onclick="event.stopPropagation();selectAllInWrapper('${w.id}',event.ctrlKey||event.metaKey)" title="Select all (Ctrl+click to add)">🎯</span>${ro?'':'<span class="wrapper-del" title="Delete wrapper">&times;</span>'}</div>
      ${bodyHtml}
      ${(w.collapsed||ro)?'':'<div class="wrapper-resize wrapper-resize-se"></div><div class="wrapper-resize wrapper-resize-sw"></div><div class="wrapper-resize wrapper-resize-ne"></div><div class="wrapper-resize wrapper-resize-nw"></div>'}`;
    // Click to select wrapper
    div.addEventListener('mousedown',e=>{
      if(e.target.closest('.wrapper-del')||e.target.closest('.wrapper-name')||e.target.closest('.wrapper-type')||e.target.closest('.wrapper-resize')||e.target.closest('.wrapper-sel-all')||e.target.closest('.wrapper-collapse'))return;
      selectedWrapper=w;
      selectedId=null;selectedConnId=null;multiSelected.clear();
      document.querySelectorAll('.instance').forEach(d=>d.classList.remove('selected','multi-selected'));
      document.querySelectorAll('.port-flash').forEach(el=>el.classList.remove('port-flash'));
      if(typeof liftSelectedInstance==='function')liftSelectedInstance(null);
      renderAllConnectionsRaf();updateProps();
    });
    // Blur handlers for both fields
    div.querySelector('.wrapper-name').addEventListener('blur',()=>{
      const nn=div.querySelector('.wrapper-name').textContent.trim();
      if(nn===w.instanceName)return;
      if(!_SV_ID_RE.test(nn)){
        div.querySelector('.wrapper-name').textContent=w.instanceName;
        toast('Invalid SV identifier: '+nn,'error');return;
      }
      saveSnapshot();w.instanceName=nn;
      renderWrappers();updateProps();
    });
    div.querySelector('.wrapper-type').addEventListener('blur',()=>{
      const nt=div.querySelector('.wrapper-type').textContent.trim();
      if(!nt){div.querySelector('.wrapper-type').textContent=w.name;return;}
      if(nt!==w.name){
        if(typeof _SV_ID_RE!=='undefined'&&!_SV_ID_RE.test(nt)){
          div.querySelector('.wrapper-type').textContent=w.name;
          if(typeof toast==='function')toast(`Invalid SV identifier: "${nt}"`,'error');
          return;
        }
        saveSnapshot();
        const oldDefault='u_'+w.name.toLowerCase().replace(/[^a-z0-9_]/g,'_');
        w.name=nt;
        if(w.instanceName===oldDefault){
          let ni='u_'+nt.toLowerCase().replace(/[^a-z0-9_]/g,'_'),idx=1;
          const used=new Set([...Object.values(instances||{}).map(x=>x.instanceName),...wrappers.filter(x=>x.id!==w.id).map(x=>x.instanceName)]);
          while(used.has(ni))ni='u_'+nt.toLowerCase().replace(/[^a-z0-9_]/g,'_')+'_'+(++idx);
          w.instanceName=ni;
        }
        renderWrappers();updateProps();
      }
    });
    // Drag header
    const hdr=div.querySelector('.wrapper-header');
    hdr.addEventListener('mousedown',e=>{
      if(e.target.closest('.wrapper-del')||e.target.closest('.wrapper-name')||e.target.closest('.wrapper-type')||e.target.closest('.wrapper-resize')||e.target.closest('.wrapper-sel-all')||e.target.closest('.wrapper-collapse'))return;
      e.stopPropagation();e.preventDefault();
      selectedWrapper=w;selectedId=null;selectedConnId=null;multiSelected.clear();
      document.querySelectorAll('.instance').forEach(d=>d.classList.remove('selected','multi-selected'));
      document.querySelectorAll('.port-flash').forEach(el=>el.classList.remove('port-flash'));
      if(typeof liftSelectedInstance==='function')liftSelectedInstance(null);
      renderAllConnectionsRaf();updateProps();
      if(ro)return;
      dragInfo={type:'wrapper',wrapper:w,startSX:e.clientX,startSY:e.clientY,origX:w.x,origY:w.y};
      initWrapperDrag(w,dragInfo);
    });
    // Delete
    div.querySelector('.wrapper-del')?.addEventListener('click',e=>{
      e.stopPropagation();deleteWrapper(w);
    });
    // Resize handles
    div.querySelectorAll('.wrapper-resize-se,.wrapper-resize-sw,.wrapper-resize-ne,.wrapper-resize-nw').forEach(handle=>{
      handle.addEventListener('mousedown',e=>{
        e.stopPropagation();e.preventDefault();
        dragInfo={type:'wrapper-resize',wrapper:w,startSX:e.clientX,startSY:e.clientY,origX:w.x,origY:w.y,origW:w.w,origH:w.h,handle:handle.className};
        dragInfo._snapshotTaken=false;dragInfo._didMove=false;
        selectedWrapper=w;selectedId=null;selectedConnId=null;multiSelected.clear();
        document.querySelectorAll('.instance').forEach(d=>d.classList.remove('selected','multi-selected'));
        document.querySelectorAll('.port-flash').forEach(el=>el.classList.remove('port-flash'));
        if(typeof liftSelectedInstance==='function')liftSelectedInstance(null);
        renderAllConnectionsRaf();updateProps();
      });
    });
    instancesLayer.appendChild(div);
  }
  if(typeof _notifyCanvasDirty==='function')_notifyCanvasDirty({minimap:true});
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
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  saveSnapshot();
  if(selectedWrapper&&selectedWrapper.id===w.id)selectedWrapper=null;
  const hadParams=Array.isArray(w.params)&&w.params.length>0;
  const affectedIds=[...(w.instances||[])];
  // Reassign children to parent or top level
  for(const cw of wrappers){
    if(cw.parent===w.id)cw.parent=w.parent||null;
  }
  wrappers=wrappers.filter(x=>x.id!==w.id);
  // Clean parent refs
  rebuildWrapperHierarchy();
  if(hadParams){
    for(const iid of affectedIds)instances[iid]?.invalidateMeta?.();
  }
  renderWrappers();renderAllInstances();updateProps();
  toast(`Wrapper deleted`,'info');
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
    if(wSet.size===0){w.parent=null;continue;}
    let best=null,bestSize=Infinity;
    for(const ow of wrappers){
      if(ow.id===w.id)continue;
      const owSet=new Set([...ow.instances]);
      if(![...wSet].every(id=>owSet.has(id)))continue;
      if(owSet.size===wSet.size&&ow.w*ow.h<=w.w*w.h)continue; // equal set: must be larger
      // For equal candidate sets, the smaller enclosing wrapper is the direct parent.
      const better=!best||owSet.size<bestSize||(owSet.size===bestSize&&ow.w*ow.h<best.w*best.h);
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

// Assign instance to all wrappers containing its center
function assignToWrapper(inst,opts={}){
  if(typeof _getOuterCollapsedWrapper==='function'&&_getOuterCollapsedWrapper(inst.id))return;
  const dom=typeof document!=='undefined'?document.getElementById('inst-'+inst.id):null;
  const iw=dom?dom.getBoundingClientRect().width/zoom:220;
  const ih=dom?dom.getBoundingClientRect().height/zoom:60;
  const cx=inst.x+iw/2,cy=inst.y+ih/2;
  const previousScopes=new Set(wrappers.filter(w=>w.params?.length&&w.instances.has(inst.id)));
  // Clear from all non-collapsed wrappers
  for(const w2 of wrappers){if(!w2.collapsed)w2.instances.delete(inst.id);}
  // Add to all wrappers containing this point (not just innermost)
  for(const w of wrappers){
    if(w.collapsed)continue;
    if(cx>=w.x&&cx<=w.x+w.w&&cy>=w.y&&cy<=w.y+w.h){
      w.instances.add(inst.id);
    }
  }
  const changed=wrappers.some(w=>w.params?.length&&previousScopes.has(w)!==w.instances.has(inst.id));
  if(opts.deferRender&&opts.changedScopes){
    if(changed)opts.changedScopes.add(inst);
    return;
  }
  if(!opts.deferRender)rebuildWrapperHierarchy();
  if(changed)inst.invalidateMeta?.();
  if(!opts.deferRender){
    if(changed){refreshConnectionWarnings();renderAllInstances();}
    else renderWrappers();
  }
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
    const wEl=document.getElementById(item.wrapper.id);
    if(wEl){wEl.style.left=item.wrapper.x+'px';wEl.style.top=item.wrapper.y+'px';}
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
    confTightThresh:typeof confTightThresh!=='undefined'?confTightThresh:undefined,
    confLooseThresh:typeof confLooseThresh!=='undefined'?confLooseThresh:undefined,
    confDbscanThresh:typeof confDbscanThresh!=='undefined'?confDbscanThresh:undefined,
    confLooseGroups:typeof confLooseGroups!=='undefined'?confLooseGroups:undefined,
    confLayoutDir:typeof confLayoutDir!=='undefined'?confLayoutDir:undefined,
    confLayoutDensity:typeof confLayoutDensity!=='undefined'?confLayoutDensity:undefined,
    confTopName:typeof confTopName!=='undefined'?confTopName:undefined,
    confUnconnInput:typeof confUnconnInput!=='undefined'?confUnconnInput:undefined,
    confExportPortOrder:typeof confExportPortOrder!=='undefined'?confExportPortOrder:undefined,
    confCustomProto:typeof confCustomProto!=='undefined'?confCustomProto:undefined,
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
    // [micas #6] Shallow-copy immutable source file strings to avoid repeated multi-MB JSON serialization
    snap.sourceFiles={...(parser.sourceFiles||{})};
    snap.parserDefines=JSON.parse(JSON.stringify(parser.defines));
    snap.parserUserDefines=JSON.parse(JSON.stringify(parser.userDefines||{}));
    snap.confDefines=typeof confDefines!=='undefined'?confDefines:'';
    snap.parserPackages=JSON.parse(JSON.stringify(parser.packages||{}));
    snap.parserStructs=JSON.parse(JSON.stringify(parser.structs||{}));
    snap.parserUnitParams=JSON.parse(JSON.stringify(parser.unitParams||{}));
    snap.parserFileUnitParams=JSON.parse(JSON.stringify(parser.fileUnitParams||{}));
    snap.parserFileUnitImports=JSON.parse(JSON.stringify(parser.fileUnitImports||{}));
    snap.parserUnitParamFiles=JSON.parse(JSON.stringify(parser._unitParamFiles||{}));
    snap.unresolvedModules=JSON.parse(JSON.stringify(parser.unresolvedModules||{}));
    snap.externalPackageFiles={...parser.externalPackageFiles};
    snap.externalRefs=[...(parser.externalRefs||[])];
    snap.fileMissingIncludes=JSON.parse(JSON.stringify(parser.fileMissingIncludes||{}));
    snap.missingIncludes=[...(parser.missingIncludes||[])];
    snap.parseWarnings=JSON.parse(JSON.stringify(parser.parseWarnings||[]));
    snap.fileIncludes=JSON.parse(JSON.stringify(parser.fileIncludes||{}));
  }
  if(!opts.includeParser&&typeof parser!=='undefined'&&parser?.modules){
    const sgt={};
    for(const [k,m] of Object.entries(parser.modules)){
      if(m?._savedGroupTemplate||m?._savedGroupTemplates){
        sgt[k]={
          one:m._savedGroupTemplate?JSON.parse(JSON.stringify(m._savedGroupTemplate)):null,
          map:m._savedGroupTemplates?JSON.parse(JSON.stringify(m._savedGroupTemplates)):null,
        };
      }
    }
    snap.savedGroupTemplates=sgt;
  }
  // [D8] Strip derived memory-only caches (_meta, _diffPair) from snapshots/exports
  const stripPortDerived=p=>{const c={...p};delete c._meta;delete c._diffPair;
    if(p.dimensions)c.dimensions=[...p.dimensions];
    if(p.cooccurInsts)c.cooccurInsts=[...p.cooccurInsts];
    if(p.ifSigs)c.ifSigs=JSON.parse(JSON.stringify(p.ifSigs));
    return c;};
  const stripGrpDerived=g=>({...g,portNames:[...(g.portNames||[])],...(g.sigMap?{sigMap:{...g.sigMap}}:{}),...(g.slotMeta?{slotMeta:JSON.parse(JSON.stringify(g.slotMeta))}:{})});
  for(const [id,inst] of Object.entries(instances)){
    snap.instances[id]={
      id:inst.id, moduleKey:inst.moduleKey, moduleName:inst.moduleName,
      instanceName:inst.instanceName, params:{...inst.params},_paramOverrides:{...inst._paramOverrides},
      portGroups:inst.portGroups.map(stripGrpDerived),
      clocks:[...inst.clocks], resets:[...inst.resets],
      ungroupedPorts:[...inst.ungroupedPorts], _ties:{...inst._ties}, _tiesKind:inst._tiesKind?{...inst._tiesKind}:null,
      _exposeTop:{...(inst._exposeTop||{})},
      _dstDefaultFill:{...(inst._dstDefaultFill||{})},
      _constSlices:JSON.parse(JSON.stringify(inst._constSlices||{})),
      _sliceTopTies:JSON.parse(JSON.stringify(inst._sliceTopTies||{})),
      _portOverrides:JSON.parse(JSON.stringify(inst._portOverrides||{})),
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
  if(typeof isReadOnlyView==='function'&&isReadOnlyView())return;
  const snap=opts.before||captureState(opts);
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
  if(typeof _saveConf==='function')_saveConf();
  _isDirty=true;if(typeof _scheduleAutoSave==='function')_scheduleAutoSave();
  updateUndoButtons();toast('Undo','info',1200);
}
function redo(){
  if(redoStack.length===0){toast('Nothing to redo','info');return;}
  const nextSnap=redoStack.pop();
  undoStack.push(captureState({includeParser:!!nextSnap?.parserModules}));
  _restoreSnapshot(nextSnap);
  if(typeof _saveConf==='function')_saveConf();
  _isDirty=true;if(typeof _scheduleAutoSave==='function')_scheduleAutoSave();
  updateUndoButtons();toast('Redo','info',1200);
}
function _restoreSnapshot(snap,opts={}){
  if(!opts.deferRender&&typeof clearAllWaypoints==='function')clearAllWaypoints();
  const _layers=[typeof instancesLayer!=='undefined'?instancesLayer:null,typeof selectedOverlay!=='undefined'?selectedOverlay:null];
  if(!snap){
    // Empty state
    if(!opts.deferRender)_layers.forEach(l=>l?.querySelectorAll('.instance').forEach(d=>d.remove()));
    instances={};connections=[];nextId=1;connIdCounter=0;instHueCounter=0;
    wrappers=[];wrapperIdCounter=0;
    selectedId=null;multiSelected.clear();selectedConnId=null;
    renderAllInstances();renderAllConnectionsRaf();updateProps();
    return;
  }
    // Clear DOM
  if(!opts.deferRender)_layers.forEach(l=>l?.querySelectorAll('.instance').forEach(d=>d.remove()));
  // Restore wrappers
  wrappers=(snap.wrappers||[]).map(w=>({id:w.id,name:w.name,
    instanceName:w.instanceName||('u_'+String(w.name||'wrapper').toLowerCase().replace(/[^a-z0-9_]/g,'_')),
    parent:w.parent||null,x:w.x,y:w.y,w:w.w,h:w.h,instances:new Set(w.instances||[]),
    collapsed:!!w.collapsed,portRenames:{...(w.portRenames||{})},params:JSON.parse(JSON.stringify(w.params||[]))}));
  if(typeof confTopParams!=='undefined'&&Array.isArray(snap.confTopParams)){
    confTopParams=JSON.parse(JSON.stringify(snap.confTopParams));
  }
  if(snap.confTightThresh!==undefined)confTightThresh=snap.confTightThresh;
  if(snap.confLooseThresh!==undefined)confLooseThresh=snap.confLooseThresh;
  if(snap.confDbscanThresh!==undefined)confDbscanThresh=snap.confDbscanThresh;
  if(snap.confLooseGroups!==undefined)confLooseGroups=snap.confLooseGroups;
  if(snap.confLayoutDir!==undefined)confLayoutDir=snap.confLayoutDir;
  if(snap.confLayoutDensity!==undefined)confLayoutDensity=snap.confLayoutDensity;
  if(typeof confTopName!=='undefined'&&snap.confTopName!==undefined)confTopName=snap.confTopName;
  if(typeof confUnconnInput!=='undefined'&&snap.confUnconnInput!==undefined)confUnconnInput=snap.confUnconnInput;
  if(typeof confExportPortOrder!=='undefined'&&snap.confExportPortOrder!==undefined)confExportPortOrder=snap.confExportPortOrder;
  if(typeof confCustomProto!=='undefined'&&snap.confCustomProto!==undefined){
    confCustomProto=snap.confCustomProto;
    if(typeof grouper!=='undefined'&&grouper?.addCustomProtocols)grouper.addCustomProtocols(confCustomProto);
  }
  wrapperIdCounter=snap.wrapperIdCounter||wrappers.length;
  userModuleIdx=snap.userModuleIdx||0;
  for(const key of Object.keys(parser.modules))if(key.startsWith('__user__::'))delete parser.modules[key];
  for(const [key,mod] of Object.entries(snap.userModules||{}))parser.modules[key]=JSON.parse(JSON.stringify(mod));
  if(snap.parserModules){
    parser.modules=JSON.parse(JSON.stringify(snap.parserModules));
    parser.sourceFiles={...(snap.sourceFiles||{})};
    parser.defines=JSON.parse(JSON.stringify(snap.parserDefines||{}));
    if(snap.parserUserDefines)parser.userDefines=JSON.parse(JSON.stringify(snap.parserUserDefines));
    if(typeof confDefines!=='undefined'&&snap.confDefines!==undefined)confDefines=snap.confDefines;
    parser.packages=JSON.parse(JSON.stringify(snap.parserPackages||{}));
    parser.structs=JSON.parse(JSON.stringify(snap.parserStructs||{}));
    parser.unitParams=JSON.parse(JSON.stringify(snap.parserUnitParams||{}));
    parser.fileUnitParams=JSON.parse(JSON.stringify(snap.parserFileUnitParams||{}));
    parser.fileUnitImports=JSON.parse(JSON.stringify(snap.parserFileUnitImports||{}));
    parser._unitParamFiles=JSON.parse(JSON.stringify(snap.parserUnitParamFiles||{}));
    parser.unresolvedModules=JSON.parse(JSON.stringify(snap.unresolvedModules||{}));
    parser.externalPackageFiles={...snap.externalPackageFiles};
    parser.externalRefs=[...(snap.externalRefs||[])];
    parser.fileMissingIncludes=JSON.parse(JSON.stringify(snap.fileMissingIncludes||{}));
    parser.missingIncludes=[...(snap.missingIncludes||[])];
    parser.parseWarnings=JSON.parse(JSON.stringify(snap.parseWarnings||[]));
    parser.fileIncludes=JSON.parse(JSON.stringify(snap.fileIncludes||{}));
    if(typeof corpus!=='undefined'&&corpus)corpus.rebuild(parser.modules);
  }else if(snap.savedGroupTemplates&&typeof parser!=='undefined'&&parser?.modules){
    for(const [k,m] of Object.entries(parser.modules)){
      if(!m)continue;
      const saved=snap.savedGroupTemplates[k];
      if(saved){
        if(saved.one)m._savedGroupTemplate=JSON.parse(JSON.stringify(saved.one));
        else delete m._savedGroupTemplate;
        if(saved.map)m._savedGroupTemplates=JSON.parse(JSON.stringify(saved.map));
        else delete m._savedGroupTemplates;
      }else{
        delete m._savedGroupTemplate;
        delete m._savedGroupTemplates;
      }
    }
  }
  if(typeof matcher!=='undefined'&&matcher)matcher.restoreRules(snap.pbeRules||null);
  // Restore instances from snapshot
  instances={};connections=snap.connections.map(c=>({...c}));
  const restoreCounters={nextId:snap.nextId,connIdCounter:snap.connIdCounter,instHueCounter:snap.instHueCounter};
  for(const [id,idata] of Object.entries(snap.instances)){
    const modDef=parser.getModule(idata.moduleKey)||parser.unresolvedModules?.[idata.moduleKey]||{key:idata.moduleKey,name:idata.moduleName,ports:idata.ports||[],params:[]};
    const inst=new Instance(modDef,idata.x,idata.y,{skipInitMeta:true});
    inst.id=idata.id;inst.instanceName=idata.instanceName;
    inst.params={...idata.params};inst._paramOverrides={...idata._paramOverrides};inst.portGroups=JSON.parse(JSON.stringify(idata.portGroups));
    inst.clocks=[...idata.clocks];inst.resets=[...idata.resets];
    inst.ungroupedPorts=[...idata.ungroupedPorts];inst._ties={...idata._ties};inst._tiesKind=idata._tiesKind?{...idata._tiesKind}:undefined;
    inst._exposeTop={...(idata._exposeTop||{})};
    inst._dstDefaultFill={...(idata._dstDefaultFill||{})};
    inst._constSlices=JSON.parse(JSON.stringify(idata._constSlices||{}));
    inst._sliceTopTies=JSON.parse(JSON.stringify(idata._sliceTopTies||{}));
    inst._portOverrides=JSON.parse(JSON.stringify(idata._portOverrides||{}));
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
  if(opts.deferRender)return;
  refreshModuleList();updateBottomSource();
  renderAllInstances();renderAllConnectionsRaf();updateProps();
}
function updateUndoButtons(){
  if(typeof document==='undefined')return;
  const ub=document.getElementById('btn-undo'),rb=document.getElementById('btn-redo');
if(ub){ub.style.opacity=undoStack.length>0?'1':'0.4';ub.dataset.tip=`Undo (Ctrl+Z) — ${undoStack.length} steps`;}
if(rb){rb.style.opacity=redoStack.length>0?'1':'0.4';rb.dataset.tip=`Redo (Ctrl+Y) — ${redoStack.length} steps`;}
const dd=document.getElementById('dirty-dot');
if(dd)dd.style.display=_isDirty?'inline':'none';
}
// ============================================================
// [mica_wrap 2.4 & 2.5] READ-ONLY DRILL-DOWN & UNPACK TO LOCAL WRAPPER
// ============================================================
let _viewStack=[];
function isReadOnlyView(){return _viewStack.length>0;}
function guardReadOnly(){if(isReadOnlyView()){if(typeof toast==='function')toast('Read-only view — press Esc to return','info');return true;}return false;}
function _renderDrillBreadcrumb(){
  if(typeof document==='undefined')return;
  const bar=document.getElementById('drill-breadcrumb');
  if(!bar)return;
  if(_viewStack.length===0){bar.style.display='none';bar.innerHTML='';return;}
  const trail=[_viewStack[0].label,..._viewStack.slice(1).map(v=>v.label),_viewStack[_viewStack.length-1].childLabel];
  const topInstId=_viewStack[_viewStack.length-1].instId;
  const canUnpack=_viewStack.length===1&&!!topInstId;
  bar.style.display='flex';
  bar.innerHTML=`<span>${trail.map(t=>escHtml(t)).join(' › ')} <b>(Read-Only)</b></span>
    <button class="mica-btn sm" onclick="exitWrapDrillDown()">← Back</button>
    ${canUnpack?`<button class="mica-btn sm accent" onclick="exitWrapDrillDown();unpackWrapToLocal('${escHtml(topInstId)}')">🔓 Unpack to Local Wrapper</button>`:''}`;
}
function enterWrapDrillDown(instId){
  const inst=instances[instId];
  const mod=inst?parser.modules[inst.moduleKey]:null;
  if(!inst||!mod?.wrapData){if(typeof toast==='function')toast('No Wrap JSON attached to this module','info');return;}
  const parentFrame={
    instId,
    label:_viewStack.length===0?(confTopName||'soc_top'):_viewStack[_viewStack.length-1].childLabel,
    childLabel:inst.instanceName,
    payload:_buildWorkspacePayload(true),
    moduleSelection:[...selModKeys],
    undoStack:[...undoStack],
    redoStack:[...redoStack],
    pbeRules:typeof matcher!=='undefined'&&matcher?.captureRules?matcher.captureRules():null,
    isDirty:_isDirty
  };
  if(!_viewStack.length)_flushAutoSave();
  try{loadWorkspaceFromObject(mod.wrapData,{enterFrame:parentFrame});}
  catch(err){toast('Failed to open Wrap: '+err.message,'error');return;}
  undoStack=[];redoStack=[];_isDirty=false;
  updateUndoButtons();
  _renderDrillBreadcrumb();
  if(typeof toast==='function')toast(`Inspecting ${inst.instanceName} (Read-Only) — press Esc to return`,'info');
}
function exitWrapDrillDown(){
  if(_viewStack.length===0)return;
  const frame=_viewStack[_viewStack.length-1];
  try{loadWorkspaceFromObject(frame.payload,{exitFrame:true,skipCheck:true});}
  catch(err){toast('Failed to restore parent: '+err.message,'error');return;}
  undoStack=frame.undoStack;redoStack=frame.redoStack;_isDirty=frame.isDirty;
  if(frame.pbeRules&&typeof matcher!=='undefined'&&matcher?.restoreRules)matcher.restoreRules(frame.pbeRules);
  updateUndoButtons();
  _renderDrillBreadcrumb();
}
// A direct top tie has nowhere to store a source slice or inversion. When the
// boundary has no external driver, use an editable pass-through user module
// and keep the original transformations on its outgoing connections.
function _restoreBoundaryInputs(data,meta,parent=null){
  const pins=Object.assign(Object.create(null),meta?.pinMap);
  if(!meta?.pinTransforms)return pins;
  const children=Object.values(data.instances);
  const byName=new Map(children.map(d=>[d.instanceName,d]));
  const used=new Set([data.configuration?.topName,...Object.values(data.modules||{}).map(m=>m.name),
    ...(data.wrappers||[]).map(w=>w.name)]);
  if(parent){
    used.add(confTopName);
    for(const m of [...Object.values(parser.modules),...wrappers])used.add(m.name);
  }
  for(const [name,transforms] of Object.entries(meta.pinTransforms)){
    const port=meta.ports?.find(p=>p.name===name&&p.direction==='input');
    if(!port||!pins[name]?.length)continue;
    if(parent&&!parent._ties?.[name]&&!parent._sliceTopTies?.[name]?.length&&!parent._constSlices?.[name]?.length&&
       !connections.some(c=>c.dstInst===parent.id&&c.dstPort===name&&c.dstSlice))continue;
    const targets=pins[name].map(ref=>{
      const parts=ref.match(/^([^.]+)\.([^[]+)(\[.+\])?$/);
      const target=parts&&byName.get(parts[1]);
      if(!target)throw new Error('Missing boundary target '+ref);
      return {target,pn:parts[2],slice:parts[3]||null,transform:transforms[ref]};
    });
    const base='mica_input_'+name.replace(/\W/g,'_');
    let modName=base,n=1;
    while(used.has(modName)||byName.has('u_'+modName)||Object.hasOwn(data.instances,modName))modName=base+'_'+n++;
    used.add(modName);
    const key='__user__::'+modName;
    const params=(meta.params||[]).map(p=>({...p,default:p.default??p.value??'1'}));
    const ports=[{...port,name:'din',direction:'input'},{...port,name:'dout',direction:'output'}];
    const userContent='assign dout = din;';
    data.modules[key]={key,name:modName,filename:'__user__',ports,params,imports:meta.imports||[],userContent};
    const input={id:modName,moduleKey:key,moduleName:modName,instanceName:'u_'+modName,
      params:Object.fromEntries(params.map(p=>[p.name,p.name])),ports,ungroupedPorts:['din','dout'],
      x:Math.min(...targets.map(t=>t.target.x??0))-300,y:targets[0].target.y??0,
      _ties:{din:'top:'+name},_tiesKind:{din:'T'},_userContent:userContent};
    data.instances[input.id]=input;
    byName.set(input.instanceName,input);
    for(const {target,pn,slice,transform} of targets){
      if(slice){
        const list=target._sliceTopTies?.[pn];
        if(Array.isArray(list))target._sliceTopTies[pn]=list.filter(st=>st.slice!==slice||st.topName!==name);
      }else if(target._ties?.[pn]==='top:'+name){
        delete target._ties[pn];delete target._tiesKind?.[pn];
      }
      (data.connections??=[]).push({srcInst:input.id,srcPort:'dout',srcSlice:transform?.srcSlice||null,
        dstInst:target.id,dstPort:pn,dstSlice:slice,invert:!!transform?.invert});
    }
    pins[name]=[input.instanceName+'.din'];
  }
  return pins;
}
function unpackWrapToLocal(instId,opts={}){
  if(guardReadOnly())return null;
  const inst=instances[instId];
  const mod=inst?parser.modules[inst.moduleKey]:null;
  if(!inst||!mod?.wrapData){if(typeof toast==='function')toast('Cannot unpack: no Wrap JSON','error');return null;}
  const wd=JSON.parse(JSON.stringify(mod.wrapData));
  const fail=msg=>{
    if(opts.skipSnapshot)throw new Error(msg);
    toast(msg,'error');return null;
  };
  const children=Object.values(wd.instances||{});
  if(!children.length)return fail('Cannot unpack a Wrap without its internal instances');
  for(const child of children){
    const childMod=wd.modules?.[child.moduleKey],local=parser.modules[child.moduleKey];
    if(!childMod&&!local)return fail('Missing child module: '+child.moduleKey);
    if(childMod&&local&&!child.moduleKey.startsWith('__user__::')&&
       _computePortSignature(childMod.ports)!==_computePortSignature(local.ports)){
      return fail('Conflicting child port definitions: '+child.moduleKey);
    }
  }
  const childByName=new Map(children.map(d=>[d.instanceName,d]));
  const childById=new Map(children.map(d=>[d.id,d]));
  const hasPin=(child,pn)=>{
    if(!child)return false;
    const def=wd.modules?.[child.moduleKey]||parser.modules[child.moduleKey];
    return (child.ports||def.ports||[]).some(p=>p.name===pn)||Object.hasOwn(def.modports||{},pn);
  };
  for(const c of wd.connections||[]){
    if(!hasPin(childById.get(c.srcInst),c.srcPort)||!hasPin(childById.get(c.dstInst),c.dstPort)){
      return fail('Invalid internal connection in Wrap: '+(c.id||c.srcPort));
    }
  }
  const mappedPorts=new Set([...Object.keys(inst._ties||{}),...Object.keys(inst._exposeTop||{}),
    ...Object.keys(inst._sliceTopTies||{}),...Object.keys(inst._constSlices||{})]);
  for(const c of connections){
    if(c.srcInst===instId)mappedPorts.add(c.srcPort);
    if(c.dstInst===instId)mappedPorts.add(c.dstPort);
  }
  for(const pn of mappedPorts){
    const refs=mod.wrapMeta?.pinMap?.[pn];
    if(!Array.isArray(refs)||!refs.length)return fail('Missing pin map for '+pn);
    for(const ref of refs){
      const parts=String(ref).match(/^([^.]+)\.([^[]+)/);
      if(!parts||!hasPin(childByName.get(parts[1]),parts[2])){
        return fail('Invalid pin map target: '+ref);
      }
    }
  }
  wd.modules??={};
  let pinMap;
  try{pinMap=_restoreBoundaryInputs(wd,mod.wrapMeta,inst);}catch(err){return fail(err.message);}
  for(const d of Object.values(wd.instances||{})){
    const child=wd.modules?.[d.moduleKey];
    if(child&&d.moduleKey.startsWith('__user__::')&&child.userContent===undefined&&typeof d._userContent==='string'){
      child.userContent=d._userContent;
    }
  }
  if(!opts.skipSnapshot)saveSnapshot({includeParser:true});
  // 1. Merge child modules, sourceFiles, defines & packages (remap colliding __user__:: keys)
  const modKeyRemap={};
  for(const [k,m] of Object.entries(wd.modules||{})){
    if(k.startsWith('__user__::')&&parser.modules[k]){
      let nn=m.name+'_u',idx=1;
      while(parser.modules['__user__::'+nn])nn=m.name+'_u'+(++idx);
      const nk='__user__::'+nn;
      parser.modules[nk]={...m,name:nn,key:nk};
      modKeyRemap[k]=nk;
    }else if(!parser.modules[k]){
      parser.modules[k]=m;
    }
  }
  for(const [fn,code] of Object.entries(wd.sourceFiles||{})){if(!parser.sourceFiles[fn])parser.sourceFiles[fn]=code;}
  const fillMissing=(dst,src)=>{
    for(const [key,value] of Object.entries(src||{})){
      if(!Object.hasOwn(dst,key))Object.defineProperty(dst,key,{value,writable:true,enumerable:true,configurable:true});
    }
  };
  fillMissing(parser.defines,wd.parserDefines);
  fillMissing(parser.packages||={},wd.parserPackages);
  fillMissing(parser.structs||={},wd.parserStructs);
  fillMissing(parser.unitParams||={},wd.parserUnitParams);
  fillMissing(parser.unitParams,wd.unitParams);
  if(wd.parserFileUnitParams)for(const [fn,up] of Object.entries(wd.parserFileUnitParams))if(!parser.fileUnitParams[fn])parser.fileUnitParams[fn]={...up};
  if(wd.parserFileUnitImports)for(const [fn,imps] of Object.entries(wd.parserFileUnitImports))if(!parser.fileUnitImports[fn])parser.fileUnitImports[fn]=[...imps];
  fillMissing(parser._unitParamFiles||={},wd.parserUnitParamFiles);
  // 2. Instantiate child instances with remapped unique IDs and offset positions
  const idMap={};
  const newInstIds=[];
  const childInsts=Object.values(wd.instances||{});
  let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
  for(const d of childInsts){if(d.x<minX)minX=d.x;if(d.y<minY)minY=d.y;if(d.x>maxX)maxX=d.x;if(d.y>maxY)maxY=d.y;}
  if(!isFinite(minX)){minX=0;minY=0;maxX=240;maxY=160;}
  const ox=inst.x-minX+30,oy=inst.y-minY+40;
  const usedInstNames=new Set([
    ...Object.values(instances).filter(x=>x.id!==instId).map(x=>x.instanceName),
    ...wrappers.map(x=>x.instanceName),
    inst.instanceName,
  ]);
  for(const d of childInsts){
    const mk=modKeyRemap[d.moduleKey]||d.moduleKey;
    const md=parser.modules[mk];if(!md)continue;
    const ni=new Instance(md,d.x+ox,d.y+oy,{skipInitMeta:true});
    idMap[d.id]=ni.id;
    let baseName=d.instanceName||ni.instanceName;
    if(usedInstNames.has(baseName)){
      let k=1;while(usedInstNames.has(baseName+'_'+k))k++;
      baseName=baseName+'_'+k;
    }
    usedInstNames.add(baseName);
    const cleanTies=JSON.parse(JSON.stringify(d._ties||{}));
    const cleanTiesKind=JSON.parse(JSON.stringify(d._tiesKind||{}));
    // Clear old internal top: ties so unconnected ports are not promoted to parent top
    for(const [pn,tv] of Object.entries(cleanTies)){
      if(typeof tv==='string'&&tv.startsWith('top:')){delete cleanTies[pn];delete cleanTiesKind[pn];}
    }
    Object.assign(ni,{
      moduleKey:mk,moduleName:md.name,
      instanceName:baseName,params:JSON.parse(JSON.stringify(d.params||{})),_paramOverrides:{...d._paramOverrides},
      portGroups:JSON.parse(JSON.stringify(d.portGroups||[])),
      clocks:[...(d.clocks||[])],resets:[...(d.resets||[])],
      clockGroups:d.clockGroups?JSON.parse(JSON.stringify(d.clockGroups)):null,
      resetGroups:d.resetGroups?JSON.parse(JSON.stringify(d.resetGroups)):null,
      ungroupedPorts:[...(d.ungroupedPorts||[])],
      _ties:cleanTies,_tiesKind:cleanTiesKind,
      _exposeTop:{},
      _dstDefaultFill:{...(d._dstDefaultFill||{})},
      _constSlices:JSON.parse(JSON.stringify(d._constSlices||{})),
      _sliceTopTies:{},
      _portOverrides:JSON.parse(JSON.stringify(d._portOverrides||{})),
      _userContent:md.userContent??d._userContent
    });
    if(Array.isArray(d.ports))ni.ports=JSON.parse(JSON.stringify(d.ports));
    ni.invalidateMeta?.();
    instances[ni.id]=ni;
    newInstIds.push(ni.id);
  }
  // 3. Recreate internal connections
  for(const c of (wd.connections||[])){
    const sId=idMap[c.srcInst],dId=idMap[c.dstInst];
    if(sId&&dId)addConnection(sId,c.srcPort,dId,c.dstPort,{skipSnapshot:true,fromAutoConnect:true,srcSlice:c.srcSlice,dstSlice:c.dstSlice,invert:c.invert,netName:c.netName});
  }
  // 4. Reconnect external connections & migrate parent _ties via wrapMeta.pinMap
  const extConns=connections.filter(c=>c.srcInst===instId||c.dstInst===instId);
  const oldInstNameMap=new Map(childInsts.map(d=>[d.instanceName,idMap[d.id]]));
  const _parsePinRef=ref=>{
    const m=String(ref||'').match(/^([^.]+)\.([^\[]+)(\[.+\])?$/);
    return m?{cName:m[1],cPort:m[2],cSlice:m[3]||null}:null;
  };
  const composeSlice=(ref,outer,id)=>{
    if(!ref.cSlice||!outer)return ref.cSlice||outer;
    const folded=_foldSlice1D(ref.cSlice,outer,instances[id]?.getPort(ref.cPort));
    if(!folded)logMsg('Cannot fold nested slices '+ref.cSlice+outer+' on '+ref.cPort);
    return folded||ref.cSlice;
  };
  const connectInput=(ec,ref,srcId,srcPort,baseSlice,dstId,dst)=>{
    const transform=mod.wrapMeta?.pinTransforms?.[ec.dstPort]?.[ref];
    const srcSlice=composeSlice({cSlice:baseSlice,cPort:srcPort},transform?.srcSlice,srcId);
    addConnection(srcId,srcPort,dstId,dst.cPort,{skipSnapshot:true,fromAutoConnect:true,
      srcSlice,dstSlice:composeSlice(dst,ec.dstSlice,dstId),invert:!!ec.invert!==!!transform?.invert,netName:ec.netName});
  };
  for(const ec of extConns){
    if(ec.srcInst===instId&&ec.dstInst===instId){
      for(const sRef of (pinMap[ec.srcPort]||[])){
        const spr=_parsePinRef(sRef);if(!spr)continue;
        const sTarget=oldInstNameMap.get(spr.cName);if(!sTarget||!spr.cPort)continue;
        for(const dRef of (pinMap[ec.dstPort]||[])){
          const dpr=_parsePinRef(dRef);if(!dpr)continue;
          const dTarget=oldInstNameMap.get(dpr.cName);if(!dTarget||!dpr.cPort)continue;
          connectInput(ec,dRef,sTarget,spr.cPort,composeSlice(spr,ec.srcSlice,sTarget),dTarget,dpr);
        }
      }
      continue;
    }
    const isSrc=ec.srcInst===instId;
    const topPort=isSrc?ec.srcPort:ec.dstPort;
    for(const ref of (pinMap[topPort]||[])){
      const pr=_parsePinRef(ref);
      if(!pr)continue;
      const targetId=oldInstNameMap.get(pr.cName);
      if(!targetId||!pr.cPort)continue;
      if(isSrc)addConnection(targetId,pr.cPort,ec.dstInst,ec.dstPort,{skipSnapshot:true,fromAutoConnect:true,srcSlice:composeSlice(pr,ec.srcSlice,targetId),dstSlice:ec.dstSlice,invert:ec.invert,netName:ec.netName});
      else connectInput(ec,ref,ec.srcInst,ec.srcPort,ec.srcSlice,targetId,pr);
    }
  }
  for(const [topPort,tv] of Object.entries(inst._ties||{})){
    if(!tv)continue;
    for(const ref of (pinMap[topPort]||[])){
      const pr=_parsePinRef(ref);
      if(!pr)continue;
      const targetId=oldInstNameMap.get(pr.cName);
      if(!targetId||!pr.cPort||!instances[targetId])continue;
      const tInst=instances[targetId];
      const tPort=tInst.getPort(pr.cPort);
      if(pr.cSlice){
        if(typeof tv==='string'&&tv.startsWith('top:')){
          if(!tInst._sliceTopTies)tInst._sliceTopTies={};
          if(!Array.isArray(tInst._sliceTopTies[pr.cPort]))tInst._sliceTopTies[pr.cPort]=[];
          tInst._sliceTopTies[pr.cPort].push({slice:pr.cSlice,topName:tv.slice(4)});
        }else if(tv==='0'||tv==='1'||/^\d*'[bdho]/i.test(String(tv))||/^'[01]$/.test(String(tv))||/^'?\{.+\}$/.test(String(tv).trim())){
          if(!tInst._constSlices)tInst._constSlices={};
          if(!Array.isArray(tInst._constSlices[pr.cPort]))tInst._constSlices[pr.cPort]=[];
          tInst._constSlices[pr.cPort].push({slice:pr.cSlice,value:tv==='1'?"'1":(tv==='0'?"'0":String(tv))});
        }
        continue;
      }
      const isWiredOut=tPort?.direction==='output'&&connections.some(c=>(c.srcInst===targetId&&c.srcPort===pr.cPort)||(c.dstInst===targetId&&c.dstPort===pr.cPort));
      if(tv==='float'&&isWiredOut)continue;
      if(typeof tv==='string'&&tv.startsWith('top:')&&isWiredOut){
        if(!tInst._exposeTop)tInst._exposeTop={};
        tInst._exposeTop[pr.cPort]=tv.slice(4);
      }else{
        tInst._ties[pr.cPort]=tv;
        if(inst._tiesKind?.[topPort])tInst._tiesKind[pr.cPort]=inst._tiesKind[topPort];
      }
    }
  }
  for(const [topPort,expName] of Object.entries(inst._exposeTop||{})){
    if(!expName)continue;
    for(const ref of (pinMap[topPort]||[])){
      const pr=_parsePinRef(ref);
      if(!pr)continue;
      const targetId=oldInstNameMap.get(pr.cName);
      if(!targetId||!pr.cPort||!instances[targetId])continue;
      if(pr.cSlice){
        if(!instances[targetId]._sliceTopTies)instances[targetId]._sliceTopTies={};
        if(!Array.isArray(instances[targetId]._sliceTopTies[pr.cPort]))instances[targetId]._sliceTopTies[pr.cPort]=[];
        instances[targetId]._sliceTopTies[pr.cPort].push({slice:pr.cSlice,topName:expName});
      }else{
        if(!instances[targetId]._exposeTop)instances[targetId]._exposeTop={};
        instances[targetId]._exposeTop[pr.cPort]=expName;
      }
    }
  }
  for(const [topPort,list] of Object.entries(inst._sliceTopTies||{})){
    for(const item of (Array.isArray(list)?list:[])){
      for(const ref of (pinMap[topPort]||[])){
        const pr=_parsePinRef(ref);if(!pr)continue;
        const targetId=oldInstNameMap.get(pr.cName);
        if(!targetId||!pr.cPort||!instances[targetId])continue;
        const tInst=instances[targetId];
        if(pr.cSlice){
          const folded=_foldSlice1D(pr.cSlice,item.slice,tInst.getPort(pr.cPort));
          if(folded){
            if(!tInst._sliceTopTies)tInst._sliceTopTies={};
            if(!Array.isArray(tInst._sliceTopTies[pr.cPort]))tInst._sliceTopTies[pr.cPort]=[];
            tInst._sliceTopTies[pr.cPort].push({slice:folded,topName:item.topName});
          }else if(typeof logMsg==='function'){
            logMsg(`[WARN] unpackWrapToLocal: skipped nested sliceTopTie ${topPort}${item.slice} -> ${ref}`);
          }
        }else{
          if(!tInst._sliceTopTies)tInst._sliceTopTies={};
          if(!Array.isArray(tInst._sliceTopTies[pr.cPort]))tInst._sliceTopTies[pr.cPort]=[];
          tInst._sliceTopTies[pr.cPort].push({slice:item.slice,topName:item.topName});
        }
      }
    }
  }
  for(const [topPort,list] of Object.entries(inst._constSlices||{})){
    for(const item of (Array.isArray(list)?list:[])){
      for(const ref of (pinMap[topPort]||[])){
        const pr=_parsePinRef(ref);if(!pr)continue;
        const targetId=oldInstNameMap.get(pr.cName);
        if(!targetId||!pr.cPort||!instances[targetId])continue;
        const tInst=instances[targetId];
        if(pr.cSlice){
          const folded=_foldSlice1D(pr.cSlice,item.slice,tInst.getPort(pr.cPort));
          if(folded){
            if(!tInst._constSlices)tInst._constSlices={};
            if(!Array.isArray(tInst._constSlices[pr.cPort]))tInst._constSlices[pr.cPort]=[];
            tInst._constSlices[pr.cPort].push({slice:folded,value:item.value});
          }else if(typeof logMsg==='function'){
            logMsg(`[WARN] unpackWrapToLocal: skipped nested constSlice ${topPort}${item.slice} -> ${ref}`);
          }
        }else{
          if(!tInst._constSlices)tInst._constSlices={};
          if(!Array.isArray(tInst._constSlices[pr.cPort]))tInst._constSlices[pr.cPort]=[];
          tInst._constSlices[pr.cPort].push({slice:item.slice,value:item.value});
        }
      }
    }
  }
  for(const [topPort,fillVal] of Object.entries(inst._dstDefaultFill||{})){
    for(const ref of (pinMap[topPort]||[])){
      const pr=_parsePinRef(ref);if(!pr||pr.cSlice)continue;
      const targetId=oldInstNameMap.get(pr.cName);
      if(!targetId||!pr.cPort||!instances[targetId])continue;
      if(!instances[targetId]._dstDefaultFill)instances[targetId]._dstDefaultFill={};
      instances[targetId]._dstDefaultFill[pr.cPort]=fillVal;
    }
  }
  // 5. Remove original Wrap instance, preserve outer wrapper membership, and create deduplicated local Wrapper
  const containingWrappers=wrappers.filter(ow=>ow.instances?.has(instId));
  let outerParentId=null;
  if(containingWrappers.length>0){
    const wDepth=ow=>{let d=0,cur=ow,seen=new Set();while(cur&&cur.parent&&!seen.has(cur.id)){seen.add(cur.id);d++;cur=wrappers.find(x=>x.id===cur.parent);}return d;};
    containingWrappers.sort((a,b)=>wDepth(b)-wDepth(a));
    outerParentId=containingWrappers[0].id;
    for(const ow of containingWrappers){
      ow.instances.delete(instId);
      for(const nid of newInstIds)ow.instances.add(nid);
    }
  }
  if((typeof _micaPreview==='undefined'||!_micaPreview)&&typeof waypoints!=='undefined'){for(let i=waypoints.length-1;i>=0;i--)if(waypoints[i].srcInstId===instId&&typeof deleteWaypoint==='function')deleteWaypoint(waypoints[i]);}
  if((typeof _micaPreview==='undefined'||!_micaPreview)&&typeof document!=='undefined'){
    for(const d of document.querySelectorAll('.waypoint-dot')){
      if(d._busSrc===instId){d._guideLine?.remove();d.remove();}
    }
  }
  if(selectedConnId&&extConns.some(ec=>ec.id===selectedConnId))selectedConnId=null;
  connections=connections.filter(c=>c.srcInst!==instId&&c.dstInst!==instId);
  delete instances[instId];
  if(selectedId===instId)selectedId=null;
  multiSelected.delete(instId);
  const usedModNames=new Set([...Object.values(parser.modules||{}).map(m=>m.name),...wrappers.map(x=>x.name),...(typeof confTopName!=='undefined'&&confTopName?[confTopName]:[])]);
  let wModName=mod.name;
  if(usedModNames.has(wModName)){wModName=mod.name+'_local';let k=1;while(usedModNames.has(wModName))wModName=mod.name+'_local'+(++k);}
  usedModNames.add(wModName);
  const wid=_allocWrapId();
  const wParams=JSON.parse(JSON.stringify(mod.wrapMeta?.params||[])).map(p=>({...p,default:inst.params?.[p.name]??p.default??p.value??'1',value:inst.params?.[p.name]??p.value??p.default??'1'}));
  const w={
    id:wid,name:wModName,instanceName:inst.instanceName,parent:outerParentId,
    x:inst.x,y:inst.y,w:Math.max(360,(maxX-minX)+300),h:Math.max(240,(maxY-minY)+200),
    instances:new Set(newInstIds),collapsed:false,portRenames:{},params:wParams
  };
  wrappers.push(w);
  const wIdMap={};
  const addedChildWrappers=[];
  for(const cw of (wd.wrappers||[])){
    const nwid=_allocWrapId();
    wIdMap[cw.id]=nwid;
    let cwName=cw.name||'sub_wrap';
    if(usedModNames.has(cwName)){let k=1;while(usedModNames.has(cwName+'_local'+(k>1?k:'')))k++;cwName=cwName+'_local'+(k>1?k:'');}
    usedModNames.add(cwName);
    let cwInstName=cw.instanceName||('u_'+cwName.toLowerCase().replace(/[^a-z0-9_]/g,'_'));
    if(usedInstNames.has(cwInstName)){let k=1;while(usedInstNames.has(cwInstName+'_'+k))k++;cwInstName=cwInstName+'_'+k;}
    usedInstNames.add(cwInstName);
    const nw={
      id:nwid,name:cwName,instanceName:cwInstName,parent:cw.parent||null,
      x:(cw.x||0)+ox,y:(cw.y||0)+oy,w:cw.w||240,h:cw.h||160,
      instances:new Set((cw.instances||[]).map(oid=>idMap[oid]).filter(Boolean)),
      collapsed:!!cw.collapsed,portRenames:{...(cw.portRenames||{})},params:JSON.parse(JSON.stringify(cw.params||[]))
    };
    wrappers.push(nw);
    addedChildWrappers.push(nw);
  }
  const enclose=(parent,child)=>{
    const right=Math.max(parent.x+parent.w,child.x+child.w+30);
    const bottom=Math.max(parent.y+parent.h,child.y+child.h+30);
    parent.x=Math.min(parent.x,child.x-30);
    parent.y=Math.min(parent.y,child.y-40);
    parent.w=right-parent.x;parent.h=bottom-parent.y;
  };
  for(const id of newInstIds){
    const child=instances[id];
    enclose(w,{x:child.x,y:child.y,w:child.w||220,h:child.h||Math.max(100,60+24*child.ports.length)});
  }
  for(const nw of addedChildWrappers){
    if(wIdMap[nw.parent])nw.parent=wIdMap[nw.parent];
    else nw.parent=wid;
    enclose(w,nw);
  }
  let enclosed=w;
  for(const outer of containingWrappers){enclose(outer,enclosed);enclosed=outer;}
  rebuildWrapperHierarchy();
  for(const nid of newInstIds)instances[nid]?.invalidateMeta?.();
  if(typeof corpus!=='undefined'&&corpus)corpus.rebuild(parser.modules);
  refreshConnectionWarnings();
  if(!opts.deferRender){refreshModuleList();updateBottomSource();renderAllInstances();updateProps();}
  if(typeof toast==='function')toast(`Unpacked "${inst.instanceName}" to local Wrapper "${wModName}" (${newInstIds.length} inst)`,'success');
  if(typeof logMsg==='function')logMsg(`Unpacked Wrap ${inst.instanceName} → local Wrapper ${wModName}`);
  return w;
}
