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
function _collectWrapPortGroups(instIdSet,pinMap){
  const groupBuckets=new Map();
  const revPinMap=new Map(); // "instName.port[::slice]" -> topNames[]
  for(const [topNm,refs] of Object.entries(pinMap||{})){
    for(const r of (refs||[])){
      if(!revPinMap.has(r))revPinMap.set(r,[]);
      revPinMap.get(r).push(topNm);
    }
  }
  for(const iid of instIdSet){
    const inst=instances[iid];if(!inst)continue;
    for(const grp of (inst.portGroups||[])){
      const portNames=[];
      for(const pn of (grp.portNames||[])){
        const sl=grp.slotMeta?.portSlices?.[pn]||null;
        const refs=[`${inst.instanceName}.${pn}${sl||''}`];
        if(sl)refs.push(`${inst.instanceName}.${pn}`);
        for(const ref of refs){
          for(const tn of (revPinMap.get(ref)||[])){
            // pinMap already uses the final boundary names, including renames.
            if(!portNames.includes(tn))portNames.push(tn);
          }
        }
      }
      if(portNames.length>=2){
        groupBuckets.set(inst.id+'::'+grp.name,{name:grp.name,instName:inst.instanceName,protocol:grp.protocol||'',role:grp.role||'',portNames});
      }
    }
  }
  const usedGrpNames=new Set();
  return [...groupBuckets.values()].map(g=>{
    let nm=g.name;
    if(usedGrpNames.has(nm))nm=`${g.instName}_${g.name}`;
    let k=1;
    while(usedGrpNames.has(nm)){nm=`${g.instName}_${g.name}_${++k}`;}
    usedGrpNames.add(nm);
    return {name:nm,protocol:g.protocol,role:g.role,portNames:g.portNames};
  });
}
function _collectWrapMeta(){
  const portsMap=new Map();
  const pinMap=Object.create(null);
  const topParamList=typeof confTopParams!=='undefined'&&Array.isArray(confTopParams)?confTopParams:[];
  const exposedSet=new Set(topParamList.map(p=>p.name));
  const instIds=Object.keys(instances||{});
  for(const id of instIds){
    const inst=instances[id];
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
          portsMap.set(tn,{name:tn,direction:dir,width:sh.width||'',dimensions:[...(sh.dimensions||[])],type:slice&&typeof _sliceExportType==='function'?_sliceExportType(rp,slice):(rp.type||''),ifType:rp.ifType||'',ifModport:rp.ifModport||'',isClk:!!p.isClk,isRst:!!p.isRst});
        }
      }
    }
  }
  const ports=[...portsMap.values()].sort((a,b)=>a.name.localeCompare(b.name));
  const portGroups=_collectWrapPortGroups(instIds,pinMap);
  const params=topParamList.map(p=>({name:p.name,default:p.default??p.value??'1',value:p.default??p.value??'1'}));
  const imports=[];
  for(const inst of Object.values(instances||{})){
    const md=typeof parser!=='undefined'?parser.getModule?.(inst.moduleKey):null;
    for(const imp of [...(md?.unitImports||[]),...(md?.imports||[])])if(!imports.includes(imp))imports.push(imp);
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
    const byName=new Map(Object.values(parser.modules).filter(Boolean).map(m=>[m.name,m]));
    for(const key of usedModKeys){
      const mod=parser.modules[key];
      for(const name of [...(mod?.subModules||[]),...(mod?.ports||[]).map(p=>p.ifType)]){
        if(name&&byName.has(name))usedModKeys.add(byName.get(name).key);
      }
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
          unitImports:m.unitImports||[],packageRefs:m.packageRefs,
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
        if(m._savedGroupTemplates)stub._savedGroupTemplates=m._savedGroupTemplates;
        if(Array.isArray(m.subModules)&&m.subModules.length)stub.subModules=[...m.subModules];
        cleanMods[k]=stub;
      }
    }
    // Drop duplicate per-instance ports on non-user instances (reconstructed from compact module stub on load)
    for(const idata of Object.values(st.instances||{})){
      if(idata&&!String(idata.moduleKey||'').startsWith('__user__::')){
        delete idata.ports;
      }
    }
  }
  st.modules=JSON.parse(JSON.stringify(cleanMods));
  const unresolved={};
  for(const d of Object.values(st.instances)){
    const md=parser.unresolvedModules?.[d.moduleKey];
    if(md)unresolved[d.moduleKey]=md;
  }
  if(Object.keys(unresolved).length)st.unresolvedModules=JSON.parse(JSON.stringify(unresolved));
  st.sourceFiles=includeSourceFiles?JSON.parse(JSON.stringify(parser.sourceFiles)):{};
  if(!includeSourceFiles){
    st.sourceFileRefs=Object.keys(parser.sourceFiles||{}).filter(f=>f&&f!=='__user__');
  }
  if(parser.externalRefs?.length){
    st.sourceFileRefs=[...new Set([...(st.sourceFileRefs||[]),...parser.externalRefs.filter(f=>!Object.hasOwn(st.sourceFiles,f))])];
  }
  if(st.sourceFileRefs?.length&&typeof _genFilelist==='function'){
    st.externalPackageFiles=_genFilelist(null,{filelistMode:'standalone',collectPackageFiles:true});
  }
  st.parserDefines=JSON.parse(JSON.stringify(parser.defines));
  st.parserPackages=JSON.parse(JSON.stringify(parser.packages||{}));
  st.parserStructs=JSON.parse(JSON.stringify(parser.structs||{}));
  st.parserUnitParams=JSON.parse(JSON.stringify(parser.unitParams||{}));
  st.parserFileUnitParams=JSON.parse(JSON.stringify(parser.fileUnitParams||{}));
  st.parserFileUnitImports=JSON.parse(JSON.stringify(parser.fileUnitImports||{}));
  st.parserUnitParamFiles=JSON.parse(JSON.stringify(parser._unitParamFiles||{}));
  st.fileMissingIncludes=JSON.parse(JSON.stringify(parser.fileMissingIncludes||{}));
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
let _autoSaveEpoch=0;
function _cancelAutoSave(discard=false){
  ++_autoSaveEpoch;
  clearTimeout(_autoSaveTimer);
  _autoSaveTimer=null;
  if(discard)try{localStorage.removeItem(_AUTOSAVE_KEY);}catch{}
}
function _flushAutoSave(){
  if(_autoSaveTimer===null)return;
  _cancelAutoSave();
  if(!isReadOnlyView())_writeAutoSave();
}
function _scheduleAutoSave(){
  if(typeof localStorage==='undefined')return;
  if(typeof isReadOnlyView==='function'&&isReadOnlyView())return;
  _cancelAutoSave();
  const epoch=_autoSaveEpoch;
  _autoSaveTimer=setTimeout(()=>{
    if(epoch!==_autoSaveEpoch)return;
    _autoSaveTimer=null;
    if(!isReadOnlyView())_writeAutoSave();
  },2000);
}
function _writeAutoSave(){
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
    }catch{}
}
function _checkWorkspace(s){
  const record=v=>v&&typeof v==='object'&&!Array.isArray(v);
  if(!record(s)||!record(s.instances)||!record(s.modules))throw new Error('Expected workspace instances and modules');
  if(s.formatVersion!=null&&![1,2].includes(Number(s.formatVersion)))throw new Error('Unsupported workspace version');
  for(const key of ['connections','wrappers','sourceFileRefs']){
    if(s[key]!==undefined&&!Array.isArray(s[key]))throw new Error('Invalid workspace '+key);
  }
  for(const key of ['configuration','sourceFiles']){
    if(s[key]!==undefined&&!record(s[key]))throw new Error('Invalid workspace '+key);
  }
  const checkParams=(name,list)=>{
    if(list===undefined)return;
    if(!Array.isArray(list)||new Set(list.map(p=>p.name)).size!==list.length)throw new Error('Invalid or duplicate parameters in '+name);
  };
  checkParams('top',s.configuration?.topParams);
  if(s.unresolvedModules!==undefined&&!record(s.unresolvedModules))throw new Error('Invalid unresolved module list');
  for(const [key,m] of Object.entries(s.unresolvedModules||{})){
    if(!m||m.key!==key||!m.name||!Array.isArray(m.ports)||!Array.isArray(m.params)||Object.hasOwn(s.modules,key))throw new Error('Invalid unresolved module '+key);
  }
  for(const [key,m] of Object.entries(s.modules)){
    if(!record(m)||!Array.isArray(m.ports)||!m.name)throw new Error('Invalid workspace module '+key);
    m.key??=key;m.params??=[];
    if(m.key!==key||!Array.isArray(m.params))throw new Error('Invalid module metadata '+key);
    if(key.startsWith('__user__::'))checkParams(key,m.params);
  }
  for(const [id,d] of Object.entries(s.instances)){
    if(!record(d)||typeof d.moduleKey!=='string'||(!Object.hasOwn(s.modules,d.moduleKey)&&!Object.hasOwn(s.unresolvedModules||{},d.moduleKey))||d.id!==id)throw new Error('Invalid instance or missing module for '+id);
    const m=s.modules[d.moduleKey]??s.unresolvedModules[d.moduleKey];
    if(d.moduleKey.startsWith('__user__::')&&m.userContent===undefined&&typeof d._userContent==='string')m.userContent=d._userContent;
  }
  const portSets=new Map(),connIds=new Set();
  for(const c of s.connections||[]){
    if(!c||!Object.hasOwn(s.instances,c.srcInst)||!Object.hasOwn(s.instances,c.dstInst))throw new Error('Unknown connection endpoint');
    if(c.id!=null&&c.id!==''){
      if(connIds.has(String(c.id)))throw new Error('Duplicate connection ID: '+c.id);
      connIds.add(String(c.id));
    }
    for(const [id,pn] of [[c.srcInst,c.srcPort],[c.dstInst,c.dstPort]]){
      const d=s.instances[id];
      const m=s.modules[d.moduleKey]??s.unresolvedModules[d.moduleKey];
      if(!portSets.has(id))portSets.set(id,new Set((d.ports||m.ports).map(p=>p.name)));
      if(!portSets.get(id).has(pn)&&!Object.hasOwn(m.modports||{},pn))throw new Error('Missing connection port: '+pn);
    }
  }
  const parents=new Map((s.wrappers||[]).map(w=>[w.id,w.parent]));

  for(const w of s.wrappers||[]){
    if(!w.id||parents.size!==s.wrappers.length||!Array.isArray(w.instances)||w.instances.some(id=>!Object.hasOwn(s.instances,id))||
      (w.parent&&!parents.has(w.parent)))throw new Error('Invalid wrapper '+w.id);
    const ancestors=new Set();
    for(let id=w.id;id;id=parents.get(id)){
      if(ancestors.has(id))throw new Error('Cyclic wrapper hierarchy');
      ancestors.add(id);
    }
    checkParams(w.name,w.params);
  }
}
function loadWorkspaceFromObject(input,opts={}){
  const s=JSON.parse(JSON.stringify(input));
  if(!opts.skipCheck)_checkWorkspace(s);
  const before=captureState({includeParser:true});
  const saved={zoom,panX,panY,undoStack,redoStack,_isDirty,_viewStack};
  const previousSelection=typeof selModKeys==='undefined'?null:selModKeys;
  try{
    if(opts.enterFrame)_viewStack=[..._viewStack,opts.enterFrame];
    if(opts.exitFrame)_viewStack=_viewStack.slice(0,-1);
    if(opts.fromFile)_viewStack=[];
    _installWorkspace(s,opts.exitFrame?saved._viewStack.at(-1):null);
    _renderDrillBreadcrumb();
    _cancelAutoSave(!!opts.fromFile);
  }catch(err){
    parser.clearBatch();
    ({zoom,panX,panY,undoStack,redoStack,_isDirty,_viewStack}=saved);
    if(previousSelection)selModKeys=previousSelection;
    _restoreSnapshot(before);
    if(typeof applyTransform==='function')applyTransform();
    updateUndoButtons();
    throw err;
  }
}
// Legacy workspaces can omit counters or save stale values after a merge.
function _nextWorkspaceId(saved,ids,prefix,min=0){
  const usable=n=>Number.isSafeInteger(n)&&n>=min&&n<Number.MAX_SAFE_INTEGER-1;
  let next=usable(saved)?saved:min;
  for(const id of ids){
    if(typeof id!=='string'||!id.startsWith(prefix))continue;
    const n=Number(id.slice(prefix.length));
    if(usable(n)&&n>=next)next=n+1;
  }
  return next;
}
function _installWorkspace(s,parentFrame=null){
  if(s.wrapMeta?.pinTransforms)_restoreBoundaryInputs(s,s.wrapMeta);
  parser.clearBatch();
  parser.unresolvedModules=s.unresolvedModules||{};
  parser.userDefines={};
  parser.fileMissingIncludes={};
  parser.externalPackageFiles={...s.externalPackageFiles};
  parser.externalRefs=(s.sourceFileRefs||[]).map(f=>typeof f==='string'?f:f.name).filter(fn=>fn&&!/\.json$/i.test(fn)&&!Object.hasOwn(s.sourceFiles||{},fn));
  parser.modules={};parser.sourceFiles={};parser.defines={};parser.packages={};parser.structs={};parser.unitParams={};parser.fileUnitParams={};parser.fileUnitImports={};parser.missingIncludes=[];parser.parseWarnings=[];parser.fileIncludes={};
  parser._unitParamFiles={};
  if(s.configuration?.topName)confTopName=s.configuration.topName;
  if(['lr','tb'].includes(s.confLayoutDir))confLayoutDir=s.confLayoutDir;
  if(['compact','normal','spacious'].includes(s.confLayoutDensity))confLayoutDensity=s.confLayoutDensity;
  confDefines=s.configuration?.defines??'';parser.setDefines(confDefines);
  if(typeof confTopParams!=='undefined')confTopParams=Array.isArray(s.configuration?.topParams)?JSON.parse(JSON.stringify(s.configuration.topParams)):[];
  if(typeof confUnconnInput!=='undefined')confUnconnInput=s.configuration?.unconnInput||'empty';
  if(typeof confExportPortOrder!=='undefined')confExportPortOrder=s.configuration?.exportPortOrder||'decl';
  const savedCustomProto=s.configuration?.customProto!==undefined?s.configuration.customProto:s.confCustomProto;
  if(typeof savedCustomProto==='string'&&typeof confCustomProto!=='undefined'){
    confCustomProto=savedCustomProto;
    if(typeof grouper!=='undefined'&&typeof grouper.addCustomProtocols==='function')grouper.addCustomProtocols(confCustomProto);
  }
  for(const [k,m] of Object.entries(s.modules||{}))parser.modules[k]=JSON.parse(JSON.stringify(m));
  if(s.sourceFiles)Object.assign(parser.sourceFiles,s.sourceFiles);
  if(s.parserDefines)Object.assign(parser.defines,s.parserDefines);
  [typeof instancesLayer!=='undefined'?instancesLayer:null,typeof selectedOverlay!=='undefined'?selectedOverlay:null].forEach(l=>l?.querySelectorAll('.instance').forEach(d=>d.remove()));
  instances={};connections=(s.connections||[]).map(c=>({...c}));
  const hasRecoveredLightSrc=Array.isArray(s.sourceFileRefs)&&s.sourceFileRefs.length>0&&Object.keys(parser.sourceFiles).some(fn=>!/\.json$/i.test(fn)&&typeof parser.sourceFiles[fn]==='string');
  if(s.parserUnitParams)Object.assign(parser.unitParams,JSON.parse(JSON.stringify(s.parserUnitParams)));
  if(s.parserFileUnitParams)Object.assign(parser.fileUnitParams,JSON.parse(JSON.stringify(s.parserFileUnitParams)));
  if(s.parserFileUnitImports)Object.assign(parser.fileUnitImports,JSON.parse(JSON.stringify(s.parserFileUnitImports)));
  if(s.parserUnitParamFiles)Object.assign(parser._unitParamFiles,JSON.parse(JSON.stringify(s.parserUnitParamFiles)));
  if(s.fileIncludes&&typeof s.fileIncludes==='object')parser.fileIncludes=JSON.parse(JSON.stringify(s.fileIncludes));
  if(hasRecoveredLightSrc){
    if(s.parserPackages)Object.assign(parser.packages,JSON.parse(JSON.stringify(s.parserPackages)));
    if(s.parserStructs)Object.assign(parser.structs,JSON.parse(JSON.stringify(s.parserStructs)));
    const stubSnapshot={...parser.modules};
    const restoredSrc=Object.entries(parser.sourceFiles).filter(([fn,txt])=>!/\.json$/i.test(fn)&&typeof txt==='string');
    const orderedSrc=_orderRtlEntries(restoredSrc);
    const restored=new Set(orderedSrc.map(([fn])=>fn));
    const prevReloadOpts=parser._reloadOpts;
    parser._reloadOpts={silent:true};
    try{
      for(const [fn,code] of orderedSrc)parser.parseFile(fn,code,{deferBackfill:true,deferRefresh:true});
      if(typeof parser.finishBatchParse==='function')parser.finishBatchParse({skipRefresh:true});
    }finally{
      parser._reloadOpts=prevReloadOpts||null;
    }
    for(const [k,stub] of Object.entries(stubSnapshot)){
      if(!stub)continue;
      if(!parser.modules[k]){
        if(restored.has(stub.filename)&&!stub.isWrap&&!k.startsWith('__user__::')){
          parser.unresolvedModules[k]=stub;
          parser.parseWarnings.push({file:stub.filename,module:stub.name,msg:'Module disappeared from restored source: '+stub.name});
        }else parser.modules[k]=stub;
      }else{
        if(stub._savedGroupTemplate&&!parser.modules[k]._savedGroupTemplate)parser.modules[k]._savedGroupTemplate=stub._savedGroupTemplate;
        if(stub._savedGroupTemplates&&!parser.modules[k]._savedGroupTemplates)parser.modules[k]._savedGroupTemplates=stub._savedGroupTemplates;
        if(stub.wrapData&&!parser.modules[k].wrapData){
          parser.modules[k].wrapData=stub.wrapData;
          parser.modules[k].wrapMeta=stub.wrapMeta;
          parser.modules[k].wrapFilename=stub.wrapFilename;
        }
      }
    }
  }else{
    if(s.sourceFiles&&Object.keys(s.sourceFiles).length&&(!s.parserUnitParams||!s.parserPackages||!s.parserStructs)){
      parser.rebuildGlobalMeta();
      // Retain metadata supplied by sources absent from partial workspaces.
      for(const [dst,saved] of [[parser.defines,s.parserDefines],[parser.packages,s.parserPackages],[parser.structs,s.parserStructs],[parser.unitParams,s.parserUnitParams]]){
        for(const [key,val] of Object.entries(saved||{}))if(!Object.hasOwn(dst,key))dst[key]=val;
      }
    }else{
      if(s.parserPackages)Object.assign(parser.packages,JSON.parse(JSON.stringify(s.parserPackages)));
      if(s.parserStructs)Object.assign(parser.structs,JSON.parse(JSON.stringify(s.parserStructs)));
    }
    parser.fileMissingIncludes=s.fileMissingIncludes||{};
    if(Array.isArray(s.missingIncludes))parser.missingIncludes=[...s.missingIncludes];
    if(Array.isArray(s.parseWarnings))parser.parseWarnings=JSON.parse(JSON.stringify(s.parseWarnings));
  }
  wrappers=(s.wrappers||[]).map(w=>({id:w.id,name:w.name,
    instanceName:w.instanceName||('u_'+String(w.name||'wrapper').toLowerCase().replace(/[^a-z0-9_]/g,'_')),
    parent:w.parent||null,x:w.x,y:w.y,w:w.w,h:w.h,instances:new Set(w.instances||[]),
    collapsed:!!w.collapsed,portRenames:{...(w.portRenames||{})},params:JSON.parse(JSON.stringify(w.params||[]))}));
  wrapperIdCounter=_nextWorkspaceId(s.wrapperIdCounter,wrappers.map(w=>w.id),'wrap_');
  const restoreCounters={
    nextId:_nextWorkspaceId(s.nextId,Object.keys(s.instances),'inst_',1),
    connIdCounter:_nextWorkspaceId(s.connIdCounter,connections.map(c=>c.id),'c'),
    instHueCounter:s.instHueCounter||0
  };
  for(const c of connections)if(c.id==null||c.id==='')c.id='c'+restoreCounters.connIdCounter++;
  userModuleIdx=Number.isSafeInteger(s.userModuleIdx)&&s.userModuleIdx>=0&&s.userModuleIdx<Number.MAX_SAFE_INTEGER-1?s.userModuleIdx:0;
  zoom=s.zoom||1;panX=s.panX||0;panY=s.panY||0;
  selectedId=parentFrame?s.selectedId??null:null;
  selectedWrapper=parentFrame?wrappers.find(w=>w.id===s.selectedWrapperId)||null:null;
  multiSelected=new Set(parentFrame?s.multiSelected:[]);
  selectedConnId=parentFrame?s.selectedConnId??null:null;
  undoStack=[];redoStack=[];updateUndoButtons();
  if(typeof clearAllWaypoints==='function')clearAllWaypoints();
  for(const [id,d] of Object.entries(s.instances||{})){
    const md=parser.modules[d.moduleKey]||parser.unresolvedModules[d.moduleKey];
    if(!md)throw new Error('Missing module: '+d.moduleKey);
    const inst=new Instance(md,d.x,d.y,{skipInitMeta:true});
    Object.assign(inst,{id:d.id,moduleKey:d.moduleKey,moduleName:d.moduleName||md.name,
      instanceName:d.instanceName,params:d.params||{},_paramOverrides:{...d._paramOverrides},portGroups:d.portGroups||[],
      clocks:d.clocks||[],resets:d.resets||[],clockGroups:d.clockGroups||null,
      resetGroups:d.resetGroups||null,ungroupedPorts:d.ungroupedPorts||[],
      _ties:d._ties||{},_tiesKind:d._tiesKind||{},_exposeTop:{...(d._exposeTop||{})},
      _dstDefaultFill:{...(d._dstDefaultFill||{})},
      _constSlices:JSON.parse(JSON.stringify(d._constSlices||{})),
      _sliceTopTies:JSON.parse(JSON.stringify(d._sliceTopTies||{})),
      _portOverrides:JSON.parse(JSON.stringify(d._portOverrides||{})),
      _userContent:md.userContent??d._userContent,
      _tieTopPat:d._tieTopPat,_tieTopPatOut:d._tieTopPatOut,
      _tieRegex:d._tieRegex,_tieRegexOut:d._tieRegexOut,
      _clkOpen:d._clkOpen,_rstOpen:d._rstOpen,_clkCollapsed:d._clkCollapsed,_rstCollapsed:d._rstCollapsed});
    if(d.hue!=null)inst.hue=d.hue;
    if(Array.isArray(d.ports))inst.ports=JSON.parse(JSON.stringify(d.ports));
    inst.invalidateMeta?.(); // [v3 #9] Rebuild PortMeta & diff-pair protection after load
    instances[id]=inst;
  }
  for(const c of connections){
    if(!instances[c.srcInst]?.getPort(c.srcPort)||!instances[c.dstInst]?.getPort(c.dstPort))throw new Error('Missing connection port: '+c.id);
  }
  if(typeof corpus!=='undefined'&&corpus)corpus.rebuild(parser.modules);
  if(typeof matcher!=='undefined'&&matcher)matcher.restoreRules(null);
  nextId=restoreCounters.nextId;connIdCounter=restoreCounters.connIdCounter;instHueCounter=restoreCounters.instHueCounter;
  rebuildWrapperHierarchy();
  refreshConnectionWarnings();
  if(typeof selModKeys!=='undefined')selModKeys=new Set(parentFrame?.moduleSelection||[]);
  if(typeof applyTransform==='function')applyTransform();refreshModuleList();updateBottomSource();
  renderAllInstances();renderAllConnectionsRaf();updateProps();
  if(Object.keys(s.sourceFiles||{}).length===0&&Array.isArray(s.sourceFileRefs)&&s.sourceFileRefs.length>0){
    const msg=`Loaded lightweight workspace (${s.sourceFileRefs.length} external RTL ref(s))`;
    if(typeof logMsg==='function')logMsg(msg);
    if(typeof toast==='function')toast(msg,'info',3500);
  }
  _isDirty=false;
  if(typeof updateUndoButtons==='function')updateUndoButtons();
}
let _workspaceReadId=0;
function loadWorkspaceFromFile(f){
  if(!f)return;
  const r=new FileReader();
  const request=++_workspaceReadId;
  const history=undoStack;
  r.onerror=()=>{if(request===_workspaceReadId)toast('Cannot read workspace file','error');};
  r.onload=()=>{
    if(request!==_workspaceReadId||history!==undoStack)return;
    try{
      loadWorkspaceFromObject(JSON.parse(r.result),{fromFile:true});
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
        try{loadWorkspaceFromObject(saved);_isDirty=true;updateUndoButtons();toast('Previous session restored','success');logMsg('Restored autosave draft');}
        catch(err){toast('Restore failed: '+err.message,'error');}
      });
    }
  }catch{}
}
if(typeof window!=='undefined'){
window.addEventListener('pagehide',_flushAutoSave);
window.addEventListener('beforeunload',e=>{
  if((typeof _isDirty!=='undefined'&&_isDirty)||(typeof _viewStack!=='undefined'&&_viewStack.some(f=>f.isDirty))){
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
  if(typeof updateUndoButtons==='function')updateUndoButtons();
  _cancelAutoSave(true);
  toast('Workspace saved','success');logMsg('Workspace saved to JSON');
});
document.getElementById('btn-load-state')?.addEventListener('click',()=>document.getElementById('load-state-input')?.click());
document.getElementById('load-state-input')?.addEventListener('change',e=>{
  const f=e.target.files[0];if(!f)return;
  loadWorkspaceFromFile(f);
  e.target.value='';
});
}
