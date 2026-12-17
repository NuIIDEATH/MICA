// ====== ui.js ======
// ============================================================
function _isTypingTarget(target=document.activeElement){
  return ['INPUT','TEXTAREA','SELECT'].includes(target?.tagName)||!!target?.isContentEditable;
}
if(typeof document!=='undefined'){
  document.addEventListener('keydown',e=>{
    if(e.key!=='Escape')return;
    const ctxMenu=document.getElementById('ctx-menu')||document.querySelector('.ctx-menu');
    if(ctxMenu){ctxMenu.remove();e.preventDefault();e.stopImmediatePropagation();return;}
    const qf=document.getElementById('quick-find-bar');
    if(qf){if(qf._closeBar)qf._closeBar();else qf.remove();e.preventDefault();e.stopImmediatePropagation();return;}
    const ov=document.querySelector('.modal-overlay');
    if(ov){
      if(ov.querySelector('#conf-top-name')&&typeof _cancelConfDialog==='function')_cancelConfDialog(ov);
      else ov.remove();
      e.preventDefault();e.stopImmediatePropagation();return;
    }
    if(window._pendingBus||connDrag||busDrag){
      window._pendingBus=null;
      if(connDrag&&connDrag.tempLine)connDrag.tempLine.remove();connDrag=null;
      if(busDrag&&busDrag.tempLine)busDrag.tempLine.remove();busDrag=null;
      renderAllConnections();toast('Cancelled','info');
      e.preventDefault();e.stopImmediatePropagation();return;
    }
    if(_isTypingTarget(e.target))return;
    if(typeof isReadOnlyView==='function'&&isReadOnlyView()){
      e.preventDefault();e.stopImmediatePropagation();exitWrapDrillDown();return;
    }
    selectedConnId=null;if(typeof clearAllWaypoints==='function')clearAllWaypoints();
    renderAllConnections();toast('Cancelled','info');
  },true);
}
document.addEventListener('keydown',e=>{
  if(e.key==='Escape')return;
  // Dialog shortcuts belong to the dialog. Do not mutate the canvas behind a preview.
  if(document.querySelector('.modal-overlay')){
    if(!_isTypingTarget(e.target)&&(e.ctrlKey||e.metaKey)&&['d','z','y','g','a','f'].includes(e.key.toLowerCase()))e.preventDefault();
    return;
  }
  if(typeof isReadOnlyView==='function'&&isReadOnlyView()){
    const k=e.key.toLowerCase();
    if((e.key==='Delete'||e.key==='Backspace'||((e.ctrlKey||e.metaKey)&&(['d','z','y','g'].includes(k)||(k==='c'&&e.shiftKey))))&&!_isTypingTarget()){
      e.preventDefault();toast('Read-only view — press Esc to return','info');return;
    }
  }
  if(e.key==='Delete'&&!_isTypingTarget()){
    if(selectedConnId){
      if(typeof _deleteSelectedConn==='function')_deleteSelectedConn();
      else{
        saveSnapshot();
        connections=connections.filter(c=>c.id!==selectedConnId);
        refreshConnectionWarnings();
        selectedConnId=null;
        renderAllInstances();
        updateProps();
      }
      logMsg('Connection deleted via Delete key');
    }
    else if(selectedId||multiSelected.size){
      const ids=getSelectedIds();
      saveSnapshot();
      for(const id of ids)deleteInstance(id,{skipSnapshot:true,deferRender:true});
      refreshConnectionWarnings();
      if(typeof rebuildWrapperHierarchy==='function')rebuildWrapperHierarchy();
      if(typeof renderAllInstances==='function')renderAllInstances();
      if(typeof updateProps==='function')updateProps();
    }
    else if(selectedWrapper){
      deleteWrapper(selectedWrapper);
      selectedWrapper=null;
      updateProps();
    }
  }
  const k=e.key.toLowerCase(),mod=e.ctrlKey||e.metaKey;
  if(k==='d'&&mod&&(selectedId||multiSelected.size>0)&&!_isTypingTarget()){e.preventDefault();duplicateInstance(selectedId);}
  if(k==='z'&&mod&&!e.shiftKey&&!_isTypingTarget()){e.preventDefault();undo();}
  if((k==='y'&&mod||k==='z'&&mod&&e.shiftKey)&&!_isTypingTarget()){e.preventDefault();redo();}
  if(k==='g'&&mod&&!_isTypingTarget()){e.preventDefault();autoGroupSelected();}
  if(k==='c'&&mod&&e.shiftKey&&!_isTypingTarget()){e.preventDefault();document.getElementById('btn-auto-connect').click();}
  if(k==='a'&&mod&&!_isTypingTarget()){
    e.preventDefault();
    selectedWrapper=null;selectedConnId=null;
    const hiddenByCollapsed=new Set(wrappers.filter(w=>w.collapsed).flatMap(w=>[...w.instances]));
    const all=Object.keys(instances).filter(id=>!hiddenByCollapsed.has(id));
    if(all.length>0){selectedId=all[0];multiSelected=new Set(all.slice(1));}
    renderAllInstances();updateProps();
  }
  if(mod&&k==='f'&&!_isTypingTarget()){e.preventDefault();openQuickFind();}
});
// ============================================================
// CONTEXT MENU
// ============================================================
let ctxMenu=null;
function _positionContextMenu(menu,x,y){
  if(!menu)return;
  const vw=typeof window!=='undefined'?window.innerWidth:1280;
  const vh=typeof window!=='undefined'?window.innerHeight:800;
  const r=menu.getBoundingClientRect();
  const mw=r.width||180,mh=r.height||120;
  const nx=Math.max(8,Math.min(x,vw-mw-8));
  const ny=Math.max(8,Math.min(y,vh-mh-8));
  menu.style.left=nx+'px';menu.style.top=ny+'px';
}
function showContextMenu(x,y,items){
  if(ctxMenu){ctxMenu.remove();ctxMenu=null;}
  const menu=document.createElement('div');
  menu.className='ctx-menu';
  menu.style.left=x+'px';menu.style.top=y+'px';
  for(const item of (items||[])){
    if(item==='sep'||item?.sep){const sep=document.createElement('div');sep.className='ctx-sep';menu.appendChild(sep);continue;}
    const el=document.createElement('div');
    el.className='ctx-item'+(item.danger?' danger':'');
    el.textContent=item.label||'';
    el.onclick=()=>{menu.remove();ctxMenu=null;if(typeof item.action==='function')item.action();};
    menu.appendChild(el);
  }
  document.body.appendChild(menu);
  _positionContextMenu(menu,x,y);
  ctxMenu=menu;
  setTimeout(()=>document.addEventListener('click',()=>{if(ctxMenu){ctxMenu.remove();ctxMenu=null;}},{once:true}),10);
  return menu;
}
document.addEventListener('contextmenu',e=>{
  // Connected port dot → jump to opposite instance
  const portDot=e.target.closest('.port-dot[data-port]');
  if(portDot){
    const slot=portDot.closest('.port-slot');
    const hasConn=slot?.querySelector('.port-dot.connected');
    if(hasConn){
      e.preventDefault();
      const instDom=portDot.closest('.instance');
      const srcId=instDom?.dataset?.instId;const portName=portDot.dataset.port;const dotSlice=portDot.dataset.slice||null;
      if(srcId&&portName){
        const relConns=connections.filter(c=>
          (c.srcInst===srcId&&c.srcPort===portName&&(!dotSlice||(c.srcSlice||null)===dotSlice))||
          (c.dstInst===srcId&&c.dstPort===portName&&(!dotSlice||(c.dstSlice||null)===dotSlice))
        );
        const jumpToOpp=conn=>{
          const oppId=conn.srcInst===srcId?conn.dstInst:conn.srcInst;
          const oppPort=conn.srcInst===srcId?conn.dstPort:conn.srcPort;
          selectedId=oppId;selectedConnId=null;selectedWrapper=null;multiSelected.clear();
          document.querySelectorAll('.instance').forEach(d=>d.classList.remove('selected','multi-selected'));
          document.getElementById('inst-'+oppId)?.classList.add('selected');
          liftSelectedInstance(oppId);
          flashPort(oppId,oppPort,conn.srcInst===srcId?conn.dstSlice:conn.srcSlice);
          centerOnInstance(oppId);
          updateProps();
        };
        if(relConns.length===1){
          jumpToOpp(relConns[0]);
          return;
        }else if(relConns.length>1){
          if(ctxMenu)ctxMenu.remove();
          ctxMenu=document.createElement('div');ctxMenu.className='ctx-menu';
          ctxMenu.style.left=e.clientX+'px';ctxMenu.style.top=e.clientY+'px';
          ctxMenu.innerHTML=relConns.map((c,i)=>{
            const oppId=c.srcInst===srcId?c.dstInst:c.srcInst;
            const oppPort=c.srcInst===srcId?c.dstPort:c.srcPort;
            const oppInst=instances[oppId];
            return `<div class="ctx-item" data-jump-idx="${i}">🎯 ${escHtml(oppInst?.instanceName||oppId)}.${escHtml(oppPort)}</div>`;
          }).join('');
          ctxMenu.addEventListener('click',ev=>{
            const idx=ev.target.dataset.jumpIdx;
            if(idx!=null&&relConns[+idx])jumpToOpp(relConns[+idx]);
            ctxMenu.remove();ctxMenu=null;
          });
          document.body.appendChild(ctxMenu);
          _positionContextMenu(ctxMenu,e.clientX,e.clientY);
          setTimeout(()=>document.addEventListener('click',()=>{if(ctxMenu)ctxMenu.remove();ctxMenu=null;},{once:true}),10);
          return;
        }
      }
      // Connected but no connection found — fall through
    }
  }
  // Right-click on a packed struct port → offer Expand Struct (Unpack/Pack)
  const portSlot=e.target.closest('.port-slot');
  if(portSlot&&!portDot?.closest('.port-slot')?.querySelector('.port-dot.connected')){
    const dot=portSlot.querySelector('.port-dot[data-port]');
    const instDom=portSlot.closest('.instance');
    const id=instDom?.dataset?.instId;
    const pn=dot?.dataset?.port;
    const instObj=id?instances[id]:null;
    const pObj=instObj?.getPort?.(pn);
    if(_canExpandStructPort(pObj)){
      e.preventDefault();
      if(typeof guardReadOnly==='function'&&guardReadOnly())return;
      selectInstance(id);
      if(ctxMenu)ctxMenu.remove();
      ctxMenu=document.createElement('div');ctxMenu.className='ctx-menu';
      ctxMenu.style.left=e.clientX+'px';ctxMenu.style.top=e.clientY+'px';
      ctxMenu.innerHTML=`<div class="ctx-item" data-action="expandstruct">📦 Expand Struct "${escHtml(pn)}" (${escHtml(pObj.type)})</div>`;
      ctxMenu.addEventListener('click',ev=>{
        if(ev.target.dataset.action==='expandstruct'&&typeof expandStructPortUI==='function')expandStructPortUI(id,pn);
        ctxMenu.remove();ctxMenu=null;
      });
      document.body.appendChild(ctxMenu);
      _positionContextMenu(ctxMenu,e.clientX,e.clientY);
      setTimeout(()=>document.addEventListener('click',()=>{if(ctxMenu){ctxMenu.remove();ctxMenu=null;}},{once:true}),10);
      return;
    }
  }
  // First check if right-clicking a group header
  const grpHdr=e.target.closest('.group-header[data-group]');
  if(grpHdr){
    e.preventDefault();
    if(typeof guardReadOnly==='function'&&guardReadOnly())return;
    const instDom=grpHdr.closest('.instance');
    const id=instDom?.dataset?.instId;if(!id||!instances[id])return;
    const gn=grpHdr.dataset.group;
    selectInstance(id);
    if(ctxMenu)ctxMenu.remove();
    ctxMenu=document.createElement('div');ctxMenu.className='ctx-menu';
    ctxMenu.style.left=e.clientX+'px';ctxMenu.style.top=e.clientY+'px';
    ctxMenu.innerHTML=`<div class="ctx-item" data-action="promotegrp">🔝 Promote Group to Top</div><div class="ctx-item" data-action="tie0grp">0️⃣ Tie Inputs to 0</div><div class="ctx-item" data-action="cleargrp">🔌 Clear Connections</div><div class="ctx-item danger" data-action="delgrp">🗑 Delete Group "${escHtml(gn)}"</div>`;
    ctxMenu.addEventListener('click',ev=>{
      const act=ev.target.dataset.action;
      if(act==='promotegrp'){
        if(typeof promoteGroupToTop==='function')promoteGroupToTop(id,gn);
      }else if(act==='tie0grp'){
        if(typeof tieGroupZero==='function')tieGroupZero(id,gn);
      }else if(act==='delgrp'){
        saveSnapshot();
        const inst=instances[id];if(inst){
          const g=inst.portGroups.find(x=>x.name===gn);
          if(g){
            inst.portGroups=inst.portGroups.filter(x=>x.name!==gn);
            const stillGrouped=new Set(inst.portGroups.flatMap(x=>x.portNames||[]));
            for(const pn of g.portNames){
              if(!stillGrouped.has(pn)&&!inst.ungroupedPorts.includes(pn))inst.ungroupedPorts.push(pn);
            }
          }
          syncGroupsToSameModule(inst);
        }
        renderAllInstances();updateProps();
      }else if(act==='cleargrp'){
        clearGroupConns(gn);
      }
      ctxMenu.remove();ctxMenu=null;
    });
    document.body.appendChild(ctxMenu);
    _positionContextMenu(ctxMenu,e.clientX,e.clientY);
    setTimeout(()=>document.addEventListener('click',()=>{if(ctxMenu)ctxMenu.remove();ctxMenu=null;},{once:true}),10);
    return;
  }
  const instDom=e.target.closest('.instance');if(!instDom)return;e.preventDefault();
  const id=instDom.dataset.instId;if(!id||!instances[id])return;
  selectInstance(id,e.ctrlKey||e.metaKey);
  if(ctxMenu)ctxMenu.remove();
  ctxMenu=document.createElement('div');ctxMenu.className='ctx-menu';
  ctxMenu.style.left=e.clientX+'px';ctxMenu.style.top=e.clientY+'px';
  const ro=typeof isReadOnlyView==='function'&&isReadOnlyView();
  ctxMenu.innerHTML=ro
    ?`<div class="ctx-item" data-action="src">📄 View Source</div>`
    :`<div class="ctx-item" data-action="dup">📋 Duplicate</div><div class="ctx-item" data-action="group">🔀 Auto Group</div><div class="ctx-item" data-action="src">📄 View Source</div><div class="ctx-sep"></div><div class="ctx-item danger" data-action="del">🗑 Delete</div>`;
  ctxMenu.addEventListener('click',ev=>{
    const act=ev.target.dataset.action;
    if(act==='dup')duplicateInstance(id);else if(act==='group'){selectedId=id;autoGroupSelected();}else if(act==='src'){const mod=parser.getModule(instances[id].moduleKey);if(mod)showModuleSource(mod);}else if(act==='del')deleteInstance(id);
    ctxMenu.remove();ctxMenu=null;
  });document.body.appendChild(ctxMenu);_positionContextMenu(ctxMenu,e.clientX,e.clientY);
  setTimeout(()=>document.addEventListener('click',()=>{if(ctxMenu)ctxMenu.remove();ctxMenu=null;},{once:true}),10);
});
// ============================================================
// RESIZE
// ============================================================
// ============================================================
// MINIMAP
// ============================================================
let minimapVisible=true;
const minimap=document.getElementById('minimap');
const minimapCanvas=document.getElementById('minimap-canvas');
const minimapToggle=document.getElementById('minimap-toggle');
minimapToggle.addEventListener('mousedown',e=>{e.stopPropagation();e.preventDefault();});
minimapToggle.addEventListener('click',(e)=>{
  e.stopPropagation();e.preventDefault();
  minimapVisible=!minimapVisible;
  minimapToggle.blur();
  minimap.style.display=minimapVisible?'block':'none';
  if(!minimapVisible){
    // Show a small reopen button
    const fb=document.createElement('button');
    fb.id='minimap-reopen';fb.textContent='🗺';fb.dataset.tip='Show minimap';
    fb.style.cssText='position:absolute;bottom:10px;right:10px;z-index:51;font-size:11px;background:rgba(33,37,43,.7);border:1px solid var(--border);border-radius:3px;color:var(--text);cursor:pointer;padding:2px 6px';
    fb.addEventListener('mousedown',ev=>{ev.stopPropagation();});
    fb.addEventListener('click',ev=>{ev.stopPropagation();minimapVisible=true;minimap.style.display='block';fb.remove();});
    canvasWrap.appendChild(fb);
  }else{
    const fb=document.getElementById('minimap-reopen');if(fb)fb.remove();
  }
});
let _minimapRaf=null;
function renderMinimap(){
  if(!minimapVisible)return;
  if(_minimapRaf||typeof requestAnimationFrame!=='function'){
    if(typeof requestAnimationFrame==='function')return;
    _renderMinimapNow();return;
  }
  _minimapRaf=requestAnimationFrame(()=>{_minimapRaf=null;_renderMinimapNow();});
}
function _renderMinimapNow(){
  if(!minimapVisible)return;
  const ctx=minimapCanvas.getContext('2d');
  const mw=180,mh=120;
  if(minimapCanvas.width!==mw*2)minimapCanvas.width=mw*2;
  if(minimapCanvas.height!==mh*2)minimapCanvas.height=mh*2;
  ctx.setTransform(2,0,0,2,0,0);
  ctx.clearRect(0,0,mw,mh);
  ctx.fillStyle=document.documentElement.classList.contains('light-theme')?'rgba(245,247,250,.92)':'rgba(30,34,41,.9)';ctx.fillRect(0,0,mw,mh);
  // Find bounds of all instances and wrappers
  let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
  const ids=Object.keys(instances);
  const _isHiddenInCollapsedWrap=id=>typeof _getOuterCollapsedWrapper==='function'&&!!_getOuterCollapsedWrapper(id);
  const _hasCollapsedAnc=w=>{
    let p=w.parent;const seen=new Set([w.id]);
    while(p&&!seen.has(p)){seen.add(p);const pw=wrappers.find(x=>x.id===p);if(!pw)break;if(pw.collapsed)return true;p=pw.parent;}
    return false;
  };
  const _wrapDims=w=>{
    if(!w.collapsed)return {w:w.w,h:w.h};
    const wd=document.getElementById(w.id);
    if(wd){const r=wd.getBoundingClientRect();return {w:r.width/zoom,h:r.height/zoom};}
    return {w:Math.min(w.w,260),h:Math.min(w.h,120)};
  };
  for(const id of ids){
    if(_isHiddenInCollapsedWrap(id))continue;
    const inst=instances[id];
    const cached=inst._portOffsets;
    if(cached&&cached.w>0&&cached.h>0){
      minX=Math.min(minX,inst.x);minY=Math.min(minY,inst.y);
      maxX=Math.max(maxX,inst.x+cached.w);maxY=Math.max(maxY,inst.y+cached.h);
    }else{
      const dom=document.getElementById('inst-'+id);
      if(dom){const r=dom.getBoundingClientRect();const w=r.width/zoom,h=r.height/zoom;
        minX=Math.min(minX,inst.x);minY=Math.min(minY,inst.y);
        maxX=Math.max(maxX,inst.x+w);maxY=Math.max(maxY,inst.y+h);
      }else{
        minX=Math.min(minX,inst.x);minY=Math.min(minY,inst.y);
        maxX=Math.max(maxX,inst.x+220);maxY=Math.max(maxY,inst.y+60);
      }
    }
  }
  // Include wrappers in bounds
  for(const w of wrappers){
    if(_hasCollapsedAnc(w))continue;
    const wd=_wrapDims(w);
    minX=Math.min(minX,w.x);minY=Math.min(minY,w.y);
    maxX=Math.max(maxX,w.x+wd.w);maxY=Math.max(maxY,w.y+wd.h);
  }
  if(ids.length===0&&wrappers.length===0)return;
  // Add padding
  const padX=(maxX-minX)*0.2+100,padY=(maxY-minY)*0.2+60;
  minX-=padX;minY-=padY;maxX+=padX;maxY+=padY;
  const worldW=maxX-minX,worldH=maxY-minY;
  if(worldW<=0||worldH<=0)return;
  const scaleX=mw/worldW,scaleY=mh/worldH,scale=Math.min(scaleX,scaleY);
  const offX=(mw-worldW*scale)/2,offY=(mh-worldH*scale)/2;
  // Draw wrappers (behind instances)
  ctx.setLineDash([2,2]);
  for(const w of wrappers){
    if(_hasCollapsedAnc(w))continue;
    const wd=_wrapDims(w);
    const sx=offX+(w.x-minX)*scale,sy=offY+(w.y-minY)*scale;
    ctx.strokeStyle='rgba(229,192,123,.4)';ctx.lineWidth=1;
    ctx.fillStyle='rgba(229,192,123,.06)';
    ctx.fillRect(sx,sy,wd.w*scale,wd.h*scale);
    ctx.strokeRect(sx,sy,wd.w*scale,wd.h*scale);
  }
  ctx.setLineDash([]);
  // Draw instances
  for(const id of ids){
    if(_isHiddenInCollapsedWrap(id))continue;
    const inst=instances[id];
    const sx=offX+(inst.x-minX)*scale,sy=offY+(inst.y-minY)*scale;
    const cached=inst._portOffsets;
    const rect=cached?.w&&cached?.h?null:document.getElementById('inst-'+id)?.getBoundingClientRect();
    const w=(cached?.w||(rect?rect.width/zoom:220))*scale;
    const h=(cached?.h||(rect?rect.height/zoom:60))*scale;
    ctx.fillStyle=id===selectedId?'rgba(97,175,239,.6)':'rgba(171,178,191,.25)';
    ctx.fillRect(sx,sy,Math.max(w,3),Math.max(h,2));
  }
  // Draw viewport rect
  const wrapRect=canvasWrap.getBoundingClientRect();
  const vpW=wrapRect.width/zoom,vpH=wrapRect.height/zoom;
  const vpX=-panX/zoom,vpY=-panY/zoom;
  const rx=offX+(vpX-minX)*scale,ry=offY+(vpY-minY)*scale;
  ctx.setLineDash([]);ctx.strokeStyle='rgba(97,175,239,.8)';ctx.lineWidth=1.5;
  ctx.strokeRect(rx,ry,vpW*scale,vpH*scale);
}
// Minimap click & drag to navigate
let _minimapDragging=false;
function _panMinimapToEvent(e){
  if(!minimapVisible||(Object.keys(instances).length===0&&wrappers.length===0))return;
  const rect=minimap.getBoundingClientRect();
  const mx=(e.clientX-rect.left)/rect.width*180,yx=(e.clientY-rect.top)/rect.height*120;
  let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
  for(const id of Object.keys(instances)){
    if(typeof _getOuterCollapsedWrapper==='function'&&_getOuterCollapsedWrapper(id))continue;
    const inst=instances[id];const cached=inst._portOffsets;
    const dom=(!cached||!cached.w)?document.getElementById('inst-'+id):null;
    const w=cached?.w||(dom?dom.getBoundingClientRect().width/zoom:220);
    const h=cached?.h||(dom?dom.getBoundingClientRect().height/zoom:40);
    minX=Math.min(minX,inst.x);minY=Math.min(minY,inst.y);
    maxX=Math.max(maxX,inst.x+w);maxY=Math.max(maxY,inst.y+h);
  }
  const _hasCollapsedAncClick=w=>{
    let p=w.parent;const seen=new Set([w.id]);
    while(p&&!seen.has(p)){seen.add(p);const pw=wrappers.find(x=>x.id===p);if(!pw)break;if(pw.collapsed)return true;p=pw.parent;}
    return false;
  };
  for(const w of wrappers){
    if(_hasCollapsedAncClick(w))continue;
    const wd=w.collapsed?(document.getElementById(w.id)?{w:document.getElementById(w.id).getBoundingClientRect().width/zoom,h:document.getElementById(w.id).getBoundingClientRect().height/zoom}:{w:Math.min(w.w,260),h:Math.min(w.h,120)}):{w:w.w,h:w.h};
    minX=Math.min(minX,w.x);minY=Math.min(minY,w.y);
    maxX=Math.max(maxX,w.x+wd.w);maxY=Math.max(maxY,w.y+wd.h);
  }
  const padX=(maxX-minX)*0.2+100,padY=(maxY-minY)*0.2+60;
  minX-=padX;minY-=padY;maxX+=padX;maxY+=padY;
  const worldW=maxX-minX,worldH=maxY-minY;
  if(worldW<=0||worldH<=0)return;
  const scale=Math.min(180/worldW,120/worldH);
  const offX=(180-worldW*scale)/2,offY=(120-worldH*scale)/2;
  const wx=(mx-offX)/scale+minX,wy=(yx-offY)/scale+minY;
  const wrapRect=canvasWrap.getBoundingClientRect();
  panX=-(wx*zoom-wrapRect.width/2);
  panY=-(wy*zoom-wrapRect.height/2);
  applyTransform();renderMinimap();
}
minimap.addEventListener('mousedown',e=>{
  if(e.target===minimapToggle)return;
  e.stopPropagation();
  _minimapDragging=true;
  _panMinimapToEvent(e);
});
document.addEventListener('mousemove',e=>{
  if(_minimapDragging)_panMinimapToEvent(e);
});
document.addEventListener('mouseup',()=>{_minimapDragging=false;});

// Sidebar resize & collapse (persisted to mica_conf)
// Keep the single-panel layout independent from the desktop layout.
const narrowSidebarLayout=window.matchMedia('(max-width:600px)');
let compactSidebar='left';
let confLeftWidth=260,confRightWidth=280,confLeftCollapsed=false,confRightCollapsed=false;
try{
  const s=JSON.parse(localStorage.getItem('mica_conf')||'{}');
  if(['left','right','none'].includes(s.compactSidebar))compactSidebar=s.compactSidebar;
  if(typeof s.leftWidth==='number')confLeftWidth=Math.max(180,Math.min(480,s.leftWidth));
  if(typeof s.rightWidth==='number')confRightWidth=Math.max(180,Math.min(480,s.rightWidth));
  if(typeof s.leftCollapsed==='boolean')confLeftCollapsed=s.leftCollapsed;
  if(typeof s.rightCollapsed==='boolean')confRightCollapsed=s.rightCollapsed;
}catch{}
function _sidebarCollapsed(side){
  if(narrowSidebarLayout.matches)return compactSidebar!==side;
  return side==='left'?confLeftCollapsed:confRightCollapsed;
}
function _applySidebarLayout(){
  for(const side of ['left','right']){
    const panel=document.getElementById(side+'-panel');
    const bar=document.getElementById(side+'-resizer');
    const button=document.getElementById('btn-collapse-'+side);
    const collapsed=_sidebarCollapsed(side);
    const label=(collapsed?'Expand ':'Collapse ')+side+' sidebar';
    panel.style.width=(side==='left'?confLeftWidth:confRightWidth)+'px';
    panel.classList.toggle('collapsed',collapsed);
    bar.classList.toggle('collapsed-sidebar',collapsed);
    bar.dataset.tip=collapsed?label:'Drag to resize · Double-click to collapse';
    button.setAttribute('aria-expanded',String(!collapsed));
    button.setAttribute('aria-label',label);
    button.dataset.tip=label;
  }
}
function toggleSidebar(side){
  if(narrowSidebarLayout.matches)compactSidebar=compactSidebar===side?'none':side;
  else if(side==='left')confLeftCollapsed=!confLeftCollapsed;
  else confRightCollapsed=!confRightCollapsed;
  _applySidebarLayout();_saveConf();
  if(typeof renderAllConnectionsRaf==='function')renderAllConnectionsRaf();
}
(function initSidebarResizers(){
  _applySidebarLayout();
  narrowSidebarLayout.addEventListener('change',_applySidebarLayout);
  for(const side of ['left','right']){
    const bar=document.getElementById(side+'-resizer');
    const panel=document.getElementById(side+'-panel');
    let drag=null,expandedOnFirstClick=false;
    bar.addEventListener('click',e=>{
      if(e.detail>1)return;
      expandedOnFirstClick=_sidebarCollapsed(side);
      if(!expandedOnFirstClick&&!e.target.closest('button'))return;
      toggleSidebar(side);
    });
    bar.addEventListener('dblclick',e=>{
      // Expanding from the rail already handled the first click of this pair.
      if(e.target.closest('button')||expandedOnFirstClick)return;
      toggleSidebar(side);
    });
    bar.addEventListener('pointerdown',e=>{
      if(!e.isPrimary||e.button!==0||_sidebarCollapsed(side)||e.target.closest('button'))return;
      e.preventDefault();
      drag={id:e.pointerId,x:e.clientX,width:panel.offsetWidth};
      bar.setPointerCapture(e.pointerId);
      bar.classList.add('resizing');
    });
    bar.addEventListener('pointermove',e=>{
      if(drag?.id!==e.pointerId)return;
      const delta=(e.clientX-drag.x)*(side==='left'?1:-1);
      const width=Math.max(180,Math.min(480,drag.width+delta));
      if(side==='left')confLeftWidth=width;
      else confRightWidth=width;
      panel.style.width=width+'px';
    });
    bar.addEventListener('lostpointercapture',e=>{
      if(drag?.id!==e.pointerId)return;
      drag=null;
      bar.classList.remove('resizing');
      _saveConf();
      if(typeof renderAllConnectionsRaf==='function')renderAllConnectionsRaf();
    });
  }
})();
// Update minimap on render
let _scanErrorTimer=null;
function _scheduleScanErrors(){
  clearTimeout(_scanErrorTimer);
  _scanErrorTimer=setTimeout(()=>{
    if(document.getElementById('bottom-errors').style.display!=='none')scanErrors();
  },200);
}
// [v3.7.2 Phase 2.1] _notifyCanvasDirty replaces renderAllInstances/renderAllConnections/renderWrappers monkey-patching
window._onCanvasDirty=function(opts={}){
  if(opts.minimap!==false&&typeof renderMinimap==='function')renderMinimap();
  if(opts.outline&&document.getElementById('bottom-outline')?.style.display!=='none'&&typeof renderOutline==='function')renderOutline();
  if(opts.topports&&document.getElementById('bottom-topports')?.style.display!=='none'&&typeof renderTopPorts==='function')renderTopPorts();
  if(opts.errors!==false)_scheduleScanErrors();
};
// ============================================================
// CONFIGURATION
// ============================================================
let confTopName='soc_top';
let confTheme='dark';
let confShowGrid=true;
let confLayoutDensity='normal'; // compact | normal | spacious
let confLayoutDir='lr'; // lr | tb
let confLooseGroups=false;
let confUserModName='user_mod';
let confUserModTrunc='trunc_low';
let confUserModPad='pad0_high';
let confTightThresh=0.5;
let confLooseThresh=0.15;
let confDbscanThresh=0.65;
let confTopMode='inst';
let confExportMode='auto';
let confCustomName='';
let confTopPrefixI=false,confTopPrefixO=false,confTopSuffixI=false,confTopSuffixO=false;
let confDefines='';
let confTopParams=[];
let confWireFocus='dim'; // dim | off | hide
let confClkRstStyle='stub'; // stub | dim | normal
let confWireStyle='bezier'; // bezier | orthogonal
let confUnconnInput='empty'; // empty | tie | block
let confExportPortOrder='decl'; // decl | group
function _formatTopParamsText(list){
  return (list||[]).map(p=>`${p.name}=${p.default}`).join('\n');
}
// [v3.1 2.1] CSV/TSV Batch Wiring Table Import & Export
function parseNetlistCsv(text){
  const _parseCsvRow=(line,delim)=>{
    const out=[];let cur='',inQ=false;
    for(let i=0;i<line.length;i++){
      const ch=line[i];
      if(inQ){
        if(ch==='"'){if(line[i+1]==='"'){cur+='"';i++;}else inQ=false;}
        else cur+=ch;
      }else{
        if(ch==='"')inQ=true;
        else if(ch===delim){out.push(cur.trim());cur='';}
        else cur+=ch;
      }
    }
    out.push(cur.trim());
    return inQ?null:out;
  };
  const lines=String(text||'').split(/\r?\n/).map((line,i)=>({text:line.trim(),lineNo:i+1}))
    .filter(l=>l.text&&!l.text.startsWith('#')&&!l.text.startsWith('//'));
  if(!lines.length)return {valid:[],invalid:[]};
  const delim=lines[0].text.includes('\t')?'\t':',';
  let startIdx=0;
  let cols=['srcInst','srcPort','srcSlice','dstInst','dstPort','dstSlice','invert','netName'];
  const firstCells=_parseCsvRow(lines[0].text,delim)||[];
  const combined=firstCells.some(c=>/^source$/i.test(c))&&firstCells.some(c=>/^destination$/i.test(c));
  if(combined||firstCells.some(c=>/^(?:source|src[ _]?inst)$/i.test(c))&&firstCells.some(c=>/^dst[ _]?inst$/i.test(c))){
    startIdx=1;
    const normMap={source:'srcInst',destination:'dstInst',srcinst:'srcInst',src_inst:'srcInst',srcport:'srcPort',src_port:'srcPort',srcslice:'srcSlice',src_slice:'srcSlice',dstinst:'dstInst',dst_inst:'dstInst',dstport:'dstPort',dst_port:'dstPort',dstslice:'dstSlice',dst_slice:'dstSlice',invert:'invert',netname:'netName',net_name:'netName',net:'netName'};
    cols=firstCells.map(c=>normMap[c.toLowerCase().replace(/\s+/g,'')]||c);
  }
  const byName=new Map(),byId=new Map();
  for(const inst of Object.values(instances)){
    byName.set(inst.instanceName,byName.has(inst.instanceName)?null:inst);
    byId.set(inst.id,inst);
  }
  const lookup=name=>byName.has(name)?byName.get(name):byId.get(name);
  const _validSl=s=>typeof _isValidSliceExpr==='function'?_isValidSliceExpr(s):/^(?:\[\s*[^:\]]+(?:\s*:\s*[^\]]+)?\s*\])+$/.test(String(s));
  const valid=[],invalid=[];
  for(let i=startIdx;i<lines.length;i++){
    const {text:line,lineNo}=lines[i];
    const cells=_parseCsvRow(line,delim);
    if(!cells){invalid.push({lineNo,reason:'Unclosed quoted field'});continue;}
    const row={lineNo};
    cols.forEach((k,idx)=>{row[k]=cells[idx]||'';});
    if(combined){
      [row.srcInst,row.srcPort]=row.srcInst.split('.');
      [row.dstInst,row.dstPort]=row.dstInst.split('.');
    }
    const reasons=[];
    if(!/^(?:0|1|true|false|yes|no|~)?$/i.test(row.invert||''))reasons.push('Invalid invert value');
    const sInst=lookup(row.srcInst);
    const dInst=lookup(row.dstInst);
    const sPort=sInst?.getPort(row.srcPort);
    const dPort=dInst?.getPort(row.dstPort);
    if(!sInst)reasons.push(`Unknown srcInst "${row.srcInst}"`);
    else if(!sPort)reasons.push(`Unknown srcPort "${row.srcPort}"`);
    if(!dInst)reasons.push(`Unknown dstInst "${row.dstInst}"`);
    else if(!dPort)reasons.push(`Unknown dstPort "${row.dstPort}"`);
    if(row.srcSlice&&!_validSl(row.srcSlice))reasons.push(`Invalid srcSlice "${row.srcSlice}"`);
    if(row.dstSlice&&!_validSl(row.dstSlice))reasons.push(`Invalid dstSlice "${row.dstSlice}"`);
    const invVal=/^(1|true|yes|~)$/i.test(row.invert||'');
    if(reasons.length>0){
      invalid.push({...row,reason:reasons.join('; ')});
    }else{
      if(sInst.id===dInst.id&&row.srcPort===row.dstPort&&(row.srcSlice||null)===(row.dstSlice||null)){invalid.push({lineNo:row.lineNo,reason:'Cannot connect a port to itself'});continue;}
      const warns=[];
      if((sPort.direction==='interface')!==(dPort.direction==='interface'))warns.push('interface↔signal');
      if(sPort.direction==='output'&&dPort.direction==='output')warns.push('output→output');
      valid.push({
        lineNo:row.lineNo,
        srcInstId:sInst.id,srcInstName:sInst.instanceName,srcPort:row.srcPort,srcSlice:row.srcSlice||null,
        dstInstId:dInst.id,dstInstName:dInst.instanceName,dstPort:row.dstPort,dstSlice:row.dstSlice||null,
        invert:invVal,netName:row.netName||null,
        warn:warns.join(', ')||null,
      });
    }
  }
  return {valid,invalid};
}
function applyNetlistCsv(text){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  const {valid,invalid}=parseNetlistCsv(text);
  if(valid.length===0)return {applied:0,skipped:invalid.length};
  const before=captureState();
  const beforeLen=connections.length;
  for(const r of valid){
    addConnection(r.srcInstId,r.srcPort,r.dstInstId,r.dstPort,{
      skipSnapshot:true,fromAutoConnect:true,srcSlice:r.srcSlice,dstSlice:r.dstSlice,invert:r.invert,netName:r.netName,
    });
  }
  const applied=Math.max(0,connections.length-beforeLen);
  const skipped=invalid.length+valid.length-applied;
  if(!applied)return {applied:0,skipped};
  saveSnapshot({before});
  if(typeof refreshConnectionWarnings==='function')refreshConnectionWarnings();
  if(typeof renderAllInstances==='function')renderAllInstances();
  if(typeof updateProps==='function')updateProps();
  if(typeof scanErrors==='function')scanErrors();
  return {applied,skipped};
}
function exportNetlistCsv(delim=','){
  const header=['srcInst','srcPort','srcSlice','dstInst','dstPort','dstSlice','invert','netName'].join(delim);
  const quote=value=>value.includes(delim)||/["\n\r]/.test(value)?'"'+value.replace(/"/g,'""')+'"':value;
  const rows=connections.map(c=>{
    const si=instances[c.srcInst]?.instanceName||c.srcInst;
    const di=instances[c.dstInst]?.instanceName||c.dstInst;
    return [si,c.srcPort,c.srcSlice||'',di,c.dstPort,c.dstSlice||'',c.invert?'1':'0',c.netName||''].map(quote).join(delim);
  });
  return [header,...rows].join('\n');
}
function openCsvNetlistModal(){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  if(typeof showModal!=='function')return;
  const csvOut=exportNetlistCsv(',');
  const body=`
    <div style="display:flex;gap:6px;margin-bottom:8px">
      <button type="button" class="mica-btn accent" id="csv-tab-imp">📥 Import CSV/TSV</button>
      <button type="button" class="mica-btn" id="csv-tab-exp">📤 Export Connection Table (${connections.length})</button>
    </div>
    <div id="csv-pane-imp">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;font-size:10px;color:#888">
        <span>Columns: <code>srcInst,srcPort,srcSlice,dstInst,dstPort,dstSlice,invert,netName</code> (comma or tab)</span>
        <label class="mica-btn sm" style="margin:0;cursor:pointer">📂 Load .csv/.tsv<input type="file" id="csv-file-inp" accept=".csv,.tsv,.txt" style="display:none"></label>
      </div>
      <textarea id="csv-import-text" style="height:130px" placeholder="srcInst,srcPort,srcSlice,dstInst,dstPort,dstSlice,invert,netName&#10;u_uart0,irq_o,,u_gic,irq_i,[0],0,w_irq_uart0"></textarea>
      <div id="csv-preview-summary" style="font-size:11px;margin:6px 0"></div>
      <div id="csv-preview-table" style="max-height:170px;overflow-y:auto;border:1px solid var(--border);border-radius:4px"></div>
    </div>
    <div id="csv-pane-exp" style="display:none">
      <textarea id="csv-export-text" readonly style="height:220px">${escHtml(csvOut)}</textarea>
      <div style="display:flex;gap:6px;margin-top:6px">
        <button type="button" class="mica-btn" id="csv-copy-tsv">📋 Copy TSV for Excel</button>
        <button type="button" class="mica-btn accent" id="csv-dl-btn">💾 Download .csv</button>
      </div>
    </div>`;
  const actions=`<button type="button" class="mica-btn" onclick="this.closest('.modal-overlay').remove()">Close</button>
    <button type="button" class="mica-btn accent" id="csv-apply-btn">Apply</button>`;
  showModal('📋 Batch Wiring Table (CSV / TSV)',body,actions);
  const tabImp=document.getElementById('csv-tab-imp'),tabExp=document.getElementById('csv-tab-exp');
  const paneImp=document.getElementById('csv-pane-imp'),paneExp=document.getElementById('csv-pane-exp');
  const applyBtn=document.getElementById('csv-apply-btn');
  const ta=document.getElementById('csv-import-text');
  const sumEl=document.getElementById('csv-preview-summary'),tblEl=document.getElementById('csv-preview-table');
  const refreshPreview=()=>{
    const {valid,invalid}=parseNetlistCsv(ta.value);
    sumEl.innerHTML=`<span style="color:var(--success)">✅ Valid: ${valid.length}</span> &nbsp;|&nbsp; <span style="color:${invalid.length?'var(--danger)':'#888'}">⚠ Skipped (errors): ${invalid.length}</span>`;
    const rows=[
      ...valid.slice(0,50).map(r=>`<tr><td style="color:${r.warn?'var(--warning)':'var(--success)'}">${r.warn?'⚠ '+escHtml(r.warn):'OK'}</td><td>${escHtml(r.srcInstName)}.${escHtml(r.srcPort)}${escHtml(r.srcSlice||'')}</td><td>${escHtml(r.dstInstName)}.${escHtml(r.dstPort)}${escHtml(r.dstSlice||'')}</td><td>${r.invert?'~':''} ${escHtml(r.netName||'')}</td></tr>`),
      ...invalid.slice(0,50).map(r=>`<tr style="background:rgba(224,108,117,.14)"><td style="color:var(--danger)">ERR L${r.lineNo}</td><td colspan="3" style="color:var(--danger)">${escHtml(r.reason)}</td></tr>`),
    ].join('');
    tblEl.innerHTML=rows?`<table class="mica-table"><thead><tr><th>Status</th><th>Source</th><th>Destination</th><th>Opt</th></tr></thead><tbody>${rows}</tbody></table>`:'<div style="padding:10px;color:#888;font-size:10px;text-align:center">Paste CSV/TSV rows above to preview</div>';
  };
  ta.addEventListener('input',refreshPreview);
  document.getElementById('csv-file-inp')?.addEventListener('change',e=>{
    const f=e.target.files?.[0];if(!f)return;
    const r=new FileReader();r.onload=()=>{ta.value=String(r.result||'');refreshPreview();};r.readAsText(f);
  });
  tabImp.addEventListener('click',()=>{paneImp.style.display='block';paneExp.style.display='none';applyBtn.style.display='';tabImp.classList.add('accent');tabExp.classList.remove('accent');});
  tabExp.addEventListener('click',()=>{paneImp.style.display='none';paneExp.style.display='block';applyBtn.style.display='none';tabExp.classList.add('accent');tabImp.classList.remove('accent');});
  applyBtn.addEventListener('click',()=>{
    const res=applyNetlistCsv(ta.value);
    if(res.applied===0){toast('No valid connections to apply','error');return;}
    applyBtn.closest('.modal-overlay')?.remove();
    toast(`Applied ${res.applied} connection(s)${res.skipped?` (${res.skipped} skipped)`:''}`,'success');
    logMsg(`CSV import: ${res.applied} applied, ${res.skipped} skipped`);
  });
  document.getElementById('csv-copy-tsv')?.addEventListener('click',()=>{
    const tsv=exportNetlistCsv('\t');
    navigator.clipboard?.writeText(tsv).then(()=>toast('TSV copied for Excel','success')).catch(()=>toast('Copy failed','error'));
  });
  document.getElementById('csv-dl-btn')?.addEventListener('click',()=>{
    const b=new Blob([exportNetlistCsv(',')],{type:'text/csv'});
    const u=URL.createObjectURL(b);const a=document.createElement('a');
    a.href=u;a.download=(confTopName||'soc_top')+'_connections.csv';a.click();URL.revokeObjectURL(u);
    toast('CSV downloaded','success');
  });
  refreshPreview();
}
function openQuickFind(){
  let bar=document.getElementById('quick-find-bar');
  if(bar){bar.querySelector('input')?.focus();return;}
  bar=document.createElement('div');
  bar.id='quick-find-bar';
  bar.innerHTML=`<div style="display:flex;align-items:center;gap:6px">
      <span>🔎</span>
      <input type="text" id="quick-find-input" placeholder="Search ports, top ports, or custom nets..." style="flex:1;padding:4px 8px;font-size:12px;background:var(--bg1);color:var(--text);border:1px solid var(--border);border-radius:4px;outline:none">
      <button type="button" id="quick-find-close" class="mica-btn sm ghost">✕</button>
    </div>
    <div id="quick-find-results" style="max-height:240px;overflow-y:auto;margin-top:4px;font-size:11px"></div>`;
  document.body.appendChild(bar);
  const inp=bar.querySelector('#quick-find-input');
  const resEl=bar.querySelector('#quick-find-results');
  let curIdx=0,curItems=[];
  const allItems=[];
  for(const [id,inst] of Object.entries(instances)){
    if((inst.ports||[]).length===0){
      allItems.push({kind:'Inst',label:inst.instanceName,sub:inst.moduleName,instId:id});
    }
    for(const p of inst.ports){
      allItems.push({kind:'Port',label:`${inst.instanceName}.${p.name}`,sub:p.width||p.direction,instId:id,portName:p.name});
      const t=inst._ties?.[p.name]||'';
      if(t.startsWith('top:'))allItems.push({kind:'Top',label:t.slice(4),sub:`${inst.instanceName}.${p.name}`,instId:id,portName:p.name});
    }
    for(const [pn,tn] of Object.entries(inst._exposeTop||{})){
      if(tn)allItems.push({kind:'Top',label:tn,sub:`${inst.instanceName}.${pn} (expose)`,instId:id,portName:pn});
    }
    for(const [pn,list] of Object.entries(inst._sliceTopTies||{})){
      for(const st of (list||[])){
        if(st?.topName)allItems.push({kind:'Top',label:st.topName,sub:`${inst.instanceName}.${pn}${st.slice||''}`,instId:id,slice:st.slice||'',portName:pn});
      }
    }
  }
  for(const c of connections){
    if(c.netName){
      const si=instances[c.srcInst],di=instances[c.dstInst];
      allItems.push({kind:'Net',label:c.netName,sub:`${si?.instanceName||'?'}.${c.srcPort}→${di?.instanceName||'?'}.${c.dstPort}`,connId:c.id});
    }
  }
  for(const w of (wrappers||[])){
    allItems.push({kind:'Wrap',label:w.instanceName,sub:w.name,wrapperId:w.id});
  }
  const closeBar=()=>{bar.remove();document.removeEventListener('mousedown',onOutside);};
  bar._closeBar=closeBar;
  const onOutside=ev=>{if(!bar.contains(ev.target))closeBar();};
  bar.querySelector('#quick-find-close')?.addEventListener('click',closeBar);
  setTimeout(()=>document.addEventListener('mousedown',onOutside),0);
  const jump=item=>{
    if(!item)return;
    closeBar();
    if(item.connId){selectConnection(item.connId,false);}
    else if(item.wrapperId){
      const w=wrappers.find(x=>x.id===item.wrapperId);
      if(w){
        selectedWrapper=w;selectedId=null;selectedConnId=null;multiSelected.clear();
        document.querySelectorAll('.instance').forEach(d=>d.classList.remove('selected','multi-selected'));
        if(typeof liftSelectedInstance==='function')liftSelectedInstance(null);
        if(typeof renderWrappers==='function')renderWrappers();
        centerOnWrapper(w);
        if(typeof renderAllConnectionsRaf==='function')renderAllConnectionsRaf();
        updateProps();
      }
    }else if(item.instId){
      selectInstanceQuiet(item.instId);
      centerOnInstance(item.instId);
      if(item.portName)flashPort(item.instId,item.portName,item.slice||null);
      updateProps();
    }
  };
  const render=()=>{
    const q=inp.value.trim().toLowerCase();
    curItems=(q?allItems.filter(it=>it.label.toLowerCase().includes(q)||it.sub.toLowerCase().includes(q)):allItems).slice(0,30);
    if(curIdx>=curItems.length)curIdx=0;
    resEl.innerHTML=curItems.map((it,i)=>`<div data-qf-i="${i}" class="qf-row ${i===curIdx?'active':''}">
      <span class="qf-badge">${it.kind}</span>
      <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"><b>${escHtml(it.label)}</b></span>
      <span style="font-size:10px;opacity:.75">${escHtml(it.sub)}</span>
    </div>`).join('')||'<div style="padding:6px;color:#888">No matches</div>';
    resEl.querySelectorAll('[data-qf-i]').forEach(el=>el.addEventListener('click',()=>jump(curItems[+el.dataset.qfI])));
  };
  inp.addEventListener('input',()=>{curIdx=0;render();});
  inp.addEventListener('keydown',ev=>{
    if(ev.key==='ArrowDown'){ev.preventDefault();curIdx=Math.min(curItems.length-1,curIdx+1);render();}
    else if(ev.key==='ArrowUp'){ev.preventDefault();curIdx=Math.max(0,curIdx-1);render();}
    else if(ev.key==='Enter'){ev.preventDefault();jump(curItems[curIdx]);}
  });
  render();
  inp.focus();
}
let confCustomProto='// Built-in protocols (70 total)\n//   AMBA:      AXI3, AXI4, AXI4-Lite, AXI5, AXI5-Lite\n//              AXI4-Stream, AXI5-Stream, APB, APB4, APB5\n//              AHB, AHB-Lite, AHB5-Initiator\n//              ACE, ACE-Lite, ACE5, ACE5-Lite, ACP\n//              CHI-DVM, CHI-NonDVM, ATB, CXS, CXS-Lite\n//              LPI, LTI, GFB, P-Channel, Q-Channel\n//   Accellera: I2C_INT, I2C_EXT, SPI, I2S, JTAG\n//              MII, RMII, GMII, OCP, WSP\n//   PHY/Ser:   PIPE, UTMI+, ULPI, MDIO_EXT, MDIO_INT, XGMII\n//              MIPI-PPI-TX, MIPI-PPI-RX, RGMII\n//   Video:     DPI, MIPI-IPI\n//   RISC-V/FP: TileLink, TileLink-C, Avalon-MM, Avalon-ST, OBI\n//   Chiplet:   UCIe-RDI, UCIe-FDI\n//   DMA/Mem:   DMA-DW, DMA-PL330, SRAM, SRAM-2P, DFI\n//   Other:     QSPI (xSPI), UART, CAN, SMBus, I3C, SDIO (eMMC), SWD\n//              Wishbone, GPIO\n//\n// Custom protocol format (one [Name] block each):\n// signals = valid ready addr wdata rdata\n// master  = valid addr wdata    (outputs from master)\n// slave   = ready rdata         (outputs from slave)\n// family  = MyBusFamily         (optional, default=name)\n// width   = valid:1 addr:A wdata:D  (optional)\n// global  = clk rst_n           (optional, clock/reset)\n// channels= aw,w,b|ar,r          (optional, pipe-separated groups)\n// minMatch= 0.35\n//\n// Example:\n// [MyBus]\n// signals = valid ready addr wdata rdata\n// master = valid addr wdata\n// slave = ready rdata\n// family = MyBusFamily\n// minMatch = 0.35\n\n\n\n\n';
const _DEFAULT_CUSTOM_PROTO=confCustomProto;
// Load persisted config
try{const s=JSON.parse(localStorage.getItem('mica_conf')||'{}');
  if('topName' in s)confTopName=s.topName;
  if('showGrid' in s)toggleConfGrid(s.showGrid);
  if('minimap' in s){minimapVisible=s.minimap;document.getElementById('minimap').style.display=s.minimap?'block':'none';}
  if('layoutDensity' in s)confLayoutDensity=s.layoutDensity;
  if('layoutDir' in s)confLayoutDir=s.layoutDir;
  if('looseGroups' in s)confLooseGroups=s.looseGroups;
  if('userModName' in s)confUserModName=s.userModName;
  if('userModTrunc' in s)confUserModTrunc=s.userModTrunc;
  if('userModPad' in s)confUserModPad=s.userModPad;
  if('tightThresh' in s)confTightThresh=s.tightThresh;
  if('looseThresh' in s)confLooseThresh=s.looseThresh;
  if('dbscanThresh' in s)confDbscanThresh=s.dbscanThresh;
  if('topMode' in s)confTopMode=s.topMode;
  if('exportMode' in s)confExportMode=s.exportMode;
  if('customName' in s)confCustomName=s.customName;
  if('prefixI' in s)confTopPrefixI=s.prefixI;
  if('prefixO' in s)confTopPrefixO=s.prefixO;
  if('suffixI' in s)confTopSuffixI=s.suffixI;
  if('suffixO' in s)confTopSuffixO=s.suffixO;
  if('customProto' in s)confCustomProto=s.customProto;
  if('defines' in s)confDefines=s.defines;
  if('wireFocus' in s)confWireFocus=s.wireFocus;
  if('clkRstStyle' in s)confClkRstStyle=s.clkRstStyle;
  if('wireStyle' in s)confWireStyle=s.wireStyle;
  if('unconnInput' in s)confUnconnInput=s.unconnInput;
  if('exportPortOrder' in s)confExportPortOrder=s.exportPortOrder;
  if('theme' in s)applyTheme(s.theme); // last — applyTheme triggers _saveConf, must run after all values set
}catch{}
grouper.addCustomProtocols(confCustomProto);
parser.setDefines(confDefines);
function _saveConf(){
  const o={topName:confTopName,theme:confTheme,showGrid:confShowGrid,minimap:minimapVisible,compactSidebar,leftWidth:typeof confLeftWidth==='number'?confLeftWidth:260,rightWidth:typeof confRightWidth==='number'?confRightWidth:280,leftCollapsed:!!(typeof confLeftCollapsed!=='undefined'&&confLeftCollapsed),rightCollapsed:!!(typeof confRightCollapsed!=='undefined'&&confRightCollapsed),layoutDensity:confLayoutDensity,layoutDir:confLayoutDir,wireFocus:confWireFocus,clkRstStyle:confClkRstStyle,wireStyle:confWireStyle,unconnInput:confUnconnInput,exportPortOrder:confExportPortOrder,looseGroups:confLooseGroups,tightThresh:confTightThresh,looseThresh:confLooseThresh,dbscanThresh:confDbscanThresh,userModName:confUserModName,userModTrunc:confUserModTrunc,userModPad:confUserModPad,topMode:confTopMode,exportMode:confExportMode,customName:confCustomName,prefixI:confTopPrefixI,prefixO:confTopPrefixO,suffixI:confTopSuffixI,suffixO:confTopSuffixO,customProto:confCustomProto,defines:confDefines};
  try{localStorage.setItem('mica_conf',JSON.stringify(o));}catch{}
}
function toggleConfGrid(v){
  confShowGrid=v;
  document.getElementById('canvas-wrap').style.backgroundImage=v?'radial-gradient(circle,rgba(140,160,190,.3) 1px,transparent 1px)':'none';
}
function applyTheme(t,persist=true){
  confTheme=t;
  document.documentElement.classList.toggle('light-theme',t==='light');
  renderMinimap();renderAllConnections();
  if(persist)_saveConf();
}
function previewConfTheme(theme,button){
  applyTheme(theme,false);
  const buttons=button?.parentElement?.querySelectorAll('button')||[];
  for(const b of buttons){
    const active=b===button;
    b.style.outline=active?'2px solid var(--accent)':'none';
    b.style.background=active?'var(--accent)':'var(--panel-bg)';
    b.style.color=active?'#fff':'var(--text)';
  }
}
function _confState(){
  return {confTopName,confTheme,confShowGrid,confLayoutDensity,confLayoutDir,confWireFocus,confClkRstStyle,confWireStyle,confUnconnInput,confExportPortOrder,confLooseGroups,
    minimapVisible,
    confTightThresh,confLooseThresh,confDbscanThresh,confUserModName,confUserModTrunc,confUserModPad,
    confTopMode,confExportMode,confCustomName,confTopPrefixI,confTopPrefixO,confTopSuffixI,confTopSuffixO,
    confCustomProto,confDefines,confTopParams:confTopParams.map(p=>({...p}))};
}
function _restoreConfState(s){
  if(!s)return;
  confTopName=s.confTopName;confTheme=s.confTheme;confShowGrid=s.confShowGrid;
  confLayoutDensity=s.confLayoutDensity;confLayoutDir=s.confLayoutDir||'lr';
  confWireFocus=s.confWireFocus||'dim';confClkRstStyle=s.confClkRstStyle||'stub';confWireStyle=s.confWireStyle||'bezier';
  confUnconnInput=s.confUnconnInput||'empty';confExportPortOrder=s.confExportPortOrder||'decl';
  confLooseGroups=s.confLooseGroups;confTightThresh=s.confTightThresh;
  confLooseThresh=s.confLooseThresh;confDbscanThresh=s.confDbscanThresh;
  confUserModName=s.confUserModName;confUserModTrunc=s.confUserModTrunc;
  confUserModPad=s.confUserModPad;confTopMode=s.confTopMode;confExportMode=s.confExportMode;
  confCustomName=s.confCustomName;confTopPrefixI=s.confTopPrefixI;
  confTopPrefixO=s.confTopPrefixO;confTopSuffixI=s.confTopSuffixI;
  confTopSuffixO=s.confTopSuffixO;confCustomProto=s.confCustomProto;confDefines=s.confDefines;
  if(Array.isArray(s.confTopParams))confTopParams=s.confTopParams.map(p=>({...p}));
  minimapVisible=!!s.minimapVisible;
  toggleConfGrid(confShowGrid);
  document.getElementById('minimap').style.display=minimapVisible?'block':'none';
  document.documentElement.classList.toggle('light-theme',confTheme==='light');
  grouper.addCustomProtocols(confCustomProto);
  parser.setDefines(confDefines);
  renderMinimap();renderAllConnections();
}
function _resetConfForm(){
  const m=document.querySelector('.modal');
  if(!m)return;
  const currentOverlay=m.closest('.modal-overlay');
  const previous=currentOverlay?._confInitial?{...currentOverlay._confInitial}:null;
  // Reset all config variables to defaults
  confTopName='soc_top';confTopMode='inst';confCustomName='';
  confExportMode='auto';confTheme='dark';
  confLayoutDensity='normal';confLayoutDir='lr';
  confWireFocus='dim';confClkRstStyle='stub';confWireStyle='bezier';
  confUnconnInput='empty';confExportPortOrder='decl';
  confLooseGroups=false;confTightThresh=0.5;confLooseThresh=0.15;confDbscanThresh=0.65;
  confUserModName='user_mod';confUserModTrunc='trunc_low';confUserModPad='pad0_high';
  confTopPrefixI=confTopPrefixO=confTopSuffixI=confTopSuffixO=false;
  confCustomProto=_DEFAULT_CUSTOM_PROTO;confDefines='';confTopParams=[];
  toggleConfGrid(true);minimapVisible=true;
  applyTheme('dark',false);
  // Re-render config modal to reflect defaults
  showConfDialog();
  const next=document.querySelector('.modal-overlay');
  if(next&&previous)next._confInitial=previous;
  toast('Form reset to defaults','info');
}
function _cancelConfDialog(ov){
  if(!ov)return;
  _restoreConfState(ov._confInitial);
  ov.remove();
}
function _commitConfDialog(btn){
  const ov=btn.closest('.modal-overlay');if(!ov)return;
  if(typeof guardReadOnly==='function'&&guardReadOnly()){ov.remove();return;}
  const before=ov._confInitial||{};
  const top=document.getElementById('conf-top-name'),proto=document.getElementById('conf-custom-proto'),defs=document.getElementById('conf-defines'),topP=document.getElementById('conf-top-params');
  const nextTopName=top?(top.value.trim()||'soc_top'):confTopName;
  if(top&&typeof _SV_ID_RE!=='undefined'&&!_SV_ID_RE.test(nextTopName)){
    if(typeof toast==='function')toast(`Invalid SV top module name: "${nextTopName}"`,'error');
    return;
  }
  const nextProto=proto?proto.value:confCustomProto;
  const nextDefines=defs?defs.value:confDefines;
  const nextTopParams=topP?_parseTopParamsText(topP.value):confTopParams;
  const definesChanged=before.confDefines!==nextDefines;
  const groupingKeys=['confCustomProto','confTightThresh','confLooseThresh','confDbscanThresh','confLooseGroups'];
  const nextConfVals={confCustomProto:nextProto,confTightThresh,confLooseThresh,confDbscanThresh,confLooseGroups};
  const regroupAll=groupingKeys.some(key=>before[key]!==nextConfVals[key]);
  const topParamsChanged=JSON.stringify(before.confTopParams||[])!==JSON.stringify(nextTopParams||[]);
  const undoWorthy=definesChanged||before.confTopName!==nextTopName||regroupAll||topParamsChanged
    ||before.confUnconnInput!==confUnconnInput||before.confExportPortOrder!==confExportPortOrder
    ||before.confLayoutDir!==confLayoutDir||before.confLayoutDensity!==confLayoutDensity;
  if(undoWorthy&&typeof saveSnapshot==='function'){
    // Some fields preview changes immediately. Record the original form values without changing live globals.
    const snap=captureState({includeParser:definesChanged});
    for(const key of Object.keys(snap)){
      if(key.startsWith('conf')&&Object.hasOwn(before,key))snap[key]=before[key];
    }
    saveSnapshot({before:snap});
  }
  confTopName=nextTopName;
  confCustomProto=nextProto;
  confDefines=nextDefines;
  confTopParams=nextTopParams;
  grouper.addCustomProtocols(confCustomProto);
  parser.setDefines(confDefines);
  if(definesChanged&&Object.keys(parser.sourceFiles).length){
    _reparseAndRegroup(null,!regroupAll);
    refreshModuleList();updateBottomSource();
  }
  if(before.confDefines!==confDefines||before.confCustomProto!==confCustomProto||topParamsChanged){
    for(const inst of Object.values(instances))inst.invalidateMeta?.();
  }
  if(regroupAll){
    autoGroupAll(true);
  }else if(topParamsChanged||definesChanged){
    refreshConnectionWarnings();
    renderAllInstances();
    if(typeof scanErrors==='function')scanErrors();
  }
  _saveConf();ov.remove();updateProps();renderOutline();
  toast('Saved','success');
}
function showConfDialog(){
  const ex=document.querySelector('.modal-overlay');if(ex)ex.remove();
  const initialState=_confState();
  const ov=document.createElement('div');ov.className='modal-overlay';
  ov.innerHTML=`<div class="modal" style="max-width:1000px"><h3>⚙️ Configuration</h3>
    <div style="display:flex;gap:16px">
    <div style="flex:1;min-width:0">
    <div class="conf-section">
      <div class="conf-label">Top config</div>
      <div style="font-size:10px;color:var(--text);margin-bottom:2px">Top module name</div>
      <input type="text" id="conf-top-name" value="${escHtml(confTopName)}" style="width:100%;padding:6px;background:var(--bg1);color:var(--text);border:1px solid var(--border);border-radius:4px;font-size:12px;outline:none" onfocus="this.style.borderColor='var(--accent)'" onblur="this.style.borderColor='var(--border)'">
      <div style="font-size:10px;color:var(--text);margin:4px 0 2px">Compile defines (KEY=VALUE, one per line)</div>
      <textarea id="conf-defines" placeholder="SYNTHESIS=1\nUSE_AXI5=1" style="width:100%;height:52px;font-size:9px;font-family:Consolas,monospace;background:var(--bg1);color:var(--text);border:1px solid var(--border);border-radius:3px;padding:4px;resize:vertical;outline:none" onchange="confDefines=this.value">${escHtml(confDefines)}</textarea>
      <div style="font-size:10px;color:var(--text);margin:4px 0 2px">Top Parameters (NAME=DEFAULT, one per line)</div>
      <textarea id="conf-top-params" placeholder="DATA_W=64\nADDR_W=32" style="width:100%;height:44px;font-size:9px;font-family:Consolas,monospace;background:var(--bg1);color:var(--text);border:1px solid var(--border);border-radius:3px;padding:4px;resize:vertical;outline:none">${escHtml(_formatTopParamsText(confTopParams))}</textarea>
      <div style="font-size:10px;color:var(--text);margin:4px 0 2px">Export mode</div>
      <select id="conf-export-mode" onchange="confExportMode=this.value" style="width:100%;padding:4px;background:var(--bg1);color:var(--text);border:1px solid var(--border);border-radius:3px;font-size:11px">
        <option value="auto" ${confExportMode==='auto'?'selected':''}>Auto (ZIP: .sv + .mica.json)</option>
        <option value="single" ${confExportMode==='single'?'selected':''}>Single SystemVerilog (.sv) file</option>
        <option value="zip" ${confExportMode==='zip'?'selected':''}>ZIP package (per module)</option>
      </select>
    </div>
    <div class="conf-section">
      <div class="conf-label">Theme</div>
      <div style="display:flex;gap:8px">
        <button onclick="this.parentElement.querySelectorAll('button').forEach(b=>b.style.outline='none');this.style.outline='2px solid var(--accent)';previewConfTheme('dark',this)" style="flex:1;padding:6px;background:${confTheme==='dark'?'var(--accent)':'var(--panel-bg)'};color:${confTheme==='dark'?'#fff':'var(--text)'};border:1px solid var(--border);border-radius:4px;cursor:pointer;font-size:11px;outline:${confTheme==='dark'?'2px solid var(--accent)':'none'}">🌙 Dark</button>
        <button onclick="this.parentElement.querySelectorAll('button').forEach(b=>b.style.outline='none');this.style.outline='2px solid var(--accent)';previewConfTheme('light',this)" style="flex:1;padding:6px;background:${confTheme==='light'?'var(--accent)':'var(--panel-bg)'};color:${confTheme==='light'?'#fff':'var(--text)'};border:1px solid var(--border);border-radius:4px;cursor:pointer;font-size:11px;outline:${confTheme==='light'?'2px solid var(--accent)':'none'}">☀️ Light</button>
      </div>
    </div>
    <div class="conf-section">
      <div class="conf-label">Display</div>
      <div style="display:flex;flex-direction:column;gap:4px">
        <label style="font-size:11px;cursor:pointer;display:flex;align-items:center;gap:6px"><input type="checkbox" ${confShowGrid?'checked':''} onchange="toggleConfGrid(this.checked)"> Show Grid</label>
        <label style="font-size:11px;cursor:pointer;display:flex;align-items:center;gap:6px"><input type="checkbox" ${minimapVisible?'checked':''} onchange="minimapVisible=this.checked;document.getElementById('minimap').style.display=this.checked?'block':'none';renderMinimap()"> Show Minimap</label>
        <div style="display:flex;gap:8px;margin-top:2px">
          <div style="flex:1"><div style="font-size:10px;color:var(--text);margin-bottom:2px">Selection Focus</div>
          <select id="conf-wire-focus" onchange="confWireFocus=this.value;renderAllConnectionsRaf()" style="width:100%;padding:4px;background:var(--bg1);color:var(--text);border:1px solid var(--border);border-radius:3px;font-size:11px">
            <option value="dim" ${confWireFocus==='dim'?'selected':''}>Dim unrelated</option>
            <option value="off" ${confWireFocus==='off'?'selected':''}>Off</option>
            <option value="hide" ${confWireFocus==='hide'?'selected':''}>Hide unrelated</option>
          </select></div>
          <div style="flex:1"><div style="font-size:10px;color:var(--text);margin-bottom:2px">Clk/Rst Wires</div>
          <select id="conf-clkrst-style" onchange="confClkRstStyle=this.value;renderAllConnectionsRaf()" style="width:100%;padding:4px;background:var(--bg1);color:var(--text);border:1px solid var(--border);border-radius:3px;font-size:11px">
            <option value="stub" ${confClkRstStyle==='stub'?'selected':''}>Net Stubs</option>
            <option value="dim" ${confClkRstStyle==='dim'?'selected':''}>Dimmed</option>
            <option value="normal" ${confClkRstStyle==='normal'?'selected':''}>Normal</option>
          </select></div>
          <div style="flex:1"><div style="font-size:10px;color:var(--text);margin-bottom:2px">Wire Style</div>
          <select id="conf-wire-style" onchange="confWireStyle=this.value;renderAllConnectionsRaf()" style="width:100%;padding:4px;background:var(--bg1);color:var(--text);border:1px solid var(--border);border-radius:3px;font-size:11px">
            <option value="bezier" ${confWireStyle==='bezier'?'selected':''}>Bezier</option>
            <option value="orthogonal" ${confWireStyle==='orthogonal'?'selected':''}>Orthogonal</option>
          </select></div>
        </div>
        <div style="display:flex;gap:6px;margin-top:6px">
          <div style="flex:1"><div style="font-size:10px;color:var(--text);margin-bottom:2px">Unconnected Inputs</div>
          <select id="conf-unconn-input" onchange="confUnconnInput=this.value" style="width:100%;padding:4px;background:var(--bg1);color:var(--text);border:1px solid var(--border);border-radius:3px;font-size:11px">
            <option value="empty" ${confUnconnInput==='empty'?'selected':''}>Leave Empty /* UNCONNECTED */</option>
            <option value="tie" ${confUnconnInput==='tie'?'selected':''}>Auto-Tie (polarity-aware)</option>
            <option value="block" ${confUnconnInput==='block'?'selected':''}>Block Export</option>
          </select></div>
          <div style="flex:1"><div style="font-size:10px;color:var(--text);margin-bottom:2px">Export Port Order</div>
          <select id="conf-export-port-order" onchange="confExportPortOrder=this.value" style="width:100%;padding:4px;background:var(--bg1);color:var(--text);border:1px solid var(--border);border-radius:3px;font-size:11px">
            <option value="decl" ${confExportPortOrder==='decl'?'selected':''}>Module Declaration Order</option>
            <option value="group" ${confExportPortOrder==='group'?'selected':''}>Grouped with Comments</option>
          </select></div>
        </div>
      </div>
    </div>
    <div class="conf-section">
      <div class="conf-label">User Module</div>
      <div style="font-size:10px;color:var(--text);margin-bottom:2px">Default user module name</div>
      <input type="text" value="${escHtml(confUserModName)}" onchange="confUserModName=this.value||'user_mod'" style="width:100%;padding:4px;background:var(--bg1);color:var(--text);border:1px solid var(--border);border-radius:3px;font-size:11px" placeholder="Default module type name prefix">
      <div style="display:flex;gap:6px;margin-top:4px">
        <div style="flex:1"><div style="font-size:10px;color:var(--text);margin-bottom:1px">Truncate</div>
        <select onchange="confUserModTrunc=this.value" style="width:100%;padding:4px;background:var(--bg1);color:var(--text);border:1px solid var(--border);border-radius:3px;font-size:11px">
          <option value="trunc_low" ${confUserModTrunc==='trunc_low'?'selected':''}>Truncate high (keep LSB)</option>
          <option value="trunc_high" ${confUserModTrunc==='trunc_high'?'selected':''}>Truncate low (keep MSB)</option>
        </select></div>
        <div style="flex:1"><div style="font-size:10px;color:var(--text);margin-bottom:1px">Pad</div>
        <select onchange="confUserModPad=this.value" style="width:100%;padding:4px;background:var(--bg1);color:var(--text);border:1px solid var(--border);border-radius:3px;font-size:11px">
          <option value="pad0_high" ${confUserModPad==='pad0_high'?'selected':''}>Pad 0 high side</option>
          <option value="pad1_high" ${confUserModPad==='pad1_high'?'selected':''}>Pad 1 high side</option>
          <option value="pad0_low" ${confUserModPad==='pad0_low'?'selected':''}>Pad 0 low side</option>
          <option value="pad1_low" ${confUserModPad==='pad1_low'?'selected':''}>Pad 1 low side</option>
          <option value="replicate" ${confUserModPad==='replicate'?'selected':''}>Replicate</option>
        </select></div>
      </div>
      <div style="font-size:9px;color:#888;margin-top:2px">Only affects 1D array assignments</div>
    </div>
    </div>
    <div style="flex:1;min-width:0">
    <div class="conf-section">
      <div class="conf-label">Layout</div>
      <div style="display:flex;gap:8px">
        <div style="flex:1"><div style="font-size:10px;color:var(--text);margin-bottom:2px">Density</div>
        <select onchange="confLayoutDensity=this.value" style="width:100%;padding:4px;background:var(--bg1);color:var(--text);border:1px solid var(--border);border-radius:3px;font-size:11px">
          <option value="compact" ${confLayoutDensity==='compact'?'selected':''}>Compact</option>
          <option value="normal" ${confLayoutDensity==='normal'?'selected':''}>Normal</option>
          <option value="spacious" ${confLayoutDensity==='spacious'?'selected':''}>Spacious</option>
        </select></div>
        <div style="flex:1"><div style="font-size:10px;color:var(--text);margin-bottom:2px">Direction</div>
        <select id="conf-layout-dir" onchange="confLayoutDir=this.value" style="width:100%;padding:4px;background:var(--bg1);color:var(--text);border:1px solid var(--border);border-radius:3px;font-size:11px">
          <option value="lr" ${confLayoutDir!=='tb'?'selected':''}>Left → Right</option>
          <option value="tb" ${confLayoutDir==='tb'?'selected':''}>Top → Bottom</option>
        </select></div>
      </div>
    </div>
    <div class="conf-section">
      <div class="conf-label">Top Signal Arrangement</div>
      <select id="conf-topmode-sel" onchange="confTopMode=this.value;document.getElementById('conf-custom-name').style.display=this.value==='custom'?'block':'none'" style="width:100%;margin:4px 0;padding:4px;background:var(--bg1);color:var(--text);border:1px solid var(--border);border-radius:3px;font-size:11px">
        <option value="inst" ${confTopMode==='inst'?'selected':''}>InstanceName_PortName</option>
        <option value="top" ${confTopMode==='top'?'selected':''}>TopName_PortName</option>
        <option value="top_inst" ${confTopMode==='top_inst'?'selected':''}>TopName_InstanceName_PortName</option>
        <option value="custom" ${confTopMode==='custom'?'selected':''}>CustomName_PortName</option>
      </select>
      <input type="text" id="conf-custom-name" placeholder="Custom name" value="${escHtml(confCustomName||'')}" style="display:${confTopMode==='custom'?'block':'none'};width:100%;margin:2px 0 6px;padding:4px;background:var(--bg1);color:var(--text);border:1px solid var(--border);border-radius:3px;font-size:11px" onchange="confCustomName=this.value">
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <label style="font-size:11px;cursor:pointer;display:flex;align-items:center;gap:3px"><input type="checkbox" ${confTopPrefixI?'checked':''} onchange="confTopPrefixI=this.checked"> Add i_ prefix</label>
        <label style="font-size:11px;cursor:pointer;display:flex;align-items:center;gap:3px"><input type="checkbox" ${confTopPrefixO?'checked':''} onchange="confTopPrefixO=this.checked"> Add o_ prefix</label>
        <label style="font-size:11px;cursor:pointer;display:flex;align-items:center;gap:3px"><input type="checkbox" ${confTopSuffixI?'checked':''} onchange="confTopSuffixI=this.checked"> Add _i suffix</label>
        <label style="font-size:11px;cursor:pointer;display:flex;align-items:center;gap:3px"><input type="checkbox" ${confTopSuffixO?'checked':''} onchange="confTopSuffixO=this.checked"> Add _o suffix</label>
      </div>
    </div>
    <div class="conf-section">
      <div class="conf-label">Custom Protocol</div>
      <textarea id="conf-custom-proto" style="width:100%;height:120px;font-size:9px;font-family:Consolas,monospace;background:var(--bg1);color:var(--text);border:1px solid var(--border);border-radius:3px;padding:4px;resize:vertical;outline:none;white-space:pre" onchange="confCustomProto=this.value">${escHtml(confCustomProto)}</textarea>
    </div>
    </div>
    </div>
    <div class="modal-actions"><button class="ghost" onclick="_resetConfForm()">Default</button>
    <span style="flex:1"></span><button onclick="_cancelConfDialog(this.closest('.modal-overlay'))">Cancel</button>
    <button class="primary" style="background:var(--accent);color:#fff;border:none" onclick="_commitConfDialog(this)">Save</button></div></div>`;
  ov._confInitial=initialState;
  document.body.appendChild(ov);ov.addEventListener('click',e=>{if(e.target===ov)_cancelConfDialog(ov);});
}
// ============================================================
// INIT
// ============================================================
// MODE TOGGLE (Drag / Select)
// ============================================================
let canvasMode='drag';
function setCanvasMode(mode){
  canvasMode=mode;
  canvasWrap.style.cursor=canvasMode==='drag'?'grab':'crosshair';
  const dB=document.getElementById('btn-mode-drag'),sB=document.getElementById('btn-mode-select');
  if(dB)dB.classList.toggle('active',canvasMode==='drag');
  if(sB)sB.classList.toggle('active',canvasMode==='select');
}
setCanvasMode('drag');
// Selection rectangle state
let selRect=null,selStartX=0,selStartY=0;
// ============================================================
applyTransform();refreshModuleList();renderMinimap();
logMsg('MICA initialized');
showTip();
if(typeof _checkAutoSaveRestore==='function')_checkAutoSaveRestore();
(function tbResize(){
  const toolbar=document.getElementById('toolbar');
  const brand=document.getElementById('status-info');
  const brandSub=brand?.querySelectorAll('span');
  const btns=[...toolbar?.querySelectorAll('button:not(#zoom-controls button)')||[]];
  function adjust(){
    if(!toolbar)return;
    // Temporarily restore full content to measure true scrollWidth
    if(brandSub)brandSub.forEach(s=>s.style.display='');
    btns.forEach(b=>{
      const lbl=b.querySelector('.tb-label');
      if(lbl){lbl.style.display='';return;}
      if(b.dataset.full){b.textContent=b.dataset.full;delete b.dataset.full;}
    });
    const tw=toolbar.scrollWidth,aw=toolbar.clientWidth;
    if(tw<=aw)return; // fits, no compact needed
    // Level 1: hide brand subtitle
    if(brandSub)for(const s of brandSub){if(!s.classList.contains('mica-logo')&&s!==brand.firstElementChild?.nextElementSibling)s.style.display='none';}
    if(toolbar.scrollWidth<=aw)return; // fits after hiding subtitle
    // Level 2: icon-only buttons
    btns.forEach(b=>{
      const lbl=b.querySelector('.tb-label');
      if(lbl){lbl.style.display='none';return;}
      if(!b.dataset.full)b.dataset.full=b.textContent;
      const icon=b.textContent.match(/^[\u{1F000}-\u{1FAFF}\u{2600}-\u{27FF}🔀🧲🪨🔎↩↪]/u);
      b.textContent=icon?icon[0]:b.dataset.full.slice(0,2);
    });
  }
  adjust();window.addEventListener('resize',adjust);
  window.addEventListener('resize',()=>{if(typeof renderAllConnectionsRaf==='function')renderAllConnectionsRaf();});
})();
