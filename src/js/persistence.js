// ============================================================
// SAVE / LOAD & LOCAL AUTOSAVE DRAFT (v3.1)
// ============================================================
const _AUTOSAVE_KEY='mica_autosave_v1';
let _autoSaveTimer=null;
function _computePortSignature(ports){
  const normW=s=>String(s||'').replace(/\s+/g,'');
  const normT=t=>String(t||'').replace(/\b(?:wire|reg|logic|tri|wand|wor|supply0|supply1|signed|unsigned|var)\b/gi,' ').replace(/\s+/g,' ').trim();
  return (ports||[]).map(p=>`${p.name}:${p.direction}:${normW(p.width)}:${(p.dimensions||[]).map(normW).join(',')}:${normT(p.type)}:${p.ifType||''}:${p.ifModport||''}`).sort().join('|');
}
function _collectWrapMeta(){
  const portsMap=new Map();
  const pinMap={};
  const groupBuckets=new Map();
  const topParamList=typeof confTopParams!=='undefined'&&Array.isArray(confTopParams)?confTopParams:[];
  const exposedSet=new Set(topParamList.map(p=>p.name));
  for(const [id,inst] of Object.entries(instances||{})){
    const ep=inst.getEvalParams?inst.getEvalParams():{};
    for(const p of (inst.ports||[])){
      const tie=inst._ties?.[p.name]||'';
      const expTop=inst._exposeTop?.[p.name]||'';
      const topTargets=[];
      if(tie.startsWith('top:'))topTargets.push({tn:tie.slice(4),dir:p.direction,slice:null});
      if(expTop)topTargets.push({tn:expTop,dir:'output',slice:null});
      for(const st of (inst._sliceTopTies?.[p.name]||[])){
        if(st?.topName)topTargets.push({tn:st.topName,dir:p.direction,slice:st.slice||null});
      }
      for(const {tn,dir,slice} of topTargets){
        if(!tn)continue;
        if(!pinMap[tn])pinMap[tn]=[];
        const ref=`${inst.instanceName}.${p.name}${slice||''}`;
        if(!pinMap[tn].includes(ref))pinMap[tn].push(ref);
        if(!portsMap.has(tn)){
          const lp=typeof _localParamsOf==='function'?_localParamsOf(inst):null;
          const rp=typeof resolvePortForExport==='function'?resolvePortForExport(p,ep,exposedSet,inst.params,lp):p;
          const sh=(slice&&typeof _slicePortShape==='function')?_slicePortShape(rp,slice,ep):rp;
          portsMap.set(tn,{name:tn,direction:dir,width:sh.width||'',dimensions:[...(sh.dimensions||[])],type:rp.type||'',ifType:rp.ifType||'',ifModport:rp.ifModport||'',isClk:!!p.isClk,isRst:!!p.isRst});
        }
        const grp=(inst.portGroups||[]).find(g=>g.portNames.includes(p.name)&&(!slice||!g.slotMeta||g.slotMeta.portSlices?.[p.name]===slice));
        if(grp){
          const gk=inst.id+'::'+grp.name;
          if(!groupBuckets.has(gk))groupBuckets.set(gk,{name:grp.name,instName:inst.instanceName,protocol:grp.protocol||'',role:grp.role||'',portNames:[]});
          const gb=groupBuckets.get(gk);
          if(!gb.portNames.includes(tn))gb.portNames.push(tn);
        }
      }
    }
  }
  const ports=[...portsMap.values()].sort((a,b)=>a.name.localeCompare(b.name));
  // [micanew P1 #15] Deduplicate group names across multiple child instances
  const usedGrpNames=new Set();
  const portGroups=[...groupBuckets.values()].filter(g=>g.portNames.length>=2).map(g=>{
    let nm=g.name;
    if(usedGrpNames.has(nm))nm=`${g.instName}_${g.name}`;
    let k=1;
    while(usedGrpNames.has(nm)){nm=`${g.instName}_${g.name}_${++k}`;}
    usedGrpNames.add(nm);
    return {name:nm,protocol:g.protocol,role:g.role,portNames:g.portNames};
  });
  const params=topParamList.map(p=>({name:p.name,default:p.default??p.value??'1',value:p.default??p.value??'1'}));
  const imports=[];
  for(const inst of Object.values(instances||{})){
    const md=typeof parser!=='undefined'?parser.getModule?.(inst.moduleKey):null;
    for(const imp of (md?.imports||[]))if(!imports.includes(imp))imports.push(imp);
  }
  imports.sort();
  return {
    moduleName:typeof confTopName!=='undefined'?confTopName:'soc_top',
    params,
    ports,
    portGroups,
    imports,
    pinMap,
    portSignature:_computePortSignature(ports)
  };
}
function _stripNestedWrapSources(modObj){
  if(!modObj||!modObj.wrapData)return modObj;
  const copy={...modObj,wrapData:{...modObj.wrapData,sourceFiles:{}}};
  if(copy.wrapData.modules){
    const nm={};
    for(const [k,m] of Object.entries(copy.wrapData.modules))nm[k]=_stripNestedWrapSources(m);
    copy.wrapData.modules=nm;
  }
  return copy;
}
function _stripPortLight(p){
  const out={name:p.name,direction:p.direction,width:p.width||'',dimensions:[...(p.dimensions||[])]};
  if(p.type)out.type=p.type;
  if(p.ifType)out.ifType=p.ifType;
  if(p.ifModport)out.ifModport=p.ifModport;
  if(p.ifSigs)out.ifSigs=p.ifSigs;
  if(p.isClk)out.isClk=true;
  if(p.isRst)out.isRst=true;
  if(p.declIndex!=null)out.declIndex=p.declIndex;
  if(p.bodyPolarity)out.bodyPolarity=p.bodyPolarity;
  if(p.pragmaBus)out.pragmaBus=p.pragmaBus;
  return out;
}
function _buildWorkspacePayload(includeSourceFiles=true){
  const st=captureState();
  delete st.userModules;
  delete st.pbeRules; // [D6] PBE rules stay strictly in-memory
  st.formatVersion=2;
  st.zoom=zoom;st.panX=panX;st.panY=panY;
  // [D8 + v3.7.1 P2-10] Strip derived caches; in lightweight mode drop uninstantiated modules & bulky fields
  const cleanMods={};
  if(includeSourceFiles){
    for(const [k,m] of Object.entries(parser.modules)){
      cleanMods[k]={...m,ports:(m.ports||[]).map(p=>{const c={...p};delete c._meta;delete c._diffPair;return c;})};
    }
  }else{
    const usedModKeys=new Set();
    const usedIfNames=new Set();
    for(const inst of Object.values(instances||{})){
      if(inst?.moduleKey)usedModKeys.add(inst.moduleKey);
      for(const p of (inst?.ports||[])){if(p.ifType)usedIfNames.add(p.ifType);}
    }
    for(const [k,m] of Object.entries(parser.modules)){
      if(!m)continue;
      const isUser=k.startsWith('__user__::');
      const isNeeded=isUser||usedModKeys.has(k)||(m.isInterface&&usedIfNames.has(m.name));
      if(!isNeeded)continue;
      if(isUser){
        cleanMods[k]={...m,ports:(m.ports||[]).map(p=>{const c={...p};delete c._meta;delete c._diffPair;return c;})};
      }else{
        const stub={
          name:m.name,
          filename:m.filename,
          key:m.key,
          params:m.params||[],
          ports:(m.ports||[]).map(_stripPortLight),
          imports:m.imports||[],
        };
        if(m.isInterface)stub.isInterface=true;
        if(m.modports)stub.modports=m.modports;
        if(m.ifSignals)stub.ifSignals=m.ifSignals;
        if(m.isWrap)stub.isWrap=true;
        if(m.wrapMeta)stub.wrapMeta=m.wrapMeta;
        if(m.wrapFilename)stub.wrapFilename=m.wrapFilename;
        if(m.wrapData)stub.wrapData=_stripNestedWrapSources({wrapData:m.wrapData}).wrapData;
        if(m.layoutStyle)stub.layoutStyle=m.layoutStyle;
        if(m._savedGroupTemplate)stub._savedGroupTemplate=m._savedGroupTemplate;
        if(Array.isArray(m.subModules)&&m.subModules.length)stub.subModules=[...m.subModules];
        cleanMods[k]=stub;
      }
    }
    // Drop duplicate per-instance ports on non-user instances (reconstructed from compact module stub on load)
    for(const [id,idata] of Object.entries(st.instances||{})){
      if(idata&&!String(idata.moduleKey||'').startsWith('__user__::')){
        delete idata.ports;
      }
    }
  }
  st.modules=JSON.parse(JSON.stringify(cleanMods));
  st.sourceFiles=includeSourceFiles?JSON.parse(JSON.stringify(parser.sourceFiles)):{};
  if(!includeSourceFiles){
    st.sourceFileRefs=Object.keys(parser.sourceFiles||{}).filter(f=>f&&f!=='__user__');
  }
  st.parserDefines=JSON.parse(JSON.stringify(parser.defines));
  st.parserPackages=JSON.parse(JSON.stringify(parser.packages||{}));
  st.parserStructs=JSON.parse(JSON.stringify(parser.structs||{}));
  st.missingIncludes=[...(parser.missingIncludes||[])];
  st.parseWarnings=JSON.parse(JSON.stringify(parser.parseWarnings||[]));
  st.fileIncludes=JSON.parse(JSON.stringify(parser.fileIncludes||{}));
  st.configuration=JSON.parse(JSON.stringify({
    topName:confTopName,
    defines:confDefines,
    topParams:typeof confTopParams!=='undefined'?confTopParams:[],
    unconnInput:typeof confUnconnInput!=='undefined'?confUnconnInput:'empty',
    exportPortOrder:typeof confExportPortOrder!=='undefined'?confExportPortOrder:'decl',
    customProto:typeof confCustomProto!=='undefined'?confCustomProto:'',
  }));
  st.wrapMeta=_collectWrapMeta();
  return st;
}
function _scheduleAutoSave(){
  if(typeof localStorage==='undefined')return;
  if(typeof isReadOnlyView==='function'&&isReadOnlyView())return;
  clearTimeout(_autoSaveTimer);
  _autoSaveTimer=setTimeout(()=>{
    try{
      if(Object.keys(instances).length===0){
        localStorage.removeItem(_AUTOSAVE_KEY);
        return;
      }
      let srcBytes=0;
      for(const v of Object.values(parser.sourceFiles||{}))srcBytes+=String(v||'').length;
      let json=JSON.stringify(_buildWorkspacePayload(srcBytes<=3*1024*1024));
      if(srcBytes<=3*1024*1024&&json.length>4*1024*1024)json=JSON.stringify(_buildWorkspacePayload(false));
      if(json.length<=4.5*1024*1024)localStorage.setItem(_AUTOSAVE_KEY,json);
    }catch(_){}
  },2000);
}
function loadWorkspaceFromObject(s){
  parser.modules={};parser.sourceFiles={};parser.defines={};parser.packages={};parser.structs={};parser.missingIncludes=[];parser.parseWarnings=[];parser.fileIncludes={};
  if(s.configuration?.topName)confTopName=s.configuration.topName;
  if(s.configuration?.defines!==undefined){confDefines=s.configuration.defines;parser.setDefines(confDefines);}
  if(typeof confTopParams!=='undefined')confTopParams=Array.isArray(s.configuration?.topParams)?JSON.parse(JSON.stringify(s.configuration.topParams)):[];
  if(typeof confUnconnInput!=='undefined'&&s.configuration?.unconnInput)confUnconnInput=s.configuration.unconnInput;
  if(typeof confExportPortOrder!=='undefined'&&s.configuration?.exportPortOrder)confExportPortOrder=s.configuration.exportPortOrder;
  const savedCustomProto=s.configuration?.customProto!==undefined?s.configuration.customProto:s.confCustomProto;
  if(typeof savedCustomProto==='string'&&typeof confCustomProto!=='undefined'){
    confCustomProto=savedCustomProto;
    if(typeof grouper!=='undefined'&&typeof grouper.addCustomProtocols==='function')grouper.addCustomProtocols(confCustomProto);
  }
  for(const [k,m] of Object.entries(s.modules||{}))parser.modules[k]=m;
  if(s.sourceFiles)Object.assign(parser.sourceFiles,s.sourceFiles);
  if(s.parserDefines)Object.assign(parser.defines,s.parserDefines);
  [typeof instancesLayer!=='undefined'?instancesLayer:null,typeof selectedOverlay!=='undefined'?selectedOverlay:null].forEach(l=>l?.querySelectorAll('.instance').forEach(d=>d.remove()));
  instances={};connections=(s.connections||[]).map(c=>({...c}));
  const hasRecoveredLightSrc=Array.isArray(s.sourceFileRefs)&&s.sourceFileRefs.length>0&&Object.keys(parser.sourceFiles).some(fn=>!/\.json$/i.test(fn)&&!!parser.sourceFiles[fn]);
  if(hasRecoveredLightSrc){
    if(s.parserPackages)Object.assign(parser.packages,JSON.parse(JSON.stringify(s.parserPackages)));
    if(s.parserStructs)Object.assign(parser.structs,JSON.parse(JSON.stringify(s.parserStructs)));
    const stubSnapshot={...parser.modules};
    const orderedSrc=Object.entries(parser.sourceFiles).filter(([fn,txt])=>!/\.json$/i.test(fn)&&typeof txt==='string'&&txt.length>0);
    if(typeof _micaFileOrder==='function')orderedSrc.sort((a,b)=>_micaFileOrder(a[0],a[1])-_micaFileOrder(b[0],b[1]));
    const prevReloadOpts=parser._reloadOpts;
    parser._reloadOpts={silent:true};
    try{
      for(const [fn,code] of orderedSrc)parser.parseFile(fn,code);
    }finally{
      parser._reloadOpts=prevReloadOpts||null;
    }
    for(const [k,stub] of Object.entries(stubSnapshot)){
      if(!stub)continue;
      if(!parser.modules[k]){
        parser.modules[k]=stub;
      }else{
        if(stub._savedGroupTemplate&&!parser.modules[k]._savedGroupTemplate)parser.modules[k]._savedGroupTemplate=stub._savedGroupTemplate;
        if(stub.wrapData&&!parser.modules[k].wrapData){
          parser.modules[k].wrapData=stub.wrapData;
          parser.modules[k].wrapMeta=stub.wrapMeta;
          parser.modules[k].wrapFilename=stub.wrapFilename;
        }
      }
    }
  }else{
    if(s.parserPackages){
      Object.assign(parser.packages,s.parserPackages);
    }else if(s.sourceFiles&&typeof parser._parsePackages==='function'){
      for(const code of Object.values(s.sourceFiles)){
        parser._parsePackages(parser._stripCommentsPreserve(parser._preprocess(code||'')));
      }
    }
    if(s.parserStructs){
      Object.assign(parser.structs,JSON.parse(JSON.stringify(s.parserStructs)));
    }else if(s.sourceFiles&&typeof parser._parseStructs==='function'){
      for(const [fn,code] of Object.entries(s.sourceFiles)){
        if(/\.json$/i.test(fn))continue;
        const clean=parser._stripCommentsPreserve(parser._preprocess(code||''));
        const noPkg=clean.replace(/(?<!end)\bpackage\s+(?:automatic\s+|static\s+)?\w+\s*;[\s\S]*?endpackage\b/g,x=>parser._blankPreserve(x));
        parser._parseStructs(noPkg,null,{});
      }
    }
    if(Array.isArray(s.missingIncludes))parser.missingIncludes=[...s.missingIncludes];
    if(Array.isArray(s.parseWarnings))parser.parseWarnings=JSON.parse(JSON.stringify(s.parseWarnings));
    if(s.fileIncludes&&typeof s.fileIncludes==='object')parser.fileIncludes=JSON.parse(JSON.stringify(s.fileIncludes));
  }
  wrappers=(s.wrappers||[]).map(w=>({id:w.id,name:w.name,
    instanceName:w.instanceName||('u_'+String(w.name||'wrapper').toLowerCase().replace(/[^a-z0-9_]/g,'_')),
    parent:w.parent||null,x:w.x,y:w.y,w:w.w,h:w.h,instances:new Set(w.instances||[]),
    collapsed:!!w.collapsed,portRenames:{...(w.portRenames||{})},params:JSON.parse(JSON.stringify(w.params||[]))}));
  wrapperIdCounter=s.wrapperIdCounter??(s.wrappers||[]).length;
  const restoreCounters={nextId:s.nextId||1,connIdCounter:s.connIdCounter||0,instHueCounter:s.instHueCounter||0};
  userModuleIdx=s.userModuleIdx||0;
  zoom=s.zoom||1;panX=s.panX||0;panY=s.panY||0;
  selectedId=null;selectedWrapper=null;multiSelected.clear();selectedConnId=null;
  undoStack=[];redoStack=[];updateUndoButtons();
  if(typeof clearAllWaypoints==='function')clearAllWaypoints();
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
      _sliceTopTies:JSON.parse(JSON.stringify(d._sliceTopTies||{})),
      _portOverrides:JSON.parse(JSON.stringify(d._portOverrides||{})),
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
  if(typeof applyTransform==='function')applyTransform();refreshModuleList();updateBottomSource();
  renderAllInstances();renderAllConnectionsRaf();updateProps();
  if(Object.keys(s.sourceFiles||{}).length===0&&Array.isArray(s.sourceFileRefs)&&s.sourceFileRefs.length>0){
    const msg=`Loaded lightweight workspace (${s.sourceFileRefs.length} external RTL ref(s))`;
    if(typeof logMsg==='function')logMsg(msg);
    if(typeof toast==='function')toast(msg,'info',3500);
  }
  _isDirty=false;
}
function loadWorkspaceFromFile(f){
  if(!f)return;
  const r=new FileReader();
  r.onload=()=>{
    try{
      if(typeof _viewStack!=='undefined')_viewStack=[];
      if(typeof _renderDrillBreadcrumb==='function')_renderDrillBreadcrumb();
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
if(typeof window!=='undefined'){
window.addEventListener('beforeunload',e=>{
  if(typeof _isDirty!=='undefined'&&_isDirty&&Object.keys(instances).length>0){
    e.preventDefault();
    e.returnValue='';
  }
});
}
if(typeof document!=='undefined'){
document.getElementById('btn-save-state')?.addEventListener('click',()=>{
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  const st=_buildWorkspacePayload(true);
  const b=new Blob([JSON.stringify(st,null,2)],{type:'application/json'});
  const u=URL.createObjectURL(b);const a=document.createElement('a');
  a.href=u;a.download='soc_workspace.json';a.click();URL.revokeObjectURL(u);
  _isDirty=false;
  try{localStorage.removeItem(_AUTOSAVE_KEY);}catch(_){}
  toast('Workspace saved','success');logMsg('Workspace saved to JSON');
});
document.getElementById('btn-load-state')?.addEventListener('click',()=>document.getElementById('load-state-input')?.click());
document.getElementById('load-state-input')?.addEventListener('change',e=>{
  const f=e.target.files[0];if(!f)return;
  loadWorkspaceFromFile(f);
  e.target.value='';
});
}
