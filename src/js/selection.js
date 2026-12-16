// ============================================================
// SELECTION
// ============================================================
function selectInstance(id,multi){
  selectedConnId=null;selectedWrapper=null;
  document.querySelectorAll('.port-flash').forEach(el=>el.classList.remove('port-flash'));
  if(multi){
    if(selectedId===id){
      selectedId=multiSelected.size?[...multiSelected][0]:null;
      multiSelected.delete(selectedId);
    }else if(multiSelected.has(id)){
      multiSelected.delete(id);
    }else if(selectedId===null){
      selectedId=id;
    }else{
      multiSelected.add(id);
    }
    if(!selectedId&&multiSelected.size){
      selectedId=[...multiSelected][0];
      multiSelected.delete(selectedId);
    }
  }else{selectedId=id;multiSelected.clear();}
  const all=document.querySelectorAll('.instance');all.forEach(d=>d.classList.remove('selected','multi-selected'));
  if(selectedId){const d=document.getElementById('inst-'+selectedId);if(d)d.classList.add('selected');}
  liftSelectedInstance(selectedId);
  
  for(const mid of multiSelected){const d=document.getElementById('inst-'+mid);if(d)d.classList.add('multi-selected');}
  updateProps();
  renderAllConnections();
  if(document.getElementById('bottom-outline').style.display!=='none')renderOutline();
  if(selectedId){
    const inst=instances[selectedId];
    if(inst){const mod=parser.getModule(inst.moduleKey);if(mod)showModuleSourceQuiet(mod);}
  }
}
function selectInstanceQuiet(id){
  // Select without switching to Source tab
  selectedConnId=null;selectedWrapper=null;selectedId=id;multiSelected.clear();
  const all=document.querySelectorAll('.instance');all.forEach(d=>d.classList.remove('selected','multi-selected'));
  if(selectedId){const d=document.getElementById('inst-'+selectedId);if(d)d.classList.add('selected');}
  liftSelectedInstance(selectedId);
  
  updateProps();renderAllConnections();
  if(document.getElementById('bottom-outline').style.display!=='none')renderOutline();
}
function focusSourceQuiet(instId){
  const inst=instances[instId];if(!inst)return;
  const mod=parser.getModule(inst.moduleKey);if(mod)showModuleSourceQuiet(mod);
}
function centerOnWrapper(w){
  if(!w||typeof canvasWrap==='undefined'||!canvasWrap)return;
  const width=w.collapsed?Math.min(w.w||260,260):(w.w||260);
  const height=w.collapsed?(document.getElementById(w.id)?.offsetHeight||120):(w.h||160);
  panX=canvasWrap.clientWidth/2-(w.x+width/2)*zoom;
  panY=canvasWrap.clientHeight/2-(w.y+height/2)*zoom;
  applyTransform();renderMinimap();
}
function flashPort(instId,portName,slice=null){
  document.querySelectorAll('.port-flash').forEach(el=>el.classList.remove('port-flash'));
  const dom=document.getElementById('inst-'+instId);if(!dom||!portName)return;
  const selector=`.port-dot[data-port="${CSS.escape(portName)}"]`;
  const el=slice?(dom.querySelector(`${selector}[data-slice="${CSS.escape(slice)}"]`)||dom.querySelector(`${selector}:not([data-slice])`)):dom.querySelector(selector);
  if(el){
    const slot=el.closest('.port-slot');if(slot)slot.querySelector('.port-name')?.classList.add('port-flash');
    return;
  }
  const inst=instances[instId];if(!inst)return;
  const grp=(inst.portGroups||[]).find(g=>slice&&g.slotMeta?.portSlices?.[portName]===slice)||(inst.portGroups||[]).find(g=>(g.portNames||[]).includes(portName));
  let hdr=grp?dom.querySelector(`.group-header[data-group="${CSS.escape(grp.name)}"]`):null;
  if(!hdr){
    const pObj=inst.getPort(portName);
    if(pObj?.isClk){
      const cg=(inst.clockGroups||[]).find(g=>(g.portNames||[]).includes(portName));
      hdr=(!inst._clkCollapsed&&cg?dom.querySelector(`.group-header[data-clk-group="${CSS.escape(cg.name)}"]`):null)
        ||dom.querySelector('.group-header[data-section="clk"]');
    }else if(pObj?.isRst){
      const rg=(inst.resetGroups||[]).find(g=>(g.portNames||[]).includes(portName));
      hdr=(!inst._rstCollapsed&&rg?dom.querySelector(`.group-header[data-rst-group="${CSS.escape(rg.name)}"]`):null)
        ||dom.querySelector('.group-header[data-section="rst"]');
    }
  }
  if(hdr)hdr.classList.add('port-flash');
}
function centerOnInstance(instId){
  const inst=instances[instId];if(!inst)return;
  const outerWrap=typeof _getOuterCollapsedWrapper==='function'?_getOuterCollapsedWrapper(instId):null;
  if(outerWrap){
    const wDom=document.getElementById(outerWrap.id);
    const ww=wDom?wDom.getBoundingClientRect().width/zoom:Math.min(outerWrap.w,260);
    const wh=wDom?wDom.getBoundingClientRect().height/zoom:120;
    const wr=canvasWrap.getBoundingClientRect();
    zoom=Math.max(0.1,Math.min(wr.width/(ww+80),wr.height/(wh+80),1.5));
    panX=-(outerWrap.x+ww/2)*zoom+wr.width/2;
    panY=-(outerWrap.y+wh/2)*zoom+wr.height/2;
    applyTransform();if(typeof renderMinimap==='function')renderMinimap();
    if(typeof toast==='function')toast(`Instance "${inst.instanceName}" is inside collapsed wrapper "${outerWrap.name}"`,'info',3000);
    return;
  }
  const dom=document.getElementById('inst-'+instId);
  const iw=dom?dom.getBoundingClientRect().width/zoom:220;
  const ih=dom?dom.getBoundingClientRect().height/zoom:60;
  const wr=canvasWrap.getBoundingClientRect();
  // Zoom to fit with 80% of viewport
  const zx=wr.width/(iw+80),zy=wr.height/(ih+80);
  zoom=Math.max(0.1,Math.min(zx,zy,1.5));
  panX=-(inst.x+iw/2)*zoom+wr.width/2;
  panY=-(inst.y+ih/2)*zoom+wr.height/2;
  applyTransform();if(typeof renderMinimap==='function')renderMinimap();
}
function getSelectedIds(){
  const s=multiSelected.size>0?new Set(multiSelected):new Set();
  if(selectedId)s.add(selectedId);return s;
}
