// ============================================================
// SAVE / LOAD
// ============================================================
document.getElementById('btn-save-state').addEventListener('click',()=>{
  const st=captureState();
  delete st.userModules;
  delete st.pbeRules; // [D6] PBE rules stay strictly in-memory
  st.formatVersion=2;
  st.zoom=zoom;st.panX=panX;st.panY=panY;
  // [D8] Strip derived caches from module ports as well
  const cleanMods={};
  for(const [k,m] of Object.entries(parser.modules)){
    cleanMods[k]={...m,ports:(m.ports||[]).map(p=>{const c={...p};delete c._meta;delete c._diffPair;return c;})};
  }
  st.modules=JSON.parse(JSON.stringify(cleanMods));
  st.sourceFiles=JSON.parse(JSON.stringify(parser.sourceFiles));
  st.parserDefines=JSON.parse(JSON.stringify(parser.defines));
  st.configuration=JSON.parse(JSON.stringify({topName:confTopName,defines:confDefines,topParams:typeof confTopParams!=='undefined'?confTopParams:[]}));
  const b=new Blob([JSON.stringify(st,null,2)],{type:'application/json'});
  const u=URL.createObjectURL(b);const a=document.createElement('a');
  a.href=u;a.download='soc_workspace.json';a.click();URL.revokeObjectURL(u);
  toast('Workspace saved','success');logMsg('Workspace saved to JSON');
});
document.getElementById('btn-load-state').addEventListener('click',()=>document.getElementById('load-state-input').click());
document.getElementById('load-state-input').addEventListener('change',e=>{
  const f=e.target.files[0];if(!f)return;const r=new FileReader();
  r.onload=()=>{
    try{
      const s=JSON.parse(r.result);
      parser.modules={};parser.sourceFiles={};parser.defines={};
      for(const [k,m] of Object.entries(s.modules||{}))parser.modules[k]=m;
      if(s.sourceFiles)Object.assign(parser.sourceFiles,s.sourceFiles);
      if(s.parserDefines)Object.assign(parser.defines,s.parserDefines);
      instancesLayer.querySelectorAll('.instance').forEach(d=>d.remove());
      instances={};connections=(s.connections||[]).map(c=>({...c}));
      wrappers=(s.wrappers||[]).map(w=>({id:w.id,name:w.name,
        instanceName:w.instanceName||('u_'+String(w.name||'wrapper').toLowerCase().replace(/[^a-z0-9_]/g,'_')),
        parent:w.parent||null,x:w.x,y:w.y,w:w.w,h:w.h,instances:new Set(w.instances||[]),
        collapsed:!!w.collapsed,portRenames:{...(w.portRenames||{})},params:JSON.parse(JSON.stringify(w.params||[]))}));
      wrapperIdCounter=s.wrapperIdCounter??(s.wrappers||[]).length;
      const restoreCounters={nextId:s.nextId||1,connIdCounter:s.connIdCounter||0,instHueCounter:s.instHueCounter||0};
      userModuleIdx=s.userModuleIdx||0;
      if(s.configuration?.topName)confTopName=s.configuration.topName;
      if(s.configuration?.defines!==undefined){confDefines=s.configuration.defines;parser.setDefines(confDefines);}
      if(typeof confTopParams!=='undefined')confTopParams=Array.isArray(s.configuration?.topParams)?JSON.parse(JSON.stringify(s.configuration.topParams)):[];
      zoom=s.zoom||1;panX=s.panX||0;panY=s.panY||0;
      selectedId=null;selectedWrapper=null;multiSelected.clear();selectedConnId=null;
      undoStack=[];redoStack=[];updateUndoButtons();
      clearAllWaypoints();
      for(const [id,d] of Object.entries(s.instances||{})){
        const md=parser.modules[d.moduleKey];if(!md)continue;
        const inst=new Instance(md,d.x,d.y);
        Object.assign(inst,{id:d.id,moduleKey:d.moduleKey,moduleName:d.moduleName||md.name,
          instanceName:d.instanceName,params:d.params||{},portGroups:d.portGroups||[],
          clocks:d.clocks||[],resets:d.resets||[],clockGroups:d.clockGroups||null,
          resetGroups:d.resetGroups||null,ungroupedPorts:d.ungroupedPorts||[],
          _ties:d._ties||{},_tiesKind:d._tiesKind||{},_exposeTop:{...(d._exposeTop||{})},_userContent:d._userContent,
          _tieTopPat:d._tieTopPat,_tieTopPatOut:d._tieTopPatOut,
          _tieRegex:d._tieRegex,_tieRegexOut:d._tieRegexOut,
          _clkOpen:d._clkOpen,_rstOpen:d._rstOpen,_clkCollapsed:d._clkCollapsed,_rstCollapsed:d._rstCollapsed});
        if(d.hue!=null)inst.hue=d.hue;
        if(Array.isArray(d.ports))inst.ports=JSON.parse(JSON.stringify(d.ports));
        inst.invalidateMeta?.(); // [v3 #9] Rebuild PortMeta & diff-pair protection after load
        instances[id]=inst;
      }
      if(typeof corpus!=='undefined'&&corpus)corpus.rebuild(parser.modules);
      if(typeof matcher!=='undefined'&&matcher)matcher.restoreRules(null);
      nextId=restoreCounters.nextId;connIdCounter=restoreCounters.connIdCounter;instHueCounter=restoreCounters.instHueCounter;
      rebuildWrapperHierarchy();
      refreshConnectionWarnings();
      applyTransform();refreshModuleList();updateBottomSource();
      renderAllInstances();renderAllConnectionsRaf();updateProps();
      toast('Workspace loaded','success');logMsg('Workspace loaded from JSON');
    }catch(err){toast('Failed: '+err.message,'error');}
  };r.readAsText(f);e.target.value='';
});
