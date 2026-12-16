// ====== connections.js ======
// ============================================================
function _shouldSwapEndpoints(srcDir,dstDir){
  return (srcDir!=='output'&&dstDir==='output')||(srcDir==='input'&&dstDir==='inout');
}
function addConnection(si,sp,di,dp,opts={}){
  if(si===di&&sp===dp&&(opts.srcSlice??null)===(opts.dstSlice??null))return null;
  // [v3 #2] Orient output -> input FIRST and keep siInst/diInst in sync before dedup & PBE learning
  let siInst=instances[si],diInst=instances[di];
  const spPort=siInst?.getPort(sp),dpPort=diInst?.getPort(dp);
  let sSlice=opts.srcSlice??null,dSlice=opts.dstSlice??null;
  if(_shouldSwapEndpoints(spPort?.direction,dpPort?.direction)){
    [si,sp,di,dp]=[di,dp,si,sp];
    [siInst,diInst]=[diInst,siInst];
    [sSlice,dSlice]=[dSlice,sSlice];
  }
  const isBidir=spPort?.direction===dpPort?.direction&&['inout','interface','input','output'].includes(spPort?.direction);
  const ex=connections.find(c=>
    (c.srcInst===si&&c.srcPort===sp&&c.dstInst===di&&c.dstPort===dp&&(c.srcSlice??null)===sSlice&&(c.dstSlice??null)===dSlice)||
    (isBidir&&c.srcInst===di&&c.srcPort===dp&&c.dstInst===si&&c.dstPort===sp&&(c.srcSlice??null)===dSlice&&(c.dstSlice??null)===sSlice)
  );
  if(ex)return ex;
  if(!opts.skipSnapshot)saveSnapshot();
  // Check directions for warning using unified connectionShouldWarn
  const cid='c'+(connIdCounter++);
  const newConn={
    id:cid,srcInst:si,srcPort:sp,dstInst:di,dstPort:dp,warn:false,
    srcSlice:sSlice,dstSlice:dSlice,
    netName:opts.netName??null,invert:!!opts.invert
  };
  const srcPort=siInst?.getPort(sp),dstPort=diInst?.getPort(dp);
  const srcOut=srcPort?.direction==='output',dstOut=dstPort?.direction==='output';
  connections.push(newConn);
  newConn.warn=typeof connectionShouldWarn==='function'?connectionShouldWarn(newConn):false;
  const warn=newConn.warn;
  if(!opts.skipSnapshot)refreshConnectionWarnings();
  if(!opts.fromAutoConnect&&typeof matcher!=='undefined'&&matcher&&siInst&&diInst){
    matcher.learnConnection(siInst,sp,diInst,dp);
  }
  // Clear ties (and orphan slice bindings on full-port input connections)
  for(const [instId,portName,sl,pObj] of [[si,sp,sSlice,srcPort],[di,dp,dSlice,dstPort]]){
    const ii=instances[instId];if(!ii)continue;
    const tie=ii._ties?.[portName];
    if(pObj?.direction==='output'&&tie?.startsWith('top:')){
      (ii._exposeTop||={})[portName]=tie.slice(4);
    }
    if(ii._ties)delete ii._ties[portName];
    if(ii._tiesKind)delete ii._tiesKind[portName];
    if(!sl&&pObj?.direction==='input'){
      if(ii._constSlices)delete ii._constSlices[portName];
      if(ii._sliceTopTies)delete ii._sliceTopTies[portName];
      if(ii._dstDefaultFill)delete ii._dstDefaultFill[portName];
    }
  }
  if(warn){
    const reason=(srcPort?.direction==='interface')!==(dstPort?.direction==='interface')
      ?'interface↔signal mismatch'
      :(srcOut&&dstOut?'output→output':'input→input no driver');
    toast(`⚠ ${sp}→${dp}: ${reason}`,'error',4000);
    logMsg(`WARNING: ${reason}: ${sp} → ${dp}`);
  }
  logMsg(`Connected: ${sp} → ${dp}`);
  return connections.find(c=>c.id===cid);
}
// Check if the connected component containing port/slice has an output (isomorphic to _buildExportNetNames)
function netHasOutput(instId,portName,slice=null){
  const visited=new Set();
  const startKey=slice?`${instId}::${portName}::${slice}`:`${instId}::${portName}`;
  const queue=[{instId,portName,slice:slice||null,key:startKey}];
  while(queue.length>0){
    const node=queue.shift();
    if(visited.has(node.key))continue;visited.add(node.key);
    const inst=instances[node.instId];
    if(!inst)continue;
    const port=inst.getPort(node.portName);
    if(port&&(port.direction==='output'||port.direction==='inout'))return true;
    for(const c of connections){
      const srcKey=`${c.srcInst}::${c.srcPort}`;
      const dstKey=c.dstSlice?`${c.dstInst}::${c.dstPort}::${c.dstSlice}`:`${c.dstInst}::${c.dstPort}`;
      if(srcKey===node.key&&!visited.has(dstKey)){
        queue.push({instId:c.dstInst,portName:c.dstPort,slice:c.dstSlice||null,key:dstKey});
      }
      if(dstKey===node.key&&!visited.has(srcKey)){
        queue.push({instId:c.srcInst,portName:c.srcPort,slice:null,key:srcKey});
      }
    }
  }
  return false;
}
function connectionShouldWarn(c){
  const sp=instances[c.srcInst]?.getPort(c.srcPort);
  const dp=instances[c.dstInst]?.getPort(c.dstPort);
  if(!sp||!dp)return false;
  if((sp.direction==='interface')!==(dp.direction==='interface'))return true;
  if(['interface','inout'].includes(sp.direction)&&sp.direction===dp.direction)return false;
  if(sp.direction==='output'&&dp.direction==='output')return true;
  if(sp.direction==='input'&&dp.direction==='input')return !netHasOutput(c.srcInst,c.srcPort,null);
  return false;
}
function refreshConnectionWarnings(){
  for(const c of connections){
    const sp=instances[c.srcInst]?.getPort(c.srcPort),dp=instances[c.dstInst]?.getPort(c.dstPort);
    if(sp&&dp&&_shouldSwapEndpoints(sp.direction,dp.direction)){
      [c.srcInst,c.dstInst]=[c.dstInst,c.srcInst];
      [c.srcPort,c.dstPort]=[c.dstPort,c.srcPort];
      [c.srcSlice,c.dstSlice]=[c.dstSlice,c.srcSlice];
    }
    c.warn=connectionShouldWarn(c);
  }
}
function autoConnectGroup(si,sg,di,dg,callerNotifies=false){
  const sa=instances[si],da=instances[di];
  if(!sa||!da){logMsg(`autoConnectGroup: inst not found`);return 0;}
  const sgp=sa.portGroups.find(g=>g.name===sg),dgp=da.portGroups.find(g=>g.name===dg);
  if(!sgp||!dgp){logMsg(`autoConnectGroup: group not found src=${sg} dst=${dg}`);return 0;}
  logMsg(`Bus connect: ${sa.instanceName}.${sg} (${sgp.portNames.length}p) ↔ ${da.instanceName}.${dg} (${dgp.portNames.length}p)`);
  const res=matcher.matchGroupPair(sa,sgp,da,dgp,{existingConns:connections});
  let c=0;
  if(res.high.length>0){
    const before=captureState();
    const beforeLen=connections.length;
    for(const e of res.high){
      addConnection(e.srcInstId,e.srcPort,e.dstInstId,e.dstPort,{skipSnapshot:true,fromAutoConnect:true,srcSlice:e.srcSlice||null,dstSlice:e.dstSlice||null});
      const tags=[...e.reasons,...e.warnings].join(', ');
      logMsg(`  ${e.srcInstName}.${e.srcPort}${e.srcSlice||''} → ${e.dstInstName}.${e.dstPort}${e.dstSlice||''} [${tags}] (${e.score})`);
    }
    c=connections.length-beforeLen;
    if(c)saveSnapshot({before});
    refreshConnectionWarnings();
    if(c&&!callerNotifies)toast(`Bus: ${c} signal(s) connected`,'success');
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
    if(e.target.closest('.port-dot')||e.target.closest('.group-header')||e.target.closest('.inst-del')||e.target.closest('.inst-params')||e.target.closest('.inst-json-pill'))return;
    const curId=div.dataset.instId;
    e.stopPropagation();selectInstance(curId,e.ctrlKey||e.metaKey);
    if(typeof isReadOnlyView==='function'&&isReadOnlyView())return;
    const cur=instances[curId];if(cur)startInstDrag(cur,e);
  });
  return div;
}
function renderInstanceDOM(div,inst){
  const conn=inst.getConnectedPorts(); const dp=inst.getDisplayPorts();
  const isUserMod=inst.moduleKey.startsWith('__user__::');
  const modDef=typeof parser!=='undefined'?parser.modules[inst.moduleKey]:null;
  const hasWrapJson=!!modDef?.wrapData;
  const jsonPill=hasWrapJson?`<span class="inst-json-pill" title="Inspect internal Wrap hierarchy (Read-Only)" onclick="event.stopPropagation();enterWrapDrillDown('${escHtml(inst.id)}')" onmousedown="event.stopPropagation()">🔍 JSON</span>`:'';
  const delBtn=(typeof isReadOnlyView==='function'&&isReadOnlyView())?'':`<span class="inst-del" data-action="delete" title="Delete">&times;</span>`;
  let h=`<div class="inst-header" ${hasWrapJson?`ondblclick="event.stopPropagation();enterWrapDrillDown('${escHtml(inst.id)}')"`:''}>
    <span style="font-size:10px;color:var(--text);cursor:pointer;margin-right:4px;background:var(--bg2);border:1px solid var(--border);border-radius:3px;padding:1px 5px;line-height:1.4" onmouseover="this.style.background='var(--hv)'" onmouseout="this.style.background='var(--bg2)'" title="Collapse/Expand all groups" onclick="event.stopPropagation();toggleInstanceGroups('${escHtml(inst.id)}')" onmousedown="event.stopPropagation()">${getGroupToggleIcon(inst)}</span>
    <span class="inst-name">${escHtml(inst.instanceName)}</span>
    <span class="inst-type">${escHtml(inst.moduleName)}</span>${jsonPill}
    ${delBtn}
  </div>`;
  if(Object.keys(inst.params).length>0){
    h+=`<div class="inst-params">${Object.entries(inst.params).map(([k,v])=>`<div class="param-line">#${escHtml(k)} = ${escHtml(v)}</div>`).join('')}</div>`;
  }
  if(inst.ports.length>40){
    h+=`<div class="inst-filter-bar" onmousedown="event.stopPropagation()" onclick="event.stopPropagation()">
      <input class="inst-port-filter" type="text" placeholder="Filter ${inst.ports.length} ports..." value="${escHtml(inst._portFilter||'')}" oninput="setInstPortFilter('${escHtml(inst.id)}',this.value)">
      <button type="button" class="inst-wired-btn ${inst._wiredOnly?'active':''}" title="Show only wired or tied ports" onclick="toggleInstWiredOnly('${escHtml(inst.id)}')">🔌 Wired</button>
    </div>`;
  }
  if(isUserMod){
    h+=`<div class="inst-params auto-add-ports" style="color:var(--accent2);min-height:36px;padding:6px 10px;cursor:crosshair;display:flex;flex-direction:column;align-items:center;justify-content:center;font-size:10px;line-height:1.5"><span>▶ Drag and Drop HERE</span><span>to Create Port and Connect</span></div>`;
  }
  h+=`<div class="inst-ports">${renderPortSections(inst,dp,conn)}</div>`;
  div.innerHTML=h;
  bindInstanceEvents(div,inst);
}
function _rerenderInstPortsInPlace(instId){
  const inst=instances[instId];if(!inst)return;
  const dom=document.getElementById('inst-'+instId);if(!dom)return;
  const portsEl=dom.querySelector('.inst-ports');if(!portsEl)return;
  const conn=inst.getConnectedPorts();const dp=inst.getDisplayPorts();
  portsEl.innerHTML=renderPortSections(inst,dp,conn);
  const wBtn=dom.querySelector('.inst-wired-btn');
  if(wBtn)wBtn.classList.toggle('active',!!inst._wiredOnly);
  _bindPortSectionEvents(portsEl,inst);
  if(typeof cacheInstancePortOffsets==='function')cacheInstancePortOffsets(inst,dom);
  renderAllConnectionsRaf();
}
const _portFilterTimers=new Map();
function setInstPortFilter(instId,val){
  const inst=instances[instId];if(!inst)return;
  inst._portFilter=String(val||'');
  clearTimeout(_portFilterTimers.get(instId));
  _portFilterTimers.set(instId,setTimeout(()=>{
    _portFilterTimers.delete(instId);
    _rerenderInstPortsInPlace(instId);
  },120));
}
function toggleInstWiredOnly(instId){
  const inst=instances[instId];if(!inst)return;
  inst._wiredOnly=!inst._wiredOnly;
  _rerenderInstPortsInPlace(instId);
}
function _tieIcon(inst,p){
  const k=(inst._tiesKind||{})[p.name];if(!k)return'';
  if(k==='0')return'0️⃣';if(k==='1')return'1️⃣';if(k==='F')return'💤';
  if(k==='U')return'✏️';if(k==='T')return p.direction==='output'?'↗️':'↘️';return'';
}
function renderPortSections(inst,dp,conn){
  const filterQ=String(inst._portFilter||'').trim().toLowerCase();
  const wiredOnly=!!inst._wiredOnly;
  const _isPortWiredOrTied=p=>{
    const sl=p._slotSlice||null;
    if(sl){
      return connections.some(c=>(c.srcInst===inst.id&&c.srcPort===p.name&&(c.srcSlice===sl||!c.srcSlice))||(c.dstInst===inst.id&&c.dstPort===p.name&&(c.dstSlice===sl||!c.dstSlice)))
        ||(inst._constSlices?.[p.name]||[]).some(x=>x.slice===sl)||(inst._sliceTopTies?.[p.name]||[]).some(x=>x.slice===sl)||!!inst._ties?.[p.name]||!!inst._exposeTop?.[p.name];
    }
    return conn.has(p.name)||!!inst._exposeTop?.[p.name]||(inst._constSlices?.[p.name]?.length>0)||(inst._sliceTopTies?.[p.name]?.length>0);
  };
  let h='';let prevSec='';let hasClkSecHdr=false,hasRstSecHdr=false;
  const _clkSecHdrHtml=()=>{
    const collapsed=!filterQ&&inst._clkCollapsed;
    return `<div class="port-section-divider group-header" data-section="clk">
      <span class="collapse-icon ${collapsed?'collapsed':''}" style="color:${collapsed?'#555':'var(--success)'}">${collapsed?'▶':'▼'}</span>
      ⏱ Clock
      <span style="margin-left:auto;font-size:12px;color:var(--danger);cursor:pointer;padding:2px 8px" title="Clear all clock connections" onclick="event.stopPropagation();selectInstance('${inst.id}');clearSectionConns('${inst.id}','clk')">⛓️‍💥</span></div>`;
  };
  const _rstSecHdrHtml=()=>{
    const collapsed=!filterQ&&inst._rstCollapsed;
    return `<div class="port-section-divider group-header" data-section="rst">
      <span class="collapse-icon ${collapsed?'collapsed':''}" style="color:${collapsed?'#555':'var(--success)'}">${collapsed?'▶':'▼'}</span>
      🔄 Reset
      <span style="margin-left:auto;font-size:12px;color:var(--danger);cursor:pointer;padding:2px 8px" title="Clear all reset connections" onclick="event.stopPropagation();selectInstance('${inst.id}');clearSectionConns('${inst.id}','rst')">⛓️‍💥</span></div>`;
  };
  for(const p of dp){
    if(!p.name){
      if(filterQ)continue;
      // Placeholder: render the section header but skip the port
      const sec=p.section;
      if(wiredOnly){
        const secList=sec==='clk'?(inst.clocks||[]):(sec==='rst'?(inst.resets||[]):[]);
        const hasWiredInSec=secList.some(pn=>{const sp=inst.getPort(pn);return sp&&_isPortWiredOrTied(sp);});
        if(!hasWiredInSec)continue;
      }
      if(sec==='clk'&&!hasClkSecHdr){
        h+=_clkSecHdrHtml();
        hasClkSecHdr=true;
      }else if(sec==='rst'&&!hasRstSecHdr){
        h+=_rstSecHdrHtml();
        hasRstSecHdr=true;
      }
      prevSec=p.section;continue;
    }
    if(filterQ&&!p.name.toLowerCase().includes(filterQ))continue;
    const isC=_isPortWiredOrTied(p);
    if(wiredOnly&&!isC)continue;
    const sec=p.section; let dividerKey=sec;
      if(sec==='clk'||sec==='clk_grp')dividerKey=sec+'|'+(sec==='clk_grp'?p.groupName:'');
      else if(sec==='rst'||sec==='rst_grp')dividerKey=sec+'|'+(sec==='rst_grp'?p.groupName:'');
      else if(sec==='group'&&p.groupName)dividerKey='group_'+p.groupName;
      if(dividerKey!==prevSec){
        if(sec==='clk'){
          if(!hasClkSecHdr){h+=_clkSecHdrHtml();hasClkSecHdr=true;}
        }else if(sec==='clk_grp'&&p.groupName){
          if(!hasClkSecHdr&&!filterQ){h+=_clkSecHdrHtml();hasClkSecHdr=true;}
          if(filterQ||!inst._clkCollapsed){
            const g=inst.clockGroups?.find(x=>x.name===p.groupName);
            const collapsed=!filterQ&&g?._collapsed;
            h+=`<div class="port-section-divider group-header" data-clk-group="${escHtml(p.groupName)}" style="padding-left:16px">
              <span class="collapse-icon ${collapsed?'collapsed':''}" style="color:${collapsed?'#555':'var(--success)'}">${collapsed?'▶':'▼'}</span>
              ⏱ ${escHtml(p.groupName)}</div>`;
          }
        }else if(sec==='rst'){
          if(!hasRstSecHdr){h+=_rstSecHdrHtml();hasRstSecHdr=true;}
        }else if(sec==='rst_grp'&&p.groupName){
          if(!hasRstSecHdr&&!filterQ){h+=_rstSecHdrHtml();hasRstSecHdr=true;}
          if(filterQ||!inst._rstCollapsed){
            const g=inst.resetGroups?.find(x=>x.name===p.groupName);
            const collapsed=!filterQ&&g?._collapsed;
            h+=`<div class="port-section-divider group-header" data-rst-group="${escHtml(p.groupName)}" style="padding-left:16px">
              <span class="collapse-icon ${collapsed?'collapsed':''}" style="color:${collapsed?'#555':'var(--success)'}">${collapsed?'▶':'▼'}</span>
              🔄 ${escHtml(p.groupName)}</div>`;
          }
      }else if(sec==='group'&&p.groupName){
        const g=p._gidx!=null?inst.portGroups[p._gidx]:inst.portGroups.find(x=>x.name===p.groupName);
        const roleLbl=g?.role==='master'?'M':(g?.role==='slave'?'S':'Mon');
        const tag=g?.role?`<span class="sec-tag ${g.role}">${roleLbl}</span>`:'';
        const collapsed=!filterQ&&g?._collapsed;
        const icon=collapsed?'▶':'▼';
        const gidx=p._gidx!=null?p._gidx:'';
        h+=`<div class="port-section-divider group-header" data-group="${escHtml(p.groupName)}" data-gidx="${gidx}">
          <span class="collapse-icon ${collapsed?'collapsed':''}" style="color:${collapsed?'#555':'var(--success)'}">${icon}</span>
          ${getProtoIcon(g)[0]} ${escHtml(p.groupName)} ${tag}
          <span style="margin-left:auto;font-size:12px;color:var(--danger);cursor:pointer;padding:2px 8px" title="Clear all connections in this group" onclick="event.stopPropagation();selectInstance('${inst.id}');clearGroupConns('${_escJsAttr(p.groupName)}')">⛓️‍💥</span></div>`;
      }else if(sec==='inout')h+=`<div class="port-section-divider"><span>↔ Interface / Inout</span> <span style="margin-left:auto;font-size:10px;color:var(--danger);cursor:pointer;padding:0 6px" title="Clear all connections in this section" onmousedown="event.stopPropagation();selectInstance('${inst.id}');clearSectionConns('${inst.id}','inout')">⛓️‍💥</span></div>`;
      else if(sec==='input')h+=`<div class="port-section-divider"><span>→ Inputs</span> <span style="margin-left:auto;font-size:10px;color:var(--danger);cursor:pointer;padding:0 6px" title="Clear all connections in this section" onmousedown="event.stopPropagation();selectInstance('${inst.id}');clearSectionConns('${inst.id}','input')">⛓️‍💥</span></div>`;
      else if(sec==='output')h+=`<div class="port-section-divider"><span>← Outputs</span> <span style="margin-left:auto;font-size:10px;color:var(--danger);cursor:pointer;padding:0 6px" title="Clear all connections in this section" onmousedown="event.stopPropagation();selectInstance('${inst.id}');clearSectionConns('${inst.id}','output')">⛓️‍💥</span></div>`;
      prevSec=dividerKey;
    }
    let collapsedClass='';
    if(!filterQ){
      if(sec==='clk'&&inst._clkCollapsed)collapsedClass='collapsed';
      else if(sec==='clk_grp'){if(inst._clkCollapsed)collapsedClass='collapsed';else{const g=inst.clockGroups?.find(x=>x.name===p.groupName);if(g?._collapsed)collapsedClass='collapsed';}}
      else if(sec==='rst'&&inst._rstCollapsed)collapsedClass='collapsed';
      else if(sec==='rst_grp'){if(inst._rstCollapsed)collapsedClass='collapsed';else{const g=inst.resetGroups?.find(x=>x.name===p.groupName);if(g?._collapsed)collapsedClass='collapsed';}}
      else if(sec==='group'&&p.groupName){
        const g=p._gidx!=null?inst.portGroups[p._gidx]:inst.portGroups.find(x=>x.name===p.groupName);
        if(g?._collapsed)collapsedClass='collapsed';
      }
    }
    // [micas #5] True lazy rendering: skip DOM generation for ports inside collapsed groups/sections
    if(collapsedClass==='collapsed')continue;
    let dirClass=p.direction;
    if(dirClass==='input')dirClass='in';
    else if(dirClass==='output')dirClass='out';
    else if(dirClass==='interface')dirClass='inout';
    const sl=p._slotSlice||null;
    const typeClass=isC?'':(p.isClk?'clk':(p.isRst?'rst':''));
    const tieLabel=_tieIcon(inst,p);
    const pinMap=typeof parser!=='undefined'?parser.modules[inst.moduleKey]?.wrapMeta?.pinMap:null;
    const pinTargets=pinMap?.[p.name];
    const pinTitle=pinTargets?.length?` title="↳ ${escHtml(pinTargets.join(', '))}"`:'';
    const sliceAttr=sl?` data-slice="${escHtml(sl)}"`:'';
    const sliceBadge=sl?`<span class="port-dims" style="color:var(--accent2)">${escHtml(sl)}</span>`:'';
    h+=`<div class="port-slot ${collapsedClass}"${pinTitle}>
      <span class="port-dot ${dirClass} ${typeClass} ${isC?'connected':''} side-left" data-port="${escHtml(p.name)}"${sliceAttr} data-dir="${p.direction}" data-side="left"></span>
      <span class="port-name"${pinTitle}>${escHtml(p.name)}</span>${sliceBadge}<span class="port-dims">${(p.dimensions||[]).map(d=>'['+escHtml(d)+']').join('')}${tieLabel}</span><span class="port-width">${p.ifType?escHtml(p.ifType)+'.':''}${p.ifModport?escHtml(p.ifModport)+' ':''}${p.type?escHtml(p.type)+' ':''}${p.width?escHtml(p.width):''}</span>
      <span class="port-dot side-right" data-port="${escHtml(p.name)}"${sliceAttr} data-dir="${p.direction}" data-side="right"></span></div>`;
  }
  return h;
}
function bindInstanceEvents(div,inst){
  const db=div.querySelector('[data-action=delete]');
  if(db)db.addEventListener('click',e=>{e.stopPropagation();deleteInstance(inst.id);});
  const paramsEl=div.querySelector('.inst-params');
  if(paramsEl){paramsEl.addEventListener('wheel',e=>{e.stopPropagation();if(e.shiftKey)paramsEl.scrollLeft+=e.deltaY;else paramsEl.scrollTop+=e.deltaY;});}
  _bindPortSectionEvents(div,inst);
}
function _bindPortSectionEvents(containerEl,inst){
  containerEl.querySelectorAll('.port-dot,.port-name').forEach(el=>{
    const slot=el.closest('.port-slot');if(!slot)return;
    const dot=slot.querySelector('.port-dot[data-port]');if(!dot)return;
    el.addEventListener('mousedown',e=>{
      e.stopPropagation();e.preventDefault();
      if(typeof isReadOnlyView==='function'&&isReadOnlyView())return;
      startConnDrag(inst.id,dot.dataset.port,e,dot.dataset.slice||null);
    });
  });
  containerEl.querySelectorAll('.group-header').forEach(hdr=>{
    hdr.addEventListener('mousedown',e=>{
      if(typeof isReadOnlyView==='function'&&isReadOnlyView())return;
      let gn=hdr.dataset.group;
      if(!gn&&hdr.dataset.gidx!==undefined){gn=inst.portGroups[hdr.dataset.gidx]?.name;}
      if(!gn)return; // clk/rst section headers: no bus drag
      e.stopPropagation();e.preventDefault();
      startBusDrag(inst.id,gn,e);
    });
    hdr.addEventListener('click',e=>{
      if(window._suppressGroupClick){window._suppressGroupClick=false;return;}
      const gn=hdr.dataset.group;
      const gidx=hdr.dataset.gidx;
      const cgn=hdr.dataset.clkGroup;
      const rgn=hdr.dataset.rstGroup;
      const sec=hdr.dataset.section;
      if(sec){ // clk/rst section: toggle collapse
        if(sec==='clk'){inst._clkCollapsed=!inst._clkCollapsed;if(inst.clockGroups)for(const g of inst.clockGroups)g._collapsed=inst._clkCollapsed;renderSingleInstance(inst.id);updateProps();}
        else if(sec==='rst'){inst._rstCollapsed=!inst._rstCollapsed;if(inst.resetGroups)for(const g of inst.resetGroups)g._collapsed=inst._rstCollapsed;renderSingleInstance(inst.id);updateProps();}
        return;
      }
      if(cgn){ // clock sub-group: toggle collapse
        const g=inst.clockGroups?.find(x=>x.name===cgn);
        if(g){if(inst._clkCollapsed)inst._clkCollapsed=false;g._collapsed=!g._collapsed;renderSingleInstance(inst.id);updateProps();}
        return;
      }
      if(rgn){ // reset sub-group: toggle collapse
        const g=inst.resetGroups?.find(x=>x.name===rgn);
        if(g){if(inst._rstCollapsed)inst._rstCollapsed=false;g._collapsed=!g._collapsed;renderSingleInstance(inst.id);updateProps();}
        return;
      }
      if(e.shiftKey){
        if(typeof guardReadOnly==='function'&&guardReadOnly())return;
        if(window._pendingBus&&(window._pendingBus.instId!==inst.id||window._pendingBus.groupName!==gn)){
          autoConnectGroup(window._pendingBus.instId,window._pendingBus.groupName,inst.id,gn,true);
          window._pendingBus=null;renderAllInstances();renderAllConnectionsRaf();updateProps();
        }else{window._pendingBus={instId:inst.id,groupName:gn};toast('Bus: Shift+click another group header','info',3000);}
      }else{
        const g=gidx!==undefined?inst.portGroups[gidx]:inst.portGroups.find(x=>x.name===gn);
        if(g){
          // Don't allow collapsing if this group has active waypoints
          const hasWP=document.querySelectorAll('.waypoint-dot').length>0&&
            [...document.querySelectorAll('.waypoint-dot')].some(d=>d._busSrc===inst.id&&d._busGrp===gn);
          if(!hasWP||g._collapsed){g._collapsed=!g._collapsed;renderSingleInstance(inst.id);updateProps();}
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
function _notifyCanvasDirty(opts={}){
  if(typeof window!=='undefined'&&typeof window._onCanvasDirty==='function')window._onCanvasDirty(opts);
}
function renderSingleInstance(id){
  if(typeof document==='undefined'||typeof instancesLayer==='undefined'||!instancesLayer)return;
  const inst=instances[id];
  if(!inst||_getOuterCollapsedWrapper(id))return;
  let dom=document.getElementById('inst-'+id);
  if(dom){
    dom.style.left=inst.x+'px';dom.style.top=inst.y+'px';
    renderInstanceDOM(dom,inst);
  }else{
    createInstanceDOM(inst);
    dom=document.getElementById('inst-'+id);
  }
  if(dom&&typeof cacheInstancePortOffsets==='function'){
    dom.offsetHeight;
    cacheInstancePortOffsets(inst,dom);
  }
  if(typeof waypoints!=='undefined'){
    for(const wp of waypoints){
      if(wp.srcInstId===id&&wp.updateLine)wp.updateLine();
    }
  }
  renderAllConnectionsRaf();
  _notifyCanvasDirty({minimap:true,outline:true,topports:true,errors:true});
}
function renderAllInstances(){
  if(typeof document==='undefined'||typeof instancesLayer==='undefined'||!instancesLayer)return;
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
  // Force reflow before caching port offsets and updating waypoint lines
  instancesLayer.offsetHeight;
  for(const [id,inst] of Object.entries(instances)){
    const dom=document.getElementById('inst-'+id);
    if(dom&&typeof cacheInstancePortOffsets==='function')cacheInstancePortOffsets(inst,dom);
  }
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
  _notifyCanvasDirty({minimap:true,outline:true,topports:true,errors:true});
}
function _showGroupBusProps(label,si,sg,di,dg,conns){
    (document.getElementById('props-header-title')||document.getElementById('props-header')).textContent='🖇️ Group Connection Properties';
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
    if(typeof isReadOnlyView==='function'&&isReadOnlyView()){
      bEl.querySelectorAll('button, input[type="checkbox"]').forEach(el=>{
        const oc=el.getAttribute('onclick')||'';
        if(oc.includes('centerOnInstance'))return;
        el.disabled=true;
        el.style.opacity='0.45';
        el.style.pointerEvents='none';
      });
    }
  }
function _gpFilterConns(){
    const bEl=document.getElementById('props-body');if(!bEl._gpCtx)return;
    const ctx=bEl._gpCtx;const input=bEl.querySelector('.gp-filter');
    const list=bEl.querySelector('.gp-conn-list');const info=bEl.querySelector('.gp-filter-info');
    const pendingEl=bEl.querySelector('.gp-pending-info');const selEl=bEl.querySelector('.gp-sel-info');
    if(!list||!info)return;
    const filter=input?.value||'';let re=null;
    if(filter)try{re=new RegExp(filter,'i')}catch{info.textContent='⚠ invalid regex';list.innerHTML='';return}
    const mode=bEl.querySelector('.gp-filter-mode')?.value||'all';
    const test=(lP,rP)=>{if(!re)return true;if(mode==='src')return re.test(lP);if(mode==='dst')return re.test(rP);return re.test(lP)||re.test(rP);};
    const pendingSet=ctx._pendingDels||new Set();const checked=ctx._checked||new Set();
    let n=0,checkedN=0;
    let html='';
    const sGrpNames=new Set(instances[ctx.si]?.portGroups.find(g=>g.name===ctx.sg)?.portNames||[]);
    for(const c of ctx.conns){
      const fromSrc=ctx.si===ctx.di?sGrpNames.has(c.srcPort):(c.srcInst===ctx.si);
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
        <span style="color:${isPaDel?'var(--text)':'var(--success)'};flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:10px">${escHtml(lPort)}${a.srcSlice?`<span style="color:var(--accent2)">${escHtml(a.srcSlice)}</span>`:''}</span>
        <span style="color:var(--accent);font-size:11px;flex:none">${arrow}</span>
        <span style="color:${isPaDel?'var(--text)':'var(--success)'};flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:right;font-size:10px">${escHtml(rPort)}${a.dstSlice?`<span style="color:var(--accent2)">${escHtml(a.dstSlice)}</span>`:''}</span>
        <span style="width:5px;height:5px;border-radius:50%;flex:none;background:var(--port-${_portCssDir(dDir)})"></span>
        <button data-pa-del="${a.id}" style="flex:none;font-size:9px;padding:0 4px;border:none;background:transparent;color:${isPaDel?'var(--success)':'var(--danger)'};cursor:pointer" title="${isPaDel?'Recover':'Cancel'}">${isPaDel?'↩':'×'}</button>
      </div>`;
      n++;
    }
    const activeAdds=(ctx._pendingAdds||[]).filter(a=>!paCanceled.has(a.id)).length;
    const totalPending=pendingSet.size+activeAdds;
    list.innerHTML=html||`<div style="padding:4px;font-size:10px;color:var(--text)">no matches</div>`;
    const badge=bEl.querySelector('.gp-count-badge');if(badge)badge.textContent=n;
    info.textContent=filter?`${n} / ${ctx.conns.length} wires`:n===ctx.conns.length?'':`${n} of ${ctx.conns.length}`;
    if(pendingEl)pendingEl.style.display=totalPending>0?'block':'none';
    if(selEl){selEl.style.display=checkedN>0?'block':'none';selEl.textContent=`${checkedN} checked`;}
    // Unconnected ports
    _gpRenderUnconn();
    if(typeof isReadOnlyView==='function'&&isReadOnlyView()){
      bEl.querySelectorAll('button, input:not(.gp-filter), select:not(.gp-filter-mode)').forEach(el=>{
        if((el.getAttribute('onclick')||'').includes('centerOnInstance'))return;
        el.disabled=true;el.style.opacity='0.45';el.style.pointerEvents='none';
      });
    }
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
    const sGrpSet=new Set(sGrp.portNames);
    const sSlotSlices=sGrp.slotMeta?.portSlices||null;
    const dSlotSlices=dGrp.slotMeta?.portSlices||null;
    for(const c of ctx.conns){
      if(pendingSet.has(c.id))continue;
      const fromSrc=ctx.si===ctx.di?sGrpSet.has(c.srcPort):(c.srcInst===ctx.si);
      const spN=fromSrc?c.srcPort:c.dstPort,dpN=fromSrc?c.dstPort:c.srcPort;
      const spSl=fromSrc?(c.srcSlice||null):(c.dstSlice||null),dpSl=fromSrc?(c.dstSlice||null):(c.srcSlice||null);
      if(sSlotSlices&&(sSlotSlices[spN]||null)!==spSl)continue;
      if(dSlotSlices&&(dSlotSlices[dpN]||null)!==dpSl)continue;
      connSrc.add(spN);connDst.add(dpN);
    }
    for(const a of (ctx._pendingAdds||[])){
      if(paDels.has(a.id))continue;
      const fromSrc=ctx.si===ctx.di?sGrpSet.has(a.srcPort):(a.srcInst===ctx.si);
      if(fromSrc){connSrc.add(a.srcPort);connDst.add(a.dstPort);}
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
    if(typeof guardReadOnly==='function'&&guardReadOnly())return;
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
    if(typeof guardReadOnly==='function'&&guardReadOnly())return;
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
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
    const bEl=document.getElementById('props-body');if(!bEl._gpCtx)return;
    const ctx=bEl._gpCtx;
    const dels=ctx._pendingDels||new Set(),adds=ctx._pendingAdds||[];
    const paDels=ctx._pendingDelAdds||new Set();
    const activeAdds=adds.filter(a=>!paDels.has(a.id));
    if(dels.size===0&&activeAdds.length===0){toast('No pending changes','info');return}
    const before=captureState();
    for(const cid of dels){
      const delC=connections.find(c=>c.id===cid);
      connections=connections.filter(c=>c.id!==cid);
      if(delC?.dstSlice&&typeof _cleanupOrphanConstSlices==='function')_cleanupOrphanConstSlices(delC.dstInst,delC.dstPort);
    }
    const beforeLen=connections.length;
    for(const a of adds){
      if(paDels.has(a.id))continue;
      addConnection(a.srcInst,a.srcPort,a.dstInst,a.dstPort,{skipSnapshot:true,srcSlice:a.srcSlice||null,dstSlice:a.dstSlice||null});
    }
    const na=connections.length-beforeLen;
    const nd=before.connections.length-beforeLen;
    if(na||nd)saveSnapshot({before});
    refreshConnectionWarnings();
    renderAllInstances();renderAllConnectionsRaf();updateProps();
    toast(`Applied: -${nd} +${na}`, 'success');
    const sGrpObj=instances[ctx.si]?.portGroups.find(g=>g.name===ctx.sg);
    const dGrpObj=instances[ctx.di]?.portGroups.find(g=>g.name===ctx.dg);
    const sPorts=new Set(sGrpObj?.portNames||[]);
    const dPorts=new Set(dGrpObj?.portNames||[]);
    const sSl=sGrpObj?.slotMeta?.portSlices||null;
    const dSl=dGrpObj?.slotMeta?.portSlices||null;
    const remaining=connections.filter(c=>
      (c.srcInst===ctx.si&&c.dstInst===ctx.di&&sPorts.has(c.srcPort)&&dPorts.has(c.dstPort)&&(!sSl||(c.srcSlice||null)===(sSl[c.srcPort]||null))&&(!dSl||(c.dstSlice||null)===(dSl[c.dstPort]||null)))||
      (c.srcInst===ctx.di&&c.dstInst===ctx.si&&dPorts.has(c.srcPort)&&sPorts.has(c.dstPort)&&(!dSl||(c.srcSlice||null)===(dSl[c.srcPort]||null))&&(!sSl||(c.dstSlice||null)===(sSl[c.dstPort]||null))));
    _showGroupBusProps('Group Connection',ctx.si,ctx.sg,ctx.di,ctx.dg,remaining);
  }
function _gpAutoMatch(){
    const bEl=document.getElementById('props-body');if(!bEl._gpCtx)return;
    const ctx=bEl._gpCtx;
    const pat=bEl.querySelector('.gp-ac-pattern')?.value||'';
    let prx;try{prx=new RegExp(pat,'i')}catch{toast('Invalid regex','error');return}
    const sInst=instances[ctx.si],dInst=instances[ctx.di];
    if(!sInst||!dInst)return;
    const sGrp=sInst.portGroups.find(g=>g.name===ctx.sg),dGrp=dInst.portGroups.find(g=>g.name===ctx.dg);
    if(!sGrp||!dGrp)return;
    const sSlotSlices=sGrp.slotMeta?.portSlices||null;
    const dSlotSlices=dGrp.slotMeta?.portSlices||null;
    // Exclude pairs already active (non-pending-delete), slice-aware for virtual slots
    const activeSet=new Set();const pendingDels=_gpPendingSet();
    for(const c of ctx.conns){
      if(!pendingDels.has(c.id)){
        const slA=c.srcSlice||'',slB=c.dstSlice||'';
        activeSet.add(`${c.srcPort}${slA}|${c.dstPort}${slB}`);
        activeSet.add(`${c.dstPort}${slB}|${c.srcPort}${slA}`);
      }
    }
    for(const a of (ctx._pendingAdds||[])){
      const slA=a.srcSlice||'',slB=a.dstSlice||'';
      activeSet.add(`${a.srcPort}${slA}|${a.dstPort}${slB}`);
      activeSet.add(`${a.dstPort}${slB}|${a.srcPort}${slA}`);
    }
    const cands=[];
    for(const sn of sGrp.portNames){
      const sp=sInst.getPort(sn);if(!sp)continue;
      const sSlice=sSlotSlices?.[sn]||null;
      for(const dn of dGrp.portNames){
        const dp=dInst.getPort(dn);if(!dp)continue;
        const dSlice=dSlotSlices?.[dn]||null;
        if(!prx.test(sn+','+dn))continue;
        if(activeSet.has(`${sn}${sSlice||''}|${dn}${dSlice||''}`))continue;
        // Also skip if already pending-delete (handled by recovery below)
        if(_pairInPendingDel(sn,dn,ctx,sSlice,dSlice))continue;
        if((sp.direction==='interface')!==(dp.direction==='interface'))continue;
        if(sp.direction==='output'&&dp.direction==='output')continue;
        if(sp.direction==='input'&&dp.direction==='input')continue;
        cands.push({id:'ac_'+sn+(sSlice||'')+'|'+dn+(dSlice||''),sn,dn,srcSlice:sSlice,dstSlice:dSlice,srcDir:sp.direction,dstDir:dp.direction});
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
      cands.push({id:'ac_recover_'+c.id,sn,dn,srcDir:sp.direction,dstDir:dp.direction,_recover:c.id});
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
function _pairInPendingDel(sn,dn,ctx,sSlice=null,dSlice=null){
    const pd=ctx._pendingDels||new Set();
    const ns=sSlice||null,nd=dSlice||null;
    for(const c of ctx.conns){
      if(!pd.has(c.id))continue;
      const cs=c.srcSlice||null,cd=c.dstSlice||null;
      if((c.srcPort===sn&&c.dstPort===dn&&cs===ns&&cd===nd)||(c.srcPort===dn&&c.dstPort===sn&&cs===nd&&cd===ns))return true;
    }
    return false;
  }
function _gpRenderAC(bEl){
    const ctx=bEl._gpCtx;if(!ctx)return;
    const cands=ctx._acCands||[],checked=ctx._acChecked||new Set();
    const list=bEl.querySelector('.gp-ac-list');if(!list)return;
    let h='';
    for(const c of cands){
      h+=`<div style="padding:2px 4px;border-bottom:1px solid var(--border);display:flex;align-items:center;gap:4px;font-size:10px">
        <input type="checkbox" data-ac-id="${c.id}" ${checked.has(c.id)?'checked':''} style="flex:none;margin:0;cursor:pointer">
        <span style="width:5px;height:5px;border-radius:50%;flex:none;background:var(--port-${_portCssDir(c.srcDir)})"></span>
        <span style="color:var(--text);flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escHtml(c.sn)}</span>
        <span style="color:var(--accent);font-size:11px;flex:none">${['inout','interface'].includes(c.srcDir)||['inout','interface'].includes(c.dstDir)?'⇄':(c.srcDir==='output'&&c.dstDir==='input'?'⮞':'⮜')}</span>
        <span style="color:var(--text);flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:right">${escHtml(c.dn)}</span>
        <span style="width:5px;height:5px;border-radius:50%;flex:none;background:var(--port-${_portCssDir(c.dstDir)})"></span>
      </div>`;
    }
    list.innerHTML=h||`<div style="padding:4px;font-size:10px;color:var(--text)">no matches</div>`;
    // Bind checkbox events
    list.querySelectorAll('input[type=checkbox]').forEach(cb=>{
      cb.addEventListener('change',()=>{
        const id=cb.getAttribute('data-ac-id');
        if(cb.checked)ctx._acChecked.add(id);else ctx._acChecked.delete(id);
      });
    });
    if(typeof isReadOnlyView==='function'&&isReadOnlyView()){
      list.querySelectorAll('input[type=checkbox]').forEach(el=>{el.disabled=true;el.style.opacity='0.45';el.style.pointerEvents='none';});
    }
  }
function _gpAddChecked(){
    if(typeof guardReadOnly==='function'&&guardReadOnly())return;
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
        ctx._pendingAdds.push({id:aId,srcPort:c.sn,dstPort:c.dn,srcInst:ctx.si,dstInst:ctx.di,srcSlice:c.srcSlice||null,dstSlice:c.dstSlice||null});
      }
    }
    let msg=[];
    if(added>0)msg.push(`+${added} new`);if(recovered>0)msg.push(`↩${recovered} recovered`);
    toast(`Queued: ${msg.join(', ')} — click Apply`,'info');
    ctx._acCands=[];ctx._acChecked=new Set();
    _gpFilterConns();
  }
// [v3.6 3.1] Cache per-instance port & group-header relative canvas offsets (eliminates per-wire getBoundingClientRect)
function cacheInstancePortOffsets(inst,dom){
  if(!inst||!dom)return;
  const z=(typeof zoom==='number'&&zoom>0)?zoom:1;
  const card=dom.getBoundingClientRect();
  if(!card.width&&!card.height)return;
  const ports={},groups={},sections={},clkGroups={},rstGroups={};
  dom.querySelectorAll('[data-port]').forEach(dot=>{
    const pn=dot.dataset.port;if(!pn)return;
    const r=dot.getBoundingClientRect();
    if(!r.width&&!r.height)return;
    const ox=(r.left+r.width/2-card.left)/z,oy=(r.top+r.height/2-card.top)/z;
    const sl=dot.dataset.slice||'';
    if(sl){
      const sk=pn+'::'+sl;
      if(!ports[sk])ports[sk]={};
      if(dot.classList.contains('side-left')){ports[sk].lx=ox;ports[sk].ly=oy;}
      else if(dot.classList.contains('side-right')){ports[sk].rx=ox;ports[sk].ry=oy;}
    }
    if(!ports[pn])ports[pn]={};
    if(dot.classList.contains('side-left')){if(ports[pn].lx==null){ports[pn].lx=ox;ports[pn].ly=oy;}}
    else if(dot.classList.contains('side-right')){if(ports[pn].rx==null){ports[pn].rx=ox;ports[pn].ry=oy;}}
  });
  dom.querySelectorAll('.group-header[data-group]').forEach(hdr=>{
    const gn=hdr.dataset.group;if(!gn)return;
    const r=hdr.getBoundingClientRect();
    if(!r.width&&!r.height)return;
    groups[gn]={cx:(r.left+r.width/2-card.left)/z,cy:(r.top+r.height/2-card.top)/z};
  });
  dom.querySelectorAll('.group-header[data-section]').forEach(hdr=>{
    const sc=hdr.dataset.section;if(!sc)return;
    const r=hdr.getBoundingClientRect();
    if(!r.width&&!r.height)return;
    sections[sc]={cy:(r.top+r.height/2-card.top)/z};
  });
  dom.querySelectorAll('.group-header[data-clk-group]').forEach(hdr=>{
    const gn=hdr.dataset.clkGroup;if(!gn)return;
    const r=hdr.getBoundingClientRect();
    if(!r.width&&!r.height)return;
    clkGroups[gn]={cy:(r.top+r.height/2-card.top)/z};
  });
  dom.querySelectorAll('.group-header[data-rst-group]').forEach(hdr=>{
    const gn=hdr.dataset.rstGroup;if(!gn)return;
    const r=hdr.getBoundingClientRect();
    if(!r.width&&!r.height)return;
    rstGroups[gn]={cy:(r.top+r.height/2-card.top)/z};
  });
  inst._portOffsets={ports,groups,sections,clkGroups,rstGroups,w:card.width/z,h:card.height/z};
}
// [v3.6 3.2] Rounded orthogonal path builder (90-degree corners with quadratic Bezier radius r)
function _buildRoundedOrthoPath(pts,r=6){
  const clean=[];
  for(const p of pts){
    if(!clean.length||Math.hypot(p.x-clean[clean.length-1].x,p.y-clean[clean.length-1].y)>0.5)clean.push(p);
  }
  if(clean.length<2)return '';
  let d=`M${clean[0].x.toFixed(1)},${clean[0].y.toFixed(1)}`;
  for(let i=1;i<clean.length-1;i++){
    const prev=clean[i-1],cur=clean[i],next=clean[i+1];
    const v1x=cur.x-prev.x,v1y=cur.y-prev.y,l1=Math.hypot(v1x,v1y);
    const v2x=next.x-cur.x,v2y=next.y-cur.y,l2=Math.hypot(v2x,v2y);
    const cr=Math.min(r,l1/2,l2/2);
    if(cr<0.5){d+=` L${cur.x.toFixed(1)},${cur.y.toFixed(1)}`;continue;}
    const ax=cur.x-(v1x/l1)*cr,ay=cur.y-(v1y/l1)*cr;
    const bx=cur.x+(v2x/l2)*cr,by=cur.y+(v2y/l2)*cr;
    d+=` L${ax.toFixed(1)},${ay.toFixed(1)} Q${cur.x.toFixed(1)},${cur.y.toFixed(1)} ${bx.toFixed(1)},${by.toFixed(1)}`;
  }
  const last=clean[clean.length-1];
  d+=` L${last.x.toFixed(1)},${last.y.toFixed(1)}`;
  return d;
}
const _svgConnMap=new Map();
const _svgBusMap=new Map();
const _svgGrpMap=new Map();
const _svgStubMap=new Map();
let _svgStubSeq=0;
let _svgShowStubPeek=null,_svgHideStubPeek=null;
function _ensureSvgDelegation(svg){
  if(!svg||svg._micaDelegated)return;
  svg._micaDelegated=true;
  const _findTarget=t=>t?.closest?.('[data-cid],[data-hit-cid],[data-bus-key],[data-grp-key],[data-stub-id]');
  const _buildTip=el=>{
    const cid=el.dataset.cid||el.dataset.hitCid;
    if(cid){
      const c=_svgConnMap.get(cid);if(!c)return '';
      const siName=instances[c.srcInst]?.instanceName||'?',diName=instances[c.dstInst]?.instanceName||'?';
      const sTxt=escHtml(c.srcPort)+(c.srcSlice?`<span style="color:var(--accent2)">${escHtml(c.srcSlice)}</span>`:'');
      const dTxt=escHtml(c.dstPort)+(c.dstSlice?`<span style="color:var(--accent2)">${escHtml(c.dstSlice)}</span>`:'');
      const invTxt=c.invert?' <b style="color:var(--warning)">(~)</b>':'';
      const netTxt=c.netName?`<span class="wt-hint">Net: ${escHtml(c.netName)}</span>`:'';
      return `${escHtml(siName)}:<b>${sTxt}</b> →${invTxt} ${escHtml(diName)}:<b>${dTxt}</b>${netTxt}<span class="wt-hint">Click to select · Right-click to delete</span>`;
    }
    if(el.dataset.busKey){
      const b=_svgBusMap.get(el.dataset.busKey);if(!b)return '';
      return `<b>Bus</b> ${escHtml(b.srcGrp)} ⇄ ${escHtml(b.dstGrp)} <span class="wt-hint">${b.conns.length} wires</span>`;
    }
    if(el.dataset.grpKey){
      const gp=_svgGrpMap.get(el.dataset.grpKey);if(!gp)return '';
      return `<b>Group</b> ${escHtml(gp.srcGrp)} ⇄ ${escHtml(gp.dstGrp)} <span class="wt-hint">${gp.conns.length} wires</span>`;
    }
    if(el.dataset.stubId){
      const st=_svgStubMap.get(el.dataset.stubId);if(!st)return '';
      const siName=instances[st.c.srcInst]?.instanceName||'?';
      return st.isSrcEnd&&st.fanoutConns.length>1
        ?`<b>${escHtml(st.label)}</b> (${escHtml(siName)}.${escHtml(st.c.srcPort)}) · ${st.fanoutConns.length} loads<span class="wt-hint">Hover to peek · Click to select · Right-click to delete net</span>`
        :`<b>${escHtml(st.label)}</b>: ${escHtml(siName)}.${escHtml(st.c.srcPort)} → ${escHtml(instances[st.c.dstInst]?.instanceName||'?')}.${escHtml(st.c.dstPort)}<span class="wt-hint">Hover to peek · Click to select · Right-click to delete</span>`;
    }
    return '';
  };
  const _onEnter=e=>{
    const el=_findTarget(e.target);if(!el)return;
    if(svg._lastHoverEl===el)return;
    svg._lastHoverEl=el;
    if(el.dataset.stubId){
      const st=_svgStubMap.get(el.dataset.stubId);
      if(st)_svgShowStubPeek?.(st.netKey,st.color);
    }
    const tip=_buildTip(el);
    if(tip)window._showWpTooltip(e,tip);
  };
  const _onLeave=e=>{
    const el=_findTarget(e.target);if(!el)return;
    if(e.relatedTarget&&el.contains(e.relatedTarget))return;
    if(svg._lastHoverEl!==el)return;
    svg._lastHoverEl=null;
    if(el.dataset.stubId){
      const st=_svgStubMap.get(el.dataset.stubId);
      if(st)_svgHideStubPeek?.(st.netKey);
    }
    window._hideWpTooltip();
  };
  svg.addEventListener('mouseover',_onEnter);
  svg.addEventListener('mouseout',_onLeave);
  svg.addEventListener('mousedown',e=>{
    if(_findTarget(e.target))e.stopPropagation();
  });
  svg.addEventListener('click',e=>{
    const el=_findTarget(e.target);if(!el)return;
    e.stopPropagation();
    const cid=el.dataset.cid||el.dataset.hitCid;
    if(cid){selectConnection(cid,e.shiftKey);return;}
    if(el.dataset.busKey){const b=_svgBusMap.get(el.dataset.busKey);if(b)_showGroupBusProps('Bus Connection',b.srcInst,b.srcGrp,b.dstInst,b.dstGrp,b.conns);return;}
    if(el.dataset.grpKey){const gp=_svgGrpMap.get(el.dataset.grpKey);if(gp)_showGroupBusProps('Group Connection',gp.srcInst,gp.srcGrp,gp.dstInst,gp.dstGrp,gp.conns);return;}
    if(el.dataset.stubId){const st=_svgStubMap.get(el.dataset.stubId);if(st){_svgHideStubPeek?.(st.netKey);selectConnection(st.c.id,e.shiftKey);}}
  });
  svg.addEventListener('contextmenu',e=>{
    const el=_findTarget(e.target);if(!el)return;
    e.preventDefault();e.stopPropagation();window._hideWpTooltip();
    if(typeof guardReadOnly==='function'&&guardReadOnly())return;
    const cid=el.dataset.cid||el.dataset.hitCid;
    if(cid){
      const c=_svgConnMap.get(cid);if(!c)return;
      saveSnapshot();
      connections=connections.filter(x=>x.id!==cid);
      if(c.dstSlice&&typeof _cleanupOrphanConstSlices==='function')_cleanupOrphanConstSlices(c.dstInst,c.dstPort);
      refreshConnectionWarnings();
      selectedConnId=null;renderAllInstances();renderAllConnectionsRaf();updateProps();
      toast('Connection deleted','info');logMsg('Deleted connection');
      return;
    }
    if(el.dataset.busKey||el.dataset.grpKey){
      const obj=el.dataset.busKey?_svgBusMap.get(el.dataset.busKey):_svgGrpMap.get(el.dataset.grpKey);
      if(!obj)return;
      saveSnapshot();
      const delIds=new Set(obj.conns.map(x=>x.id));
      for(const bc of obj.conns){if(bc.dstSlice&&typeof _cleanupOrphanConstSlices==='function')_cleanupOrphanConstSlices(bc.dstInst,bc.dstPort);}
      connections=connections.filter(c=>!delIds.has(c.id));
      refreshConnectionWarnings();
      renderAllInstances();renderAllConnectionsRaf();updateProps();
      toast(`Deleted ${obj.conns.length} connections`,'info');
      return;
    }
    if(el.dataset.stubId){
      const st=_svgStubMap.get(el.dataset.stubId);if(!st)return;
      _svgHideStubPeek?.(st.netKey);
      saveSnapshot();
      const delIds=new Set(st.isSrcEnd&&st.fanoutConns.length>1?st.fanoutConns.map(x=>x.id):[st.c.id]);
      for(const dc of connections.filter(x=>delIds.has(x.id))){
        if(dc.dstSlice&&typeof _cleanupOrphanConstSlices==='function')_cleanupOrphanConstSlices(dc.dstInst,dc.dstPort);
      }
      connections=connections.filter(x=>!delIds.has(x.id));
      refreshConnectionWarnings();
      if(delIds.has(selectedConnId))selectedConnId=null;
      renderAllInstances();renderAllConnectionsRaf();updateProps();
      toast(delIds.size>1?`Deleted ${delIds.size} ${st.label} connection(s)`:'Connection deleted','info');
    }
  });
}
function renderAllConnections(){
  if(typeof document==='undefined'||typeof connSvg==='undefined'||!connSvg)return;
  connSvg._lastHoverEl=null;selConnSvg._lastHoverEl=null;
  _ensureSvgDelegation(connSvg);
  _ensureSvgDelegation(selConnSvg);
  _svgConnMap.clear();_svgBusMap.clear();_svgGrpMap.clear();_svgStubMap.clear();_svgStubSeq=0;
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
  const z=(typeof zoom==='number'&&zoom>0)?zoom:1;
  const _toCvX=sx=>(sx-wr.left-panX)/z;
  const _toCvY=sy=>(sy-wr.top-panY)/z;
  const isDragPreview=typeof dragInfo!=='undefined'&&dragInfo&&(dragInfo.type==='instance'||dragInfo.type==='wrapper'||dragInfo.type==='wrapper-resize');
  const rawWireStyle=typeof confWireStyle!=='undefined'?confWireStyle:'bezier';
  const wireStyle=(isDragPreview&&rawWireStyle==='orthogonal')?'bezier':rawWireStyle;
  const _isLightTheme=typeof confTheme!=='undefined'&&confTheme==='light';
  const _wireLight=_isLightTheme?'34%':'42%';
  const _busLight=_isLightTheme?'30%':'35%';
  const _stubLight=_isLightTheme?'40%':'56%';
  const instBoxes=[];
  if(wireStyle==='orthogonal'){
    for(const [id,ins] of Object.entries(instances)){
      if(_getOuterCollapsedWrapper(id))continue;
      const bw=ins._portOffsets?.w||220,bh=ins._portOffsets?.h||80;
      instBoxes.push({id,x1:ins.x-8,y1:ins.y-8,x2:ins.x+bw+8,y2:ins.y+bh+8});
    }
    // [v3.6 P2-02] Include collapsed black-box wrappers as obstacle boxes
    if(typeof wrappers!=='undefined'&&Array.isArray(wrappers)){
      for(const w of wrappers){
        if(!w.collapsed)continue;
        // Skip if nested inside another collapsed parent wrapper
        let hidden=false,pid=w.parent;const seen=new Set();
        while(pid&&!seen.has(pid)){seen.add(pid);const pw=wrappers.find(x=>x.id===pid);if(!pw)break;if(pw.collapsed){hidden=true;break;}pid=pw.parent;}
        if(hidden)continue;
        const wDom=document.getElementById(w.id);
        const wrRect=wDom?wDom.getBoundingClientRect():null;
        const bw=wrRect&&wrRect.width?wrRect.width/z:Math.min(w.w||220,260);
        const bh=wrRect&&wrRect.height?wrRect.height/z:44;
        instBoxes.push({id:w.id,x1:w.x-8,y1:w.y-8,x2:w.x+bw+8,y2:w.y+bh+8});
      }
    }
  }
  const channelTracks=new Map();
  const _routeOrtho=(sx,sy,ex,ey,sDir,dDir,isSelf,srcId,dstId)=>{
    const stub=16;
    if(isSelf){
      const rx=Math.max(sx,ex)+32;
      return _buildRoundedOrthoPath([{x:sx,y:sy},{x:rx,y:sy},{x:rx,y:ey},{x:ex,y:ey}],6);
    }
    const p1x=sx+sDir*stub,p2x=ex+dDir*stub;
    const chKey=srcId<dstId?`${srcId}|${dstId}`:`${dstId}|${srcId}`;
    const idx=channelTracks.get(chKey)||0;
    channelTracks.set(chKey,idx+1);
    const trackOff=((idx%2===0?1:-1)*Math.ceil(idx/2))*8;
    const sWrapId=_getOuterCollapsedWrapper(srcId)?.id||srcId;
    const dWrapId=_getOuterCollapsedWrapper(dstId)?.id||dstId;
    const segHitsBox=(x1,y1,x2,y2)=>{
      const lx=Math.min(x1,x2),rx=Math.max(x1,x2),ty=Math.min(y1,y2),by=Math.max(y1,y2);
      for(const b of instBoxes){
        if(b.id===srcId||b.id===dstId||b.id===sWrapId||b.id===dWrapId)continue;
        if(rx>b.x1&&lx<b.x2&&by>b.y1&&ty<b.y2)return b;
      }
      return null;
    };
    if((sDir===1&&p1x<p2x)||(sDir===-1&&p1x>p2x)){
      const xMid=(p1x+p2x)/2+trackOff;
      if(!segHitsBox(p1x,sy,xMid,sy)&&!segHitsBox(xMid,sy,xMid,ey)&&!segHitsBox(xMid,ey,p2x,ey)){
        return _buildRoundedOrthoPath([{x:sx,y:sy},{x:p1x,y:sy},{x:xMid,y:sy},{x:xMid,y:ey},{x:p2x,y:ey},{x:ex,y:ey}],6);
      }
    }
    const sBox=instBoxes.find(b=>b.id===sWrapId),dBox=instBoxes.find(b=>b.id===dWrapId);
    const spanL=Math.min(p1x,p2x),spanR=Math.max(p1x,p2x);
    let minObsY=Math.min(sy,ey,sBox?sBox.y1:sy,dBox?dBox.y1:ey);
    let maxObsY=Math.max(sy,ey,sBox?sBox.y2:sy,dBox?dBox.y2:ey);
    for(const b of instBoxes){
      if(b.id===srcId||b.id===dstId||b.id===sWrapId||b.id===dWrapId)continue;
      if(spanR>b.x1&&spanL<b.x2&&maxObsY>b.y1&&minObsY<b.y2){
        if(b.y1<minObsY)minObsY=b.y1;
        if(b.y2>maxObsY)maxObsY=b.y2;
      }
    }
    const topY=minObsY-24-Math.abs(trackOff);
    const botY=maxObsY+24+Math.abs(trackOff);
    const midY=(sy+ey)/2;
    const detourY=Math.abs(midY-topY)<=Math.abs(botY-midY)?topY:botY;
    return _buildRoundedOrthoPath([
      {x:sx,y:sy},{x:p1x,y:sy},{x:p1x,y:detourY},{x:p2x,y:detourY},{x:p2x,y:ey},{x:ex,y:ey}
    ],6);
  };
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
  // Helper: find which group a port belongs to (slice-aware for virtual slot groups)
  function portGroup(instId,portName,slice=null){
    const inst=instances[instId];if(!inst)return null;
    if(slice){
      for(const g of inst.portGroups){
        if(g.portNames.length<2)continue;
        if(g.slotMeta&&g.portNames.includes(portName)&&g.slotMeta.portSlices?.[portName]===slice)return g;
      }
    }
    for(const g of inst.portGroups){
      if(g.portNames.length<2)continue;
      if(!g.slotMeta&&g.portNames.includes(portName))return g;
    }
    for(const g of inst.portGroups){
      if(g.portNames.length<2)continue;
      if(g.portNames.includes(portName))return g;
    }
    return null;
  }
  // Separate connections: collapsed-group vs individual
  const focusMode=typeof confWireFocus!=='undefined'?confWireFocus:'dim';
  const clkRstStyle=typeof confClkRstStyle!=='undefined'?confClkRstStyle:'stub';
  const curSelIds=getSelectedIds();
  const hasSel=curSelIds.size>0||!!selectedConnId||!!selectedWrapper;
  connSvg.classList.toggle('focus-dim',hasSel&&focusMode==='dim');
  connSvg.classList.toggle('focus-hide',hasSel&&focusMode==='hide');
  const _isSelInst=id=>curSelIds.has(id)||!!selectedWrapper?.instances?.has(id);
  const _isClkRstConn=c=>{
    const sp=instances[c.srcInst]?.getPort(c.srcPort),dp=instances[c.dstInst]?.getPort(c.dstPort);
    return !!(sp?.isClk||sp?.isRst||dp?.isClk||dp?.isRst);
  };
  const _isRstConn=c=>{
    const sp=instances[c.srcInst]?.getPort(c.srcPort),dp=instances[c.dstInst]?.getPort(c.dstPort);
    return !!(sp?.isRst||dp?.isRst)&&!(sp?.isClk||dp?.isClk);
  };
  const _clkRstNetKey=c=>{
    const nn=c.netName&&String(c.netName).trim()?String(c.netName).trim():'';
    return (nn?'net:'+nn:c.srcInst+'::'+c.srcPort)+(c.srcSlice||'')+(c.invert?'::inv':'');
  };
  const _clkRstNetLabel=c=>{
    const nn=c.netName&&String(c.netName).trim()?String(c.netName).trim():'';
    return (c.invert?'~':'')+(nn||((c.srcPort||c.dstPort||'net')+(c.srcSlice||'')));
  };
  const _netStubColor=(netKey,isRst)=>{
    const pal=isRst?[345,18,325,36,5,305,46,355]:[195,212,175,228,162,242,185,204];
    let h=0;for(let i=0;i<netKey.length;i++)h=(h*31+netKey.charCodeAt(i))&0xFFFF;
    return `hsl(${pal[h%pal.length]},72%,${_stubLight})`;
  };
  const _isGrpEffectivelyCollapsed=(instId,g)=>!!(g&&g._collapsed&&!String(instances[instId]?._portFilter||'').trim());
  const busConnsMap=new Map(); // key -> {key,srcInst,srcGrp,dstInst,dstGrp,conns:[]}
  const individualConns=[];
  const groupedConnIds=new Set();
  for(const c of connections){
    if(connDrag&&connDrag.srcInstId===c.srcInst&&connDrag.srcPortName===c.srcPort)continue;
    const sg=portGroup(c.srcInst,c.srcPort,c.srcSlice||null);
    const dg=portGroup(c.dstInst,c.dstPort,c.dstSlice||null);
    const sameGrpSelf=c.srcInst===c.dstInst&&sg&&dg&&sg.name===dg.name;
    if(!sameGrpSelf&&!_getOuterCollapsedWrapper(c.srcInst)&&!_getOuterCollapsedWrapper(c.dstInst)&&_isGrpEffectivelyCollapsed(c.srcInst,sg)&&_isGrpEffectivelyCollapsed(c.dstInst,dg)){
      // Both ends are in collapsed groups → bundle (order-agnostic key)
      groupedConnIds.add(c.id);
      const swap=c.srcInst>c.dstInst||(c.srcInst===c.dstInst&&sg.name>dg.name);
      const [i1,g1,i2,g2]=swap?[c.dstInst,dg.name,c.srcInst,sg.name]:[c.srcInst,sg.name,c.dstInst,dg.name];
      const key=i1+'|'+g1+'|'+i2+'|'+g2;
      let found=busConnsMap.get(key);
      if(!found){
        found={key,srcInst:i1,srcGrp:g1,dstInst:i2,dstGrp:g2,conns:[]};
        busConnsMap.set(key,found);
      }
      found.conns.push(c);
    }else{
      individualConns.push(c);
    }
  }
  const busConns=[...busConnsMap.values()];
  // Draw bus lines
  for(const b of busConns){
    const si=instances[b.srcInst],di=instances[b.dstInst];if(!si||!di)continue;
    const sCache=si._portOffsets,dCache=di._portOffsets;
    const sCG=sCache?.groups?.[b.srcGrp],dCG=dCache?.groups?.[b.dstGrp];
    const isSelf=b.srcInst===b.dstInst;
    let sx,sy,ex,ey,pathD;
    if(sCG&&dCG&&sCache.w>0&&dCache.w>0){
      sy=si.y+sCG.cy;ey=di.y+dCG.cy;
      if(isSelf){
        sx=si.x+sCache.w-4;ex=sx;
        const offx=Math.max(48,Math.abs(ey-sy)*0.45);
        pathD=wireStyle==='orthogonal'?_routeOrtho(sx,sy,ex,ey,1,1,true,b.srcInst,b.dstInst):`M${sx},${sy} C${sx+offx},${sy} ${ex+offx},${ey} ${ex},${ey}`;
      }else{
        const srcIsLeft=(si.x+sCache.w/2)<(di.x+dCache.w/2);
        sx=srcIsLeft?(si.x+sCache.w-4):(si.x+4);
        ex=srcIsLeft?(di.x+4):(di.x+dCache.w-4);
        const offx=Math.max(30,Math.abs(ex-sx)*0.2);
        const sDir=sx<ex?1:-1,dDir=sx<ex?-1:1;
        pathD=wireStyle==='orthogonal'?_routeOrtho(sx,sy,ex,ey,sDir,dDir,false,b.srcInst,b.dstInst):`M${sx},${sy} C${sx+sDir*offx},${sy} ${ex+dDir*offx},${ey} ${ex},${ey}`;
      }
    }else{
      const sDom=document.getElementById('inst-'+b.srcInst),dDom=document.getElementById('inst-'+b.dstInst);
      if(!sDom||!dDom)continue;
      const sHdr=sDom.querySelector(`.group-header[data-group="${CSS.escape(b.srcGrp)}"]`);
      const dHdr=dDom.querySelector(`.group-header[data-group="${CSS.escape(b.dstGrp)}"]`);
      if(!sHdr||!dHdr)continue;
      const sr=sHdr.getBoundingClientRect(),dr=dHdr.getBoundingClientRect();
      const sCard=sDom.getBoundingClientRect(),dCard=dDom.getBoundingClientRect();
      sy=_toCvY(sr.top+sr.height/2);ey=_toCvY(dr.top+dr.height/2);
      if(isSelf){
        sx=_toCvX(sCard.right)-4;ex=_toCvX(sCard.right)-4;
        const offx=Math.max(48,Math.abs(ey-sy)*0.45);
        pathD=wireStyle==='orthogonal'?_routeOrtho(sx,sy,ex,ey,1,1,true,b.srcInst,b.dstInst):`M${sx},${sy} C${sx+offx},${sy} ${ex+offx},${ey} ${ex},${ey}`;
      }else{
        const srcIsLeft=(sCard.left+sCard.width/2)<(dCard.left+dCard.width/2);
        sx=srcIsLeft?_toCvX(sCard.right)-4:_toCvX(sCard.left)+4;
        ex=srcIsLeft?_toCvX(dCard.left)+4:_toCvX(dCard.right)-4;
        const offx=Math.max(30,Math.abs(ex-sx)*0.2);
        const sDir=sx<ex?1:-1,dDir=sx<ex?-1:1;
        pathD=wireStyle==='orthogonal'?_routeOrtho(sx,sy,ex,ey,sDir,dDir,false,b.srcInst,b.dstInst):`M${sx},${sy} C${sx+sDir*offx},${sy} ${ex+dDir*offx},${ey} ${ex},${ey}`;
      }
    }
    const path=document.createElementNS('http://www.w3.org/2000/svg','path');
    path.setAttribute('d',pathD);
    path.classList.add('bus-line');
    const hue=getInstHue(b.srcInst);const color=`hsl(${hue},75%,${_busLight})`;
    path.setAttribute('stroke',color);path.style.strokeWidth='6';
    path.setAttribute('data-count',b.conns.length);
    path.setAttribute('data-src',b.srcInst);
    path.setAttribute('data-dst',b.dstInst);
    path.style.pointerEvents='none';
    _svgBusMap.set(b.key,b);
    const busHit=document.createElementNS('http://www.w3.org/2000/svg','path');
    busHit.setAttribute('d',pathD);
    busHit.classList.add('hit-path');
    busHit.setAttribute('data-bus-key',b.key);
    if(_isSelInst(b.srcInst)||_isSelInst(b.dstInst)){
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
    const sg=portGroup(c.srcInst,c.srcPort,c.srcSlice||null),dg=portGroup(c.dstInst,c.dstPort,c.dstSlice||null);
    const sameGrpSelf=c.srcInst===c.dstInst&&sg&&dg&&sg.name===dg.name;
    if(!sameGrpSelf&&sg&&dg&&!_isGrpEffectivelyCollapsed(c.srcInst,sg)&&!_isGrpEffectivelyCollapsed(c.dstInst,dg)){
      const swap=c.srcInst>c.dstInst||(c.srcInst===c.dstInst&&sg.name>dg.name);
      const [i1,g1,i2,g2]=swap?[c.dstInst,dg.name,c.srcInst,sg.name]:[c.srcInst,sg.name,c.dstInst,dg.name];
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
    const si=instances[gp.srcInst],di=instances[gp.dstInst];if(!si||!di)continue;
    const sCache=si._portOffsets,dCache=di._portOffsets;
    const sCG=sCache?.groups?.[gp.srcGrp],dCG=dCache?.groups?.[gp.dstGrp];
    const isSelf=gp.srcInst===gp.dstInst;
    let sx,sy,ex,ey,pathD;
    if(sCG&&dCG&&sCache.w>0&&dCache.w>0){
      sy=si.y+sCG.cy;ey=di.y+dCG.cy;
      if(isSelf){
        sx=si.x+sCache.w-4;ex=sx;
        const offx=Math.max(48,Math.abs(ey-sy)*0.45);
        pathD=wireStyle==='orthogonal'?_routeOrtho(sx,sy,ex,ey,1,1,true,gp.srcInst,gp.dstInst):`M${sx},${sy} C${sx+offx},${sy} ${ex+offx},${ey} ${ex},${ey}`;
      }else{
        const srcIsLeft=(si.x+sCache.w/2)<(di.x+dCache.w/2);
        sx=srcIsLeft?(si.x+sCache.w-4):(si.x+4);
        ex=srcIsLeft?(di.x+4):(di.x+dCache.w-4);
        const offx=Math.max(30,Math.abs(ex-sx)*0.2);
        const sDir=sx<ex?1:-1,dDir=sx<ex?-1:1;
        pathD=wireStyle==='orthogonal'?_routeOrtho(sx,sy,ex,ey,sDir,dDir,false,gp.srcInst,gp.dstInst):`M${sx},${sy} C${sx+sDir*offx},${sy} ${ex+dDir*offx},${ey} ${ex},${ey}`;
      }
    }else{
      const sDom=document.getElementById('inst-'+gp.srcInst),dDom=document.getElementById('inst-'+gp.dstInst);
      if(!sDom||!dDom)continue;
      const sHdr=sDom.querySelector(`.group-header[data-group="${CSS.escape(gp.srcGrp)}"]`);
      const dHdr=dDom.querySelector(`.group-header[data-group="${CSS.escape(gp.dstGrp)}"]`);
      if(!sHdr||!dHdr)continue;
      const sr=sHdr.getBoundingClientRect(),dr=dHdr.getBoundingClientRect();
      const sCard=sDom.getBoundingClientRect(),dCard=dDom.getBoundingClientRect();
      sy=_toCvY(sr.top+sr.height/2);ey=_toCvY(dr.top+dr.height/2);
      if(isSelf){
        sx=_toCvX(sCard.right)-4;ex=_toCvX(sCard.right)-4;
        const offx=Math.max(48,Math.abs(ey-sy)*0.45);
        pathD=wireStyle==='orthogonal'?_routeOrtho(sx,sy,ex,ey,1,1,true,gp.srcInst,gp.dstInst):`M${sx},${sy} C${sx+offx},${sy} ${ex+offx},${ey} ${ex},${ey}`;
      }else{
        const srcIsLeft=(sCard.left+sCard.width/2)<(dCard.left+dCard.width/2);
        sx=srcIsLeft?_toCvX(sCard.right)-4:_toCvX(sCard.left)+4;
        ex=srcIsLeft?_toCvX(dCard.left)+4:_toCvX(dCard.right)-4;
        const offx=Math.max(30,Math.abs(ex-sx)*0.2);
        const sDir=sx<ex?1:-1,dDir=sx<ex?-1:1;
        pathD=wireStyle==='orthogonal'?_routeOrtho(sx,sy,ex,ey,sDir,dDir,false,gp.srcInst,gp.dstInst):`M${sx},${sy} C${sx+sDir*offx},${sy} ${ex+dDir*offx},${ey} ${ex},${ey}`;
      }
    }
    const path=document.createElementNS('http://www.w3.org/2000/svg','path');
    path.setAttribute('d',pathD);
    path.classList.add('bus-line');
    const hue=getInstHue(gp.srcInst);const color=`hsl(${hue},60%,50%)`;
    path.setAttribute('stroke',color);path.style.strokeWidth='2';
    path.setAttribute('stroke-dasharray','4 4');
    path.setAttribute('opacity','0.5');
    path.setAttribute('data-src',gp.srcInst);path.setAttribute('data-dst',gp.dstInst);
    path.style.pointerEvents='none';
    _svgGrpMap.set(gp.key,gp);
    const grpHit=document.createElementNS('http://www.w3.org/2000/svg','path');
    grpHit.setAttribute('d',pathD);
    grpHit.classList.add('hit-path');
    grpHit.setAttribute('data-grp-key',gp.key);
    const tgtSvg=(_isSelInst(gp.srcInst)||_isSelInst(gp.dstInst))?selConnSvg:connSvg;
    tgtSvg.appendChild(grpHit);
    tgtSvg.appendChild(path);
  }
  const deferredPaths=[]; // draw selected-related paths on top
  const dimmedBgPaths=[]; // draw dimmed clk/rst wires underneath normal wires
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
  // Helper: compute wire endpoint coordinates in canvas space (uses cached _portOffsets when available)
  const _computeWireGeom=c=>{
    const si=instances[c.srcInst],di=instances[c.dstInst];if(!si||!di)return null;
    const sWrap=_getOuterCollapsedWrapper(c.srcInst),dWrap=_getOuterCollapsedWrapper(c.dstInst);
    if(sWrap&&dWrap&&sWrap.id===dWrap.id)return null;
    const sDom=sWrap?document.getElementById(sWrap.id):document.getElementById('inst-'+c.srcInst);
    const dDom=dWrap?document.getElementById(dWrap.id):document.getElementById('inst-'+c.dstInst);
    if(!sDom||!dDom)return null;
    const isSelf=c.srcInst===c.dstInst&&!sWrap&&!dWrap;
    const sW=sWrap?(sWrap.collapsed?Math.min(sWrap.w,260):sWrap.w):(si._portOffsets?.w||220);
    const dW=dWrap?(dWrap.collapsed?Math.min(dWrap.w,260):dWrap.w):(di._portOffsets?.w||220);
    const sMidX=(sWrap?sWrap.x:si.x)+sW/2,dMidX=(dWrap?dWrap.x:di.x)+dW/2;
    const srcIsLeft=sMidX<dMidX;
    const srcSide=isSelf?'.side-right':(srcIsLeft?'.side-right':'.side-left');
    const dstSide=isSelf?'.side-right':(srcIsLeft?'.side-left':'.side-right');
    const sg=sWrap?null:portGroup(c.srcInst,c.srcPort,c.srcSlice||null),dg=dWrap?null:portGroup(c.dstInst,c.dstPort,c.dstSlice||null);
    const resolveEnd=(instObj,instId,portName,sliceStr,side,wrapObj,grpObj,dom,isSrcEnd)=>{
      if(wrapObj){
        const autoN=c.netName&&String(c.netName).trim()?c.netName.trim():('w_'+(si.instanceName||c.srcInst).replace(/[^a-z0-9_]/gi,'_')+'_'+(c.srcPort||'').replace(/[^a-z0-9_]/gi,'_'));
        const dot=dom.querySelector(`[data-wrap-port="${CSS.escape(autoN)}"]`)||dom.querySelector(`[data-wrap-conn="${CSS.escape(c.id)}"]`)||dom;
        const r=dot.getBoundingClientRect();
        const x=dot===dom?(isSrcEnd?(srcIsLeft?_toCvX(r.right):_toCvX(r.left)):(srcIsLeft?_toCvX(r.left):_toCvX(r.right))):_toCvX(r.left+r.width/2);
        return {x,y:_toCvY(r.top+r.height/2)};
      }
      const cache=instObj._portOffsets;
      if(_isGrpEffectivelyCollapsed(instId,grpObj)){
        const cg=cache?.groups?.[grpObj.name];
        if(cg)return {x:isSelf?(instObj.x+cache.w-4):(instObj.x+cg.cx),y:instObj.y+cg.cy};
        const hdr=dom.querySelector(`.group-header[data-group="${CSS.escape(grpObj.name)}"]`);
        if(!hdr)return null;
        const r=hdr.getBoundingClientRect(),card=dom.getBoundingClientRect();
        return {x:isSelf?(_toCvX(card.right)-4):_toCvX(r.left+r.width/2),y:_toCvY(r.top+r.height/2)};
      }
      const cp=(sliceStr&&cache?.ports?.[portName+'::'+sliceStr])||cache?.ports?.[portName];
      if(cp){
        if(side==='.side-right'&&cp.rx!=null)return {x:instObj.x+cp.rx,y:instObj.y+cp.ry};
        if(side==='.side-left'&&cp.lx!=null)return {x:instObj.x+cp.lx,y:instObj.y+cp.ly};
      }
      const pObj=instObj.getPort(portName);
      const sec=pObj?.isClk?'clk':(pObj?.isRst?'rst':null);
      const filterQ=String(instObj._portFilter||'').trim().toLowerCase();
      const hasPortFilter=!!filterQ;
      if(hasPortFilter&&!portName.toLowerCase().includes(filterQ))return null;
      const secCollapsed=(sec==='clk'&&instObj._clkCollapsed&&!hasPortFilter)||(sec==='rst'&&instObj._rstCollapsed&&!hasPortFilter);
      const subClkGrp=(!hasPortFilter&&sec==='clk'&&!instObj._clkCollapsed)?instObj.clockGroups?.find(g=>g._collapsed&&g.portNames?.includes(portName)):null;
      const subRstGrp=(!hasPortFilter&&sec==='rst'&&!instObj._rstCollapsed)?instObj.resetGroups?.find(g=>g._collapsed&&g.portNames?.includes(portName)):null;
      const edgeX=side==='.side-right'?(instObj.x+(cache?.w||220)-4):(instObj.x+4);
      if(secCollapsed&&cache?.sections?.[sec]){
        return {x:edgeX,y:instObj.y+cache.sections[sec].cy};
      }
      if(subClkGrp&&cache?.clkGroups?.[subClkGrp.name]){
        return {x:edgeX,y:instObj.y+cache.clkGroups[subClkGrp.name].cy};
      }
      if(subRstGrp&&cache?.rstGroups?.[subRstGrp.name]){
        return {x:edgeX,y:instObj.y+cache.rstGroups[subRstGrp.name].cy};
      }
      const dot=(sliceStr?dom.querySelector(`[data-port="${CSS.escape(portName)}"][data-slice="${CSS.escape(sliceStr)}"]${side}`):null)||dom.querySelector(`[data-port="${CSS.escape(portName)}"]${side}`);
      if(!dot){
        const hdr=secCollapsed?dom.querySelector(`.group-header[data-section="${sec}"]`)
          :(subClkGrp?dom.querySelector(`.group-header[data-clk-group="${CSS.escape(subClkGrp.name)}"]`)
            :(subRstGrp?dom.querySelector(`.group-header[data-rst-group="${CSS.escape(subRstGrp.name)}"]`):null));
        if(!hdr)return null;
        const hr=hdr.getBoundingClientRect(),card=dom.getBoundingClientRect();
        return {x:side==='.side-right'?(_toCvX(card.right)-4):(_toCvX(card.left)+4),y:_toCvY(hr.top+hr.height/2)};
      }
      const r=dot.getBoundingClientRect();
      if(r.width===0&&r.height===0)return null;
      return {x:_toCvX(r.left+r.width/2),y:_toCvY(r.top+r.height/2)};
    };
    const p1=resolveEnd(si,c.srcInst,c.srcPort,c.srcSlice||null,srcSide,sWrap,sg,sDom,true);
    const p2=resolveEnd(di,c.dstInst,c.dstPort,c.dstSlice||null,dstSide,dWrap,dg,dDom,false);
    if(!p1||!p2)return null;
    const sx=p1.x,sy=p1.y,ex=p2.x,ey=p2.y;
    let dStr,sDir,dDir;
    if(isSelf){
      sDir=1;dDir=1;
      const offx=Math.max(48,Math.abs(ey-sy)*0.45);
      dStr=wireStyle==='orthogonal'?_routeOrtho(sx,sy,ex,ey,1,1,true,c.srcInst,c.dstInst):`M${sx},${sy} C${sx+offx},${sy} ${ex+offx},${ey} ${ex},${ey}`;
    }else{
      const dx=Math.abs(ex-sx);const offx=Math.max(40,dx*0.25);
      sDir=sx<ex?1:-1;dDir=sx<ex?-1:1;
      dStr=wireStyle==='orthogonal'?_routeOrtho(sx,sy,ex,ey,sDir,dDir,false,c.srcInst,c.dstInst):`M${sx},${sy} C${sx+sDir*offx},${sy} ${ex+dDir*offx},${ey} ${ex},${ey}`;
    }
    return {sx,sy,ex,ey,dStr,sDir,dDir,isSelf,sWrap,dWrap,sDom,dDom};
  };
  // Collect Clk/Rst stub groups when confClkRstStyle === 'stub'
  const stubNetConns=new Map(); // netKey -> [c, ...]
  const stubNetGroups=new Map(); // netKey -> [<g>, ...]
  const drawnSrcStubs=new Set();
  const drawnDstStubs=new Set();
  const collapsedSecStubSlots=new Map(); // instId|sec|dirSign -> count
  const _showStubPeek=(netKey,color)=>{
    selConnSvg.querySelectorAll('.stub-peek-overlay').forEach(el=>el.remove());
    const gs=stubNetGroups.get(netKey)||[];
    for(const g of gs)g.classList.add('peek-active');
    const netConns=stubNetConns.get(netKey)||[];
    const ov=document.createElementNS('http://www.w3.org/2000/svg','g');
    ov.classList.add('stub-peek-overlay');
    for(const nc of netConns){
      const gm=_computeWireGeom(nc);if(!gm)continue;
      const p=document.createElementNS('http://www.w3.org/2000/svg','path');
      p.setAttribute('d',gm.dStr);
      p.setAttribute('stroke',color);
      p.setAttribute('stroke-width','2.5');
      p.setAttribute('fill','none');
      p.setAttribute('opacity','0.9');
      p.style.pointerEvents='none';
      ov.appendChild(p);
    }
    selConnSvg.appendChild(ov);
  };
  const _hideStubPeek=netKey=>{
    const gs=stubNetGroups.get(netKey)||[];
    for(const g of gs)g.classList.remove('peek-active');
    selConnSvg.querySelectorAll('.stub-peek-overlay').forEach(el=>el.remove());
  };
  _svgShowStubPeek=_showStubPeek;_svgHideStubPeek=_hideStubPeek;
  const stubRows=new Map();
  const _renderNetStub=(c,isSrcEnd,netKey,label,color,isRst,fanoutConns)=>{
    const instId=isSrcEnd?c.srcInst:c.dstInst;
    const portName=isSrcEnd?c.srcPort:c.dstPort;
    const sl=(isSrcEnd?c.srcSlice:c.dstSlice)||null;
    const wrapObj=_getOuterCollapsedWrapper(instId);
    const dom=wrapObj?document.getElementById(wrapObj.id):document.getElementById('inst-'+instId);
    if(!dom)return;
    const pObj=instances[instId]?.getPort(portName);
    const dirSign=isSrcEnd?(pObj?.direction==='input'?-1:1):(pObj?.direction==='output'?1:-1);
    const side=dirSign>0?'.side-right':'.side-left';
    let ax,ay;
    if(wrapObj){
      const si=instances[c.srcInst];
      const autoN=c.netName&&String(c.netName).trim()?c.netName.trim():('w_'+(si?.instanceName||c.srcInst).replace(/[^a-z0-9_]/gi,'_')+'_'+(c.srcPort||'').replace(/[^a-z0-9_]/gi,'_'));
      const dot=dom.querySelector(`[data-wrap-port="${CSS.escape(autoN)}"]`)||dom.querySelector(`[data-wrap-conn="${CSS.escape(c.id)}"]`)||dom;
      const r=dot.getBoundingClientRect();
      ax=dot===dom?(dirSign>0?_toCvX(r.right):_toCvX(r.left)):_toCvX(r.left+r.width/2);
      ay=_toCvY(r.top+r.height/2);
    }else{
      const instObj=instances[instId];
      const filterQ=String(instObj?._portFilter||'').trim().toLowerCase();
      if(filterQ&&!portName.toLowerCase().includes(filterQ))return;
      const cache=instObj?._portOffsets;
      const grpObj=portGroup(instId,portName,sl);
      const sec=pObj?.isClk?'clk':(pObj?.isRst?'rst':null);
      const secCollapsed=(sec==='clk'&&instObj?._clkCollapsed&&!filterQ)||(sec==='rst'&&instObj?._rstCollapsed&&!filterQ);
      const subClkGrp=(!filterQ&&sec==='clk'&&!instObj?._clkCollapsed)?instObj?.clockGroups?.find(g=>g._collapsed&&g.portNames?.includes(portName)):null;
      const subRstGrp=(!filterQ&&sec==='rst'&&!instObj?._rstCollapsed)?instObj?.resetGroups?.find(g=>g._collapsed&&g.portNames?.includes(portName)):null;
      if(_isGrpEffectivelyCollapsed(instId,grpObj)){
        const cg=cache?.groups?.[grpObj.name];
        if(cg){ax=dirSign>0?(instObj.x+cache.w-4):(instObj.x+4);ay=instObj.y+cg.cy;}
        else{
          const hdr=dom.querySelector(`.group-header[data-group="${CSS.escape(grpObj.name)}"]`);
          if(!hdr)return;
          const hr=hdr.getBoundingClientRect(),card=dom.getBoundingClientRect();
          ax=dirSign>0?(_toCvX(card.right)-4):(_toCvX(card.left)+4);
          ay=_toCvY(hr.top+hr.height/2);
        }
      }else{
        const cp=(sl&&cache?.ports?.[portName+'::'+sl])||cache?.ports?.[portName];
        if(cp&&((dirSign>0&&cp.rx!=null)||(dirSign<0&&cp.lx!=null))){
          ax=instObj.x+(dirSign>0?cp.rx:cp.lx);
          ay=instObj.y+(dirSign>0?cp.ry:cp.ly);
        }else{
          const selector='[data-port="'+CSS.escape(portName)+'"]'+side;
          const dot=(sl&&dom.querySelector(selector+'[data-slice="'+CSS.escape(sl)+'"]'))||
            dom.querySelector(selector+(sl?':not([data-slice])':''));
          const r=dot?dot.getBoundingClientRect():null;
          if(!dot||(r.width===0&&r.height===0)){
            if(!secCollapsed&&!subClkGrp&&!subRstGrp)return;
            const subKey=subClkGrp?('cg:'+subClkGrp.name):(subRstGrp?('rg:'+subRstGrp.name):sec);
            const cachedY=secCollapsed?cache?.sections?.[sec]?.cy
              :(subClkGrp?cache?.clkGroups?.[subClkGrp.name]?.cy:(subRstGrp?cache?.rstGroups?.[subRstGrp.name]?.cy:null));
            const slotKey=`${instId}|${subKey}|${dirSign}`;
            const slotIdx=collapsedSecStubSlots.get(slotKey)||0;
            collapsedSecStubSlots.set(slotKey,slotIdx+1);
            if(cachedY!=null){
              ax=dirSign>0?(instObj.x+(cache?.w||220)-4):(instObj.x+4);
              ay=instObj.y+cachedY+slotIdx*19;
            }else{
              const hdr=secCollapsed?dom.querySelector(`.group-header[data-section="${sec}"]`)
                :(subClkGrp?dom.querySelector(`.group-header[data-clk-group="${CSS.escape(subClkGrp.name)}"]`)
                  :(subRstGrp?dom.querySelector(`.group-header[data-rst-group="${CSS.escape(subRstGrp.name)}"]`):null));
              if(!hdr)return;
              const hr=hdr.getBoundingClientRect(),card=dom.getBoundingClientRect();
              ax=dirSign>0?(_toCvX(card.right)-4):(_toCvX(card.left)+4);
              ay=_toCvY(hr.top+hr.height/2)+slotIdx*19;
            }
          }else{
            ax=_toCvX(r.left+r.width/2);
            ay=_toCvY(r.top+r.height/2);
          }
        }
      }
    }
    const anchorKey=[instId,dirSign,Math.round(ax),Math.round(ay)].join('::');
    const row=stubRows.get(anchorKey)||0;
    stubRows.set(anchorKey,row+1);
    const labelY=ay+row*19;
    const stubLen=18;
    const x2=ax+dirSign*stubLen;
    const shortLbl=label.length>15?label.slice(0,7)+'…'+label.slice(-7):label;
    const isWarn=!!c.warn;
    const drawColor=isWarn?'var(--danger)':color;
    const pillTxt=(isWarn?'⚠ ':'')+(isRst?'🔄 ':'⏱ ')+shortLbl;
    const pillW=Math.max(48,Math.min(156,shortLbl.length*6.4+(isWarn?36:26)));
    const pillH=17;
    const pillX=dirSign>0?x2:(x2-pillW);
    const pillY=labelY-pillH/2;
    const g=document.createElementNS('http://www.w3.org/2000/svg','g');
    g.classList.add('net-stub-group');
    g.setAttribute('data-net-key',netKey);
    g.style.color=drawColor;
    const ln=document.createElementNS('http://www.w3.org/2000/svg','line');
    ln.setAttribute('x1',ax);ln.setAttribute('y1',ay);ln.setAttribute('x2',x2);ln.setAttribute('y2',labelY);
    ln.setAttribute('stroke',drawColor);ln.setAttribute('stroke-width','2');
    const rect=document.createElementNS('http://www.w3.org/2000/svg','rect');
    rect.classList.add('net-stub-pill');
    rect.setAttribute('x',pillX);rect.setAttribute('y',pillY);
    rect.setAttribute('width',pillW);rect.setAttribute('height',pillH);
    rect.setAttribute('rx','8.5');rect.setAttribute('ry','8.5');
    rect.setAttribute('fill','var(--bg1)');
    rect.setAttribute('stroke',drawColor);rect.setAttribute('stroke-width',isWarn?'1.8':'1.3');
    const txt=document.createElementNS('http://www.w3.org/2000/svg','text');
    txt.classList.add('net-stub-text');
    txt.setAttribute('x',pillX+pillW/2);txt.setAttribute('y',labelY+3.5);
    txt.setAttribute('text-anchor','middle');
    txt.setAttribute('fill',drawColor);
    txt.textContent=pillTxt;
    g.appendChild(ln);g.appendChild(rect);g.appendChild(txt);
    const sid='s'+(++_svgStubSeq);
    g.setAttribute('data-stub-id',sid);
    _svgStubMap.set(sid,{c,netKey,color,label,isSrcEnd,fanoutConns});
    if(!stubNetGroups.has(netKey))stubNetGroups.set(netKey,[]);
    stubNetGroups.get(netKey).push(g);
    const inSel=sameNetConnIds.has(c.id)||_isSelInst(instId)||(isSrcEnd&&fanoutConns.some(fc=>_isSelInst(fc.dstInst)));
    if(inSel)deferredPaths.push(g);
    else connSvg.appendChild(g);
  };
  if(clkRstStyle==='stub'){
    for(const c of individualConns){
      if(!_isClkRstConn(c))continue;
      const nk=_clkRstNetKey(c);
      if(!stubNetConns.has(nk))stubNetConns.set(nk,[]);
      stubNetConns.get(nk).push(c);
    }
  }
  // Draw individual lines (non-collapsed, or one side collapsed, or collapsed wrapper black-box redirection)
  for(const c of individualConns){
    const isCR=_isClkRstConn(c);
    if(isCR&&clkRstStyle==='stub'){
      const nk=_clkRstNetKey(c);
      const lbl=_clkRstNetLabel(c);
      const isRst=_isRstConn(c);
      const col=_netStubColor(nk,isRst);
      const fanout=stubNetConns.get(nk)||[c];
      const sWrap=_getOuterCollapsedWrapper(c.srcInst),dWrap=_getOuterCollapsedWrapper(c.dstInst);
      if(!(sWrap&&dWrap&&sWrap.id===dWrap.id)){
        const srcStubKey=sWrap?('wrap:'+sWrap.id+'::'+nk):(c.srcInst+'::'+c.srcPort+'::'+nk);
        if(!drawnSrcStubs.has(srcStubKey)){drawnSrcStubs.add(srcStubKey);_renderNetStub(c,true,nk,lbl,col,isRst,fanout);}
        const dstStubKey=dWrap?('wrap:'+dWrap.id+'::'+nk):(c.dstInst+'::'+c.dstPort+'::'+(c.dstSlice||'')+'::'+nk);
        if(!drawnDstStubs.has(dstStubKey)){drawnDstStubs.add(dstStubKey);_renderNetStub(c,false,nk,lbl,col,isRst,fanout);}
      }
      // Only draw full curve if this clk/rst net is explicitly selected or has a warning
      if(!sameNetConnIds.has(c.id)&&!c.warn)continue;
    }
    const geom=_computeWireGeom(c);
    if(!geom)continue;
    const {ex,ey,dStr,dDir}=geom;
    _svgConnMap.set(c.id,c);
    const path=document.createElementNS('http://www.w3.org/2000/svg','path');
    path.setAttribute('d',dStr);
    path.setAttribute('data-cid',c.id);
    if(c.warn){
      path.setAttribute('stroke','var(--danger)');path.style.strokeWidth='2';
      path.setAttribute('stroke-dasharray','6 3');
      path.setAttribute('marker-end','');
    }else{
      const hue=getInstHue(c.srcInst);const color=`hsl(${hue},80%,${_wireLight})`;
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
    path.style.pointerEvents='stroke';
    // Invisible wide hit-path for easy clicking
    const hitPath=document.createElementNS('http://www.w3.org/2000/svg','path');
    hitPath.setAttribute('d',dStr);
    hitPath.classList.add('hit-path');
    hitPath.setAttribute('data-hit-cid',c.id);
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
    if(c.id===selectedConnId||sameNetConnIds.has(c.id)||_isSelInst(c.srcInst)||_isSelInst(c.dstInst)){
      path.style.opacity=c.id===selectedConnId?'1':'0.88';
      const marker=path.getAttribute('marker-end');
      if(marker)path.setAttribute('marker-end',marker.replace('url(#','url(#sel-'));
      deferredPaths.push(hitPath);
      deferredPaths.push(path);
      if(invBubble)deferredPaths.push(invBubble);
    }else if(isCR&&clkRstStyle==='dim'){
      path.style.opacity='0.24';
      dimmedBgPaths.push(hitPath,path);
      if(invBubble)dimmedBgPaths.push(invBubble);
    }else{
      connSvg.appendChild(hitPath);
      connSvg.appendChild(path);
      if(invBubble)connSvg.appendChild(invBubble);
    }
  }
  if(dimmedBgPaths.length>0){
    const anchor=connSvg.querySelector('defs.marker-defs')?.nextSibling||connSvg.firstChild;
    for(const el of dimmedBgPaths)connSvg.insertBefore(el,anchor);
  }
  for(const dp of deferredPaths)selConnSvg.appendChild(dp);
  updateAllWaypoints();
  _notifyCanvasDirty({minimap:true,errors:!isDragPreview});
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
    if(typeof guardReadOnly==='function'&&guardReadOnly())return;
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
  (document.getElementById('props-header-title')||document.getElementById('props-header')).textContent='➰ Connection Properties';
  document.querySelectorAll('.instance').forEach(d=>d.classList.remove('selected','multi-selected'));
  // Flash port names at both ends
  document.querySelectorAll('.port-flash').forEach(el=>el.classList.remove('port-flash'));
  const c=connections.find(x=>x.id===cid);
  if(c){
    if(instances[c.dstInst])liftSelectedInstance(c.dstInst);
    const srcDom=document.getElementById('inst-'+c.srcInst);
    const dstDom=document.getElementById('inst-'+c.dstInst);
    const _findDot=(dom,portNm,sl)=>{
      if(!dom)return null;
      if(sl){const exact=dom.querySelector(`.port-dot[data-port="${CSS.escape(portNm)}"][data-slice="${CSS.escape(sl)}"]`);if(exact)return exact;}
      return dom.querySelector('.port-dot[data-port="'+CSS.escape(portNm)+'"]'+(sl?':not([data-slice])':''));
    };
    const srcEl=_findDot(srcDom,c.srcPort,c.srcSlice);if(srcEl){const slot=srcEl.closest('.port-slot');if(slot)slot.querySelector('.port-name')?.classList.add('port-flash');}
    const dstEl=_findDot(dstDom,c.dstPort,c.dstSlice);if(dstEl){const slot=dstEl.closest('.port-slot');if(slot)slot.querySelector('.port-name')?.classList.add('port-flash');}
  }
  renderAllConnections();
  // Show connection properties in right panel (without re-rendering instances)
  const b=document.getElementById('props-body');
  const ci=connections.find(x=>x.id===selectedConnId);
  if(ci&&typeof _renderConnectionPropsHTML==='function'){
    b.innerHTML=_renderConnectionPropsHTML(ci);
    if(typeof isReadOnlyView==='function'&&isReadOnlyView()){
      b.querySelectorAll('input,select,textarea,button:not([data-ro-allow])').forEach(el=>{el.disabled=true;el.style.opacity='0.55';});
    }
  }
}
// requestAnimationFrame-wrapped connection render (for after DOM updates)
let _rafId=null;
function renderAllConnectionsRaf(){
  if(typeof requestAnimationFrame!=='function'||typeof document==='undefined')return;
  if(_rafId)cancelAnimationFrame(_rafId);
  _rafId=requestAnimationFrame(()=>{_rafId=null;renderAllConnections();});
}
