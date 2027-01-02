// ============================================================
// DELETE / DUPLICATE
// ============================================================
function deleteInstance(id,opts={}){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  const inst=instances[id];if(!inst)return;
  if(!opts.skipSnapshot)saveSnapshot();
  // Remove related waypoints (regular + bus)
  if(!opts.preview&&typeof waypoints!=='undefined'&&Array.isArray(waypoints)){
    for(let i=waypoints.length-1;i>=0;i--){
      if(waypoints[i].srcInstId===id&&typeof deleteWaypoint==='function')deleteWaypoint(waypoints[i]);
    }
  }
  // Remove bus waypoint dots
  if(!opts.preview&&typeof document!=='undefined'){
    document.querySelectorAll('.waypoint-dot').forEach(d=>{
      if(d._busSrc===id){if(d._guideLine)d._guideLine.remove();d.remove();}
    });
  }
  const removedConns=[];
  connections=connections.filter(c=>{if(c.srcInst===id||c.dstInst===id){removedConns.push(c);logMsg(`Removed connection: ${c.srcPort} → ${c.dstPort}`);return false;}return true;});
  if(selectedConnId&&removedConns.some(rc=>rc.id===selectedConnId))selectedConnId=null;
  for(const rc of removedConns){if(rc.dstSlice&&rc.dstInst!==id&&typeof _cleanupOrphanConstSlices==='function')_cleanupOrphanConstSlices(rc.dstInst,rc.dstPort);}
  if(!opts.deferRender)refreshConnectionWarnings();
  for(const w of wrappers)w.instances.delete(id);
  delete instances[id];multiSelected.delete(id);
  if(selectedId===id)selectedId=null;
  if(inst.moduleKey&&inst.moduleKey.startsWith('__user__::')&&!Object.values(instances).some(x=>x.moduleKey===inst.moduleKey)){
    delete parser.modules[inst.moduleKey];
  }
  if(!opts.deferRender){
    rebuildWrapperHierarchy();
    renderAllInstances();renderAllConnectionsRaf();updateProps();
  }
  logMsg(`Deleted instance: ${inst.instanceName}`);
}
function duplicateInstance(id){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  const ids=getSelectedIds();
  if(ids.size>1){
    // Multi-instance duplicate
    if(![...ids].some(sid=>instances[sid]&&parser.getModule(instances[sid].moduleKey))){
      toast('Module def not found','error');return;
    }
    saveSnapshot();
    const oldToNew={};const newIds=[];
    for(const sid of ids){
      const src=instances[sid];if(!src)continue;
      const md=parser.getModule(src.moduleKey);if(!md)continue;
      const inst=new Instance(md,src.x+30,src.y+30,{skipInitMeta:true});inst.instanceName=inst._autoName(md.name);
      inst.params={...src.params};inst._paramOverrides={...src._paramOverrides};
      inst._portOverrides=JSON.parse(JSON.stringify(src._portOverrides||{}));
      inst.portGroups=JSON.parse(JSON.stringify(src.portGroups));
      inst.clocks=[...src.clocks];inst.resets=[...src.resets];
      inst.ungroupedPorts=[...src.ungroupedPorts];inst._ties={...src._ties};inst._tiesKind={...(src._tiesKind||{})};
      // [audit P1-12] Clear output top: ties and _exposeTop on duplicates to prevent duplicate-driver top conflicts
      for(const [pn,tv] of Object.entries(inst._ties)){if(typeof tv==='string'&&tv.startsWith('top:')&&['output','interface'].includes(inst.getPort(pn)?.direction)){delete inst._ties[pn];delete inst._tiesKind[pn];}}
      inst._exposeTop={};
      inst._dstDefaultFill={...(src._dstDefaultFill||{})};
      inst._constSlices=JSON.parse(JSON.stringify(src._constSlices||{}));
      inst._sliceTopTies={};
      for(const [pn,list] of Object.entries(src._sliceTopTies||{})){
        if(['output','interface'].includes(inst.getPort(pn)?.direction))continue;
        if(Array.isArray(list))inst._sliceTopTies[pn]=list.map(x=>({...x}));
      }
      inst._userContent=src._userContent;
      inst.clockGroups=src.clockGroups?JSON.parse(JSON.stringify(src.clockGroups)):null;
      inst.resetGroups=src.resetGroups?JSON.parse(JSON.stringify(src.resetGroups)):null;
      instances[inst.id]=inst;
      if(typeof assignToWrapper==='function')assignToWrapper(inst,{deferRender:true});
      inst.invalidateMeta?.();
      oldToNew[sid]=inst.id;newIds.push(inst.id);
    }
    if(typeof rebuildWrapperHierarchy==='function')rebuildWrapperHierarchy();
    // Duplicate connections
    let copied=0;
    for(const c of [...connections]){
      const srcInSel=!!oldToNew[c.srcInst],dstInSel=!!oldToNew[c.dstInst];
      if(srcInSel&&dstInSel){
        // Both in selected set → replicate between new copies
        const nid=oldToNew[c.srcInst],ndid=oldToNew[c.dstInst];
        if(nid&&ndid){
          connections.push({id:'c'+(connIdCounter++),srcInst:nid,srcPort:c.srcPort,dstInst:ndid,dstPort:c.dstPort,warn:c.warn,srcSlice:c.srcSlice??null,dstSlice:c.dstSlice??null,netName:null,invert:!!c.invert});
          copied++;
        }
      }else if(srcInSel&&oldToNew[c.srcInst]&&instances[c.srcInst]?.getPort(c.srcPort)?.direction==='inout'&&instances[c.dstInst]?.getPort(c.dstPort)?.direction==='inout'){
        connections.push({...c,id:'c'+(connIdCounter++),srcInst:oldToNew[c.srcInst],netName:null});
        copied++;
      }else if(dstInSel){
        // Destination in selected set → copy incoming connection to new copy (skip scalar interface ports)
        const ndid=oldToNew[c.dstInst];
        const dpObj=instances[ndid]?.getPort(c.dstPort);
        if(dpObj?.direction==='interface'&&!/monitor/i.test(dpObj.ifModport||''))continue;
        if(ndid){
          connections.push({id:'c'+(connIdCounter++),srcInst:c.srcInst,srcPort:c.srcPort,dstInst:ndid,dstPort:c.dstPort,warn:c.warn,srcSlice:c.srcSlice??null,dstSlice:c.dstSlice??null,netName:null,invert:!!c.invert});
          copied++;
        }
      }
    }
    if(newIds.length>0){selectedId=newIds[0];multiSelected=new Set(newIds.slice(1));}
    refreshConnectionWarnings();
    renderAllInstances();
    liftSelectedInstance(selectedId);
    updateProps();
    toast(`Duplicated ${newIds.length} instance(s), ${copied} connection(s)`,'success');
    logMsg(`Multi-duplicated ${newIds.length} instances → ${copied} connections`);
    return;
  }
  // Single instance duplicate (original behavior)
  if(!id&&ids.size===1)id=ids.values().next().value;
  const src=instances[id];if(!src)return;
  const md=parser.getModule(src.moduleKey);if(!md){toast('Module def not found','error');return;}
  saveSnapshot();
  const inst=new Instance(md,src.x+30,src.y+30,{skipInitMeta:true});inst.instanceName=inst._autoName(md.name);
  inst.params={...src.params};inst._paramOverrides={...src._paramOverrides};
  inst._portOverrides=JSON.parse(JSON.stringify(src._portOverrides||{}));
  inst.portGroups=JSON.parse(JSON.stringify(src.portGroups));
  inst.clocks=[...src.clocks];inst.resets=[...src.resets];
  inst.ungroupedPorts=[...src.ungroupedPorts];inst._ties={...src._ties};inst._tiesKind={...(src._tiesKind||{})};
  for(const [pn,tv] of Object.entries(inst._ties)){if(typeof tv==='string'&&tv.startsWith('top:')&&['output','interface'].includes(inst.getPort(pn)?.direction)){delete inst._ties[pn];delete inst._tiesKind[pn];}}
  inst._exposeTop={};
  inst._dstDefaultFill={...(src._dstDefaultFill||{})};
  inst._constSlices=JSON.parse(JSON.stringify(src._constSlices||{}));
  inst._sliceTopTies={};
  for(const [pn,list] of Object.entries(src._sliceTopTies||{})){
    if(['output','interface'].includes(inst.getPort(pn)?.direction))continue;
    if(Array.isArray(list))inst._sliceTopTies[pn]=list.map(x=>({...x}));
  }
  inst._userContent=src._userContent;
  inst.clockGroups=src.clockGroups?JSON.parse(JSON.stringify(src.clockGroups)):null;
  inst.resetGroups=src.resetGroups?JSON.parse(JSON.stringify(src.resetGroups)):null;
  instances[inst.id]=inst;
  if(typeof assignToWrapper==='function')assignToWrapper(inst);
  inst.invalidateMeta?.();
  // Duplicate incoming connections (other modules' outputs → src's inputs → also connect to new instance)
  let copied=0;
  for(const c of [...connections]){
    if(c.srcInst===id&&c.dstInst!==id&&inst.getPort(c.srcPort)?.direction==='inout'&&instances[c.dstInst]?.getPort(c.dstPort)?.direction==='inout'){
      connections.push({...c,id:'c'+(connIdCounter++),srcInst:inst.id,netName:null});
      copied++;
    }else if(c.dstInst===id){
      const dpObj=inst.getPort(c.dstPort);
      if(dpObj?.direction==='interface'&&!/monitor/i.test(dpObj.ifModport||''))continue;
      // Direct push to avoid double snapshot; remap self-loop srcInst to new copy
      const newSrcInst=c.srcInst===id?inst.id:c.srcInst;
      const ex=connections.find(x=>x.srcInst===newSrcInst&&x.srcPort===c.srcPort&&x.dstInst===inst.id&&x.dstPort===c.dstPort&&(x.srcSlice??null)===(c.srcSlice??null)&&(x.dstSlice??null)===(c.dstSlice??null));
      if(!ex){
        connections.push({id:'c'+(connIdCounter++),srcInst:newSrcInst,srcPort:c.srcPort,dstInst:inst.id,dstPort:c.dstPort,warn:c.warn,srcSlice:c.srcSlice??null,dstSlice:c.dstSlice??null,netName:null,invert:!!c.invert});
        copied++;
      }
    }
  }
  refreshConnectionWarnings();
  renderAllInstances();if(typeof document!=='undefined'&&typeof selectInstance==='function')selectInstance(inst.id);
  toast(`Duplicated → ${inst.instanceName}${copied>0?`, ${copied} connection(s) copied`:''}`,'success');
  logMsg(`Duplicated ${src.instanceName} → ${inst.instanceName} + ${copied} connections`);
}
