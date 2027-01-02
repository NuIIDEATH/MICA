// ====== render.js ======
// ============================================================
// RIGHT PANEL
// ============================================================
function updateProps(){
  if(typeof document==='undefined')return;
  const b=document.getElementById('props-body');
  if(!b)return;
  const ids=getSelectedIds();
  const selInsts=[...ids].map(i=>instances[i]).filter(Boolean);
  if(selInsts.length>1){
    (document.getElementById('props-header-title')||document.getElementById('props-header')).textContent=`📦 Batch Properties (${selInsts.length} instances)`;
    b.innerHTML=_renderBatchPropsHTML(selInsts);
    if(typeof _initBatchInterconnect==='function')_initBatchInterconnect(b,selInsts);
    if(typeof isReadOnlyView==='function'&&isReadOnlyView())b.querySelectorAll('input:not([data-ro-allow]),select:not([data-ro-allow]),textarea:not([data-ro-allow]),button:not([data-ro-allow])').forEach(el=>{el.disabled=true;el.style.opacity='0.55';});
    return;
  }
  const id=selectedId||[...ids][0];
  if(!id||!instances[id]){
    if(selectedWrapper){
      (document.getElementById('props-header-title')||document.getElementById('props-header')).textContent='📦 Wrapper Properties';
      const w=selectedWrapper;
      const bPorts=typeof computeWrapperBoundaryPorts==='function'?computeWrapperBoundaryPorts(w):[];
      const bPortsHtml=bPorts.length?bPorts.map(ep=>`<div style="display:flex;align-items:center;gap:4px;margin:2px 0;font-size:10px">
        <span style="width:6px;height:6px;border-radius:50%;flex:none;background:var(--port-${ep.direction==='output'?'out':(ep.direction==='input'?'in':'inout')})"></span>
        <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#888" title="${escHtml(ep.autoName)}">${escHtml(ep.autoName)}${ep.width?' '+escHtml(ep.width):''}</span>
        <input type="text" value="${escHtml(Object.hasOwn(w.portRenames||{},ep.autoName)?w.portRenames[ep.autoName]:'')}" placeholder="${escHtml(ep.autoName)}" style="width:105px;font-size:10px;padding:1px 4px" onchange="_setWrapperPortRename('${w.id}','${escHtml(ep.autoName)}',this.value)">
      </div>`).join(''):'<div style="font-size:10px;color:#8a92a0"><i>No boundary ports</i></div>';
      const wParams=w.params||[];
      const wParamsHtml=wParams.map((p,idx)=>`<div style="display:flex;gap:3px;margin:2px 0;align-items:center">
        <input type="text" value="${escHtml(p.name)}" placeholder="NAME" style="flex:1;font-size:10px;padding:1px 4px" onchange="_editWrapperParam('${w.id}',${idx},'name',this.value)">
        <input type="text" value="${escHtml(p.default)}" placeholder="VAL" style="width:65px;font-size:10px;padding:1px 4px" onchange="_editWrapperParam('${w.id}',${idx},'default',this.value)">
        <button class="mica-btn sm ghost danger" onclick="_delWrapperParam('${w.id}',${idx})">✕</button>
      </div>`).join('');
      b.innerHTML=`<label>Wrapper</label>
        <label>Instance Name</label><input type="text" id="prop-inst-name" value="${escHtml(w.instanceName)}" onchange="renameWrapperInstance(this.value)" oninput="checkNameConflict()">
        <label>Module Type</label><input type="text" id="prop-mod-type" value="${escHtml(w.name)}" onchange="renameWrapperType(this.value)" oninput="checkModuleConflict()">
        <div style="display:flex;gap:4px;margin-top:6px"><button class="mica-btn" style="flex:1;font-size:11px;padding:5px" onclick="toggleWrapperCollapse('${w.id}')">${w.collapsed?'▶ Expand Black-Box':'▼ Collapse to Black-Box'}</button><button class="mica-btn accent" style="font-size:11px;padding:5px 8px" onclick="exportWrapperSubtree('${w.id}')" title="Export self-contained .sv + .mica.json ZIP">💾 Export Wrapper</button></div>
        <label style="margin-top:8px">Boundary Ports (${bPorts.length})</label>
        <div style="max-height:150px;overflow-y:auto;border:1px solid var(--border);border-radius:4px;padding:4px;background:var(--bg1)">${bPortsHtml}</div>
        <label style="margin-top:8px;display:flex;justify-content:space-between;align-items:center"><span>Parameters (${wParams.length})</span><button class="mica-btn sm" onclick="_addWrapperParam('${w.id}')">+ Add Param</button></label>
        <div>${wParamsHtml}</div>
        <label style="margin-top:8px">Contains</label>
        <div style="font-size:11px">${wrapperTotalInsts(w)} instance(s)</div>
        ${[...w.instances].map(memberId=>{
          const i=instances[memberId];
          return i?`<div style="font-size:10px;padding:2px 0">📦 ${escHtml(i.instanceName)} (${escHtml(i.moduleName)})</div>`:'';
        }).join('')}
        <button class="mica-btn danger-solid" style="margin-top:8px;width:100%" onclick="deleteWrapper(selectedWrapper);selectedWrapper=null;updateProps();">🗑 Delete Wrapper</button>`;
      if(typeof isReadOnlyView==='function'&&isReadOnlyView())b.querySelectorAll('input,select,textarea,button').forEach(el=>{el.disabled=true;el.style.opacity='0.55';});
      return;
    }
    if(selectedConnId){
      (document.getElementById('props-header-title')||document.getElementById('props-header')).textContent='➰ Connection Properties';
      const c=connections.find(x=>x.id===selectedConnId);
      if(c){
        b.innerHTML=_renderConnectionPropsHTML(c);
        if(typeof isReadOnlyView==='function'&&isReadOnlyView())b.querySelectorAll('input,select,textarea,button:not([data-ro-allow])').forEach(el=>{el.disabled=true;el.style.opacity='0.55';});
        return;
      }
    }
    (document.getElementById('props-header-title')||document.getElementById('props-header')).textContent='⚙ Properties';
    b.innerHTML=`<div style="color:#8a92a0;text-align:center;padding:40px 0">Select an instance<br>to view properties</div>`;return;
  }
  const inst=instances[id];
  const connectedPorts=inst.getConnectedPorts();
  (document.getElementById('props-header-title')||document.getElementById('props-header')).textContent=inst.moduleKey.startsWith('__user__::')?'🎨 User Instance Properties':'💠 Instance Properties';
  const isUserMod=inst.moduleKey.startsWith('__user__::');
  const instModDef=typeof parser!=='undefined'?parser.modules[inst.moduleKey]:null;
  const roView=typeof isReadOnlyView==='function'&&isReadOnlyView();
  const wrapActionsHtml=instModDef?.wrapData?`<div style="margin:6px 0;padding:6px;border:1px solid rgba(97,175,239,.35);border-radius:5px;background:rgba(97,175,239,.06)">
    <div style="font-size:10px;font-weight:600;margin-bottom:5px;display:flex;align-items:center;gap:4px">📦 Wrap Module <span class="badge-json">JSON</span></div>
    <div style="display:flex;gap:4px">
      <button class="mica-btn sm accent" style="flex:1" data-ro-allow="1" onclick="enterWrapDrillDown('${escHtml(inst.id)}')">🔍 Inspect Internal</button>
      ${roView?'':`<button class="mica-btn sm" style="flex:1" onclick="unpackWrapToLocal('${escHtml(inst.id)}')">🔓 Unpack to Wrapper</button>`}
    </div>
  </div>`:'';
  let h=`<label>Instance Name</label><input type="text" id="prop-inst-name" value="${escHtml(inst.instanceName)}" onchange="renameFromProp()" oninput="checkNameConflict()">
    <label>Module Type</label><div style="display:flex;gap:4px"><input type="text" id="prop-mod-type" value="${escHtml(inst.moduleName)}"${isUserMod?' oninput="checkModuleConflict()" onchange="renameUserModule()"':''}${isUserMod?'':' disabled style="opacity:.6"'}>${isUserMod?'':'<button id="btn-mod-lock" style="font-size:11px;background:var(--bg2);color:var(--text);border:1px solid var(--border);border-radius:3px;cursor:pointer;padding:1px 6px;flex-shrink:0" onmousedown="toggleModuleLock();event.preventDefault()" title="Unlock to change module type" data-state="locked">🔒</button>'}</div>${wrapActionsHtml}`;
  // Instance parameter overrides
  if(Object.keys(inst.params).length>0){
    h+='<label>Parameters</label>';
    for(const [k,v] of Object.entries(inst.params)){
      h+=`<div class="param-row"><span class="param-name">${escHtml(k)}</span><input type="text" value="${escHtml(v)}" onchange="changeParam('${escHtml(k)}',this.value)"></div>`;
    }
  }
  // Clocks card
  const allUngrouped=inst.ports.filter(p=>{
    for(const g of inst.portGroups)if(g.portNames.includes(p.name))return false;
    return !inst.clocks.includes(p.name)&&!inst.resets.includes(p.name);
  });
  h+=`<div class="group-card ${inst._clkOpen!==false?'open':''}">
    <div class="group-header" style="cursor:pointer" onclick="var v=instances[selectedId]._clkOpen;instances[selectedId]._clkOpen=v===undefined?false:!v;updateProps();"><span style="font-size:10px;color:var(--port-clk);margin-right:4px">◷</span><span class="group-name">Clocks</span>
      <span style="font-size:9px;color:#8a92a0;margin-left:auto;margin-right:4px">${inst.clocks.length}p</span>
      <select style="width:72px;font-size:10px;padding:0;background:var(--bg2);color:var(--text);border:1px solid var(--border);border-radius:3px" onclick="event.stopPropagation()" onchange="addToClock(this.value);this.value=''" title="Add clock"><option value="">+</option>${allUngrouped.map(p=>`<option value="${escHtml(p.name)}">${escHtml(p.name)}</option>`).join('')}</select>
    </div>
    <div class="group-body">`;
  if(inst.clocks.length===0&&(!inst.clockGroups||inst.clockGroups.length===0))h+=`<div class="group-port" style="color:#8a92a0"><i>none</i></div>`;
  // Ungrouped clocks
  for(const cn of inst.clocks){
    if(inst.clockGroups&&inst.clockGroups.some(g=>g.portNames.includes(cn)))continue;
    const cp=inst.ports.find(p=>p.name===cn);const cCon=connectedPorts.has(cn);const cGrp=inst.portGroups.find(g=>g.portNames.includes(cn));
    h+=`<div class="group-port" style="display:flex;align-items:center;gap:4px"><span class="gp-dot" style="background:var(--port-${cp?.direction==='output'?'out':'in'});${cCon?'box-shadow:0 0 0 2px var(--success)':''}"></span><span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escHtml(cn)}${cGrp?`<br><span style="color:#8a92a0;font-size:9px">${getProtoIcon(cGrp)[0]} ${escHtml(cGrp.name)}</span>`:''}${(()=>{const p=inst.getPort(cn);if(!p)return'';return '<span style="font-size:9px;color:var(--accent2)">'+((p.dimensions||[]).map(d=>'['+escHtml(d)+']').join(''))+'</span>';})()}${_tieIcon(inst,cp)}</span>${(()=>{const p=inst.getPort(cn);if(!p)return'';return '<span style="font-size:9px;color:#888;flex-shrink:0">'+(p.type?escHtml(p.type):'')+'</span><span style="font-size:9px;color:#8a92a0;flex-shrink:0;text-align:right">'+(p.width?escHtml(p.width):'')+'</span>';})()}
      <button style="margin-left:auto;font-size:9px;color:#888;background:none;border:none;cursor:pointer;flex-shrink:0" onmouseover="this.style.color='var(--danger)'" onmouseout="this.style.color='#888'" onclick="rmFromClock('${escHtml(cn)}')">✕</button></div>`;
  }
  // Clock sub-groups
  if(inst.clockGroups){
    for(const cg of inst.clockGroups){
      h+=`<div style="font-size:10px;color:var(--port-clk);font-weight:600;padding:2px 0 0 4px;border-top:1px solid var(--border);margin-top:2px">⏱ ${escHtml(cg.name)} <span style="color:#8a92a0;font-weight:400">(${cg.portNames.length})</span></div>`;
      for(const cn of cg.portNames){
        const cp=inst.ports.find(p=>p.name===cn);const cCon=connectedPorts.has(cn);
        h+=`<div class="group-port" style="display:flex;align-items:center;gap:4px"><span class="gp-dot" style="background:var(--port-${cp?.direction==='output'?'out':'in'});${cCon?'box-shadow:0 0 0 2px var(--success)':''}"></span><span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escHtml(cn)}${(()=>{const p=inst.getPort(cn);if(!p)return'';return '<span style="font-size:9px;color:var(--accent2)">'+((p.dimensions||[]).map(d=>'['+escHtml(d)+']').join(''))+'</span>';})()}</span>${(()=>{const p=inst.getPort(cn);if(!p)return'';return '<span style="font-size:9px;color:#888;flex-shrink:0">'+(p.type?escHtml(p.type):'')+'</span><span style="font-size:9px;color:#8a92a0;flex-shrink:0;text-align:right">'+(p.width?escHtml(p.width):'')+'</span>';})()}
          <button style="margin-left:auto;font-size:9px;color:#888;background:none;border:none;cursor:pointer;flex-shrink:0" onmouseover="this.style.color='var(--danger)'" onmouseout="this.style.color='#888'" onclick="rmFromClock('${escHtml(cn)}')">✕</button></div>`;
      }
    }
  }
  h+=`</div></div>`;
  // Resets card
  h+=`<div class="group-card ${inst._rstOpen!==false?'open':''}">
    <div class="group-header" style="cursor:pointer" onclick="var v=instances[selectedId]._rstOpen;instances[selectedId]._rstOpen=v===undefined?false:!v;updateProps();"><span style="font-size:10px;color:var(--port-rst);margin-right:4px">↺</span><span class="group-name">Resets</span>
      <span style="font-size:9px;color:#8a92a0;margin-left:auto;margin-right:4px">${inst.resets.length}p</span>
      <select style="width:72px;font-size:10px;padding:0;background:var(--bg2);color:var(--text);border:1px solid var(--border);border-radius:3px" onclick="event.stopPropagation()" onchange="addToReset(this.value);this.value=''" title="Add reset"><option value="">+</option>${allUngrouped.map(p=>`<option value="${escHtml(p.name)}">${escHtml(p.name)}</option>`).join('')}</select>
    </div>
    <div class="group-body">`;
  if(inst.resets.length===0&&(!inst.resetGroups||inst.resetGroups.length===0))h+=`<div class="group-port" style="color:#8a92a0"><i>none</i></div>`;
  // Ungrouped resets
  for(const rn of inst.resets){
    if(inst.resetGroups&&inst.resetGroups.some(g=>g.portNames.includes(rn)))continue;
    const rp=inst.ports.find(p=>p.name===rn);const rCon=connectedPorts.has(rn);const rGrp=inst.portGroups.find(g=>g.portNames.includes(rn));
    const rPolBtn=rp?`<button type="button" class="pol-badge ${rp._meta?.activeLow?'low':''}" title="Toggle active-low polarity (${rp._meta?.activeLow?'Active-Low':'Active-High'})" onclick="event.stopPropagation();togglePortActiveLow('${inst.id}','${_escJsAttr(rn)}')">${rp._meta?.activeLow?'L':'H'}</button>`:'';
    h+=`<div class="group-port" style="display:flex;align-items:center;gap:4px"><span class="gp-dot" style="background:var(--port-${rp?.direction==='output'?'out':'in'});${rCon?'box-shadow:0 0 0 2px var(--success)':''}"></span><span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escHtml(rn)}${rGrp?`<br><span style="color:#8a92a0;font-size:9px">${getProtoIcon(rGrp)[0]} ${escHtml(rGrp.name)}</span>`:''}${(()=>{const p=inst.getPort(rn);if(!p)return'';return '<span style="font-size:9px;color:var(--accent2)">'+((p.dimensions||[]).map(d=>'['+escHtml(d)+']').join(''))+'</span>';})()}${_tieIcon(inst,rp)}</span>${(()=>{const p=inst.getPort(rn);if(!p)return'';return '<span style="font-size:9px;color:#888;flex-shrink:0">'+(p.type?escHtml(p.type):'')+'</span><span style="font-size:9px;color:#8a92a0;flex-shrink:0;text-align:right">'+(p.width?escHtml(p.width):'')+'</span>';})()}${rPolBtn}
      <button style="margin-left:auto;font-size:9px;color:#888;background:none;border:none;cursor:pointer;flex-shrink:0" onmouseover="this.style.color='var(--danger)'" onmouseout="this.style.color='#888'" onclick="rmFromReset('${escHtml(rn)}')">✕</button></div>`;
  }
  // Reset sub-groups
  if(inst.resetGroups){
    for(const rg of inst.resetGroups){
      h+=`<div style="font-size:10px;color:var(--port-rst);font-weight:600;padding:2px 0 0 4px;border-top:1px solid var(--border);margin-top:2px">🔄 ${escHtml(rg.name)} <span style="color:#8a92a0;font-weight:400">(${rg.portNames.length})</span></div>`;
      for(const rn of rg.portNames){
        const rp=inst.ports.find(p=>p.name===rn);const rCon=connectedPorts.has(rn);
        const rPolBtn=rp?`<button type="button" class="pol-badge ${rp._meta?.activeLow?'low':''}" title="Toggle active-low polarity (${rp._meta?.activeLow?'Active-Low':'Active-High'})" onclick="event.stopPropagation();togglePortActiveLow('${inst.id}','${_escJsAttr(rn)}')">${rp._meta?.activeLow?'L':'H'}</button>`:'';
        h+=`<div class="group-port" style="display:flex;align-items:center;gap:4px"><span class="gp-dot" style="background:var(--port-${rp?.direction==='output'?'out':'in'});${rCon?'box-shadow:0 0 0 2px var(--success)':''}"></span><span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escHtml(rn)}${(()=>{const p=inst.getPort(rn);if(!p)return'';return '<span style="font-size:9px;color:var(--accent2)">'+((p.dimensions||[]).map(d=>'['+escHtml(d)+']').join(''))+'</span>';})()}</span>${(()=>{const p=inst.getPort(rn);if(!p)return'';return '<span style="font-size:9px;color:#888;flex-shrink:0">'+(p.type?escHtml(p.type):'')+'</span><span style="font-size:9px;color:#8a92a0;flex-shrink:0;text-align:right">'+(p.width?escHtml(p.width):'')+'</span>';})()}${rPolBtn}
          <button style="margin-left:auto;font-size:9px;color:#888;background:none;border:none;cursor:pointer" onmouseover="this.style.color='var(--danger)'" onmouseout="this.style.color='#888'" onclick="rmFromReset('${escHtml(rn)}')">✕</button></div>`;
      }
    }
  }
  h+=`</div></div>`;
  // Port Groups - sort: expanded (visible) first, then collapsed
  h+=`<label>Port Groups <button style="font-size:10px;margin-left:2px;background:var(--bg2);color:var(--text);border:1px solid var(--border);border-radius:3px;cursor:pointer;padding:1px 5px;line-height:1.4" onmouseover="this.style.background='var(--hv)'" onmouseout="this.style.background='var(--bg2)'" onclick="event.stopPropagation();toggleAllPanelGroups()" title="Expand/Collapse groups in right panel">${getPanelGroupToggleIcon(inst)}</button></label>`;
  const sortedGroups=[...inst.portGroups].filter(g=>g.portNames.length>=2||g._userCreated);
  const displayedByGroup={};
  const portOwner={};
  const seen=new Set();
  for(const grp of inst.portGroups){
    if(grp.portNames.length<2&&!grp._userCreated)continue;
    const idx=inst.portGroups.indexOf(grp);
    if(grp.slotMeta){
      const dispNames=[...new Set(grp.portNames)];
      displayedByGroup[idx]=new Set(dispNames);
      for(const n of dispNames)seen.add(n);
      continue;
    }
    const dispNames=[];for(const n of grp.portNames){if(!seen.has(n)){seen.add(n);dispNames.push(n);}}
    displayedByGroup[idx]=new Set(dispNames);
    for(const n of dispNames)portOwner[n]=grp.name;
  }
  for(const g of sortedGroups){
    if(g._collapsed===undefined)g._collapsed=false;
    if(g._open===undefined)g._open=true;
    const visible=!g._collapsed;
    const grpIdx=inst.portGroups.indexOf(g);
    const shown=(displayedByGroup[grpIdx]||new Set()).size;
    if(shown===0&&!g._userCreated)continue;
    const ownPorts=displayedByGroup[grpIdx]||new Set();
    h+=`<div class="group-card ${g._open!==false?'open':''}">
      <div class="group-header" data-panel-group="${escHtml(g.name)}" onclick="togglePanelGroup('${_escJsAttr(g.name)}')">
        <span style="display:inline-block;font-size:9px;cursor:grab;color:#888;margin-right:2px;padding:0 2px;user-select:none" onmousedown="event.stopPropagation();startGroupReorder(event,'${_escJsAttr(g.name)}')" title="Drag to reorder">⋮⋮</span>
        <span style="display:inline-block;font-size:9px;color:${visible?'var(--success)':'#555'};margin-right:4px">${visible?'▼':'▶'}</span>
        <span class="group-name">${getProtoIcon(g)[0]} ${g._userCreated?`<input type="text" value="${escHtml(g.name)}" style="font-size:11px;font-weight:600;font-family:inherit;background:transparent;color:var(--text-bright);border:none;border-bottom:1px dashed var(--border);outline:none;width:120px;padding:0 2px" onclick="event.stopPropagation()" onchange="renamePortGroupUI('${inst.id}','${_escJsAttr(g.name)}',this.value)">`:`<span class="group-name-text">${escHtml(g.name)}</span><button type="button" style="font-size:9px;color:#888;background:none;border:none;cursor:pointer;padding:0 2px;line-height:1" title="Rename group" onclick="event.stopPropagation();startInlineGroupRename(this.previousElementSibling,'${inst.id}','${_escJsAttr(g.name)}')">✏️</button>`}</span>${g.protocol?`<span class="group-role ${g.role||''}">${g.role||'--'}</span>`:''}
        <span style="font-size:9px;color:${g.protocol||g._userCreated?'var(--accent)':'#666'}">${getProtoIcon(g)[1]}</span>
        <span style="font-size:9px;color:${shown<g.portNames.length?'var(--accent2)':'#666'}">${shown}/${g.portNames.length}p</span>
        <button style="font-size:9px;color:#888;background:none;border:none;cursor:pointer;margin-left:2px;line-height:1;display:${g._open!==false?'none':'inline'}" onmouseover="this.style.color='var(--danger)'" onmouseout="this.style.color='#888'" title="Clear connections in this group" onclick="event.stopPropagation();clearGroupConns('${_escJsAttr(g.name)}')">⛓️‍💥</button>
        <button style="font-size:9px;color:#888;background:none;border:none;cursor:pointer;margin-left:2px;line-height:1;display:${g._open!==false?'none':'inline'}" onmouseover="this.style.color='var(--danger)'" onmouseout="this.style.color='#888'" title="Delete this group" onclick="event.stopPropagation();delGrp('${_escJsAttr(g.name)}')">🗑️</button></div>
      <div class="group-body">
        ${[...new Set(g.portNames)].map(n=>{const owned=ownPorts.has(n);const port=inst.getPort(n);const sl=g.slotMeta?.portSlices?.[n]||null;const d=(port?.dimensions||[]).map(dim=>'['+dim+']').join('');const slTag=sl?'<span style="font-size:9px;color:var(--accent2);margin-left:2px">'+escHtml(sl)+'</span>':'';let label='<span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">'+escHtml(n)+slTag+'<span style="font-size:9px;color:var(--accent2)">'+escHtml(d)+'</span>'+_tieIcon(inst,port)+'</span>';const isStructPort=_canExpandStructPort(port);const stBtn=isStructPort?`<button style="font-size:9px;color:var(--accent);background:none;border:none;cursor:pointer;flex-shrink:0" title="Expand packed struct (${escHtml(port.type)}) into unpack/pack User Module" onclick="event.stopPropagation();expandStructPortUI('${inst.id}','${_escJsAttr(n)}')">📦</button>`:'';const polBtn=(port&&port.direction!=='interface')?`<button type="button" class="pol-badge ${port._meta?.activeLow?'low':''}" title="Toggle active-low polarity (${port._meta?.activeLow?'Active-Low':'Active-High'})" onclick="event.stopPropagation();togglePortActiveLow('${inst.id}','${_escJsAttr(n)}')">${port._meta?.activeLow?'L':'H'}</button>`:'';const t=port?.type?'<span style="font-size:9px;color:#888;flex-shrink:0">'+escHtml(port.type)+'</span>':'';const w=port?.width?'<span style="font-size:9px;color:#8a92a0;flex-shrink:0;text-align:right">'+escHtml(port.width)+'</span>':'';label+=t+w;if(!owned){const onr=portOwner[n];label+=' <span style="cursor:pointer;color:var(--accent2)" onclick="event.stopPropagation();rmFromGrp(\''+_escJsAttr(onr||'')+'\',\''+_escJsAttr(n)+'\');updateProps();renderAllInstances();" title="Move to '+escHtml(g.name)+'">🔄 '+escHtml(onr||'?')+'</span>';}const op=owned?'':'opacity:.4';const isConnDot=sl?(connections.some(c=>(c.srcInst===inst.id&&c.srcPort===n&&(c.srcSlice===sl||!c.srcSlice))||(c.dstInst===inst.id&&c.dstPort===n&&(c.dstSlice===sl||!c.dstSlice)))||(inst._constSlices?.[n]||[]).some(x=>x.slice===sl)||(inst._sliceTopTies?.[n]||[]).some(x=>x.slice===sl)||!!inst._ties?.[n]):connectedPorts.has(n);return '<div class="group-port" style="display:flex;align-items:center;gap:4px;'+op+'"><span class="gp-dot" style="background:var(--port-'+(inst.getPort(n)?.direction==='output'?'out':'in')+');'+(isConnDot?'box-shadow:0 0 0 2px var(--success)':'')+'"></span>'+label+stBtn+polBtn+'<button style="margin-left:auto;font-size:9px;color:var(--danger);background:none;border:none;cursor:pointer;flex-shrink:0" onclick="rmFromGrp(\''+_escJsAttr(g.name)+'\',\''+_escJsAttr(n)+'\')">✕</button></div>';}).join('')}
        <div style="position:relative;margin-top:4px">
          <span style="position:absolute;left:8px;top:50%;transform:translateY(-50%);font-size:10px;color:var(--accent);pointer-events:none;z-index:1">🔎</span>
          <input type="text" placeholder="Ungrouped filter..." style="width:100%;font-size:10px;padding:5px 8px 5px 24px;background:var(--bg);color:var(--text);border:1px solid var(--border);border-radius:5px;outline:none;box-sizing:border-box;transition:border-color .15s" onfocus="this.style.borderColor='var(--accent)';const list=this.parentElement.parentElement.querySelector('.add-port-list');list.style.display='block';const items=list.querySelectorAll('[data-signal]');const re=this.value?_safeRegExp(this.value,'i'):null;for(const c of items)c.style.display=re?re.test(c.dataset.signal)?'flex':'none':'flex'" oninput="const list=this.parentElement.parentElement.querySelector('.add-port-list');const items=list.querySelectorAll('[data-signal]');const re=this.value?_safeRegExp(this.value,'i'):null;for(const c of items)c.style.display=re?re.test(c.dataset.signal)?'flex':'none':'flex'" onblur="this.style.borderColor='var(--border)';setTimeout(()=>{const list=this.parentElement.parentElement.querySelector('.add-port-list');if(!list.contains(document.activeElement))list.style.display='none';},150)" onkeydown="if(event.key==='Enter'){event.preventDefault();const re=this.value?_safeRegExp(this.value,'i'):null;const list=this.parentElement.parentElement.querySelector('.add-port-list');const items=list.querySelectorAll('[data-signal]');for(const c of items)if(c.style.display!=='none'){if(!re||re.test(c.dataset.signal)){addToGrp('${_escJsAttr(g.name)}',c.dataset.signal);}}updateProps();}">
        </div>
        <div class="add-port-list" style="display:none;border:1px solid var(--border);border-radius:5px;margin-top:3px;overflow:hidden;background:var(--bg)" data-group="${escHtml(g.name)}">
          <div style="padding:4px 6px;display:flex;gap:4px;align-items:center;background:var(--bg2);color:var(--text);border-bottom:1px solid var(--border)">
            <button style="font-size:10px;font-weight:600;background:var(--accent);color:#fff;border:none;border-radius:3px;cursor:pointer;padding:3px 8px;background:var(--accent);color:#fff;border:none" onclick="const list=this.parentElement.parentElement;const gn=list.dataset.group;const items=list.querySelectorAll('[data-signal]');for(const c of items)if(c.style.display!=='none'&&c.querySelector('input')&&c.querySelector('input').checked){addToGrp(gn,c.dataset.signal);c.querySelector('input').checked=false;}updateProps();">+ Add Port</button>
            <span style="flex:1"></span>
            <button style="font-size:9px;background:var(--bg);color:var(--text);border:1px solid var(--border);border-radius:3px;cursor:pointer;padding:2px 6px" onmouseover="this.style.background='var(--hv)'" onmouseout="this.style.background='var(--bg)'" onclick="const list=this.parentElement.parentElement;const items=list.querySelectorAll('[data-signal]');for(const c of items)if(c.style.display!=='none'){c.querySelector('input').checked=true;}">All</button>
            <button style="font-size:9px;background:var(--bg);color:var(--text);border:1px solid var(--border);border-radius:3px;cursor:pointer;padding:2px 6px" onmouseover="this.style.background='var(--hv)'" onmouseout="this.style.background='var(--bg)'" onclick="const list=this.parentElement.parentElement;const items=list.querySelectorAll('[data-signal]');for(const c of items)if(c.style.display!=='none'){c.querySelector('input').checked=false;}">None</button></div>
          <div style="max-height:140px;overflow-y:auto;overflow-x:hidden">
          ${(()=>{const avail=inst.ports.filter(p=>{if(g.portNames.includes(p.name))return false;for(const x of inst.portGroups){if(x===g)continue;if(x.portNames.includes(p.name))return false;}return !inst.clocks.includes(p.name)&&!inst.resets.includes(p.name);});return avail.length?avail.map(p=>`<label style="display:flex;align-items:center;gap:8px;padding:4px 10px;font-size:10px;cursor:pointer;margin:0;border-bottom:1px solid var(--border);background:var(--bg1);color:var(--text)" onmouseover="this.style.background='var(--hover)'" onmouseout="this.style.background='var(--bg1)'" data-signal="${escHtml(p.name)}"><input type="checkbox" style="margin:0;accent-color:var(--accent);flex-shrink:0"><span class="gp-dot" style="background:var(--port-${p.direction==='output'?'out':'in'});width:6px;height:6px;border-radius:50%;flex-shrink:0"></span><span style="flex:1">${escHtml(p.name)}</span></label>`).join(''):`<div style="text-align:center;padding:12px 8px;font-size:10px;color:#8a92a0">No signals available</div>`})()}</div>
        </div>
        <div style="display:flex;gap:4px;margin-top:3px">
          ${g.protocol?`<select onchange="setGRole('${_escJsAttr(g.name)}',this.value)" style="font-size:10px">
            <option value="">Role:auto</option><option value="master" ${g.role==='master'?'selected':''}>Master</option><option value="slave" ${g.role==='slave'?'selected':''}>Slave</option><option value="monitor" ${g.role==='monitor'?'selected':''}>Monitor</option></select>`:''}
        </div>
        <div style="display:flex;gap:4px;flex-wrap:wrap;margin-top:6px;padding-top:4px;border-top:1px solid var(--border)">
          <button class="mica-btn sm" onclick="promoteGroupToTop('${inst.id}','${_escJsAttr(g.name)}')">🔝 Top</button>
          <button class="mica-btn sm" onclick="tieGroupZero('${inst.id}','${_escJsAttr(g.name)}')">0️⃣ Tie 0</button>
          ${g.slotMeta
            ? `<button class="mica-btn sm" onclick="toggleSlotOrderUI('${inst.id}','${_escJsAttr(g.name)}')" title="Toggle LSB/MSB slot order">⇅ ${g.slotMeta.order==='msb'?'MSB':'LSB'}</button>
               <button class="mica-btn sm" onclick="mergeGroupSlotsUI('${inst.id}','${_escJsAttr(g.name)}')" title="Merge virtual slots back into single group">🔗 Merge Slots</button>`
            : `<button class="mica-btn sm" onclick="splitGroupSlotsUI('${inst.id}','${_escJsAttr(g.name)}')" title="Split flattened bus into N virtual slots">✂️ Split Slots</button>`}
          <button class="mica-btn sm danger" onclick="delGrp('${_escJsAttr(g.name)}')">🗑️ Delete Group</button>
          <button class="mica-btn sm danger" onclick="clearGroupConns('${_escJsAttr(g.name)}')">⛓️‍💥 Clear Connections</button>
        </div>
      </div></div>`;
  }
  // Ungrouped signals — compact inline or expanded card
  const ung=allUngrouped.filter(p=>p.direction!=='interface');
  const ungIn=ung.filter(p=>p.direction!=='output'),ungOut=ung.filter(p=>p.direction==='output');
  const ungTotal=ungIn.length+ungOut.length;
  const ungOpen=inst._ungOpen===true;
  const ungVis=ungTotal>0&&!ungOpen;
  h+=`<div style="display:flex;gap:4px;margin-top:4px"><button style="white-space:nowrap;font-size:11px;background:var(--bg2);color:var(--text);border:1px solid var(--border);border-radius:3px;cursor:pointer;padding:2px 8px" onmouseover="this.style.background='var(--hv)'" onmouseout="this.style.background='var(--bg2)'" onclick="addNewGroup()">+ New Group</button><button style="flex:1;font-size:11px;background:var(--bg2);color:var(--text);border:1px solid var(--border);border-radius:3px;cursor:pointer;padding:2px 8px;display:${ungVis?'flex':'none'};justify-content:space-between" onmouseover="this.style.background='var(--hv)'" onmouseout="this.style.background='var(--bg2)'" onclick="instances[selectedId]._ungOpen=true;updateProps()"><span>🧶 Ungrouped Signals</span> <span style="color:#888">${ungIn.length}in/${ungOut.length}out</span></button></div>`;
  if(ungTotal>0&&ungOpen){
    h+=`<div class="group-card open" style="margin-top:4px">
      <div class="group-header" style="cursor:pointer" onclick="instances[selectedId]._ungOpen=false;updateProps()">
        <span class="group-name" style="font-size:10px">🧶 Ungrouped Signals</span>
        <span style="font-size:9px;color:#8a92a0;margin-left:auto">${ungIn.length} in / ${ungOut.length} out</span>
      </div>
      <div class="group-body">`;
    for(const p of ungIn){
        const isSt=_canExpandStructPort(p);
        const stBtn=isSt?`<button style="font-size:9px;color:var(--accent);background:none;border:none;cursor:pointer;flex-shrink:0" title="Expand packed struct (${escHtml(p.type)})" onclick="event.stopPropagation();expandStructPortUI('${inst.id}','${_escJsAttr(p.name)}')">📦</button>`:'';
        const polBtn=`<button type="button" class="pol-badge ${p._meta?.activeLow?'low':''}" title="Toggle active-low polarity (${p._meta?.activeLow?'Active-Low':'Active-High'})" onclick="event.stopPropagation();togglePortActiveLow('${inst.id}','${_escJsAttr(p.name)}')">${p._meta?.activeLow?'L':'H'}</button>`;
        h+=`<div class="group-port"><span class="gp-dot" style="background:var(--port-in);${connectedPorts.has(p.name)?'box-shadow:0 0 0 2px var(--success)':''}"></span>
          <span style="flex:1;font-size:10px">${escHtml(p.name)}${_tieIcon(inst,p)}</span>
          <span style="font-size:9px;color:#888">${p.type||''} ${p.width||''}</span>${stBtn}${polBtn}</div>`;
      }
      for(const p of ungOut){
        const isSt=_canExpandStructPort(p);
        const stBtn=isSt?`<button style="font-size:9px;color:var(--accent);background:none;border:none;cursor:pointer;flex-shrink:0" title="Expand packed struct (${escHtml(p.type)})" onclick="event.stopPropagation();expandStructPortUI('${inst.id}','${_escJsAttr(p.name)}')">📦</button>`:'';
        const polBtn=`<button type="button" class="pol-badge ${p._meta?.activeLow?'low':''}" title="Toggle active-low polarity (${p._meta?.activeLow?'Active-Low':'Active-High'})" onclick="event.stopPropagation();togglePortActiveLow('${inst.id}','${_escJsAttr(p.name)}')">${p._meta?.activeLow?'L':'H'}</button>`;
        h+=`<div class="group-port"><span class="gp-dot" style="background:var(--port-out);${connectedPorts.has(p.name)?'box-shadow:0 0 0 2px var(--success)':''}"></span>
          <span style="flex:1;font-size:10px">${escHtml(p.name)}${_tieIcon(inst,p)}</span>
          <span style="font-size:9px;color:#888">${p.type||''} ${p.width||''}</span>${stBtn}${polBtn}</div>`;
      }
      h+=`</div></div>`;
  }
  // Ties — compute wired ports once (actual connections, ignoring ties)
  const wiredPorts=new Set();
  for(const c of connections){
    if(c.srcInst===inst.id)wiredPorts.add(c.srcPort);
    if(c.dstInst===inst.id)wiredPorts.add(c.dstPort);
  }
  // Tie Values (check actual wires only) - skip for interface instances
  // [audit P1-10 + Phase 2.3] Hoist usedTops, topRefMap, and instEvalParams once for both uncIn & uncOut
  const isIf=!!parser.modules[inst.moduleKey]?.isInterface;
  const instEvalParams=inst.getEvalParams();
  const usedTops=new Set();
  const topRefMap=new Map();
  if(!isIf){
    for(const [iid,iinst] of Object.entries(instances)){
      for(const pp of iinst.ports){
        const t=iinst._ties[pp.name]||'';
        if(t.startsWith('top:')){
          const nm=t.slice(4);
          usedTops.add(nm);
          if(!topRefMap.has(nm))topRefMap.set(nm,[]);
          topRefMap.get(nm).push({iid,name:pp.name,instName:iinst.instanceName,dir:pp.direction,isExpose:false});
        }
        const ex=iinst._exposeTop?.[pp.name];
        if(ex){
          usedTops.add(ex);
          if(!topRefMap.has(ex))topRefMap.set(ex,[]);
          topRefMap.get(ex).push({iid,name:pp.name,instName:iinst.instanceName,dir:'output',isExpose:true});
        }
        for(const st of (iinst._sliceTopTies?.[pp.name]||[])){
          if(!st?.topName)continue;
          usedTops.add(st.topName);
          if(!topRefMap.has(st.topName))topRefMap.set(st.topName,[]);
          topRefMap.get(st.topName).push({iid,name:pp.name,instName:iinst.instanceName,dir:pp.direction,isExpose:false});
        }
      }
    }
  }
  if(!isIf){
  const tieUncs=inst.ports.filter(p=>!wiredPorts.has(p.name)&&!_hasSliceBinding(inst,p.name)&&p.direction!=='output');
  {const dp=inst.getDisplayPorts();const ord={};dp.forEach((p,i)=>ord[p.name]=i);tieUncs.sort((a,right)=>(ord[a.name]??999)-(ord[right.name]??999));}
  // Same-module instances for migration
  const sameMods=[];for(const [iid,i] of Object.entries(instances)){if(iid!=='inst'&&iid!==inst.id&&i.moduleKey===inst.moduleKey)sameMods.push(i);}
  if(tieUncs.length>0){
    const tieInCol=inst._tieInCollapsed!==undefined?inst._tieInCollapsed:(tieUncs.length>40);
    h+=`<div class="tie-section"><div style="display:flex;align-items:center;gap:4px;cursor:pointer" onclick="instances['${inst.id}']._tieInCollapsed=${!tieInCol};updateProps();"><span style="font-size:9px">${tieInCol?'▶':'▼'}</span><label style="margin:0;flex:1;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;cursor:pointer">↳ Tie Value (${tieUncs.length})</label>`;
    if(sameMods.length>0){
      h+=`<select style="flex-shrink:0;width:80px;font-size:9px;background:var(--bg2);color:var(--text);border:1px solid var(--border);border-radius:3px;padding:1px 2px" onclick="event.stopPropagation()" onchange="if(this.value)_migrateTies(this.value);this.value='';updateProps();"><option value="">🚚 Migrate</option>${sameMods.map(m=>`<option value="${m.id}">${escHtml(m.instanceName)}</option>`).join('')}</select>`;
    }
    h+=`</div><div style="display:${tieInCol?'none':'block'}">`;
    h+=`<div style="margin:2px 0;display:flex;gap:3px"><button style="font-size:9px;background:var(--bg2);color:var(--text);border:1px solid var(--border);border-radius:3px;cursor:pointer;padding:1px 5px" onmouseover="this.style.background='var(--hv)'" onmouseout="this.style.background='var(--bg2)'" onclick="bulkTie0()">0️⃣ All 0</button>
      <button style="font-size:9px;background:var(--bg2);color:var(--text);border:1px solid var(--border);border-radius:3px;cursor:pointer;padding:1px 5px" onmouseover="this.style.background='var(--hv)'" onmouseout="this.style.background='var(--bg2)'" onclick="bulkTie1()">1️⃣ All 1</button>
      <button style="font-size:9px;background:var(--bg2);color:var(--text);border:1px solid var(--border);border-radius:3px;cursor:pointer;padding:1px 5px" onmouseover="this.style.background='var(--hv)'" onmouseout="this.style.background='var(--bg2)'" onclick="bulkTop()">🔝 All Top</button>
      <button style="font-size:9px;background:var(--bg2);color:var(--text);border:1px solid var(--border);border-radius:3px;cursor:pointer;padding:1px 5px;margin-left:4px" onmouseover="this.style.background='var(--hv)'" onmouseout="this.style.background='var(--bg2)'" onclick="var s=this.parentElement.nextElementSibling,open=s.style.display==='none';s.style.display=open?'block':'none';if(instances[selectedId])instances[selectedId]._tieRegexOpen=open;">🔎 RegExp</button>
      <button style="font-size:9px;color:#888;background:none;border:none;cursor:pointer;margin-left:4px" onmouseover="this.style.color='var(--danger)'" onmouseout="this.style.color='#888'" onclick="bulkClearTies()">🧹 Clear</button></div>`;
    h+=`<div style="display:${(inst._tieRegex||inst._tieRegexOpen)?'block':'none'};margin:2px 0"><input type="text" id="tie-regex" placeholder="Unconnected filter..." value="${escHtml(inst._tieRegex||'')}" style="width:100%;font-size:10px;padding:5px 8px;background:var(--bg);color:var(--text);border:1px solid var(--border);border-radius:5px;outline:none;transition:border-color .15s" oninput="instances[selectedId]._tieRegex=this.value;_applyTieFilter('in',this.value,this)" onfocus="this.style.borderColor='var(--accent)'" onblur="this.style.borderColor='var(--border)'">
      <input type="text" id="tie-top-pat" placeholder="Top name pattern ($0 full match, $name signal name)" value="${escHtml(inst._tieTopPat||'')}" style="width:100%;font-size:10px;padding:3px 6px;margin-top:2px;background:var(--bg1);color:var(--text);border:1px solid var(--border);border-radius:3px;outline:none" oninput="instances[selectedId]._tieTopPat=this.value" onfocus="this.style.borderColor='var(--accent)'" onblur="this.style.borderColor='var(--border)'"></div>`;
    const tieReIn=_getTieFilterRegex('in');
    const filteredTieIn=tieReIn?tieUncs.filter(p=>tieReIn.test(p.name)):tieUncs;
    const limIn=inst._tieLimitIn||60;
    const shownTieIn=filteredTieIn.slice(0,limIn);
    for(const p of shownTieIn){
      let tv=inst._ties[p.name]||'';
      const w=p.width||'';
      let tie0="1'b0",tie1="1'b1";
      // Use default fill for ports with dims, type, or multi-dim width
      const hasDims=(p.dimensions||[]).length>0;
      const hasType=!!p.type;
      const isMultiDim=w&&w.includes('][');
      if(hasDims){
        tie0=`'{default: '0}`;tie1=`'{default: '1}`;
      }else if(hasType||isMultiDim){
        tie0="'0";tie1="'1";
      }else if(w){
        // Try parameter-aware width resolution first
        const n=_rangeBits(w.replace(/^\[|\]$/g,''),instEvalParams);
        if(n!==null&&n>0){
          tie0=`${n}'b0`;tie1=n===1?"1'b1":`{${n}{1'b1}}`;
        }else{
        // Fallback to regex-based heuristics
        const raw=w.replace(/^\[|\]$/g,'');
        const m=raw.match(/^(\w[\w+\-*\/\s]*?)-?\s*:\s*(\w[\w+\-*\/\s]*)$/);
        if(m){
          const msb=m[1].trim(),lsb=m[2].trim();
      if(lsb==='0'&&/^\d+$/.test(msb)){const bits=parseInt(msb)+1;tie0=`${bits}'b0`;tie1=bits===1?"1'b1":`{${bits}{1'b1}}`;}
          else if(lsb==='0'&&msb.endsWith('-1')){const pname=msb.slice(0,-2).trim();tie0=`{${pname}{1'b0}}`;tie1=`{${pname}{1'b1}}`;}
          else{tie0="'0";tie1="'1";}
        }else{tie0="'0";tie1="'1";}
        }
      }
      // Generate default top name (globally unique)
      let defTop=_topName(inst,p);
      if(usedTops.has(defTop)){let n=1;while(usedTops.has(defTop+'_'+n))n++;defTop+='_'+n;}
      const isTop=tv.startsWith('top:');
      // If param changed, old auto tie value may not match new width → update
      const kind=(inst._tiesKind||{})[p.name];
      if(tv&&tv!==tie0&&tv!==tie1&&!isTop&&tv!=='float'&&(kind==='0'||kind==='1')){
        const newTv=kind==='0'?tie0:tie1;inst._ties[p.name]=newTv;tv=newTv;
      }
      const topName=isTop?tv.slice(4):defTop;
      // [mica4 A1 + audit P1-10] Evaluate topConflict in O(1) only when isTop is true
      let topConflict='';
      if(isTop){
        for(const ref of (topRefMap.get(topName)||[])){
          if(ref.iid===inst.id&&ref.name===p.name)continue;
          if(p.direction==='output'||ref.dir==='output'||p.direction==='interface'||ref.dir==='interface'){
            topConflict=`⚠ conflicts with ${ref.instName}.${ref.name}${ref.isExpose?' (expose)':''}`;break;
          }
        }
      }
      const grp=inst.portGroups.find(g=>g.portNames.includes(p.name));
      const isClk=inst.clocks.includes(p.name),isRst=inst.resets.includes(p.name);
      let tag='';if(isClk)tag=`<br><span style="color:#8a92a0;font-size:9px"><span style="color:var(--port-clk);font-size:11px">◷</span> Clock</span>`;else if(isRst)tag=`<br><span style="color:#8a92a0;font-size:9px"><span style="color:var(--port-rst);font-size:11px">↺</span> Reset</span>`;
      else if(grp)tag=`<br><span style="color:#8a92a0;font-size:9px">${getProtoIcon(grp)[0]} ${escHtml(grp.name)}</span>`;
      h+=`<div class="tie-row" data-signal="${escHtml(p.name)}"><span style="flex:1;font-size:10px">${escHtml(p.name)}${w?' '+w:''}${(p.dimensions||[]).map(d=>'['+escHtml(d)+']').join('')}${tag}</span>
        <select style="width:20px;font-size:10px" onchange="setTieKindSel('${escHtml(p.name)}',this.selectedIndex,this.value);">
          <option value="">--</option>${p.direction==='input'?`<option value="${escHtml(tie0)}" ${tv===tie0?'selected':''}>0</option><option value="${escHtml(tie1)}" ${tv===tie1?'selected':''}>1</option>`:''}
          <option value="top:${escHtml(topName)}" ${isTop?'selected':''}>top</option>
          ${p.direction==='interface'?'':`<option value="user" ${inst._tiesKind&&inst._tiesKind[p.name]==='U'?'selected':''}>user</option>`}</select>
        ${p.direction==='interface'?(isTop?`<input type="text" value="${escHtml(tv.slice(4))}" style="width:120px;font-size:10px" onchange="setTieVal('${escHtml(p.name)}','top:'+this.value);">`:''):(()=>{const isUserTie=inst._tiesKind&&inst._tiesKind[p.name]==='U';const val=isTop?tv.slice(4):tv;return isUserTie||tv?`<input type="text" ${isTop&&p.direction==='input'?'list="mica-top-inputs"':''} value="${escHtml(val)}" style="width:120px;font-size:10px" onchange="setTieVal('${escHtml(p.name)}',${isTop?"'top:'+":''}this.value);">`:'';})()}`;
      h+=`</div>`;
      if(topConflict)h+=`<div style="font-size:9px;color:var(--danger);padding:1px 0 2px 4px">${escHtml(topConflict)}</div>`;
    }
    if(filteredTieIn.length>limIn){
      h+=`<button class="mica-btn sm" style="width:100%;margin:4px 0" onclick="instances[selectedId]._tieLimitIn=(instances[selectedId]._tieLimitIn||60)+60;updateProps();">Load more (${filteredTieIn.length-limIn} remaining)</button>`;
    }
    h+='</div>';
    const topInputOpts=new Set();
    for(const iinst of Object.values(instances)){
      for(const pp of iinst.ports){
        const t=iinst._ties?.[pp.name]||'';
        if(pp.direction==='input'&&t.startsWith('top:'))topInputOpts.add(t.slice(4));
      }
    }
    h+=`<datalist id="mica-top-inputs">${[...topInputOpts].sort().map(n=>`<option value="${escHtml(n)}"></option>`).join('')}</datalist></div>`;
  }
  // Unconnected outputs
  const uncOut=inst.ports.filter(p=>!wiredPorts.has(p.name)&&!_hasSliceBinding(inst,p.name)&&p.direction==='output');
  {const dp=inst.getDisplayPorts();const ord={};dp.forEach((p,i)=>ord[p.name]=i);uncOut.sort((a,right)=>(ord[a.name]??999)-(ord[right.name]??999));}
  if(uncOut.length>0){
    const tieOutCol=inst._tieOutCollapsed!==undefined?inst._tieOutCollapsed:(uncOut.length>40);
    h+=`<div class="tie-section"><div style="display:flex;align-items:center;gap:4px;cursor:pointer" onclick="instances['${inst.id}']._tieOutCollapsed=${!tieOutCol};updateProps();"><span style="font-size:9px">${tieOutCol?'▶':'▼'}</span><label style="margin:0;flex:1;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;cursor:pointer">↳ Float (${uncOut.length})</label>`;
    if(sameMods.length>0){
      h+=`<select style="flex-shrink:0;width:80px;font-size:9px;background:var(--bg2);color:var(--text);border:1px solid var(--border);border-radius:3px;padding:1px 2px" onclick="event.stopPropagation()" onchange="if(this.value)_migrateFloats(this.value);this.value='';updateProps();"><option value="">🚚 Migrate</option>${sameMods.map(m=>`<option value="${m.id}">${escHtml(m.instanceName)}</option>`).join('')}</select>`;
    }
    h+=`</div><div style="display:${tieOutCol?'none':'block'}">`;
    h+=`<div style="margin:2px 0;display:flex;gap:3px"><button style="font-size:9px;background:var(--bg2);color:var(--text);border:1px solid var(--border);border-radius:3px;cursor:pointer;padding:1px 5px" onmouseover="this.style.background='var(--hv)'" onmouseout="this.style.background='var(--bg2)'" onclick="bulkFloat()">💤 All Float</button>
      <button style="font-size:9px;background:var(--bg2);color:var(--text);border:1px solid var(--border);border-radius:3px;cursor:pointer;padding:1px 5px" onmouseover="this.style.background='var(--hv)'" onmouseout="this.style.background='var(--bg2)'" onclick="bulkTopOut()">🔝 All Top</button>
      <button style="font-size:9px;background:var(--bg2);color:var(--text);border:1px solid var(--border);border-radius:3px;cursor:pointer;padding:1px 5px;margin-left:4px" onmouseover="this.style.background='var(--hv)'" onmouseout="this.style.background='var(--bg2)'" onclick="var s=this.parentElement.nextElementSibling,open=s.style.display==='none';s.style.display=open?'block':'none';if(instances[selectedId])instances[selectedId]._tieRegexOutOpen=open;">🔎 RegExp</button>
      <button style="font-size:9px;color:#888;background:none;border:none;cursor:pointer;margin-left:4px" onmouseover="this.style.color='var(--danger)'" onmouseout="this.style.color='#888'" onclick="bulkClearOut()">🧹 Clear</button></div>`;
    h+=`<div style="display:${(inst._tieRegexOut||inst._tieRegexOutOpen)?'block':'none'};margin:2px 0"><input type="text" id="tie-regex-out" placeholder="Unconnected filter..." value="${escHtml(inst._tieRegexOut||'')}" style="width:100%;font-size:10px;padding:5px 8px;background:var(--bg);color:var(--text);border:1px solid var(--border);border-radius:5px;outline:none;transition:border-color .15s" oninput="instances[selectedId]._tieRegexOut=this.value;_applyTieFilter('out',this.value,this)" onfocus="this.style.borderColor='var(--accent)'" onblur="this.style.borderColor='var(--border)'">
      <input type="text" id="tie-top-pat-out" placeholder="Top name pattern ($0 full match, $name signal name)" value="${escHtml(inst._tieTopPatOut||'')}" style="width:100%;font-size:10px;padding:3px 6px;margin-top:2px;background:var(--bg1);color:var(--text);border:1px solid var(--border);border-radius:3px;outline:none" oninput="instances[selectedId]._tieTopPatOut=this.value" onfocus="this.style.borderColor='var(--accent)'" onblur="this.style.borderColor='var(--border)'"></div>`;
    const tieReOut=_getTieFilterRegex('out');
    const filteredTieOut=tieReOut?uncOut.filter(p=>tieReOut.test(p.name)):uncOut;
    const limOut=inst._tieLimitOut||60;
    const shownTieOut=filteredTieOut.slice(0,limOut);
    for(const p of shownTieOut){
      const tv=inst._ties[p.name]||'';
      const expTopVal=inst._exposeTop?.[p.name]||'';
      let defTop=_topName(inst,p);
      if(usedTops.has(defTop)){let n=1;while(usedTops.has(defTop+'_'+n))n++;defTop+='_'+n;}
      const isFloat=tv==='float',isTop=tv.startsWith('top:');
      const topName=isTop?tv.slice(4):defTop;
      const conflictOwner=(topRefMap.get(topName)||[]).find(o=>o.iid!==inst.id||o.name!==p.name);
      const topConflict=conflictOwner?`⚠ conflicts with ${conflictOwner.instName}.${conflictOwner.name}`:'';
      const grpOut=inst.portGroups.find(g=>g.portNames.includes(p.name));
      const isClkO=inst.clocks.includes(p.name),isRstO=inst.resets.includes(p.name);
      let tagO='';if(isClkO)tagO=`<br><span style="color:#8a92a0;font-size:9px"><span style="color:var(--port-clk);font-size:11px">◷</span> Clock</span>`;else if(isRstO)tagO=`<br><span style="color:#8a92a0;font-size:9px"><span style="color:var(--port-rst);font-size:11px">↺</span> Reset</span>`;
      else if(grpOut)tagO=`<br><span style="color:#8a92a0;font-size:9px">${getProtoIcon(grpOut)[0]} ${escHtml(grpOut.name)}</span>`;
      h+=`<div class="tie-row" data-signal="${escHtml(p.name)}">
        <span style="flex:1;font-size:10px">${escHtml(p.name)}${p.width?' '+p.width:''}${(p.dimensions||[]).map(d=>'['+escHtml(d)+']').join('')}${tagO}</span>`;
      if(expTopVal){
        h+=`<span style="font-size:9px;color:var(--accent);padding:1px 4px;border:1px solid var(--border);border-radius:3px" title="Expose to Top (Tee)">⊤ ${escHtml(expTopVal)}</span>
          <button style="font-size:9px;padding:1px 5px;background:var(--bg2);color:var(--danger);border:1px solid var(--border);border-radius:3px;cursor:pointer" title="Clear Expose Top" onclick="if(typeof guardReadOnly==='function'&&guardReadOnly())return;saveSnapshot();delete instances['${inst.id}']._exposeTop['${_escJsAttr(p.name)}'];scanErrors();renderAllInstances();if(typeof renderTopPorts==='function')renderTopPorts();updateProps();">✕</button>`;
      }else{
        h+=`<select style="width:48px;font-size:10px" onchange="setTieVal('${escHtml(p.name)}',this.value);">
          <option value="">--</option><option value="float" ${isFloat?'selected':''}>float</option>
          <option value="top:${escHtml(topName)}" ${isTop?'selected':''}>top</option></select>`;
        if(isTop)h+=`<input type="text" value="${escHtml(topName)}" style="width:120px;font-size:10px${topConflict?';border-color:var(--danger);background:rgba(224,108,117,.1)':''}" title="${topConflict||'Top-level port name'}" onchange="setTopName('${escHtml(p.name)}',this.value);">`;
      }
      h+=`</div>`;
      if(!expTopVal&&topConflict)h+=`<div style="font-size:9px;color:var(--danger);padding:1px 0 2px 4px">${escHtml(topConflict)}</div>`;
    }
    if(filteredTieOut.length>limOut){
      h+=`<button class="mica-btn sm" style="width:100%;margin:4px 0" onclick="instances[selectedId]._tieLimitOut=(instances[selectedId]._tieLimitOut||60)+60;updateProps();">Load more (${filteredTieOut.length-limOut} remaining)</button>`;
    }
    h+='</div>';
    h+='</div>';
  }
  } // end !isIf
  // User module: port editing
  if(isUserMod){
    h+=`<label style="margin-top:8px">Ports <button style="font-size:9px;margin-left:6px;background:var(--bg2);color:var(--accent);border:1px solid var(--border);border-radius:3px;cursor:pointer;padding:1px 8px" onmouseover="this.style.background='var(--hv)'" onmouseout="this.style.background='var(--bg2)'" onclick="addUserPort()">+ Add Port</button></label>`;
    h+=`<div style="max-height:200px;overflow-y:auto;border:1px solid var(--border);border-radius:4px;padding:2px">`;
    if(inst.ports.length===0)h+=`<div style="font-size:10px;color:#8a92a0;padding:4px"><i>no ports</i></div>`;
    for(const p of inst.ports){
      h+=`<div class="user-port-row">
        <span class="gp-dot" style="width:5px;height:5px;flex-shrink:0;background:var(--port-${p.direction==='interface'?'inout':(p.direction==='output'?'out':'in')});${connectedPorts.has(p.name)?'box-shadow:0 0 0 2px var(--success)':''}"></span>
        <input type="text" class="port-name" value="${escHtml(p.name)}${(p.dimensions||[]).map(d=>'['+escHtml(d)+']').join('')}" onchange="parseUserPortName('${escHtml(p.name)}',this.value)">
        <select class="port-dir" style="width:60px;min-width:0" onchange="editUserPort('${escHtml(p.name)}','direction',this.value)">
          <option value="input" ${p.direction==='input'?'selected':''}>in</option>
          <option value="output" ${p.direction==='output'?'selected':''}>out</option>
          <option value="inout" ${p.direction==='inout'?'selected':''}>io</option>
          <option value="interface" ${p.direction==='interface'?'selected':''}>if</option></select>
        <input type="text" class="port-width" value="${(p.ifType?escHtml(p.ifType)+'.':'')}${(p.ifModport?escHtml(p.ifModport)+' ':'')}${(p.type&&!p.ifType?escHtml(p.type):'')}${escHtml(p.width||'')}" placeholder="type width" onchange="parseUserPortTypeWidth('${escHtml(p.name)}',this.value)">
        ${(p.direction==='interface'&&p.ifType&&p.ifModport)?`<button style="font-size:10px;color:var(--accent);background:none;border:none;cursor:pointer;padding:0 3px;flex-shrink:0" title="Unwrap interface to flat port group" onclick="unwrapUserIfPort('${escHtml(p.name)}')">✂️</button>`:''}
        <button style="font-size:10px;color:#888;background:none;border:none;cursor:pointer;padding:0 4px;flex-shrink:0" onmouseover="this.style.color='var(--danger)'" onmouseout="this.style.color='#888'" onclick="removeUserPort('${escHtml(p.name)}')">✕</button></div>`;
    }
    h+=`</div>`;
    // Content textarea + [mica4 5.4] Glue Logic Quick Templates (AND / OR / MUX / Concat)
    const content=instModDef?.userContent??inst._userContent??_genUserContent(inst);
    h+=`<label style="margin-top:8px;display:flex;align-items:center;gap:4px;flex-wrap:wrap"><span>Content</span>
      <span style="font-size:9px;color:#8a92a0;cursor:pointer" onclick="resetUserModuleContent()" title="Reset to auto-generated">↺ reset</span>
      <span style="margin-left:auto;display:flex;gap:3px">
        <button class="mica-btn sm" onclick="_applyUserModTemplate('AND')">AND</button>
        <button class="mica-btn sm" onclick="_applyUserModTemplate('OR')">OR</button>
        <button class="mica-btn sm" onclick="_applyUserModTemplate('MUX')">MUX</button>
        <button class="mica-btn sm" onclick="_applyUserModTemplate('Concat')">Concat</button>
      </span></label>`;
    h+=`<textarea style="width:100%;height:120px;font-size:10px;font-family:Consolas,monospace;background:var(--bg1);color:var(--text);border:1px solid var(--border);border-radius:4px;padding:4px;resize:vertical;outline:none" onchange="saveUserModuleContent(this.value)" placeholder="Verilog code for module body">${escHtml(content)}</textarea>`;
  }
  b.innerHTML=h;
  if(roView){
    b.querySelectorAll('input,select,textarea,button:not([data-ro-allow])').forEach(el=>{el.disabled=true;el.style.opacity='0.55';});
  }
  // Check name conflict after rendering
  setTimeout(()=>{if(document.getElementById('prop-inst-name'))checkNameConflict();},50);
}
function unwrapUserIfPort(portName){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  if(!selectedId||!instances[selectedId])return;
  const inst=instances[selectedId];
  const p=inst.getPort(portName);
  if(!p||p.direction!=='interface'||!p.ifType||!p.ifModport)return;
  if(new RegExp(`\\b${portName}\\.\\w+`).test(inst._userContent||'')){toast(`Interface port "${portName}" is already unwrapped`,'info');return;}
  const ifDef=Object.values(parser.modules||{}).find(m=>m.isInterface&&m.name===p.ifType);
  if(!ifDef||typeof _unwrapInterfaceIntoUserMod!=='function'){toast('Interface definition not found','error');return;}
  saveSnapshot();
  if(_unwrapInterfaceIntoUserMod(inst,ifDef,p.ifModport,inst.getEvalParams(),portName,portName)){
    syncUserModuleInstances(inst);
    renderAllInstances();renderAllConnectionsRaf();updateProps();
    toast(`Unwrapped ${p.ifType}.${p.ifModport} on ${inst.instanceName}`,'success');
  }
}
// [D9 + D10 + mica4 A1/A4/3.3] Shared Connection Properties UI + One-Click Remediation Handlers
function _suggestNextDstSlice(conn){
  if(!conn)return null;
  const si=instances[conn.srcInst],di=instances[conn.dstInst];
  const sp=si?.getPort(conn.srcPort),dp=di?.getPort(conn.dstPort);
  if(!si||!di||!sp||!dp)return null;
  const ep=si.getEvalParams();
  const sb=conn.srcSlice?portWidthBits({..._slicePortShape(sp,conn.srcSlice,ep),type:_preservePortTypeForSlice(sp,conn.srcSlice)},ep):portWidthBits(sp,ep);
  const dpParams=di.getEvalParams();
  const occupiedSlices=connections.filter(c=>c.id!==conn.id&&c.dstInst===conn.dstInst&&c.dstPort===conn.dstPort&&c.dstSlice).map(c=>c.dstSlice);
  for(const entry of [...(di._constSlices?.[dp.name]||[]),...(di._sliceTopTies?.[dp.name]||[])]){
    if(entry.slice)occupiedSlices.push(entry.slice);
  }
  // [mica6 P1 #8] Unpacked array ports suggest next unoccupied array element index [k]
  if((dp.dimensions||[]).length>0){
    const elemBits=portWidthBits({...dp,dimensions:dp.dimensions.slice(1)},dpParams);
    if(sb!=null&&elemBits!=null&&sb===elemBits){
      const dim0=dp.dimensions[0];
      const dmParts=typeof _splitTopColon==='function'?_splitTopColon(String(dim0||'')):null;
      let uLo=0,uHi=-1;
      if(dmParts){
        const a=_resolveExpr(dmParts[0],dpParams),b=_resolveExpr(dmParts[1],dpParams);
        if(a!==null&&b!==null){uLo=Math.min(a,b);uHi=Math.max(a,b);}
      }else{
        const n=_resolveExpr(dim0,dpParams);
        if(n!==null&&n>0){uLo=0;uHi=n-1;}
      }
      if(uHi>=uLo){
        const occIdx=new Set();
        for(const slice of occupiedSlices){
          const fBrs=typeof _extractTopBrackets==='function'?_extractTopBrackets(String(slice).trim()):[];
          if(!fBrs.length)continue;
          const fParts=typeof _splitTopColon==='function'?_splitTopColon(fBrs[0].inner):null;
          const a=_resolveExpr(fParts?fParts[0]:fBrs[0].inner,dpParams),b=fParts?_resolveExpr(fParts[1],dpParams):a;
          if(a!==null&&b!==null)for(let k=Math.min(a,b);k<=Math.max(a,b);k++)occIdx.add(k);
        }
        for(let k=uLo;k<=uHi;k++){
          if(!occIdx.has(k))return `[${k}]`;
        }
        return null;
      }
    }
    return null;
  }
  const db=portWidthBits(dp,dpParams);
  if(sb==null||db==null||sb>=db)return null;
  const range=_parsePortVectorRange(dp.width,dpParams);
  if(!range||_hasMultiBitElement(dp))return null;
  const {lo:vecLo,hi:vecHi,ascending}=range;
  const occupied=new Set();
  for(const slice of occupiedSlices){
    const sBrs=typeof _extractTopBrackets==='function'?_extractTopBrackets(String(slice).trim()):[];
    if(!sBrs.length)continue;
    const sParts=typeof _splitTopColon==='function'?_splitTopColon(sBrs[0].inner):null;
    const a=_resolveExpr(sParts?sParts[0]:sBrs[0].inner,di.getEvalParams()),b=sParts?_resolveExpr(sParts[1],di.getEvalParams()):a;
    if(a!==null&&b!==null)for(let k=Math.min(a,b);k<=Math.max(a,b);k++)occupied.add(k);
  }
  for(let start=vecLo;start<=vecHi-sb+1;start++){
    let ok=true;
    for(let k=start;k<start+sb;k++)if(occupied.has(k)){ok=false;break;}
    if(ok)return _formatSliceRange(start,sb,ascending);
  }
  return null;
}
function _quickFixDstSlice(cid,sliceStr){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  const c=connections.find(x=>x.id===cid);if(!c)return;
  saveSnapshot();
  c.dstSlice=sliceStr;
  refreshConnectionWarnings();
  if(typeof scanErrors==='function')scanErrors();
  renderAllConnectionsRaf();updateProps();
  toast(`Applied Dst Slice ${sliceStr}`,'success');
}
function _setExposeTop(instId,portName,topName){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  const inst=instances[instId];if(!inst)return;
  const clean=String(topName||'').trim();
  if(clean&&typeof _SV_ID_RE!=='undefined'&&!_SV_ID_RE.test(clean)){
    if(typeof toast==='function')toast(`Invalid SV identifier: "${clean}"`,'error');
    updateProps();return;
  }
  saveSnapshot();
  if(!inst._exposeTop)inst._exposeTop={};
  if(clean)inst._exposeTop[portName]=clean;
  else delete inst._exposeTop[portName];
  if(typeof scanErrors==='function')scanErrors();
  if(typeof renderTopPorts==='function')renderTopPorts();
  updateProps();
}
function _renderConnectionPropsHTML(c){
  const si=instances[c.srcInst],di=instances[c.dstInst];
  const sp=si?.getPort(c.srcPort),dp=di?.getPort(c.dstPort);
  const isIf=sp?.direction==='interface'||dp?.direction==='interface';
  const hasIfDims=isIf&&((sp?.dimensions?.length||0)>0||(dp?.dimensions?.length||0)>0);
  const effectiveBits=(port,inst,slice)=>{
    if(!port||isIf)return null;
    const ep=inst.getEvalParams();
    if(!slice)return portWidthBits(port,ep);
    return portWidthBits({..._slicePortShape(port,slice,ep),type:_sliceExportType(port,slice)},ep);
  };
  const sb=effectiveBits(sp,si,c.srcSlice),db=effectiveBits(dp,di,c.dstSlice);
  let quickBtns='';
  if(!isIf){
    quickBtns=`<button class="mica-btn${c.invert?' accent':''}" style="flex:1" onclick="_quickFixInvert('${c.id}')">${c.invert?'✓ Inverted (~)':'⚡ Invert (~)'}</button>`;
    if(sb!=null&&db!=null&&sb>db&&db>0&&!c.srcSlice&&!sp?.dimensions?.length&&!_hasMultiBitElement(sp)&&_extractTopBrackets(sp?.width).length<=1){
      const sl=_formatLowSlice(sp,db,si.getEvalParams());
      if(sl)quickBtns+=`<button class="mica-btn" style="flex:1" onclick="_quickFixSlice('${c.id}','${sl}')">✂️ Slice ${sl}</button>`;
    }else if(sb!=null&&db!=null&&sb<db&&!c.dstSlice){
      const nextSl=_suggestNextDstSlice(c);
      if(nextSl)quickBtns+=`<button class="mica-btn" style="flex:1" onclick="_quickFixDstSlice('${c.id}','${nextSl}')">✂️ Dst Slice ${nextSl}</button>`;
    }
    if(sb!=null&&db!=null&&sb!==db){
      quickBtns+=`<button class="mica-btn" style="flex:1" onclick="_quickFixSplice('${c.id}')">🎨 Splice</button>`;
    }
  }
  const curFill=di?._dstDefaultFill?.[c.dstPort]==='1'?'1':'0';
  const constSlices=di?._constSlices?.[c.dstPort]||[];
  const dstFillAndConstHtml=(!isIf&&c.dstSlice)?`
    <div style="margin-top:6px;padding:5px 6px;border:1px solid var(--border);border-radius:4px;background:var(--bg1)">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;font-size:10px">
        <span style="color:var(--text)">Unassigned Bits Fill</span>
        <select style="width:95px;font-size:10px;padding:1px 4px" onchange="_setDstDefaultFill('${c.dstInst}','${escHtml(c.dstPort)}',this.value)">
          <option value="0" ${curFill==='0'?'selected':''}>0 (default)</option>
          <option value="1" ${curFill==='1'?'selected':''}>1 (active-low)</option>
        </select>
      </div>
      <div style="display:flex;align-items:center;justify-content:space-between;margin-top:6px;font-size:10px;color:#888">
        <span>Const Slices (${constSlices.length})</span>
        <button class="mica-btn sm" onclick="_addConstSlice('${c.dstInst}','${escHtml(c.dstPort)}')">+ Const Slice</button>
      </div>
      ${constSlices.map((cs,idx)=>`<div style="display:flex;gap:3px;margin-top:3px;align-items:center">
        <input type="text" value="${escHtml(cs.slice||'')}" placeholder="[31:24]" style="width:72px;font-size:10px;padding:1px 4px" onchange="_editConstSlice('${c.dstInst}','${escHtml(c.dstPort)}',${idx},'slice',this.value)">
        <input type="text" value="${escHtml(cs.value||'')}" placeholder="8'hA5" style="flex:1;font-size:10px;padding:1px 4px" onchange="_editConstSlice('${c.dstInst}','${escHtml(c.dstPort)}',${idx},'value',this.value)">
        <button class="mica-btn sm ghost danger" onclick="_delConstSlice('${c.dstInst}','${escHtml(c.dstPort)}',${idx})">✕</button>
      </div>`).join('')}
    </div>`:'';
  const sliceAndFixHtml=(!isIf||hasIfDims)?`
    <div style="display:flex;gap:4px;margin-top:4px">
      <div style="flex:1"><label>Src Slice</label><input type="text" data-conn-field="srcSlice" placeholder="[15:0]" value="${escHtml(c.srcSlice||'')}" onchange="_updateConnField('${c.id}','srcSlice',this.value)"></div>
      <div style="flex:1"><label>Dst Slice</label><input type="text" data-conn-field="dstSlice" placeholder="[0]" value="${escHtml(c.dstSlice||'')}" onchange="_updateConnField('${c.id}','dstSlice',this.value)"></div>
    </div>
    ${quickBtns?`<div style="display:flex;gap:4px;margin-top:6px;flex-wrap:wrap">${quickBtns}</div>`:''}${dstFillAndConstHtml}`:'';
  const curExpose=si?._exposeTop?.[c.srcPort]||'';
  const exposeHtml=(sp?.direction==='output'&&!isIf)?`
    <div style="margin-top:6px;padding:4px 6px;border:1px solid var(--border);border-radius:4px;background:var(--bg1)">
      <label style="display:flex;align-items:center;gap:6px;margin:0;cursor:pointer;font-size:10px;color:var(--text)">
        <input type="checkbox" ${curExpose?'checked':''} onchange="_setExposeTop('${c.srcInst}','${escHtml(c.srcPort)}',this.checked?'${escHtml(c.srcPort)}_top':'')">
        <span>↗️ Expose <b>${escHtml(c.srcPort)}</b> to Top (Tee)</span>
      </label>
      ${curExpose?`<input type="text" value="${escHtml(curExpose)}" style="width:100%;margin-top:3px;font-size:10px" onchange="_setExposeTop('${c.srcInst}','${escHtml(c.srcPort)}',this.value)">`:''}
    </div>`:'';
  return `<label>Connection</label>
    <div style="font-size:12px;padding:4px 0"><b>${escHtml(c.srcPort)}</b> (${escHtml(si?.instanceName||'?')}) → <b>${escHtml(c.dstPort)}</b> (${escHtml(di?.instanceName||'?')})</div>
    <div style="display:flex;gap:4px;margin-top:6px">
      <button class="mica-btn" style="flex:1" data-ro-allow="1" onclick="selectInstanceQuiet('${c.srcInst}');focusSourceQuiet('${c.srcInst}');flashPort('${c.srcInst}','${escHtml(c.srcPort)}','${_escJsAttr(c.srcSlice||'')}');centerOnInstance('${c.srcInst}');updateProps()">🛫 Source</button>
      <button class="mica-btn" style="flex:1" data-ro-allow="1" onclick="selectInstanceQuiet('${c.dstInst}');focusSourceQuiet('${c.dstInst}');flashPort('${c.dstInst}','${escHtml(c.dstPort)}','${_escJsAttr(c.dstSlice||'')}');centerOnInstance('${c.dstInst}');updateProps()">🛬 Destination</button>
    </div>
    <label style="margin-top:8px">Custom Net Name</label>
    <input type="text" data-conn-field="netName" placeholder="(auto)" value="${escHtml(c.netName||'')}" onchange="_updateConnField('${c.id}','netName',this.value)">${sliceAndFixHtml}${exposeHtml}
    <button class="mica-btn danger-solid" style="width:100%;margin-top:8px" onclick="_deleteSelectedConn()">🗑 Delete Connection</button>`;
}
function _cleanupOrphanConstSlices(dstInstId,dstPortName){
  const di=instances[dstInstId];if(!di)return;
  const hasOtherDstSlice=connections.some(c=>c.dstInst===dstInstId&&c.dstPort===dstPortName&&c.dstSlice);
  if(!hasOtherDstSlice){
    if(di._constSlices)delete di._constSlices[dstPortName];
    if(di._dstDefaultFill)delete di._dstDefaultFill[dstPortName];
  }
}
function _deleteSelectedConn(){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  const c=connections.find(x=>x.id===selectedConnId);if(!c)return;
  saveSnapshot();
  connections=connections.filter(x=>x.id!==c.id);
  if(c.dstSlice)_cleanupOrphanConstSlices(c.dstInst,c.dstPort);
  refreshConnectionWarnings();
  selectedConnId=null;renderAllInstances();renderAllConnectionsRaf();updateProps();
}
function _setDstDefaultFill(instId,portName,val){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  const inst=instances[instId];if(!inst)return;
  saveSnapshot();
  if(!inst._dstDefaultFill)inst._dstDefaultFill={};
  if(val==='1')inst._dstDefaultFill[portName]='1';
  else delete inst._dstDefaultFill[portName];
  updateProps();
}
function _addConstSlice(instId,portName){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  const inst=instances[instId];if(!inst)return;
  saveSnapshot();
  if(!inst._constSlices)inst._constSlices={};
  if(!Array.isArray(inst._constSlices[portName]))inst._constSlices[portName]=[];
  inst._constSlices[portName].push({slice:'[0]',value:"1'b0"});
  if(typeof scanErrors==='function')scanErrors();
  updateProps();
}
function _editConstSlice(instId,portName,idx,field,val){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  const inst=instances[instId];if(!inst||!inst._constSlices?.[portName]?.[idx])return;
  const clean=String(val||'').trim();
  if(field==='slice'&&clean&&!(typeof _isValidSliceExpr==='function'?_isValidSliceExpr(clean):/^(?:\[\s*[^:\]]+(?:\s*:\s*[^\]]+)?\s*\])+$/.test(clean))){
    toast('Invalid slice format','error');updateProps();return;
  }
  saveSnapshot();
  inst._constSlices[portName][idx][field]=clean;
  if(typeof scanErrors==='function')scanErrors();
  updateProps();
}
function _delConstSlice(instId,portName,idx){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  const inst=instances[instId];if(!inst||!inst._constSlices?.[portName])return;
  saveSnapshot();
  inst._constSlices[portName].splice(idx,1);
  if(inst._constSlices[portName].length===0)delete inst._constSlices[portName];
  if(typeof scanErrors==='function')scanErrors();
  updateProps();
}
// [v3.1 2.3 + v3.3 3.2] Multi-Select Batch Properties & Interconnect Workbench
function _renderBatchPropsHTML(selInsts){
  const instCol=id=>typeof getInstHue==='function'?`hsl(${getInstHue(id)},75%,45%)`:'var(--accent)';
  const namesHtml=selInsts.map(i=>`<button type="button" data-ro-allow onclick="centerOnInstance('${escHtml(i.id)}')" title="Center on ${escHtml(i.instanceName)}" style="font-size:10px;padding:2px 6px;border:1px solid var(--border);border-radius:10px;background:var(--bg1);color:var(--text);cursor:pointer;display:inline-flex;align-items:center;gap:4px"><span style="width:6px;height:6px;border-radius:50%;flex:none;background:${instCol(i.id)}"></span>${escHtml(i.instanceName)}</button>`).join('');
  const commonKeys=Object.keys(selInsts[0]?.params||{}).filter(k=>selInsts.every(i=>Object.hasOwn(i.params||{},k)));
  const paramsHtml=commonKeys.length?`<label style="margin-top:8px">Common Parameters (${commonKeys.length})</label>`+commonKeys.map(k=>{
    const vals=new Set(selInsts.map(i=>String(i.params[k]??'')));
    const unified=vals.size===1?[...vals][0]:'';
    const ph=vals.size===1?'':'<mixed>';
    return `<div class="param-row"><span class="param-name">${escHtml(k)}</span><input type="text" value="${escHtml(unified)}" placeholder="${escHtml(ph)}" onchange="batchChangeParam('${escHtml(k)}',this.value)"></div>`;
  }).join(''):'';
  return `<div style="display:flex;flex-wrap:wrap;gap:4px;margin-bottom:6px">${namesHtml}</div>
    <label>Align &amp; Distribute</label>
    <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:4px;margin-bottom:8px">
      <button class="mica-btn sm" onclick="batchAlign('left')">⬅ Left</button>
      <button class="mica-btn sm" onclick="batchAlign('right')">➡ Right</button>
      <button class="mica-btn sm" onclick="batchAlign('top')">⬆ Top</button>
      <button class="mica-btn sm" onclick="batchAlign('bottom')">⬇ Bottom</button>
      <button class="mica-btn sm" onclick="batchAlign('hdist')">⬌ H-Dist</button>
      <button class="mica-btn sm" onclick="batchAlign('vdist')">⬍ V-Dist</button>
    </div>
    <label style="display:flex;align-items:center;gap:4px"><span>Connected Between Selected</span><span class="bp-count-badge" style="font-weight:400;font-size:10px;color:#888">0</span></label>
    <div style="display:flex;gap:4px">
      <input class="bp-filter" data-ro-allow placeholder="Connection filter..." style="flex:1;box-sizing:border-box;font-size:10px;padding:4px 6px;border:1px solid var(--border);border-radius:3px;background:var(--bg);color:var(--text);outline:none">
      <select class="bp-filter-mode" data-ro-allow style="width:56px;font-size:10px;padding:2px 0;background:var(--bg2);color:var(--text);border:1px solid var(--border);border-radius:3px">
        <option value="all">src/dst</option><option value="src">src</option><option value="dst">dst</option>
      </select>
      <button class="bp-btn-all" data-ro-allow style="font-size:9px;padding:3px 6px;border:1px solid var(--border);border-radius:3px;background:var(--bg2);color:var(--text);cursor:pointer;white-space:nowrap">All</button>
      <button class="bp-btn-none" data-ro-allow style="font-size:9px;padding:3px 6px;border:1px solid var(--border);border-radius:3px;background:var(--bg2);color:var(--text);cursor:pointer;white-space:nowrap">None</button>
    </div>
    <div class="bp-filter-info" style="font-size:9px;color:var(--text);margin:3px 0"></div>
    <div class="bp-conn-list" style="max-height:130px;overflow-y:auto;font-size:10px"></div>
    <div class="bp-sel-info" style="font-size:9px;color:var(--accent);margin:3px 0;display:none">0 checked</div>
    <div style="display:flex;gap:4px;margin:4px 0">
      <button class="bp-btn-rec-checked" style="flex:1;font-size:10px;padding:3px 6px;border:1px solid var(--success);border-radius:3px;background:var(--bg2);color:var(--success);cursor:pointer">↩ Recover</button>
      <button class="bp-btn-del-checked" style="flex:1;font-size:10px;padding:3px 6px;border:1px solid var(--danger);border-radius:3px;background:var(--bg2);color:var(--danger);cursor:pointer">🗑 Delete</button>
    </div>
    <div class="bp-pending-info" style="font-size:9px;color:var(--warning);margin-bottom:4px;display:none">⚠ pending changes — click Apply to commit</div>
    <label style="margin-top:6px">Candidate Connections</label>
    <div style="margin-bottom:4px">
      <div style="display:flex;gap:4px;margin-bottom:4px">
        <input class="bp-ac-pattern" data-ro-allow placeholder="Src,Dst filter..." style="flex:1;box-sizing:border-box;font-size:10px;padding:4px 6px;border:1px solid var(--border);border-radius:3px;background:var(--bg);color:var(--text);outline:none">
        <button class="bp-ac-btn-all" data-ro-allow style="font-size:9px;padding:3px 6px;border:1px solid var(--border);border-radius:3px;background:var(--bg2);color:var(--text);cursor:pointer;white-space:nowrap">All</button>
        <button class="bp-ac-btn-none" data-ro-allow style="font-size:9px;padding:3px 6px;border:1px solid var(--border);border-radius:3px;background:var(--bg2);color:var(--text);cursor:pointer;white-space:nowrap">None</button>
      </div>
      <div class="bp-ac-list" style="max-height:110px;overflow-y:auto;font-size:10px;margin-bottom:4px"></div>
      <div style="display:flex;gap:4px;margin-bottom:4px">
        <button class="bp-ac-btn-add" style="flex:1;font-size:10px;padding:4px 6px;border:none;border-radius:3px;background:var(--success);color:#fff;cursor:pointer">➕ Add Connection</button>
      </div>
    </div>
    <div class="bp-unconn" style="font-size:10px;border-top:1px solid var(--border);padding-top:4px;margin-top:2px"></div>
    <div style="display:flex;gap:4px;margin-top:6px">
      <button class="bp-btn-apply" style="flex:1;font-size:10px;padding:5px;border:none;border-radius:3px;background:var(--accent);color:#fff;cursor:pointer;font-weight:600">✅ Apply</button>
    </div>
    ${paramsHtml}`;
}
function batchAlign(mode){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  const selInsts=[...getSelectedIds()].map(i=>instances[i]).filter(Boolean);
  if(selInsts.length<2)return;
  saveSnapshot();
  const GAP=24;
  const getBox=inst=>{
    const dom=typeof document!=='undefined'?document.getElementById('inst-'+inst.id):null;
    const z=typeof zoom==='number'&&zoom>0?zoom:1;
    const w=dom?dom.getBoundingClientRect().width/z:220;
    const h=dom?dom.getBoundingClientRect().height/z:80;
    return {inst,w,h,ox:inst.x,oy:inst.y,x:inst.x,y:inst.y};
  };
  const boxes=selInsts.map(getBox);
  if(mode==='left'){
    const minX=Math.min(...boxes.map(b=>b.ox));
    for(const b of boxes)b.x=minX;
    boxes.sort((a,b)=>(a.oy-b.oy)||(a.ox-b.ox));
    for(let i=1;i<boxes.length;i++){
      const minY=boxes[i-1].y+boxes[i-1].h+GAP;
      if(boxes[i].y<minY)boxes[i].y=minY;
    }
  }else if(mode==='right'){
    const maxR=Math.max(...boxes.map(b=>b.ox+b.w));
    for(const b of boxes)b.x=maxR-b.w;
    boxes.sort((a,b)=>(a.oy-b.oy)||(a.ox-b.ox));
    for(let i=1;i<boxes.length;i++){
      const minY=boxes[i-1].y+boxes[i-1].h+GAP;
      if(boxes[i].y<minY)boxes[i].y=minY;
    }
  }else if(mode==='top'){
    const minY=Math.min(...boxes.map(b=>b.oy));
    for(const b of boxes)b.y=minY;
    boxes.sort((a,b)=>(a.ox-b.ox)||(a.oy-b.oy));
    for(let i=1;i<boxes.length;i++){
      const minX=boxes[i-1].x+boxes[i-1].w+GAP;
      if(boxes[i].x<minX)boxes[i].x=minX;
    }
  }else if(mode==='bottom'){
    const maxB=Math.max(...boxes.map(b=>b.oy+b.h));
    for(const b of boxes)b.y=maxB-b.h;
    boxes.sort((a,b)=>(a.ox-b.ox)||(a.oy-b.oy));
    for(let i=1;i<boxes.length;i++){
      const minX=boxes[i-1].x+boxes[i-1].w+GAP;
      if(boxes[i].x<minX)boxes[i].x=minX;
    }
  }else if(mode==='hdist'&&boxes.length>=2){
    boxes.sort((a,b)=>(a.ox-b.ox)||(a.oy-b.oy));
    const span=(boxes[boxes.length-1].ox+boxes[boxes.length-1].w)-boxes[0].ox;
    const sumW=boxes.reduce((s,b)=>s+b.w,0);
    const gap=Math.max(GAP,(span-sumW)/(boxes.length-1));
    let curX=boxes[0].ox;
    for(let i=0;i<boxes.length;i++){
      boxes[i].x=curX;
      curX+=boxes[i].w+gap;
    }
  }else if(mode==='vdist'&&boxes.length>=2){
    boxes.sort((a,b)=>(a.oy-b.oy)||(a.ox-b.ox));
    const span=(boxes[boxes.length-1].oy+boxes[boxes.length-1].h)-boxes[0].oy;
    const sumH=boxes.reduce((s,b)=>s+b.h,0);
    const gap=Math.max(GAP,(span-sumH)/(boxes.length-1));
    let curY=boxes[0].oy;
    for(let i=0;i<boxes.length;i++){
      boxes[i].y=curY;
      curY+=boxes[i].h+gap;
    }
  }
  for(const b of boxes){
    b.inst.x=b.x;b.inst.y=b.y;
    const dom=typeof document!=='undefined'?document.getElementById('inst-'+b.inst.id):null;
    if(dom){dom.style.left=b.inst.x+'px';dom.style.top=b.inst.y+'px';}
  }
  if(typeof wrappers!=='undefined'&&Array.isArray(wrappers)&&wrappers.length>0){
    const pad=30,hdr=32;
    const affectedWraps=new Set();
    for(const b of boxes){
      for(const w of wrappers){
        if(!w.collapsed&&w.instances&&w.instances.has(b.inst.id))affectedWraps.add(w);
      }
    }
    const wrapDepth=w=>{let d=0,p=w.parent;const seen=new Set();while(p&&!seen.has(p)){seen.add(p);d++;p=wrappers.find(x=>x.id===p)?.parent;}return d;};
    const sortedWraps=[...affectedWraps].sort((a,b)=>wrapDepth(b)-wrapDepth(a));
    for(const w of sortedWraps){
      let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
      for(const iid of w.instances){
        const ins=instances[iid];if(!ins)continue;
        if(typeof _getOuterCollapsedWrapper==='function'){
          const cw=_getOuterCollapsedWrapper(iid);
          if(cw&&cw.id!==w.id)continue;
        }
        const d=typeof document!=='undefined'?document.getElementById('inst-'+iid):null;
        const z=typeof zoom==='number'&&zoom>0?zoom:1;
        const iw=d?d.getBoundingClientRect().width/z:220;
        const ih=d?d.getBoundingClientRect().height/z:80;
        minX=Math.min(minX,ins.x);minY=Math.min(minY,ins.y);
        maxX=Math.max(maxX,ins.x+iw);maxY=Math.max(maxY,ins.y+ih);
      }
      for(const cw of wrappers){
        if(cw.parent!==w.id)continue;
        const cwW=cw.collapsed?Math.min(cw.w,260):cw.w;
        const cwH=cw.collapsed?Math.min(cw.h,120):cw.h;
        minX=Math.min(minX,cw.x);minY=Math.min(minY,cw.y);
        maxX=Math.max(maxX,cw.x+cwW);maxY=Math.max(maxY,cw.y+cwH);
      }
      if(isFinite(minX)){
        const rx=Math.min(w.x,minX-pad),ry=Math.min(w.y,minY-hdr-pad);
        const rMaxX=Math.max(w.x+w.w,maxX+pad),rMaxY=Math.max(w.y+w.h,maxY+pad);
        w.x=rx;w.y=ry;w.w=Math.max(160,rMaxX-rx);w.h=Math.max(100,rMaxY-ry);
      }
    }
  }
  if(typeof renderWrappers==='function')renderWrappers();
  if(typeof resizeCanvasExtent==='function')resizeCanvasExtent();
  if(typeof renderAllConnectionsRaf==='function')renderAllConnectionsRaf();
  if(typeof toast==='function')toast(`Aligned ${selInsts.length} instance(s)`,'success');
}
function batchChangeParam(key,val){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  const selInsts=[...getSelectedIds()].map(i=>instances[i]).filter(Boolean);
  if(!selInsts.length)return;
  saveSnapshot();
  for(const inst of selInsts){
    if(inst.params&&Object.prototype.hasOwnProperty.call(inst.params,key)){
      setParamOverride(inst,key,String(val).trim());
      inst.invalidateMeta?.();
    }
  }
  if(typeof renderAllInstances==='function')renderAllInstances();
  if(typeof renderAllConnectionsRaf==='function')renderAllConnectionsRaf();
  if(typeof scanErrors==='function')scanErrors();
  if(typeof updateProps==='function')updateProps();
  if(typeof toast==='function')toast(`Updated ${key} on ${selInsts.length} instance(s)`,'success');
}
function batchRegexTie(mode,patternOverride){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return 0;
  const selInsts=[...getSelectedIds()].map(i=>instances[i]).filter(Boolean);
  if(!selInsts.length)return 0;
  const bEl=typeof document!=='undefined'?document.getElementById('props-body'):null;
  const ctx=patternOverride===undefined?bEl?._bpCtx:null;
  // Build target port list: clicked unconnected ports first, then visible regex-matched ports
  const targets=[];
  const seenKeys=new Set();
  const wiredByInst=new Map();
  for(const inst of selInsts){
    const wSet=new Set();
    for(const c of connections){
      if(c.srcInst===inst.id)wSet.add(c.srcPort);
      if(c.dstInst===inst.id)wSet.add(c.dstPort);
    }
    wiredByInst.set(inst.id,wSet);
  }
  const pushTarget=(inst,p)=>{
    if(!inst||!p||p.direction==='interface')return;
    if(wiredByInst.get(inst.id)?.has(p.name))return;
    const hasSl=(typeof _hasSliceBinding==='function')?_hasSliceBinding(inst,p.name):!!((inst?._constSlices?.[p.name]?.length>0)||(inst?._sliceTopTies?.[p.name]?.length>0));
    if(mode!=='clear'&&(hasSl||!!inst._exposeTop?.[p.name]))return;
    const k=inst.id+'::'+p.name;
    if(seenKeys.has(k))return;
    seenKeys.add(k);
    targets.push({inst,p});
  };
  if(ctx&&(ctx._selLeft||ctx._selRight)){
    for(const sel of [ctx._selLeft,ctx._selRight]){
      if(!sel)continue;
      const inst=instances[sel.instId];
      const p=inst?.getPort(sel.portName);
      pushTarget(inst,p);
    }
  }else if(patternOverride===undefined&&ctx){
    const patStr=String(ctx._ucFilter||'').trim();
    if(!patStr){
      if(typeof toast==='function')toast('Select port(s) or enter a filter pattern first','info');
      return 0;
    }
    try{new RegExp(patStr,'i');}catch(e){if(typeof toast==='function')toast('Invalid regex: '+e.message,'error');return 0;}
    for(const item of (ctx._visibleUnconn||[])){
      const inst=instances[item.instId];
      const p=inst?.getPort(item.portName);
      pushTarget(inst,p);
    }
  }else{
    const rawPat=patternOverride!==undefined?patternOverride:(typeof document!=='undefined'?(document.getElementById('batch-tie-regex')?.value||''):'');
    const patStr=String(rawPat).trim();
    if(!patStr){if(typeof toast==='function')toast('Enter a regex pattern first','error');return 0;}
    let re;
    try{re=new RegExp(patStr,'i');}catch(e){if(typeof toast==='function')toast('Invalid regex: '+e.message,'error');return 0;}
    for(const inst of selInsts){
      for(const p of inst.ports){
        if(!re.test(p.name)&&!re.test(inst.instanceName+'.'+p.name))continue;
        pushTarget(inst,p);
      }
    }
  }
  saveSnapshot();
  let cnt=0;
  const usedTopNames=mode==='top'&&(typeof _collectUsedTopNames==='function')?_collectUsedTopNames():null;
  for(const {inst,p} of targets){
    if(!inst._ties)inst._ties={};
    if(!inst._tiesKind)inst._tiesKind={};
    if(mode==='clear'){
      if(inst._ties[p.name]!==undefined){delete inst._ties[p.name];delete inst._tiesKind[p.name];cnt++;}
    }else if(mode==='0'||mode==='1'){
      if(p.direction!=='input')continue;
      setTieValNoUpdate(inst,p,mode);cnt++;
    }else if(mode==='float'){
      if(p.direction!=='output')continue;
      inst._ties[p.name]='float';inst._tiesKind[p.name]='F';cnt++;
    }else if(mode==='top'){
      const tn=(usedTopNames&&typeof _allocUniqueTopName==='function')?_allocUniqueTopName(inst,p,usedTopNames):_topName(inst,p);
      inst._ties[p.name]='top:'+tn;inst._tiesKind[p.name]='T';cnt++;
    }
  }
  if(cnt===0&&typeof undoStack!=='undefined'&&undoStack.length>0){undoStack.pop();if(typeof updateUndoButtons==='function')updateUndoButtons();}
  if(typeof renderAllInstances==='function')renderAllInstances();
  if(typeof updateProps==='function')updateProps();
  if(typeof renderTopPorts==='function')renderTopPorts();
  if(typeof toast==='function'){
    const emptyMsg=(mode==='clear'&&ctx&&!ctx._showTied)?'No tied ports visible — toggle 🏷 Tied to view/clear':'No matching unconnected ports';
    toast(cnt>0?`Batch applied "${mode}" to ${cnt} port(s)`:emptyMsg,cnt>0?'success':'info');
  }
  return cnt;
}
// [v3.3 3.2] Multi-Select Interconnect & Pooled Unconnected Ports Controller
function _batchInstColor(id){
  return typeof getInstHue==='function'?`hsl(${getInstHue(id)},75%,45%)`:'var(--accent)';
}
let _bpUiState=null;
function _initBatchInterconnect(bEl,selInsts){
  const selIds=selInsts.map(i=>i.id);
  const selSet=new Set(selIds);
  const selKey=[...selIds].sort().join('|');
  const prev=(_bpUiState&&_bpUiState.selKey===selKey)?_bpUiState:null;
  const defLeft=selInsts.length===2?selInsts[0].id:'all';
  const defRight=selInsts.length===2?selInsts[1].id:'all';
  const betweenConns=connections.filter(c=>selSet.has(c.srcInst)&&selSet.has(c.dstInst));
  const ctx={
    selIds,selSet,selKey,
    conns:betweenConns,
    _pendingDels:new Set(),
    _pendingAdds:[],
    _pendingDelAdds:new Set(),
    _checked:new Set(),
    _acCands:[],
    _acChecked:new Set(),
    _showTied:prev?!!prev.showTied:false,
    _ucFilter:prev?prev.ucFilter:'',
    _leftFilter:prev&&(prev.leftFilter==='all'||selSet.has(prev.leftFilter))?prev.leftFilter:defLeft,
    _rightFilter:prev&&(prev.rightFilter==='all'||selSet.has(prev.rightFilter))?prev.rightFilter:defRight,
    _selLeft:null,
    _selRight:null,
    _visibleUnconn:[],
  };
  bEl._bpCtx=ctx;
  const persistUi=()=>{_bpUiState={selKey:ctx.selKey,showTied:ctx._showTied,ucFilter:ctx._ucFilter,leftFilter:ctx._leftFilter,rightFilter:ctx._rightFilter};};
  ctx._persistUi=persistUi;
  persistUi();
  bEl.querySelector('.bp-filter')?.addEventListener('input',()=>_bpFilterConns(bEl));
  bEl.querySelector('.bp-filter-mode')?.addEventListener('change',()=>_bpFilterConns(bEl));
  bEl.querySelector('.bp-btn-all')?.addEventListener('click',()=>{for(const x of ctx.conns)ctx._checked.add(x.id);for(const a of ctx._pendingAdds)ctx._checked.add(a.id);_bpFilterConns(bEl);});
  bEl.querySelector('.bp-btn-none')?.addEventListener('click',()=>{ctx._checked.clear();_bpFilterConns(bEl);});
  bEl.querySelector('.bp-btn-rec-checked')?.addEventListener('click',()=>_bpRecoverChecked(bEl));
  bEl.querySelector('.bp-btn-del-checked')?.addEventListener('click',()=>_bpDelChecked(bEl));
  bEl.querySelector('.bp-btn-apply')?.addEventListener('click',()=>_bpApply(bEl));
  bEl.querySelector('.bp-ac-pattern')?.addEventListener('input',()=>_bpAutoMatch(bEl));
  bEl.querySelector('.bp-ac-btn-all')?.addEventListener('click',()=>{for(const x of ctx._acCands)ctx._acChecked.add(x.id);_bpRenderAC(bEl);});
  bEl.querySelector('.bp-ac-btn-none')?.addEventListener('click',()=>{ctx._acChecked.clear();_bpRenderAC(bEl);});
  bEl.querySelector('.bp-ac-btn-add')?.addEventListener('click',()=>_bpAddChecked(bEl));
  bEl.querySelector('.bp-conn-list')?.addEventListener('click',e=>{
    const cb=e.target.closest('[data-bp-cb]');
    if(cb){const id=cb.getAttribute('data-bp-cb');if(ctx._checked.has(id))ctx._checked.delete(id);else ctx._checked.add(id);_bpFilterConns(bEl);return;}
    const delBtn=e.target.closest('[data-bp-del]');
    if(delBtn){const id=delBtn.getAttribute('data-bp-del');if(ctx._pendingDels.has(id))ctx._pendingDels.delete(id);else ctx._pendingDels.add(id);_bpFilterConns(bEl);return;}
    const paDel=e.target.closest('[data-bp-pa-del]');
    if(paDel){const id=paDel.getAttribute('data-bp-pa-del');if(ctx._pendingDelAdds.has(id))ctx._pendingDelAdds.delete(id);else ctx._pendingDelAdds.add(id);_bpFilterConns(bEl);}
  });
  _bpFilterConns(bEl);
  _bpAutoMatch(bEl);
}
function _bpFilterConns(bEl){
  const ctx=bEl?._bpCtx;if(!ctx)return;
  const input=bEl.querySelector('.bp-filter');
  const list=bEl.querySelector('.bp-conn-list');
  const info=bEl.querySelector('.bp-filter-info');
  const pendingEl=bEl.querySelector('.bp-pending-info');
  const selEl=bEl.querySelector('.bp-sel-info');
  if(!list||!info)return;
  const filter=input?.value||'';let re=null;
  if(filter)try{re=new RegExp(filter,'i');}catch{info.textContent='⚠ invalid regex';list.innerHTML='';return;}
  const mode=bEl.querySelector('.bp-filter-mode')?.value||'all';
  const test=(lTxt,rTxt)=>{if(!re)return true;if(mode==='src')return re.test(lTxt);if(mode==='dst')return re.test(rTxt);return re.test(lTxt)||re.test(rTxt);};
  let n=0,checkedN=0,html='';
  for(const c of ctx.conns){
    const si=instances[c.srcInst],di=instances[c.dstInst];
    const lLabel=(si?.instanceName||'?')+'.'+c.srcPort;
    const rLabel=(di?.instanceName||'?')+'.'+c.dstPort;
    if(!test(lLabel,rLabel))continue;
    const isDel=ctx._pendingDels.has(c.id),isChk=ctx._checked.has(c.id);
    const sp=si?.getPort(c.srcPort),dp=di?.getPort(c.dstPort);
    const lDir=sp?.direction||'',rDir=dp?.direction||'';
    const invBadge=c.invert?' <b style="color:var(--warning)">~</b>':'';
    const arrow=['inout','interface'].includes(lDir)||['inout','interface'].includes(rDir)?'⇄':'⮞';
    html+=`<div style="padding:2px 4px;border-bottom:1px solid var(--border);display:flex;align-items:center;gap:3px;${isDel?'opacity:.35;text-decoration:line-through':''}">
      <input type="checkbox" data-bp-cb="${c.id}" ${isChk?'checked':''} style="flex:none;margin:0;cursor:pointer">
      <span style="width:5px;height:5px;border-radius:50%;flex:none;background:${_batchInstColor(c.srcInst)}"></span>
      <span style="color:var(--text);flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:10px" title="${escHtml(lLabel)}">${escHtml(lLabel)}${c.srcSlice?`<span style="color:var(--accent2)">${escHtml(c.srcSlice)}</span>`:''}</span>
      <span style="color:var(--accent);font-size:10px;flex:none">${arrow}${invBadge}</span>
      <span style="color:var(--text);flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:right;font-size:10px" title="${escHtml(rLabel)}">${escHtml(rLabel)}${c.dstSlice?`<span style="color:var(--accent2)">${escHtml(c.dstSlice)}</span>`:''}</span>
      <span style="width:5px;height:5px;border-radius:50%;flex:none;background:${_batchInstColor(c.dstInst)}"></span>
      <button data-bp-del="${c.id}" style="flex:none;font-size:9px;padding:0 4px;border:none;background:transparent;color:${isDel?'var(--success)':'var(--danger)'};cursor:pointer" title="${isDel?'Recover':'Delete'}">${isDel?'↩':'×'}</button>
    </div>`;
    n++;if(isChk&&!isDel)checkedN++;
  }
  for(const a of ctx._pendingAdds){
    const si=instances[a.srcInst],di=instances[a.dstInst];
    const lLabel=(si?.instanceName||'?')+'.'+a.srcPort;
    const rLabel=(di?.instanceName||'?')+'.'+a.dstPort;
    if(!test(lLabel,rLabel))continue;
    const sp=si?.getPort(a.srcPort),dp=di?.getPort(a.dstPort);
    const sDir=sp?.direction||'',dDir=dp?.direction||'';
    const arrow=['inout','interface'].includes(sDir)||['inout','interface'].includes(dDir)?'⇄':((sDir==='output'&&dDir==='input')?'⮞':'⮜');
    const isPaDel=ctx._pendingDelAdds.has(a.id),isPaChk=ctx._checked.has(a.id);
    html+=`<div style="padding:2px 4px;border-bottom:1px solid var(--border);display:flex;align-items:center;gap:3px;background:${isPaDel?'rgba(0,200,83,.06)':'rgba(0,200,83,.14)'};${isPaDel?'opacity:.35;text-decoration:line-through':''}">
      <input type="checkbox" data-bp-cb="${a.id}" ${isPaChk?'checked':''} style="flex:none;margin:0;cursor:pointer">
      <span style="width:5px;height:5px;border-radius:50%;flex:none;background:${_batchInstColor(a.srcInst)}"></span>
      <span style="color:${isPaDel?'var(--text)':'var(--success)'};flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:10px" title="${escHtml(lLabel)}">${escHtml(lLabel)}</span>
      <span style="color:var(--accent);font-size:10px;flex:none">${arrow}</span>
      <span style="color:${isPaDel?'var(--text)':'var(--success)'};flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:right;font-size:10px" title="${escHtml(rLabel)}">${escHtml(rLabel)}</span>
      <span style="width:5px;height:5px;border-radius:50%;flex:none;background:${_batchInstColor(a.dstInst)}"></span>
      <button data-bp-pa-del="${a.id}" style="flex:none;font-size:9px;padding:0 4px;border:none;background:transparent;color:${isPaDel?'var(--success)':'var(--danger)'};cursor:pointer" title="${isPaDel?'Recover':'Cancel'}">${isPaDel?'↩':'×'}</button>
    </div>`;
    n++;if(isPaChk&&!isPaDel)checkedN++;
  }
  const activeAdds=ctx._pendingAdds.filter(a=>!ctx._pendingDelAdds.has(a.id)).length;
  const totalPending=ctx._pendingDels.size+activeAdds;
  list.innerHTML=html||`<div style="padding:4px;font-size:10px;color:#777;text-align:center">no connections</div>`;
  const badge=bEl.querySelector('.bp-count-badge');if(badge)badge.textContent=`${n} wire(s)`;
  info.textContent=filter?`${n} / ${ctx.conns.length}`:'';
  if(pendingEl)pendingEl.style.display=totalPending>0?'block':'none';
  if(selEl){selEl.style.display=checkedN>0?'block':'none';selEl.textContent=`${checkedN} checked`;}
  _bpRenderUnconn(bEl);
}
function _bpComputeWiredMap(ctx){
  const wired=new Map();
  for(const id of ctx.selIds)wired.set(id,new Set());
  for(const c of connections){
    if(ctx._pendingDels.has(c.id))continue;
    if(wired.has(c.srcInst))wired.get(c.srcInst).add(c.srcPort);
    if(wired.has(c.dstInst))wired.get(c.dstInst).add(c.dstPort);
  }
  for(const a of ctx._pendingAdds){
    if(ctx._pendingDelAdds.has(a.id))continue;
    if(wired.has(a.srcInst))wired.get(a.srcInst).add(a.srcPort);
    if(wired.has(a.dstInst))wired.get(a.dstInst).add(a.dstPort);
  }
  return wired;
}
function _bpCollectUnconnList(ctx,colFilter,wiredMap,re){
  const instIds=colFilter==='all'?ctx.selIds:[colFilter];
  const out=[];
  for(const iid of instIds){
    const inst=instances[iid];if(!inst)continue;
    const wSet=wiredMap.get(iid)||new Set();
    for(const p of inst.ports){
      if(wSet.has(p.name))continue;
      const hasTie=!!(inst._ties&&inst._ties[p.name]!==undefined&&inst._ties[p.name]!=='')||_hasSliceBinding(inst,p.name);
      if(!ctx._showTied&&hasTie)continue;
      if(re&&!re.test(p.name)&&!re.test(inst.instanceName+'.'+p.name))continue;
      out.push({instId:iid,instName:inst.instanceName,portName:p.name,port:p,hasTie});
    }
  }
  out.sort((a,b)=>(a.instName.localeCompare(b.instName))||(a.portName.localeCompare(b.portName)));
  return out;
}
function _bpRenderUnconn(bEl){
  const ctx=bEl?._bpCtx;if(!ctx)return;
  const unconn=bEl.querySelector('.bp-unconn');if(!unconn)return;
  const wiredMap=_bpComputeWiredMap(ctx);
  let re=null,badRe=false;
  const fStr=String(ctx._ucFilter||'').trim();
  if(fStr){try{re=new RegExp(fStr,'i');}catch{badRe=true;}}
  const leftList=badRe?[]:_bpCollectUnconnList(ctx,ctx._leftFilter,wiredMap,re);
  const rightList=badRe?[]:_bpCollectUnconnList(ctx,ctx._rightFilter,wiredMap,re);
  // Deduplicated visible pool for match count & pooled batch tie
  const visMap=new Map();
  for(const it of [...leftList,...rightList])visMap.set(it.instId+'::'+it.portName,it);
  ctx._visibleUnconn=[...visMap.values()];
  const matchCount=ctx._visibleUnconn.length;
  const multi3=ctx.selIds.length>=3;
  const buildOpts=curVal=>{
    let opts=`<option value="all" ${curVal==='all'?'selected':''}>All (${ctx.selIds.length})</option>`;
    for(const iid of ctx.selIds){
      const nm=instances[iid]?.instanceName||iid;
      opts+=`<option value="${escHtml(iid)}" ${curVal===iid?'selected':''}>${escHtml(nm)}</option>`;
    }
    return opts;
  };
  const colHdr=(side,curVal)=>{
    if(multi3){
      return `<select class="bp-col-sel-${side}" data-ro-allow style="width:100%;font-size:9px;padding:2px 3px;background:var(--bg1);color:var(--text);border:1px solid var(--border);border-radius:3px">${buildOpts(curVal)}</select>`;
    }
    const inst=instances[curVal];
    return `<div style="display:flex;align-items:center;gap:4px;font-size:9px;font-weight:600;color:var(--accent2);padding:2px 4px;overflow:hidden"><span style="width:6px;height:6px;border-radius:50%;flex:none;background:${_batchInstColor(curVal)}"></span><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escHtml(inst?.instanceName||'?')}</span></div>`;
  };
  const renderRow=(it,side)=>{
    const d=it.port.direction==='output'?'out':it.port.direction==='input'?'in':'inout';
    const curSel=side==='l'?ctx._selLeft:ctx._selRight;
    const isSel=!!(curSel&&curSel.instId===it.instId&&curSel.portName===it.portName);
    const colFilter=side==='l'?ctx._leftFilter:ctx._rightFilter;
    const lbl=colFilter==='all'?(it.instName+'.'+it.portName):it.portName;
    const tieBadge=ctx._showTied&&it.hasTie&&typeof _tieIcon==='function'?_tieIcon(instances[it.instId],it.port):'';
    const instDot=`<span style="width:5px;height:5px;border-radius:50%;flex:none;background:${_batchInstColor(it.instId)}"></span>`;
    const dirDot=`<span style="width:5px;height:5px;border-radius:50%;flex:none;background:var(--port-${d})"></span>`;
    if(side==='l'){
      return `<div data-bp-uc-l="${escHtml(it.instId)}|${escHtml(it.portName)}" title="${escHtml(it.instName+'.'+it.portName)}" style="padding:2px 5px;display:flex;align-items:center;gap:3px;cursor:pointer;${isSel?'background:var(--accent);color:#fff;border-radius:3px':''}">${instDot}${dirDot}<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escHtml(lbl)}${tieBadge}</span></div>`;
    }
    return `<div data-bp-uc-r="${escHtml(it.instId)}|${escHtml(it.portName)}" title="${escHtml(it.instName+'.'+it.portName)}" style="padding:2px 5px;display:flex;align-items:center;gap:3px;justify-content:flex-end;cursor:pointer;${isSel?'background:var(--accent);color:#fff;border-radius:3px':''}"><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escHtml(lbl)}${tieBadge}</span>${dirDot}${instDot}</div>`;
  };
  const tiedStyle=ctx._showTied
    ?'background:var(--accent);color:#fff;border:1px solid var(--accent)'
    :'background:transparent;color:var(--text);border:1px solid var(--border);opacity:.75';
  const focusWasUc=typeof document!=='undefined'&&document.activeElement?.id==='batch-tie-regex';
  const selStart=focusWasUc?document.activeElement.selectionStart:null;
  const selEnd=focusWasUc?document.activeElement.selectionEnd:null;
  unconn.innerHTML=`<div class="group-card open" style="margin-top:2px">
    <div class="group-header" style="cursor:default;display:flex;align-items:center;gap:4px">
      <span class="group-name" style="font-size:10px">🧶 Unconnected Ports</span>
      <span class="bp-uc-count" style="font-size:9px;color:#888;margin-left:auto">${badRe?'⚠ regex':`${matchCount} matched`}</span>
      <button type="button" class="bp-btn-show-tied" data-ro-allow title="Toggle showing already-tied ports" style="font-size:9px;padding:1px 5px;border-radius:3px;cursor:pointer;${tiedStyle}">🏷 Tied</button>
    </div>
    <div class="group-body">
      <div style="padding:4px 5px;border-bottom:1px solid var(--border)">
        <input type="text" id="batch-tie-regex" class="bp-uc-filter" data-ro-allow value="${escHtml(ctx._ucFilter)}" placeholder="Filter ports (e.g. scan_en|test_mode)..." style="width:100%;box-sizing:border-box;font-size:10px;padding:3px 6px;background:var(--bg);color:var(--text);border:1px solid var(--border);border-radius:3px;outline:none">
      </div>
      <div style="display:flex;border-bottom:1px solid var(--border);background:var(--bg2)">
        <div style="flex:1;min-width:0;padding:3px;border-right:1px solid var(--border)">${colHdr('l',ctx._leftFilter)}</div>
        <div style="flex:1;min-width:0;padding:3px">${colHdr('r',ctx._rightFilter)}</div>
      </div>
      <div style="display:flex;max-height:130px;overflow-y:auto;font-size:9px">
        <div style="flex:1;min-width:0;border-right:1px solid var(--border)">${leftList.map(it=>renderRow(it,'l')).join('')||'<div style="padding:6px;color:#8a92a0;text-align:center">—</div>'}</div>
        <div style="flex:1;min-width:0">${rightList.map(it=>renderRow(it,'r')).join('')||'<div style="padding:6px;color:#8a92a0;text-align:center">—</div>'}</div>
      </div>
      <div style="display:flex;gap:4px;flex-wrap:wrap;padding:5px;border-top:1px solid var(--border);background:var(--bg2)">
        <button class="mica-btn sm" onclick="batchRegexTie('0')">0️⃣ Tie 0</button>
        <button class="mica-btn sm" onclick="batchRegexTie('1')">1️⃣ Tie 1</button>
        <button class="mica-btn sm" onclick="batchRegexTie('top')">🔝 Top</button>
        <button class="mica-btn sm" onclick="batchRegexTie('float')">💤 Float</button>
        <button class="mica-btn sm danger" onclick="batchRegexTie('clear')">🧹 Clear</button>
      </div>
    </div>
  </div>`;
  const ucInp=unconn.querySelector('#batch-tie-regex');
  if(focusWasUc&&ucInp){ucInp.focus();if(selStart!==null)ucInp.setSelectionRange(selStart,selEnd);}
  ucInp?.addEventListener('input',e=>{ctx._ucFilter=e.target.value;ctx._persistUi?.();_bpRenderUnconn(bEl);});
  unconn.querySelector('.bp-btn-show-tied')?.addEventListener('click',()=>{ctx._showTied=!ctx._showTied;ctx._persistUi?.();_bpRenderUnconn(bEl);});
  unconn.querySelector('.bp-col-sel-l')?.addEventListener('change',e=>{ctx._leftFilter=e.target.value;ctx._selLeft=null;ctx._persistUi?.();_bpRenderUnconn(bEl);_bpAutoMatch(bEl);});
  unconn.querySelector('.bp-col-sel-r')?.addEventListener('change',e=>{ctx._rightFilter=e.target.value;ctx._selRight=null;ctx._persistUi?.();_bpRenderUnconn(bEl);_bpAutoMatch(bEl);});
  const syncPattern=()=>{
    const fmt=(sel,colF)=>!sel?'':(colF==='all'?`${instances[sel.instId]?.instanceName||''}.${sel.portName}`:sel.portName);
    const s=fmt(ctx._selLeft,ctx._leftFilter),d=fmt(ctx._selRight,ctx._rightFilter);
    const v=(s&&d)?`${s},${d}`:(s?`${s},`:(d?`,${d}`:''));
    const inp=bEl.querySelector('.bp-ac-pattern');if(inp)inp.value=v;
    _bpAutoMatch(bEl);
  };
  unconn.querySelectorAll('[data-bp-uc-l]').forEach(el=>{
    el.addEventListener('click',()=>{
      const [instId,portName]=el.getAttribute('data-bp-uc-l').split('|');
      const same=ctx._selLeft&&ctx._selLeft.instId===instId&&ctx._selLeft.portName===portName;
      ctx._selLeft=same?null:{instId,portName};
      syncPattern();_bpRenderUnconn(bEl);
    });
  });
  unconn.querySelectorAll('[data-bp-uc-r]').forEach(el=>{
    el.addEventListener('click',()=>{
      const [instId,portName]=el.getAttribute('data-bp-uc-r').split('|');
      const same=ctx._selRight&&ctx._selRight.instId===instId&&ctx._selRight.portName===portName;
      ctx._selRight=same?null:{instId,portName};
      syncPattern();_bpRenderUnconn(bEl);
    });
  });
  if(typeof isReadOnlyView==='function'&&isReadOnlyView()){
    unconn.querySelectorAll('button:not([data-ro-allow])').forEach(el=>{el.disabled=true;el.style.opacity='0.55';});
  }
}
function _bpAutoMatch(bEl){
  const ctx=bEl?._bpCtx;if(!ctx)return;
  const pat=String(bEl.querySelector('.bp-ac-pattern')?.value||'').trim();
  const list=bEl.querySelector('.bp-ac-list');
  if(!pat&&!ctx._selLeft&&!ctx._selRight){
    ctx._acCands=[];ctx._acChecked=new Set();
    if(list)list.innerHTML=`<div style="padding:4px;font-size:10px;color:#777;text-align:center">click ports below or type Src,Dst filter</div>`;
    return;
  }
  let reBoth=null,reL=null,reR=null;
  try{
    if(pat.includes(',')){
      const ci=pat.indexOf(',');
      const pl=pat.slice(0,ci).trim(),pr=pat.slice(ci+1).trim();
      if(pl)reL=new RegExp(pl,'i');
      if(pr)reR=new RegExp(pr,'i');
    }else if(pat){
      reBoth=new RegExp(pat,'i');
    }
  }catch{
    if(list)list.innerHTML=`<div style="padding:4px;font-size:10px;color:var(--danger)">⚠ invalid regex</div>`;
    return;
  }
  const activePairs=new Set();
  for(const c of ctx.conns){
    if(ctx._pendingDels.has(c.id))continue;
    activePairs.add(`${c.srcInst}|${c.srcPort}|${c.dstInst}|${c.dstPort}`);
    activePairs.add(`${c.dstInst}|${c.dstPort}|${c.srcInst}|${c.srcPort}`);
  }
  for(const a of ctx._pendingAdds){
    if(ctx._pendingDelAdds.has(a.id))continue;
    activePairs.add(`${a.srcInst}|${a.srcPort}|${a.dstInst}|${a.dstPort}`);
    activePairs.add(`${a.dstInst}|${a.dstPort}|${a.srcInst}|${a.srcPort}`);
  }
  const extDrivenInputs=new Set();
  for(const c of connections){
    if(ctx._pendingDels.has(c.id))continue;
    if(ctx.selSet.has(c.dstInst)&&instances[c.dstInst]?.getPort(c.dstPort)?.direction==='input'){
      extDrivenInputs.add(`${c.dstInst}|${c.dstPort}`);
    }
    if(ctx.selSet.has(c.srcInst)&&instances[c.srcInst]?.getPort(c.srcPort)?.direction==='input'){
      extDrivenInputs.add(`${c.srcInst}|${c.srcPort}`);
    }
  }
  for(const iid of ctx.selIds){
    const inst=instances[iid];if(!inst)continue;
    for(const [pn,slices] of Object.entries(inst._constSlices||{})){
      if(Array.isArray(slices)&&slices.length>0&&inst.getPort(pn)?.direction==='input')extDrivenInputs.add(`${iid}|${pn}`);
    }
    for(const [pn,slices] of Object.entries(inst._sliceTopTies||{})){
      if(Array.isArray(slices)&&slices.length>0&&inst.getPort(pn)?.direction==='input')extDrivenInputs.add(`${iid}|${pn}`);
    }
  }
  for(const a of ctx._pendingAdds){
    if(ctx._pendingDelAdds.has(a.id)||a.dstSlice)continue;
    if(ctx.selSet.has(a.dstInst)&&instances[a.dstInst]?.getPort(a.dstPort)?.direction==='input'){
      extDrivenInputs.add(`${a.dstInst}|${a.dstPort}`);
    }
    if(ctx.selSet.has(a.srcInst)&&instances[a.srcInst]?.getPort(a.srcPort)?.direction==='input'){
      extDrivenInputs.add(`${a.srcInst}|${a.srcPort}`);
    }
  }
  const leftInstIds=ctx._leftFilter==='all'?ctx.selIds:[ctx._leftFilter];
  const rightInstIds=ctx._rightFilter==='all'?ctx.selIds:[ctx._rightFilter];
  const leftPool=[];
  for(const iid of leftInstIds){
    const inst=instances[iid];if(!inst)continue;
    for(const p of inst.ports){
      if(p.direction==='input'&&extDrivenInputs.has(`${iid}|${p.name}`))continue;
      const full=inst.instanceName+'.'+p.name;
      if(reL&&!reL.test(p.name)&&!reL.test(full))continue;
      leftPool.push({instId:iid,instName:inst.instanceName,portName:p.name,dir:p.direction,full});
    }
  }
  const rightPool=[];
  for(const iid of rightInstIds){
    const inst=instances[iid];if(!inst)continue;
    for(const p of inst.ports){
      if(p.direction==='input'&&extDrivenInputs.has(`${iid}|${p.name}`))continue;
      const full=inst.instanceName+'.'+p.name;
      if(reR&&!reR.test(p.name)&&!reR.test(full))continue;
      rightPool.push({instId:iid,instName:inst.instanceName,portName:p.name,dir:p.direction,full});
    }
  }
  const cands=[],seenPairs=new Set();
  const MAX_CANDS=150;
  outer:for(const lp of leftPool){
    for(const rp of rightPool){
      if(lp.instId===rp.instId&&lp.portName===rp.portName)continue;
      if(lp.dir==='output'&&rp.dir==='output')continue;
      if(lp.dir==='input'&&rp.dir==='input')continue;
      if((lp.dir==='interface')!==(rp.dir==='interface'))continue;
      if(reBoth&&!reBoth.test(lp.portName+','+rp.portName)&&!reBoth.test(lp.full+','+rp.full))continue;
      const pk=`${lp.instId}|${lp.portName}|${rp.instId}|${rp.portName}`;
      const rk=`${rp.instId}|${rp.portName}|${lp.instId}|${lp.portName}`;
      if(activePairs.has(pk)||seenPairs.has(pk)||seenPairs.has(rk))continue;
      // Check if in pending delete (offer recovery)
      const recConn=ctx.conns.find(c=>ctx._pendingDels.has(c.id)&&(
        (c.srcInst===lp.instId&&c.srcPort===lp.portName&&c.dstInst===rp.instId&&c.dstPort===rp.portName)||
        (c.srcInst===rp.instId&&c.srcPort===rp.portName&&c.dstInst===lp.instId&&c.dstPort===lp.portName)
      ));
      seenPairs.add(pk);
      cands.push({
        id:recConn?('bp_rec_'+recConn.id):('bp_ac_'+pk),
        srcInst:lp.instId,srcName:lp.instName,sn:lp.portName,srcDir:lp.dir,
        dstInst:rp.instId,dstName:rp.instName,dn:rp.portName,dstDir:rp.dir,
        _recover:recConn?recConn.id:null,
      });
      if(cands.length>=MAX_CANDS)break outer;
    }
  }
  ctx._acCands=cands;ctx._acChecked=new Set();
  if(cands.length===1)ctx._acChecked.add(cands[0].id);
  _bpRenderAC(bEl);
}
function _bpRenderAC(bEl){
  const ctx=bEl?._bpCtx;if(!ctx)return;
  const list=bEl.querySelector('.bp-ac-list');if(!list)return;
  const cands=ctx._acCands||[],checked=ctx._acChecked||new Set();
  let h='';
  for(const c of cands){
    const lTxt=c.srcName+'.'+c.sn,rTxt=c.dstName+'.'+c.dn;
    const arrow=['inout','interface'].includes(c.srcDir)||['inout','interface'].includes(c.dstDir)?'⇄':(c.srcDir==='output'&&c.dstDir==='input'?'⮞':'⮜');
    h+=`<div style="padding:2px 4px;border-bottom:1px solid var(--border);display:flex;align-items:center;gap:3px;font-size:10px">
      <input type="checkbox" data-bp-ac="${escHtml(c.id)}" ${checked.has(c.id)?'checked':''} style="flex:none;margin:0;cursor:pointer">
      <span style="width:5px;height:5px;border-radius:50%;flex:none;background:${_batchInstColor(c.srcInst)}"></span>
      <span style="color:var(--text);flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${escHtml(lTxt)}">${escHtml(lTxt)}</span>
      <span style="color:var(--accent);font-size:10px;flex:none">${arrow}</span>
      <span style="color:var(--text);flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:right" title="${escHtml(rTxt)}">${escHtml(rTxt)}</span>
      <span style="width:5px;height:5px;border-radius:50%;flex:none;background:${_batchInstColor(c.dstInst)}"></span>
    </div>`;
  }
  list.innerHTML=h||`<div style="padding:4px;font-size:10px;color:#777;text-align:center">no compatible pairs</div>`;
  list.querySelectorAll('input[data-bp-ac]').forEach(cb=>{
    cb.addEventListener('change',()=>{
      const id=cb.getAttribute('data-bp-ac');
      if(cb.checked)ctx._acChecked.add(id);else ctx._acChecked.delete(id);
    });
  });
}
function _bpAddChecked(bEl){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  const ctx=bEl?._bpCtx;if(!ctx)return;
  if(!ctx._acChecked||ctx._acChecked.size===0){toast('No pairs checked','info');return;}
  let added=0,recovered=0;
  for(const c of ctx._acCands){
    if(!ctx._acChecked.has(c.id))continue;
    if(c._recover){
      if(ctx._pendingDels.delete(c._recover))recovered++;
    }else{
      ctx._pendingAdds.push({id:'_bpa_'+Date.now()+'_'+(added++),srcInst:c.srcInst,srcPort:c.sn,dstInst:c.dstInst,dstPort:c.dn});
    }
  }
  const msg=[];if(added>0)msg.push(`+${added} new`);if(recovered>0)msg.push(`↩${recovered} recovered`);
  if(msg.length)toast(`Queued: ${msg.join(', ')} — click Apply`,'info');
  ctx._selLeft=null;ctx._selRight=null;
  const inp=bEl.querySelector('.bp-ac-pattern');if(inp)inp.value='';
  ctx._acCands=[];ctx._acChecked=new Set();
  _bpFilterConns(bEl);_bpAutoMatch(bEl);
}
function _bpDelChecked(bEl){
  const ctx=bEl?._bpCtx;if(!ctx)return;
  const connSet=new Set(ctx.conns.map(c=>c.id));
  let n=0;
  for(const cid of ctx._checked){
    if(connSet.has(cid)){if(!ctx._pendingDels.has(cid)){ctx._pendingDels.add(cid);n++;}}
    else{if(!ctx._pendingDelAdds.has(cid)){ctx._pendingDelAdds.add(cid);n++;}}
  }
  if(n===0){toast('No new items to delete','info');return;}
  ctx._checked.clear();
  _bpFilterConns(bEl);
}
function _bpRecoverChecked(bEl){
  const ctx=bEl?._bpCtx;if(!ctx)return;
  let n=0;
  for(const cid of ctx._checked){
    if(ctx._pendingDels.delete(cid))n++;
    if(ctx._pendingDelAdds.delete(cid))n++;
  }
  if(n===0){toast('No pending-delete items checked','info');return;}
  ctx._checked.clear();
  _bpFilterConns(bEl);
}
function _bpApply(bEl){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  const ctx=bEl?._bpCtx;if(!ctx)return;
  const dels=ctx._pendingDels||new Set();
  const activeAdds=(ctx._pendingAdds||[]).filter(a=>!ctx._pendingDelAdds.has(a.id));
  if(dels.size===0&&activeAdds.length===0){toast('No pending changes','info');return;}
  const before=captureState();
  for(const cid of dels){
    const delC=connections.find(c=>c.id===cid);
    connections=connections.filter(c=>c.id!==cid);
    if(delC?.dstSlice&&typeof _cleanupOrphanConstSlices==='function')_cleanupOrphanConstSlices(delC.dstInst,delC.dstPort);
  }
  const beforeLen=connections.length;
  for(const a of activeAdds){
    addConnection(a.srcInst,a.srcPort,a.dstInst,a.dstPort,{skipSnapshot:true});
  }
  const nd=before.connections.length-beforeLen,na=connections.length-beforeLen;
  if(!nd&&!na){toast('No changes','info');return;}
  saveSnapshot({before});
  refreshConnectionWarnings();
  renderAllInstances();updateProps();
  if(typeof scanErrors==='function')scanErrors();
  toast(`Applied: -${nd} +${na}`,'success');
}
function _updateConnField(cid,field,val){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  const c=connections.find(x=>x.id===cid);if(!c)return;
  const clean=String(val||'').trim();
  if((field==='srcSlice'||field==='dstSlice')&&clean&&!(typeof _isValidSliceExpr==='function'?_isValidSliceExpr(clean):/^(?:\[\s*[^:\]]+(?:\s*:\s*[^\]]+)?\s*\])+$/.test(clean))){
    toast('Invalid slice format (use e.g. [15:0], [0], or [0][7:0])','error');
    updateProps();
    return;
  }
  saveSnapshot();
  c[field]=clean||null;
  if(field==='dstSlice'&&!clean&&typeof _cleanupOrphanConstSlices==='function')_cleanupOrphanConstSlices(c.dstInst,c.dstPort);
  refreshConnectionWarnings();
  if(typeof scanErrors==='function')scanErrors();
  renderAllConnectionsRaf();updateProps();
}
function promoteGroupToTop(instId,grpName){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  const inst=instances[instId];if(!inst)return;
  const g=inst.portGroups.find(x=>x.name===grpName);if(!g)return;
  const wired=new Set();
  const wiredSlices=new Set();
  const wiredFull=new Set();
  for(const c of connections){
    if(c.srcInst===instId){wired.add(c.srcPort);if(c.srcSlice)wiredSlices.add(c.srcPort+'::'+c.srcSlice);else wiredFull.add(c.srcPort);}
    if(c.dstInst===instId){wired.add(c.dstPort);if(c.dstSlice)wiredSlices.add(c.dstPort+'::'+c.dstSlice);else wiredFull.add(c.dstPort);}
  }
  let cnt=0;
  saveSnapshot();
  const usedTopNames=(typeof _collectUsedTopNames==='function')?_collectUsedTopNames():new Set();
  if(g.slotMeta&&g.slotMeta.portSlices){
    if(!inst._sliceTopTies)inst._sliceTopTies={};
    for(const pn of g.portNames){
      const sl=g.slotMeta.portSlices[pn];
      if(!sl||wiredSlices.has(pn+'::'+sl)||wiredFull.has(pn)||inst._ties?.[pn]||(inst._constSlices?.[pn]||[]).some(x=>x.slice===sl))continue;
      const p=inst.getPort(pn);if(!p)continue;
      let tn=`${_topName(inst,p)}_s${g.slotMeta.slotIndex}`;
      if(usedTopNames.has(tn)){let n=1;while(usedTopNames.has(`${tn}_${n}`))n++;tn=`${tn}_${n}`;}
      usedTopNames.add(tn);
      if(!inst._sliceTopTies[pn])inst._sliceTopTies[pn]=[];
      const ex=inst._sliceTopTies[pn].find(x=>x.slice===sl);
      if(ex)ex.topName=tn;else inst._sliceTopTies[pn].push({slice:sl,topName:tn});
      cnt++;
    }
  }else{
    for(const pn of g.portNames){
      const hasSl=typeof _hasSliceBinding==='function'?_hasSliceBinding(inst,pn):!!((inst?._constSlices?.[pn]?.length>0)||(inst?._sliceTopTies?.[pn]?.length>0));
      if(wired.has(pn)||hasSl||inst._exposeTop?.[pn])continue;
      const p=inst.getPort(pn);if(!p)continue;
      const tn=(typeof _allocUniqueTopName==='function')?_allocUniqueTopName(inst,p,usedTopNames):_topName(inst,p);
      inst._ties[pn]='top:'+tn;
      if(!inst._tiesKind)inst._tiesKind={};
      inst._tiesKind[pn]='T';
      cnt++;
    }
  }
  if(cnt===0&&undoStack.length>0){undoStack.pop();updateUndoButtons();toast('All ports in group are already wired','info');return;}
  renderAllInstances();updateProps();if(typeof renderTopPorts==='function')renderTopPorts();
  toast(`Promoted ${cnt} port(s) from ${grpName} to Top`,'success');
}
function splitGroupSlotsUI(instId,grpName){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  const inst=instances[instId];if(!inst)return;
  const gIdx=inst.portGroups.findIndex(x=>x.name===grpName);if(gIdx<0)return;
  if(_rejectSlotEdit(inst.portGroups[gIdx]))return;
  const nStr=prompt(`Split "${grpName}" into how many virtual slots (N >= 2)?`,'4');
  const N=parseInt(nStr||'',10);
  if(!Number.isInteger(N)||N<2){if(nStr!==null)toast('Slot count must be an integer >= 2','error');return;}
  const res=grouper.splitGroupIntoSlots(inst.portGroups[gIdx],inst.ports,inst.getEvalParams(),{slotCount:N,order:'lsb',origin:'user',locked:true});
  if(!res){toast(`Cannot split "${grpName}" into ${N} slots (port widths not divisible by ${N})`,'error');return;}
  const existing=new Set(inst.portGroups.map(g=>g.name));
  if(res.slotGroups.some(g=>existing.has(g.name))){toast('Virtual slot name conflicts with an existing group','error');return;}
  saveSnapshot();
  inst.portGroups.splice(gIdx,1,...res.slotGroups);
  for(const pn of res.leftover){if(!inst.ungroupedPorts.includes(pn))inst.ungroupedPorts.push(pn);}
  syncGroupsToSameModule(inst);
  renderAllInstances();updateProps();
  toast(`Split "${grpName}" into ${N} slots`,'success');
}
function mergeGroupSlotsUI(instId,grpName){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  const inst=instances[instId];if(!inst)return;
  const g=inst.portGroups.find(x=>x.name===grpName);if(!g||!g.slotMeta)return;
  const pk=g.slotMeta.parentGroup;
  const firstIdx=inst.portGroups.findIndex(x=>x.slotMeta?.parentGroup===pk);
  if(firstIdx<0)return;
  saveSnapshot();
  const merged={name:pk,role:g.role,protocol:g.protocol,family:g.family||null,origin:'user',locked:true,residualKey:g.residualKey||'',sigMap:{...(g.sigMap||{})},portNames:[...g.portNames]};
  inst.portGroups=inst.portGroups.filter(x=>x.slotMeta?.parentGroup!==pk);
  inst.portGroups.splice(firstIdx,0,merged);
  syncGroupsToSameModule(inst);
  renderAllInstances();updateProps();
  toast(`Merged slots back into "${pk}"`,'success');
}
function toggleSlotOrderUI(instId,grpName){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  const inst=instances[instId];if(!inst)return;
  const g=inst.portGroups.find(x=>x.name===grpName);if(!g||!g.slotMeta)return;
  const pk=g.slotMeta.parentGroup;
  const nextOrder=g.slotMeta.order==='msb'?'lsb':'msb';
  saveSnapshot();
  for(const gr of inst.portGroups){if(gr.slotMeta?.parentGroup===pk)gr.slotMeta.order=nextOrder;}
  inst.invalidateMeta?.();
  syncGroupsToSameModule(inst);
  renderAllInstances();updateProps();
  toast(`Switched "${pk}" slot order to ${nextOrder.toUpperCase()}`,'info');
}
function _canExpandStructPort(port){
  if(!port?.type||port.width||port.dimensions?.length||port.direction==='inout')return false;
  const def=parser.getStruct?.(port.type);
  return !!def?.fields?.length&&!def.hasUnsupportedFields;
}
function expandStructPortUI(instId,portName){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  if(typeof _expandStructPortToUserMod!=='function'){toast('Struct expander not available','error');return;}
  const inst=instances[instId];
  if(!inst)return;
  if(!_canExpandStructPort(inst.getPort(portName))){
    toast('Cannot expand this struct port: '+portName,'error');
    return;
  }
  saveSnapshot({includeParser:true});
  const created=_expandStructPortToUserMod(instId,portName,inst.x+260,inst.y,{skipSnapshot:true});
  if(!created){
    if(undoStack.length>0){undoStack.pop();updateUndoButtons();}
    toast('Failed to expand struct port (not a known packed struct)','error');
    return;
  }
  refreshModuleList();refreshConnectionWarnings();renderAllInstances();renderAllConnectionsRaf();updateProps();
  toast(`Expanded struct ${portName} → ${created.instanceName}`,'success');
}
function tieGroupZero(instId,grpName){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  const inst=instances[instId];if(!inst)return;
  const g=inst.portGroups.find(x=>x.name===grpName);if(!g)return;
  let cnt=0;
  saveSnapshot();
  if(g.slotMeta&&g.slotMeta.portSlices){
    if(!inst._constSlices)inst._constSlices={};
    for(const pn of g.portNames){
      const sl=g.slotMeta.portSlices[pn];if(!sl)continue;
      const p=inst.getPort(pn);if(!p||p.direction!=='input')continue;
      const hasWire=connections.some(c=>c.dstInst===instId&&c.dstPort===pn&&(!c.dstSlice||c.dstSlice===sl));
      if(hasWire||inst._ties?.[pn]||(inst._sliceTopTies?.[pn]||[]).some(x=>x.slice===sl))continue;
      if(!Array.isArray(inst._constSlices[pn]))inst._constSlices[pn]=[];
      const exCs=inst._constSlices[pn].find(x=>x.slice===sl);
      if(exCs)exCs.value="'0";
      else inst._constSlices[pn].push({slice:sl,value:"'0"});
      cnt++;
    }
  }else{
    const wired=new Set();
    for(const c of connections){if(c.srcInst===instId)wired.add(c.srcPort);if(c.dstInst===instId)wired.add(c.dstPort);}
    for(const pn of g.portNames){
      const hasSl=typeof _hasSliceBinding==='function'?_hasSliceBinding(inst,pn):!!((inst?._constSlices?.[pn]?.length>0)||(inst?._sliceTopTies?.[pn]?.length>0));
      if(wired.has(pn)||hasSl)continue;
      const p=inst.getPort(pn);if(!p||p.direction!=='input')continue;
      setTieValNoUpdate(inst,p,'0');
      cnt++;
    }
  }
  if(cnt===0&&undoStack.length>0){undoStack.pop();updateUndoButtons();toast('No unconnected inputs in group','info');return;}
  renderAllInstances();updateProps();
  toast(`Tied ${cnt} input(s) in ${grpName} to 0`,'success');
}
function _setWrapperPortRename(wid,autoName,newName){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  const w=wrappers.find(x=>x.id===wid);if(!w)return;
  const clean=String(newName||'').trim();
  if(clean&&clean!==autoName&&typeof _SV_ID_RE!=='undefined'&&!_SV_ID_RE.test(clean)){
    if(typeof toast==='function')toast(`Invalid SV port name: "${clean}"`,'error');
    updateProps();return;
  }
  const error=_boundaryNameError(w,{...w.portRenames,[autoName]:clean||autoName});
  if(error){toast(error,'error');updateProps();return;}
  saveSnapshot();
  if(!w.portRenames)w.portRenames={};
  if(clean&&clean!==autoName)w.portRenames[autoName]=clean;
  else delete w.portRenames[autoName];
  renderWrappers();renderAllConnectionsRaf();updateProps();
}
function _refreshWrapperScope(ids){
  for(const id of ids||[])instances[id]?.invalidateMeta?.();
  refreshConnectionWarnings();
  renderAllInstances();
  if(typeof scanErrors==='function')scanErrors();
  updateProps();
}
function _addWrapperParam(wid){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  const w=wrappers.find(x=>x.id===wid);if(!w)return;
  saveSnapshot();
  if(!w.params)w.params=[];
  const used=new Set(w.params.map(p=>p.name));
  let idx=w.params.length+1;
  while(used.has('PARAM_'+idx))idx++;
  w.params.push({name:'PARAM_'+idx,default:'32'});
  _refreshWrapperScope(w.instances);
}
function _editWrapperParam(wid,idx,field,val){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  const w=wrappers.find(x=>x.id===wid);if(!w||!w.params?.[idx])return;
  const clean=String(val||'').trim();
  if(field==='name'){
    if(!clean||(typeof _SV_ID_RE!=='undefined'&&!_SV_ID_RE.test(clean))){
      if(typeof toast==='function')toast(`Invalid SV parameter name: "${clean}"`,'error');
      updateProps();return;
    }
    if(w.params.some((p,i)=>i!==idx&&p.name===clean)){
      if(typeof toast==='function')toast(`Duplicate parameter "${clean}"`,'error');
      updateProps();return;
    }
  }
  saveSnapshot();
  w.params[idx][field]=clean;
  _refreshWrapperScope(w.instances);
}
function _delWrapperParam(wid,idx){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  const w=wrappers.find(x=>x.id===wid);if(!w||!w.params)return;
  saveSnapshot();
  w.params.splice(idx,1);
  _refreshWrapperScope(w.instances);
}
function _applyUserModTemplate(kind){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  if(!selectedId||!instances[selectedId])return;
  const inst=instances[selectedId];
  const ins=inst.ports.filter(p=>p.direction==='input').map(p=>p.name);
  const outs=inst.ports.filter(p=>p.direction==='output').map(p=>p.name);
  if(!ins.length||!outs.length){toast('Need at least 1 input and 1 output','error');return;}
  const out=outs[0];
  let body='';
  if(kind==='AND'){
    body=`    assign ${out} = ${ins.join(' & ')};`;
  }else if(kind==='OR'){
    body=`    assign ${out} = ${ins.join(' | ')};`;
  }else if(kind==='Concat'){
    body=`    assign ${out} = {${ins.join(', ')}};`;
  }else if(kind==='MUX'){
    const sel=ins.find(n=>/^(?:mux_)?sel\d*$/i.test(n))||ins[0];
    const dataIns=ins.filter(n=>n!==sel);
    if(dataIns.length<=1){
      body=`    assign ${out} = ${dataIns[0]||sel};`;
    }else if(dataIns.length===2){
      body=`    assign ${out} = ${sel} ? ${dataIns[1]} : ${dataIns[0]};`;
    }else{
      // [micartl #2.1] Continuous-assignment nested ternary chain (valid on wire outputs)
      let expr=dataIns[dataIns.length-1];
      for(let i=dataIns.length-2;i>=0;i--)expr=`(${sel} == ${i}) ? ${dataIns[i]} : ${expr}`;
      body=`    assign ${out} = ${expr};`;
    }
  }
  saveUserModuleContent(body);
  updateProps();
}
function _quickFixInvert(cid){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  const c=connections.find(x=>x.id===cid);if(!c)return;
  saveSnapshot();
  c.invert=!c.invert;
  refreshConnectionWarnings();
  if(typeof scanErrors==='function')scanErrors();
  renderAllConnectionsRaf();updateProps();
  toast(c.invert?'Connection inverted (~)':'Inversion cleared','success');
}
function _quickFixSlice(cid,sliceStr){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  const c=connections.find(x=>x.id===cid);if(!c)return;
  const sp=instances[c.srcInst]?.getPort(c.srcPort);
  if(c.srcSlice||sp?.dimensions?.length||_hasMultiBitElement(sp)||_extractTopBrackets(sp?.width).length>1)return;
  saveSnapshot();
  c.srcSlice=sliceStr;
  refreshConnectionWarnings();
  if(typeof scanErrors==='function')scanErrors();
  renderAllConnectionsRaf();updateProps();
  toast(`Applied slice ${sliceStr}`,'success');
}
function _quickFixSplice(cid){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  const c=connections.find(x=>x.id===cid);if(!c)return;
  const si=instances[c.srcInst],di=instances[c.dstInst];
  const sp=si?.getPort(c.srcPort),dp=di?.getPort(c.dstPort);
  if(!si||!di||!sp||!dp)return;
  saveSnapshot();
  const usedNames=new Set([...Object.values(parser.modules),...wrappers].map(m=>m.name));
  usedNames.add(confTopName);
  let modName;
  do{modName='adapter_'+(++userModuleIdx);}while(usedNames.has(modName));
  const key='__user__::'+modName;
  // [v3 #13 + micasoc2 P1-10] Resolve parameterized & sliced widths/dims before building adapter module
  const spEp=si.getEvalParams(),dpEp=di.getEvalParams();
  const rspRaw=typeof resolvePortForExport==='function'?resolvePortForExport(sp,spEp):sp;
  const rdpRaw=typeof resolvePortForExport==='function'?resolvePortForExport(dp,dpEp):dp;
  const rsp=(c.srcSlice&&typeof _slicePortShape==='function')?_slicePortShape(rspRaw,c.srcSlice,spEp):rspRaw;
  const rdp=(c.dstSlice&&typeof _slicePortShape==='function')?_slicePortShape(rdpRaw,c.dstSlice,dpEp):rdpRaw;
  const modDef={
    name:modName,filename:'__user__',key,params:[],
    ports:[
      {name:'din',direction:'input',width:rsp.width||'',dimensions:[...(rsp.dimensions||[])],type:typeof _preservePortTypeForSlice==='function'?_preservePortTypeForSlice(rspRaw,c.srcSlice):(c.srcSlice?'':(rspRaw.type||''))},
      {name:'dout',direction:'output',width:rdp.width||'',dimensions:[...(rdp.dimensions||[])],type:typeof _preservePortTypeForSlice==='function'?_preservePortTypeForSlice(rdpRaw,c.dstSlice):(c.dstSlice?'':(rdpRaw.type||''))},
    ]
  };
  parser.modules[key]=modDef;
  const midX=Math.round((si.x+di.x)/2),midY=Math.round((si.y+di.y)/2);
  const adp=new Instance(modDef,midX,midY);
  // [mica3 P2] Leave _userContent undefined so _genUserContent(adp) dynamically honors confUserModTrunc/confUserModPad
  instances[adp.id]=adp;
  connections=connections.filter(x=>x.id!==cid);
  addConnection(c.srcInst,c.srcPort,adp.id,'din',{skipSnapshot:true,fromAutoConnect:true,srcSlice:c.srcSlice||null,invert:!!c.invert});
  addConnection(adp.id,'dout',c.dstInst,c.dstPort,{skipSnapshot:true,fromAutoConnect:true,dstSlice:c.dstSlice||null});
  selectedConnId=null;selectedId=adp.id;
  refreshConnectionWarnings();
  if(typeof scanErrors==='function')scanErrors();
  renderAllInstances();renderAllConnectionsRaf();updateProps();
  toast(`Spliced ${adp.instanceName}`,'success');
}

function renameWrapperInstance(value){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  if(!selectedWrapper)return;
  const next=String(value||'').trim();
  if(!next||next===selectedWrapper.instanceName)return;
  if(typeof _SV_ID_RE!=='undefined'&&!_SV_ID_RE.test(next)){
    if(typeof toast==='function')toast(`Invalid SV identifier: "${next}"`,'error');
    updateProps();return;
  }
  saveSnapshot();
  selectedWrapper.instanceName=next;
  renderWrappers();updateProps();
}
function renameWrapperType(value){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  if(!selectedWrapper)return;
  const next=String(value||'').trim();
  if(!next||next===selectedWrapper.name)return;
  if(typeof _SV_ID_RE!=='undefined'&&!_SV_ID_RE.test(next)){
    if(typeof toast==='function')toast(`Invalid SV identifier: "${next}"`,'error');
    updateProps();return;
  }
  saveSnapshot();
  const oldDefault='u_'+selectedWrapper.name.toLowerCase().replace(/[^a-z0-9_]/g,'_');
  selectedWrapper.name=next;
  if(selectedWrapper.instanceName===oldDefault){
    let ni='u_'+next.toLowerCase().replace(/[^a-z0-9_]/g,'_'),idx=1;
    const used=new Set([...Object.values(instances||{}).map(x=>x.instanceName),...wrappers.filter(x=>x.id!==selectedWrapper.id).map(x=>x.instanceName)]);
    while(used.has(ni))ni='u_'+next.toLowerCase().replace(/[^a-z0-9_]/g,'_')+'_'+(++idx);
    selectedWrapper.instanceName=ni;
  }
  renderWrappers();updateProps();
}
function renameFromProp(){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  if(!selectedId)return;
  const inp=document.getElementById('prop-inst-name');
  if(!inp)return;
  const inst=instances[selectedId];
  const next=String(inp.value||'').trim();
  if(!inst)return;
  if(!next){inp.value=inst.instanceName;if(typeof toast==='function')toast('Instance name cannot be empty','error');return;}
  if(typeof _SV_ID_RE!=='undefined'&&!_SV_ID_RE.test(next)){
    inp.value=inst.instanceName;if(typeof toast==='function')toast(`Invalid SV identifier: "${next}"`,'error');return;
  }
  if(next===inst.instanceName)return;
  saveSnapshot();
  inst.instanceName=next;
  if(typeof renderSingleInstance==='function')renderSingleInstance(inst.id);else renderAllInstances();
  updateProps();
}
function renameUserModule(){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  if(!selectedId)return;
  const inst=instances[selectedId],inp=document.getElementById('prop-mod-type');
  if(!inst||!inp||!inst.moduleKey.startsWith('__user__::'))return;
  const newName=inp.value.trim();
  if(!newName||newName===inst.moduleName){inp.value=inst.moduleName;return;}
  if(typeof _SV_ID_RE!=='undefined'&&!_SV_ID_RE.test(newName)){
    inp.value=inst.moduleName;toast(`Invalid SV identifier: "${newName}"`,'error');return;
  }
  const newKey='__user__::'+newName;
  if(parser.getModules().some(m=>m.name===newName&&m.key!==inst.moduleKey)||wrappers.some(w=>w.name===newName)||newName===confTopName){
    inp.value=inst.moduleName;toast(`Module "${newName}" already exists`,'error');return;
  }
  saveSnapshot();
  const oldKey=inst.moduleKey;
  const base=inst.moduleName.toLowerCase().replace(/[^a-z0-9_]/g,'_');
  const oldDefault=base.startsWith('u_')?base:'u_'+base;
  const mod=parser.modules[oldKey];
  if(mod){
    delete parser.modules[oldKey];
    mod.name=newName;mod.key=newKey;
    parser.modules[newKey]=mod;
  }
  for(const c of Object.values(instances)){
    if(c.moduleKey===oldKey){
      c.moduleKey=newKey;c.moduleName=newName;
      if(c.instanceName===oldDefault)c.instanceName=c._autoName(newName);
    }
  }
  refreshModuleList();renderAllInstances();updateProps();
}
function toggleModuleLock(){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  const inp=document.getElementById('prop-mod-type');if(!inp||!selectedId)return;
  const btn=document.getElementById('btn-mod-lock');
  // Use data attribute to track state (avoid emoji textContent issues)
  if(!btn.dataset.state)btn.dataset.state=inp.disabled?'locked':'unlocked';
  if(btn.dataset.state==='unlocked'){
    // Currently unlocked: validate and migrate
    const mod=parser.getModules().find(m=>m.name===inp.value);
    if(!mod){toast('Module not found: '+inp.value,'error');return;}
    const inst=instances[selectedId];
    const oldKey=inst.moduleKey,newKey=mod.key;
    if(oldKey===newKey){inp.disabled=true;inp.style.opacity='.6';if(btn){btn.textContent='🔒';btn.dataset.state='locked';}return;}
    if(mod.key.startsWith('__user__::')){toast('Cannot change to user module','error');return;}
    saveSnapshot();
    const newPorts=new Set(mod.ports.map(p=>p.name));
    const newGroups=[];
    for(const g of inst.portGroups){const kept=g.portNames.filter(n=>newPorts.has(n));if(kept.length>=2||(kept.length>0&&g._userCreated)){g.portNames=kept;newGroups.push(g);}}
    inst.portGroups=newGroups;
    inst.clocks=inst.clocks.filter(n=>newPorts.has(n));
    inst.resets=inst.resets.filter(n=>newPorts.has(n));
    inst.ungroupedPorts=inst.ungroupedPorts.filter(n=>newPorts.has(n));
    if(inst.clockGroups){
      inst.clockGroups=inst.clockGroups.map(g=>({...g,portNames:g.portNames.filter(n=>newPorts.has(n))})).filter(g=>g.portNames.length>=2);
      if(inst.clockGroups.length===0)inst.clockGroups=null;
    }
    if(inst.resetGroups){
      inst.resetGroups=inst.resetGroups.map(g=>({...g,portNames:g.portNames.filter(n=>newPorts.has(n))})).filter(g=>g.portNames.length>=2);
      if(inst.resetGroups.length===0)inst.resetGroups=null;
    }
    const newTies={};for(const [k,v] of Object.entries(inst._ties||{})){if(newPorts.has(k))newTies[k]=v;}inst._ties=newTies;
    inst._tiesKind=Object.fromEntries(Object.entries(inst._tiesKind||{}).filter(([k])=>newPorts.has(k)));
    inst._exposeTop=Object.fromEntries(Object.entries(inst._exposeTop||{}).filter(([k])=>newPorts.has(k)));
    inst._dstDefaultFill=Object.fromEntries(Object.entries(inst._dstDefaultFill||{}).filter(([k])=>newPorts.has(k)));
    inst._constSlices=Object.fromEntries(Object.entries(inst._constSlices||{}).filter(([k])=>newPorts.has(k)));
    inst._sliceTopTies=Object.fromEntries(Object.entries(inst._sliceTopTies||{}).filter(([k])=>newPorts.has(k)));
    inst._portOverrides={};
    // Connection migration: skip for interface (handled separately)
    if(!mod.isInterface){
      for(const c of connections.filter(edge=>edge.srcInst===selectedId||edge.dstInst===selectedId)){
        const srcInst=instances[c.srcInst],dstInst=instances[c.dstInst];
        const srcOk=srcInst?(c.srcInst===selectedId?newPorts.has(c.srcPort):srcInst.ports.some(p=>p.name===c.srcPort)):false;
        const dstOk=dstInst?(c.dstInst===selectedId?newPorts.has(c.dstPort):dstInst.ports.some(p=>p.name===c.dstPort)):false;
        if(!srcOk||!dstOk){
          if(typeof selectedConnId!=='undefined'&&selectedConnId===c.id)selectedConnId=null;
          connections=connections.filter(x=>x.id!==c.id);
          if(c.dstSlice&&typeof _cleanupOrphanConstSlices==='function')_cleanupOrphanConstSlices(c.dstInst,c.dstPort);
        }
      }
    }
    inst.moduleKey=newKey;    inst.moduleName=mod.name;
    inst.instanceName=inst._autoName(mod.name);
    inst.params={};inst._paramOverrides={};for(const p of mod.params)if(!p.isLocal)inst.params[p.name]=p.default||p.value||'';
    inst.layoutStyle=mod.layoutStyle||'grouped';
    inst.ports=mod.ports.map(p=>({...p,dimensions:[...(p.dimensions||[])],cooccurInsts:[...(p.cooccurInsts||[])],isClk:grouper._isClock(p.name),isRst:grouper._isReset(p.name)}));
    if(typeof _cleanDirectionBindings==='function')for(const p of inst.ports)_cleanDirectionBindings(inst,p.name,p.direction);
    inst.invalidateMeta?.();
    if(mod.isInterface&&mod.modports){
      // [mica4 P1-14] Keep interface ANSI ports (e.g. clk/rst_n) and append modports without duplicates
      const existingNames=new Set(inst.ports.map(p=>p.name));
      const mpNames=Object.keys(mod.modports);
      for(const mpName of mpNames){
        if(!existingNames.has(mpName))inst.ports.push({name:mpName,direction:'interface',width:'',dimensions:[],isClk:false,isRst:false,ifType:mod.name,ifModport:mpName,ifSigs:mod.modports[mpName]});
      }
      // Remap connections: keep at most 1 per modport, delete extras
      const oldConns=connections.filter(c=>c.srcInst===selectedId||c.dstInst===selectedId);
      if(mpNames.length>=2){
        // Assign first connection to mpNames[0], last to mpNames[1], delete others
        if(oldConns.length>=2){
          oldConns[0][oldConns[0].srcInst===selectedId?'srcPort':'dstPort']=mpNames[0];
          oldConns[oldConns.length-1][oldConns[oldConns.length-1].srcInst===selectedId?'srcPort':'dstPort']=mpNames[1];
          if(oldConns.length>2)connections=connections.filter(c=>!oldConns.slice(1,-1).includes(c));
        }else if(oldConns.length===1){
          oldConns[0][oldConns[0].srcInst===selectedId?'srcPort':'dstPort']=mpNames[0];
        }
      }
      inst.portGroups=[];inst.clocks=inst.ports.filter(p=>p.isClk).map(p=>p.name);inst.resets=inst.ports.filter(p=>p.isRst).map(p=>p.name);
      inst.ungroupedPorts=inst.ports.filter(p=>!p.isClk&&!p.isRst).map(p=>p.name);}
    else{
      const pg=grouper.groupPortsProtocol(inst.ports.filter(p=>p.direction!=='interface'),{evalParams:inst.getEvalParams(),layoutStyle:inst.layoutStyle,portOverrides:inst._portOverrides});
      inst.portGroups=pg.groups.map(x=>({name:x.name,role:x.role,protocol:x.protocol,family:x.family||null,origin:x.origin||'auto',locked:!!x.locked,residualKey:x.residualKey||'',sigMap:x.sigMap||{},infraKind:x.infraKind||null,portNames:[...x.portNames],...(x.isParitySideband?{isParitySideband:true}:{}),...(x.slotMeta?{slotMeta:x.slotMeta}:{})})).filter(g=>g.portNames.length>=2);
      inst.clocks=pg.clocks.map(p=>p.name);inst.resets=pg.resets.map(p=>p.name);
      inst.ungroupedPorts=[...pg.ungrouped.map(p=>p.name),...inst.ports.filter(p=>p.direction==='interface').map(p=>p.name)];
      inst._subGroupClkRst?.();
    }
    refreshConnectionWarnings();
    inp.disabled=true;inp.style.opacity='.6';if(btn){btn.textContent='🔒';btn.dataset.state='locked';}
    updateProps();renderAllInstances();renderAllConnections();
    toast('Module changed to '+mod.name+', configs migrated','success');
  }else{
    // Locked → unlock for editing
    inp.disabled=false;inp.style.opacity='1';
    if(btn){btn.textContent='🔓';btn.dataset.state='unlocked';}
  }
}
function checkInstNameConflict(instId,name){
  for(const [id,inst] of Object.entries(instances)){
    if(id===instId)continue;
    if(inst.instanceName===name)return inst.instanceName;
  }
  for(const w of wrappers){
    if(instId&&w.id===instId)continue;
    if(w.instanceName===name)return w.instanceName;
  }
  return null;
}
function checkNameConflict(){
  const inp=document.getElementById('prop-inst-name');if(!inp)return;
  const c=checkInstNameConflict(selectedId||selectedWrapper?.id||null,inp.value.trim());
  inp.style.borderColor=c?'var(--danger)':'';
  inp.style.background=c?'rgba(224,108,117,.1)':'';
  let w=document.getElementById('name-conflict-warn');
  if(c){
    if(!w){w=document.createElement('div');w.id='name-conflict-warn';w.style.cssText='font-size:9px;color:var(--danger);padding:1px 0';inp.insertAdjacentElement('afterend',w);}
    w.textContent='⚠ conflicts with '+c;
  }else{if(w)w.remove();}
}
function checkModuleConflict(){
  const inp=document.getElementById('prop-mod-type');if(!inp)return;
  const mn=inp.value.trim();let c=null;
  if(confTopName===mn)c='top module '+confTopName;
  for(const w of wrappers){if(w.id!==selectedWrapper?.id&&w.name===mn){c='wrapper '+w.instanceName;break;}}
  const currentKey=selectedId?instances[selectedId]?.moduleKey:null;
  if(!c)for(const inst of Object.values(instances)){
    if(inst.moduleKey.startsWith('__user__::')&&inst.moduleKey!==currentKey&&inst.moduleName===mn){
      c=inst.instanceName;break;
    }
  }
  if(!c&&parser.getModules().some(m=>m.name===mn&&m.key!==currentKey))c='built-in/file module';
  inp.style.borderColor=c?'var(--danger)':'';
  inp.style.background=c?'rgba(224,108,117,.1)':'';
  let w=document.getElementById('mod-conflict-warn');
  if(c){
    if(!w){w=document.createElement('div');w.id='mod-conflict-warn';w.style.cssText='font-size:9px;color:var(--danger);padding:1px 0';inp.insertAdjacentElement('afterend',w);}
    w.textContent='⚠ conflicts with '+c;
  }else{if(w)w.remove();}
}
function _genUserContent(inst){
  function _score(a,b){
    const al=String(a||'').toLowerCase(),bl=String(b||'').toLowerCase();
    if(al===bl)return 100;
    let s=0;
    // Substring containment (case-insensitive)
    if(al.includes(bl))s+=Math.min(al.length,bl.length)/Math.max(al.length,bl.length)*35;
    else if(bl.includes(al))s+=Math.min(al.length,bl.length)/Math.max(al.length,bl.length)*30;
    // Common prefix
    let cs=0;for(let i=0;i<Math.min(al.length,bl.length);i++){if(al[i]===bl[i])cs++;else break;}
    s+=cs/Math.max(al.length,bl.length)*20;
    // Character overlap (how many of the same chars appear, weighted by frequency)
    const fa={},fb={};
    for(const c of al)fa[c]=(fa[c]||0)+1;
    for(const c of bl)fb[c]=(fb[c]||0)+1;
    let shared=0;
    for(const c in fa)shared+=Math.min(fa[c],fb[c]||0);
    s+=shared/Math.max(al.length,bl.length)*20;
    return s;
  }
  const inputs=inst.ports.filter(p=>p.direction==='input').map(p=>p.name);
  const outputs=inst.ports.filter(p=>p.direction==='output').map(p=>p.name);
  const inouts=inst.ports.filter(p=>p.direction==='inout').map(p=>p.name);
  const ifs=inst.ports.filter(p=>p.direction==='interface').map(p=>(p.ifType?p.ifType+'.':'')+(p.ifModport||'')+' '+p.name);
  if(outputs.length===0&&inputs.length===0&&inouts.length===0&&ifs.length===0)return '// no ports';
  // Interface ports: just list them (no internal wiring needed)
  let content='';
  if(ifs.length>0){content=ifs.map(s=>'// interface '+s).join('\n')+'\n';}
  if(outputs.length===0){const rest=inputs.map(ip=>'// '+ip).join('\n');return content+(rest?rest:'');}
  // Hungarian: optimal input→output assignment
  const io=inputs.length,oo=outputs.length;
  const N=Math.max(io,oo);
  const cost=Array.from({length:N},()=>Array(N).fill(1e6));
  for(let i=0;i<io;i++)for(let j=0;j<oo;j++)cost[i][j]=-_score(outputs[j],inputs[i]);
  const assign=hungarian(cost);
  // Build pairs from Hungarian result
  const pairs=[];
  const usedOutputs=new Set();
  for(let i=0;i<io;i++){
    const j=assign[i];
    if(j>=0&&j<oo&&cost[i][j]<1e6){pairs.push({in:inputs[i],out:outputs[j]});usedOutputs.add(outputs[j]);}
  }
  // Step 2: remaining unmatched outputs pick best input (reuse allowed)
  for(const op of outputs){
    if(usedOutputs.has(op))continue;
    let best=null,bestScore=-1;
    for(const ip of inputs){const s=_score(op,ip);if(s>bestScore){bestScore=s;best=ip;}}
    pairs.push({in:best||null,out:op});
  }
  let vv='// try to connect output to input\n';
  // Sort by output port order
  pairs.sort((a,b)=>{
    const ia=inst.ports.findIndex(p=>p.name===a.out);
    const ib=inst.ports.findIndex(p=>p.name===b.out);
    return ia-ib;
  });
  for(const {out,in:ip} of pairs){
    if(!ip){vv+=`// ${out} = \n`;continue;}
    const op=inst.ports.find(p=>p.name===out);
    const inp=inst.ports.find(p=>p.name===ip);
    const oDims=(op?.dimensions||[]).length,iDims=(inp?.dimensions||[]).length;
    const evalParams=inst.getEvalParams();
    const oBits=portWidthBits(op,evalParams),iBits=portWidthBits(inp,evalParams);
    if(oBits!=null&&iBits!=null&&oBits!==iBits&&oDims===0&&iDims===0){
      if(iBits>oBits){
          // Input wider than output → truncate
          if(confUserModTrunc==='trunc_high') vv+=`assign ${out} = ${ip}[${iBits-1}:${iBits-oBits}];\n`;
          else vv+=`assign ${out} = ${ip}[${oBits-1}:0];\n`;
        }else{
          // Output wider than input → pad
          const pad=oBits-iBits;
          if(confUserModPad==='pad0_high') vv+=`assign ${out} = {{${pad}{1'b0}}, ${ip}};\n`;
          else if(confUserModPad==='pad1_high') vv+=`assign ${out} = {{${pad}{1'b1}}, ${ip}};\n`;
          else if(confUserModPad==='pad0_low') vv+=`assign ${out} = {${ip}, {${pad}{1'b0}}};\n`;
          else if(confUserModPad==='pad1_low') vv+=`assign ${out} = {${ip}, {${pad}{1'b1}}};\n`;
          else if(confUserModPad==='replicate'){
            const rep=Math.floor(oBits/iBits),rem=oBits%iBits;
            vv+=rem
              ? `assign ${out} = {{${rem}{1'b0}}, {${rep}{${ip}}}};\n`
              : `assign ${out} = {${rep}{${ip}}};\n`;
          }
          else vv+=`assign ${out} = {{${pad}{1'b0}}, ${ip}};\n`;
        }
        continue;
      }
    vv+=`assign ${out} = ${ip||''};\n`;
  }
  for(const p of inouts)vv+=`// inout ${p}\n`;
  for(const p of ifs)vv+=`// interface ${p}\n`;
  return vv.trim();
}
function changeParam(n,v){if(typeof guardReadOnly==='function'&&guardReadOnly())return;if(selectedId){saveSnapshot();const inst=instances[selectedId];setParamOverride(inst,n,v);inst.invalidateMeta?.();renderAllInstances();updateProps();logMsg(`Param ${n}=${v}`);}}
function saveUserModuleContent(value){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  if(!selectedId)return;
  const inst=instances[selectedId];
  if(!inst||!inst.moduleKey.startsWith('__user__::'))return;
  const generated=_genUserContent(inst);
  const peers=Object.values(instances).filter(peer=>peer.moduleKey===inst.moduleKey);
  const mod=parser.getModule(inst.moduleKey);
  if(value===generated){
    if(mod?.userContent!==undefined||peers.some(peer=>peer._userContent!==undefined))saveSnapshot();
    setUserModuleBody(inst,undefined);
  }else if((mod?.userContent??inst._userContent)!==value){
    saveSnapshot();
    setUserModuleBody(inst,value);
  }
}
function resetUserModuleContent(){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  if(!selectedId)return;
  const inst=instances[selectedId];
  if(!inst||!inst.moduleKey.startsWith('__user__::'))return;
  const peers=Object.values(instances).filter(peer=>peer.moduleKey===inst.moduleKey);
  if(parser.getModule(inst.moduleKey)?.userContent===undefined&&!peers.some(peer=>peer._userContent!==undefined))return;
  saveSnapshot();
  setUserModuleBody(inst,undefined);
  updateProps();
}
function addUserPort(){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  if(!selectedId)return;const inst=instances[selectedId];
  if(!inst||!inst.moduleKey.startsWith('__user__::'))return;
  let n=1;while(inst.ports.some(p=>p.name==='port_'+n))n++;
  const name='port_'+n;
  saveSnapshot();
  _doAddUserPort(inst,name,'input','');
  syncUserModuleInstances(inst);
  renderAllInstances();updateProps();
}
function _doAddUserPort(inst,name,dir,width){
  const port={name,direction:dir,width,dimensions:[],isClk:false,isRst:false};
  inst.ports.push(port);inst.ungroupedPorts.push(name);
  const mod=parser.modules[inst.moduleKey];if(mod)mod.ports.push({...port});
}
function removeUserPort(pname){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  if(!selectedId)return;const inst=instances[selectedId];
  if(!inst||!inst.moduleKey.startsWith('__user__::'))return;
  saveSnapshot();
  const peers=Object.values(instances).filter(peer=>peer.moduleKey===inst.moduleKey);
  const peerIds=new Set(peers.map(peer=>peer.id));
  const removedConns=[];
  connections=connections.filter(c=>{
    const hit=(peerIds.has(c.srcInst)&&c.srcPort===pname)||(peerIds.has(c.dstInst)&&c.dstPort===pname);
    if(hit)removedConns.push(c);
    return !hit;
  });
  for(const rc of removedConns){
    if(typeof selectedConnId!=='undefined'&&selectedConnId===rc.id)selectedConnId=null;
    if(rc.dstSlice&&!peerIds.has(rc.dstInst)&&typeof _cleanupOrphanConstSlices==='function')_cleanupOrphanConstSlices(rc.dstInst,rc.dstPort);
  }
  for(const peer of peers){
    peer.ports=peer.ports.filter(p=>p.name!==pname);
    peer.ungroupedPorts=peer.ungroupedPorts.filter(n=>n!==pname);
    peer.clocks=peer.clocks.filter(n=>n!==pname);
    peer.resets=peer.resets.filter(n=>n!==pname);
    for(const g of peer.portGroups)g.portNames=g.portNames.filter(n=>n!==pname);
    peer.portGroups=peer.portGroups.filter(g=>g.portNames.length>=2||g._userCreated);
    if(peer.clockGroups)peer.clockGroups=peer.clockGroups.map(g=>({...g,portNames:g.portNames.filter(n=>n!==pname)})).filter(g=>g.portNames.length>=2);
    if(peer.resetGroups)peer.resetGroups=peer.resetGroups.map(g=>({...g,portNames:g.portNames.filter(n=>n!==pname)})).filter(g=>g.portNames.length>=2);
    delete peer._ties[pname];
    if(peer._tiesKind)delete peer._tiesKind[pname];
    if(peer._exposeTop)delete peer._exposeTop[pname];
    if(peer._dstDefaultFill)delete peer._dstDefaultFill[pname];
    if(peer._constSlices)delete peer._constSlices[pname];
    if(peer._sliceTopTies)delete peer._sliceTopTies[pname];
    if(peer._portOverrides)delete peer._portOverrides[pname];
    delete peer._portMap;
  }
  const mod=parser.modules[inst.moduleKey];if(mod)mod.ports=mod.ports.filter(p=>p.name!==pname);
  syncUserModuleInstances(inst);
  refreshConnectionWarnings();
  renderAllInstances();updateProps();refreshModuleList();
}
function editUserPort(oldName,field,value,opts={}){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  if(!selectedId)return;const inst=instances[selectedId];
  if(!inst||!inst.moduleKey.startsWith('__user__::'))return;
  const port=inst.ports.find(p=>p.name===oldName);
  if(!port)return;
  let newName=null;
  if(field==='name'){
    newName=value.trim();
    if(!newName||newName===oldName||inst.ports.some(p=>p.name===newName))return;
  }
  if(!opts.skipSnapshot)saveSnapshot();
  if(field==='name'){
    const peers=Object.values(instances).filter(peer=>peer.moduleKey===inst.moduleKey);
    const peerIds=new Set(peers.map(peer=>peer.id));
    for(const c of connections){
      if(peerIds.has(c.srcInst)&&c.srcPort===oldName)c.srcPort=newName;
      if(peerIds.has(c.dstInst)&&c.dstPort===oldName)c.dstPort=newName;
    }
    for(const peer of peers){
      for(const g of peer.portGroups){
        const gi=g.portNames.indexOf(oldName);
        if(gi>=0)g.portNames[gi]=newName;
        for(const map of [g.sigMap,g.slotMeta?.portSlices]){
          if(map&&Object.hasOwn(map,oldName)){map[newName]=map[oldName];delete map[oldName];}
        }
      }
      for(const groups of [peer.clockGroups,peer.resetGroups]){
        if(!groups)continue;
        for(const g of groups){
          const gi=g.portNames.indexOf(oldName);
          if(gi>=0)g.portNames[gi]=newName;
        }
      }
      if(peer.clocks.includes(oldName))peer.clocks[peer.clocks.indexOf(oldName)]=newName;
      if(peer.resets.includes(oldName))peer.resets[peer.resets.indexOf(oldName)]=newName;
      const ui=peer.ungroupedPorts.indexOf(oldName);
      if(ui>=0)peer.ungroupedPorts[ui]=newName;
      if(Object.prototype.hasOwnProperty.call(peer._ties,oldName)){
        peer._ties[newName]=peer._ties[oldName];
        delete peer._ties[oldName];
      }
      if(peer._tiesKind&&Object.prototype.hasOwnProperty.call(peer._tiesKind,oldName)){
        peer._tiesKind[newName]=peer._tiesKind[oldName];
        delete peer._tiesKind[oldName];
      }
      if(peer._exposeTop&&Object.prototype.hasOwnProperty.call(peer._exposeTop,oldName)){
        peer._exposeTop[newName]=peer._exposeTop[oldName];
        delete peer._exposeTop[oldName];
      }
      if(peer._dstDefaultFill&&Object.prototype.hasOwnProperty.call(peer._dstDefaultFill,oldName)){
        peer._dstDefaultFill[newName]=peer._dstDefaultFill[oldName];
        delete peer._dstDefaultFill[oldName];
      }
      if(peer._constSlices&&Object.prototype.hasOwnProperty.call(peer._constSlices,oldName)){
        peer._constSlices[newName]=peer._constSlices[oldName];
        delete peer._constSlices[oldName];
      }
      if(peer._sliceTopTies&&Object.prototype.hasOwnProperty.call(peer._sliceTopTies,oldName)){
        peer._sliceTopTies[newName]=peer._sliceTopTies[oldName];
        delete peer._sliceTopTies[oldName];
      }
      if(peer._portOverrides&&Object.prototype.hasOwnProperty.call(peer._portOverrides,oldName)){
        peer._portOverrides[newName]=peer._portOverrides[oldName];
        delete peer._portOverrides[oldName];
      }
      const peerPort=peer.getPort(oldName);
      if(peerPort)peerPort.name=newName;
      delete peer._portMap;
    }
    const mod=parser.modules[inst.moduleKey];
    if(mod){const mp=mod.ports.find(p=>p.name===oldName);if(mp)mp.name=newName;}
  }else if(field==='direction'){
    for(const peer of Object.values(instances))if(peer.moduleKey===inst.moduleKey)_cleanDirectionBindings(peer,oldName,value);
    port.direction=value;
    const mod=parser.modules[inst.moduleKey];
    if(mod){const mp=mod.ports.find(p=>p.name===oldName);if(mp)mp.direction=value;}
  }else if(field==='width'){
    port.width=value;
    const mod=parser.modules[inst.moduleKey];
    if(mod){const mp=mod.ports.find(p=>p.name===oldName);if(mp)mp.width=value;}
  }else if(field==='dimensions'){
    port.dimensions=Array.isArray(value)?value:[];
    const mod=parser.modules[inst.moduleKey];
    if(mod){const mp=mod.ports.find(p=>p.name===oldName);if(mp)mp.dimensions=[...port.dimensions];}
  }else if(field==='type'){
    port.type=value||'';
    const mod=parser.modules[inst.moduleKey];
    if(mod){const mp=mod.ports.find(p=>p.name===oldName);if(mp)mp.type=value||'';}
  }else if(field==='ifType'){
    port.ifType=value||'';
    const mod=parser.modules[inst.moduleKey];
    if(mod){const mp=mod.ports.find(p=>p.name===oldName);if(mp)mp.ifType=value||'';}
  }else if(field==='ifModport'){
    port.ifModport=value||'';
    const mod=parser.modules[inst.moduleKey];
    if(mod){const mp=mod.ports.find(p=>p.name===oldName);if(mp)mp.ifModport=value||'';}
  }
  syncUserModuleInstances(inst);
  if(field==='direction')refreshConnectionWarnings();
  renderAllInstances();updateProps();
}
function syncUserModuleInstances(source){
  const mod=parser.modules[source.moduleKey];
  if(!mod)return;
  for(const peer of Object.values(instances)){
    if(peer.moduleKey!==source.moduleKey)continue;
    const valid=new Set(mod.ports.map(p=>p.name));
    peer.ports=mod.ports.map(p=>({
      ...p,
      dimensions:[...(p.dimensions||[])],
      isClk:grouper._isClock(p.name),
      isRst:grouper._isReset(p.name),
    }));
    const preservedGrps=peer.portGroups
      .filter(g=>g._userCreated||g.locked)
      .map(g=>{
        const portNames=g.portNames.filter(n=>valid.has(n));
        const prune=map=>Object.fromEntries(Object.entries(map).filter(([pn])=>portNames.includes(pn)));
        const group={...g,portNames};
        if(g.sigMap)group.sigMap=prune(g.sigMap);
        if(g.slotMeta?.portSlices)group.slotMeta={...g.slotMeta,portSlices:prune(g.slotMeta.portSlices)};
        return group;
      })
      .filter(g=>g.portNames.length>0||g._userCreated);
    for(const key of Object.keys(peer._ties||{}))if(!valid.has(key))delete peer._ties[key];
    for(const key of Object.keys(peer._tiesKind||{}))if(!valid.has(key))delete peer._tiesKind[key];
    // [v3 #13 + mican2 P1 #5] Invalidate PortMeta BEFORE autoGroupProtocols, then restore _userCreated/locked groups
    peer.invalidateMeta?.();
    peer.autoGroupProtocols({inherit:false});
    if(preservedGrps.length>0){
      const taken=new Set(preservedGrps.flatMap(g=>g.portNames));
      const reservedNames=new Set(preservedGrps.map(g=>g.name));
      const automatic=[];
      for(const g of peer.portGroups){
        const portNames=g.portNames.filter(n=>!taken.has(n));
        if(portNames.length<2||reservedNames.has(g.name))peer.ungroupedPorts.push(...portNames);
        else automatic.push({...g,portNames});
      }
      peer.portGroups=[...automatic,...preservedGrps];
      peer.clocks=peer.clocks.filter(n=>!taken.has(n));
      peer.resets=peer.resets.filter(n=>!taken.has(n));
      peer.ungroupedPorts=[...new Set(peer.ungroupedPorts.filter(n=>!taken.has(n)))];
      peer._subGroupClkRst?.();
    }
  }
}
function parseUserPortName(oldName,raw){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  if(!selectedId)return;
  const inst=instances[selectedId];if(!inst)return;
  const m=String(raw||'').trim().match(/^([A-Za-z_][A-Za-z0-9_$]*)((?:\[[^\]]*\])*)$/);
  if(!m){updateProps();return;}
  const newName=m[1];
  if(!newName||(newName!==oldName&&inst.getPort(newName))){
    if(newName&&newName!==oldName&&typeof toast==='function')toast(`Port "${newName}" already exists`,'error');
    updateProps();
    return;
  }
  const dims=[];const re=/\[([^\]]*)\]/g;let dm;
  while((dm=re.exec(m[2]))!==null)if(dm[1])dims.push(dm[1]);
  saveSnapshot();
  editUserPort(oldName,'name',newName,{skipSnapshot:true});
  if(newName!==oldName&&!instances[selectedId]?.getPort(newName))return;
  editUserPort(newName,'dimensions',dims,{skipSnapshot:true});
}
function parseUserPortTypeWidth(oldName,raw){
  if(typeof guardReadOnly==='function'&&guardReadOnly()){updateProps();return;}
  if(!selectedId)return;
  const v=raw.trim();
  saveSnapshot();
  const edit=(field,value)=>editUserPort(oldName,field,value,{skipSnapshot:true});
  if(!v){edit('ifType','');edit('ifModport','');edit('type','');edit('width','');return;}
  // Check for interface format: Type.Modport [width]
  const ifM=v.match(/^(\w+)\.(\w+)\s*(.*)$/);
  if(ifM){
    edit('ifType',ifM[1]);
    edit('ifModport',ifM[2]);
    edit('type','');
    edit('width',(ifM[3]||'').trim());
    return;
  }
  // Regular type+width: strip built-in net/var keywords (aligned with parser.js)
  const _stripKw=s=>String(s||'').replace(/\b(?:wire|reg|logic|tri|wand|wor|supply0|supply1|signed|unsigned|var)\b/gi,' ').replace(/\s+/g,' ').trim();
  const m=v.match(/^([\w\s:]+?)\s*((?:\[[^\]]*\]\s*)*)$/);
  if(m){
    edit('ifType','');edit('ifModport','');
    edit('type',_stripKw(m[1]));
    edit('width',(m[2]||'').trim());
  }else if(/^\[/.test(v)){
    edit('ifType','');edit('ifModport','');edit('type','');
    edit('width',v);
  }else{
    edit('ifType','');edit('ifModport','');edit('type',_stripKw(v));
    edit('width','');
  }
}
function _reparseAndRegroup(batch=null,regroup=true){
  const previous=new Map(Object.values(instances).map(inst=>[inst.id,_computePortSignature(inst.ports)]));
  parser.reparseAllSources(confDefines,batch);
  const changed=new Set();
  for(const inst of Object.values(instances)){
    if(previous.get(inst.id)!==_computePortSignature(inst.ports))changed.add(inst.id);
  }
  if(regroup&&changed.size)autoGroupAll(true,{deferRender:true,instanceIds:changed});
}
function autoGroupAll(preserveUserGroups=true,opts={}){
  for(const inst of Object.values(instances)){
    if(opts.instanceIds&&!opts.instanceIds.has(inst.id))continue;
    const prevUi=new Map((inst.portGroups||[]).map(g=>[g.name,{_collapsed:g._collapsed,_open:g._open}]));
    const defCol=(inst.ports||[]).length>120;
    const userGroups=preserveUserGroups
      ? inst.portGroups.filter(g=>g.locked||g._userCreated||g._roleUser||g.origin==='wrap').map(g=>({...g,portNames:[...g.portNames]}))
      : [];
    const locked=new Set(userGroups.flatMap(g=>g.portNames));
    const g=grouper.groupPortsProtocol(inst.ports.filter(p=>p.direction!=='interface'&&!locked.has(p.name)),{evalParams:inst.getEvalParams(),layoutStyle:inst.layoutStyle,portOverrides:inst._portOverrides});
    inst.portGroups=[
      ...g.groups.map(x=>{
        const prev=prevUi.get(x.name);
        const grp={name:x.name,role:x.role,protocol:x.protocol,family:x.family||null,origin:x.origin||'auto',locked:!!x.locked,residualKey:x.residualKey||'',sigMap:x.sigMap||{},infraKind:x.infraKind||null,portNames:[...x.portNames],...(x.isParitySideband?{isParitySideband:true}:{}),...(x.slotMeta?{slotMeta:x.slotMeta}:{})};
        grp._collapsed=prev&&prev._collapsed!==undefined?prev._collapsed:defCol;
        if(prev&&prev._open!==undefined)grp._open=prev._open;
        return grp;
      }).filter(x=>x.portNames.length>=2),
      ...userGroups,
    ];
    inst.clocks=g.clocks.map(p=>p.name);
    inst.resets=g.resets.map(p=>p.name);
    inst.ungroupedPorts=[
      ...g.ungrouped.map(p=>p.name),
      ...inst.ports.filter(p=>p.direction==='interface'&&!locked.has(p.name)).map(p=>p.name),
    ];
    inst._subGroupClkRst();
  }
  if(!opts.deferRender){renderAllInstances();updateProps();}
}
function autoGroupSelected(){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  const ids=getSelectedIds();if(ids.size===0)return;
  saveSnapshot();
  let count=0;
  const prevLoose=confLooseGroups;confLooseGroups=false;
  for(const id of ids){
    const inst=instances[id];if(!inst)continue;
    // Only group currently ungrouped ports
    const grouped=new Set();
    for(const g of inst.portGroups){if(g.portNames.length>=2)for(const n of g.portNames)grouped.add(n);}
    for(const c of inst.clocks)grouped.add(c);for(const r of inst.resets)grouped.add(r);
    const ungrouped=inst.ports.filter(p=>!grouped.has(p.name)&&p.direction!=='interface');
    if(ungrouped.length<2)continue;
    const newGrps=grouper.heuristicGroup(ungrouped, inst.portGroups, inst.clocks, inst.resets,{evalParams:inst.getEvalParams(),layoutStyle:inst.layoutStyle,portOverrides:inst._portOverrides});
    if(!newGrps.length)continue;
    // Insert before existing loose groups (those with _LOOSE suffix)
    const looseIdx=inst.portGroups.findIndex(g=>g.name.endsWith('_LOOSE'));
    const insertAt=looseIdx>=0?looseIdx:inst.portGroups.length;
    const validNew=newGrps.filter(g=>g.portNames.length>=2);
    inst.portGroups.splice(insertAt,0,...validNew);
    const newlyTaken=new Set(validNew.flatMap(g=>g.portNames));
    inst.ungroupedPorts=(inst.ungroupedPorts||[]).filter(n=>!newlyTaken.has(n));
    syncGroupsToSameModule(inst);
    count++;
  }
  confLooseGroups=prevLoose;
  renderAllInstances();updateProps();
  logMsg(`Auto-grouped ${count} instance(s)`);
}
function _instWidthSig(inst){
  if(!inst)return '';
  const ep=typeof inst.getEvalParams==='function'?inst.getEvalParams():{};
  return (inst.ports||[]).map(p=>p.name+':'+((typeof portWidthBits==='function'?portWidthBits(p,ep):null)??p.width??'')).sort().join('\0');
}
// [v3.7.1 P2-11 + v3.7.2 P1-11] Apply group/meta edits to siblings of the same module & widthSig + persist module-level template
function _saveModuleGroupTemplate(srcInst){
  if(!srcInst?.moduleKey||typeof parser==='undefined'||!parser?.modules?.[srcInst.moduleKey])return;
  const stripUi=g=>{const c=JSON.parse(JSON.stringify(g));delete c._collapsed;delete c._open;return c;};
  const widthSig=_instWidthSig(srcInst);
  const tmpl={
    portSig:(srcInst.ports||[]).map(p=>p.name).sort().join('\0'),
    widthSig,
    portGroups:(srcInst.portGroups||[]).filter(g=>g.portNames.length>=2||g._userCreated||g._roleUser).map(stripUi),
    clocks:[...(srcInst.clocks||[])],
    resets:[...(srcInst.resets||[])],
    ungroupedPorts:[...(srcInst.ungroupedPorts||[])],
    clockGroups:srcInst.clockGroups?srcInst.clockGroups.map(stripUi):null,
    resetGroups:srcInst.resetGroups?srcInst.resetGroups.map(stripUi):null,
    _portOverrides:JSON.parse(JSON.stringify(srcInst._portOverrides||{})),
  };
  const mod=parser.modules[srcInst.moduleKey];
  if(!mod._savedGroupTemplates)mod._savedGroupTemplates={};
  mod._savedGroupTemplates[widthSig]=tmpl;
  mod._savedGroupTemplate=tmpl;
}
function syncGroupsToSameModule(srcInst,opts={}){
  if(!srcInst)return [];
  if(opts.syncPeers===false)return [];
  _saveModuleGroupTemplate(srcInst);
  const srcPortSig=(srcInst.ports||[]).map(p=>p.name).sort().join('\0');
  const srcWidthSig=_instWidthSig(srcInst);
  const syncedNames=[];
  for(const inst of Object.values(instances||{})){
    if(inst.id===srcInst.id)continue;
    if(inst.moduleKey!==srcInst.moduleKey)continue;
    if((inst.ports||[]).map(p=>p.name).sort().join('\0')!==srcPortSig)continue;
    if(_instWidthSig(inst)!==srcWidthSig)continue;
    const prevGrpUi=new Map((inst.portGroups||[]).map(g=>[g.name,{_collapsed:g._collapsed,_open:g._open}]));
    const prevClkUi=new Map((inst.clockGroups||[]).map(g=>[g.name,{_collapsed:g._collapsed,_open:g._open}]));
    const prevRstUi=new Map((inst.resetGroups||[]).map(g=>[g.name,{_collapsed:g._collapsed,_open:g._open}]));
    const restoreUi=(list,prevMap,defaultCollapsed)=>list.map(g=>{
      const prev=prevMap.get(g.name);
      if(prev){
        if(prev._collapsed!==undefined)g._collapsed=prev._collapsed;else delete g._collapsed;
        if(prev._open!==undefined)g._open=prev._open;else delete g._open;
      }else{
        g._collapsed=defaultCollapsed;
        delete g._open;
      }
      return g;
    });
    const defCol=(inst.ports||[]).length>120;
    const clonedGrps=JSON.parse(JSON.stringify(srcInst.portGroups||[])).filter(g=>g.portNames.length>=2||g._userCreated||g._roleUser);
    inst.portGroups=restoreUi(clonedGrps,prevGrpUi,defCol);
    inst.clocks=[...(srcInst.clocks||[])];inst.resets=[...(srcInst.resets||[])];
    inst.ungroupedPorts=[...(srcInst.ungroupedPorts||[])];
    inst.clockGroups=srcInst.clockGroups?restoreUi(JSON.parse(JSON.stringify(srcInst.clockGroups)),prevClkUi,!!inst._clkCollapsed):null;
    inst.resetGroups=srcInst.resetGroups?restoreUi(JSON.parse(JSON.stringify(srcInst.resetGroups)),prevRstUi,!!inst._rstCollapsed):null;
    inst._portOverrides=JSON.parse(JSON.stringify(srcInst._portOverrides||{}));
    inst.invalidateMeta?.();
    syncedNames.push(inst.instanceName);
  }
  return syncedNames;
}
function addNewGroup(){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  if(!selectedId)return;
  saveSnapshot();
  const groups=instances[selectedId].portGroups;
  let idx=groups.filter(g=>g._userCreated||g.origin==='user').length+1;
  while(groups.some(g=>g.name==='Custom_'+idx||g.slotMeta?.parentGroup==='Custom_'+idx))idx++;
  instances[selectedId].portGroups.push({name:'Custom_'+idx,role:null,protocol:null,origin:'user',locked:true,portNames:[],_open:true,_userCreated:true});
  refreshEditedGroups(instances[selectedId]);
}
function _rejectSlotEdit(group){
  if(!group?.slotMeta)return false;
  toast('Merge virtual slots before editing the group','error');
  return true;
}
function renamePortGroupUI(instId,oldName,rawNewName){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  const inst=instances[instId];if(!inst)return;
  const nn=String(rawNewName||'').trim();
  if(!nn||nn===oldName){updateProps();return;}
  if(inst.portGroups.some(g=>g.name===nn||g.slotMeta?.parentGroup===nn)){toast(`Group "${nn}" already exists`,'error');updateProps();return;}
  const g=inst.portGroups.find(x=>x.name===oldName);
  if(!g||_rejectSlotEdit(g)){updateProps();return;}
  saveSnapshot();
  g.name=nn;
  g.locked=true;
  refreshEditedGroups(inst);
}
function startInlineGroupRename(nameEl,instId,oldName){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  if(!nameEl||nameEl.tagName==='INPUT'||_rejectSlotEdit(instances[instId]?.portGroups.find(g=>g.name===oldName)))return;
  const inp=document.createElement('input');
  inp.type='text';
  inp.value=oldName;
  inp.style.cssText='font-size:11px;font-weight:600;font-family:inherit;background:var(--bg);color:var(--text-bright);border:1px solid var(--accent);border-radius:3px;outline:none;width:120px;padding:0 3px';
  inp.addEventListener('click',e=>e.stopPropagation());
  let done=false;
  const commit=()=>{if(done)return;done=true;renamePortGroupUI(instId,oldName,inp.value);};
  inp.addEventListener('keydown',e=>{
    e.stopPropagation();
    if(e.key==='Enter'){e.preventDefault();commit();}
    else if(e.key==='Escape'){done=true;updateProps();}
  });
  inp.addEventListener('blur',commit);
  nameEl.replaceWith(inp);
  inp.focus();inp.select();
}
function togglePortActiveLow(instId,portName){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  const inst=instances[instId];if(!inst)return;
  const p=inst.getPort(portName);if(!p||p.direction==='interface')return;
  saveSnapshot();
  const cur=!!p._meta?.activeLow;
  if(!inst._portOverrides)inst._portOverrides={};
  inst._portOverrides[portName]={...(inst._portOverrides[portName]||{}),activeLow:!cur};
  inst.invalidateMeta?.();
  syncGroupsToSameModule(inst);
  refreshConnectionWarnings();
  updateProps();
  if(typeof scanErrors==='function')scanErrors();
}
function refreshEditedGroups(inst){
  const synced=new Set(syncGroupsToSameModule(inst)||[]);
  updateProps();
  if(typeof renderSingleInstance!=='function')return renderAllInstances();
  renderSingleInstance(inst.id);
  for(const peer of Object.values(instances)){
    if(peer.id!==inst.id&&synced.has(peer.instanceName))renderSingleInstance(peer.id);
  }
}
function addToGrp(gn,pn){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  const inst=instances[selectedId];
  const g=inst?.portGroups.find(x=>x.name===gn);
  if(!g||_rejectSlotEdit(g)||!inst.ungroupedPorts.includes(pn)||g.portNames.includes(pn))return;
  saveSnapshot();
  g.portNames.push(pn);
  g.locked=true;
  inst.ungroupedPorts=inst.ungroupedPorts.filter(n=>n!==pn);
  refreshEditedGroups(inst);
}
function rmFromGrp(gn,pn){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  const inst=instances[selectedId];
  const g=inst?.portGroups.find(x=>x.name===gn);
  if(!g||_rejectSlotEdit(g)||!g.portNames.includes(pn))return;
  saveSnapshot();
  g.portNames=g.portNames.filter(x=>x!==pn);
  if(g.sigMap)delete g.sigMap[pn];
  g.locked=true;
  const removed=[pn];
  if(g.portNames.length<2&&!g._userCreated&&g.origin!=='user'){
    removed.push(...g.portNames);
    inst.portGroups=inst.portGroups.filter(x=>x!==g);
  }
  _returnUngroupedPorts(inst,removed);
  refreshEditedGroups(inst);
}
function _returnUngroupedPorts(inst,removed){
  const used=new Set([...inst.portGroups.flatMap(g=>g.portNames),...inst.clocks,...inst.resets,...inst.ungroupedPorts]);
  for(const pn of new Set(removed))if(!used.has(pn))inst.ungroupedPorts.push(pn);
}
function delGrp(gn){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  const inst=instances[selectedId];
  const g=inst?.portGroups.find(x=>x.name===gn);
  if(!g||_rejectSlotEdit(g))return;
  saveSnapshot();
  inst.portGroups=inst.portGroups.filter(x=>x!==g);
  _returnUngroupedPorts(inst,g.portNames);
  refreshEditedGroups(inst);
}
let _groupDrag={name:null,startY:0,el:null,ghost:null};
function startGroupReorder(e,gn){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  if(!selectedId)return;
  e.preventDefault();
  const card=e.target.closest('.group-card');
  if(!card)return;
  _groupDrag.name=gn;_groupDrag.el=card;card.style.opacity='.4';
  document.addEventListener('mousemove',_onGroupDragMove);
  document.addEventListener('mouseup',_onGroupDragUp);
}
function _onGroupDragMove(e){
  _groupDrag._mouseY=e.clientY;
  const cards=[...document.querySelectorAll('#props-body .group-card')];
  cards.forEach(c=>{c.style.borderTop='';c.style.borderBottom='';});
  let targetCard=null;
  for(const c of cards){
    if(c===_groupDrag.el)continue; // skip the dragged card
    const r=c.getBoundingClientRect(),my=r.top+r.height/2;
    if(e.clientY>=r.top&&e.clientY<=r.bottom){
      targetCard=c;
      if(e.clientY<my)c.style.borderTop='2px solid var(--accent)';
      else c.style.borderBottom='2px solid var(--accent)';
      break;
    }
  }
  _groupDrag._target=targetCard;
}
function _onGroupDragUp(){
  document.removeEventListener('mousemove',_onGroupDragMove);
  document.removeEventListener('mouseup',_onGroupDragUp);
  if(_groupDrag.el)_groupDrag.el.style.opacity='';
  const inst=instances[selectedId];
  const target=_groupDrag._target,name=_groupDrag.name;
  if(inst&&target&&name){
    const targetGn=target.querySelector('.group-header')?.dataset?.panelGroup;
    if(targetGn&&targetGn!==name){
      const groups=inst.portGroups;
      const srcIdx=groups.findIndex(g=>g.name===name);
      let tgtIdx=groups.findIndex(g=>g.name===targetGn);
      if(srcIdx>=0&&tgtIdx>=0){
        const mr=target.getBoundingClientRect(),my=mr.top+mr.height/2;
        if(_groupDrag._mouseY>my)tgtIdx++;
        if(srcIdx<tgtIdx)tgtIdx--;
        saveSnapshot();
        const [moved]=groups.splice(srcIdx,1);
        groups.splice(tgtIdx,0,moved);
        inst.portGroups=groups;
        syncGroupsToSameModule(inst);
      }
    }
  }
  _groupDrag={name:null,startY:0,el:null,ghost:null};
  updateProps();renderAllInstances();
}
function setGRole(gn,r){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  if(!selectedId)return;
  saveSnapshot();
  const inst=instances[selectedId];
  const g=inst.portGroups.find(x=>x.name===gn);
  if(g){g.role=r||null;g._roleUser=true;g.locked=true;}
  refreshEditedGroups(inst);
}
function clearSectionConns(instId,dir){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  const inst=instances[instId];if(!inst)return;
  let ports=[];
  if(dir==='clk')ports=inst.clocks;
  else if(dir==='rst')ports=inst.resets;
  else{
    const grouped=new Set();
    for(const g of inst.portGroups)for(const n of g.portNames)grouped.add(n);
    ports=inst.ports.filter(p=>{
      if(grouped.has(p.name))return false;
      if(dir==='inout')return p.direction==='inout'||p.direction==='interface';
      return p.direction===dir;
    }).map(p=>p.name);
  }
  const portSet=new Set(ports);
  if(portSet.size===0)return;
  saveSnapshot();
  const removedSec=[];
  connections=connections.filter(c=>{
    if(c.srcInst===instId&&portSet.has(c.srcPort)){removedSec.push(c);return false;}
    if(c.dstInst===instId&&portSet.has(c.dstPort)){removedSec.push(c);return false;}
    return true;
  });
  for(const rc of removedSec)if(rc.dstSlice)_cleanupOrphanConstSlices(rc.dstInst,rc.dstPort);
  refreshConnectionWarnings();
  renderAllInstances();renderAllConnections();updateProps();
}
function clearGroupConns(gn){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  if(!selectedId)return;
  const inst=instances[selectedId];const g=inst.portGroups.find(x=>x.name===gn);
  if(!g)return;
  const ports=new Set(g.portNames);
  const slotSlices=g.slotMeta?.portSlices||null;
  const before=connections.length;
  saveSnapshot();
  const removedGrp=[];
  connections=connections.filter(c=>{
    if(c.srcInst===selectedId&&ports.has(c.srcPort)){
      if(!slotSlices||(c.srcSlice||null)===slotSlices[c.srcPort]){removedGrp.push(c);return false;}
    }
    if(c.dstInst===selectedId&&ports.has(c.dstPort)){
      if(!slotSlices||(c.dstSlice||null)===slotSlices[c.dstPort]){removedGrp.push(c);return false;}
    }
    return true;
  });
  for(const rc of removedGrp)if(rc.dstSlice)_cleanupOrphanConstSlices(rc.dstInst,rc.dstPort);
  refreshConnectionWarnings();
  const removed=before-connections.length;
  renderAllInstances();renderAllConnectionsRaf();updateProps();
  toast(`Cleared ${removed} connection(s) from "${gn}"`,'info');
  logMsg(`Cleared ${removed} connections from group "${gn}"`);
}
function getPanelGroupToggleIcon(inst){
  const groups=inst.portGroups.filter(g=>g.portNames.length>=2||g._userCreated);
  if(groups.length===0)return '⊟';
  const allClosed=groups.every(g=>g._open===false);
  const allOpen=groups.every(g=>g._open!==false);
  return allClosed?'⊞':(allOpen?'⊟':'⊠');
}
function getGroupToggleIcon(inst){
  const states=[];
  for(const g of inst.portGroups)if(g.portNames.length>=2||g._userCreated)states.push(!!g._collapsed);
  if(inst.clocks?.length>0)states.push(!!inst._clkCollapsed);
  if(inst.resets?.length>0)states.push(!!inst._rstCollapsed);
  if(states.length===0)return '⊟';
  const allCollapsed=states.every(Boolean);
  const allExpanded=states.every(s=>!s);
  return allCollapsed?'⊞':(allExpanded?'⊟':'⊠');
}
function togglePanelGroup(grpName){
  if(!selectedId)return;
  const inst=instances[selectedId];if(!inst)return;
  const g=inst.portGroups.find(x=>x.name===grpName);if(!g)return;
  g._open=!g._open;
  updateProps();
}
function toggleAllPanelGroups(){
  if(!selectedId)return;
  const inst=instances[selectedId];if(!inst)return;
  const groups=inst.portGroups.filter(g=>g.portNames.length>=2||g._userCreated);
  const anyOpen=groups.some(g=>g._open!==false)||inst._clkOpen!==false||inst._rstOpen!==false;
  for(const g of inst.portGroups)g._open=!anyOpen;
  inst._clkOpen=!anyOpen;
  inst._rstOpen=!anyOpen;
  updateProps();
}
function toggleInstanceGroups(instId){
  const inst=instances[instId];if(!inst)return;
  const anyExpanded=inst.portGroups.some(g=>!g._collapsed)
    ||(inst.clocks?.length>0&&!inst._clkCollapsed)
    ||(inst.resets?.length>0&&!inst._rstCollapsed);
  for(const g of inst.portGroups)g._collapsed=anyExpanded;
  if(inst.clocks?.length>0){
    inst._clkCollapsed=anyExpanded;
    if(inst.clockGroups)for(const cg of inst.clockGroups)cg._collapsed=anyExpanded;
  }
  if(inst.resets?.length>0){
    inst._rstCollapsed=anyExpanded;
    if(inst.resetGroups)for(const rg of inst.resetGroups)rg._collapsed=anyExpanded;
  }
  if(typeof renderSingleInstance==='function')renderSingleInstance(instId);else renderAllInstances();
  updateProps();
}
function addToClock(pn){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  if(!selectedId||!pn)return;
  const inst=instances[selectedId];
  if(!inst||_rejectSlotEdit(inst.portGroups.find(g=>g.slotMeta&&g.portNames.includes(pn))))return;
  if(!inst.clocks.includes(pn)){
    saveSnapshot();
    inst.clocks.push(pn);
    const i=inst.ungroupedPorts.indexOf(pn);
    if(i>=0)inst.ungroupedPorts.splice(i,1);
    const j=inst.resets.indexOf(pn);
    if(j>=0)inst.resets.splice(j,1);
    if(!inst._portOverrides)inst._portOverrides={};
    inst._portOverrides[pn]={...(inst._portOverrides[pn]||{}),kind:'clk'};
    inst.invalidateMeta?.();
    inst._subGroupClkRst?.();
    refreshEditedGroups(inst);
  }
}
function rmFromClock(pn){
  if(!selectedId)return;
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  saveSnapshot();
  const inst=instances[selectedId];
  inst.clocks=inst.clocks.filter(x=>x!==pn);
  if(inst.clockGroups)inst.clockGroups=inst.clockGroups.map(g=>({...g,portNames:g.portNames.filter(x=>x!==pn)})).filter(g=>g.portNames.length>=2);
  if(!inst.ungroupedPorts.includes(pn))inst.ungroupedPorts.push(pn);
  if(!inst._portOverrides)inst._portOverrides={};
  inst._portOverrides[pn]={...(inst._portOverrides[pn]||{}),kind:'normal'};
  inst.invalidateMeta?.();
  inst._subGroupClkRst?.();
  refreshEditedGroups(inst);
}
function addToReset(pn){
  if(!selectedId||!pn)return;
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  const inst=instances[selectedId];
  if(!inst||_rejectSlotEdit(inst.portGroups.find(g=>g.slotMeta&&g.portNames.includes(pn))))return;
  if(!inst.resets.includes(pn)){
    saveSnapshot();
    inst.resets.push(pn);
    const i=inst.ungroupedPorts.indexOf(pn);
    if(i>=0)inst.ungroupedPorts.splice(i,1);
    const j=inst.clocks.indexOf(pn);
    if(j>=0)inst.clocks.splice(j,1);
    if(!inst._portOverrides)inst._portOverrides={};
    inst._portOverrides[pn]={...(inst._portOverrides[pn]||{}),kind:'rst'};
    inst.invalidateMeta?.();
    inst._subGroupClkRst?.();
    refreshEditedGroups(inst);
  }
}
function rmFromReset(pn){
  if(!selectedId)return;
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  saveSnapshot();
  const inst=instances[selectedId];
  inst.resets=inst.resets.filter(x=>x!==pn);
  if(inst.resetGroups)inst.resetGroups=inst.resetGroups.map(g=>({...g,portNames:g.portNames.filter(x=>x!==pn)})).filter(g=>g.portNames.length>=2);
  if(!inst.ungroupedPorts.includes(pn))inst.ungroupedPorts.push(pn);
  if(!inst._portOverrides)inst._portOverrides={};
  inst._portOverrides[pn]={...(inst._portOverrides[pn]||{}),kind:'normal'};
  inst.invalidateMeta?.();
  inst._subGroupClkRst?.();
  refreshEditedGroups(inst);
}
function _collectUsedTopNames(){
  const used=new Set();
  used.directions=new Map();
  function markDir(name,dir){
    if(used.has(name)&&used.directions.get(name)!==dir)dir='mixed';
    used.add(name);used.directions.set(name,dir);
  }
  for(const inst of Object.values(instances||{})){
    for(const [pn,tv] of Object.entries(inst._ties||{})){
      if(typeof tv==='string'&&tv.startsWith('top:')){markDir(tv.slice(4),inst.getPort(pn)?.direction);}
    }
    for(const en of Object.values(inst._exposeTop||{})){
      if(en){markDir(en,'output');}
    }
    for(const [pn,list] of Object.entries(inst._sliceTopTies||{})){
      if(Array.isArray(list))for(const st of list)if(st?.topName){markDir(st.topName,inst.getPort(pn)?.direction);}
    }
  }
  return used;
}
function _allocUniqueTopName(inst,p,usedSet,base=_topName(inst,p)){
  const shareable=['input','inout'].includes(p.direction)&&usedSet.directions?.get(base)===p.direction;
  if(!shareable&&usedSet.has(base)){
    let k=1;
    while(usedSet.has(base+'_'+k))k++;
    base=base+'_'+k;
  }
  usedSet.add(base);
  usedSet.directions?.set(base,p.direction);
  return base;
}
function _migrateTies(fromId){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  if(!selectedId)return;
  const src=instances[fromId],dst=instances[selectedId];if(!src||!dst)return;
  const dstWired=new Set();
  for(const c of connections){
    if(c.srcInst===dst.id)dstWired.add(c.srcPort);
    if(c.dstInst===dst.id)dstWired.add(c.dstPort);
  }
  const usedTopNames=_collectUsedTopNames();
  saveSnapshot();let n=0;
  for(const [pn,v] of Object.entries(src._ties||{})){
    const p=dst.getPort(pn);if(!p||p.direction==='output')continue;
    if(dst._ties[pn]||dstWired.has(pn)||_hasSliceBinding(dst,pn))continue;
    const mappedVal=(typeof v==='string'&&v.startsWith('top:')&&p.direction==='interface')
      ?('top:'+_allocUniqueTopName(dst,p,usedTopNames)):v;
    dst._ties[pn]=mappedVal;
    if(src._tiesKind?.[pn]){
      if(!dst._tiesKind)dst._tiesKind={};
      dst._tiesKind[pn]=src._tiesKind[pn];
    }
    n++;
  }
  if(n===0&&typeof undoStack!=='undefined'&&undoStack.length>0){undoStack.pop();if(typeof updateUndoButtons==='function')updateUndoButtons();}
  if(n===0)toast('No unconfigured ties to migrate','info');
  else toast(`Migrated ${n} tie(s) from ${src.instanceName}`,'success');
}
function _migrateFloats(fromId){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  if(!selectedId)return;
  const src=instances[fromId],dst=instances[selectedId];if(!src||!dst)return;
  const dstWired=new Set();
  for(const c of connections){
    if(c.srcInst===dst.id)dstWired.add(c.srcPort);
    if(c.dstInst===dst.id)dstWired.add(c.dstPort);
  }
  const usedTopNames=_collectUsedTopNames();
  saveSnapshot();let n=0;
  for(const [pn,v] of Object.entries(src._ties||{})){
    const p=dst.getPort(pn);if(!p||p.direction!=='output')continue;
    if(dst._ties[pn]||dstWired.has(pn)||_hasSliceBinding(dst,pn)||dst._exposeTop?.[pn])continue;
    dst._ties[pn]=(typeof v==='string'&&v.startsWith('top:'))?('top:'+_allocUniqueTopName(dst,p,usedTopNames)):v;
    if(src._tiesKind?.[pn]){
      if(!dst._tiesKind)dst._tiesKind={};
      dst._tiesKind[pn]=src._tiesKind[pn];
    }
    n++;
  }
  if(n===0&&typeof undoStack!=='undefined'&&undoStack.length>0){undoStack.pop();if(typeof updateUndoButtons==='function')updateUndoButtons();}
  if(n===0)toast('No unconfigured floats to migrate','info');
  else toast(`Migrated ${n} float(s) from ${src.instanceName}`,'success');
}
function setTieVal(pn,v){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  if(!selectedId)return;
  const inst=instances[selectedId];
  const clean=v===null||v===undefined?'':String(v).trim();
  if(clean.startsWith('top:')&&!clean.slice(4).trim()){
    if(typeof toast==='function')toast('Top port name cannot be empty','error');
    updateProps();return;
  }
  if(clean.startsWith('top:')&&typeof _SV_ID_RE!=='undefined'&&!_SV_ID_RE.test(clean.slice(4).trim())){
    if(typeof toast==='function')toast(`Invalid SV identifier: "${clean.slice(4).trim()}"`,'error');
    updateProps();return;
  }
  if(clean&&inst._exposeTop?.[pn]){
    if(typeof toast==='function')toast('Clear Expose Top on this port before setting a tie','error');
    updateProps();return;
  }
  saveSnapshot();
  if(!clean){delete inst._ties[pn];if(inst._tiesKind)delete inst._tiesKind[pn];}
  else{inst._ties[pn]=clean;
    if(!inst._tiesKind)inst._tiesKind={};
    if(clean==='float')inst._tiesKind[pn]='F';
    else if(clean.startsWith('top:'))inst._tiesKind[pn]='T';
    else if(clean==="'0"||clean.includes("'b0")||clean.includes("'0}"))inst._tiesKind[pn]='0';
    else if(clean==="'1"||clean.includes("'b1")||clean.includes("'1}"))inst._tiesKind[pn]='1';
    else if(inst._tiesKind[pn]==='U'){} // keep user
    else inst._tiesKind[pn]='?';
  }
  updateProps();if(typeof renderSingleInstance==='function')renderSingleInstance(inst.id);else renderAllInstances();
}
function _topName(inst,p){
  const out=p.direction==='output';
  const pat=out?(inst._tieTopPatOut||inst._tieTopPat):(inst._tieTopPat||inst._tieTopPatOut);
  if(pat){
    const signal=p.name;
    const reVal=out?(inst._tieRegexOut||inst._tieRegex):(inst._tieRegex||inst._tieRegexOut);
    let m=null;
    if(reVal){try{m=signal.match(new RegExp(reVal,'i'));}catch{}}
    let result=pat.replace(/\$name/g,signal);
    if(m){
      result=result.replace(/\$0/g,m[0]||'');
      for(let i=1;i<=9;i++)result=result.replace('$'+i,m[i]||'');
    }
    return result||(inst.instanceName+'_'+signal);
  }
  let base=inst.instanceName+'_'+p.name;
  if(confTopMode==='top')base=`${confTopName}_${p.name}`;
  else if(confTopMode==='top_inst')base=`${confTopName}_${inst.instanceName}_${p.name}`;
  else if(confTopMode==='custom')base=`${confCustomName||confTopName}_${p.name}`;
  if(p.direction==='input'){
    if(confTopPrefixI&&!/^i_/i.test(base))base='i_'+base;
    if(confTopSuffixI&&!/_i$/i.test(base))base+='_i';
  }else if(p.direction==='output'){
    if(confTopPrefixO&&!/^o_/i.test(base))base='o_'+base;
    if(confTopSuffixO&&!/_o$/i.test(base))base+='_o';
  }
  return base;
}
function setTieKindSel(pn,idx,v){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  if(!selectedId)return;
  const inst=instances[selectedId];
  if(idx!==0&&v&&inst._exposeTop?.[pn]){
    if(typeof toast==='function')toast('Clear Expose Top on this port before setting a tie','error');
    updateProps();return;
  }
  saveSnapshot();
  if(!inst._tiesKind)inst._tiesKind={};
  const pDir=inst.ports.find(p=>p.name===pn)?.direction;
  if(idx===0||!v){delete inst._ties[pn];delete inst._tiesKind[pn];}
  else if(v==='user'){inst._ties[pn]='';inst._tiesKind[pn]='U';}
  else if(v.startsWith('top:')){inst._ties[pn]=v;inst._tiesKind[pn]='T';}
  else if(idx===1&&pDir==='input'){inst._ties[pn]=v;inst._tiesKind[pn]='0';}
  else if(idx===2&&pDir==='input'){inst._ties[pn]=v;inst._tiesKind[pn]='1';}
  updateProps();if(typeof renderSingleInstance==='function')renderSingleInstance(inst.id);else renderAllInstances();
}
function setTopName(pn,v){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  if(!selectedId)return;
  const inst=instances[selectedId];
  const clean=String(v||'').trim();
  if(!clean){
    if(typeof toast==='function')toast('Top port name cannot be empty','error');
    updateProps();return;
  }
  if(typeof _SV_ID_RE!=='undefined'&&!_SV_ID_RE.test(clean)){
    if(typeof toast==='function')toast(`Invalid SV identifier: "${clean}"`,'error');
    updateProps();return;
  }
  const old=inst._ties[pn]||'';
  if(old.startsWith('top:')&&old!=='top:'+clean){saveSnapshot();inst._ties[pn]='top:'+clean;}
  updateProps();if(typeof renderSingleInstance==='function')renderSingleInstance(inst.id);else renderAllInstances();
}
function _getTieFilterRegex(kind='in'){
  const inst=instances[selectedId];if(!inst)return null;
  const v=kind==='out'?inst._tieRegexOut:inst._tieRegex;
  if(!v)return null;
  try{return new RegExp(v,'i');}catch{return null;}
}
function _tieFiltered(portName,kind='in'){
  const re=_getTieFilterRegex(kind);
  if(!re)return true;
  return re.test(portName);
}
function _safeRegExp(pattern,flags='i'){
  if(!pattern)return null;
  try{return new RegExp(pattern,flags);}catch{return null;}
}
function _applyTieFilter(kind,value,inputEl){
  let invalid=false;
  if(value){try{new RegExp(value,'i');}catch{invalid=true;}}
  if(inputEl){inputEl.style.borderColor=invalid?'var(--danger)':'var(--accent)';}
  if(invalid)return;
  const caret=inputEl?.selectionStart??null;
  const activeId=inputEl?.id||null;
  clearTimeout(window._tieFilterTimer);
  window._tieFilterTimer=setTimeout(()=>{
    updateProps();
    if(activeId){
      const el=document.getElementById(activeId);
      if(el){el.focus();if(caret!==null)try{el.setSelectionRange(caret,caret);}catch{}}
    }
  },100);
}
function _finishBulkTie(inst,kind,renderConnections=false){
  if(kind==='in')inst._tieRegex='';
  else inst._tieRegexOut='';
  updateProps();if(typeof renderSingleInstance==='function')renderSingleInstance(inst.id);else renderAllInstances();
  if(renderConnections)renderAllConnections();
}
function _hasSliceBinding(inst,pn){return !!((inst?._constSlices?.[pn]?.length>0)||(inst?._sliceTopTies?.[pn]?.length>0));}
function bulkTie0(){if(typeof guardReadOnly==='function'&&guardReadOnly())return;if(!selectedId)return;const inst=instances[selectedId];saveSnapshot();for(const p of inst.ports){if(p.direction==='input'&&!inst.getConnectedPorts().has(p.name)&&!inst._ties[p.name]&&!_hasSliceBinding(inst,p.name)&&_tieFiltered(p.name,'in'))setTieValNoUpdate(inst,p,'0');}_finishBulkTie(inst,'in');}
function bulkTie1(){if(typeof guardReadOnly==='function'&&guardReadOnly())return;if(!selectedId)return;const inst=instances[selectedId];saveSnapshot();for(const p of inst.ports){if(p.direction==='input'&&!inst.getConnectedPorts().has(p.name)&&!inst._ties[p.name]&&!_hasSliceBinding(inst,p.name)&&_tieFiltered(p.name,'in'))setTieValNoUpdate(inst,p,'1');}_finishBulkTie(inst,'in');}
function bulkFloat(){if(typeof guardReadOnly==='function'&&guardReadOnly())return;if(!selectedId)return;const inst=instances[selectedId];saveSnapshot();if(!inst._tiesKind)inst._tiesKind={};for(const p of inst.ports){if(p.direction==='output'&&!inst.getConnectedPorts().has(p.name)&&!inst._ties[p.name]&&!_hasSliceBinding(inst,p.name)&&!inst._exposeTop?.[p.name]&&_tieFiltered(p.name,'out')){inst._ties[p.name]='float';inst._tiesKind[p.name]='F';}}_finishBulkTie(inst,'out');}
function bulkClearTies(){if(typeof guardReadOnly==='function'&&guardReadOnly())return;if(!selectedId)return;const inst=instances[selectedId];saveSnapshot();for(const p of inst.ports){if(p.direction!=='output'&&_tieFiltered(p.name,'in')){delete inst._ties[p.name];if(inst._tiesKind)delete inst._tiesKind[p.name];}}_finishBulkTie(inst,'in',true);}
function bulkClearOut(){if(typeof guardReadOnly==='function'&&guardReadOnly())return;if(!selectedId)return;const inst=instances[selectedId];saveSnapshot();for(const p of inst.ports){if(p.direction==='output'&&_tieFiltered(p.name,'out')){delete inst._ties[p.name];if(inst._tiesKind)delete inst._tiesKind[p.name];}}_finishBulkTie(inst,'out');}
function bulkTop(){if(typeof guardReadOnly==='function'&&guardReadOnly())return;if(!selectedId)return;const inst=instances[selectedId];saveSnapshot();const used=_collectUsedTopNames();const cp=inst.getConnectedPorts();if(!inst._tiesKind)inst._tiesKind={};for(const p of inst.ports){if(p.direction!=='output'&&p.direction!=='interface'&&!inst._ties[p.name]&&!cp.has(p.name)&&!_hasSliceBinding(inst,p.name)&&_tieFiltered(p.name,'in')){inst._ties[p.name]='top:'+_allocUniqueTopName(inst,p,used);inst._tiesKind[p.name]='T';}}_finishBulkTie(inst,'in');}
function bulkTopOut(){if(typeof guardReadOnly==='function'&&guardReadOnly())return;if(!selectedId)return;const inst=instances[selectedId];saveSnapshot();const cp=inst.getConnectedPorts();const usedTopNames=_collectUsedTopNames();if(!inst._tiesKind)inst._tiesKind={};for(const p of inst.ports){if(p.direction==='output'&&!inst._ties[p.name]&&!cp.has(p.name)&&!_hasSliceBinding(inst,p.name)&&!inst._exposeTop?.[p.name]&&_tieFiltered(p.name,'out')){inst._ties[p.name]='top:'+_allocUniqueTopName(inst,p,usedTopNames);inst._tiesKind[p.name]='T';}}_finishBulkTie(inst,'out');}
function setTieValNoUpdate(inst,p,val){
  const w=p.width||'';
  let tie0="1'b0",tie1="1'b1";
  // Check for dims/type/multi-dim → use default fill
  const hasDims=(p.dimensions||[]).length>0;
  const hasType=!!p.type;
  const isMultiDim=w&&w.includes('][');
  if(hasDims){
    tie0=`'{default: '0}`;tie1=`'{default: '1}`;
  }else if(hasType||isMultiDim){
    tie0="'0";tie1="'1";
  }else if(w){
    const n=_rangeBits(w.replace(/^\[|\]$/g,''),inst.getEvalParams());
    if(n!==null&&n>0){
      tie0=`${n}'b0`;tie1=n===1?"1'b1":`{${n}{1'b1}}`;
    }else{
    const raw=w.replace(/^\[|\]$/g,'');
    const m=raw.match(/^(\w[\w+\-*\/\s]*?)-?\s*:\s*(\w[\w+\-*\/\s]*)$/);
    if(m){
      const msb=m[1].trim(),lsb=m[2].trim();
      if(lsb==='0'&&/^\d+$/.test(msb)){const bits=parseInt(msb)+1;tie0=`${bits}'b0`;tie1=bits===1?"1'b1":`{${bits}{1'b1}}`;}
      else if(lsb==='0'&&msb.endsWith('-1')){const pname=msb.slice(0,-2).trim();tie0=`{${pname}{1'b0}}`;tie1=`{${pname}{1'b1}}`;}
      else{tie0="'0";tie1="'1";}
    }else{tie0="'0";tie1="'1";}
    }
    }
  inst._ties[p.name]=val==='0'?tie0:tie1;
  if(!inst._tiesKind)inst._tiesKind={};
  inst._tiesKind[p.name]=val==='0'?'0':'1';
}
// Bottom panel tab switching
if(typeof document!=='undefined'){
document.getElementById('bottom-tabs')?.addEventListener('click',e=>{
  const tab=e.target.closest('.btab');if(!tab)return;
  document.querySelectorAll('#bottom-tabs .btab').forEach(t=>t.classList.remove('active'));
  tab.classList.add('active');
  const tn=tab.dataset.tab;
  document.getElementById('bottom-source').style.display=tn==='source'?'block':'none';
  if(tn==='source')updateBottomSource();
  document.getElementById('bottom-output').style.display=tn==='output'?'block':'none';
  document.getElementById('bottom-log').style.display=tn==='log'?'block':'none';
  document.getElementById('bottom-errors').style.display=tn==='errors'?'block':'none';
  document.getElementById('bottom-outline').style.display=tn==='outline'?'block':'none';
  const tpEl=document.getElementById('bottom-topports');
  if(tpEl)tpEl.style.display=tn==='topports'?'block':'none';
  if(tn==='errors')scanErrors();
  if(tn==='outline')renderOutline();
  if(tn==='topports')renderTopPorts();
  if(!bottomVisible){document.getElementById('bottom-panel').style.display='flex';bottomVisible=true;}
});
}
function renderTopPorts(){
  if(typeof document==='undefined')return;
  const el=document.getElementById('bottom-topports');if(!el)return;
  const map=new Map();
  for(const [id,inst] of Object.entries(instances)){
    for(const p of inst.ports){
      const t=inst._ties?.[p.name]||'';
      if(t.startsWith('top:')){
        const tn=t.slice(4);
        if(!map.has(tn))map.set(tn,[]);
        map.get(tn).push({instId:id,instName:inst.instanceName,portName:p.name,dir:p.direction,width:p.width||'',isExpose:false});
      }
      const exp=inst._exposeTop?.[p.name];
      if(exp){
        if(!map.has(exp))map.set(exp,[]);
        map.get(exp).push({instId:id,instName:inst.instanceName,portName:p.name,dir:'output',width:p.width||'',isExpose:true});
      }
      const stList=inst._sliceTopTies?.[p.name];
      if(Array.isArray(stList)){
        for(const st of stList){
          if(!st?.topName)continue;
          if(!map.has(st.topName))map.set(st.topName,[]);
          map.get(st.topName).push({instId:id,instName:inst.instanceName,portName:p.name,slice:st.slice||'',dir:p.direction,width:st.slice||'',isExpose:false});
        }
      }
    }
  }
  if(map.size===0){el.innerHTML='<span class="no-content">No top-level ports configured.</span>';return;}
  let rows='';
  for(const [tn,refs] of [...map.entries()].sort((a,b)=>a[0].localeCompare(b[0]))){
    const outCnt=refs.filter(r=>r.dir==='output').length,inCnt=refs.filter(r=>r.dir==='input').length,ioCnt=refs.filter(r=>r.dir==='inout').length;
    const conflict=refs.length>1&&!(inCnt===refs.length||ioCnt===refs.length);
    const dirLabel=outCnt>0&&inCnt===0?'output':(inCnt>0&&outCnt===0?'input':refs[0].dir);
    const w=refs[0].width||'1b';
    const refLinks=refs.map(r=>`<span style="cursor:pointer;color:var(--accent);margin-right:6px" onclick="selectInstanceQuiet('${r.instId}');centerOnInstance('${r.instId}');flashPort('${r.instId}','${_escJsAttr(r.portName)}','${_escJsAttr(r.slice||'')}');updateProps()">${escHtml(r.instName)}.${escHtml(r.portName)}${r.slice?escHtml(r.slice):''}${r.isExpose?' (tee)':''}</span>`).join('');
    rows+=`<tr${conflict?' style="background:rgba(224,108,117,.14)"':''}>
      <td>${escHtml(dirLabel)}</td>
      <td style="color:#888">${escHtml(w)}</td>
      <td><input type="text" value="${escHtml(tn)}" style="width:150px;${conflict?'border-color:var(--danger)':''}" onchange="_renameTopPortGlobal('${_escJsAttr(tn)}',this.value)"></td>
      <td>${refLinks}${conflict?'<span style="color:var(--danger);font-size:9px">⚠ conflict</span>':''}</td>
    </tr>`;
  }
  el.innerHTML=`<table class="mica-table"><thead><tr><th>Dir</th><th>Width</th><th>Top Port Name</th><th>Connected Instance.Port</th></tr></thead><tbody>${rows}</tbody></table>`;
}
function _renameTopPortGlobal(oldName,newName){
  if(typeof guardReadOnly==='function'&&guardReadOnly()){renderTopPorts();return;}
  const clean=String(newName||'').trim();
  if(!clean||clean===oldName){renderTopPorts();return;}
  if(typeof _SV_ID_RE!=='undefined'&&!_SV_ID_RE.test(clean)){
    if(typeof toast==='function')toast(`Invalid SV identifier: "${clean}"`,'error');
    renderTopPorts();return;
  }
  saveSnapshot();
  for(const inst of Object.values(instances)){
    for(const [pn,tv] of Object.entries(inst._ties||{})){
      if(tv==='top:'+oldName)inst._ties[pn]='top:'+clean;
    }
    for(const [pn,en] of Object.entries(inst._exposeTop||{})){
      if(en===oldName)inst._exposeTop[pn]=clean;
    }
    for(const list of Object.values(inst._sliceTopTies||{})){
      if(!Array.isArray(list))continue;
      for(const st of list){
        if(st&&st.topName===oldName)st.topName=clean;
      }
    }
  }
  renderTopPorts();updateProps();if(typeof scanErrors==='function')scanErrors();
}
let _outlineCollapsed=new Set();
function renderOutline(){
  if(typeof document==='undefined')return;
  rebuildWrapperHierarchy();
  const el=document.getElementById('bottom-outline');
  if(!el)return;
  const allIds=Object.keys(instances);if(allIds.length===0&&wrappers.length===0){el.innerHTML='<span class="no-content">No instances.</span>';return;}
  const filter=el.querySelector('.outline-filter');const filterVal=filter?.value||'';
  let h=`<div style="padding:4px 0 2px 8px;font-size:11px;font-weight:600;color:var(--accent);border-bottom:1px solid var(--border);margin-bottom:2px;display:flex;align-items:center;gap:8px"><span>🔝 ${escHtml(confTopName)}</span><span style="font-size:10px;color:var(--text);cursor:pointer" onclick="document.querySelectorAll('#bottom-outline [id^=og_]').forEach(d=>d.style.display='block');document.querySelectorAll('#bottom-outline .otog').forEach(t=>t.textContent='▼');_outlineCollapsed.clear()" title="Expand all">📖 Expand</span><span style="font-size:10px;color:var(--text);cursor:pointer" onclick="document.querySelectorAll('#bottom-outline [id^=og_]').forEach(d=>d.style.display='none');document.querySelectorAll('#bottom-outline .otog').forEach(t=>t.textContent='▶');document.querySelectorAll('#bottom-outline [id^=og_]').forEach(d=>_outlineCollapsed.add(d.id))" title="Collapse all">📘 Collapse</span>
<span style="position:relative;margin-left:auto"><span style="position:absolute;left:8px;top:50%;transform:translateY(-50%);font-size:9px;color:#8a92a0;pointer-events:none;z-index:1">🔎</span>
    <input class="outline-filter" style="width:180px;font-size:10px;padding:3px 8px 3px 22px;background:rgba(255,255,255,.06);color:var(--text);border:1px solid var(--border);border-radius:12px;outline:none;transition:border-color .15s,background .15s" placeholder="Instance filter..." oninput="_filterOutline()" onfocus="this.style.borderColor='var(--accent)';this.style.background='rgba(255,255,255,.1)'" onblur="this.style.borderColor='var(--border)';this.style.background='rgba(255,255,255,.06)'"></span></div>`;
  // Build wrapper tree
  const roots=wrappers.filter(w=>!w.parent||!wrappers.some(p=>p.id===w.parent));
  const children=w=>wrappers.filter(cw=>cw.parent===w.id);
  const wrappedSet=new Set(wrappers.flatMap(w=>[...w.instances]));
  let _oid=0;
  function renderWrapChildren(wrapData,indent,depth=0){
    if(!wrapData||!wrapData.instances||depth>5)return '';
    let s='';
    const childMods=wrapData.modules||{};
    for(const ci of Object.values(wrapData.instances)){
      const cm=childMods[ci.moduleKey];
      const hasSub=!!cm?.wrapData;
      s+=`<div class="ot-item" data-ot-name="${escHtml((ci.instanceName||'').toLowerCase())}" data-ot-mod="${escHtml((ci.moduleName||'').toLowerCase())}" style="padding:2px 0 2px ${indent+12}px;font-size:10px;opacity:.85">↳ ${escHtml(ci.instanceName)} <span style="font-size:9px;color:#888">${escHtml(ci.moduleName||'')}</span>${hasSub?'<span class="badge-json">JSON</span>':''}</div>`;
      if(hasSub)s+=renderWrapChildren(cm.wrapData,indent+12,depth+1);
    }
    return s;
  }
  function renderItem(id,indent){
    const inst=instances[id];if(!inst)return'';
    const isUser=inst.moduleKey.startsWith('__user__::');
    const modDef=parser.modules[inst.moduleKey];
    const hasWrap=!!modDef?.wrapData;
    const sel=getSelectedIds();const isSel=sel.has(id);
    if(hasWrap){
      const gid='og_'+(_oid++);
      let s=`<div class="ot-item" data-ot-name="${escHtml(inst.instanceName.toLowerCase())}" data-ot-mod="${escHtml(inst.moduleName.toLowerCase())}" style="padding:2px 0 2px ${indent+12}px;cursor:pointer;font-size:11px;${isSel?'background:var(--accent);color:#fff;border-radius:3px;':''}" onclick="selectInstanceQuiet('${id}');focusSourceQuiet('${id}');centerOnInstance('${id}')" onmouseover="this.style.background='${isSel?'var(--accent)':'var(--hover)'}'" onmouseout="this.style.background='${isSel?'var(--accent)':''}'"><span class="otog" style="font-size:9px;margin-right:3px" onclick="event.stopPropagation();var d=document.getElementById('${gid}');var c=d.style.display==='none';d.style.display=c?'block':'none';this.textContent=c?'▼':'▶';">▶</span>🧩 ${escHtml(inst.instanceName)} <span style="font-size:9px;${isSel?'color:rgba(255,255,255,.7)':'color:var(--text)'}">${escHtml(inst.moduleName)}</span><span class="badge-json">JSON</span></div>`;
      s+=`<div id="${gid}" class="ot-wrap-body" style="display:none">${renderWrapChildren(modDef.wrapData,indent+12,0)}</div>`;
      return s;
    }
    return`<div class="ot-item" data-ot-name="${escHtml(inst.instanceName.toLowerCase())}" data-ot-mod="${escHtml(inst.moduleName.toLowerCase())}" style="padding:2px 0 2px ${indent+12}px;cursor:pointer;font-size:11px;${isSel?'background:var(--accent);color:#fff;border-radius:3px;':''}" onclick="selectInstanceQuiet('${id}');focusSourceQuiet('${id}');centerOnInstance('${id}')" onmouseover="this.style.background='${isSel?'var(--accent)':'var(--hover)'}'" onmouseout="this.style.background='${isSel?'var(--accent)':''}'">${isUser?'🎨':'🧩'} ${escHtml(inst.instanceName)} <span style="font-size:9px;${isSel?'color:rgba(255,255,255,.7)':'color:var(--text)'}">${escHtml(inst.moduleName)}</span></div>`;
  }
  function renderWrapper(w,indent,seen){
    if(!seen)seen=new Set();if(seen.has(w.id))return'';seen.add(w.id);
    const childInstIds=new Set(wrappers.filter(cw=>cw.parent===w.id).flatMap(cw=>[...cw.instances]));
    const directInsts=[...w.instances].filter(id=>instances[id]&&!childInstIds.has(id));
    const gid='og_'+(_oid++);
    let s=`<div class="ot-wrap" style="padding:2px 0 2px ${indent}px;cursor:pointer;font-size:11px;font-weight:600;color:var(--accent2)" onclick="var d=document.getElementById('${gid}');var c=d.style.display==='none';d.style.display=c?'block':'none';var t=this.querySelector('.otog');if(t)t.textContent=c?'▼':'▶';c?_outlineCollapsed.delete('${gid}'):_outlineCollapsed.add('${gid}');" onmouseover="this.style.background='var(--hover)'" onmouseout="this.style.background=''"><span class="otog" style="font-size:9px;margin-right:3px">▼</span>📦 ${escHtml(w.instanceName)} <span style="font-size:9px;color:var(--text)">${escHtml(w.name)}</span>  <span style="font-size:9px;color:#8a92a0">${directInsts.length} inst</span></div>`;
    s+=`<div id="${gid}" class="ot-wrap-body" style="display:block">`;
    for(const iid of directInsts)if(instances[iid])s+=renderItem(iid,indent);
    for(const cw of children(w))s+=renderWrapper(cw,indent+12,seen);
    s+='</div>';
    return s;
  }
  // Build top-level outline
  for(const r of roots)h+=renderWrapper(r,15,null);
  // Free instances
  const free=allIds.filter(id=>!wrappedSet.has(id));
  free.sort((a,b)=>instances[a].instanceName.localeCompare(instances[b].instanceName));
  for(const id of free)h+=renderItem(id,0);
  el.innerHTML=h||'<span class="no-content">No instances.</span>';
  // Restore collapsed states and filter
  _outlineCollapsed.forEach(gid=>{const d=document.getElementById(gid);if(d){d.style.display='none';const t=d.previousElementSibling?.querySelector('.otog');if(t)t.textContent='▶';}});
  if(filterVal){const inp=el.querySelector('.outline-filter');if(inp){inp.value=filterVal;_filterOutline();}}
}
function _filterOutline(){
  const el=document.getElementById('bottom-outline');if(!el)return;
  const raw=(el.querySelector('.outline-filter')?.value||'').trim();
  let re=null;if(raw)try{re=new RegExp(raw,'i')}catch{} // invalid regex → no filter
  el.querySelectorAll('.ot-item').forEach(d=>{
    const name=d.dataset.otName||'';
    const mod=d.dataset.otMod||'';
    d.style.display=(!re||re.test(name)||re.test(mod))?'block':'none';
  });
  el.querySelectorAll('.ot-wrap-body').forEach(body=>{
    let any=false;
    const items=body.querySelectorAll('.ot-item');
    for(const d of items)if(d.style.display!=='none'){any=true;break;}
    const hdr=body.previousElementSibling;
    if(hdr&&hdr.classList.contains('ot-wrap')){hdr.style.display=any?'block':'none';body.style.display=any?'block':'none';}
    else if(raw&&any){body.style.display='block';if(hdr){hdr.style.display='block';const t=hdr.querySelector('.otog');if(t)t.textContent='▼';}}
  });
}
function _resolveExpr(expr,params){
  if(!expr||!expr.trim())return null;
  const flatDefines={};
  if(typeof parser!=='undefined'&&parser.defines){
    for(const [k,v] of Object.entries(parser.defines)){
      if(typeof v==='string'||typeof v==='number')flatDefines[k]=v;
    }
  }
  const values=Object.assign({},
    flatDefines,
    typeof parser!=='undefined'?parser.userDefines:{},
    typeof parser!=='undefined'?parser.unitParams:{},
    params||{});
  const source=String(expr).trim().replace(/`(\w+)/g,'$1');
  const mathFns={
    '$clog2':x=>x<=1?0:Math.ceil(Math.log2(x)),
    '$ceil':Math.ceil,'$floor':Math.floor,'$pow':Math.pow,'$sqrt':Math.sqrt,
    '$ln':Math.log,'$log10':Math.log10,'$exp':Math.exp,'$abs':Math.abs,
    '$sin':Math.sin,'$cos':Math.cos,'$tan':Math.tan,
    '$asin':Math.asin,'$acos':Math.acos,'$atan2':Math.atan2,'$atan':Math.atan,
    '$sinh':Math.sinh,'$cosh':Math.cosh,'$tanh':Math.tanh,
    '$asinh':Math.asinh,'$acosh':Math.acosh,'$atanh':Math.atanh,
    '$max':Math.max,'$min':Math.min,'$round':Math.round,
    '$rtoi':Math.trunc,'$itor':x=>x,
    'Math.ceil':Math.ceil,'Math.floor':Math.floor,'Math.pow':Math.pow,
    'Math.sqrt':Math.sqrt,'Math.log':Math.log,'Math.abs':Math.abs,
  };
  const evaluateMeta=(text,chain=[])=>{
    let pos=0;
    let suppressEval=0;
    let lastBits=null;
    const fail=()=>{throw new Error('invalid expression token');};
    const skip=()=>{while(pos<text.length&&/\s/.test(text[pos]))pos++;};
    const readToken=()=>{
      skip();
      if(pos>=text.length)return {type:'eof',value:''};
      const rest=text.slice(pos);
      const sized=rest.match(/^(?:(\d[\d_]*))?'([sS]?)([bBoOdDhH])([0-9a-fA-F_xXzZ?]+)/);
      if(sized){
        pos+=sized[0].length;
        if(/[xXzZ?]/.test(sized[4]))fail();
        const radix=sized[3].toLowerCase()==='b'?2:sized[3].toLowerCase()==='o'?8:sized[3].toLowerCase()==='h'?16:10;
        const litBits=sized[1]?parseInt(sized[1].replace(/_/g,''),10):null;
        const digits=sized[4].replace(/_/g,'');
        const prefix=radix===16?'0x':radix===2?'0b':radix===8?'0o':'';
        let bVal;
        try{bVal=BigInt(prefix+digits);}catch{fail();}
        return {type:'num',value:bVal,litBits};
      }
      const fillLit=rest.match(/^'([01])(?![\w$])/);
      if(fillLit){
        pos+=fillLit[0].length;
        return {type:'num',value:fillLit[1]==='1'?1n:0n,litBits:1};
      }
      const num=rest.match(/^\d[\d_]*(?:\.\d+)?/);
      if(num){
        pos+=num[0].length;
        const cleanNum=num[0].replace(/_/g,'');
        return {type:'num',value:cleanNum.includes('.')?Number(cleanNum):BigInt(cleanNum),litBits:null};
      }
      const id=rest.match(/^[A-Za-z_$][\w$]*(?:(?:::|\.)[A-Za-z_$][\w$]*)?/);
      if(id){pos+=id[0].length;return {type:'id',value:id[0]};}
      for(const op of ['===','!==','<<<','>>>','**','<<','>>','<=','>=','==','!=','&&','||','+:','-:']){
        if(rest.startsWith(op)){pos+=op.length;return {type:'op',value:op};}
      }
      if('+-*/%&|^~?:(),<>![]{}'.includes(rest[0])){pos++;return {type:'op',value:rest[0]};}
      fail();
    };
    let token=readToken();
    const take=value=>{if(token.type!=='op'||token.value!==value)fail();token=readToken();};
    const resolveId=(name)=>{
      if(suppressEval>0)return {value:0n,bits:null};
      if(chain.includes(name)||chain.length>=20)fail();
      if(Object.prototype.hasOwnProperty.call(values,name)){
        return evaluateMeta(String(values[name]),[...chain,name]);
      }
      // [v3.1 2.2 + v3.7.2 P1-7] Cross-file SV package & $unit parameter lookup
      if(name.includes('::')&&typeof parser!=='undefined'){
        const [pkgName,paramName]=name.split('::');
        if(pkgName==='$unit'){
          if(Object.prototype.hasOwnProperty.call(values,paramName))return evaluateMeta(String(values[paramName]),[...chain,name]);
          if(parser?.unitParams&&Object.prototype.hasOwnProperty.call(parser.unitParams,paramName))return evaluateMeta(String(parser.unitParams[paramName]),[...chain,name]);
        }
        const pkg=parser?.packages?.[pkgName];
        if(pkg&&Object.prototype.hasOwnProperty.call(pkg,paramName)){
          const prevVals=Object.assign({},values);
          Object.assign(values,pkg);
          try{return evaluateMeta(String(pkg[paramName]),[...chain,name]);}
          finally{Object.keys(values).forEach(k=>{if(!Object.prototype.hasOwnProperty.call(prevVals,k))delete values[k];});Object.assign(values,prevVals);}
        }
      }
      fail();
    };
    const _toBig=v=>{if(typeof v==='bigint')return v;if(typeof v==='number'&&Number.isInteger(v))return BigInt(v);if(suppressEval>0)return 0n;fail();};
    const _toNum=v=>typeof v==='bigint'?Number(v):v;
    const _isBig=(a,b)=>typeof a==='bigint'||typeof b==='bigint';
    const _bitLen=v=>{
      const b=typeof v==='bigint'?(v<0n?-v:v):BigInt(Math.trunc(Math.abs(v)));
      return b===0n||b===1n?1:b.toString(2).length;
    };
    let parseConditional,parseLogicalOr,parseLogicalAnd,parseBitOr,parseBitXor,parseBitAnd;
    let parseEquality,parseRelational,parseShift,parseAdd,parseMultiply,parseUnary,parsePower,parsePrimary;
    parseConditional=()=>{
      const cond=parseLogicalOr();
      if(token.type==='op'&&token.value==='?'){
        token=readToken();
        const takeYes=Boolean(cond);
        if(!takeYes)suppressEval++;
        const yes=parseConditional();
        const yesBits=lastBits;
        if(!takeYes)suppressEval--;
        take(':');
        if(takeYes)suppressEval++;
        const no=parseConditional();
        const noBits=lastBits;
        if(takeYes)suppressEval--;
        lastBits=takeYes?yesBits:noBits;
        return takeYes?yes:no;
      }
      return cond;
    };
    parseLogicalOr=()=>{
      let v=parseLogicalAnd();
      while(token.type==='op'&&token.value==='||'){token=readToken();const r=parseLogicalAnd();v=(v||r)?1n:0n;lastBits=null;}
      return v;
    };
    parseLogicalAnd=()=>{
      let v=parseBitOr();
      while(token.type==='op'&&token.value==='&&'){token=readToken();const r=parseBitOr();v=(v&&r)?1n:0n;lastBits=null;}
      return v;
    };
    parseBitOr=()=>{
      let v=parseBitXor();
      while(token.type==='op'&&token.value==='|'){token=readToken();v=_toBig(v)|_toBig(parseBitXor());lastBits=null;}
      return v;
    };
    parseBitXor=()=>{
      let v=parseBitAnd();
      while(token.type==='op'&&token.value==='^'){token=readToken();v=_toBig(v)^_toBig(parseBitAnd());lastBits=null;}
      return v;
    };
    parseBitAnd=()=>{
      let v=parseEquality();
      while(token.type==='op'&&token.value==='&'){token=readToken();v=_toBig(v)&_toBig(parseEquality());lastBits=null;}
      return v;
    };
    parseEquality=()=>{
      let v=parseRelational();
      while(token.type==='op'&&(token.value==='=='||token.value==='!='||token.value==='==='||token.value==='!==')){
        const op=token.value;token=readToken();const r=parseRelational();
        const eq=_isBig(v,r)?((typeof v==='bigint'||Number.isInteger(v))&&(typeof r==='bigint'||Number.isInteger(r))?_toBig(v)===_toBig(r):_toNum(v)===_toNum(r)):v===r;
        v=((op==='=='||op==='===')?eq:!eq)?1n:0n;lastBits=null;
      }
      return v;
    };
    parseRelational=()=>{
      let v=parseShift();
      while(token.type==='op'&&['<','>','<=','>='].includes(token.value)){
        const op=token.value;token=readToken();const r=parseShift();
        const useB=_isBig(v,r)&&(typeof v==='bigint'||Number.isInteger(v))&&(typeof r==='bigint'||Number.isInteger(r));
        const a=useB?_toBig(v):_toNum(v),b=useB?_toBig(r):_toNum(r);
        v=(op==='<'?a<b:op==='>'?a>b:op==='<='?a<=b:a>=b)?1n:0n;lastBits=null;
      }
      return v;
    };
    parseShift=()=>{
      let v=parseAdd();
      while(token.type==='op'&&(token.value==='<<'||token.value==='>>'||token.value==='<<<'||token.value==='>>>')){
        const op=token.value;token=readToken();const r=_toBig(parseAdd());
        if(r<0n||r>4096n){if(suppressEval>0){v=0n;lastBits=null;continue;}fail();}
        v=(op==='<<'||op==='<<<')?(_toBig(v)<<r):(_toBig(v)>>r);lastBits=null;
      }
      return v;
    };
    parseAdd=()=>{
      let v=parseMultiply();
      while(token.type==='op'&&(token.value==='+'||token.value==='-')){
        const op=token.value;token=readToken();const r=parseMultiply();
        if(_isBig(v,r)&&(typeof v==='bigint'||Number.isInteger(v))&&(typeof r==='bigint'||Number.isInteger(r))){
          v=op==='+'?_toBig(v)+_toBig(r):_toBig(v)-_toBig(r);
        }else{
          v=op==='+'?_toNum(v)+_toNum(r):_toNum(v)-_toNum(r);
        }
        lastBits=null;
      }
      return v;
    };
    parseMultiply=()=>{
      let v=parseUnary();
      while(token.type==='op'&&['*','/','%'].includes(token.value)){
        const op=token.value;token=readToken();const r=parseUnary();
        if(_isBig(v,r)&&(typeof v==='bigint'||Number.isInteger(v))&&(typeof r==='bigint'||Number.isInteger(r))){
          const a=_toBig(v),b=_toBig(r);
          if((op==='/'||op==='%')&&b===0n){if(suppressEval>0){v=0n;lastBits=null;continue;}fail();}
          v=op==='*'?a*b:op==='/'?a/b:a%b;
        }else{
          const a=_toNum(v),b=_toNum(r);
          if((op==='/'||op==='%')&&b===0){if(suppressEval>0){v=0n;lastBits=null;continue;}fail();}
          v=op==='*'?a*b:op==='/'?Math.trunc(a/b):a%b;
        }
        lastBits=null;
      }
      return v;
    };
    parseUnary=()=>{
      if(token.type==='op'&&['+','-','~','!'].includes(token.value)){
        const op=token.value;token=readToken();const v=parseUnary();
        lastBits=null;
        return op==='+'?v:op==='-'?-v:op==='~'?~_toBig(v):v?0n:1n;
      }
      return parsePower();
    };
    parsePower=()=>{
      const base=parsePrimary();
      if(token.type==='op'&&token.value==='**'){
        token=readToken();
        const exp=parseUnary();
        lastBits=null;
        if(_isBig(base,exp)&&(typeof base==='bigint'||Number.isInteger(base))&&(typeof exp==='bigint'||Number.isInteger(exp))){
          const eb=_toBig(exp);
          if(eb>=0n&&eb<=4096n)return _toBig(base)**eb;
        }
        return Math.pow(_toNum(base),_toNum(exp));
      }
      return base;
    };
    const _bitSelect=(val,hi,lo)=>{
      if(suppressEval>0){lastBits=null;return 0n;}
      const hiN=Number(_toBig(hi)),loN=Number(_toBig(lo));
      if(!Number.isInteger(hiN)||!Number.isInteger(loN)||loN<0||hiN<loN||hiN-loN>=4096)fail();
      const bVal=_toBig(val);
      const width=hiN-loN+1;
      const mask=(1n<<BigInt(width))-1n;
      lastBits=width;
      return (bVal>>BigInt(loN))&mask;
    };
    const _parsePostfix=val=>{
      let cur=val;
      while(token.type==='op'&&token.value==='['){
        token=readToken();
        const a=parseConditional();
        let hi=a,lo=a;
        if(token.type==='op'&&token.value===':'){
          token=readToken();
          lo=parseConditional();
        }else if(token.type==='op'&&token.value==='+:'){
          token=readToken();
          const w=parseConditional();
          if(suppressEval===0){
            const wN=_toBig(w);
            if(wN<=0n)fail();
            lo=_toBig(a);hi=lo+wN-1n;
          }
        }else if(token.type==='op'&&token.value==='-:'){
          token=readToken();
          const w=parseConditional();
          if(suppressEval===0){
            const wN=_toBig(w);
            if(wN<=0n)fail();
            hi=_toBig(a);lo=hi-wN+1n;
          }
        }
        take(']');
        cur=_bitSelect(cur,hi,lo);
      }
      return cur;
    };
    const _packElems=elems=>{
      if(suppressEval>0){lastBits=null;return {val:0n,bits:0};}
      let totalB=0,acc=0n;
      for(const el of elems){
        totalB+=el.bits;
        if(totalB>4096)fail();
        const eb=BigInt(el.bits);
        acc=(acc<<eb)|(_toBig(el.v)&((1n<<eb)-1n));
      }
      return {val:acc,bits:totalB};
    };
    parsePrimary=()=>{
      if(token.type==='num'){const v=token.value;const lb=token.litBits??null;token=readToken();lastBits=lb;return _parsePostfix(v);}
      if(token.type==='op'&&token.value==='('){token=readToken();const v=parseConditional();take(')');return _parsePostfix(v);}
      // [v3.7 P1-01/P1-02/P1-04] BigInt constant replication {N{a,b,...}} and concatenation {a,b,...} with width propagation
      if(token.type==='op'&&token.value==='{'){
        token=readToken();
        lastBits=null;
        const first=parseConditional();
        const firstBits=lastBits;
        if(token.type==='op'&&token.value==='{'){
          // Replication: {N{e1, e2, ...}}
          const repN=suppressEval>0?1:Number(_toBig(first));
          if(suppressEval===0&&(!Number.isInteger(repN)||repN<1||repN>256))fail();
          token=readToken();
          const repElems=[];
          lastBits=null;
          const e0=parseConditional();
          repElems.push({v:e0,bits:lastBits||_bitLen(e0)});
          while(token.type==='op'&&token.value===','){
            token=readToken();
            lastBits=null;
            const ei=parseConditional();
            repElems.push({v:ei,bits:lastBits||_bitLen(ei)});
          }
          take('}');
          take('}');
          if(suppressEval>0){lastBits=null;return _parsePostfix(0n);}
          const unit=_packElems(repElems);
          if(repN*unit.bits>4096)fail();
          let acc=0n;
          const eb=BigInt(unit.bits),mask=(1n<<eb)-1n,ev=unit.val&mask;
          for(let ri=0;ri<repN;ri++)acc=(acc<<eb)|ev;
          lastBits=repN*unit.bits;
          return _parsePostfix(acc);
        }
        // Concatenation {a, b, ...}
        const elems=[{v:first,bits:firstBits||_bitLen(first)}];
        while(token.type==='op'&&token.value===','){
          token=readToken();
          lastBits=null;
          const ev=parseConditional();
          elems.push({v:ev,bits:lastBits||_bitLen(ev)});
        }
        take('}');
        const packed=_packElems(elems);
        lastBits=packed.bits||null;
        return _parsePostfix(packed.val);
      }
      if(token.type==='id'){
        const name=token.value;token=readToken();
        if(token.type==='op'&&token.value==='('){
          token=readToken();
          const args=[];
          if(!(token.type==='op'&&token.value===')')){
            args.push(_toNum(parseConditional()));
            while(token.type==='op'&&token.value===','){token=readToken();args.push(_toNum(parseConditional()));}
          }
          take(')');
          lastBits=null;
          if(suppressEval>0)return _parsePostfix(0n);
          const fn=mathFns[name];
          if(!fn)fail();
          return _parsePostfix(fn(...args));
        }
        const resolved=resolveId(name);
        lastBits=resolved.bits;
        return _parsePostfix(resolved.value);
      }
      fail();
    };
    const value=parseConditional();
    if(token.type!=='eof')fail();
    return {value,bits:lastBits};
  };
  try{
    const {value}=evaluateMeta(source);
    const num=typeof value==='bigint'?Number(value):value;
    return Number.isFinite(num)?num:null;
  }catch{
    return null;
  }
}
function _rangeBits(range,params){
  if(!range)return null;
  const parts=typeof _splitTopColon==='function'?_splitTopColon(range):(()=>{const m=String(range).match(/^(.+)\s*:\s*(.+)$/);return m?[m[1],m[2]]:null;})();
  if(parts){
    const hi=_resolveExpr(parts[0],params),lo=_resolveExpr(parts[1],params);
    return (hi!==null&&lo!==null)?Math.abs(hi-lo)+1:null;
  }
  return null;
}
function portWidthBits(port,params){
  if(!port)return 1;
  const w=port.width||'';let bits=1;
  const intB=typeof _builtinTypeBits==='function'?_builtinTypeBits(port.type):null;
  if(intB){
    bits=intB;
  }else if(port.type){
    const cleanT=typeof _normalizePortType==='function'?_normalizePortType(port.type):String(port.type).replace(/\b(?:wire|reg|logic|bit|tri|wand|wor|supply0|supply1|signed|unsigned|var)\b/gi,' ').replace(/\s+/g,' ').trim();
    if(cleanT){
      const st=typeof parser!=='undefined'&&typeof parser.getStruct==='function'?parser.getStruct(cleanT):null;
      if(st&&typeof st.totalBits==='number'&&st.totalBits>0)bits=st.totalBits;
      else return null;
    }
  }
  if(w){
    // Handle multi-dimensional width (including nested brackets): extract each top-level [content]
    const brs=typeof _extractTopBrackets==='function'?_extractTopBrackets(w):[];
    for(const b of brs){
      const content=b.inner.trim();if(!content)continue;
      const rb=_rangeBits(content,params);
      if(rb!==null){bits*=rb;}
      else{
        const sv=_resolveExpr(content,params);
        if(sv!==null&&sv>=0){bits*=sv;}else{return null;}
      }
    }
  }
  // Multiply by extra dimensions (arrays)
  if(port.dimensions&&port.dimensions.length>0){
    for(const dim of port.dimensions){
      const db=_rangeBits(dim,params);
      if(db!==null){bits*=db;}
      else{
        const sv=_resolveExpr(dim,params);
        if(sv!==null&&sv>=0){bits*=sv;}else{return null;}
      }
    }
  }
  return bits;
}
