// ============================================================
// COORDINATES
// ============================================================
const canvasWrap=document.getElementById('canvas-wrap');
const canvasContainer=document.getElementById('canvas-container');
const instancesLayer=document.getElementById('instances-layer');
const connSvg=document.getElementById('conn-svg');
const selConnSvg=document.getElementById('selected-conn-svg');
const selectedOverlay=document.getElementById('selected-overlay');
function liftSelectedInstance(id){
  selectedOverlay.querySelectorAll('.instance').forEach(d=>instancesLayer.appendChild(d));
  selConnSvg.querySelectorAll('path,circle,g.net-stub-group').forEach(p=>connSvg.appendChild(p));
  // Reset all waypoint dot z-indices
  canvasWrap.querySelectorAll('.waypoint-dot').forEach(d=>{d.style.zIndex='12';});
  if(!id)return;
  const sel=getSelectedIds();
  if(sel.size>0){
    for(const sid of sel){const d=document.getElementById('inst-'+sid);if(d)selectedOverlay.appendChild(d);}
  }else{
    const d=document.getElementById('inst-'+id);if(d)selectedOverlay.appendChild(d);
  }
  // Move bus lines (and their preceding hit-path): selected → selConnSvg, others back → connSvg
  document.querySelectorAll('.bus-line').forEach(line=>{
    const sid=line.dataset.src,did=line.dataset.dst;
    const hit=line.previousElementSibling&&line.previousElementSibling.classList?.contains('hit-path')?line.previousElementSibling:null;
    const tgt=(sid&&did&&(sel.has(sid)||sel.has(did)))?selConnSvg:connSvg;
    if(hit)tgt.appendChild(hit);
    tgt.appendChild(line);
  });
  for(const wp of waypoints){
    if(sel.has(wp.srcInstId)&&wp.lineElem&&wp.lineElem.parentNode===connSvg)selConnSvg.appendChild(wp.lineElem);
    if(sel.has(wp.srcInstId)&&wp.dotElem)wp.dotElem.style.zIndex='30';
  }
  canvasWrap.querySelectorAll('.waypoint-dot').forEach(dot=>{
    if(dot._guideLine&&dot._guideLine.parentNode===connSvg&&sel.has(dot._busSrc))selConnSvg.appendChild(dot._guideLine);
    if(sel.has(dot._busSrc))dot.style.zIndex='30';
  });
}
// Register drag-drop early
canvasWrap.addEventListener('dragover',e=>{e.preventDefault();e.dataTransfer.dropEffect='copy'});
canvasWrap.addEventListener('drop',e=>{
  e.preventDefault();
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  const raw=e.dataTransfer.getData('text/plain');if(!raw)return;
  let keys;
  try{keys=raw.startsWith('[')?JSON.parse(raw):[raw];}catch{return;}
  if(!Array.isArray(keys))keys=[keys];
  const validMods=keys.map(k=>parser.getModule(k)).filter(Boolean);
  if(validMods.length===0)return;
  const sc=screenToCanvas(e.clientX,e.clientY);
  saveSnapshot();
  for(let i=0;i<validMods.length;i++){
    const md=validMods[i];
    const inst=new Instance(md,sc.x-100+i*30,sc.y-20+i*30);instances[inst.id]=inst;
    if(typeof assignToWrapper==='function')assignToWrapper(inst,{deferRender:true});
    inst.autoGroupProtocols();
    if(i===0){selectedId=inst.id;multiSelected.clear();}
    else multiSelected.add(inst.id);
    logMsg(`Instantiated: ${md.name} → ${inst.instanceName}`);
  }
  if(typeof rebuildWrapperHierarchy==='function')rebuildWrapperHierarchy();
  selModKeys.clear();refreshModuleList();
  renderAllInstances();updateProps();renderOutline();
  toast(`Instantiated ${validMods.length} module(s)`,'success');
});
function screenToCanvas(sx,sy){
  const r=canvasWrap.getBoundingClientRect();
  return {x:(sx-r.left-panX)/zoom, y:(sy-r.top-panY)/zoom};
}
function applyTransform(){
  canvasContainer.style.transform=`translate(${panX}px,${panY}px) scale(${zoom})`;
  selectedOverlay.style.transform=`translate(${panX}px,${panY}px) scale(${zoom})`;
  const pct=document.getElementById('btn-zoom-pct');
  if(pct){
    const label=Math.round(zoom*100)+'%';
    if(pct.textContent!==label){
      pct.textContent=label;
      pct.setAttribute('aria-label',`Zoom ${label}. Reset to 100%`);
    }
  }
}
function setCenterZoom(value){
  const next=Math.max(0.1,Math.min(4,value));
  const r=canvasWrap.getBoundingClientRect(),cx=r.width/2,cy=r.height/2;
  panX=cx-(cx-panX)*(next/zoom);panY=cy-(cy-panY)*(next/zoom);zoom=next;
  applyTransform();if(typeof renderMinimap==='function')renderMinimap();
}
function resetZoom100(){setCenterZoom(1);}
function resizeCanvasExtent(){
  let maxX=5000,maxY=5000;
  for(const [id,inst] of Object.entries(instances)){
    const dom=document.getElementById('inst-'+id);
    maxX=Math.max(maxX,inst.x+(dom?dom.offsetWidth:240)+2000);
    maxY=Math.max(maxY,inst.y+(dom?dom.offsetHeight:200)+2000);
  }
  for(const w of wrappers){
    maxX=Math.max(maxX,w.x+w.w+2000);
    maxY=Math.max(maxY,w.y+w.h+2000);
  }
  document.documentElement.style.setProperty('--canvas-size-x',Math.ceil(maxX)+'px');
  document.documentElement.style.setProperty('--canvas-size-y',Math.ceil(maxY)+'px');
}
let dragInfo=null, connDrag=null, busDrag=null, waypoints=[];
// Custom tooltip for waypoints
(function initTooltip(){
  const tt=document.createElement('div');tt.className='waypoint-tooltip';document.body.appendChild(tt);
  window._wpTooltip=tt;
  window._showWpTooltip=(e,html)=>{
    tt.innerHTML=html;tt.classList.add('show');
    const x=e.clientX+12,y=e.clientY-10;
    tt.style.left=(x+tt.offsetWidth+20>window.innerWidth?x-tt.offsetWidth-10:x)+'px';
    tt.style.top=(y+40>window.innerHeight?y-40:y)+'px';
  };
  window._hideWpTooltip=()=>tt.classList.remove('show');
})();

// Delegated tooltips for UI elements with data-tip
document.addEventListener('mouseenter', e => {
  const el = e.target.closest?.('[data-tip]');
  if (!el) return;
  window._showWpTooltip(e, `<span>${escHtml(el.dataset.tip)}</span>`);
}, true);
document.addEventListener('mouseleave', e => {
  if (e.target.closest?.('[data-tip]')) window._hideWpTooltip();
}, true);
// ============================================================
// WAYPOINT SYSTEM
// Each waypoint is a routing node: source → wp1 → wp2 → ... → wpN → target
// ============================================================
function _wpScreen(x,y){return{x:x*zoom+panX,y:y*zoom+panY};}
function placeWaypoint(srcInstId,srcPortName,x,y,srcSlice=null){
  // Convert screen coords to canvas coords
  const cvx=(x-panX)/zoom,cvy=(y-panY)/zoom;
  const normSlice=srcSlice||null;
  // Remove any existing waypoint from the same source port (+ slice)
  for(let i=waypoints.length-1;i>=0;i--){
    if(waypoints[i].srcInstId===srcInstId&&waypoints[i].srcPortName===srcPortName&&(waypoints[i].srcSlice||null)===normSlice){
      waypoints[i].dotElem.remove();waypoints[i].lineElem.remove();waypoints.splice(i,1);
    }
  }
  // Create visual dot (canvas coordinates in scaled container)
  const dot=document.createElement('div');
  dot.className='waypoint-dot';
  dot.style.cssText=`position:absolute;left:${cvx-7}px;top:${cvy-7}px;width:14px;height:14px;border-radius:50%;background:var(--accent2);border:2px solid var(--accent);z-index:12;cursor:pointer;pointer-events:auto`;
  const inst=instances[srcInstId],port=inst?.getPort(srcPortName);
  const dirLabel=port?.direction==='output'?'out':port?.direction==='input'?'in':(port?.direction||'?');
  const w=normSlice?normSlice:(port?.width&&port.width!=='1'?port.width:'');
  const dirCls=port?.direction==='interface'?'iface':port?.direction||'';
  const tooltipHTML=`<b>${escHtml(inst?.instanceName||'?')}</b>:${escHtml(srcPortName)} <span class="wt-dir ${dirCls}">${dirLabel}${escHtml(w)}</span><span class="wt-hint">Drag to continue · Right-click to delete</span>`;
  dot._tooltip=tooltipHTML;
  dot.addEventListener('mouseenter',e=>window._showWpTooltip(e,tooltipHTML));
  dot.addEventListener('mouseleave',window._hideWpTooltip);
  // Create persistent dashed line from source to this waypoint
  const line=document.createElementNS('http://www.w3.org/2000/svg','path');
  line.setAttribute('stroke','var(--accent2)');line.style.strokeWidth='2';
  line.setAttribute('fill','none');line.setAttribute('stroke-dasharray','6 3');
  line.classList.add('waypoint-line');
  const sel=getSelectedIds();
  (sel.has(srcInstId)?selConnSvg:connSvg).appendChild(line);
  const wp={srcInstId,srcPortName,srcSlice:normSlice,x:cvx,y:cvy,dotElem:dot,lineElem:line};
  // Line update function — uses wp.x/wp.y (not captured x/y) so they update on drag
  wp.updateLine=()=>{
    const sDom=document.getElementById('inst-'+wp.srcInstId);
    if(!sDom)return;
    const wr=canvasWrap.getBoundingClientRect();
    const dots=sDom.querySelectorAll('.port-dot[data-port]');
    let bestDist=Infinity,bestPt=null;
    for(const d of dots){
      if(d.dataset.port===wp.srcPortName&&(!wp.srcSlice||(d.dataset.slice||null)===wp.srcSlice)){
        const r=d.getBoundingClientRect();
        if(!r.width&&!r.height)continue;
        const cx=(r.left+r.width/2-wr.left-panX)/zoom,cy=(r.top+r.height/2-wr.top-panY)/zoom;
        const dx=cx-wp.x,dy=cy-wp.y;
        const dist=dx*dx+dy*dy;
        if(dist<bestDist){bestDist=dist;bestPt={x:cx,y:cy};}
      }
    }
    if(!bestPt){
      const sInst=instances[wp.srcInstId];
      const pObj=sInst?.getPort(wp.srcPortName);
      const grp=(wp.srcSlice&&sInst?.portGroups?.find(g=>g.slotMeta?.portSlices?.[wp.srcPortName]===wp.srcSlice))||sInst?.portGroups?.find(g=>g.portNames?.includes(wp.srcPortName));
      const subCg=sInst?.clockGroups?.find(g=>g.portNames?.includes(wp.srcPortName));
      const subRg=sInst?.resetGroups?.find(g=>g.portNames?.includes(wp.srcPortName));
      const sec=pObj?.isClk?'clk':(pObj?.isRst?'rst':null);
      const hdr=(grp?sDom.querySelector(`.group-header[data-group="${CSS.escape(grp.name)}"]`):null)
        ||(subCg?sDom.querySelector(`.group-header[data-clk-group="${CSS.escape(subCg.name)}"]`):null)
        ||(subRg?sDom.querySelector(`.group-header[data-rst-group="${CSS.escape(subRg.name)}"]`):null)
        ||(sec?sDom.querySelector(`.group-header[data-section="${sec}"]`):null);
      if(hdr){
        const hr=hdr.getBoundingClientRect(),card=sDom.getBoundingClientRect();
        const cardCenterX=(card.left+card.width/2-wr.left-panX)/zoom;
        const cx=(wp.x>=cardCenterX?(card.right-4-wr.left-panX):(card.left+4-wr.left-panX))/zoom;
        const cy=(hr.top+hr.height/2-wr.top-panY)/zoom;
        bestPt={x:cx,y:cy};
      }
    }
    if(bestPt){const sx=bestPt.x,sy=bestPt.y;line.setAttribute('d',`M${sx},${sy} C${(sx+wp.x)/2},${sy} ${(sx+wp.x)/2},${wp.y} ${wp.x},${wp.y}`);}
  };
  wp.updateLine();
  // Events
  dot.addEventListener('click',e=>{e.stopPropagation();deleteWaypoint(wp);});
  dot.addEventListener('contextmenu',e=>{
    e.preventDefault();e.stopPropagation();
    const srcP=instances[wp.srcInstId]?.getPort(wp.srcPortName);
    if(srcP?.direction==='interface'&&typeof showContextMenu==='function'&&typeof _expandSingleInterfaceToUserMod==='function'){
      showContextMenu(e.clientX,e.clientY,[
        {label:'🎨 Expand Interface to User Module',action:()=>_expandSingleInterfaceToUserMod(wp.srcInstId,wp.srcPortName,wp.x,wp.y)},
        {label:'🗑 Delete Waypoint',action:()=>deleteWaypoint(wp)}
      ]);
      return;
    }
    deleteWaypoint(wp);
  });
  dot.addEventListener('mousedown',e=>{e.stopPropagation();e.preventDefault();startDragFromWaypoint(wp,e);});
  canvasContainer.appendChild(dot);
  waypoints.push(wp);
}
function startDragFromWaypoint(wp,e){
  // Start drag from the source port dot closest to the waypoint
  const sDom=document.getElementById('inst-'+wp.srcInstId);
  let sx=e.clientX,sy=e.clientY;
  if(sDom){
    const wr=canvasWrap.getBoundingClientRect();
    const wsc=_wpScreen(wp.x,wp.y);
    const wx=wr.left+wsc.x,wy=wr.top+wsc.y;
    let bestDist=Infinity;
    const dots=sDom.querySelectorAll('.port-dot[data-port]');
    for(const d of dots){
      if(d.dataset.port===wp.srcPortName&&(!wp.srcSlice||(d.dataset.slice||null)===wp.srcSlice)){
        const r=d.getBoundingClientRect();
        const cx=r.left+r.width/2,cy=r.top+r.height/2;
        const dist=Math.hypot(cx-wx,cy-wy);
        if(dist<bestDist){bestDist=dist;sx=cx;sy=cy;}
      }
    }
  }
  startConnDrag(wp.srcInstId,wp.srcPortName,{clientX:sx,clientY:sy},wp.srcSlice||null);
}
function deleteWaypoint(wp){
  const idx=waypoints.indexOf(wp);
  if(idx>=0){wp.dotElem.remove();wp.lineElem.remove();waypoints.splice(idx,1);}
  window._hideWpTooltip();
}
function clearWaypoints(){
  for(const wp of waypoints){if(wp.dotElem)wp.dotElem.remove();if(wp.lineElem)wp.lineElem.remove();}
  waypoints=[];
}
function clearAllWaypoints(){
  clearWaypoints();
  canvasWrap.querySelectorAll('.waypoint-dot').forEach(dot=>{
    if(dot._guideLine)dot._guideLine.remove();
    dot.remove();
  });
  if(busDrag&&busDrag._srcDot)busDrag._srcDot=null;
}
function deleteWaypointByInstPort(instId,portName,srcSlice=undefined){
  for(let i=waypoints.length-1;i>=0;i--){
    if(waypoints[i].srcInstId===instId&&waypoints[i].srcPortName===portName&&(srcSlice===undefined||(waypoints[i].srcSlice||null)===(srcSlice||null))){
      if(waypoints[i].dotElem)waypoints[i].dotElem.remove();
      if(waypoints[i].lineElem)waypoints[i].lineElem.remove();
      waypoints.splice(i,1);
    }
  }
}
function startInstDrag(inst,e){
  dragInfo={type:'instance',inst,startSX:e.clientX,startSY:e.clientY,origX:inst.x,origY:inst.y};
  dragInfo._allIds=[];
  const sel=getSelectedIds();
  for(const id of sel){
    if(id===inst.id)continue;
    const mi=instances[id];if(mi){mi._dragOX=mi.x;mi._dragOY=mi.y;dragInfo._allIds.push(id);}
  }
  // Track wrappers whose all instances are selected
  const selSet=getSelectedIds();
  dragInfo._wrappers=[];
  for(const w of wrappers){
    if(w.instances.size===0)continue;
    let allIn=true;
    for(const iid of w.instances){if(!selSet.has(iid)){allIn=false;break;}}
    if(allIn){dragInfo._wrappers.push({wrapper:w,origX:w.x,origY:w.y});}
  }
  // Snapshot original positions of waypoints belonging to any dragged instance (absolute displacement)
  const movedSet=new Set([inst.id,...dragInfo._allIds]);
  dragInfo._wpOrigins=[];
  for(const wp of waypoints){
    if(movedSet.has(wp.srcInstId))dragInfo._wpOrigins.push({wp,ox:wp.x,oy:wp.y});
  }
  dragInfo._busDotOrigins=[];
  canvasWrap.querySelectorAll('.waypoint-dot').forEach(dot=>{
    if(dot._busSrc&&movedSet.has(dot._busSrc)){
      const ol=parseFloat(dot.style.left),ot=parseFloat(dot.style.top);
      if(!isNaN(ol)&&!isNaN(ot))dragInfo._busDotOrigins.push({dot,ol,ot});
    }
  });
}
function startConnDrag(instId,portName,e,slice=null){
  connDrag={srcInstId:instId,srcPortName:portName,srcSlice:slice||null,startSX:e.clientX,startSY:e.clientY,hasMoved:false};
  const line=document.createElementNS('http://www.w3.org/2000/svg','path');
  line.setAttribute('stroke','var(--accent2)');
  line.setAttribute('fill','none');line.setAttribute('stroke-dasharray','5 3');
  line.style.pointerEvents='none';line.classList.add('temp-line');selConnSvg.appendChild(line);connDrag.tempLine=line;
}
function startBusDrag(instId,groupName,e){
  busDrag={srcInstId:instId,srcGroupName:groupName,startSX:e.clientX,startSY:e.clientY,hasMoved:false};
  // Thicker, colorful temp line for bus
  const line=document.createElementNS('http://www.w3.org/2000/svg','path');
  line.setAttribute('stroke','var(--success)');line.style.strokeWidth='3';
  line.setAttribute('fill','none');line.setAttribute('stroke-dasharray','8 4');
  line.style.pointerEvents='none';line.classList.add('temp-line');selConnSvg.appendChild(line);busDrag.tempLine=line;
  toast('Dragging bus: '+(instances[instId]?.portGroups.find(g=>g.name===groupName)?.portNames.length||'?')+' signals','info',1500);
}document.addEventListener('mousemove',e=>{
  // Update selection rectangle
  if(selRect){
    const r=canvasWrap.getBoundingClientRect();
    const ex=e.clientX-r.left,ey=e.clientY-r.top;
    const l=Math.min(selStartX,ex),t=Math.min(selStartY,ey);
    selRect.style.left=l+'px';selRect.style.top=t+'px';
    selRect.style.width=Math.abs(ex-selStartX)+'px';
    selRect.style.height=Math.abs(ey-selStartY)+'px';
    return;
  }
  if(dragInfo&&dragInfo.type==='instance'){
    const dx=(e.clientX-dragInfo.startSX)/zoom,dy=(e.clientY-dragInfo.startSY)/zoom;
    if(!dragInfo._snapshotTaken&&Math.hypot(e.clientX-dragInfo.startSX,e.clientY-dragInfo.startSY)>3){
      saveSnapshot();dragInfo._snapshotTaken=true;
      if(!dragInfo._moveToastShown&&dragInfo._allIds?.length>0){dragInfo._moveToastShown=true;toast(`Moving ${dragInfo._allIds.length+1} selected instances`,'info',1500);}
    }
    dragInfo.inst.x=dragInfo.origX+dx;dragInfo.inst.y=dragInfo.origY+dy;
    const dom=document.getElementById('inst-'+dragInfo.inst.id);
    if(dom){dom.style.left=dragInfo.inst.x+'px';dom.style.top=dragInfo.inst.y+'px';}
    if(dragInfo._allIds){
      for(const mid of dragInfo._allIds){
        const mi=instances[mid];if(!mi)continue;
        mi.x=(mi._dragOX??mi.x)+dx;mi.y=(mi._dragOY??mi.y)+dy;
        const md=document.getElementById('inst-'+mid);
        if(md){md.style.left=mi.x+'px';md.style.top=mi.y+'px';}
      }
    }
    // Move wrappers whose all instances are selected
    if(dragInfo._wrappers){
      for(const {wrapper:w,origX,origY} of dragInfo._wrappers){
        w.x=origX+dx;w.y=origY+dy;
        const wEl=document.getElementById(w.id);
        if(wEl){wEl.style.left=w.x+'px';wEl.style.top=w.y+'px';}
      }
    }
    // Move waypoints from all dragged instances using absolute displacement (no drift)
    for(const {wp,ox,oy} of (dragInfo._wpOrigins||[])){
      wp.x=ox+dx;wp.y=oy+dy;
      if(wp.dotElem){wp.dotElem.style.left=(wp.x-7)+'px';wp.dotElem.style.top=(wp.y-7)+'px';}
      if(wp.updateLine)wp.updateLine();
    }
    // Also move bus waypoint dots belonging to any dragged instance, and update their guide lines
    for(const {dot:d,ol,ot} of (dragInfo._busDotOrigins||[])){
      d.style.left=(ol+dx)+'px';
      d.style.top=(ot+dy)+'px';
      if(d._guideLine){
        const sDom=document.getElementById('inst-'+d._busSrc);
        const hdr=sDom?.querySelector(`.group-header[data-group="${CSS.escape(d._busGrp)}"]`);
        if(hdr){
          const wr=canvasWrap.getBoundingClientRect();
          const hr=hdr.getBoundingClientRect();
          const sx=(hr.left+hr.width/2-wr.left-panX)/zoom,sy=(hr.top+hr.height/2-wr.top-panY)/zoom;
          const cvx=parseFloat(d.style.left)+7,cvy=parseFloat(d.style.top)+7;
          if(!isNaN(cvx))d._guideLine.setAttribute('d',`M${sx},${sy} C${(sx+cvx)/2},${sy} ${(sx+cvx)/2},${cvy} ${cvx},${cvy}`);
          if(!d._guideLine.parentNode){const sel=getSelectedIds();(sel.has(d._busSrc)?selConnSvg:connSvg).appendChild(d._guideLine);}
        }
      }
    }
    renderAllConnectionsRaf();
  }
  if(dragInfo&&dragInfo.type==='wrapper'){
    const dx=(e.clientX-dragInfo.startSX)/zoom,dy=(e.clientY-dragInfo.startSY)/zoom;
    applyWrapperDrag(dx,dy);
    return;
  }
  if(dragInfo&&dragInfo.type==='wrapper-resize'){
    const dx=(e.clientX-dragInfo.startSX)/zoom,dy=(e.clientY-dragInfo.startSY)/zoom;
    if(!dragInfo._snapshotTaken&&Math.hypot(dx,dy)>2){saveSnapshot();dragInfo._snapshotTaken=true;}
    const cls=dragInfo.handle;const wr=dragInfo.wrapper;
    if(cls.includes('wrapper-resize-se')){wr.w=Math.max(100,dragInfo.origW+dx);wr.h=Math.max(80,dragInfo.origH+dy);}
    else if(cls.includes('wrapper-resize-sw')){const nw=Math.max(100,dragInfo.origW-dx);wr.x=dragInfo.origX+(dragInfo.origW-nw);wr.w=nw;wr.h=Math.max(80,dragInfo.origH+dy);}
    else if(cls.includes('wrapper-resize-ne')){const nh=Math.max(80,dragInfo.origH-dy);wr.w=Math.max(100,dragInfo.origW+dx);wr.y=dragInfo.origY+(dragInfo.origH-nh);wr.h=nh;}
    else if(cls.includes('wrapper-resize-nw')){const nw=Math.max(100,dragInfo.origW-dx);const nh=Math.max(80,dragInfo.origH-dy);wr.x=dragInfo.origX+(dragInfo.origW-nw);wr.y=dragInfo.origY+(dragInfo.origH-nh);wr.w=nw;wr.h=nh;}
    const wEl=document.getElementById(wr.id);
    if(wEl){wEl.style.left=wr.x+'px';wEl.style.top=wr.y+'px';wEl.style.width=wr.w+'px';wEl.style.height=wr.h+'px';}
  }
  if(connDrag&&connDrag.tempLine){
    connDrag.hasMoved=true;
    const p0=screenToCanvas(connDrag.startSX,connDrag.startSY);
    const p1=screenToCanvas(e.clientX,e.clientY);
    const mx=(p0.x+p1.x)/2;
    connDrag.tempLine.setAttribute('d',`M${p0.x},${p0.y} C${mx},${p0.y} ${mx},${p1.y} ${p1.x},${p1.y}`);
  }
  if(busDrag&&busDrag.tempLine){
    if(Math.hypot(e.clientX-busDrag.startSX,e.clientY-busDrag.startSY)>4)busDrag.hasMoved=true;
    if(busDrag.hasMoved){
      const p0=screenToCanvas(busDrag.startSX,busDrag.startSY);
      const p1=screenToCanvas(e.clientX,e.clientY);
      const mx=(p0.x+p1.x)/2;
      busDrag.tempLine.setAttribute('d',`M${p0.x},${p0.y} C${mx},${p0.y} ${mx},${p1.y} ${p1.x},${p1.y}`);
    }
  }
  if(dragInfo&&dragInfo.type==='canvas'){
    panX+=e.clientX-dragInfo.startSX;panY+=e.clientY-dragInfo.startSY;
    dragInfo.startSX=e.clientX;dragInfo.startSY=e.clientY;
    applyTransform();if(typeof renderMinimap==='function')renderMinimap();
  }
});
document.addEventListener('mouseup',e=>{
  if(selRect){
    const wr=canvasWrap.getBoundingClientRect();
    const rx=parseFloat(selRect.style.left),ry=parseFloat(selRect.style.top);
    const rw=parseFloat(selRect.style.width),rh=parseFloat(selRect.style.height);
    const isDeselect=selRect._deselect,origCtrl=selRect._origCtrl;
    selRect.remove();selRect=null;
    if(rw<5&&rh<5){
      if(!isDeselect&&!origCtrl&&(selectedId||multiSelected.size>0||selectedWrapper)){
        selectedId=null;multiSelected.clear();selectedWrapper=null;
        document.querySelectorAll('.instance').forEach(d=>d.classList.remove('selected','multi-selected'));
        liftSelectedInstance(null);renderAllConnectionsRaf();updateProps();
      }
      return;
    }
    const selSet=new Set();
    for(const id of Object.keys(instances)){
      const dom=document.getElementById('inst-'+id);
      if(!dom)continue;
      const dr=dom.getBoundingClientRect();
      const ix=dr.left-wr.left,iy=dr.top-wr.top,iw=dr.width,ih=dr.height;
      if(ix+iw>rx&&ix<rx+rw&&iy+ih>ry&&iy<ry+rh)selSet.add(id);
    }
    if(selSet.size>0){
      selectedWrapper=null;
      if(isDeselect){
        for(const id of selSet){if(id===selectedId)selectedId=null;multiSelected.delete(id);}
        if(!selectedId&&multiSelected.size>0){selectedId=[...multiSelected][0];multiSelected.delete(selectedId);}
      }else{
        selectedId=[...selSet][0];multiSelected=new Set([...selSet].slice(1));
      }
      updateProps();renderAllInstances();
    }
    return;
  }
  if(dragInfo&&dragInfo.type==='canvas'){
    const moved=Math.hypot(e.clientX-dragInfo.origSX,e.clientY-dragInfo.origSY);
    if(moved<4&&!(e.ctrlKey||e.metaKey)&&(selectedId||multiSelected.size>0||selectedWrapper)){
      selectedId=null;multiSelected.clear();selectedWrapper=null;
      document.querySelectorAll('.instance').forEach(d=>d.classList.remove('selected','multi-selected'));
      liftSelectedInstance(null);renderAllConnectionsRaf();updateProps();
    }
  }
  if(dragInfo&&(dragInfo.type==='instance'||dragInfo.type==='wrapper-resize')){
    const changedScopes=new Set();
    const ids=dragInfo.type==='instance'?new Set([dragInfo.inst.id,...(dragInfo._allIds||[])]):Object.keys(instances);
    for(const id of ids){
      if(instances[id])assignToWrapper(instances[id],{deferRender:true,changedScopes});
    }
    rebuildWrapperHierarchy();
    for(const inst of changedScopes)inst.invalidateMeta?.();
    refreshConnectionWarnings();
    if(changedScopes.size)renderAllInstances();
    else{renderWrappers();renderAllConnectionsRaf();}
    updateProps();
  }
  if(dragInfo&&dragInfo.type==='wrapper'){
    const changedIds=new Set();
    for(const moved of wrapperSubtree(dragInfo.wrapper)){
      if(!moved.parent)continue;
      const parent=wrappers.find(w=>w.id===moved.parent);if(!parent)continue;
      const cx=moved.x+moved.w/2,cy=moved.y+moved.h/2;
      if(cx>=parent.x&&cx<=parent.x+parent.w&&cy>=parent.y&&cy<=parent.y+parent.h)continue;
      let cur=parent;
      while(cur){
        for(const id of moved.instances){
          if(cur.instances.delete(id)&&cur.params?.length)changedIds.add(id);
        }
        cur=wrappers.find(w=>w.id===cur.parent);
      }
    }
    rebuildWrapperHierarchy();
    if(changedIds.size)_refreshWrapperScope(changedIds);
    else{renderWrappers();updateProps();}
  }
  if(connDrag){
    let targetDot=null;
    const el=document.elementFromPoint(e.clientX,e.clientY);
    targetDot=el?.closest?.('.port-dot[data-port]');
    // Also accept drop on port name
    if(!targetDot||!targetDot.dataset.port){
      const nameEl=el?.closest?.('.port-name');
      if(nameEl){
        const slot=nameEl.closest('.port-slot');
        targetDot=slot?.querySelector('.port-dot[data-port]');
      }
    }
    // Check if dropped on Auto Add Port area - auto-create port
    if(!targetDot||!targetDot.dataset.port){
      // Temp line captures pointer events - hide it to check element underneath
      if(connDrag.tempLine)connDrag.tempLine.style.display='none';
      const underEl=document.elementFromPoint(e.clientX,e.clientY);
      if(connDrag.tempLine)connDrag.tempLine.style.display='';
      const idom=underEl?.closest?.('.auto-add-ports')?.closest?.('.instance');const did=idom?.dataset?.instId;
      const dInst=did?instances[did]:null;
      if(did&&did!==connDrag.srcInstId&&dInst&&dInst.moduleKey.startsWith('__user__::')){
        const sInst=instances[connDrag.srcInstId];
        // Check if source port is from a collapsed group - create all group ports (slice-aware for virtual slots)
        const srcGrp=sInst?.portGroups.find(g=>g._collapsed&&g.portNames.includes(connDrag.srcPortName)&&(!g.slotMeta||(g.slotMeta.portSlices?.[connDrag.srcPortName]||null)===(connDrag.srcSlice||null)));
        const srcPorts=srcGrp?srcGrp.portNames.map(pn=>({name:pn,port:sInst.getPort(pn)})).filter(x=>x.port)
          :[{name:connDrag.srcPortName,port:sInst?.getPort(connDrag.srcPortName)}].filter(x=>x.port);
        if(srcPorts.length>0){
          saveSnapshot();
          const srcParams=sInst.getEvalParams();
          for(const {name:pn,port:sp} of srcPorts){
            const isIf=sp.direction==='interface';
            const newDir=isIf?'interface':(sp.direction==='output'?'input':(sp.direction==='input'?'output':'inout'));
            let newName=pn,n=1;
            while(dInst.ports.some(p=>p.name===newName)){n++;newName=pn+'_'+n;}
            const slotSlice=srcGrp?.slotMeta?.portSlices?.[pn]||(srcGrp?null:(connDrag.srcSlice||null));
            const effShape=(slotSlice&&typeof _slicePortShape==='function')?_slicePortShape(sp,slotSlice,srcParams):{width:sp.width||'',dimensions:[...(sp.dimensions||[])]};
            let newWidth=effShape.width||'';
            if(newWidth){
              const brs=typeof _extractTopBrackets==='function'?_extractTopBrackets(newWidth):[];
              if(brs.length){
                let outW='',posW=0;
                for(const b of brs){
                  outW+=newWidth.slice(posW,b.start);posW=b.end;
                  const rb=_rangeBits(b.inner,srcParams);
                  if(rb!==null)outW+='['+(rb-1)+':0]';
                  else{const v=_resolveExpr(b.inner,srcParams);outW+=v!==null&&v>=0?('['+v+']'):b.raw;}
                }
                newWidth=outW+newWidth.slice(posW);
              }
            }
            const newDims=[];for(const d of(effShape.dimensions||[])){const rb=_rangeBits(d,srcParams);const v=rb!==null?rb:_resolveExpr(d,srcParams);newDims.push(v!==null&&v>=0?String(v):d);}
            let targetIfMp=sp.ifModport||'';
            let ifDef=null;
            if(isIf&&sp.ifType&&typeof _findComplementaryModport==='function'){
              ifDef=Object.values(parser.modules||{}).find(m=>m.isInterface&&m.name===sp.ifType)||null;
              const isSrcIf=!!parser.modules[sInst.moduleKey]?.isInterface;
              if(!isSrcIf&&ifDef){
                const comp=_findComplementaryModport(ifDef,sp.ifModport);
                if(comp)targetIfMp=comp;
              }
            }
            const effType=typeof _preservePortTypeForSlice==='function'?_preservePortTypeForSlice(sp,slotSlice):(slotSlice?'':(sp.type||''));
            const port={name:newName,direction:newDir,width:newWidth,dimensions:newDims,type:effType,isClk:false,isRst:false,ifType:sp.ifType||'',ifModport:targetIfMp};
            dInst.ports.push(port);dInst.ungroupedPorts.push(newName);
            const mod=parser.modules[dInst.moduleKey];if(mod)mod.ports.push({...port});
            addConnection(connDrag.srcInstId,pn,did,newName,{skipSnapshot:true,fromAutoConnect:true,srcSlice:slotSlice||null});
            if(isIf&&ifDef&&targetIfMp&&typeof _unwrapInterfaceIntoUserMod==='function'){
              _unwrapInterfaceIntoUserMod(dInst,ifDef,targetIfMp,srcParams,pn,newName);
            }
          }
          syncUserModuleInstances(dInst);
          refreshConnectionWarnings();
          deleteWaypointByInstPort(connDrag.srcInstId,connDrag.srcPortName,connDrag.srcSlice||null);
          renderAllInstances();renderAllConnectionsRaf();updateProps();
          if(connDrag.tempLine)connDrag.tempLine.remove();connDrag=null;
          return;
        }
      }
    }
    // Snap: find closest port dot within 25px
    if(!targetDot||!targetDot.dataset.port){
      let bestDist=25,bestDot=null;
      document.querySelectorAll('.port-dot[data-port]').forEach(d=>{
        const r=d.getBoundingClientRect();
        if(!r.width&&!r.height)return;
        const cx=r.left+r.width/2,cy=r.top+r.height/2;
        const dist=Math.hypot(e.clientX-cx,e.clientY-cy);
        if(dist<bestDist){bestDist=dist;bestDot=d;}
      });
      targetDot=bestDot;
    }
    if(targetDot&&targetDot.dataset.port){
      const idom=targetDot.closest('.instance');const did=idom?.dataset?.instId;
      const dstSl=targetDot.dataset.slice||null;
      const srcSl=connDrag.srcSlice||null;
      if(did&&(did!==connDrag.srcInstId||targetDot.dataset.port!==connDrag.srcPortName||dstSl!==srcSl)){
        addConnection(connDrag.srcInstId,connDrag.srcPortName,did,targetDot.dataset.port,{srcSlice:srcSl,dstSlice:dstSl});
        deleteWaypointByInstPort(connDrag.srcInstId,connDrag.srcPortName,srcSl);
        renderAllInstances();renderAllConnectionsRaf();updateProps();
      }
    }else{
      const el2=document.elementFromPoint(e.clientX,e.clientY);
      const wpDot=el2?.closest?.('.waypoint-dot');
      if(wpDot){
        const wp=waypoints.find(w=>w.dotElem===wpDot);
        if(wp&&(wp.srcInstId!==connDrag.srcInstId||wp.srcPortName!==connDrag.srcPortName||(wp.srcSlice||null)!==(connDrag.srcSlice||null))){
          addConnection(connDrag.srcInstId,connDrag.srcPortName,wp.srcInstId,wp.srcPortName,{srcSlice:connDrag.srcSlice||null,dstSlice:wp.srcSlice||null});
          // Remove both waypoints
          for(const w of [wp])deleteWaypoint(w);
          for(let i=waypoints.length-1;i>=0;i--){
            if(waypoints[i].srcInstId===connDrag.srcInstId&&waypoints[i].srcPortName===connDrag.srcPortName&&(waypoints[i].srcSlice||null)===(connDrag.srcSlice||null))deleteWaypoint(waypoints[i]);
          }
          renderAllInstances();renderAllConnectionsRaf();updateProps();
          if(connDrag.tempLine)connDrag.tempLine.remove();connDrag=null;
          return;
        }
      }
      // No target — check if release point is on an instance (misclick on card)
      let onInstance=false;
      const ex=e.clientX,ey=e.clientY;
      for(const id of Object.keys(instances)){
        const dom=document.getElementById('inst-'+id);
        if(dom){const r=dom.getBoundingClientRect();if(ex>=r.left&&ex<=r.right&&ey>=r.top&&ey<=r.bottom){onInstance=true;break;}}
      }
      if(!onInstance&&connDrag.hasMoved){
        const r=canvasWrap.getBoundingClientRect();
        const wx=e.clientX-r.left,wy=e.clientY-r.top;
        // [mica4 A5] Protect 1-to-N fanout: only detach on Alt+drag or single-connection input
        const srcPortObj=instances[connDrag.srcInstId]?.getPort(connDrag.srcPortName);
        const dragSlice=connDrag.srcSlice||null;
        const related=connections.filter(c=>
          (c.srcInst===connDrag.srcInstId&&c.srcPort===connDrag.srcPortName&&(!dragSlice||(c.srcSlice||null)===dragSlice))||
          (c.dstInst===connDrag.srcInstId&&c.dstPort===connDrag.srcPortName&&(!dragSlice||(c.dstSlice||null)===dragSlice)));
        const isInput=srcPortObj?.direction==='input';
        const allowDetach=e.altKey||(isInput&&related.length===1);
        let detached=false;
        if(allowDetach&&related.length>0){
          saveSnapshot();
          for(const c of related){
            const idx=connections.indexOf(c);
            if(idx>=0)connections.splice(idx,1);
            if(selectedConnId===c.id)selectedConnId=null;
            if(c.dstSlice&&typeof _cleanupOrphanConstSlices==='function')_cleanupOrphanConstSlices(c.dstInst,c.dstPort);
            const isSrcEnd=c.srcInst===connDrag.srcInstId&&c.srcPort===connDrag.srcPortName&&(!dragSlice||c.srcSlice===dragSlice);
            const otherInst=isSrcEnd?c.dstInst:c.srcInst;
            const otherPort=isSrcEnd?c.dstPort:c.srcPort;
            const otherSlice=isSrcEnd?c.dstSlice:c.srcSlice;
            placeWaypoint(otherInst,otherPort,wx,wy,otherSlice||null);
            detached=true;
          }
        }
        if(!detached)placeWaypoint(connDrag.srcInstId,connDrag.srcPortName,wx,wy,connDrag.srcSlice||null);
        if(detached)refreshConnectionWarnings();
        renderAllInstances();renderAllConnectionsRaf();
      }
    }
    if(connDrag.tempLine)connDrag.tempLine.remove();connDrag=null;
  }
  if(busDrag){
    if(busDrag.hasMoved){window._suppressGroupClick=true;setTimeout(()=>{window._suppressGroupClick=false;},0);}
    let header=null;
    const el=document.elementFromPoint(e.clientX,e.clientY);
    header=el?.closest?.('.group-header');
    if(!header||!header.dataset.group){
      if(busDrag.tempLine)busDrag.tempLine.style.display='none';
      const underEl=document.elementFromPoint(e.clientX,e.clientY);
      if(busDrag.tempLine)busDrag.tempLine.style.display='';
      const idom=underEl?.closest?.('.auto-add-ports')?.closest?.('.instance');const did=idom?.dataset?.instId;
      const dInst=did?instances[did]:null;
      if(did&&did!==busDrag.srcInstId&&dInst&&dInst.moduleKey.startsWith('__user__::')){
        const sInst=instances[busDrag.srcInstId];
        const sGrp=sInst?.portGroups.find(g=>g.name===busDrag.srcGroupName);
        if(sGrp?.portNames?.length){
          saveSnapshot();
          const srcParams=sInst.getEvalParams();
          let added=0;
          for(const pn of sGrp.portNames){
            const sp=sInst.getPort(pn);if(!sp)continue;
            const isIf=sp.direction==='interface';
            const newDir=isIf?'interface':(sp.direction==='output'?'input':(sp.direction==='input'?'output':'inout'));
            let newName=pn,n=1;
            while(dInst.ports.some(p=>p.name===newName)){n++;newName=pn+'_'+n;}
            const slotSlice=sGrp.slotMeta?.portSlices?.[pn]||null;
            const effShape=(slotSlice&&typeof _slicePortShape==='function')?_slicePortShape(sp,slotSlice,srcParams):{width:sp.width||'',dimensions:[...(sp.dimensions||[])]};
            let newWidth=effShape.width||'';
            if(newWidth){
              const brs=typeof _extractTopBrackets==='function'?_extractTopBrackets(newWidth):[];
              if(brs.length){
                let outW='',posW=0;
                for(const b of brs){
                  outW+=newWidth.slice(posW,b.start);posW=b.end;
                  const rb=_rangeBits(b.inner,srcParams);
                  if(rb!==null)outW+='['+(rb-1)+':0]';
                  else{const v=_resolveExpr(b.inner,srcParams);outW+=v!==null&&v>=0?('['+v+']'):b.raw;}
                }
                newWidth=outW+newWidth.slice(posW);
              }
            }
            const newDims=[];
            for(const d of(effShape.dimensions||[])){const rb=_rangeBits(d,srcParams);const v=rb!==null?rb:_resolveExpr(d,srcParams);newDims.push(v!==null&&v>=0?String(v):d);}
            let targetIfMp=sp.ifModport||'';
            let ifDef=null;
            if(isIf&&sp.ifType&&typeof _findComplementaryModport==='function'){
              ifDef=Object.values(parser.modules||{}).find(m=>m.isInterface&&m.name===sp.ifType)||null;
              const isSrcIf=!!parser.modules[sInst.moduleKey]?.isInterface;
              if(!isSrcIf&&ifDef){
                const comp=_findComplementaryModport(ifDef,sp.ifModport);
                if(comp)targetIfMp=comp;
              }
            }
            const effType=typeof _preservePortTypeForSlice==='function'?_preservePortTypeForSlice(sp,slotSlice):(slotSlice?'':(sp.type||''));
            const port={name:newName,direction:newDir,width:newWidth,dimensions:newDims,type:effType,isClk:false,isRst:false,ifType:sp.ifType||'',ifModport:targetIfMp};
            dInst.ports.push(port);dInst.ungroupedPorts.push(newName);
            const mod=parser.modules[dInst.moduleKey];if(mod)mod.ports.push({...port});
            addConnection(busDrag.srcInstId,pn,did,newName,{skipSnapshot:true,fromAutoConnect:true,srcSlice:slotSlice||null});
            if(isIf&&ifDef&&targetIfMp&&typeof _unwrapInterfaceIntoUserMod==='function'){
              _unwrapInterfaceIntoUserMod(dInst,ifDef,targetIfMp,srcParams,pn,newName);
            }
            added++;
          }
          syncUserModuleInstances(dInst);
          refreshConnectionWarnings();
          renderAllInstances();renderAllConnectionsRaf();updateProps();
          toast(`Auto-added ${added} port(s)`,'success');
          if(busDrag._srcDot){if(busDrag._srcDot._guideLine)busDrag._srcDot._guideLine.remove();busDrag._srcDot.remove();}
          if(busDrag.tempLine)busDrag.tempLine.remove();
          busDrag=null;return;
        }
      }
    }
    // Check if over a bus waypoint dot - connect groups and delete both dots
    if(busDrag.tempLine)busDrag.tempLine.style.display='none';
    const wpEl=document.elementFromPoint(e.clientX,e.clientY);
    if(busDrag.tempLine)busDrag.tempLine.style.display='';
    const wpDot=wpEl?.closest?.('.waypoint-dot');
    if(wpDot&&wpDot._busSrc&&wpDot._busGrp&&(wpDot._busSrc!==busDrag.srcInstId||wpDot._busGrp!==busDrag.srcGroupName)){
      const cnt=autoConnectGroup(busDrag.srcInstId,busDrag.srcGroupName,wpDot._busSrc,wpDot._busGrp,true);
      if(cnt>0){toast(`Connected ${cnt} signal(s)`,'success',2000);logMsg(`Bus connected via waypoint`);}
      else if(cnt===0)toast('No matching signals found','info',2000);
      // Delete both waypoint dots
      if(wpDot._guideLine)wpDot._guideLine.remove();
      wpDot.remove();
      if(busDrag._srcDot){
        if(busDrag._srcDot._guideLine)busDrag._srcDot._guideLine.remove();
        busDrag._srcDot.remove();
      }
      if(busDrag.tempLine)busDrag.tempLine.remove();busDrag=null;
      renderAllInstances();renderAllConnectionsRaf();updateProps();
      return;
    }
    // Snap to nearest group header within range
    if(!header||!header.dataset.group){
      let bestDist=100,bestHdr=null;
      document.querySelectorAll('.group-header[data-group]').forEach(h=>{
        const r=h.getBoundingClientRect();
        if(!r.width&&!r.height)return;
        const cx=r.left+r.width/2,cy=r.top+r.height/2;
        const dist=Math.hypot(e.clientX-cx,e.clientY-cy);
        if(dist<bestDist){bestDist=dist;bestHdr=h;}
      });
      if(bestHdr)header=bestHdr;
    }
    if(header&&header.dataset.group){
      const idom=header.closest('.instance');const did=idom?.dataset?.instId;
      if(did&&(did!==busDrag.srcInstId||header.dataset.group!==busDrag.srcGroupName)){
        const cnt=autoConnectGroup(busDrag.srcInstId,busDrag.srcGroupName,did,header.dataset.group,true);
        if(cnt===0)toast('No matching signals found','info',2000);
        else if(cnt>0){toast(`Connected ${cnt} signal(s)`,'success',2000);logMsg(`Bus connected: ${busDrag.srcGroupName} → ${header.dataset.group}`);}
        if(busDrag._srcDot){if(busDrag._srcDot._guideLine)busDrag._srcDot._guideLine.remove();busDrag._srcDot.remove();}
        if(busDrag.tempLine)busDrag.tempLine.remove();busDrag=null;
        renderAllInstances();renderAllConnectionsRaf();updateProps();
        return;
      }
    }
    // No target group — create a floating waypoint with guide line (only if dragged, not on instance)
      if(busDrag.hasMoved){
      let onInst=false;
      for(const id of Object.keys(instances)){
        const dom=document.getElementById('inst-'+id);
        if(dom){const r=dom.getBoundingClientRect();if(e.clientX>=r.left&&e.clientX<=r.right&&e.clientY>=r.top&&e.clientY<=r.bottom){onInst=true;break;}}
      }
      if(!onInst){
      const r2=canvasWrap.getBoundingClientRect();
      const wx=e.clientX-r2.left,wy=e.clientY-r2.top;
      const dot=document.createElement('div');
      dot.className='waypoint-dot';
      const cvx=(wx-panX)/zoom,cvy=(wy-panY)/zoom;
      dot.style.cssText=`position:absolute;left:${cvx-7}px;top:${cvy-7}px;width:14px;height:14px;border-radius:50%;background:var(--success);border:2px solid var(--accent);z-index:12;cursor:crosshair;pointer-events:auto`;
      dot._canvasX=cvx;dot._canvasY=cvy;
      // Store source info for later drag and hover
      dot._busSrc=busDrag.srcInstId;dot._busGrp=busDrag.srcGroupName;
      const si2=instances[busDrag.srcInstId];
      dot._tooltip=`<b>${escHtml(si2?.instanceName||'?')}</b>:${escHtml(busDrag.srcGroupName)} <span class="wt-dir iface">bus</span><span class="wt-hint">Drag to continue · Right-click to delete</span>`;
      dot.addEventListener('mouseenter',event=>window._showWpTooltip(event,dot._tooltip));
      dot.addEventListener('mouseleave',window._hideWpTooltip);
      // Draw dash line from source group header
      const si=instances[busDrag.srcInstId];
      if(si){
        const sDom=document.getElementById('inst-'+busDrag.srcInstId);
        const hdr=sDom?.querySelector(`.group-header[data-group="${CSS.escape(busDrag.srcGroupName)}"]`);
        if(hdr){
          const hr=hdr.getBoundingClientRect();
          const sx=(hr.left+hr.width/2-r2.left-panX)/zoom,sy=(hr.top+hr.height/2-r2.top-panY)/zoom;
          const line=document.createElementNS('http://www.w3.org/2000/svg','path');
          line.setAttribute('stroke','var(--success)');
          line.setAttribute('fill','none');line.setAttribute('stroke-dasharray','6 3');
          line.classList.add('waypoint-line');
          line.setAttribute('d',`M${sx},${sy} C${(sx+cvx)/2},${sy} ${(sx+cvx)/2},${cvy} ${cvx},${cvy}`);
          const sel=getSelectedIds();
          (sel.has(busDrag.srcInstId)?selConnSvg:connSvg).appendChild(line);
          dot._guideLine=line;
        }
      }
      dot.addEventListener('click',ev=>{ev.stopPropagation();window._hideWpTooltip();if(dot._guideLine)dot._guideLine.remove();dot.remove();});
      dot.addEventListener('contextmenu',ev=>{ev.preventDefault();window._hideWpTooltip();if(dot._guideLine)dot._guideLine.remove();dot.remove();});
      dot.addEventListener('mousedown',ev=>{
        if(ev.button!==0)return;
        ev.stopPropagation();ev.preventDefault();
        startBusDrag(dot._busSrc,dot._busGrp,ev);
        busDrag._srcDot=dot; // track for cleanup
      });
      canvasContainer.appendChild(dot);
      toast('Bus waypoint placed','info',1500);
      }
      }
    if(busDrag.tempLine)busDrag.tempLine.remove();
    if(busDrag._srcDot){if(busDrag._srcDot._guideLine)busDrag._srcDot._guideLine.remove();busDrag._srcDot.remove();}
    busDrag=null;
  }
  const wasInstOrWrapDrag=dragInfo&&(dragInfo.type==='instance'||dragInfo.type==='wrapper'||dragInfo.type==='wrapper-resize');
  dragInfo=null;
  if(wasInstOrWrapDrag){
    resizeCanvasExtent();
    renderAllConnectionsRaf();
  }
  canvasWrap.style.cursor=canvasMode==='drag'?'grab':'crosshair';
});
canvasWrap.addEventListener('mousedown',e=>{
  if(e.target.closest('.instance')||e.target.closest('.wrapper-box')||e.target.closest('.waypoint-dot')||e.target.closest('.wrapper-resize')||e.target.closest('.ctx-menu')||e.target.closest('#drill-breadcrumb')||e.target.closest('#minimap')||e.target.closest('#minimap-reopen'))return;
  const hadConnSel=!!selectedConnId;
  selectedConnId=null;document.querySelectorAll('.port-flash').forEach(el=>el.classList.remove('port-flash'));
  if(hadConnSel){renderAllConnectionsRaf();updateProps();}
  if(e.button===0){
    if(canvasMode==='select'||e.ctrlKey||e.metaKey){
      // Start selection rectangle
      const r=canvasWrap.getBoundingClientRect();
      selStartX=e.clientX-r.left;selStartY=e.clientY-r.top;
      selRect=document.createElement('div');
      const isDeselect=canvasMode==='select'&&(e.ctrlKey||e.metaKey);
      selRect.style.cssText=`position:absolute;left:${selStartX}px;top:${selStartY}px;width:0;height:0;border:1px dashed ${isDeselect?'var(--danger)':'var(--accent)'};background:${isDeselect?'rgba(224,108,117,.1)':'rgba(97,175,239,.1)'};z-index:100;pointer-events:none`;
      selRect._deselect=isDeselect;
      selRect._origCtrl=!!(e.ctrlKey||e.metaKey);
      canvasWrap.appendChild(selRect);
    }else{
      dragInfo={type:'canvas',startSX:e.clientX,startSY:e.clientY,origSX:e.clientX,origSY:e.clientY};
      canvasWrap.style.cursor='grabbing';
    }
  }
});
function updateAllWaypoints(){
  for(const wp of waypoints){if(wp.updateLine)wp.updateLine();if(wp.lineElem&&!wp.lineElem.parentNode){const sel=getSelectedIds();(sel.has(wp.srcInstId)?selConnSvg:connSvg).appendChild(wp.lineElem);}}
  const bwDots=canvasWrap.querySelectorAll('.waypoint-dot');
  for(const d of bwDots){
    if(d._guideLine&&d._busSrc){
      const sDom=document.getElementById('inst-'+d._busSrc);
      const si=instances[d._busSrc];
      d._tooltip=`<b>${escHtml(si?.instanceName||'?')}</b>:${escHtml(d._busGrp||'?')} <span class="wt-dir iface">bus</span><span class="wt-hint">Drag to continue · Right-click to delete</span>`;
      const hdr=sDom?.querySelector(`.group-header[data-group="${CSS.escape(d._busGrp)}"]`);
      if(hdr){
        const wr=canvasWrap.getBoundingClientRect();
        const hr=hdr.getBoundingClientRect();
        const sx=(hr.left+hr.width/2-wr.left-panX)/zoom,sy=(hr.top+hr.height/2-wr.top-panY)/zoom;
        const cvx=parseFloat(d.style.left)+7,cvy=parseFloat(d.style.top)+7;
        if(!isNaN(cvx))d._guideLine.setAttribute('d',`M${sx},${sy} C${(sx+cvx)/2},${sy} ${(sx+cvx)/2},${cvy} ${cvx},${cvy}`);
      }
    }
  }
}
canvasWrap.addEventListener('wheel',e=>{
  e.preventDefault();
  if(e.ctrlKey||e.metaKey){
    // Smooth exponential zoom
    const factor=Math.exp(-Math.max(-120,Math.min(120,e.deltaY))*0.002);
    const nz=Math.max(0.1,Math.min(4,zoom*factor));
    const r=canvasWrap.getBoundingClientRect(),cx=e.clientX-r.left,cy=e.clientY-r.top;
    panX=cx-(cx-panX)*(nz/zoom);panY=cy-(cy-panY)*(nz/zoom);zoom=nz;
  }else if(e.shiftKey){
    // Horizontal pan
    panX-=e.deltaY;panY-=e.deltaX;
  }else{
    // Vertical pan
    panX-=e.deltaX;panY-=e.deltaY;
  }
  applyTransform();if(typeof renderMinimap==='function')renderMinimap();
},{passive:false});
