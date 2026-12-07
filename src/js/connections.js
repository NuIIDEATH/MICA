// ====== connections.js ======
// ============================================================
function addConnection(si,sp,di,dp,opts={}){
  // [v3 #2] Orient output -> input FIRST and keep siInst/diInst in sync before dedup & PBE learning
  let siInst=instances[si],diInst=instances[di];
  const spPort=siInst?.getPort(sp),dpPort=diInst?.getPort(dp);
  let sSlice=opts.srcSlice??null,dSlice=opts.dstSlice??null;
  if(spPort?.direction!=='output'&&dpPort?.direction==='output'){
    [si,sp,di,dp]=[di,dp,si,sp];
    [siInst,diInst]=[diInst,siInst];
    [sSlice,dSlice]=[dSlice,sSlice];
  }
  const isBidir=spPort?.direction===dpPort?.direction&&['inout','interface','input'].includes(spPort?.direction);
  const ex=connections.find(c=>
    (c.srcInst===si&&c.srcPort===sp&&c.dstInst===di&&c.dstPort===dp&&(c.srcSlice??null)===sSlice&&(c.dstSlice??null)===dSlice)||
    (isBidir&&c.srcInst===di&&c.srcPort===dp&&c.dstInst===si&&c.dstPort===sp&&(c.srcSlice??null)===dSlice&&(c.dstSlice??null)===sSlice)
  );
  if(ex)return ex;
  if(!opts.skipSnapshot)saveSnapshot();
  // Check directions for warning
  const srcPort=siInst?.getPort(sp),dstPort=diInst?.getPort(dp);
  const srcOut=srcPort?.direction==='output',dstOut=dstPort?.direction==='output';
  const bothIf=srcPort?.direction==='interface'&&dstPort?.direction==='interface';
  const bothIo=srcPort?.direction==='inout'&&dstPort?.direction==='inout';
  const warn=(bothIf||bothIo)?false:(srcOut&&dstOut?true:(!srcOut&&!dstOut?!netHasOutput(si,sp):false));
  const cid='c'+(connIdCounter++);
  connections.push({
    id:cid,srcInst:si,srcPort:sp,dstInst:di,dstPort:dp,warn,
    srcSlice:sSlice,dstSlice:dSlice,
    netName:opts.netName??null,invert:!!opts.invert
  });
  if(!opts.skipSnapshot)refreshConnectionWarnings();
  if(!opts.fromAutoConnect&&typeof matcher!=='undefined'&&matcher&&siInst&&diInst){
    matcher.learnConnection(siInst,sp,diInst,dp);
  }
  // Clear ties on connected ports
  for(const [instId,portName] of [[si,sp],[di,dp]]){
    const ii=instances[instId];if(!ii)continue;
    if(ii._ties)delete ii._ties[portName];
    if(ii._tiesKind)delete ii._tiesKind[portName];
  }
  if(warn){
    const reason=srcOut&&dstOut?'output→output':'input→input no driver';
    toast(`⚠ ${sp}→${dp}: ${reason}`,'error',4000);
    logMsg(`WARNING: ${reason}: ${sp} → ${dp}`);
  }
  logMsg(`Connected: ${sp} → ${dp}`);
  return connections.find(c=>c.id===cid);
}
// Check if the connected component containing port has an output
function netHasOutput(instId,portName){
  const visited=new Set();
  const queue=[{instId,portName}];
  while(queue.length>0){
    const node=queue.shift();
    const key=node.instId+'::'+node.portName;
    if(visited.has(key))continue;visited.add(key);
    const inst=instances[node.instId];
    if(!inst)continue;
    const port=inst.getPort(node.portName);
    if(port&&port.direction==='output')return true;
    for(const c of connections){
      if(c.srcInst===node.instId&&c.srcPort===node.portName){
        if(!visited.has(c.dstInst+'::'+c.dstPort))queue.push({instId:c.dstInst,portName:c.dstPort});
      }
      if(c.dstInst===node.instId&&c.dstPort===node.portName){
        if(!visited.has(c.srcInst+'::'+c.srcPort))queue.push({instId:c.srcInst,portName:c.srcPort});
      }
    }
  }
  return false;
}
function connectionShouldWarn(c){
  const sp=instances[c.srcInst]?.getPort(c.srcPort);
  const dp=instances[c.dstInst]?.getPort(c.dstPort);
  if(!sp||!dp)return false;
  if(['interface','inout'].includes(sp.direction)&&sp.direction===dp.direction)return false;
  if(sp.direction==='output'&&dp.direction==='output')return true;
  if(sp.direction==='input'&&dp.direction==='input')return !netHasOutput(c.srcInst,c.srcPort);
  return false;
}
function refreshConnectionWarnings(){
  for(const c of connections)c.warn=connectionShouldWarn(c);
}
function autoConnectGroup(si,sg,di,dg){
  const sa=instances[si],da=instances[di];
  if(!sa||!da){logMsg(`autoConnectGroup: inst not found`);return 0;}
  const sgp=sa.portGroups.find(g=>g.name===sg),dgp=da.portGroups.find(g=>g.name===dg);
  if(!sgp||!dgp){logMsg(`autoConnectGroup: group not found src=${sg} dst=${dg}`);return 0;}
  logMsg(`Bus connect: ${sa.instanceName}.${sg} (${sgp.portNames.length}p) ↔ ${da.instanceName}.${dg} (${dgp.portNames.length}p)`);
  const res=matcher.matchGroupPair(sa,sgp,da,dgp,{existingConns:connections});
  let c=0;
  if(res.high.length>0){
    saveSnapshot();
    for(const e of res.high){
      addConnection(e.srcInstId,e.srcPort,e.dstInstId,e.dstPort,{skipSnapshot:true,fromAutoConnect:true});
      const tags=[...e.reasons,...e.warnings].join(', ');
      logMsg(`  ${e.srcInstName}.${e.srcPort} → ${e.dstInstName}.${e.dstPort} [${tags}] (${e.score})`);
      c++;
    }
    refreshConnectionWarnings();
    toast(`Bus: ${c} signal(s) connected`,'success');
    logMsg(`Bus connected: ${sg} ↔ ${dg} (${c} wires)`);
  }
  if(res.medium.length>0&&typeof showAutoConnectConfirmModal==='function'){
    showAutoConnectConfirmModal(res.medium,`Bus Connect: ${sa.instanceName}.${sg} ↔ ${da.instanceName}.${dg}`);
    if(c===0)return -1; // [v3 #15] Signal modal opened so caller does not toast 'No matching signals found'
  }
  return c;
}
// ============================================================
// RENDER
// ============================================================
function createInstanceDOM(inst){
  const div=document.createElement('div');
  div.className='instance';div.id='inst-'+inst.id;
  div.style.left=inst.x+'px';div.style.top=inst.y+'px';
  div.dataset.instId=inst.id;
  renderInstanceDOM(div,inst);
  instancesLayer.appendChild(div);
  div.addEventListener('mousedown',e=>{
    if(e.target.closest('.port-dot')||e.target.closest('.group-header')||e.target.closest('.inst-del')||e.target.closest('.inst-params'))return;
    e.stopPropagation();selectInstance(inst.id,e.ctrlKey||e.metaKey);startInstDrag(inst,e);
  });
  return div;
}
function renderInstanceDOM(div,inst){
  const conn=inst.getConnectedPorts(); const dp=inst.getDisplayPorts();
  const isUserMod=inst.moduleKey.startsWith('__user__::');
  let h=`<div class="inst-header">
    <span style="font-size:10px;color:var(--text);cursor:pointer;margin-right:4px;background:var(--bg2);border:1px solid var(--border);border-radius:3px;padding:1px 5px;line-height:1.4" onmouseover="this.style.background='var(--hv)'" onmouseout="this.style.background='var(--bg2)'" title="Collapse/Expand all groups" onclick="event.stopPropagation();toggleInstanceGroups('${escHtml(inst.id)}')" onmousedown="event.stopPropagation()">${getGroupToggleIcon(inst)}</span>
    <span class="inst-name">${escHtml(inst.instanceName)}</span>
    <span class="inst-type">${escHtml(inst.moduleName)}</span>
    <span class="inst-del" data-action="delete" title="Delete">&times;</span>
  </div>`;
  if(Object.keys(inst.params).length>0){
    h+=`<div class="inst-params">${Object.entries(inst.params).map(([k,v])=>`<div class="param-line">#${escHtml(k)} = ${escHtml(v)}</div>`).join('')}</div>`;
  }
  if(isUserMod){
    h+=`<div class="inst-params auto-add-ports" style="color:var(--accent2);min-height:36px;padding:6px 10px;cursor:crosshair;display:flex;flex-direction:column;align-items:center;justify-content:center;font-size:10px;line-height:1.5"><span>▶ Drag and Drop HERE</span><span>to Create Port and Connect</span></div>`;
  }
  h+=`<div class="inst-ports">${renderPortSections(inst,dp,conn)}</div>`;
  div.innerHTML=h;
  bindInstanceEvents(div,inst);
}
function _tieIcon(inst,p){
  const k=(inst._tiesKind||{})[p.name];if(!k)return'';
  if(k==='0')return'0️⃣';if(k==='1')return'1️⃣';if(k==='F')return'💤';
  if(k==='U')return'✏️';if(k==='T')return p.direction==='output'?'↗️':'↘️';return'';
}
function renderPortSections(inst,dp,conn){
  let h='';let prevSec='';
  for(const p of dp){
    if(!p.name){
      // Placeholder: render the section header but skip the port
      const sec=p.section;
      if(sec==='clk'){
        const collapsed=inst._clkCollapsed;
        h+=`<div class="port-section-divider group-header" data-section="clk">
          <span class="collapse-icon ${collapsed?'collapsed':''}" style="color:${collapsed?'#555':'var(--success)'}">${collapsed?'▶':'▼'}</span>
          ⏱ Clock
          <span style="margin-left:auto;font-size:12px;color:var(--danger);cursor:pointer;padding:2px 8px" title="Clear all clock connections" onclick="event.stopPropagation();selectInstance('${inst.id}');clearSectionConns('${inst.id}','clk')">⛓️‍💥</span></div>`;
      }else if(sec==='rst'){
        const collapsed=inst._rstCollapsed;
        h+=`<div class="port-section-divider group-header" data-section="rst">
          <span class="collapse-icon ${collapsed?'collapsed':''}" style="color:${collapsed?'#555':'var(--success)'}">${collapsed?'▶':'▼'}</span>
          🔄 Reset
          <span style="margin-left:auto;font-size:12px;color:var(--danger);cursor:pointer;padding:2px 8px" title="Clear all reset connections" onclick="event.stopPropagation();selectInstance('${inst.id}');clearSectionConns('${inst.id}','rst')">⛓️‍💥</span></div>`;
      }
      prevSec=p.section;continue;
    }
    const sec=p.section; let dividerKey=sec;
      if(sec==='clk'||sec==='clk_grp')dividerKey=sec+'|'+(sec==='clk_grp'?p.groupName:'');
      else if(sec==='rst'||sec==='rst_grp')dividerKey=sec+'|'+(sec==='rst_grp'?p.groupName:'');
      else if(sec==='group'&&p.groupName)dividerKey='group_'+p.groupName;
      if(dividerKey!==prevSec){
        if(sec==='clk'){
          const collapsed=inst._clkCollapsed;
          h+=`<div class="port-section-divider group-header" data-section="clk">
            <span class="collapse-icon ${collapsed?'collapsed':''}" style="color:${collapsed?'#555':'var(--success)'}">${collapsed?'▶':'▼'}</span>
            ⏱ Clock
            <span style="margin-left:auto;font-size:12px;color:var(--danger);cursor:pointer;padding:2px 8px" title="Clear all clock connections" onclick="event.stopPropagation();selectInstance('${inst.id}');clearSectionConns('${inst.id}','clk')">⛓️‍💥</span></div>`;
        }else if(sec==='clk_grp'&&p.groupName){
          const g=inst.clockGroups?.find(x=>x.name===p.groupName);
          const collapsed=g?._collapsed;
          h+=`<div class="port-section-divider group-header" data-clk-group="${escHtml(p.groupName)}" style="padding-left:16px">
            <span class="collapse-icon ${collapsed?'collapsed':''}" style="color:${collapsed?'#555':'var(--success)'}">${collapsed?'▶':'▼'}</span>
            ⏱ ${escHtml(p.groupName)}</div>`;
        }else if(sec==='rst'){
          const collapsed=inst._rstCollapsed;
          h+=`<div class="port-section-divider group-header" data-section="rst">
            <span class="collapse-icon ${collapsed?'collapsed':''}" style="color:${collapsed?'#555':'var(--success)'}">${collapsed?'▶':'▼'}</span>
            🔄 Reset
            <span style="margin-left:auto;font-size:12px;color:var(--danger);cursor:pointer;padding:2px 8px" title="Clear all reset connections" onclick="event.stopPropagation();selectInstance('${inst.id}');clearSectionConns('${inst.id}','rst')">⛓️‍💥</span></div>`;
        }else if(sec==='rst_grp'&&p.groupName){
          const g=inst.resetGroups?.find(x=>x.name===p.groupName);
          const collapsed=g?._collapsed;
          h+=`<div class="port-section-divider group-header" data-rst-group="${escHtml(p.groupName)}" style="padding-left:16px">
            <span class="collapse-icon ${collapsed?'collapsed':''}" style="color:${collapsed?'#555':'var(--success)'}">${collapsed?'▶':'▼'}</span>
            🔄 ${escHtml(p.groupName)}</div>`;
      }else if(sec==='group'&&p.groupName){
        const g=p._gidx!=null?inst.portGroups[p._gidx]:inst.portGroups.find(x=>x.name===p.groupName);
        const roleLbl=g?.role==='master'?'M':(g?.role==='slave'?'S':'Mon');
        const tag=g?.role?`<span class="sec-tag ${g.role}">${roleLbl}</span>`:'';
        const collapsed=g?._collapsed;
        const icon=collapsed?'▶':'▼';
        const gidx=p._gidx!=null?p._gidx:'';
        h+=`<div class="port-section-divider group-header" data-group="${escHtml(p.groupName)}" data-gidx="${gidx}">
          <span class="collapse-icon ${collapsed?'collapsed':''}" style="color:${collapsed?'#555':'var(--success)'}">${icon}</span>
          ${getProtoIcon(g)[0]} ${escHtml(p.groupName)} ${tag}
          <span style="margin-left:auto;font-size:12px;color:var(--danger);cursor:pointer;padding:2px 8px" title="Clear all connections in this group" onclick="event.stopPropagation();selectInstance('${inst.id}');clearGroupConns('${escHtml(p.groupName)}')">⛓️‍💥</span></div>`;
      }else if(sec==='inout')h+=`<div class="port-section-divider"><span>↔ Interface / Inout</span> <span style="margin-left:auto;font-size:10px;color:var(--danger);cursor:pointer;padding:0 6px" title="Clear all connections in this section" onmousedown="event.stopPropagation();selectInstance('${inst.id}');clearSectionConns('${inst.id}','inout')">⛓️‍💥</span></div>`;
      else if(sec==='input')h+=`<div class="port-section-divider"><span>→ Inputs</span> <span style="margin-left:auto;font-size:10px;color:var(--danger);cursor:pointer;padding:0 6px" title="Clear all connections in this section" onmousedown="event.stopPropagation();selectInstance('${inst.id}');clearSectionConns('${inst.id}','input')">⛓️‍💥</span></div>`;
      else if(sec==='output')h+=`<div class="port-section-divider"><span>← Outputs</span> <span style="margin-left:auto;font-size:10px;color:var(--danger);cursor:pointer;padding:0 6px" title="Clear all connections in this section" onmousedown="event.stopPropagation();selectInstance('${inst.id}');clearSectionConns('${inst.id}','output')">⛓️‍💥</span></div>`;
      prevSec=dividerKey;
    }
    let collapsedClass='';
    if(sec==='clk'&&inst._clkCollapsed)collapsedClass='collapsed';
    else if(sec==='clk_grp'){if(inst._clkCollapsed)collapsedClass='collapsed';else{const g=inst.clockGroups?.find(x=>x.name===p.groupName);if(g?._collapsed)collapsedClass='collapsed';}}
    else if(sec==='rst'&&inst._rstCollapsed)collapsedClass='collapsed';
    else if(sec==='rst_grp'){if(inst._rstCollapsed)collapsedClass='collapsed';else{const g=inst.resetGroups?.find(x=>x.name===p.groupName);if(g?._collapsed)collapsedClass='collapsed';}}else if(sec==='group'&&p.groupName){
      const g=p._gidx!=null?inst.portGroups[p._gidx]:inst.portGroups.find(x=>x.name===p.groupName);
      if(g?._collapsed)collapsedClass='collapsed';
    }
    let dirClass=p.direction;
    if(dirClass==='input')dirClass='in';
    else if(dirClass==='output')dirClass='out';
    else if(dirClass==='interface')dirClass='inout';
    const isC=conn.has(p.name);
    const typeClass=isC?'':(p.isClk?'clk':(p.isRst?'rst':''));
    const tieLabel=_tieIcon(inst,p);
    h+=`<div class="port-slot ${collapsedClass}">
      <span class="port-dot ${dirClass} ${typeClass} ${isC?'connected':''} side-left" data-port="${escHtml(p.name)}" data-dir="${p.direction}" data-side="left"></span>
      <span class="port-name">${escHtml(p.name)}</span><span class="port-dims">${(p.dimensions||[]).map(d=>'['+escHtml(d)+']').join('')}${tieLabel}</span><span class="port-width">${p.ifType?escHtml(p.ifType)+'.':''}${p.ifModport?escHtml(p.ifModport)+' ':''}${p.type?escHtml(p.type)+' ':''}${p.width?escHtml(p.width):''}</span>
      <span class="port-dot side-right" data-port="${escHtml(p.name)}" data-dir="${p.direction}" data-side="right"></span></div>`;
  }
  return h;
}
function bindInstanceEvents(div,inst){
  const db=div.querySelector('[data-action=delete]');
  if(db)db.addEventListener('click',e=>{e.stopPropagation();deleteInstance(inst.id);});
  const paramsEl=div.querySelector('.inst-params');
  if(paramsEl){paramsEl.addEventListener('wheel',e=>{e.stopPropagation();if(e.shiftKey)paramsEl.scrollLeft+=e.deltaY;else paramsEl.scrollTop+=e.deltaY;});}
  div.querySelectorAll('.port-dot,.port-name').forEach(el=>{
    const slot=el.closest('.port-slot');if(!slot)return;
    const dot=slot.querySelector('.port-dot[data-port]');if(!dot)return;
    el.addEventListener('mousedown',e=>{e.stopPropagation();e.preventDefault();startConnDrag(inst.id,dot.dataset.port,e);});
  });
  div.querySelectorAll('.group-header').forEach(hdr=>{
    hdr.addEventListener('mousedown',e=>{
      let gn=hdr.dataset.group;
      if(!gn&&hdr.dataset.gidx!==undefined){gn=inst.portGroups[hdr.dataset.gidx]?.name;}
      if(!gn)return; // clk/rst section headers: no bus drag
      e.stopPropagation();e.preventDefault();
      const gidx=hdr.dataset.gidx;
      const g=gidx!==undefined?inst.portGroups[gidx]:inst.portGroups.find(x=>x.name===gn);
      if(g&&g._collapsed&&g.portNames.length>0){g._collapsed=false;renderAllInstances();}
      startBusDrag(inst.id,gn,e);
    });
    hdr.addEventListener('click',e=>{
      const gn=hdr.dataset.group;
      const gidx=hdr.dataset.gidx;
      const cgn=hdr.dataset.clkGroup;
      const rgn=hdr.dataset.rstGroup;
      const sec=hdr.dataset.section;
      if(sec){ // clk/rst section: toggle collapse
        if(sec==='clk'){inst._clkCollapsed=!inst._clkCollapsed;if(inst.clockGroups)for(const g of inst.clockGroups)g._collapsed=inst._clkCollapsed;renderAllInstances();updateProps();}
        else if(sec==='rst'){inst._rstCollapsed=!inst._rstCollapsed;if(inst.resetGroups)for(const g of inst.resetGroups)g._collapsed=inst._rstCollapsed;renderAllInstances();updateProps();}
        return;
      }
      if(cgn){ // clock sub-group: toggle collapse
        const g=inst.clockGroups?.find(x=>x.name===cgn);
        if(g){if(inst._clkCollapsed)inst._clkCollapsed=false;g._collapsed=!g._collapsed;renderAllInstances();updateProps();}
        return;
      }
      if(rgn){ // reset sub-group: toggle collapse
        const g=inst.resetGroups?.find(x=>x.name===rgn);
        if(g){if(inst._rstCollapsed)inst._rstCollapsed=false;g._collapsed=!g._collapsed;renderAllInstances();updateProps();}
        return;
      }
      if(e.shiftKey){
        if(window._pendingBus&&window._pendingBus.instId!==inst.id){
          autoConnectGroup(window._pendingBus.instId,window._pendingBus.groupName,inst.id,gn,true);
          window._pendingBus=null;renderAllInstances();renderAllConnectionsRaf();updateProps();
        }else{window._pendingBus={instId:inst.id,groupName:gn};toast('Bus: Shift+click another group header','info',3000);}
      }else{
        const g=gidx!==undefined?inst.portGroups[gidx]:inst.portGroups.find(x=>x.name===gn);
        if(g){
          // Don't allow collapsing if this group has active waypoints
          const hasWP=document.querySelectorAll('.waypoint-dot').length>0&&
            [...document.querySelectorAll('.waypoint-dot')].some(d=>d._busSrc===inst.id&&d._busGrp===gn);
          if(!hasWP||g._collapsed){g._collapsed=!g._collapsed;renderAllInstances();updateProps();}
          else{toast('Cannot collapse: active bus waypoints exist','info',2000);}
        }
      }
    });
  });
}
function getProtoIcon(g){
  if(!g)return ['🔖','heuristic'];
  if(g._userCreated)return ['📝','custom'];
  if(!g.protocol)return ['🔖','heuristic'];
  if(grouper._customKeys.includes(g.protocol))return ['✏️','custom'];
  return ['🔗','protocol'];
}
function _portCssDir(dir){
  return dir==='output'?'out':dir==='input'?'in':dir==='interface'?'inout':'inout';
}
function getInstHue(instId){
  const WARM=[25,35,45,55,30,40,50,28,38,48,58,32,42,52,36,46,56];
  let h=0;for(let i=0;i<instId.length;i++)h=(h*31+instId.charCodeAt(i))&0xFFFF;
  return WARM[h%WARM.length];
}
function _getOuterCollapsedWrapper(instId){
  if(typeof wrappers==='undefined'||!wrappers.length)return null;
  let outer=null;
  const depth=w=>{let d=0,p=w.parent;const seen=new Set();while(p&&!seen.has(p)){seen.add(p);d++;const pw=wrappers.find(x=>x.id===p);if(!pw)break;p=pw.parent;}return d;};
  for(const w of wrappers){
    if(w.collapsed&&w.instances.has(instId)){
      if(!outer||depth(w)<depth(outer))outer=w;
    }
  }
  return outer;
}
function renderAllInstances(){
  const ex={};instancesLayer.querySelectorAll('.instance').forEach(d=>{ex[d.dataset.instId]=d;});
  selectedOverlay.querySelectorAll('.instance').forEach(d=>{ex[d.dataset.instId]=d;});
  for(const [id,inst] of Object.entries(instances)){
    if(_getOuterCollapsedWrapper(id))continue; // Hidden inside collapsed black-box wrapper
    let dom=ex[id];
    if(dom){dom.style.left=inst.x+'px';dom.style.top=inst.y+'px';renderInstanceDOM(dom,inst);delete ex[id];}
    else createInstanceDOM(inst);
  }
  for(const id of Object.keys(ex))ex[id].remove();
  resizeCanvasExtent();
  const all=document.querySelectorAll('.instance');all.forEach(d=>d.classList.remove('selected','multi-selected'));
  if(selectedId){const d=document.getElementById('inst-'+selectedId);if(d)d.classList.add('selected');}
  liftSelectedInstance(selectedId);
  
  for(const mid of multiSelected){const d=document.getElementById('inst-'+mid);if(d)d.classList.add('multi-selected');}
  // Force reflow before updating waypoint lines
  instancesLayer.offsetHeight;
  for(const wp of waypoints){
    if(wp.updateLine)wp.updateLine();
    // Also force re-append the line to SVG (it may have been removed by renderAllConnections)
    if(wp.lineElem&&!wp.lineElem.parentNode){
      const sel=getSelectedIds();
      (sel.has(wp.srcInstId)?selConnSvg:connSvg).appendChild(wp.lineElem);
    }
  }
  renderWrappers();
  renderAllConnectionsRaf();
  if(selectedId)updateProps();
}
function _showGroupBusProps(label,si,sg,di,dg,conns){
    document.getElementById('props-header').textContent='🖇️ Group Connection Properties';
    selectedConnId=null;selectedWrapper=null;selectedId=null;multiSelected.clear();
    document.querySelectorAll('.instance').forEach(d=>d.classList.remove('selected','multi-selected'));
    // Put more-output side as source
    const sGrp=instances[si]?.portGroups.find(g=>g.name===sg),dGrp=instances[di]?.portGroups.find(g=>g.name===dg);
    let sOut=0,dOut=0;
    if(sGrp)for(const n of sGrp.portNames){const p=instances[si]?.getPort(n);if(p?.direction==='output')sOut++;}
    if(dGrp)for(const n of dGrp.portNames){const p=instances[di]?.getPort(n);if(p?.direction==='output')dOut++;}
    if(dOut>sOut){[si,sg,di,dg]=[di,dg,si,sg];[sOut,dOut]=[dOut,sOut];}
    const bEl=document.getElementById('props-body');
    const sInst=instances[si],dInst=instances[di];
    bEl._gpCtx={si,sg,di,dg,conns,_pendingDels:new Set(),_pendingAdds:[],_pendingDelAdds:new Set(),_checked:new Set()};
    const sn=escHtml(sInst?.instanceName||'?'),dn=escHtml(dInst?.instanceName||'?');
    let h=`<label>${escHtml(label)} <span class="gp-count-badge" style="font-weight:400;font-size:10px;color:var(--text)">${conns.length} wire(s)</span></label>
      <div style="font-size:10px;margin:2px 0 4px">📦 ${sn}.${escHtml(sg)} ⇄ ${dn}.${escHtml(dg)}</div>
      <div style="display:flex;gap:4px;margin-bottom:6px">
        <button style="flex:1;font-size:10px;background:var(--bg2);color:var(--text);border:1px solid var(--border);border-radius:3px;cursor:pointer;padding:3px 6px" onmouseover="this.style.background='var(--hv)'" onmouseout="this.style.background='var(--bg2)'" onclick="selectInstance('${si}');centerOnInstance('${si}')">🛫 Source</button>
        <button style="flex:1;font-size:10px;background:var(--bg2);color:var(--text);border:1px solid var(--border);border-radius:3px;cursor:pointer;padding:3px 6px" onmouseover="this.style.background='var(--hv)'" onmouseout="this.style.background='var(--bg2)'" onclick="selectInstance('${di}');centerOnInstance('${di}')">🛬 Destination</button>
      </div>
      <label>Connected Now</label>
      <div style="display:flex;gap:4px">
        <input class="gp-filter" placeholder="Connection filter..." style="flex:1;box-sizing:border-box;font-size:10px;padding:4px 6px;border:1px solid var(--border);border-radius:3px;background:var(--bg);color:var(--text);outline:none">
        <select class="gp-filter-mode" style="width:56px;font-size:10px;padding:2px 0;background:var(--bg2);color:var(--text);border:1px solid var(--border);border-radius:3px">
          <option value="all">src/dst</option><option value="src">src</option><option value="dst">dst</option>
        </select>
        <button class="gp-btn-all" style="font-size:9px;padding:3px 6px;border:1px solid var(--border);border-radius:3px;background:var(--bg2);color:var(--text);cursor:pointer;white-space:nowrap">All</button>
        <button class="gp-btn-none" style="font-size:9px;padding:3px 6px;border:1px solid var(--border);border-radius:3px;background:var(--bg2);color:var(--text);cursor:pointer;white-space:nowrap">None</button>
      </div>
      <div class="gp-filter-info" style="font-size:9px;color:var(--text);margin:4px 0"></div>
      <div class="gp-conn-list" style="max-height:140px;overflow-y:auto;font-size:10px"></div>
      <div class="gp-sel-info" style="font-size:9px;color:var(--accent);margin:4px 0;display:none">0 checked</div>
      <div style="display:flex;gap:4px;margin-bottom:4px">
        <button class="gp-btn-rec-checked" style="flex:1;font-size:10px;padding:3px 6px;border:1px solid var(--success);border-radius:3px;background:var(--bg2);color:var(--success);cursor:pointer" onmouseover="this.style.background='var(--hv)'" onmouseout="this.style.background='var(--bg2)'">↩ Recover Connection</button>
        <button class="gp-btn-del-checked" style="flex:1;font-size:10px;padding:3px 6px;border:1px solid var(--danger);border-radius:3px;background:var(--bg2);color:var(--danger);cursor:pointer" onmouseover="this.style.background='var(--hv)'" onmouseout="this.style.background='var(--bg2)'">🗑 Delete Connection</button>
      </div>
      <div class="gp-pending-info" style="font-size:9px;color:var(--warning);margin-bottom:4px;display:none">⚠ pending changes — click Apply to commit</div>
      <label style="margin-top:4px">Candidate Connections</label>
      <div style="margin-bottom:4px">
        <div style="display:flex;gap:4px;margin-bottom:4px">
          <input class="gp-ac-pattern" placeholder="Src port,Dst port filter..." style="flex:1;box-sizing:border-box;font-size:10px;padding:4px 6px;border:1px solid var(--border);border-radius:3px;background:var(--bg);color:var(--text);outline:none">
          <button class="gp-ac-btn-all" style="font-size:9px;padding:3px 6px;border:1px solid var(--border);border-radius:3px;background:var(--bg2);color:var(--text);cursor:pointer;white-space:nowrap">All</button>
          <button class="gp-ac-btn-none" style="font-size:9px;padding:3px 6px;border:1px solid var(--border);border-radius:3px;background:var(--bg2);color:var(--text);cursor:pointer;white-space:nowrap">None</button>
        </div>
        <div class="gp-ac-list" style="max-height:120px;overflow-y:auto;font-size:10px;margin-bottom:4px"></div>
        <div class="gp-ac-actions" style="gap:4px;margin-bottom:4px">
          <button class="gp-ac-btn-add" style="flex:1;font-size:10px;padding:4px 6px;border:none;border-radius:3px;background:var(--success);color:#fff;cursor:pointer">➕ Add Connection</button>
        </div>
      </div>
      <div class="gp-unconn" style="font-size:10px;border-top:1px solid var(--border);padding-top:4px;margin-top:2px"></div>
      <div style="display:flex;gap:4px;margin-top:4px">
        <button class="gp-btn-apply" style="flex:1;font-size:10px;padding:4px;border:none;border-radius:3px;background:var(--accent);color:#fff;cursor:pointer">✅ Apply</button>
      </div>`;
    bEl.innerHTML=h;
    bEl.querySelector('.gp-filter')?.addEventListener('input',_gpFilterConns);
    bEl.querySelector('.gp-filter-mode')?.addEventListener('change',_gpFilterConns);
    bEl.querySelector('.gp-btn-all')?.addEventListener('click',()=>{const c=bEl._gpCtx;if(!c)return;for(const x of c.conns)c._checked.add(x.id);for(const a of (c._pendingAdds||[]))c._checked.add(a.id);_gpFilterConns();});
    bEl.querySelector('.gp-btn-none')?.addEventListener('click',()=>{const c=bEl._gpCtx;if(c)c._checked.clear();_gpFilterConns();});
    bEl.querySelector('.gp-btn-rec-checked')?.addEventListener('click',_gpRecoverChecked);
    bEl.querySelector('.gp-btn-del-checked')?.addEventListener('click',_gpDelChecked);
    bEl.querySelector('.gp-btn-apply')?.addEventListener('click',_gpApply);
    bEl.querySelector('.gp-ac-pattern')?.addEventListener('input',_gpAutoMatch);
    bEl.querySelector('.gp-ac-btn-all')?.addEventListener('click',()=>{const c=bEl._gpCtx;if(!c||!c._acCands)return;for(const x of c._acCands)c._acChecked.add(x.id);_gpRenderAC(bEl);});
    bEl.querySelector('.gp-ac-btn-none')?.addEventListener('click',()=>{const c=bEl._gpCtx;if(c&&c._acChecked)c._acChecked.clear();_gpRenderAC(bEl);});
    bEl.querySelector('.gp-ac-btn-add')?.addEventListener('click',_gpAddChecked);
    bEl.querySelector('.gp-conn-list')?.addEventListener('click',e=>{
      const cb=e.target.closest('[data-cb-cid]');
      if(cb){_gpToggleCheck(cb.getAttribute('data-cb-cid'));return;}
      const cbAdd=e.target.closest('[data-cb-add]');
      if(cbAdd){_gpToggleCheck(cbAdd.getAttribute('data-cb-add'));return;}
      const delBtn=e.target.closest('[data-del-cid]');
      if(delBtn){_gpToggleDel(delBtn.getAttribute('data-del-cid'));return;}
      const paDel=e.target.closest('[data-pa-del]');
      if(paDel){_gpTogglePaDel(paDel.getAttribute('data-pa-del'));return;}
      const rmAdd=e.target.closest('[data-rm-add]');
      if(rmAdd){const c=bEl._gpCtx;c._pendingAdds=c._pendingAdds.filter(x=>x.id!==rmAdd.getAttribute('data-rm-add'));_gpFilterConns();}
    });
    _gpFilterConns();
    _gpAutoMatch();
  }
function _gpFilterConns(){
    const bEl=document.getElementById('props-body');if(!bEl._gpCtx)return;
    const ctx=bEl._gpCtx;const input=bEl.querySelector('.gp-filter');
    const list=bEl.querySelector('.gp-conn-list');const info=bEl.querySelector('.gp-filter-info');
    const pendingEl=bEl.querySelector('.gp-pending-info');const selEl=bEl.querySelector('.gp-sel-info');
    if(!list||!info)return;
    const filter=input?.value||'';let re=null;
    if(filter)try{re=new RegExp(filter,'i')}catch(e){info.textContent='⚠ invalid regex';list.innerHTML='';return}
    const mode=bEl.querySelector('.gp-filter-mode')?.value||'all';
    const test=(lP,rP)=>{if(!re)return true;if(mode==='src')return re.test(lP);if(mode==='dst')return re.test(rP);return re.test(lP)||re.test(rP);};
    const pendingSet=ctx._pendingDels||new Set();const checked=ctx._checked||new Set();
    let n=0,checkedN=0;
    let html='';
    for(const c of ctx.conns){
      const fromSrc=c.srcInst===ctx.si;
      const lPort=fromSrc?c.srcPort:c.dstPort,rPort=fromSrc?c.dstPort:c.srcPort;
      if(!test(lPort,rPort))continue;
      const isDel=pendingSet.has(c.id);const isChk=checked.has(c.id);
      const sp=instances[c.srcInst]?.getPort(c.srcPort),dp=instances[c.dstInst]?.getPort(c.dstPort);
      const lDir=fromSrc?(sp?.direction||''):(dp?.direction||''),rDir=fromSrc?(dp?.direction||''):(sp?.direction||'');
      const lSlice=fromSrc?c.srcSlice:c.dstSlice,rSlice=fromSrc?c.dstSlice:c.srcSlice;
      const invBadge=c.invert?' <b style="color:var(--warning)">~</b>':'';
      html+=`<div style="padding:2px 4px;border-bottom:1px solid var(--border);display:flex;align-items:center;gap:4px;${isDel?'opacity:.35;text-decoration:line-through':''}">
        <input type="checkbox" data-cb-cid="${c.id}" ${isChk?'checked':''} style="flex:none;margin:0;cursor:pointer">
        <span style="width:5px;height:5px;border-radius:50%;flex:none;background:var(--port-${_portCssDir(lDir)})"></span>
        <span style="color:var(--text);flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:10px">${escHtml(lPort)}${lSlice?`<span style="color:var(--accent2)">${escHtml(lSlice)}</span>`:''}</span>
        <span style="color:var(--accent);font-size:11px;flex:none">${['inout','interface'].includes(lDir)||['inout','interface'].includes(rDir)?'⇄':(fromSrc?'⮞':'⮜')}${invBadge}</span>
        <span style="color:var(--text);flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:right;font-size:10px">${escHtml(rPort)}${rSlice?`<span style="color:var(--accent2)">${escHtml(rSlice)}</span>`:''}</span>
        <span style="width:5px;height:5px;border-radius:50%;flex:none;background:var(--port-${_portCssDir(rDir)})"></span>
        <button data-del-cid="${c.id}" style="flex:none;font-size:9px;padding:0 4px;border:none;background:transparent;color:${isDel?'var(--success)':'var(--danger)'};cursor:pointer" title="${isDel?'Recover':'Delete'}">${isDel?'↩':'×'}</button>
      </div>`;
      n++;if(isChk&&!isDel)checkedN++;
    }
    // Pending adds — same style but green tint
    const paCanceled=ctx._pendingDelAdds||new Set();
    for(const a of (ctx._pendingAdds||[])){
      const sp=instances[a.srcInst]?.getPort(a.srcPort),dp=instances[a.dstInst]?.getPort(a.dstPort);
      const sDir=sp?.direction||'',dDir=dp?.direction||'';
      const lPort=a.srcPort,rPort=a.dstPort;
      if(!test(lPort,rPort))continue;
      const arrow=['inout','interface'].includes(sDir)||['inout','interface'].includes(dDir)?'⇄':((sDir==='output'&&dDir==='input')?'⮞':'⮜');
      const isPaDel=paCanceled.has(a.id);const isPaChk=checked.has(a.id);
      html+=`<div style="padding:2px 4px;border-bottom:1px solid var(--border);display:flex;align-items:center;gap:4px;background:${isPaDel?'rgba(0,200,83,.06)':'rgba(0,200,83,.14)'};${isPaDel?'opacity:.35;text-decoration:line-through':''}">
        <input type="checkbox" data-cb-add="${a.id}" ${isPaChk?'checked':''} style="flex:none;margin:0;cursor:pointer">
        <span style="width:5px;height:5px;border-radius:50%;flex:none;background:var(--port-${_portCssDir(sDir)})"></span>
        <span style="color:${isPaDel?'var(--text)':'var(--success)'};flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:10px">${escHtml(lPort)}</span>
        <span style="color:var(--accent);font-size:11px;flex:none">${arrow}</span>
        <span style="color:${isPaDel?'var(--text)':'var(--success)'};flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:right;font-size:10px">${escHtml(rPort)}</span>
        <span style="width:5px;height:5px;border-radius:50%;flex:none;background:var(--port-${_portCssDir(dDir)})"></span>
        <button data-pa-del="${a.id}" style="flex:none;font-size:9px;padding:0 4px;border:none;background:transparent;color:${isPaDel?'var(--success)':'var(--danger)'};cursor:pointer" title="${isPaDel?'Recover':'Cancel'}">${isPaDel?'↩':'×'}</button>
      </div>`;
      n++;
    }
    const totalPending=pendingSet.size+(ctx._pendingAdds||[]).length;
    list.innerHTML=html||`<div style="padding:4px;font-size:10px;color:var(--text)">no matches</div>`;
    const badge=bEl.querySelector('.gp-count-badge');if(badge)badge.textContent=n;
    info.textContent=filter?`${n} / ${ctx.conns.length} wires`:n===ctx.conns.length?'':`${n} of ${ctx.conns.length}`;
    if(pendingEl)pendingEl.style.display=totalPending>0?'block':'none';
    if(selEl){selEl.style.display=checkedN>0?'block':'none';selEl.textContent=`${checkedN} checked`;}
    // Unconnected ports
    _gpRenderUnconn();
  }
function _gpRenderUnconn(){
    const bEl=document.getElementById('props-body');if(!bEl._gpCtx)return;
    const ctx=bEl._gpCtx;const unconn=bEl.querySelector('.gp-unconn');if(!unconn)return;
    const sInst=instances[ctx.si],dInst=instances[ctx.di];
    if(!sInst||!dInst)return;
    const sGrp=sInst.portGroups.find(g=>g.name===ctx.sg),dGrp=dInst.portGroups.find(g=>g.name===ctx.dg);
    if(!sGrp||!dGrp)return;
    const pendingSet=ctx._pendingDels||new Set();const paDels=ctx._pendingDelAdds||new Set();
    const connSrc=new Set(),connDst=new Set();
    for(const c of ctx.conns){
      if(pendingSet.has(c.id))continue;
      if(c.srcInst===ctx.si){connSrc.add(c.srcPort);connDst.add(c.dstPort);}
      else{connSrc.add(c.dstPort);connDst.add(c.srcPort);}
    }
    for(const a of (ctx._pendingAdds||[])){
      if(paDels.has(a.id))continue;
      if(a.srcInst===ctx.si){connSrc.add(a.srcPort);connDst.add(a.dstPort);}
      else{connSrc.add(a.dstPort);connDst.add(a.srcPort);}
    }
    const sUn=sGrp.portNames.filter(n=>!connSrc.has(n)).sort();
    const dUn=dGrp.portNames.filter(n=>!connDst.has(n)).sort();
    const selS=ctx._unConnSel||null,selD=ctx._unConnSelD||null;
    let uh=`<label style="margin-top:4px">Ports Remain to Connect</label>
      <div class="group-card open" style="margin-top:2px">
      <div class="group-header" style="cursor:default">
        <span class="group-name" style="font-size:10px">🧶 Unconnected Ports</span>
        <span style="font-size:9px;color:#666;margin-left:auto">${sUn.length} src / ${dUn.length} dst</span>
      </div>
      <div class="group-body">`;
    if(sUn.length>0||dUn.length>0){
      uh+=`<div style="display:flex;max-height:100px;overflow-y:auto;font-size:9px">
        <div style="flex:1;border-right:1px solid var(--border)">${sUn.map(n=>{const p=sInst.getPort(n);const d=p?.direction==='output'?'out':p?.direction==='input'?'in':(p?.direction||'inout');const isSel=n===selS;return `<div data-uc-src="${escHtml(n)}" style="padding:2px 6px;display:flex;align-items:center;gap:4px;cursor:pointer;${isSel?'background:var(--accent);color:#fff;border-radius:3px':''}"><span style="width:5px;height:5px;border-radius:50%;flex:none;background:var(--port-${d})"></span><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escHtml(n)}</span></div>`;}).join('')||'<div style="padding:4px 6px;color:var(--success)">✓</div>'}</div>
        <div style="flex:1">${dUn.map(n=>{const p=dInst.getPort(n);const d=p?.direction==='output'?'out':p?.direction==='input'?'in':(p?.direction||'inout');const isSel=n===selD;return `<div data-uc-dst="${escHtml(n)}" style="padding:2px 6px;display:flex;align-items:center;gap:4px;justify-content:flex-end;cursor:pointer;${isSel?'background:var(--accent);color:#fff;border-radius:3px':''}"><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escHtml(n)}</span><span style="width:5px;height:5px;border-radius:50%;flex:none;background:var(--port-${d})"></span></div>`;}).join('')||'<div style="padding:4px 6px;color:var(--success);text-align:right">✓</div>'}</div>
      </div>`;
    }else{
      uh+=`<div style="padding:6px 8px;font-size:9px;color:var(--success);text-align:center">all ports connected ✓</div>`;
    }
    uh+=`</div></div>`;
    unconn.innerHTML=uh;
    // Click handlers for selection
    unconn.querySelectorAll('[data-uc-src]').forEach(el=>{
      el.addEventListener('click',()=>{
        const n=el.getAttribute('data-uc-src');
        ctx._unConnSel=ctx._unConnSel===n?null:n;
        _updatePatternFromSel();
        _gpRenderUnconn();
      });
    });
    unconn.querySelectorAll('[data-uc-dst]').forEach(el=>{
      el.addEventListener('click',()=>{
        const n=el.getAttribute('data-uc-dst');
        ctx._unConnSelD=ctx._unConnSelD===n?null:n;
        _updatePatternFromSel();
        _gpRenderUnconn();
      });
    });
    function _updatePatternFromSel(){
      const s=ctx._unConnSel||'',d=ctx._unConnSelD||'';
      let v='';
      if(s&&d)v=s+','+d;
      else if(s)v=s+',';
      else if(d)v=','+d;
      const inp=bEl.querySelector('.gp-ac-pattern');if(inp)inp.value=v;
      _gpAutoMatch();
    }
  }
function _gpToggleCheck(cid){
    const bEl=document.getElementById('props-body');if(!bEl._gpCtx)return;
    const ctx=bEl._gpCtx;
    if(ctx._checked.has(cid))ctx._checked.delete(cid);else ctx._checked.add(cid);
    _gpFilterConns();
  }
function _gpToggleDel(cid){
    const bEl=document.getElementById('props-body');if(!bEl._gpCtx)return;
    const ctx=bEl._gpCtx;
    if(ctx._pendingDels.has(cid))ctx._pendingDels.delete(cid);else ctx._pendingDels.add(cid);
    _gpFilterConns();
  }
function _gpTogglePaDel(aid){
    const bEl=document.getElementById('props-body');if(!bEl._gpCtx)return;
    const ctx=bEl._gpCtx;const pas=ctx._pendingDelAdds||new Set();
    if(pas.has(aid))pas.delete(aid);else pas.add(aid);
    _gpFilterConns();
  }
function _gpDelChecked(){
    const bEl=document.getElementById('props-body');if(!bEl._gpCtx)return;
    const ctx=bEl._gpCtx;const checked=ctx._checked||new Set();
    const connSet=new Set(ctx.conns.map(c=>c.id));
    let n=0;
    for(const cid of checked){
      if(connSet.has(cid)){
        // Regular connection
        if(!ctx._pendingDels.has(cid)){ctx._pendingDels.add(cid);n++;}
      }else{
        // Pending add (ID starts _pa_)
        if(!ctx._pendingDelAdds.has(cid)){ctx._pendingDelAdds.add(cid);n++;}
      }
    }
    if(n===0){toast('No new items to delete','info');return}
    checked.clear();
    _gpFilterConns();
  }
function _gpRecoverChecked(){
    const bEl=document.getElementById('props-body');if(!bEl._gpCtx)return;
    const ctx=bEl._gpCtx;const checked=ctx._checked||new Set();let n=0;
    for(const cid of checked){
      if(ctx._pendingDels.has(cid)){ctx._pendingDels.delete(cid);n++;}
      if(ctx._pendingDelAdds.has(cid)){ctx._pendingDelAdds.delete(cid);n++;}
    }
    if(n===0){toast('No pending-delete items checked','info');return}
    checked.clear();
    _gpFilterConns();
  }
function _gpApply(){
    const bEl=document.getElementById('props-body');if(!bEl._gpCtx)return;
    const ctx=bEl._gpCtx;
    const dels=ctx._pendingDels||new Set(),adds=ctx._pendingAdds||[];
    const paDels=ctx._pendingDelAdds||new Set();
    if(dels.size===0&&adds.length===0){toast('No pending changes','info');return}
    saveSnapshot();
    for(const cid of dels){
      const delC=connections.find(c=>c.id===cid);
      connections=connections.filter(c=>c.id!==cid);
      if(delC?.dstSlice&&typeof _cleanupOrphanConstSlices==='function')_cleanupOrphanConstSlices(delC.dstInst,delC.dstPort);
    }
    let na=0;
    for(const a of adds){
      if(paDels.has(a.id))continue;
      addConnection(a.srcInst,a.srcPort,a.dstInst,a.dstPort,{skipSnapshot:true});
      na++;
    }
    refreshConnectionWarnings();
    renderAllInstances();renderAllConnectionsRaf();updateProps();
    toast(`Applied: -${dels.size} +${na}`, 'success');
    const sPorts=new Set(instances[ctx.si]?.portGroups.find(g=>g.name===ctx.sg)?.portNames||[]);
    const dPorts=new Set(instances[ctx.di]?.portGroups.find(g=>g.name===ctx.dg)?.portNames||[]);
    const remaining=connections.filter(c=>
      (c.srcInst===ctx.si&&c.dstInst===ctx.di&&sPorts.has(c.srcPort)&&dPorts.has(c.dstPort))||
      (c.srcInst===ctx.di&&c.dstInst===ctx.si&&dPorts.has(c.srcPort)&&sPorts.has(c.dstPort)));
    _showGroupBusProps('Group Connection',ctx.si,ctx.sg,ctx.di,ctx.dg,remaining);
  }
function _gpAutoMatch(){
    const bEl=document.getElementById('props-body');if(!bEl._gpCtx)return;
    const ctx=bEl._gpCtx;
    const pat=bEl.querySelector('.gp-ac-pattern')?.value||'';
    let prx;try{prx=new RegExp(pat,'i')}catch(e){toast('Invalid regex','error');return}
    const sInst=instances[ctx.si],dInst=instances[ctx.di];
    if(!sInst||!dInst)return;
    const sGrp=sInst.portGroups.find(g=>g.name===ctx.sg),dGrp=dInst.portGroups.find(g=>g.name===ctx.dg);
    if(!sGrp||!dGrp)return;
    // Exclude pairs already active (non-pending-delete)
    const activeSet=new Set();const pendingDels=_gpPendingSet();
    for(const c of ctx.conns){if(!pendingDels.has(c.id)){activeSet.add(c.srcPort+'|'+c.dstPort);activeSet.add(c.dstPort+'|'+c.srcPort);}}
    for(const a of (ctx._pendingAdds||[])){activeSet.add(a.srcPort+'|'+a.dstPort);activeSet.add(a.dstPort+'|'+a.srcPort);}
    const cands=[];
    for(const sn of sGrp.portNames){
      const sp=sInst.getPort(sn);if(!sp)continue;
      for(const dn of dGrp.portNames){
        const dp=dInst.getPort(dn);if(!dp)continue;
        if(!prx.test(sn+','+dn))continue;
        if(activeSet.has(sn+'|'+dn))continue;
        // Also skip if already pending-delete (handled by recovery below)
        if(_pairInPendingDel(sn,dn,ctx))continue;
        if(sp.direction==='output'&&dp.direction==='output')continue;
        if(sp.direction==='input'&&dp.direction==='input')continue;
        cands.push({id:'ac_'+sn+'|'+dn,sn,dn,srcDir:sp.direction,dstDir:dp.direction});
      }
    }
    // Also include pending-delete pairs that match the regex (for recovery)
    for(const c of ctx.conns){
      if(!pendingDels.has(c.id))continue;
      // Match both directions
      if(!prx.test(c.srcPort+','+c.dstPort)&&!prx.test(c.dstPort+','+c.srcPort))continue;
      let sn,dn,sp,dp;
      if(sGrp.portNames.includes(c.srcPort)&&dGrp.portNames.includes(c.dstPort)){sn=c.srcPort;dn=c.dstPort;sp=sInst.getPort(sn);dp=dInst.getPort(dn);}
      else if(sGrp.portNames.includes(c.dstPort)&&dGrp.portNames.includes(c.srcPort)){sn=c.dstPort;dn=c.srcPort;sp=sInst.getPort(sn);dp=dInst.getPort(dn);}
      else continue;
      if(!sp||!dp)continue;
      if(sp.direction==='output'&&dp.direction==='output')continue;
      if(sp.direction==='input'&&dp.direction==='input')continue;
      cands.push({id:'ac_recover_'+c.id,sn:c.srcPort,dn:c.dstPort,srcDir:sp.direction,dstDir:dp.direction,_recover:c.id});
    }
    ctx._acCands=cands;ctx._acChecked=new Set();
    if(cands.length===1)ctx._acChecked.add(cands[0].id);
    _gpRenderAC(bEl);
    if(cands.length===0)toast('No compatible pairs found','info');
  }
function _gpPendingSet(){
    const bEl=document.getElementById('props-body');
    return bEl?._gpCtx?._pendingDels||new Set();
  }
function _pairInPendingDel(sn,dn,ctx){
    const pd=ctx._pendingDels||new Set();
    for(const c of ctx.conns){
      if(pd.has(c.id)&&((c.srcPort===sn&&c.dstPort===dn)||(c.srcPort===dn&&c.dstPort===sn)))return true;
    }
    return false;
  }
function _gpRenderAC(bEl){
    const ctx=bEl._gpCtx;if(!ctx)return;
    const cands=ctx._acCands||[],checked=ctx._acChecked||new Set();
    const list=bEl.querySelector('.gp-ac-list');if(!list)return;
    let h='',n=0;
    for(const c of cands){
      h+=`<div style="padding:2px 4px;border-bottom:1px solid var(--border);display:flex;align-items:center;gap:4px;font-size:10px">
        <input type="checkbox" data-ac-id="${c.id}" ${checked.has(c.id)?'checked':''} style="flex:none;margin:0;cursor:pointer">
        <span style="width:5px;height:5px;border-radius:50%;flex:none;background:var(--port-${_portCssDir(c.srcDir)})"></span>
        <span style="color:var(--text);flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escHtml(c.sn)}</span>
        <span style="color:var(--accent);font-size:11px;flex:none">${['inout','interface'].includes(c.srcDir)||['inout','interface'].includes(c.dstDir)?'⇄':(c.srcDir==='output'&&c.dstDir==='input'?'⮞':'⮜')}</span>
        <span style="color:var(--text);flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:right">${escHtml(c.dn)}</span>
        <span style="width:5px;height:5px;border-radius:50%;flex:none;background:var(--port-${_portCssDir(c.dstDir)})"></span>
      </div>`;
      n++;
    }
    list.innerHTML=h||`<div style="padding:4px;font-size:10px;color:var(--text)">no matches</div>`;
    // Bind checkbox events
    list.querySelectorAll('input[type=checkbox]').forEach(cb=>{
      cb.addEventListener('change',()=>{
        const id=cb.getAttribute('data-ac-id');
        if(cb.checked)ctx._acChecked.add(id);else ctx._acChecked.delete(id);
      });
    });
  }
function _gpAddChecked(){
    const bEl=document.getElementById('props-body');if(!bEl._gpCtx)return;
    const ctx=bEl._gpCtx;const checked=ctx._acChecked||new Set();
    if(checked.size===0){toast('No pairs checked','info');return}
    const cands=ctx._acCands||[];
    let added=0,recovered=0;
    for(const c of cands){
      if(!checked.has(c.id))continue;
      if(c._recover){
        // Recover from pending-delete
        if(ctx._pendingDels.delete(c._recover))recovered++;
      }else{
        const aId='_pa_'+Date.now()+'_'+(added++);
        ctx._pendingAdds.push({id:aId,srcPort:c.sn,dstPort:c.dn,srcInst:ctx.si,dstInst:ctx.di});
      }
    }
    let msg=[];
    if(added>0)msg.push(`+${added} new`);if(recovered>0)msg.push(`↩${recovered} recovered`);
    toast(`Queued: ${msg.join(', ')} — click Apply`,'info');
    ctx._acCands=[];ctx._acChecked=new Set();
    _gpFilterConns();
  }
function renderAllConnections(){
  // Preserve temp lines and reusable marker definitions during active drags.
  const tempNodes=[];
  const oldDefs=[];
  for(const svg of [connSvg,selConnSvg]){
    for(const c of svg.children){
      if(c.classList&&(c.classList.contains('temp-line')||c.classList.contains('waypoint-line')))tempNodes.push(c);
      if(c.tagName?.toLowerCase()==='defs'&&c.classList.contains('marker-defs'))oldDefs.push(c);
    }
  }
  while(connSvg.firstChild)connSvg.firstChild.remove();
  while(selConnSvg.firstChild)selConnSvg.firstChild.remove();
  const hueSet=new Set();
  for(const c of connections){if(instances[c.srcInst])hueSet.add(getInstHue(c.srcInst));}
  const hueSig=[...hueSet].sort((a,b)=>a-b).join(',');
  for(const d of oldDefs){
    if(d.dataset.hueSig===hueSig)(d.dataset.target==='selected'?selConnSvg:connSvg).appendChild(d);
  }
  for(const n of tempNodes){
    // Route waypoint lines: selected instance's lines to selConnSvg
    if(n.classList.contains('waypoint-line')){
      const wp=waypoints.find(w=>w.lineElem===n);
      const sel=getSelectedIds();
      if(wp){ (sel.has(wp.srcInstId)?selConnSvg:connSvg).appendChild(n); }
      else{
        // Bus waypoint guide line — find the dot that owns it
        let owner=null;
        canvasWrap.querySelectorAll('.waypoint-dot').forEach(d=>{if(d._guideLine===n)owner=d;});
        if(owner&&sel.has(owner._busSrc))selConnSvg.appendChild(n);
        else connSvg.appendChild(n);
      }
    }else{connSvg.appendChild(n);}
  }
  const wr=canvasWrap.getBoundingClientRect();
  if(!connSvg.querySelector('defs.marker-defs')||!selConnSvg.querySelector('defs.marker-defs')){
    connSvg.querySelectorAll('defs.marker-defs').forEach(d=>d.remove());
    selConnSvg.querySelectorAll('defs.marker-defs').forEach(d=>d.remove());
    const buildDefs=target=>{
      const defs=document.createElementNS('http://www.w3.org/2000/svg','defs');
      defs.classList.add('marker-defs');defs.dataset.hueSig=hueSig;defs.dataset.target=target;
      const prefix=target==='selected'?'sel-':'';
      for(const h of hueSet){
        const mk=document.createElementNS('http://www.w3.org/2000/svg','marker');
        mk.setAttribute('id',prefix+'arrow-'+Math.round(h));
        mk.setAttribute('viewBox','0 0 8 4');mk.setAttribute('refX','8');mk.setAttribute('refY','2');
        mk.setAttribute('markerWidth','5');mk.setAttribute('markerHeight','4');
        mk.setAttribute('orient','auto');
        const ap=document.createElementNS('http://www.w3.org/2000/svg','polygon');
        ap.setAttribute('points','0,0 8,2 0,4');
        ap.setAttribute('fill',`hsl(${h},75%,40%)`);
        mk.appendChild(ap);defs.appendChild(mk);
      }
      const smk=document.createElementNS('http://www.w3.org/2000/svg','marker');
      smk.setAttribute('id',prefix+'arrow-sel');smk.setAttribute('viewBox','0 0 8 4');smk.setAttribute('refX','8');smk.setAttribute('refY','2');
      smk.setAttribute('markerWidth','5');smk.setAttribute('markerHeight','4');smk.setAttribute('orient','auto');
      const sap=document.createElementNS('http://www.w3.org/2000/svg','polygon');
      sap.setAttribute('points','0,0 8,2 0,4');sap.setAttribute('fill','var(--success)');
      smk.appendChild(sap);defs.appendChild(smk);
      return defs;
    };
    connSvg.appendChild(buildDefs('normal'));
    selConnSvg.appendChild(buildDefs('selected'));
  }
  // Helper: find which group a port belongs to (returns group or null)
  function portGroup(instId,portName){
    const inst=instances[instId];if(!inst)return null;
    for(const g of inst.portGroups){
      if(g.portNames.length<2)continue;
      if(g.portNames.includes(portName))return g;
    }
    return null;
  }
  // Separate connections: collapsed-group vs individual
  const wfMode=typeof confWireFilter!=='undefined'?confWireFilter:'all';
  const curSelIds=getSelectedIds();
  const busConns=[]; // [{srcInst,srcGrp,dstInst,dstGrp,conns:[connection...]}]
  const individualConns=[];
  const groupedConnIds=new Set();
  for(const c of connections){
    if(connDrag&&connDrag.srcInstId===c.srcInst&&connDrag.srcPortName===c.srcPort)continue;
    const sg=portGroup(c.srcInst,c.srcPort);
    const dg=portGroup(c.dstInst,c.dstPort);
    if(!_getOuterCollapsedWrapper(c.srcInst)&&!_getOuterCollapsedWrapper(c.dstInst)&&sg&&dg&&sg._collapsed&&dg._collapsed){
      // Both ends are in collapsed groups → bundle (order-agnostic key)
      groupedConnIds.add(c.id);
      const [i1,g1,i2,g2]=c.srcInst<c.dstInst?[c.srcInst,sg.name,c.dstInst,dg.name]:[c.dstInst,dg.name,c.srcInst,sg.name];
      const key=i1+'|'+g1+'|'+i2+'|'+g2;
      let found=busConns.find(b=>b.key===key);
      if(!found){
        found={key,srcInst:i1,srcGrp:g1,dstInst:i2,dstGrp:g2,conns:[]};
        busConns.push(found);
      }
      found.conns.push(c);
    }else{
      individualConns.push(c);
    }
  }
  // Also check: if source is in collapsed group but dest isn't → still show individually
  // (partial collapse: only fully collapsed both-ends get bundled)
  
  // Draw bus lines
  for(const b of busConns){
    const inSelWrap=selectedWrapper?.instances?.has(b.srcInst)||selectedWrapper?.instances?.has(b.dstInst);
    if(wfMode==='selected'&&!curSelIds.has(b.srcInst)&&!curSelIds.has(b.dstInst)&&!inSelWrap)continue;
    const si=instances[b.srcInst],di=instances[b.dstInst];if(!si||!di)continue;
    const sDom=document.getElementById('inst-'+b.srcInst),dDom=document.getElementById('inst-'+b.dstInst);
    if(!sDom||!dDom)continue;
    // Find group header elements
    const sHdr=sDom.querySelector(`.group-header[data-group="${CSS.escape(b.srcGrp)}"]`);
    const dHdr=dDom.querySelector(`.group-header[data-group="${CSS.escape(b.dstGrp)}"]`);
    if(!sHdr||!dHdr)continue;
    // Anchor bus at card edges: use the side closest to the other card
    const sr=sHdr.getBoundingClientRect(),dr=dHdr.getBoundingClientRect();
    const sCard=sDom.getBoundingClientRect(),dCard=dDom.getBoundingClientRect();
    const srcIsLeft=(sCard.left+sCard.width/2)<(dCard.left+dCard.width/2);
    const sx=srcIsLeft?sCard.right-wr.left-4:sCard.left-wr.left+4;
    const ex=srcIsLeft?dCard.left-wr.left+4:dCard.right-wr.left-4;
    const sy=sr.top+sr.height/2-wr.top,ey=dr.top+dr.height/2-wr.top;
    const offx=Math.max(30,Math.abs(ex-sx)*0.2);
    const sDir=sx<ex?1:-1,dDir=sx<ex?-1:1;
    const path=document.createElementNS('http://www.w3.org/2000/svg','path');
    path.setAttribute('d',`M${sx},${sy} C${sx+sDir*offx},${sy} ${ex+dDir*offx},${ey} ${ex},${ey}`);
    path.classList.add('bus-line');
    // Color by source instance hue (darker/thicker for bus)
    const hue=getInstHue(b.srcInst);const color=`hsl(${hue},75%,35%)`;
      path.setAttribute('stroke',color);path.style.strokeWidth='6';
    // Label with count
    path.setAttribute('data-count',b.conns.length);
    path.setAttribute('data-src',b.srcInst);
    path.setAttribute('data-dst',b.dstInst);
    const label=`${b.conns.length} wire(s): ${b.srcGrp} ↔ ${b.dstGrp}`;
    path._tooltip=`<b>Bus</b> ${escHtml(b.srcGrp)} ⇄ ${escHtml(b.dstGrp)} <span class="wt-hint">${b.conns.length} wires</span>`;
    path.addEventListener('mouseenter',e=>_showWpTooltip(e,path._tooltip));
    path.addEventListener('mouseleave',_hideWpTooltip);
    path.style.pointerEvents='none';
    // Wide invisible hit-path for easy clicking
    const busHit=document.createElementNS('http://www.w3.org/2000/svg','path');
    busHit.setAttribute('d',path.getAttribute('d'));
    busHit.classList.add('hit-path');
    busHit.addEventListener('mouseenter',e=>_showWpTooltip(e,path._tooltip));
    busHit.addEventListener('mouseleave',_hideWpTooltip);
    busHit.addEventListener('click',ev=>{
      ev.stopPropagation();
      _showGroupBusProps('Bus Connection',b.srcInst,b.srcGrp,b.dstInst,b.dstGrp,b.conns);
    });
    busHit.addEventListener('contextmenu',ev=>{
      ev.preventDefault();ev.stopPropagation();_hideWpTooltip();
      saveSnapshot();
        for(const bc of b.conns){connections=connections.filter(c=>c.id!==bc.id);if(bc.dstSlice&&typeof _cleanupOrphanConstSlices==='function')_cleanupOrphanConstSlices(bc.dstInst,bc.dstPort);}
        refreshConnectionWarnings();
        renderAllInstances();renderAllConnectionsRaf();updateProps();_hideWpTooltip();
        toast(`Deleted ${b.conns.length} connections`,'info');
    });
    const bSel=getSelectedIds();
    if(bSel.has(b.srcInst)||bSel.has(b.dstInst)){
      path.style.opacity='0.85';
      selConnSvg.appendChild(busHit);
      selConnSvg.appendChild(path);
    }else{
      connSvg.appendChild(busHit);
      connSvg.appendChild(path);
    }
  }
  // Draw dashed group-to-group lines when groups are NOT collapsed
  const groupPairs=new Map(); // key → {srcInst,srcGrp,dstInst,dstGrp,conns:[]}
  for(const c of individualConns){
    const sg=portGroup(c.srcInst,c.srcPort),dg=portGroup(c.dstInst,c.dstPort);
    if(sg&&dg&&!sg._collapsed&&!dg._collapsed){
      const [i1,g1,i2,g2]=c.srcInst<c.dstInst?[c.srcInst,sg.name,c.dstInst,dg.name]:[c.dstInst,dg.name,c.srcInst,sg.name];
    const key=i1+'|'+g1+'|'+i2+'|'+g2;
      let found=groupPairs.get(key);
      if(!found){
        found={key,srcInst:i1,srcGrp:g1,dstInst:i2,dstGrp:g2,conns:[]};
        groupPairs.set(key,found);
      }
      found.conns.push(c);
    }
  }
  for(const gp of groupPairs.values()){
    const inSelWrap=selectedWrapper?.instances?.has(gp.srcInst)||selectedWrapper?.instances?.has(gp.dstInst);
    if(wfMode==='selected'&&!curSelIds.has(gp.srcInst)&&!curSelIds.has(gp.dstInst)&&!inSelWrap)continue;
    const si=instances[gp.srcInst],di=instances[gp.dstInst];if(!si||!di)continue;
    const sDom=document.getElementById('inst-'+gp.srcInst),dDom=document.getElementById('inst-'+gp.dstInst);
    if(!sDom||!dDom)continue;
    const sHdr=sDom.querySelector(`.group-header[data-group="${CSS.escape(gp.srcGrp)}"]`);
    const dHdr=dDom.querySelector(`.group-header[data-group="${CSS.escape(gp.dstGrp)}"]`);
    if(!sHdr||!dHdr)continue;
    const wr=canvasWrap.getBoundingClientRect();
    const sr=sHdr.getBoundingClientRect(),dr=dHdr.getBoundingClientRect();
    const sCard=sDom.getBoundingClientRect(),dCard=dDom.getBoundingClientRect();
    const srcIsLeft=(sCard.left+sCard.width/2)<(dCard.left+dCard.width/2);
    const sx=srcIsLeft?sCard.right-wr.left-4:sCard.left-wr.left+4;
    const ex=srcIsLeft?dCard.left-wr.left+4:dCard.right-wr.left-4;
    const sy=sr.top+sr.height/2-wr.top,ey=dr.top+dr.height/2-wr.top;
    const offx=Math.max(30,Math.abs(ex-sx)*0.2);
    const sDir=sx<ex?1:-1,dDir=sx<ex?-1:1;
    const path=document.createElementNS('http://www.w3.org/2000/svg','path');
    path.setAttribute('d',`M${sx},${sy} C${sx+sDir*offx},${sy} ${ex+dDir*offx},${ey} ${ex},${ey}`);
    path.classList.add('bus-line');
    const hue=getInstHue(gp.srcInst);const color=`hsl(${hue},60%,50%)`;
    path.setAttribute('stroke',color);path.style.strokeWidth='2';
    path.setAttribute('stroke-dasharray','4 4');
    path.setAttribute('opacity','0.5');
    path.setAttribute('data-src',gp.srcInst);path.setAttribute('data-dst',gp.dstInst);
    const label=`${gp.conns.length} wire(s): ${gp.srcGrp} ↔ ${gp.dstGrp}`;
    path._tooltip=`<b>Group</b> ${escHtml(gp.srcGrp)} ⇄ ${escHtml(gp.dstGrp)} <span class="wt-hint">${gp.conns.length} wires</span>`;
    path.addEventListener('mouseenter',e=>_showWpTooltip(e,path._tooltip));
    path.addEventListener('mouseleave',_hideWpTooltip);
    path.style.pointerEvents='none';
    // Wide invisible hit-path for easy clicking
    const grpHit=document.createElementNS('http://www.w3.org/2000/svg','path');
    grpHit.setAttribute('d',path.getAttribute('d'));
    grpHit.classList.add('hit-path');
    grpHit.addEventListener('mouseenter',e=>_showWpTooltip(e,path._tooltip));
    grpHit.addEventListener('mouseleave',_hideWpTooltip);
    grpHit.addEventListener('click',ev=>{
      ev.stopPropagation();
      _showGroupBusProps('Group Connection',gp.srcInst,gp.srcGrp,gp.dstInst,gp.dstGrp,gp.conns);
    });
    grpHit.addEventListener('contextmenu',ev=>{
      ev.preventDefault();ev.stopPropagation();_hideWpTooltip();
      saveSnapshot();
        for(const gc of gp.conns){connections=connections.filter(c=>c.id!==gc.id);if(gc.dstSlice&&typeof _cleanupOrphanConstSlices==='function')_cleanupOrphanConstSlices(gc.dstInst,gc.dstPort);}
        refreshConnectionWarnings();
        renderAllInstances();renderAllConnectionsRaf();updateProps();_hideWpTooltip();
        toast(`Deleted ${gp.conns.length} connections`,'info');
    });
    const bSel=getSelectedIds();
    (bSel.has(gp.srcInst)||bSel.has(gp.dstInst)?selConnSvg:connSvg).appendChild(grpHit);
    (bSel.has(gp.srcInst)||bSel.has(gp.dstInst)?selConnSvg:connSvg).appendChild(path);
  }
  const deferredPaths=[]; // draw selected-related paths on top
  // [v3.1 1.4] Collect all connections in the same logical fanout net as selectedConnId
  const sameNetConnIds=new Set();
  if(selectedConnId){
    const selC=connections.find(x=>x.id===selectedConnId);
    if(selC){
      sameNetConnIds.add(selC.id);
      const selNet=selC.netName&&String(selC.netName).trim()?String(selC.netName).trim():'';
      const srcKey=selC.srcInst+'::'+selC.srcPort;
      for(const x of connections){
        if(x.id===selC.id)continue;
        const xNet=x.netName&&String(x.netName).trim()?String(x.netName).trim():'';
        if((selNet&&xNet===selNet)||(x.srcInst+'::'+x.srcPort===srcKey&&(x.srcSlice||'')===(selC.srcSlice||''))){
          sameNetConnIds.add(x.id);
        }
      }
    }
  }
  const _wireVisible=c=>{
    if(wfMode==='no_clkrst'){
      const sp=instances[c.srcInst]?.getPort(c.srcPort),dp=instances[c.dstInst]?.getPort(c.dstPort);
      if(sp?.isClk||sp?.isRst||dp?.isClk||dp?.isRst)return false;
    }else if(wfMode==='selected'){
      const inSelWrap=selectedWrapper?.instances?.has(c.srcInst)||selectedWrapper?.instances?.has(c.dstInst);
      if(!sameNetConnIds.has(c.id)&&!curSelIds.has(c.srcInst)&&!curSelIds.has(c.dstInst)&&!inSelWrap)return false;
    }
    return true;
  };
  // Draw individual lines (non-collapsed, or one side collapsed, or collapsed wrapper black-box redirection)
  for(const c of individualConns){
    if(!_wireVisible(c))continue;
    const si=instances[c.srcInst],di=instances[c.dstInst];if(!si||!di)continue;
    const sWrap=_getOuterCollapsedWrapper(c.srcInst),dWrap=_getOuterCollapsedWrapper(c.dstInst);
    if(sWrap&&dWrap&&sWrap.id===dWrap.id)continue; // Both ends inside same collapsed wrapper
    const sDom=sWrap?document.getElementById(sWrap.id):document.getElementById('inst-'+c.srcInst);
    const dDom=dWrap?document.getElementById(dWrap.id):document.getElementById('inst-'+c.dstInst);
    if(!sDom||!dDom)continue;
    const sCard=sDom.getBoundingClientRect(),dCard=dDom.getBoundingClientRect();
    // Determine best side: route from the card edges facing each other
    const sMidX=sCard.left+sCard.width/2,dMidX=dCard.left+dCard.width/2;
    const srcIsLeft=sMidX<dMidX;
    const srcSide=srcIsLeft?'.side-right':'.side-left';
    const dstSide=srcIsLeft?'.side-left':'.side-right';
    const sg=sWrap?null:portGroup(c.srcInst,c.srcPort),dg=dWrap?null:portGroup(c.dstInst,c.dstPort);
    let sx,sy,ex,ey;
    if(sWrap){
      const autoN=c.netName&&String(c.netName).trim()?c.netName.trim():('w_'+(si.instanceName||c.srcInst).replace(/[^a-z0-9_]/gi,'_')+'_'+(c.srcPort||'').replace(/[^a-z0-9_]/gi,'_'));
      const dot=sDom.querySelector(`[data-wrap-port="${CSS.escape(autoN)}"]`)||sDom.querySelector(`[data-wrap-conn="${CSS.escape(c.id)}"]`)||sDom;
      const r=dot.getBoundingClientRect();
      sx=(dot===sDom?(srcIsLeft?r.right:r.left):r.left+r.width/2)-wr.left; sy=r.top+r.height/2-wr.top;
    }else if(sg&&sg._collapsed){
      const hdr=sDom.querySelector(`.group-header[data-group="${CSS.escape(sg.name)}"]`);
      if(!hdr)continue;
      const r=hdr.getBoundingClientRect();
      sx=r.left+r.width/2-wr.left; sy=r.top+r.height/2-wr.top;
    }else{
      const dot=sDom.querySelector(`[data-port="${CSS.escape(c.srcPort)}"]${srcSide}`);
      if(!dot)continue;
      const r=dot.getBoundingClientRect();
      sx=r.left+r.width/2-wr.left; sy=r.top+r.height/2-wr.top;
    }
    if(dWrap){
      const autoN=c.netName&&String(c.netName).trim()?c.netName.trim():('w_'+(si.instanceName||c.srcInst).replace(/[^a-z0-9_]/gi,'_')+'_'+(c.srcPort||'').replace(/[^a-z0-9_]/gi,'_'));
      const dot=dDom.querySelector(`[data-wrap-port="${CSS.escape(autoN)}"]`)||dDom.querySelector(`[data-wrap-conn="${CSS.escape(c.id)}"]`)||dDom;
      const r=dot.getBoundingClientRect();
      ex=(dot===dDom?(srcIsLeft?r.left:r.right):r.left+r.width/2)-wr.left; ey=r.top+r.height/2-wr.top;
    }else if(dg&&dg._collapsed){
      const hdr=dDom.querySelector(`.group-header[data-group="${CSS.escape(dg.name)}"]`);
      if(!hdr)continue;
      const r=hdr.getBoundingClientRect();
      ex=r.left+r.width/2-wr.left; ey=r.top+r.height/2-wr.top;
    }else{
      const dot=dDom.querySelector(`[data-port="${CSS.escape(c.dstPort)}"]${dstSide}`);
      if(!dot)continue;
      const r=dot.getBoundingClientRect();
      ex=r.left+r.width/2-wr.left; ey=r.top+r.height/2-wr.top;
    }
    // Bezier: push control points OUTWARD from each card (not toward each other)
    const dx=Math.abs(ex-sx);const offx=Math.max(40,dx*0.25);
    const sDir=sx<ex?1:-1; // 1=source left of dest, control goes right from source
    const dDir=sx<ex?-1:1; // opposite direction for dest
    const path=document.createElementNS('http://www.w3.org/2000/svg','path');
    path.setAttribute('d',`M${sx},${sy} C${sx+sDir*offx},${sy} ${ex+dDir*offx},${ey} ${ex},${ey}`);
    path.setAttribute('data-cid',c.id);
    const siName=instances[c.srcInst]?.instanceName||'?',diName=instances[c.dstInst]?.instanceName||'?';
    const sTxt=escHtml(c.srcPort)+(c.srcSlice?`<span style="color:var(--accent2)">${escHtml(c.srcSlice)}</span>`:'');
    const dTxt=escHtml(c.dstPort)+(c.dstSlice?`<span style="color:var(--accent2)">${escHtml(c.dstSlice)}</span>`:'');
    const invTxt=c.invert?' <b style="color:var(--warning)">(~)</b>':'';
    const netTxt=c.netName?`<span class="wt-hint">Net: ${escHtml(c.netName)}</span>`:'';
    path._tooltip=`${escHtml(siName)}:<b>${sTxt}</b> →${invTxt} ${escHtml(diName)}:<b>${dTxt}</b>${netTxt}<span class="wt-hint">Click to select · Right-click to delete</span>`;
    path.addEventListener('mouseenter',e=>_showWpTooltip(e,path._tooltip));
    path.addEventListener('mouseleave',_hideWpTooltip);
    if(c.warn){
      path.setAttribute('stroke','var(--danger)');path.style.strokeWidth='2';
      path.setAttribute('stroke-dasharray','6 3');
      path.setAttribute('marker-end','');
    }else{
      const hue=getInstHue(c.srcInst);const color=`hsl(${hue},80%,42%)`;
      path.setAttribute('stroke',color);path.style.strokeWidth='2';
      path.setAttribute('marker-end',`url(#arrow-${Math.round(hue)})`);
    }
    if(c.id===selectedConnId){
      path.setAttribute('stroke','var(--success)');path.style.strokeWidth='4';
      path.setAttribute('marker-end','url(#arrow-sel)');
      path.style.filter='drop-shadow(0 0 4px var(--success))';
    }else if(sameNetConnIds.has(c.id)){
      path.setAttribute('stroke','var(--accent)');path.style.strokeWidth='3';
      path.setAttribute('marker-end','url(#arrow-sel)');
      path.style.filter='drop-shadow(0 0 3px var(--accent))';
    }
    path.addEventListener('mousedown',ev=>{ev.stopPropagation();});
    path.addEventListener('click',ev=>{
      ev.stopPropagation();selectConnection(c.id,ev.shiftKey);
    });
    path.addEventListener('contextmenu',ev=>{
      ev.preventDefault();ev.stopPropagation();
      saveSnapshot();
      connections=connections.filter(x=>x.id!==c.id);
      if(c.dstSlice&&typeof _cleanupOrphanConstSlices==='function')_cleanupOrphanConstSlices(c.dstInst,c.dstPort);
      refreshConnectionWarnings();
      selectedConnId=null;renderAllInstances();renderAllConnectionsRaf();updateProps();
      toast('Connection deleted','info');logMsg('Deleted connection');
    });
    path.style.pointerEvents='stroke';
    // Invisible wide hit-path for easy clicking
    const hitPath=document.createElementNS('http://www.w3.org/2000/svg','path');
    hitPath.setAttribute('d',`M${sx},${sy} C${sx+sDir*offx},${sy} ${ex+dDir*offx},${ey} ${ex},${ey}`);
    hitPath.classList.add('hit-path');
    hitPath.addEventListener('click',ev=>{ev.stopPropagation();selectConnection(c.id,ev.shiftKey);});
    hitPath.addEventListener('contextmenu',ev=>{ev.preventDefault();ev.stopPropagation();_hideWpTooltip();saveSnapshot();connections=connections.filter(x=>x.id!==c.id);if(c.dstSlice&&typeof _cleanupOrphanConstSlices==='function')_cleanupOrphanConstSlices(c.dstInst,c.dstPort);refreshConnectionWarnings();selectedConnId=null;renderAllInstances();renderAllConnectionsRaf();updateProps();toast('Connection deleted','info');});
    // [D10] Draw inversion bubble ○ near destination when c.invert === true
    let invBubble=null;
    if(c.invert){
      invBubble=document.createElementNS('http://www.w3.org/2000/svg','circle');
      invBubble.setAttribute('cx',ex+dDir*6);
      invBubble.setAttribute('cy',ey);
      invBubble.setAttribute('r','4');
      invBubble.setAttribute('fill','var(--bg)');
      invBubble.setAttribute('stroke',path.getAttribute('stroke')||'var(--accent)');
      invBubble.setAttribute('stroke-width','1.8');
      invBubble.style.pointerEvents='none';
    }
    const sel=getSelectedIds();
    if(c.id===selectedConnId||sameNetConnIds.has(c.id)||(sel.size>0&&(sel.has(c.srcInst)||sel.has(c.dstInst)))){
      path.style.opacity=c.id===selectedConnId?'1':'0.88';
      const marker=path.getAttribute('marker-end');
      if(marker)path.setAttribute('marker-end',marker.replace('url(#','url(#sel-'));
      deferredPaths.push(hitPath);
      deferredPaths.push(path);
      if(invBubble)deferredPaths.push(invBubble);
    }else{
      connSvg.appendChild(hitPath);
      connSvg.appendChild(path);
      if(invBubble)connSvg.appendChild(invBubble);
    }
  }
  for(const dp of deferredPaths)selConnSvg.appendChild(dp);
  updateAllWaypoints();
}
let _lastDblClickConnId=null,_lastDblClickSide=0;
function _onConnDblClick(cid){
  const c=connections.find(x=>x.id===cid);if(!c)return;
  if(selectedConnId!==cid){
    selectConnection(cid,false);
    _lastDblClickConnId=cid;_lastDblClickSide=0;
    const inp=document.querySelector('#props-body input[data-conn-field="srcSlice"], #props-body input[data-conn-field="netName"]');
    if(inp){inp.focus();inp.select?.();}
    return;
  }
  if(_lastDblClickConnId!==cid){
    _lastDblClickConnId=cid;_lastDblClickSide=0;
    const inp=document.querySelector('#props-body input[data-conn-field="srcSlice"], #props-body input[data-conn-field="netName"]');
    if(inp){inp.focus();inp.select?.();return;}
  }
  // Subsequent double-clicks alternate centering between source and destination instances
  _lastDblClickSide=1-_lastDblClickSide;
  const targetId=_lastDblClickSide===1?c.dstInst:c.srcInst;
  if(typeof centerOnInstance==='function'&&targetId)centerOnInstance(targetId);
}
let _lastConnClickId=null,_lastConnClickTs=0;
function selectConnection(cid,shiftDelete){
  if(shiftDelete){
    const delC=connections.find(c=>c.id===cid);
    saveSnapshot();
    connections=connections.filter(c=>c.id!==cid);
    if(delC?.dstSlice&&typeof _cleanupOrphanConstSlices==='function')_cleanupOrphanConstSlices(delC.dstInst,delC.dstPort);
    refreshConnectionWarnings();
    selectedConnId=null;renderAllInstances();renderAllConnectionsRaf();updateProps();
    toast('Connection deleted','info');logMsg('Deleted connection');
    return;
  }
  const now=Date.now();
  if(cid===_lastConnClickId&&now-_lastConnClickTs<350){
    _lastConnClickTs=0;
    _onConnDblClick(cid);
    return;
  }
  _lastConnClickId=cid;
  _lastConnClickTs=now;
  if(selectedConnId===cid)return;
  selectedConnId=cid;selectedId=null;selectedWrapper=null;multiSelected.clear();
  document.getElementById('props-header').textContent='➰ Connection Properties';
  document.querySelectorAll('.instance').forEach(d=>d.classList.remove('selected','multi-selected'));
  // Flash port names at both ends
  document.querySelectorAll('.port-flash').forEach(el=>el.classList.remove('port-flash'));
  const c=connections.find(x=>x.id===cid);
  if(c){
    if(instances[c.dstInst])liftSelectedInstance(c.dstInst);
    const srcDom=document.getElementById('inst-'+c.srcInst);
    const dstDom=document.getElementById('inst-'+c.dstInst);
    if(srcDom){const el=srcDom.querySelector('.port-dot[data-port="'+CSS.escape(c.srcPort)+'"]');if(el){const slot=el.closest('.port-slot');if(slot)slot.querySelector('.port-name')?.classList.add('port-flash');}}
    if(dstDom){const el=dstDom.querySelector('.port-dot[data-port="'+CSS.escape(c.dstPort)+'"]');if(el){const slot=el.closest('.port-slot');if(slot)slot.querySelector('.port-name')?.classList.add('port-flash');}}
  }
  renderAllConnections();
  // Show connection properties in right panel (without re-rendering instances)
  const b=document.getElementById('props-body');
  const ci=connections.find(x=>x.id===selectedConnId);
  if(ci&&typeof _renderConnectionPropsHTML==='function'){
    b.innerHTML=_renderConnectionPropsHTML(ci);
  }
}
// requestAnimationFrame-wrapped connection render (for after DOM updates)
let _rafId=null;
function renderAllConnectionsRaf(){
  if(_rafId)cancelAnimationFrame(_rafId);
  _rafId=requestAnimationFrame(()=>{_rafId=null;renderAllConnections();});
}
