// ============================================================
// SAVE / LOAD & LOCAL AUTOSAVE DRAFT (v3.1)
// ============================================================
const _AUTOSAVE_KEY='mica_autosave_v1';
let _autoSaveTimer=null;
function _buildWorkspacePayload(includeSourceFiles=true){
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
  st.sourceFiles=includeSourceFiles?JSON.parse(JSON.stringify(parser.sourceFiles)):{};
  st.parserDefines=JSON.parse(JSON.stringify(parser.defines));
  st.parserPackages=JSON.parse(JSON.stringify(parser.packages||{}));
  st.configuration=JSON.parse(JSON.stringify({topName:confTopName,defines:confDefines,topParams:typeof confTopParams!=='undefined'?confTopParams:[]}));
  return st;
}
function _scheduleAutoSave(){
  clearTimeout(_autoSaveTimer);
  _autoSaveTimer=setTimeout(()=>{
    try{
      if(Object.keys(instances).length===0){
        localStorage.removeItem(_AUTOSAVE_KEY);
        return;
      }
      let json=JSON.stringify(_buildWorkspacePayload(true));
      if(json.length>4*1024*1024)json=JSON.stringify(_buildWorkspacePayload(false));
      if(json.length<=4.5*1024*1024)localStorage.setItem(_AUTOSAVE_KEY,json);
    }catch(_){}
  },2000);
}
function loadWorkspaceFromObject(s){
  parser.modules={};parser.sourceFiles={};parser.defines={};parser.packages={};
  for(const [k,m] of Object.entries(s.modules||{}))parser.modules[k]=m;
  if(s.sourceFiles)Object.assign(parser.sourceFiles,s.sourceFiles);
  if(s.parserDefines)Object.assign(parser.defines,s.parserDefines);
  if(s.parserPackages){
    Object.assign(parser.packages,s.parserPackages);
  }else if(s.sourceFiles&&typeof parser._parsePackages==='function'){
    for(const code of Object.values(s.sourceFiles)){
      parser._parsePackages(parser._stripCommentsPreserve(parser._preprocess(code||'')));
    }
  }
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
      _ties:d._ties||{},_tiesKind:d._tiesKind||{},_exposeTop:{...(d._exposeTop||{})},
      _dstDefaultFill:{...(d._dstDefaultFill||{})},
      _constSlices:JSON.parse(JSON.stringify(d._constSlices||{})),
      _userContent:d._userContent,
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
  _isDirty=false;
}
function loadWorkspaceFromFile(f){
  if(!f)return;
  const r=new FileReader();
  r.onload=()=>{
    try{
      loadWorkspaceFromObject(JSON.parse(r.result));
      toast('Workspace loaded','success');logMsg('Workspace loaded from JSON');
    }catch(err){toast('Failed: '+err.message,'error');}
  };
  r.readAsText(f);
}
function _checkAutoSaveRestore(){
  try{
    const raw=localStorage.getItem(_AUTOSAVE_KEY);
    if(!raw)return;
    const saved=JSON.parse(raw);
    const cnt=Object.keys(saved?.instances||{}).length;
    if(!cnt)return;
    if(typeof showModal==='function'){
      const body=`<p style="font-size:12px;margin:0 0 8px">Found an unsaved local session draft with <b>${cnt}</b> instance(s) and <b>${(saved.connections||[]).length}</b> connection(s).</p><p style="font-size:11px;color:#888;margin:0">Restore previous unsaved session?</p>`;
      const actions=`<button class="mica-btn" onclick="try{localStorage.removeItem('${_AUTOSAVE_KEY}');}catch(_){}this.closest('.modal-overlay').remove()">Discard</button>
        <button class="mica-btn accent" id="btn-restore-autosave">Restore</button>`;
      showModal('💾 Restore previous unsaved session?',body,actions);
      document.getElementById('btn-restore-autosave')?.addEventListener('click',function(){
        this.closest('.modal-overlay')?.remove();
        try{loadWorkspaceFromObject(saved);toast('Previous session restored','success');logMsg('Restored autosave draft');}
        catch(err){toast('Restore failed: '+err.message,'error');}
      });
    }
  }catch(_){}
}
window.addEventListener('beforeunload',e=>{
  if(typeof _isDirty!=='undefined'&&_isDirty&&Object.keys(instances).length>0){
    e.preventDefault();
    e.returnValue='';
  }
});
document.getElementById('btn-save-state').addEventListener('click',()=>{
  const st=_buildWorkspacePayload(true);
  const b=new Blob([JSON.stringify(st,null,2)],{type:'application/json'});
  const u=URL.createObjectURL(b);const a=document.createElement('a');
  a.href=u;a.download='soc_workspace.json';a.click();URL.revokeObjectURL(u);
  _isDirty=false;
  try{localStorage.removeItem(_AUTOSAVE_KEY);}catch(_){}
  toast('Workspace saved','success');logMsg('Workspace saved to JSON');
});
document.getElementById('btn-load-state').addEventListener('click',()=>document.getElementById('load-state-input').click());
document.getElementById('load-state-input').addEventListener('change',e=>{
  const f=e.target.files[0];if(!f)return;
  loadWorkspaceFromFile(f);
  e.target.value='';
});
