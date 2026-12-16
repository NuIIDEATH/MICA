// ============================================================
// MICA v3.5 DECLARATIVE KERNEL API (window.MICA) & MCP BRIDGE
// ============================================================
(function initMicaApi(){
  const RO_ERR='Canvas is in read-only drill-down view; exit drill-down first.';

  function _isReadOnly(){
    return typeof isReadOnlyView==='function'&&isReadOnlyView();
  }

  function _findInstanceByName(name){
    const q=String(name||'').trim();
    if(!q)throw new Error('Instance name is required');
    const hits=Object.values(instances||{}).filter(i=>i.instanceName===q);
    if(hits.length===0)throw new Error(`Instance not found: "${q}"`);
    if(hits.length>1)throw new Error(`Duplicate instanceName "${q}" (${hits.length} instances); rename duplicates first`);
    return hits[0];
  }

  function _parseTarget(ref,label='target'){
    const s=String(ref||'').trim();
    const dot=s.indexOf('.');
    if(dot<=0||dot===s.length-1)throw new Error(`Invalid ${label} "${s}" — expected "instName.portOrGroup"`);
    return {instName:s.slice(0,dot),memberName:s.slice(dot+1)};
  }

  function _findModuleByName(modName){
    const q=String(modName||'').trim();
    if(!q)throw new Error('Module name is required');
    const mods=parser.getModules();
    let hits=mods.filter(m=>m.name===q||m.key===q);
    if(hits.length===0){
      const ql=q.toLowerCase();
      hits=mods.filter(m=>m.name.toLowerCase()===ql);
    }
    if(hits.length===0)throw new Error(`Module not found: "${q}"`);
    if(hits.length>1)throw new Error(`Ambiguous module "${q}" (${hits.map(m=>m.key).join(', ')})`);
    return hits[0];
  }

  function _isBlockingError(e){
    const blockUnconn=typeof confUnconnInput!=='undefined'&&confUnconnInput==='block';
    return e&&e.severity!=='warning'&&e.type!=='unconn-out'&&(e.type==='unconn-if'||blockUnconn||e.type!=='unconn-in');
  }

  function _serializeError(e){
    const out={
      type:e.type||'error',
      severity:e.severity||(_isBlockingError(e)?'error':'warning'),
      msg:e.msg||'',
    };
    if(e.instId&&instances[e.instId])out.instName=instances[e.instId].instanceName;
    if(e.portName)out.portName=e.portName;
    if(e.conn){
      const si=instances[e.conn.srcInst],di=instances[e.conn.dstInst];
      out.src=`${si?.instanceName||e.conn.srcInst}.${e.conn.srcPort}`;
      out.dst=`${di?.instanceName||e.conn.dstInst}.${e.conn.dstPort}`;
    }
    if(Array.isArray(e.undefinedMacros)&&e.undefinedMacros.length)out.undefinedMacros=e.undefinedMacros;
    return out;
  }

  function _collectStructuredErrors(topName){
    const raw=typeof collectErrors==='function'?collectErrors(topName):[];
    const blocking=[],warnings=[],all=[];
    for(const e of raw){
      const se=_serializeError(e);
      all.push(se);
      if(_isBlockingError(e))blocking.push(se);
      else warnings.push(se);
    }
    return {blocking,warnings,all,total:all.length};
  }

  function _wiredPortsFor(instId){
    const s=new Set();
    for(const c of connections||[]){
      if(c.srcInst===instId)s.add(c.srcPort);
      if(c.dstInst===instId)s.add(c.dstPort);
    }
    return s;
  }
  function _isPortBound(inst,portName,wiredSet){
    return wiredSet.has(portName)
      ||!!(inst._ties&&inst._ties[portName])
      ||!!(inst._exposeTop&&inst._exposeTop[portName])
      ||(inst._constSlices?.[portName]?.length>0)
      ||(inst._sliceTopTies?.[portName]?.length>0);
  }

  function _assertUniqueInstName(name,excludeId=null){
    const n=String(name||'').trim();
    if(!n)throw new Error('Instance name cannot be empty');
    if(typeof _SV_ID_RE!=='undefined'&&!_SV_ID_RE.test(n))throw new Error(`Invalid SV identifier: "${n}"`);
    const clash=Object.values(instances||{}).find(i=>i.id!==excludeId&&i.instanceName===n)
      ||(wrappers||[]).find(w=>w.id!==excludeId&&w.instanceName===n);
    if(clash)throw new Error(`Instance name "${n}" already exists`);
    return n;
  }

  function _formatMatchEdge(e){
    const sName=instances[e.srcInstId]?.instanceName||e.srcInstName||e.srcInstId;
    const dName=instances[e.dstInstId]?.instanceName||e.dstInstName||e.dstInstId;
    return {
      src:`${sName}.${e.srcPort}`,
      dst:`${dName}.${e.dstPort}`,
      srcSlice:e.srcSlice||null,
      dstSlice:e.dstSlice||null,
      score:e.score,
      category:e.category||'ungrouped',
      srcBits:e.srcBits??null,
      dstBits:e.dstBits??null,
      reasons:[...(e.reasons||[])],
      warnings:[...(e.warnings||[])],
    };
  }

  function _mergeCustomProtocolText(existingText,defText){
    const def=String(defText||'').trim();
    if(!def)throw new Error('add_custom_protocol requires non-empty definition');
    const newBlocks=def.split(/\n(?=\[)/).map(b=>b.trim()).filter(Boolean);
    const parsedNames=[];
    for(const b of newBlocks){
      const m=b.match(/^\s*\[(\w+)\]\s*$/m);
      if(!m)throw new Error('Each custom protocol block must start with [ProtoName]');
      if(!/^\s*signals\s*=\s*\S+/m.test(b))throw new Error(`Custom protocol [${m[1]}] requires a "signals = ..." line`);
      parsedNames.push({name:m[1],block:b});
    }
    if(parsedNames.length===0)throw new Error('No valid [ProtoName] blocks found in definition');
    let base=String(existingText||'');
    for(const {name,block} of parsedNames){
      // Replace existing block with same [name] if present, else append
      const blockRe=new RegExp(`(^|\\n)\\s*\\[${name}\\][\\s\\S]*?(?=\\n\\s*\\[\\w+\\]|$)`,'m');
      if(blockRe.test(base)){
        base=base.replace(blockRe,(_,lead)=>(lead||'')+block+'\n');
      }else{
        base=(base.trimEnd()?base.trimEnd()+'\n\n':'')+block+'\n';
      }
    }
    return {merged:base,names:parsedNames.map(x=>x.name)};
  }

  function _status(){
    const errs=_collectStructuredErrors();
    const files=new Set([
      ...Object.keys(parser.sourceFiles||{}).filter(f=>f!=='__user__'),
      ...parser.getModules().map(m=>m.filename).filter(f=>f&&f!=='__user__'),
    ]);
    return {
      ok:true,
      version:'3.7.2',
      readOnly:_isReadOnly(),
      topName:typeof confTopName!=='undefined'?confTopName:'soc_top',
      fileCount:files.size,
      moduleCount:Object.keys(parser.modules||{}).length,
      instanceCount:Object.keys(instances||{}).length,
      wrapperCount:(wrappers||[]).length,
      connectionCount:(connections||[]).length,
      errorCount:errs.blocking.length,
      warningCount:errs.warnings.length,
    };
  }

  function _loadFiles(files,opts={}){
    if(_isReadOnly())return {ok:false,error:RO_ERR};
    if(!Array.isArray(files)||files.length===0)return {ok:false,error:'files must be a non-empty array of { name, content }'};
    const rollback=captureState({includeParser:true});
    const loadedFiles=[];
    const orderedFiles=_orderRtlEntries(files,f=>String(f?.name||''),f=>f?.content);
    parser._lastReloadDiffs=[];
    const prevMissingSet=new Set(parser.missingIncludes||[]);
    parser._reloadOpts={silent:true,autoRebind:!!opts?.autoRebind};
    try{
      const reparsed=new Set();
      if(opts.defines!==undefined&&String(opts.defines)!==confDefines){
        confDefines=String(opts.defines);
        parser.setDefines(confDefines);
        if(Object.keys(parser.sourceFiles).length){
          // Merge the incoming RTL before parsing so dependent files see the new headers.
          for(const file of orderedFiles){
            const name=String(file?.name||'').trim();
            if(!name||/\.json$/i.test(name))continue;
            parser.sourceFiles[name]=typeof file.content==='string'?file.content:'';
            reparsed.add(name);
          }
          const previous=new Map(Object.values(instances).map(inst=>[inst.id,_computePortSignature(inst.ports)]));
          parser.reparseAllSources(confDefines,{names:reparsed,headerOnly:opts.headerOnly});
          const changed=new Set(Object.values(instances).filter(inst=>previous.get(inst.id)!==_computePortSignature(inst.ports)).map(inst=>inst.id));
          if(changed.size)autoGroupAll(true,{deferRender:true,instanceIds:changed});
        }
      }
      for(const f of orderedFiles){
        const name=String(f?.name||'').trim();
        const content=typeof f?.content==='string'?f.content:'';
        if(!name)throw new Error('Each file entry requires a non-empty name');
        if(/\.json$/i.test(name)){
          const data=JSON.parse(content);
          loadWrapJsonObject(data,name);
        }else if(!reparsed.has(name)){
          parser.parseFile(name,content,{headerOnly:!!opts?.headerOnly,deferBackfill:true,deferRefresh:true});
        }
        loadedFiles.push(name);
      }
      if(typeof parser.finishBatchParse==='function')parser.finishBatchParse();
      undoStack.push(rollback);redoStack=[];
      if(typeof MAX_UNDO==='number'&&undoStack.length>MAX_UNDO)undoStack.shift();
      if(typeof _isDirty!=='undefined')_isDirty=true;
      if(typeof _scheduleAutoSave==='function')_scheduleAutoSave();
      if(typeof updateUndoButtons==='function')updateUndoButtons();
      if(typeof refreshModuleList==='function')refreshModuleList();
      if(typeof updateBottomSource==='function')updateBottomSource();
      if(typeof renderAllInstances==='function')renderAllInstances();
      if(typeof updateProps==='function')updateProps();
      if(typeof scanErrors==='function')scanErrors();
      // [v3.7 P2-01 + micas #1 + mica3 1.3] Return only modules from this load batch with global & file-level top detection
      const loadedSet=new Set(loadedFiles);
      const batchMods=parser.getModules().filter(m=>!m.key.startsWith('__user__::')&&(loadedSet.has(m.filename)||loadedSet.has(m.wrapFilename)));
      const hierMeta=typeof parser.getModuleHierarchy==='function'?parser.getModuleHierarchy(batchMods):new Map();
      let modules=batchMods.map(m=>{
        const hm=hierMeta.get(m.key);
        return {
          name:m.name,
          filename:m.filename,
          portCount:(m.ports||[]).length,
          isInterface:!!m.isInterface,
          isWrap:!!m.isWrap,
          isTop:hm?!!hm.isTop:!m.isInterface,
          isFileTop:hm?!!hm.isFileTop:!m.isInterface,
          ...(m.isHeaderOnly?{isHeaderOnly:true}:{}),
        };
      });
      if(opts?.topOnly)modules=modules.filter(m=>m.isTop);
      const reloadDiffs=parser._lastReloadDiffs||[];
      const newMissing=(parser.missingIncludes||[]).filter(inc=>!prevMissingSet.has(inc));
      const newWarns=(parser.parseWarnings||[]).filter(w=>w&&loadedSet.has(w.file));
      return {
        ok:true,loadedFiles,modules,
        ...(reloadDiffs.length?{reloadDiffs}:{}),
        ...(newMissing.length?{missingIncludes:newMissing}:{}),
        ...(newWarns.length?{parseWarnings:newWarns}:{}),
      };
    }catch(err){
      _restoreSnapshot(rollback);
      return {ok:false,error:err.message||String(err)};
    }finally{
      parser.clearBatch();
      parser._reloadOpts=null;
    }
  }

  function _inspect(opts={}){
    const summaryOnly=!!opts?.summaryOnly;
    const topOnly=!!opts?.topOnly;
    const limit=typeof opts?.limit==='number'&&opts.limit>0?Math.floor(opts.limit):null;
    const offset=typeof opts?.offset==='number'&&opts.offset>0?Math.floor(opts.offset):0;
    const errs=_collectStructuredErrors();
    const hier=typeof parser.getModuleHierarchy==='function'?parser.getModuleHierarchy():new Map();
    const wrapDepth=w=>{let d=0,p=w.parent;const seen=new Set();while(p&&!seen.has(p)){seen.add(p);d++;const pw=(wrappers||[]).find(x=>x.id===p);if(!pw)break;p=pw.parent;}return d;};
    const wrapByInst=new Map();
    const sortedWraps=[...(wrappers||[])].sort((a,b)=>wrapDepth(a)-wrapDepth(b));
    for(const w of sortedWraps){
      for(const iid of w.instances||[])wrapByInst.set(iid,w.instanceName);
    }
    const rawMods=topOnly?parser.getModules().filter(m=>!!hier.get(m.key)?.isTop):parser.getModules();
    const allMods=rawMods.map(m=>{
      const hm=hier.get(m.key);
      return summaryOnly
        ?{name:m.name,filename:m.filename,portCount:(m.ports||[]).length,isInterface:!!m.isInterface,isWrap:!!m.isWrap,...(hm?{isTop:!!hm.isTop}:{}) }
        :{
          name:m.name,
          filename:m.filename,
          portCount:(m.ports||[]).length,
          isInterface:!!m.isInterface,
          isWrap:!!m.isWrap,
          hasWrapData:!!m.wrapData,
          isUser:m.key.startsWith('__user__::'),
          ...(hm?{isTop:!!hm.isTop}:{}),
          ...(m.isHeaderOnly?{isHeaderOnly:true}:{}),
          params:(m.params||[]).filter(p=>!p.isLocal).map(p=>({name:p.name,default:p.default??p.value??''})),
        };
    });
    const mods=allMods.slice(offset,limit?offset+limit:undefined);
    const wiredSlotSet=new Set();
    for(const c of (connections||[])){
      if(c.srcSlice)wiredSlotSet.add(`${c.srcInst}::${c.srcPort}::${c.srcSlice}`);
      else wiredSlotSet.add(`${c.srcInst}::${c.srcPort}::*`);
      if(c.dstSlice)wiredSlotSet.add(`${c.dstInst}::${c.dstPort}::${c.dstSlice}`);
      else wiredSlotSet.add(`${c.dstInst}::${c.dstPort}::*`);
    }
    const allInsts=Object.values(instances||{}).map(inst=>{
      const wired=_wiredPortsFor(inst.id);
      let unconn=0;
      for(const p of inst.ports||[]){
        if(!_isPortBound(inst,p.name,wired))unconn++;
      }
      const _isSlotWired=(pn,sl)=>wiredSlotSet.has(`${inst.id}::${pn}::*`)||wiredSlotSet.has(`${inst.id}::${pn}::${sl}`);
      const portGroups=summaryOnly?undefined:(inst.portGroups||[]).map(g=>({
        name:g.name,
        protocol:g.protocol||null,
        role:g.role||null,
        portCount:g.portNames.length,
        connectedCount:g.slotMeta?.portSlices
          ?g.portNames.filter(n=>{const sl=g.slotMeta.portSlices[n];return sl?_isSlotWired(n,sl):wired.has(n);}).length
          :g.portNames.filter(n=>wired.has(n)).length,
        ...(g.slotMeta?{slotMeta:JSON.parse(JSON.stringify(g.slotMeta))}:{}),
      }));
      return {
        name:inst.instanceName,
        module:inst.moduleName,
        isUser:inst.moduleKey.startsWith('__user__::'),
        isInterface:!!parser.modules[inst.moduleKey]?.isInterface,
        isWrap:!!parser.modules[inst.moduleKey]?.isWrap,
        ...(summaryOnly?{groupCount:(inst.portGroups||[]).length}:{
          params:{...(inst.params||{})},
          clocks:[...(inst.clocks||[])],
          resets:[...(inst.resets||[])],
          portGroups,
        }),
        ungroupedCount:(inst.ungroupedPorts||[]).length,
        portCount:(inst.ports||[]).length,
        unconnectedCount:unconn,
        wrapper:wrapByInst.get(inst.id)||null,
      };
    });
    const instList=allInsts.slice(offset,limit?offset+limit:undefined);
    const wrapList=(wrappers||[]).map(w=>({
      name:w.name,
      instanceName:w.instanceName,
      parent:w.parent?(wrappers.find(x=>x.id===w.parent)?.instanceName||null):null,
      collapsed:!!w.collapsed,
      instances:[...(w.instances||[])].map(iid=>instances[iid]?.instanceName).filter(Boolean),
      params:(w.params||[]).map(p=>({name:p.name,default:p.default??''})),
      portRenames:{...(w.portRenames||{})},
    }));
    return {
      ok:true,
      topName:typeof confTopName!=='undefined'?confTopName:'soc_top',
      topParams:typeof confTopParams!=='undefined'?confTopParams.map(p=>({...p})):[],
      defines:typeof confDefines!=='undefined'?confDefines:'',
      readOnly:_isReadOnly(),
      modules:mods,
      ...((offset>0||(limit&&allMods.length>offset+limit))?{totalModules:allMods.length}:{}),
      instances:instList,
      ...((offset>0||(limit&&allInsts.length>offset+limit))?{totalInstances:allInsts.length}:{}),
      ...(offset>0?{offset}:{}),
      wrappers:wrapList,
      connectionCount:(connections||[]).length,
      errorSummary:{blocking:errs.blocking.length,warnings:errs.warnings.length},
    };
  }

  function _getInstance(names,opts={}){
    try{
      const nameList=Array.isArray(names)?names:(typeof names==='string'&&names.trim()?[names.trim()]:Object.values(instances||{}).map(i=>i.instanceName));
      const unconnectedOnly=!!opts?.unconnectedOnly;
      const summaryOnly=!!opts?.summaryOnly;
      const limit=typeof opts?.limit==='number'&&opts.limit>0?Math.floor(opts.limit):null;
      const offset=typeof opts?.offset==='number'&&opts.offset>0?Math.floor(opts.offset):0;
      let filterRe=null;
      if(opts?.portFilter){
        filterRe=new RegExp(String(opts.portFilter),'i');
      }
      const out=[];
      for(const nm of nameList){
        const inst=_findInstanceByName(nm);
        const wired=_wiredPortsFor(inst.id);
        const grpOf=new Map();
        for(const g of inst.portGroups||[]){
          for(const pn of g.portNames||[])grpOf.set(pn,g.name);
        }
        const allPorts=[];
        if(!summaryOnly){
          for(const p of inst.ports||[]){
            const isWired=wired.has(p.name);
            if(unconnectedOnly&&_isPortBound(inst,p.name,wired))continue;
            if(filterRe&&!filterRe.test(p.name))continue;
            const cSlices=inst._constSlices?.[p.name];
            const stTies=inst._sliceTopTies?.[p.name];
            const dFill=inst._dstDefaultFill?.[p.name];
            allPorts.push({
              name:p.name,
              direction:p.direction,
              width:p.width||'',
              dimensions:[...(p.dimensions||[])],
              type:p.type||'',
              ifType:p.ifType||'',
              ifModport:p.ifModport||'',
              isClk:!!p.isClk,
              isRst:!!p.isRst,
              activeLow:!!p._meta?.activeLow,
              group:grpOf.get(p.name)||null,
              wired:isWired,
              tie:inst._ties?.[p.name]||null,
              exposeTop:inst._exposeTop?.[p.name]||null,
              ...(Array.isArray(cSlices)&&cSlices.length?{constSlices:JSON.parse(JSON.stringify(cSlices))}:{}),
              ...(Array.isArray(stTies)&&stTies.length?{sliceTopTies:JSON.parse(JSON.stringify(stTies))}:{}),
              ...(dFill?{dstDefaultFill:dFill}:{}),
            });
          }
        }
        const ports=allPorts.slice(offset,limit?offset+limit:undefined);
        const relConns=summaryOnly?[]:(connections||[])
          .filter(c=>c.srcInst===inst.id||c.dstInst===inst.id)
          .map(c=>({
            src:`${instances[c.srcInst]?.instanceName||c.srcInst}.${c.srcPort}`,
            dst:`${instances[c.dstInst]?.instanceName||c.dstInst}.${c.dstPort}`,
            srcSlice:c.srcSlice||null,
            dstSlice:c.dstSlice||null,
            invert:!!c.invert,
            netName:c.netName||null,
            warn:!!c.warn,
          }));
        out.push({
          name:inst.instanceName,
          module:inst.moduleName,
          params:{...(inst.params||{})},
          groups:(inst.portGroups||[]).map(g=>({name:g.name,protocol:g.protocol||null,role:g.role||null,ports:[...g.portNames],...(g.slotMeta?{slotMeta:JSON.parse(JSON.stringify(g.slotMeta))}:{})})),
          clocks:[...(inst.clocks||[])],
          resets:[...(inst.resets||[])],
          clockGroups:inst.clockGroups?inst.clockGroups.map(g=>({name:g.name,ports:[...(g.portNames||[])]})):[],
          resetGroups:inst.resetGroups?inst.resetGroups.map(g=>({name:g.name,ports:[...(g.portNames||[])]})):[],
          ...(inst._portOverrides&&Object.keys(inst._portOverrides).length?{portOverrides:JSON.parse(JSON.stringify(inst._portOverrides))}:{}),
          portCount:(inst.ports||[]).length,
          ...(summaryOnly?{connectionCount:(connections||[]).filter(c=>c.srcInst===inst.id||c.dstInst===inst.id).length}:{
            ports,
            ...((offset>0||(limit&&allPorts.length>offset+limit))?{totalMatchedPorts:allPorts.length}:{}),
            ...(offset>0?{offset}:{}),
            connections:relConns,
          }),
        });
      }
      return {ok:true,instances:out};
    }catch(err){
      return {ok:false,error:err.message||String(err)};
    }
  }

  function _matchPreview(opts={}){
    try{
      const minScore=typeof opts?.minScore==='number'?opts.minScore:50;
      const catSet=Array.isArray(opts?.categories)&&opts.categories.length>0
        ?new Set(opts.categories.map(c=>String(c).toLowerCase()))
        :null;
      const filterEdges=arr=>(arr||[])
        .filter(e=>e.score>=minScore&&(!catSet||catSet.has((e.category||'ungrouped').toLowerCase())))
        .map(_formatMatchEdge);

      if(opts?.groupPair){
        const gp=opts.groupPair;
        const s=_parseTarget(gp.src,'groupPair.src');
        const d=_parseTarget(gp.dst,'groupPair.dst');
        const si=_findInstanceByName(s.instName);
        const di=_findInstanceByName(d.instName);
        const sg=(si.portGroups||[]).find(g=>g.name===s.memberName);
        const dg=(di.portGroups||[]).find(g=>g.name===d.memberName);
        if(!sg)throw new Error(`Port group not found: ${gp.src}`);
        if(!dg)throw new Error(`Port group not found: ${gp.dst}`);
        const res=matcher.matchGroupPair(si,sg,di,dg,{existingConns:connections});
        return {
          ok:true,
          hasHub:false,
          high:filterEdges(res.high),
          medium:filterEdges(res.medium),
        };
      }

      const instObjs=Array.isArray(opts?.instances)&&opts.instances.length>0
        ?opts.instances.map(nm=>_findInstanceByName(nm))
        :Object.values(instances||{});
      if(instObjs.length<2)return {ok:false,error:'matchPreview requires at least 2 instances or a groupPair'};
      const res=matcher.matchInstances(instObjs,{existingConns:connections,categories:opts?.categories});
      return {
        ok:true,
        hasHub:!!res.hasHub,
        high:filterEdges(res.high),
        medium:filterEdges(res.medium),
      };
    }catch(err){
      return {ok:false,error:err.message||String(err)};
    }
  }

  function _getErrors(opts={}){
    const errs=_collectStructuredErrors();
    const severity=String(opts?.severity||'all').trim().toLowerCase();
    const limit=typeof opts?.limit==='number'&&opts.limit>0?Math.floor(opts.limit):null;
    const offset=typeof opts?.offset==='number'&&opts.offset>0?Math.floor(opts.offset):0;
    const warningSummary={};
    for(const w of errs.warnings)warningSummary[w.type]=(warningSummary[w.type]||0)+1;
    const blocking=errs.blocking.slice(offset,limit?offset+limit:undefined);
    const warnings=severity==='blocking'?[]:errs.warnings.slice(offset,limit?offset+limit:undefined);
    return {
      ok:true,
      blocking,
      warnings,
      warningSummary,
      blockingCount:errs.blocking.length,
      warningCount:errs.warnings.length,
      total:errs.total,
      ...(offset>0?{offset}:{}),
    };
  }

  function _userModuleParams(params){
    const modParams=Array.isArray(params)
      ?params.map(p=>({name:String(p?.name||'').trim(),default:String(p?.default??p?.value??'1'),value:String(p?.default??p?.value??'1'),isLocal:false}))
      :(params&&typeof params==='object'?Object.entries(params).map(([k,v])=>({name:k,default:String(v),value:String(v),isLocal:false})):[]);
    const seen=new Set();
    for(const prm of modParams){
      if(!prm.name||(typeof _SV_ID_RE!=='undefined'&&!_SV_ID_RE.test(prm.name)))throw new Error(`Invalid SV parameter name: "${prm.name}"`);
      if(seen.has(prm.name))throw new Error('Duplicate parameter: '+prm.name);
      seen.add(prm.name);
    }
    return modParams;
  }
  function _wrapperRenameKeys(w){
    const boundary=typeof computeWrapperBoundaryPorts==='function'?computeWrapperBoundaryPorts(w):[];
    const validAuto=new Set(boundary.map(b=>b.autoName));
    const refToAuto=new Map();
    for(const b of boundary){
      for(const c of (b.conns||[])){
        const si=instances[c.srcInst],di=instances[c.dstInst];
        if(si)refToAuto.set(`${si.instanceName}.${c.srcPort}`,b.autoName);
        if(di)refToAuto.set(`${di.instanceName}.${c.dstPort}`,b.autoName);
      }
    }
    return {validAuto,resolve:k=>validAuto.has(k)?k:(refToAuto.get(k)||k)};
  }
  function _apply(ops,opts={}){
    if(_isReadOnly())return {ok:false,error:RO_ERR};
    if(!Array.isArray(ops))return {ok:false,error:'ops must be an array'};
    const dryRun=!!opts?.dryRun;
    const beforeErrs=_collectStructuredErrors();
    const beforeKeySet=new Set(beforeErrs.all.map(e=>`${e.type}|${e.msg}`));
    const needsParserSnap=ops.some(o=>['unpack_wrap','expand_interface','expand_struct','create_user_module','edit_user_module'].includes(o?.op)||(o?.op==='set_top_config'&&o.defines!==undefined));
    const rollback=captureState({includeParser:needsParserSnap});
    const savedConf={
      topName:typeof confTopName!=='undefined'?confTopName:'soc_top',
      defines:typeof confDefines!=='undefined'?confDefines:'',
      layoutDir:typeof confLayoutDir!=='undefined'?confLayoutDir:'lr',
      layoutDensity:typeof confLayoutDensity!=='undefined'?confLayoutDensity:'normal',
      customProto:typeof confCustomProto!=='undefined'?confCustomProto:'',
      zoom:typeof zoom==='number'?zoom:1,
      panX:typeof panX==='number'?panX:0,
      panY:typeof panY==='number'?panY:0,
      unconnInput:typeof confUnconnInput!=='undefined'?confUnconnInput:'empty',
      exportPortOrder:typeof confExportPortOrder!=='undefined'?confExportPortOrder:'decl',
    };
    const restoreAll=()=>{
      if(typeof confTopName!=='undefined')confTopName=savedConf.topName;
      if(typeof confDefines!=='undefined'){confDefines=savedConf.defines;parser.setDefines?.(confDefines);}
      if(typeof confLayoutDir!=='undefined')confLayoutDir=savedConf.layoutDir;
      if(typeof confLayoutDensity!=='undefined')confLayoutDensity=savedConf.layoutDensity;
      if(typeof confUnconnInput!=='undefined')confUnconnInput=savedConf.unconnInput;
      if(typeof confExportPortOrder!=='undefined')confExportPortOrder=savedConf.exportPortOrder;
      if(typeof confCustomProto!=='undefined'&&confCustomProto!==savedConf.customProto){
        confCustomProto=savedConf.customProto;
        grouper.addCustomProtocols(confCustomProto);
      }
      _restoreSnapshot(rollback,{deferRender:dryRun});
      if(typeof zoom==='number'){zoom=savedConf.zoom;panX=savedConf.panX;panY=savedConf.panY;if(!dryRun&&typeof applyTransform==='function')applyTransform();}
    };

    const logs=[];
    const opResults=[];
    const syncedOpsInBatch=new Set();
    const _runPeerSync=(inst,syncPeersOpt,actionKeys=[])=>{
      if(syncPeersOpt===false||typeof syncGroupsToSameModule!=='function')return '';
      const synced=syncGroupsToSameModule(inst)||[];
      if(synced.length){
        const keys=Array.isArray(actionKeys)?actionKeys:(actionKeys?[actionKeys]:[]);
        for(const sObj of Object.values(instances||{})){
          if(sObj.id!==inst.id&&sObj.moduleKey===inst.moduleKey&&synced.includes(sObj.instanceName)){
            for(const ak of keys)syncedOpsInBatch.add(`${sObj.id}::${ak}`);
          }
        }
        return ` (synced to ${synced.length} sibling${synced.length>1?'s':''}: ${synced.join(', ')})`;
      }
      return '';
    };
    const _wasSyncedOp=(instId,ak)=>syncedOpsInBatch.has(`${instId}::${ak}`);
    let applied=0,fitAfterLayout=false,confDirty=false;
    const original=dryRun?{instances,connections,wrappers,multiSelected,selectedWrapper}:null;
    try{
      if(dryRun){
        _micaPreview=true;
        _restoreSnapshot(rollback,{deferRender:true});
        multiSelected=new Set(original.multiSelected);
      }
      for(let i=0;i<ops.length;i++){
        const op=ops[i];
        if(!op||typeof op!=='object'||!op.op)throw new Error(`Op[${i}] missing "op" field`);
        if((op.op==='expand_interface'||op.op==='expand_struct')&&op.name!=null&&String(op.name).trim()&&!_SV_ID_RE.test(String(op.name).trim())){
          throw new Error('Invalid SV module name: '+op.name);
        }
        switch(op.op){
          case 'instantiate':{
            const mod=_findModuleByName(op.module);
            const idx=Object.keys(instances).length;
            const x=typeof op.x==='number'&&isFinite(op.x)?op.x:80+(idx%4)*320;
            const y=typeof op.y==='number'&&isFinite(op.y)?op.y:80+Math.floor(idx/4)*260;
            const inst=new Instance(mod,x,y);
            if(op.name){
              inst.instanceName=_assertUniqueInstName(op.name,inst.id);
            }
            if(op.params&&typeof op.params==='object'){
              const validParamNames=new Set((mod.params||[]).filter(p=>!p.isLocal).map(p=>p.name));
              for(const k of Object.keys(op.params)){
                if(!validParamNames.has(k))throw new Error(`Unknown parameter "${k}" on module "${mod.name}"`);
              }
              for(const [k,v] of Object.entries(op.params))inst.params[k]=String(v);
              inst.invalidateMeta?.();
            }
            inst.autoGroupProtocols();
            instances[inst.id]=inst;
            if(typeof assignToWrapper==='function')assignToWrapper(inst,{deferRender:true});
            logs.push(`Instantiated ${mod.name} as ${inst.instanceName}`);
            break;
          }
          case 'delete_instance':{
            const inst=_findInstanceByName(op.name);
            deleteInstance(inst.id,{skipSnapshot:true,deferRender:true,preview:dryRun});
            logs.push(`Deleted instance ${op.name}`);
            break;
          }
          case 'rename_instance':{
            const inst=_findInstanceByName(op.name);
            const nextName=_assertUniqueInstName(op.newName,inst.id);
            inst.instanceName=nextName;
            logs.push(`Renamed ${op.name} -> ${nextName}`);
            break;
          }
          case 'set_param':
          case 'set_params':{
            const inst=_findInstanceByName(op.name||op.instance);
            const pMap=(op.params&&typeof op.params==='object'&&!Array.isArray(op.params))
              ?op.params
              :(typeof op.param==='string'&&op.param.trim()&&op.value!==undefined?{[op.param.trim()]:op.value}:null);
            if(!pMap)throw new Error('set_params requires params object (or param + value)');
            const md=parser.getModule?.(inst.moduleKey);
            const validParamNames=new Set((md?.params||[]).filter(p=>!p.isLocal).map(p=>p.name));
            for(const k of Object.keys(pMap)){
              if(!validParamNames.has(k))throw new Error(`Unknown parameter "${k}" on module "${inst.moduleName}"`);
            }
            for(const [k,v] of Object.entries(pMap))inst.params[k]=String(v);
            inst.invalidateMeta?.();
            logs.push(`Updated params on ${inst.instanceName}`);
            break;
          }
          case 'connect':{
            const s=_parseTarget(op.src,'src');
            const d=_parseTarget(op.dst,'dst');
            const si=_findInstanceByName(s.instName);
            const di=_findInstanceByName(d.instName);
            if(!si.getPort(s.memberName))throw new Error(`Port not found: ${op.src}`);
            if(!di.getPort(d.memberName))throw new Error(`Port not found: ${op.dst}`);
            const normSrcSl=op.srcSlice?String(op.srcSlice).trim():null;
            const normDstSl=op.dstSlice?String(op.dstSlice).trim():null;
            if(si.id===di.id&&s.memberName===d.memberName&&normSrcSl===normDstSl)throw new Error(`Cannot connect port to itself: ${op.src}`);
            const _checkSlice=slice=>typeof _isValidSliceExpr==='function'?_isValidSliceExpr(slice):/^(?:\[\s*[^:\]]+(?:\s*:\s*[^\]]+)?\s*\])+$/.test(String(slice));
            if(op.srcSlice&&!_checkSlice(op.srcSlice))throw new Error(`Invalid srcSlice: ${op.srcSlice}`);
            if(op.dstSlice&&!_checkSlice(op.dstSlice))throw new Error(`Invalid dstSlice: ${op.dstSlice}`);
            const existingConn=connections.find(c=>
              (c.srcInst===si.id&&c.srcPort===s.memberName&&c.dstInst===di.id&&c.dstPort===d.memberName&&(c.srcSlice||null)===normSrcSl&&(c.dstSlice||null)===normDstSl)
              ||(c.srcInst===di.id&&c.srcPort===d.memberName&&c.dstInst===si.id&&c.dstPort===s.memberName&&(c.srcSlice||null)===normDstSl&&(c.dstSlice||null)===normSrcSl)
            );
            if(existingConn){
              const hasMod=(op.invert!==undefined)||(op.netName!==undefined);
              if(hasMod){
                if(op.invert!==undefined)existingConn.invert=!!op.invert;
                if(op.netName!==undefined)existingConn.netName=op.netName?String(op.netName).trim():null;
                logs.push(`Updated existing connection ${op.src} -> ${op.dst}`);
              }else{
                logs.push(`Already connected ${op.src} -> ${op.dst}`);
              }
              break;
            }
            addConnection(si.id,s.memberName,di.id,d.memberName,{
              skipSnapshot:true,
              srcSlice:normSrcSl,
              dstSlice:normDstSl,
              invert:!!op.invert,
              netName:op.netName?String(op.netName).trim():null,
            });
            logs.push(`Connected ${op.src} -> ${op.dst}`);
            break;
          }
          case 'edit_connection':{
            const s=_parseTarget(op.src,'src');
            const d=_parseTarget(op.dst,'dst');
            const si=_findInstanceByName(s.instName);
            const di=_findInstanceByName(d.instName);
            const filterSrcSlice=op.srcSlice!==undefined;
            const filterDstSlice=op.dstSlice!==undefined;
            const sSl=(op.srcSlice!==undefined&&op.srcSlice!==null&&String(op.srcSlice).trim()!=='')?String(op.srcSlice).trim():null;
            const dSl=(op.dstSlice!==undefined&&op.dstSlice!==null&&String(op.dstSlice).trim()!=='')?String(op.dstSlice).trim():null;
            const conn=connections.find(c=>{
              const fwd=c.srcInst===si.id&&c.srcPort===s.memberName&&c.dstInst===di.id&&c.dstPort===d.memberName
                &&(!filterSrcSlice||(c.srcSlice||null)===sSl)&&(!filterDstSlice||(c.dstSlice||null)===dSl);
              const rev=c.srcInst===di.id&&c.srcPort===d.memberName&&c.dstInst===si.id&&c.dstPort===s.memberName
                &&(!filterSrcSlice||(c.dstSlice||null)===sSl)&&(!filterDstSlice||(c.srcSlice||null)===dSl);
              return fwd||rev;
            });
            if(!conn)throw new Error(`Connection not found: ${op.src} -> ${op.dst}`);
            const _checkSlice=str=>typeof _isValidSliceExpr==='function'?_isValidSliceExpr(str):/^(?:\[\s*[^:\]]+(?:\s*:\s*[^\]]+)?\s*\])+$/.test(String(str));
            const samePortSelf=conn.srcInst===conn.dstInst&&conn.srcPort===conn.dstPort;
            let isFwd=conn.srcInst===si.id&&conn.srcPort===s.memberName;
            if(samePortSelf&&(filterSrcSlice||filterDstSlice)){
              const fwdMatch=(!filterSrcSlice||(conn.srcSlice||null)===sSl)&&(!filterDstSlice||(conn.dstSlice||null)===dSl);
              const revMatch=(!filterSrcSlice||(conn.dstSlice||null)===sSl)&&(!filterDstSlice||(conn.srcSlice||null)===dSl);
              if(!fwdMatch&&revMatch)isFwd=false;
            }
            const prevDstSlice=conn.dstSlice||null;
            let nextSrcSlice=conn.srcSlice||null;
            let nextDstSlice=conn.dstSlice||null;
            if(op.newSrcSlice!==undefined){
              const ns=op.newSrcSlice?String(op.newSrcSlice).trim():null;
              if(ns&&!_checkSlice(ns))throw new Error(`Invalid newSrcSlice: ${op.newSrcSlice}`);
              if(isFwd)nextSrcSlice=ns; else nextDstSlice=ns;
            }
            if(op.newDstSlice!==undefined){
              const nd=op.newDstSlice?String(op.newDstSlice).trim():null;
              if(nd&&!_checkSlice(nd))throw new Error(`Invalid newDstSlice: ${op.newDstSlice}`);
              if(isFwd)nextDstSlice=nd; else nextSrcSlice=nd;
            }
            if(conn.srcInst===conn.dstInst&&conn.srcPort===conn.dstPort&&nextSrcSlice===nextDstSlice){
              throw new Error(`edit_connection would create self-loop on ${op.src}`);
            }
            const dupConn=connections.find(c=>c!==conn&&(
              (c.srcInst===conn.srcInst&&c.srcPort===conn.srcPort&&c.dstInst===conn.dstInst&&c.dstPort===conn.dstPort&&(c.srcSlice||null)===nextSrcSlice&&(c.dstSlice||null)===nextDstSlice)||
              (c.srcInst===conn.dstInst&&c.srcPort===conn.dstPort&&c.dstInst===conn.srcInst&&c.dstPort===conn.srcPort&&(c.srcSlice||null)===nextDstSlice&&(c.dstSlice||null)===nextSrcSlice)
            ));
            if(dupConn)throw new Error(`edit_connection would duplicate existing connection on ${op.src} -> ${op.dst}`);
            conn.srcSlice=nextSrcSlice;
            conn.dstSlice=nextDstSlice;
            if(op.invert!==undefined)conn.invert=!!op.invert;
            if(op.netName!==undefined)conn.netName=op.netName?String(op.netName).trim():null;
            if(prevDstSlice&&!conn.dstSlice&&typeof _cleanupOrphanConstSlices==='function')_cleanupOrphanConstSlices(conn.dstInst,conn.dstPort);
            logs.push(`Edited connection ${op.src} -> ${op.dst}`);
            break;
          }
          case 'connect_bus':{
            const s=_parseTarget(op.src,'src');
            const d=_parseTarget(op.dst,'dst');
            const si=_findInstanceByName(s.instName);
            const di=_findInstanceByName(d.instName);
            const sg=(si.portGroups||[]).find(g=>g.name===s.memberName);
            const dg=(di.portGroups||[]).find(g=>g.name===d.memberName);
            if(!sg)throw new Error(`Port group not found: ${op.src}`);
            if(!dg)throw new Error(`Port group not found: ${op.dst}`);
            if(si.id===di.id&&sg.name===dg.name)throw new Error(`Cannot bus-connect group to itself: ${op.src}`);
            const res=matcher.matchGroupPair(si,sg,di,dg,{existingConns:connections});
            const edges=op.includeMedium?[...res.high,...res.medium]:[...res.high];
            const beforeLen=connections.length;
            for(const e of edges){
              addConnection(e.srcInstId,e.srcPort,e.dstInstId,e.dstPort,{skipSnapshot:true,fromAutoConnect:true,srcSlice:e.srcSlice||null,dstSlice:e.dstSlice||null});
            }
            const cnt=connections.length-beforeLen;
            const wiredS=_wiredPortsFor(si.id);
            const wiredD=_wiredPortsFor(di.id);
            const _slotWired=(instId,pn,sl)=>connections.some(c=>(c.srcInst===instId&&c.srcPort===pn&&(!c.srcSlice||c.srcSlice===sl))||(c.dstInst===instId&&c.dstPort===pn&&(!c.dstSlice||c.dstSlice===sl)));
            const unmatchedSrc=sg.slotMeta?.portSlices
              ?sg.portNames.filter(n=>{const sl=sg.slotMeta.portSlices[n];return sl?!_slotWired(si.id,n,sl):!wiredS.has(n);})
              :sg.portNames.filter(n=>!wiredS.has(n));
            const unmatchedDst=dg.slotMeta?.portSlices
              ?dg.portNames.filter(n=>{const sl=dg.slotMeta.portSlices[n];return sl?!_slotWired(di.id,n,sl):!wiredD.has(n);})
              :dg.portNames.filter(n=>!wiredD.has(n));
            const mediumList=op.includeMedium?[]:(res.medium||[]).map(_formatMatchEdge);
            opResults.push({
              index:i,
              op:'connect_bus',
              src:op.src,
              dst:op.dst,
              connected:cnt,
              medium:mediumList,
              unmatchedSrc,
              unmatchedDst,
            });
            logs.push(`Bus connected ${op.src} <-> ${op.dst} (${cnt} wires, ${unmatchedSrc.length}/${unmatchedDst.length} unmatched)`);
            break;
          }
          case 'auto_connect':{
            const targetList=Array.isArray(op.instances)&&op.instances.length>0
              ?op.instances.map(nm=>_findInstanceByName(nm))
              :Object.values(instances);
            if(targetList.length<2)throw new Error('auto_connect requires at least 2 instances');
            const minScore=typeof op.minScore==='number'?op.minScore:80;
            const catSet=Array.isArray(op.categories)&&op.categories.length>0
              ?new Set(op.categories.map(c=>String(c).toLowerCase()))
              :null;
            const res=matcher.matchInstances(targetList,{existingConns:connections,highThreshold:minScore,categories:op.categories});
            const allEdges=[...(res.high||[]),...(res.medium||[])]
              .filter(e=>e.score>=minScore&&(!catSet||catSet.has((e.category||'ungrouped').toLowerCase())));
            const appliedDstInputs=new Set();
            const appliedDstSlicedBase=new Set();
            for(const c of connections){
              if(instances[c.dstInst]?.getPort(c.dstPort)?.direction==='input'){
                const bk=`${c.dstInst}::${c.dstPort}`;
                if(c.dstSlice){appliedDstInputs.add(`${bk}::${c.dstSlice}`);appliedDstSlicedBase.add(bk);}
                else appliedDstInputs.add(bk);
              }
            }
            const beforeLen=connections.length;
            const appliedEdges=[];
            for(const e of allEdges){
              const dstPortObj=instances[e.dstInstId]?.getPort(e.dstPort);
              const baseKey=`${e.dstInstId}::${e.dstPort}`;
              const dstKey=e.dstSlice?`${baseKey}::${e.dstSlice}`:baseKey;
              if(dstPortObj?.direction==='input'&&(appliedDstInputs.has(baseKey)||appliedDstInputs.has(dstKey)||(!e.dstSlice&&appliedDstSlicedBase.has(baseKey))))continue;
              const prevLen=connections.length;
              addConnection(e.srcInstId,e.srcPort,e.dstInstId,e.dstPort,{skipSnapshot:true,fromAutoConnect:true,srcSlice:e.srcSlice||null,dstSlice:e.dstSlice||null});
              if(connections.length>prevLen){
                appliedEdges.push({
                  src:`${e.srcInstName}.${e.srcPort}${e.srcSlice||''}`,
                  dst:`${e.dstInstName}.${e.dstPort}${e.dstSlice||''}`,
                  score:e.score,
                  category:e.category||'ungrouped',
                });
                if(dstPortObj?.direction==='input'){
                  appliedDstInputs.add(dstKey);
                  if(e.dstSlice)appliedDstSlicedBase.add(baseKey);
                }
              }
            }
            const cnt=connections.length-beforeLen;
            const catDesc=catSet?` [${[...catSet].join(',')}]`:'';
            opResults.push({index:i,op:'auto_connect',connected:cnt,edges:appliedEdges});
            logs.push(`Auto-connected ${cnt} wire(s)${catDesc} across ${targetList.length} instance(s)`);
            break;
          }
          case 'disconnect':{
            if(!op.src&&!op.dst&&!op.netName)throw new Error('disconnect requires src, dst, or netName');
            const sParsed=op.src?_parseTarget(op.src,'src'):null;
            const dParsed=op.dst?_parseTarget(op.dst,'dst'):null;
            const si=sParsed?_findInstanceByName(sParsed.instName):null;
            const di=dParsed?_findInstanceByName(dParsed.instName):null;
            const hasSSl=op.srcSlice!==undefined&&op.srcSlice!==null&&String(op.srcSlice).trim()!=='';
            const hasDSl=op.dstSlice!==undefined&&op.dstSlice!==null&&String(op.dstSlice).trim()!=='';
            const sSl=hasSSl?String(op.srcSlice).trim():null;
            const dSl=hasDSl?String(op.dstSlice).trim():null;
            const removed=[];
            const keep=[];
            for(const c of connections){
              let match=false;
              if(op.netName){
                match=(c.netName===op.netName);
              }else if(si&&di){
                const fwd=c.srcInst===si.id&&c.srcPort===sParsed.memberName&&c.dstInst===di.id&&c.dstPort===dParsed.memberName
                  &&(!hasSSl||(c.srcSlice||null)===sSl)&&(!hasDSl||(c.dstSlice||null)===dSl);
                const rev=c.srcInst===di.id&&c.srcPort===dParsed.memberName&&c.dstInst===si.id&&c.dstPort===sParsed.memberName
                  &&(!hasSSl||(c.dstSlice||null)===sSl)&&(!hasDSl||(c.srcSlice||null)===dSl);
                match=fwd||rev;
              }else if(si){
                match=(c.srcInst===si.id&&c.srcPort===sParsed.memberName&&(!hasSSl||(c.srcSlice||null)===sSl))
                  ||(c.dstInst===si.id&&c.dstPort===sParsed.memberName&&(!hasSSl||(c.dstSlice||null)===sSl));
              }else if(di){
                match=(c.srcInst===di.id&&c.srcPort===dParsed.memberName&&(!hasDSl||(c.srcSlice||null)===dSl))
                  ||(c.dstInst===di.id&&c.dstPort===dParsed.memberName&&(!hasDSl||(c.dstSlice||null)===dSl));
              }
              if(match)removed.push(c);
              else keep.push(c);
            }
            connections=keep;
            for(const rc of removed){
              if(rc.id===selectedConnId)selectedConnId=null;
              if(rc.dstSlice&&typeof _cleanupOrphanConstSlices==='function')_cleanupOrphanConstSlices(rc.dstInst,rc.dstPort);
            }
            logs.push(`Disconnected ${removed.length} wire(s)`);
            break;
          }
          case 'tie':{
            const t=_parseTarget(op.target,'target');
            const inst=_findInstanceByName(t.instName);
            const port=inst.getPort(t.memberName);
            if(!port)throw new Error(`Port not found: ${op.target}`);
            const val=op.value===null||op.value===undefined?'':String(op.value).trim();
            if(!inst._ties)inst._ties={};
            if(!inst._tiesKind)inst._tiesKind={};
            if(val===''){
              delete inst._ties[port.name];
              delete inst._tiesKind[port.name];
              logs.push(`Cleared tie on ${op.target}`);
            }else{
              if(_wiredPortsFor(inst.id).has(port.name)){
                throw new Error(`Port ${op.target} is already wired; disconnect it first${port.direction==='output'?' (or use expose_top for output tee)':''}`);
              }
              if(inst._exposeTop?.[port.name]){
                throw new Error(`Port ${op.target} has expose_top "${inst._exposeTop[port.name]}"; clear expose_top before setting tie`);
              }
              if((inst._constSlices?.[port.name]?.length>0)||(inst._sliceTopTies?.[port.name]?.length>0)){
                throw new Error(`Port ${op.target} has active slice bindings (_constSlices/_sliceTopTies); clear them before setting a full-port tie`);
              }
              if(val==='0'||val==='1'){
                if(port.direction!=='input')throw new Error(`Cannot tie ${port.direction} port ${op.target} to ${val}`);
                setTieValNoUpdate(inst,port,val);
                logs.push(`Tied ${op.target} = ${val}`);
              }else if(val==='float'){
                if(port.direction!=='output')throw new Error(`Cannot float ${port.direction} port ${op.target} (output only)`);
                inst._ties[port.name]='float';inst._tiesKind[port.name]='F';
                logs.push(`Floated ${op.target}`);
              }else if(val.startsWith('top:')){
                const tn=val.slice(4).trim();
                if(!tn)throw new Error(`Top port name cannot be empty in "${val}"`);
                if(!/^[A-Za-z_][A-Za-z0-9_$]*$/.test(tn))throw new Error(`Invalid SV top port identifier: "${tn}"`);
                inst._ties[port.name]='top:'+tn;inst._tiesKind[port.name]='T';
                logs.push(`Promoted ${op.target} to top:${tn}`);
              }else{
                if(port.direction!=='input'&&port.direction!=='inout'){
                  throw new Error(`Cannot tie ${port.direction} port ${op.target} to custom expression "${val}"`);
                }
                inst._ties[port.name]=val;inst._tiesKind[port.name]='U';
                logs.push(`Tied ${op.target} = ${val}`);
              }
            }
            break;
          }
          case 'expose_top':{
            const t=_parseTarget(op.target,'target');
            const inst=_findInstanceByName(t.instName);
            const port=inst.getPort(t.memberName);
            if(!port)throw new Error(`Port not found: ${op.target}`);
            if(!inst._exposeTop)inst._exposeTop={};
            const tn=String(op.topName||'').trim();
            if(!tn){
              delete inst._exposeTop[port.name];
              logs.push(`Removed expose_top on ${op.target}`);
            }else{
              if(port.direction!=='output')throw new Error(`expose_top requires output port: ${op.target}`);
              if(!/^[A-Za-z_][A-Za-z0-9_$]*$/.test(tn))throw new Error(`Invalid SV top port identifier: "${tn}"`);
              if(inst._ties?.[port.name]){
                throw new Error(`Port ${op.target} already has tie "${inst._ties[port.name]}"; clear tie before setting expose_top`);
              }
              inst._exposeTop[port.name]=tn;
              logs.push(`Exposed ${op.target} to top:${tn}`);
            }
            break;
          }
          case 'add_custom_protocol':{
            const {merged,names}=_mergeCustomProtocolText(typeof confCustomProto!=='undefined'?confCustomProto:'',op.definition);
            if(typeof confCustomProto!=='undefined')confCustomProto=merged;
            grouper.addCustomProtocols(merged);
            if(op.regroup!==false&&typeof autoGroupAll==='function'){
              autoGroupAll(true,{deferRender:true});
            }
            confDirty=true;
            logs.push(`Registered custom protocol(s): ${names.join(', ')}`);
            break;
          }
          case 'set_port_meta':{
            // [v3.7 P2-03] Persistent port metadata override (kind: clk|rst|normal, activeLow: true|false)
            const t=_parseTarget(op.target,'target');
            const inst=_findInstanceByName(t.instName);
            const port=inst.getPort(t.memberName);
            if(!port)throw new Error(`Port not found: ${op.target}`);
            if(!inst._portOverrides)inst._portOverrides={};
            const cur={...(inst._portOverrides[port.name]||{})};
            if(op.kind!==undefined){
              if(op.kind===null||op.kind===''){
                delete cur.kind;
              }else{
                const k=String(op.kind).trim().toLowerCase();
                if(!['clk','rst','normal'].includes(k))throw new Error(`Invalid set_port_meta kind "${k}" (expected clk, rst, or normal)`);
                cur.kind=k;
              }
            }
            if(op.activeLow!==undefined){
              if(op.activeLow===null||op.activeLow==='')delete cur.activeLow;
              else cur.activeLow=!!op.activeLow;
            }
            if(Object.keys(cur).length===0)delete inst._portOverrides[port.name];
            else inst._portOverrides[port.name]=cur;
            inst.invalidateMeta?.();
            // Migrate port across clocks / resets / ungroupedPorts according to updated kind
            if(op.kind!==undefined){
              const pn=port.name;
              inst.clocks=(inst.clocks||[]).filter(n=>n!==pn);
              inst.resets=(inst.resets||[]).filter(n=>n!==pn);
              inst.ungroupedPorts=(inst.ungroupedPorts||[]).filter(n=>n!==pn);
              const inAnyGrp=(inst.portGroups||[]).some(g=>g.portNames?.includes(pn));
              if(port.isClk){
                for(const g of (inst.portGroups||[])){const gi=g.portNames.indexOf(pn);if(gi>=0)g.portNames.splice(gi,1);}
                inst.clocks.push(pn);
              }else if(port.isRst){
                for(const g of (inst.portGroups||[])){const gi=g.portNames.indexOf(pn);if(gi>=0)g.portNames.splice(gi,1);}
                inst.resets.push(pn);
              }else if(!inAnyGrp){
                inst.ungroupedPorts.push(pn);
              }
              // Dissolve any non-user auto group that dropped below 2 ports
              const survivors=[];
              for(const g of (inst.portGroups||[])){
                if(g.portNames.length<2&&!g._userCreated&&g.origin!=='user'){
                  for(const rem of g.portNames){
                    const rp=inst.getPort(rem);
                    if(!rp)continue;
                    if(rp.isClk){if(!inst.clocks.includes(rem))inst.clocks.push(rem);}
                    else if(rp.isRst){if(!inst.resets.includes(rem))inst.resets.push(rem);}
                    else if(!inst.ungroupedPorts.includes(rem))inst.ungroupedPorts.push(rem);
                  }
                }else{
                  survivors.push(g);
                }
              }
              inst.portGroups=survivors;
              inst._subGroupClkRst?.();
            }
            const sn=_runPeerSync(inst,op.syncPeers);
            logs.push(`Updated port meta ${op.target} (${JSON.stringify(inst._portOverrides[port.name]||{})})${sn}`);
            break;
          }
          case 'connect_pattern':{
            // [v3.7 4.4 + v3.7.1 P2-13] Regex/template bulk port connection with usedInputs pre-check & skipped reporting
            const si=_findInstanceByName(op.srcInst);
            const di=_findInstanceByName(op.dstInst);
            const pat=String(op.srcPattern||'').trim();
            const tmpl=String(op.dstTemplate||'');
            if(!pat)throw new Error('connect_pattern requires non-empty srcPattern');
            const re=new RegExp(pat);
            const usedInputs=new Set();
            const slicedBaseInputs=new Set();
            for(const c of connections){
              const dObj=instances[c.dstInst],sObj=instances[c.srcInst];
              if(dObj?.getPort(c.dstPort)?.direction==='input'){
                const bk=`${c.dstInst}::${c.dstPort}`;
                if(c.dstSlice){usedInputs.add(`${bk}::${c.dstSlice}`);slicedBaseInputs.add(bk);}
                else usedInputs.add(bk);
              }
              if(sObj?.getPort(c.srcPort)?.direction==='input'){
                const bk=`${c.srcInst}::${c.srcPort}`;
                if(c.srcSlice){usedInputs.add(`${bk}::${c.srcSlice}`);slicedBaseInputs.add(bk);}
                else usedInputs.add(bk);
              }
            }
            for(const instObj of [si,di]){
              for(const [pn,tv] of Object.entries(instObj._ties||{})){
                if(tv&&instObj.getPort(pn)?.direction==='input')usedInputs.add(`${instObj.id}::${pn}`);
              }
              for(const [pn,list] of Object.entries(instObj._constSlices||{})){
                if(instObj.getPort(pn)?.direction!=='input'||!Array.isArray(list))continue;
                const bk=`${instObj.id}::${pn}`;
                for(const cs of list)if(cs?.slice){usedInputs.add(`${bk}::${cs.slice}`);slicedBaseInputs.add(bk);}
              }
              for(const [pn,list] of Object.entries(instObj._sliceTopTies||{})){
                if(instObj.getPort(pn)?.direction!=='input'||!Array.isArray(list))continue;
                const bk=`${instObj.id}::${pn}`;
                for(const st of list)if(st?.slice){usedInputs.add(`${bk}::${st.slice}`);slicedBaseInputs.add(bk);}
              }
            }
            const isInputDriven=(instObj,portObj,sl)=>{
              if(!portObj||portObj.direction!=='input')return false;
              const base=`${instObj.id}::${portObj.name}`;
              if(usedInputs.has(base))return true;
              if(!sl&&slicedBaseInputs.has(base))return true;
              if(sl&&usedInputs.has(`${base}::${sl}`))return true;
              return false;
            };
            const pairs=[];
            const skipped=[];
            const beforeLen=connections.length;
            const _checkSlice=s=>typeof _isValidSliceExpr==='function'?_isValidSliceExpr(s):/^(?:\[\s*[^:\]]+(?:\s*:\s*[^\]]+)?\s*\])+$/.test(String(s));
            const sSl=op.srcSlice?String(op.srcSlice).trim():null;
            const dSl=op.dstSlice?String(op.dstSlice).trim():null;
            if(sSl&&!_checkSlice(sSl))throw new Error(`Invalid srcSlice: ${op.srcSlice}`);
            if(dSl&&!_checkSlice(dSl))throw new Error(`Invalid dstSlice: ${op.dstSlice}`);
            for(const sp of (si.ports||[])){
              if(!re.test(sp.name))continue;
              const dstNm=sp.name.replace(re,tmpl);
              const dp=di.getPort(dstNm);
              if(!dp)continue;
              if(si.id===di.id&&sp.name===dp.name&&sSl===dSl){
                skipped.push({src:`${si.instanceName}.${sp.name}`,dst:`${di.instanceName}.${dp.name}`,reason:'self_loop'});
                continue;
              }
              const dirIncompatible=(sp.direction==='output'&&dp.direction==='output')
                ||(sp.direction==='input'&&dp.direction==='input')
                ||((sp.direction==='interface')!==(dp.direction==='interface'));
              if(dirIncompatible){
                skipped.push({src:`${si.instanceName}.${sp.name}`,dst:`${di.instanceName}.${dp.name}`,reason:'dir_mismatch'});
                continue;
              }
              if(isInputDriven(di,dp,dSl)||isInputDriven(si,sp,sSl)){
                skipped.push({src:`${si.instanceName}.${sp.name}`,dst:`${di.instanceName}.${dp.name}`,reason:'input_already_driven'});
                continue;
              }
              const prevLen=connections.length;
              addConnection(si.id,sp.name,di.id,dp.name,{
                skipSnapshot:true,
                fromAutoConnect:true,
                srcSlice:sSl,
                dstSlice:dSl,
                invert:!!op.invert,
              });
              if(connections.length>prevLen){
                pairs.push(`${si.instanceName}.${sp.name} -> ${di.instanceName}.${dp.name}`);
                if(dp.direction==='input'){
                  const bk=`${di.id}::${dp.name}`;
                  if(dSl){usedInputs.add(`${bk}::${dSl}`);slicedBaseInputs.add(bk);}
                  else usedInputs.add(bk);
                }
                if(sp.direction==='input'){
                  const bk=`${si.id}::${sp.name}`;
                  if(sSl){usedInputs.add(`${bk}::${sSl}`);slicedBaseInputs.add(bk);}
                  else usedInputs.add(bk);
                }
              }
            }
            const cnt=connections.length-beforeLen;
            opResults.push({index:i,op:'connect_pattern',connected:cnt,pairs,skipped});
            logs.push(`Pattern connected ${si.instanceName} -> ${di.instanceName} (${cnt} wire(s)${skipped.length?`, ${skipped.length} skipped`:''})`);
            break;
          }
          case 'group_op':{
            const action=String(op.action||'').trim();
            const targetKind=String(op.targetKind||'port').trim().toLowerCase();
            if(!['port','clk','rst'].includes(targetKind))throw new Error(`Invalid targetKind "${targetKind}" (expected port, clk, or rst)`);
            const inst=_findInstanceByName(op.instance);
            if(targetKind==='port'&&['rename','add_ports','delete'].includes(action)&&
               inst.portGroups.find(g=>g.name===String(op.group||'').trim())?.slotMeta){
              throw new Error('Cannot edit a single virtual slot; call merge_slots first');
            }
            const validPortSet=new Set((inst.ports||[]).map(p=>p.name));
            const removeFromBuckets=pn=>{
              for(const g of inst.portGroups||[]){
                const idx=g.portNames.indexOf(pn);
                if(idx>=0)g.portNames.splice(idx,1);
              }
              inst.clocks=(inst.clocks||[]).filter(n=>n!==pn);
              inst.resets=(inst.resets||[]).filter(n=>n!==pn);
              inst.ungroupedPorts=(inst.ungroupedPorts||[]).filter(n=>n!==pn);
            };
            const returnToBuckets=pn=>{
              if((inst.portGroups||[]).some(g=>(g.portNames||[]).includes(pn)))return;
              const p=inst.getPort(pn);
              if(!p)return;
              if(p.isClk){if(!inst.clocks.includes(pn))inst.clocks.push(pn);}
              else if(p.isRst){if(!inst.resets.includes(pn))inst.resets.push(pn);}
              else{if(!inst.ungroupedPorts.includes(pn))inst.ungroupedPorts.push(pn);}
            };
            const dissolveSmallAutoGroups=()=>{
              const survivors=[];
              const toReturn=[];
              for(const g of inst.portGroups||[]){
                if(g.portNames.length<2&&!g._userCreated&&g.origin!=='user'){
                  for(const rem of g.portNames)toReturn.push(rem);
                }else{
                  survivors.push(g);
                }
              }
              inst.portGroups=survivors;
              for(const rem of toReturn)returnToBuckets(rem);
            };
            // [v3.7 P2-03 + P1-07 + v3.7.1 P2-11] Support clockGroups / resetGroups management with default peer sync & batch idempotency
            if(targetKind==='clk'||targetKind==='rst'){
              const prop=targetKind==='clk'?'clockGroups':'resetGroups';
              const bucket=targetKind==='clk'?'clocks':'resets';
              if(!Array.isArray(inst[prop]))inst[prop]=[];
              const list=inst[prop];
              const gName=String(op.group||'').trim();
              const moveToBucket=pn=>{
                removeFromBuckets(pn);
                if(!inst[bucket].includes(pn))inst[bucket].push(pn);
                if(!inst._portOverrides)inst._portOverrides={};
                inst._portOverrides[pn]={...(inst._portOverrides[pn]||{}),kind:targetKind};
              };
              if(action==='create'){
                if(!gName)throw new Error(`group_op(create, ${targetKind}) requires group name`);
                const ak=`${targetKind}:create:${gName}`;
                if(list.some(x=>x.name===gName)){
                  if(_wasSyncedOp(inst.id,ak)){logs.push(`Idempotent no-op: ${targetKind} group ${inst.instanceName}.${gName} already created via sibling sync`);break;}
                  throw new Error(`Group "${gName}" already exists in ${prop}`);
                }
                const pList=Array.isArray(op.ports)?op.ports.map(String):[];
                for(const pn of pList){
                  if(!validPortSet.has(pn))throw new Error(`Port not found: ${inst.instanceName}.${pn}`);
                  moveToBucket(pn);
                  for(const og of list)og.portNames=og.portNames.filter(x=>x!==pn);
                }
                if(pList.length)inst.invalidateMeta?.();
                dissolveSmallAutoGroups();
                list.push({name:gName,portNames:[...new Set(pList)],_userCreated:true});
                const sn=_runPeerSync(inst,op.syncPeers,ak);
                logs.push(`Created ${targetKind} group ${inst.instanceName}.${gName} (${pList.length} ports)${sn}`);
              }else if(action==='rename'){
                const nn=String(op.newName||'').trim();
                if(!nn)throw new Error('group_op(rename) requires newName');
                const ak=`${targetKind}:rename:${gName}->${nn}`;
                const g=list.find(x=>x.name===gName);
                if(!g){
                  if(_wasSyncedOp(inst.id,ak)&&list.some(x=>x.name===nn)){logs.push(`Idempotent no-op: ${targetKind} group ${inst.instanceName}.${gName} already renamed to ${nn} via sibling sync`);break;}
                  throw new Error(`${targetKind} group not found: ${inst.instanceName}.${gName}`);
                }
                if(nn!==gName&&list.some(x=>x.name===nn))throw new Error(`Group "${nn}" already exists in ${prop}`);
                g.name=nn;
                g._userCreated=true;
                const sn=_runPeerSync(inst,op.syncPeers,ak);
                logs.push(`Renamed ${targetKind} group ${inst.instanceName}.${gName} -> ${nn}${sn}`);
              }else if(action==='add_ports'){
                if(!Array.isArray(op.ports)||op.ports.length===0)throw new Error(`group_op(add_ports, ${targetKind}) requires non-empty ports array`);
                const pSig=[...op.ports].map(String).sort().join(',');
                const ak=`${targetKind}:add_ports:${gName}:${pSig}`;
                const g=list.find(x=>x.name===gName);
                if(!g)throw new Error(`${targetKind} group not found: ${inst.instanceName}.${gName}`);
                if(_wasSyncedOp(inst.id,ak)){logs.push(`Idempotent no-op: ${targetKind} group ${inst.instanceName}.${gName} ports already added via sibling sync`);break;}
                for(const rawP of op.ports){
                  const pn=String(rawP);
                  if(!validPortSet.has(pn))throw new Error(`Port not found: ${inst.instanceName}.${pn}`);
                  moveToBucket(pn);
                  for(const og of list)og.portNames=og.portNames.filter(x=>x!==pn);
                  if(!g.portNames.includes(pn))g.portNames.push(pn);
                }
                inst.invalidateMeta?.();
                dissolveSmallAutoGroups();
                g._userCreated=true;
                const sn=_runPeerSync(inst,op.syncPeers,ak);
                logs.push(`Added ports to ${targetKind} group ${inst.instanceName}.${gName}${sn}`);
              }else if(action==='remove_ports'){
                if(!Array.isArray(op.ports)||op.ports.length===0)throw new Error(`group_op(remove_ports, ${targetKind}) requires non-empty ports array`);
                const pSig=[...op.ports].map(String).sort().join(',');
                const ak=`${targetKind}:remove_ports:${gName}:${pSig}`;
                const g=list.find(x=>x.name===gName);
                if(!g)throw new Error(`${targetKind} group not found: ${inst.instanceName}.${gName}`);
                if(_wasSyncedOp(inst.id,ak)){logs.push(`Idempotent no-op: ${targetKind} group ${inst.instanceName}.${gName} ports already removed via sibling sync`);break;}
                const rm=new Set(op.ports.map(String));
                g.portNames=g.portNames.filter(x=>!rm.has(x));
                g._userCreated=true;
                const sn=_runPeerSync(inst,op.syncPeers,ak);
                logs.push(`Removed ports from ${targetKind} group ${inst.instanceName}.${gName}${sn}`);
              }else if(action==='delete'){
                const ak=`${targetKind}:delete:${gName}`;
                const idx=list.findIndex(x=>x.name===gName);
                if(idx<0){
                  if(_wasSyncedOp(inst.id,ak)){logs.push(`Idempotent no-op: ${targetKind} group ${inst.instanceName}.${gName} already deleted via sibling sync`);break;}
                  throw new Error(`${targetKind} group not found: ${inst.instanceName}.${gName}`);
                }
                list.splice(idx,1);
                if(list.length===0)inst[prop]=null;
                const sn=_runPeerSync(inst,op.syncPeers,ak);
                logs.push(`Deleted ${targetKind} group ${inst.instanceName}.${gName}${sn}`);
              }else{
                throw new Error(`Unsupported group_op action "${action}" for targetKind="${targetKind}"`);
              }
              break;
            }
            if(action==='auto_group'){
              const grouped=new Set();
              for(const g of inst.portGroups||[]){if(g.portNames.length>=2)for(const n of g.portNames)grouped.add(n);}
              for(const c of inst.clocks||[])grouped.add(c);
              for(const r of inst.resets||[])grouped.add(r);
              const ungrouped=(inst.ports||[]).filter(p=>!grouped.has(p.name)&&p.direction!=='interface');
              let addedGrps=0;
              if(ungrouped.length>=2){
                const prevLoose=typeof confLooseGroups!=='undefined'?confLooseGroups:false;
                if(typeof confLooseGroups!=='undefined')confLooseGroups=false;
                const newGrps=grouper.heuristicGroup(ungrouped,inst.portGroups,inst.clocks,inst.resets,{evalParams:inst.getEvalParams(),layoutStyle:inst.layoutStyle,portOverrides:inst._portOverrides});
                if(typeof confLooseGroups!=='undefined')confLooseGroups=prevLoose;
                const validNew=(newGrps||[]).filter(g=>g.portNames.length>=2);
                const looseIdx=inst.portGroups.findIndex(g=>g.name.endsWith('_LOOSE'));
                const insertAt=looseIdx>=0?looseIdx:inst.portGroups.length;
                inst.portGroups.splice(insertAt,0,...validNew);
                const newlyTaken=new Set(validNew.flatMap(g=>g.portNames));
                inst.ungroupedPorts=(inst.ungroupedPorts||[]).filter(n=>!newlyTaken.has(n));
                addedGrps=validNew.length;
              }
              const sn=_runPeerSync(inst,op.syncPeers,'port:auto_group');
              logs.push(`Auto-grouped ${inst.instanceName} (+${addedGrps} heuristic group(s))${sn}`);
            }else if(action==='set_role'){
              const gName=String(op.group||'').trim();
              const g=(inst.portGroups||[]).find(x=>x.name===gName);
              if(!g)throw new Error(`Port group not found: ${inst.instanceName}.${gName}`);
              const role=op.role===null||op.role===undefined?'':String(op.role).trim().toLowerCase();
              if(role&&!['master','slave','monitor'].includes(role))throw new Error(`Invalid role "${role}" (expected master, slave, monitor, or empty)`);
              const ak=`port:set_role:${gName}=${role||''}`;
              if(_wasSyncedOp(inst.id,ak)&&g.role===(role||null)){logs.push(`Idempotent no-op: ${inst.instanceName}.${gName} role already ${role||'auto'} via sibling sync`);break;}
              g.role=role||null;
              g._roleUser=!!role;
              const sn=_runPeerSync(inst,op.syncPeers,ak);
              logs.push(`Set role ${inst.instanceName}.${gName} = ${role||'auto'}${sn}`);
            }else if(action==='create'){
              const gName=String(op.group||'').trim();
              if(!gName)throw new Error('group_op(create) requires group name');
              const ak=`port:create:${gName}`;
              if((inst.portGroups||[]).some(x=>x.name===gName)){
                if(_wasSyncedOp(inst.id,ak)){logs.push(`Idempotent no-op: group ${inst.instanceName}.${gName} already exists via sibling sync`);break;}
                throw new Error(`Group "${gName}" already exists on ${inst.instanceName}`);
              }
              const role=op.role?String(op.role).trim().toLowerCase():null;
              if(role&&!['master','slave','monitor'].includes(role))throw new Error(`Invalid role "${role}"`);
              const proto=op.protocol?String(op.protocol).trim():null;
              const fam=proto?(grouper.protocols?.[proto]?.family||proto):null;
              const pList=Array.isArray(op.ports)?op.ports.map(String):[];
              for(const pn of pList){
                if(!validPortSet.has(pn))throw new Error(`Port not found: ${inst.instanceName}.${pn}`);
                removeFromBuckets(pn);
              }
              dissolveSmallAutoGroups();
              inst.portGroups.push({name:gName,role,protocol:proto,family:fam,origin:'user',locked:true,portNames:[...new Set(pList)],_open:true,_userCreated:true,_roleUser:!!role});
              inst._subGroupClkRst?.();
              const sn=_runPeerSync(inst,op.syncPeers,ak);
              logs.push(`Created group ${inst.instanceName}.${gName} (${pList.length} ports${proto?`, protocol=${proto}`:''})${sn}`);
            }else if(action==='rename'){
              const gName=String(op.group||'').trim();
              const nn=String(op.newName||'').trim();
              if(!nn)throw new Error('group_op(rename) requires newName');
              const ak=`port:rename:${gName}->${nn}`;
              const g=(inst.portGroups||[]).find(x=>x.name===gName);
              if(!g){
                if(_wasSyncedOp(inst.id,ak)&&(inst.portGroups||[]).some(x=>x.name===nn)){logs.push(`Idempotent no-op: group ${inst.instanceName}.${gName} already renamed to ${nn} via sibling sync`);break;}
                throw new Error(`Port group not found: ${inst.instanceName}.${gName}`);
              }
              if(nn!==gName&&(inst.portGroups||[]).some(x=>x.name===nn))throw new Error(`Group "${nn}" already exists on ${inst.instanceName}`);
              g.name=nn;
              g.locked=true;
              const sn=_runPeerSync(inst,op.syncPeers,ak);
              logs.push(`Renamed group ${inst.instanceName}.${gName} -> ${nn}${sn}`);
            }else if(action==='add_ports'){
              const gName=String(op.group||'').trim();
              const g=(inst.portGroups||[]).find(x=>x.name===gName);
              if(!g)throw new Error(`Port group not found: ${inst.instanceName}.${gName}`);
              if(!Array.isArray(op.ports)||op.ports.length===0)throw new Error('group_op(add_ports) requires non-empty ports array');
              const pSig=[...op.ports].map(String).sort().join(',');
              const ak=`port:add_ports:${gName}:${pSig}`;
              if(_wasSyncedOp(inst.id,ak)){logs.push(`Idempotent no-op: ports already added to ${inst.instanceName}.${gName} via sibling sync`);break;}
              for(const rawP of op.ports){
                const pn=String(rawP);
                if(!validPortSet.has(pn))throw new Error(`Port not found: ${inst.instanceName}.${pn}`);
                removeFromBuckets(pn);
                if(!g.portNames.includes(pn))g.portNames.push(pn);
              }
              g.locked=true;
              dissolveSmallAutoGroups();
              inst._subGroupClkRst?.();
              const sn=_runPeerSync(inst,op.syncPeers,ak);
              logs.push(`Added ${op.ports.length} port(s) to ${inst.instanceName}.${gName}${sn}`);
            }else if(action==='remove_ports'){
              const gName=String(op.group||'').trim();
              if(!Array.isArray(op.ports)||op.ports.length===0)throw new Error('group_op(remove_ports) requires non-empty ports array');
              const pSig=[...op.ports].map(String).sort().join(',');
              const ak=`port:remove_ports:${gName}:${pSig}`;
              const g=(inst.portGroups||[]).find(x=>x.name===gName);
              if(!g){
                if(_wasSyncedOp(inst.id,`port:dissolved:${gName}`)){logs.push(`Idempotent no-op: group ${inst.instanceName}.${gName} already dissolved via sibling sync`);break;}
                throw new Error(`Port group not found: ${inst.instanceName}.${gName}`);
              }
              if(_wasSyncedOp(inst.id,ak)){logs.push(`Idempotent no-op: ports already removed from ${inst.instanceName}.${gName} via sibling sync`);break;}
              const existingSet=new Set(g.portNames||[]);
              const rmSet=new Set(op.ports.map(String).filter(pn=>existingSet.has(pn)));
              g.portNames=g.portNames.filter(n=>!rmSet.has(n));
              for(const pn of rmSet)returnToBuckets(pn);
              let dissolved=false;
              if(g.portNames.length<2&&!g._userCreated&&g.origin!=='user'){
                const remPorts=[...g.portNames];
                const gIdx=inst.portGroups.indexOf(g);
                if(gIdx>=0)inst.portGroups.splice(gIdx,1);
                for(const rem of remPorts)returnToBuckets(rem);
                dissolved=true;
              }else{
                g.locked=true;
              }
              inst._subGroupClkRst?.();
              const sn=_runPeerSync(inst,op.syncPeers,dissolved?[ak,`port:dissolved:${gName}`]:ak);
              logs.push(`Removed ${rmSet.size} port(s) from ${inst.instanceName}.${gName}${sn}`);
            }else if(action==='split_slots'){
              const gName=String(op.group||'').trim();
              const N=Number(op.slotCount||0);
              const order=op.order==='msb'?'msb':'lsb';
              const ak=`port:split_slots:${gName}:${N}:${order}`;
              const gIdx=(inst.portGroups||[]).findIndex(x=>x.name===gName);
              if(gIdx<0){
                if(_wasSyncedOp(inst.id,ak)&&(inst.portGroups||[]).some(x=>x.slotMeta?.parentGroup===gName)){logs.push(`Idempotent no-op: ${inst.instanceName}.${gName} already split via sibling sync`);break;}
                throw new Error(`Port group not found: ${inst.instanceName}.${gName}`);
              }
              if(inst.portGroups[gIdx].slotMeta)throw new Error('Group "'+gName+'" is already split into virtual slots; call merge_slots first');
              if(!Number.isInteger(N)||N<2)throw new Error('group_op(split_slots) requires integer slotCount >= 2');
              const res=grouper.splitGroupIntoSlots(inst.portGroups[gIdx],inst.ports,inst.getEvalParams(),{slotCount:N,order,slotCountParam:op.slotCountParam||null,origin:'user',locked:true});
              if(!res)throw new Error(`Cannot split ${inst.instanceName}.${gName} into ${N} slots`);
              inst.portGroups.splice(gIdx,1,...res.slotGroups);
              for(const pn of res.leftover)returnToBuckets(pn);
              inst._subGroupClkRst?.();
              const sn=_runPeerSync(inst,op.syncPeers,ak);
              logs.push(`Split ${inst.instanceName}.${gName} into ${N} virtual slots (${order.toUpperCase()})${sn}`);
            }else if(action==='merge_slots'){
              const gName=String(op.group||'').trim();
              const g=(inst.portGroups||[]).find(x=>x.name===gName||x.slotMeta?.parentGroup===gName);
              if(!g||!g.slotMeta){
                if(_wasSyncedOp(inst.id,`port:merge_slots:${gName}`)&&(inst.portGroups||[]).some(x=>x.name===gName&&!x.slotMeta)){logs.push(`Idempotent no-op: ${inst.instanceName}.${gName} already merged via sibling sync`);break;}
                throw new Error(`Virtual slot group not found: ${inst.instanceName}.${gName}`);
              }
              const pk=g.slotMeta.parentGroup;
              const firstIdx=inst.portGroups.findIndex(x=>x.slotMeta?.parentGroup===pk);
              const merged={name:pk,role:g.role,protocol:g.protocol,family:g.family||null,origin:'user',locked:true,residualKey:g.residualKey||'',sigMap:{...(g.sigMap||{})},portNames:[...g.portNames]};
              inst.portGroups=inst.portGroups.filter(x=>x.slotMeta?.parentGroup!==pk);
              inst.portGroups.splice(firstIdx,0,merged);
              const sn=_runPeerSync(inst,op.syncPeers,[`port:merge_slots:${pk}`,`port:merge_slots:${gName}`]);
              logs.push(`Merged virtual slots of ${inst.instanceName}.${pk}${sn}`);
            }else if(action==='delete'){
              const gName=String(op.group||'').trim();
              const ak=`port:delete:${gName}`;
              const idx=(inst.portGroups||[]).findIndex(x=>x.name===gName);
              if(idx<0){
                if(_wasSyncedOp(inst.id,ak)){logs.push(`Idempotent no-op: group ${inst.instanceName}.${gName} already deleted via sibling sync`);break;}
                throw new Error(`Port group not found: ${inst.instanceName}.${gName}`);
              }
              const [removed]=inst.portGroups.splice(idx,1);
              for(const pn of removed.portNames||[])returnToBuckets(pn);
              inst._subGroupClkRst?.();
              const sn=_runPeerSync(inst,op.syncPeers,ak);
              logs.push(`Deleted group ${inst.instanceName}.${gName}${sn}`);
            }else{
              throw new Error(`Unknown group_op action: "${action}"`);
            }
            break;
          }
          case 'tie_group':{
            const t=_parseTarget(op.target,'target');
            const inst=_findInstanceByName(t.instName);
            const grp=(inst.portGroups||[]).find(g=>g.name===t.memberName);
            if(!grp)throw new Error(`Port group not found: ${op.target}`);
            const val=op.value===null||op.value===undefined?'':String(op.value).trim();
            if(!['0','1','float',''].includes(val))throw new Error(`Invalid tie_group value "${val}" (expected "0", "1", "float", or "")`);
            const wired=_wiredPortsFor(inst.id);
            if(!inst._ties)inst._ties={};
            if(!inst._tiesKind)inst._tiesKind={};
            let cnt=0;
            if(grp.slotMeta&&grp.slotMeta.portSlices){
              if(!inst._constSlices)inst._constSlices={};
              for(const pn of grp.portNames){
                const sl=grp.slotMeta.portSlices[pn];if(!sl)continue;
                const p=inst.getPort(pn);
                if(!p||p.direction==='interface')continue;
                if(val===''){
                  if(Array.isArray(inst._constSlices[pn])){
                    const b=inst._constSlices[pn].length;
                    inst._constSlices[pn]=inst._constSlices[pn].filter(x=>x.slice!==sl);
                    if(inst._constSlices[pn].length===0)delete inst._constSlices[pn];
                    if((inst._constSlices[pn]?.length||0)<b)cnt++;
                  }
                  if(Array.isArray(inst._sliceTopTies?.[pn])){
                    const b=inst._sliceTopTies[pn].length;
                    inst._sliceTopTies[pn]=inst._sliceTopTies[pn].filter(x=>x.slice!==sl);
                    if(inst._sliceTopTies[pn].length===0)delete inst._sliceTopTies[pn];
                    if((inst._sliceTopTies[pn]?.length||0)<b)cnt++;
                  }
                }else if(val==='0'||val==='1'){
                  if(p.direction!=='input')continue;
                  const hasWire=connections.some(c=>c.dstInst===inst.id&&c.dstPort===pn&&(!c.dstSlice||c.dstSlice===sl));
                  if(hasWire||inst._ties[pn]||(inst._sliceTopTies?.[pn]||[]).some(x=>x.slice===sl))continue;
                  if(!Array.isArray(inst._constSlices[pn]))inst._constSlices[pn]=[];
                  const exCs=inst._constSlices[pn].find(x=>x.slice===sl);
                  const svVal=val==='1'?"'1":"'0";
                  if(exCs)exCs.value=svVal;else inst._constSlices[pn].push({slice:sl,value:svVal});
                  cnt++;
                }
              }
            }else{
              for(const pn of grp.portNames){
                if(wired.has(pn))continue;
                const p=inst.getPort(pn);
                if(!p||p.direction==='interface')continue;
                const hasSlice=(inst._constSlices?.[pn]?.length>0)||(inst._sliceTopTies?.[pn]?.length>0);
                if(val===''){
                  if(inst._ties[pn]!==undefined){delete inst._ties[pn];delete inst._tiesKind[pn];cnt++;}
                }else if(val==='0'||val==='1'){
                  if(p.direction!=='input'||hasSlice)continue;
                  setTieValNoUpdate(inst,p,val);cnt++;
                }else if(val==='float'){
                  if(p.direction!=='output'||hasSlice||inst._exposeTop?.[pn])continue;
                  inst._ties[pn]='float';inst._tiesKind[pn]='F';cnt++;
                }
              }
            }
            logs.push(`Tied group ${op.target} = "${val||'clear'}" (${cnt} ports)`);
            break;
          }
          case 'promote_group_to_top':{
            const t=_parseTarget(op.target,'target');
            const inst=_findInstanceByName(t.instName);
            const grp=(inst.portGroups||[]).find(g=>g.name===t.memberName);
            if(!grp)throw new Error(`Port group not found: ${op.target}`);
            const wired=_wiredPortsFor(inst.id);
            if(!inst._ties)inst._ties={};
            if(!inst._tiesKind)inst._tiesKind={};
            const pfx=op.prefix!==undefined&&op.prefix!==null?String(op.prefix):'';
            if(pfx&&typeof _SV_ID_RE!=='undefined'&&!_SV_ID_RE.test(pfx)){
              throw new Error(`Invalid SV identifier prefix: "${pfx}"`);
            }
            let cnt=0;
            const usedTop=typeof _collectUsedTopNames==='function'?_collectUsedTopNames():new Set();
            if(grp.slotMeta&&grp.slotMeta.portSlices){
              if(!inst._sliceTopTies)inst._sliceTopTies={};
              const wiredSlices=new Set();
              const wiredFull=new Set();
              for(const c of connections){
                if(c.srcInst===inst.id){if(c.srcSlice)wiredSlices.add(c.srcPort+'::'+c.srcSlice);else wiredFull.add(c.srcPort);}
                if(c.dstInst===inst.id){if(c.dstSlice)wiredSlices.add(c.dstPort+'::'+c.dstSlice);else wiredFull.add(c.dstPort);}
              }
              for(const pn of grp.portNames){
                const sl=grp.slotMeta.portSlices[pn];
                if(!sl||wiredSlices.has(pn+'::'+sl)||wiredFull.has(pn)||inst._ties[pn]||(inst._constSlices?.[pn]||[]).some(x=>x.slice===sl))continue;
                const p=inst.getPort(pn);if(!p)continue;
                let topNm=pfx?(pfx+pn):`${typeof _topName==='function'?_topName(inst,p):`${inst.instanceName}_${pn}`}_s${grp.slotMeta.slotIndex}`;
                if(usedTop.has(topNm)){let k=1;while(usedTop.has(`${topNm}_${k}`))k++;topNm=`${topNm}_${k}`;}
                usedTop.add(topNm);
                if(!inst._sliceTopTies[pn])inst._sliceTopTies[pn]=[];
                const ex=inst._sliceTopTies[pn].find(x=>x.slice===sl);
                if(ex)ex.topName=topNm;else inst._sliceTopTies[pn].push({slice:sl,topName:topNm});
                cnt++;
              }
            }else{
              for(const pn of grp.portNames){
                const hasSlice=(inst._constSlices?.[pn]?.length>0)||(inst._sliceTopTies?.[pn]?.length>0);
                if(wired.has(pn)||hasSlice||inst._exposeTop?.[pn])continue;
                const p=inst.getPort(pn);if(!p)continue;
                let topNm=pfx?(pfx+pn):(typeof _allocUniqueTopName==='function'?_allocUniqueTopName(inst,p,usedTop):(typeof _topName==='function'?_topName(inst,p):`${inst.instanceName}_${pn}`));
                if(pfx&&typeof _allocUniqueTopName==='function')topNm=_allocUniqueTopName(inst,p,usedTop,topNm);
                inst._ties[pn]='top:'+topNm;
                inst._tiesKind[pn]='T';
                cnt++;
              }
            }
            logs.push(`Promoted group ${op.target} to top (${cnt} ports)`);
            break;
          }
          case 'tie_ports':{
            const pat=String(op.pattern||'').trim();
            if(!pat)throw new Error('tie_ports requires regex pattern');
            const re=new RegExp(pat,'i');
            const val=op.value===null||op.value===undefined?'':String(op.value).trim();
            const isSharedTop=/^top:[A-Za-z_][A-Za-z0-9_$]*$/.test(val);
            if(!['0','1','float','top',''].includes(val)&&!isSharedTop)throw new Error(`Invalid tie_ports value "${val}" (expected "0", "1", "float", "top", "top:<name>", or "")`);
            const targetList=Array.isArray(op.instances)&&op.instances.length>0
              ?op.instances.map(nm=>_findInstanceByName(nm))
              :Object.values(instances);
            let cnt=0;
            const usedTop=val==='top'?(typeof _collectUsedTopNames==='function'?_collectUsedTopNames():new Set()):null;
            for(const inst of targetList){
              const wired=_wiredPortsFor(inst.id);
              if(!inst._ties)inst._ties={};
              if(!inst._tiesKind)inst._tiesKind={};
              for(const p of inst.ports){
                const hasSlice=(inst._constSlices?.[p.name]?.length>0)||(inst._sliceTopTies?.[p.name]?.length>0);
                if(wired.has(p.name)||p.direction==='interface'||(val!==''&&(hasSlice||!!inst._exposeTop?.[p.name])))continue;
                if(!re.test(p.name)&&!re.test(`${inst.instanceName}.${p.name}`))continue;
                if(val===''){
                  if(inst._ties[p.name]!==undefined){delete inst._ties[p.name];delete inst._tiesKind[p.name];cnt++;}
                }else if(val==='0'||val==='1'){
                  if(p.direction!=='input')continue;
                  setTieValNoUpdate(inst,p,val);cnt++;
                }else if(val==='float'){
                  if(p.direction!=='output')continue;
                  inst._ties[p.name]='float';inst._tiesKind[p.name]='F';cnt++;
                }else if(val==='top'){
                  const tn=typeof _allocUniqueTopName==='function'?_allocUniqueTopName(inst,p,usedTop):(typeof _topName==='function'?_topName(inst,p):`${inst.instanceName}_${p.name}`);
                  inst._ties[p.name]='top:'+tn;inst._tiesKind[p.name]='T';cnt++;
                }else if(isSharedTop){
                  if(p.direction!=='input'&&p.direction!=='inout')continue;
                  inst._ties[p.name]=val;inst._tiesKind[p.name]='T';cnt++;
                }
              }
            }
            logs.push(`Batch tied ${cnt} port(s) matching /${pat}/ = "${val||'clear'}"`);
            break;
          }
          case 'set_const_slices':{
            const t=_parseTarget(op.target,'target');
            const inst=_findInstanceByName(t.instName);
            const port=inst.getPort(t.memberName);
            if(!port)throw new Error(`Port not found: ${op.target}`);
            if(port.direction!=='input')throw new Error(`set_const_slices requires input port: ${op.target}`);
            if(!Array.isArray(op.slices))throw new Error('set_const_slices requires slices array');
            const _checkSlice=s=>typeof _isValidSliceExpr==='function'?_isValidSliceExpr(s):/^(?:\[\s*[^:\]]+(?:\s*:\s*[^\]]+)?\s*\])+$/.test(String(s));
            const cleaned=op.slices.map(s=>({slice:String(s?.slice||'').trim(),value:String(s?.value||'').trim()})).filter(s=>s.slice&&s.value);
            for(const cs of cleaned){
              if(!_checkSlice(cs.slice))throw new Error(`Invalid slice in set_const_slices: "${cs.slice}"`);
            }
            if(cleaned.length>0){
              if(inst._ties?.[port.name]){
                throw new Error(`Port ${op.target} has full-port tie "${inst._ties[port.name]}"; clear tie before setting const slices`);
              }
              const hasFullWire=connections.some(c=>(c.dstInst===inst.id&&c.dstPort===port.name&&!c.dstSlice)||(c.srcInst===inst.id&&c.srcPort===port.name&&!c.srcSlice));
              if(hasFullWire){
                throw new Error(`Port ${op.target} already has a full-port wire; disconnect it before setting const slices`);
              }
            }
            if(!inst._constSlices)inst._constSlices={};
            if(cleaned.length===0)delete inst._constSlices[port.name];
            else inst._constSlices[port.name]=cleaned;
            logs.push(`Set ${cleaned.length} const slice(s) on ${op.target}`);
            break;
          }
          case 'set_dst_fill':{
            const t=_parseTarget(op.target,'target');
            const inst=_findInstanceByName(t.instName);
            const port=inst.getPort(t.memberName);
            if(!port)throw new Error(`Port not found: ${op.target}`);
            if(port.direction!=='input')throw new Error(`set_dst_fill requires input port: ${op.target}`);
            const fill=String(op.fill??'0').trim();
            if(fill!=='0'&&fill!=='1')throw new Error('set_dst_fill requires fill "0" or "1"');
            if(!inst._dstDefaultFill)inst._dstDefaultFill={};
            inst._dstDefaultFill[port.name]=fill;
            logs.push(`Set dst default fill on ${op.target} = ${fill}`);
            break;
          }
          case 'delete_wrapper':{
            const wKey=String(op.name||'').trim();
            const wIdx=(wrappers||[]).findIndex(x=>x.instanceName===wKey||x.name===wKey||x.id===wKey);
            if(wIdx<0)throw new Error(`Wrapper not found: ${wKey}`);
            const w=wrappers[wIdx];
            const hadParams=Array.isArray(w.params)&&w.params.length>0;
            const affectedIds=[...(w.instances||[])];
            for(const cw of wrappers){
              if(cw.parent===w.id)cw.parent=w.parent||null;
            }
            wrappers.splice(wIdx,1);
            if(typeof selectedWrapper!=='undefined'&&selectedWrapper&&selectedWrapper.id===w.id)selectedWrapper=null;
            if(typeof rebuildWrapperHierarchy==='function')rebuildWrapperHierarchy();
            if(hadParams){
              for(const iid of affectedIds)instances[iid]?.invalidateMeta?.();
            }
            logs.push(`Deleted wrapper ${w.name} (${w.instanceName})`);
            break;
          }
          case 'edit_wrapper':{
            const wKey=String(op.name||'').trim();
            const w=(wrappers||[]).find(x=>x.instanceName===wKey||x.name===wKey||x.id===wKey);
            if(!w)throw new Error(`Wrapper not found: ${wKey}`);
            if(op.newName!==undefined&&String(op.newName).trim()){
              const nn=String(op.newName).trim();
              if(typeof _SV_ID_RE!=='undefined'&&!_SV_ID_RE.test(nn))throw new Error(`Invalid SV identifier for wrapper module: "${nn}"`);
              w.name=nn;
            }
            if(op.newInstanceName!==undefined&&String(op.newInstanceName).trim()){
              w.instanceName=_assertUniqueInstName(op.newInstanceName,w.id);
            }
            if(op.collapsed!==undefined)w.collapsed=!!op.collapsed;
            if(op.params!==undefined){
              w.params=Array.isArray(op.params)
                ?op.params.map(p=>({name:String(p.name),default:String(p.default??p.value??'1')}))
                :(op.params&&typeof op.params==='object'?Object.entries(op.params).map(([k,v])=>({name:k,default:String(v)})):[]);
              if(new Set(w.params.map(p=>p.name)).size!==w.params.length)throw new Error('Duplicate wrapper parameter');
              for(const prm of w.params){
                if(typeof _SV_ID_RE!=='undefined'&&!_SV_ID_RE.test(prm.name))throw new Error(`Invalid SV parameter name: "${prm.name}"`);
              }
              for(const iid of (w.instances||[]))instances[iid]?.invalidateMeta?.();
            }
            if(op.portRenames&&typeof op.portRenames==='object'){
              // [v3.7 P2-02] Accept both autoName (w_inst_port) and inst.port keys; warn on unmatched keys
              const {validAuto,resolve}=_wrapperRenameKeys(w);
              const unmatched=[];
              if(!w.portRenames)w.portRenames={};
              for(const [k,v] of Object.entries(op.portRenames)){
                const mappedKey=resolve(k);
                if(!validAuto.has(mappedKey))unmatched.push(k);
                const cleanV=v===null||v===undefined?'':String(v).trim();
                if(cleanV&&typeof _SV_ID_RE!=='undefined'&&!_SV_ID_RE.test(cleanV))throw new Error(`Invalid SV port rename identifier: "${cleanV}"`);
                if(!cleanV||cleanV===mappedKey)delete w.portRenames[mappedKey];
                else w.portRenames[mappedKey]=cleanV;
              }
              const boundaryError=_boundaryNameError(w);
              if(boundaryError)throw new Error(boundaryError);
              if(unmatched.length>0){
                opResults.push({index:i,op:'edit_wrapper',wrapper:w.instanceName,warnings:[`portRenames key(s) did not match current boundary ports: ${unmatched.join(', ')}`]});
              }
            }
            logs.push(`Updated wrapper ${w.name} (${w.instanceName})`);
            break;
          }
          case 'unpack_wrap':{
            const inst=_findInstanceByName(op.name);
            if(typeof unpackWrapToLocal!=='function')throw new Error('unpackWrapToLocal not available');
            const ok=unpackWrapToLocal(inst.id,{skipSnapshot:true,deferRender:true});
            if(!ok)throw new Error(`Failed to unpack wrap instance: ${op.name}`);
            logs.push(`Unpacked wrap instance ${op.name} into local wrapper`);
            break;
          }
          case 'expand_struct':{
            const t=_parseTarget(op.target,'target');
            const inst=_findInstanceByName(t.instName);
            const port=inst.getPort(t.memberName);
            if(!port)throw new Error(`Port not found: ${op.target}`);
            if(parser.getStruct?.(port.type)?.hasUnsupportedFields)throw new Error('Cannot expand struct with unsupported fields: '+port.type);
            if(typeof _expandStructPortToUserMod!=='function')throw new Error('expand_struct helper not available');
            const created=_expandStructPortToUserMod(inst.id,port.name,inst.x+260,inst.y,{skipSnapshot:true,name:op.name});
            if(!created)throw new Error(`Failed to expand struct port ${op.target} (not a known packed struct)`);
            opResults.push({index:i,op:'expand_struct',target:op.target,createdInstance:created.instanceName,createdModule:created.moduleName});
            logs.push(`Expanded struct ${op.target} -> ${created.instanceName} (${created.moduleName})`);
            break;
          }
          case 'clear_group_conns':{
            const t=_parseTarget(op.target,'target');
            const inst=_findInstanceByName(t.instName);
            const grp=(inst.portGroups||[]).find(g=>g.name===t.memberName);
            if(!grp)throw new Error(`Port group not found: ${op.target}`);
            const pSet=new Set(grp.portNames||[]);
            const slotSlices=grp.slotMeta?.portSlices||null;
            const removed=[],keep=[];
            for(const c of connections){
              const hitSrc=c.srcInst===inst.id&&pSet.has(c.srcPort)&&(!slotSlices||(c.srcSlice||null)===slotSlices[c.srcPort]);
              const hitDst=c.dstInst===inst.id&&pSet.has(c.dstPort)&&(!slotSlices||(c.dstSlice||null)===slotSlices[c.dstPort]);
              if(hitSrc||hitDst)removed.push(c);
              else keep.push(c);
            }
            connections=keep;
            for(const rc of removed){
              if(rc.id===selectedConnId)selectedConnId=null;
              if(rc.dstSlice&&typeof _cleanupOrphanConstSlices==='function')_cleanupOrphanConstSlices(rc.dstInst,rc.dstPort);
            }
            logs.push(`Cleared ${removed.length} connection(s) on group ${op.target}`);
            break;
          }
          case 'expand_interface':{
            const mode=String(op.mode||'single').trim().toLowerCase();
            if(mode==='single'){
              const t=_parseTarget(op.target,'target');
              const inst=_findInstanceByName(t.instName);
              const port=inst.getPort(t.memberName);
              if(!port||port.direction!=='interface')throw new Error(`Interface port not found: ${op.target}`);
              const created=_expandSingleInterfaceToUserMod(inst.id,port.name,inst.x+260,inst.y,{skipSnapshot:true,name:op.name});
              if(!created)throw new Error(`Failed to expand interface ${op.target} (unknown or bare modport)`);
              opResults.push({index:i,op:'expand_interface',mode:'single',target:op.target,createdInstance:created.instanceName,createdModule:created.moduleName});
              logs.push(`Expanded interface ${op.target} -> ${created.instanceName} (${created.moduleName})`);
            }else if(mode==='dual'){
              const s=_parseTarget(op.src,'src');
              const d=_parseTarget(op.dst,'dst');
              const si=_findInstanceByName(s.instName);
              const di=_findInstanceByName(d.instName);
              const sp=si.getPort(s.memberName),dp=di.getPort(d.memberName);
              if(!sp||sp.direction!=='interface')throw new Error(`Interface port not found: ${op.src}`);
              if(!dp||dp.direction!=='interface')throw new Error(`Interface port not found: ${op.dst}`);
              const existing=connections.find(c=>
                (c.srcInst===si.id&&c.srcPort===sp.name&&c.dstInst===di.id&&c.dstPort===dp.name)||
                (c.srcInst===di.id&&c.srcPort===dp.name&&c.dstInst===si.id&&c.dstPort===sp.name)
              );
              const beforeIds=new Set(Object.keys(instances));
              const connObj=existing||{id:'__tmp_dual__',srcInst:si.id,srcPort:sp.name,dstInst:di.id,dstPort:dp.name};
              const expRes=_expandDualInterfaceConn(connObj,{skipSnapshot:true,name:op.name});
              if(!expRes?.ok)throw new Error(expRes?.error||`Failed to dual-expand interface ${op.src} <-> ${op.dst}`);
              const createdInsts=Object.values(instances).filter(x=>!beforeIds.has(x.id)).map(x=>x.instanceName);
              opResults.push({index:i,op:'expand_interface',mode:'dual',src:op.src,dst:op.dst,createdInstances:createdInsts});
              logs.push(`Dual-expanded interface ${op.src} <-> ${op.dst} via ${createdInsts.join(' & ')}`);
            }else{
              throw new Error(`Invalid expand_interface mode "${mode}" (expected "single" or "dual")`);
            }
            break;
          }
          case 'create_user_module':{
            const modName=String(op.name||'').trim();
            if(!modName)throw new Error('create_user_module requires name');
            if(typeof _SV_ID_RE!=='undefined'&&!_SV_ID_RE.test(modName))throw new Error(`Invalid SV identifier for module: "${modName}"`);
            if(!Array.isArray(op.ports))throw new Error('create_user_module requires ports array');
            const key='__user__::'+modName;
            if(parser.modules[key])throw new Error(`User module "${modName}" already exists`);
            const _VALID_PORT_DIRS=new Set(['input','output','inout','interface']);
            const seenPorts=new Set();
            const ports=op.ports.map(p=>{
              const pn=String(p?.name||'').trim();
              if(!pn)throw new Error('User module port requires name');
              if(typeof _SV_ID_RE!=='undefined'&&!_SV_ID_RE.test(pn))throw new Error(`Invalid SV identifier for port: "${pn}"`);
              if(seenPorts.has(pn))throw new Error(`Duplicate port "${pn}" in create_user_module`);
              seenPorts.add(pn);
              const dir=p.direction!==undefined&&p.direction!==null?String(p.direction).trim():'input';
              if(!_VALID_PORT_DIRS.has(dir))throw new Error(`Invalid port direction "${dir}" on "${pn}" (expected input|output|inout|interface)`);
              return {
                name:pn,
                direction:dir,
                width:p.width||'',
                dimensions:Array.isArray(p.dimensions)?p.dimensions.map(String):[],
                type:p.type||'',
                isClk:grouper._isClock(pn),
                isRst:grouper._isReset(pn),
                ifType:p.ifType||'',
                ifModport:p.ifModport||'',
              };
            });
            const modParams=_userModuleParams(op.params);
            const modImports=Array.isArray(op.imports)?op.imports.map(s=>String(s).trim()).filter(Boolean):[];
            const mod={name:modName,filename:'__user__',params:modParams,imports:modImports,ports,key,source:`// User-defined module: ${modName}`};
            parser.modules[key]=mod;
            const idx=Object.keys(instances).length;
            const x=typeof op.x==='number'&&isFinite(op.x)?op.x:80+(idx%4)*320;
            const y=typeof op.y==='number'&&isFinite(op.y)?op.y:80+Math.floor(idx/4)*260;
            const inst=new Instance(mod,x,y);
            inst.instanceName=op.instanceName?_assertUniqueInstName(op.instanceName,inst.id):inst._autoName(modName);
            if(typeof op.content==='string')setUserModuleBody(inst,op.content);
            inst.autoGroupProtocols();
            instances[inst.id]=inst;
            if(typeof assignToWrapper==='function')assignToWrapper(inst,{deferRender:true});
            logs.push(`Created user module ${modName} as ${inst.instanceName}`);
            break;
          }
          case 'edit_user_module':{
            const targetNm=String(op.name||'').trim();
            if(!targetNm)throw new Error('edit_user_module requires name');
            let modKey=parser.modules['__user__::'+targetNm]?('__user__::'+targetNm):null;
            if(!modKey){
              const byInst=Object.values(instances).find(x=>x.moduleKey.startsWith('__user__::')&&(x.instanceName===targetNm||x.moduleName===targetNm));
              if(byInst)modKey=byInst.moduleKey;
            }
            const mod=modKey?parser.modules[modKey]:null;
            if(!mod)throw new Error(`User module not found: ${targetNm}`);
            const affectedInsts=Object.values(instances).filter(x=>x.moduleKey===modKey);
            const _VALID_PORT_DIRS=new Set(['input','output','inout','interface']);
            if(op.imports!==undefined){
              mod.imports=Array.isArray(op.imports)?op.imports.map(s=>String(s).trim()).filter(Boolean):[];
            }
            if(op.params!==undefined){
              const oldDefs=new Map(mod.params.map(p=>[p.name,p.default??p.value]));
              mod.params=_userModuleParams(op.params);
              for(const inst of affectedInsts){
                inst.params=Object.fromEntries(mod.params.map(p=>{
                  const cur=inst.params?.[p.name];
                  return [p.name,cur===undefined||cur===oldDefs.get(p.name)?p.default:cur];
                }));
              }
            }
            if(Array.isArray(op.removePorts)&&op.removePorts.length>0){
              const rmSet=new Set(op.removePorts.map(s=>String(s||'').trim()).filter(Boolean));
              mod.ports=(mod.ports||[]).filter(p=>!rmSet.has(p.name));
              for(const inst of affectedInsts){
                inst.ports=(inst.ports||[]).filter(p=>!rmSet.has(p.name));
                inst.clocks=(inst.clocks||[]).filter(n=>!rmSet.has(n));
                inst.resets=(inst.resets||[]).filter(n=>!rmSet.has(n));
                inst.ungroupedPorts=(inst.ungroupedPorts||[]).filter(n=>!rmSet.has(n));
                inst.portGroups=(inst.portGroups||[]).filter(g=>{
                  g.portNames=(g.portNames||[]).filter(n=>!rmSet.has(n));
                  return g.portNames.length>=2||g._userCreated||g.locked;
                });
                if(Array.isArray(inst.clockGroups)){
                  inst.clockGroups=inst.clockGroups
                    .map(g=>({...g,portNames:(g.portNames||[]).filter(n=>!rmSet.has(n))}))
                    .filter(g=>g.portNames.length>=2||g._userCreated);
                  if(inst.clockGroups.length===0)inst.clockGroups=null;
                }
                if(Array.isArray(inst.resetGroups)){
                  inst.resetGroups=inst.resetGroups
                    .map(g=>({...g,portNames:(g.portNames||[]).filter(n=>!rmSet.has(n))}))
                    .filter(g=>g.portNames.length>=2||g._userCreated);
                  if(inst.resetGroups.length===0)inst.resetGroups=null;
                }
                for(const prop of ['_ties','_tiesKind','_exposeTop','_constSlices','_sliceTopTies','_dstDefaultFill','_portOverrides']){
                  if(!inst[prop])continue;
                  for(const pn of rmSet)delete inst[prop][pn];
                }
                for(let ci=connections.length-1;ci>=0;ci--){
                  const c=connections[ci];
                  if((c.srcInst===inst.id&&rmSet.has(c.srcPort))||(c.dstInst===inst.id&&rmSet.has(c.dstPort))){
                    if(typeof selectedConnId!=='undefined'&&selectedConnId===c.id)selectedConnId=null;
                    connections.splice(ci,1);
                    if(c.dstSlice&&typeof _cleanupOrphanConstSlices==='function')_cleanupOrphanConstSlices(c.dstInst,c.dstPort);
                  }
                }
              }
            }
            if(Array.isArray(op.addPorts)&&op.addPorts.length>0){
              const existingNames=new Set((mod.ports||[]).map(p=>p.name));
              for(const p of op.addPorts){
                const pn=String(p?.name||'').trim();
                if(!pn)throw new Error('addPorts entry requires name');
                if(typeof _SV_ID_RE!=='undefined'&&!_SV_ID_RE.test(pn))throw new Error(`Invalid SV identifier for port: "${pn}"`);
                if(existingNames.has(pn))throw new Error(`Port "${pn}" already exists on ${mod.name}`);
                existingNames.add(pn);
                const dir=p.direction!==undefined&&p.direction!==null?String(p.direction).trim():'input';
                if(!_VALID_PORT_DIRS.has(dir))throw new Error(`Invalid port direction "${dir}" on "${pn}"`);
                const np={
                  name:pn,direction:dir,width:p.width||'',
                  dimensions:Array.isArray(p.dimensions)?p.dimensions.map(String):[],
                  type:p.type||'',isClk:grouper._isClock(pn),isRst:grouper._isReset(pn),
                  ifType:p.ifType||'',ifModport:p.ifModport||'',
                };
                mod.ports.push({...np});
                for(const inst of affectedInsts){
                  inst.ports.push({...np});
                  if(np.isClk)inst.clocks.push(pn);
                  else if(np.isRst)inst.resets.push(pn);
                  else inst.ungroupedPorts.push(pn);
                }
              }
            }
            if(Array.isArray(op.updatePorts)&&op.updatePorts.length>0){
              for(const up of op.updatePorts){
                const pn=String(up?.name||'').trim();
                const mp=(mod.ports||[]).find(p=>p.name===pn);
                if(!mp)throw new Error(`Port "${pn}" not found on ${mod.name}`);
                if(up.direction!==undefined){
                  const dir=String(up.direction).trim();
                  if(!_VALID_PORT_DIRS.has(dir))throw new Error(`Invalid port direction "${dir}" on "${pn}"`);
                  if(dir!==mp.direction)for(const inst of affectedInsts)_cleanDirectionBindings(inst,pn,dir);
                  mp.direction=dir;
                }
                if(up.width!==undefined)mp.width=up.width||'';
                if(up.dimensions!==undefined)mp.dimensions=Array.isArray(up.dimensions)?up.dimensions.map(String):[];
                if(up.type!==undefined)mp.type=up.type||'';
                if(up.ifType!==undefined)mp.ifType=up.ifType||'';
                if(up.ifModport!==undefined)mp.ifModport=up.ifModport||'';
                for(const inst of affectedInsts){
                  const ip=inst.getPort(pn);
                  if(ip)Object.assign(ip,{direction:mp.direction,width:mp.width,dimensions:[...(mp.dimensions||[])],type:mp.type,ifType:mp.ifType,ifModport:mp.ifModport});
                }
              }
            }
            if(typeof op.content==='string'){
              if(affectedInsts.length)setUserModuleBody(affectedInsts[0],op.content);
              else mod.userContent=op.content;
            }
            if(affectedInsts.length>0&&typeof syncUserModuleInstances==='function'){
              syncUserModuleInstances(affectedInsts[0]);
            }else{
              for(const inst of affectedInsts){inst.invalidateMeta?.();}
            }
            if(typeof refreshConnectionWarnings==='function')refreshConnectionWarnings();
            logs.push(`Updated user module ${mod.name} (${affectedInsts.length} instance(s))`);
            break;
          }
          case 'wrap':{
            const wName=String(op.name||'').trim();
            if(!wName)throw new Error('wrap requires name');
            if(typeof _SV_ID_RE!=='undefined'&&!_SV_ID_RE.test(wName))throw new Error(`Invalid SV identifier for wrapper module: "${wName}"`);
            if(!Array.isArray(op.instances)||op.instances.length===0)throw new Error('wrap requires non-empty instances array');
            const instObjs=op.instances.map(nm=>_findInstanceByName(nm));
            const instIds=new Set(instObjs.map(o=>o.id));
            let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
            for(const o of instObjs){
              minX=Math.min(minX,o.x);minY=Math.min(minY,o.y);
              maxX=Math.max(maxX,o.x+240);maxY=Math.max(maxY,o.y+120);
            }
            const wInstName=_assertUniqueInstName(String(op.instanceName||('u_'+wName.toLowerCase().replace(/[^a-z0-9_]/g,'_'))).trim());
            const wParams=Array.isArray(op.params)
              ?op.params.map(p=>({name:String(p.name),default:String(p.default??p.value??'1')}))
              :(op.params&&typeof op.params==='object'
                ?Object.entries(op.params).map(([k,v])=>({name:k,default:String(v)}))
                :[]);
            if(new Set(wParams.map(p=>p.name)).size!==wParams.length)throw new Error('Duplicate wrapper parameter');
            for(const prm of wParams){
              if(typeof _SV_ID_RE!=='undefined'&&!_SV_ID_RE.test(prm.name))throw new Error(`Invalid SV parameter name: "${prm.name}"`);
            }
            const cleanRenames={};
            for(const [rk,rv] of Object.entries(op.portRenames||{})){
              const cv=rv===null||rv===undefined?'':String(rv).trim();
              if(cv&&typeof _SV_ID_RE!=='undefined'&&!_SV_ID_RE.test(cv))throw new Error(`Invalid SV port rename identifier: "${cv}"`);
              if(cv)cleanRenames[rk]=cv;
            }
            const w={
              id:typeof _allocWrapId==='function'?_allocWrapId():('wrap_'+(++wrapperIdCounter)),
              name:wName,
              instanceName:wInstName,
              parent:null,
              x:minX-30,y:minY-44,
              w:Math.max(240,maxX-minX+60),
              h:Math.max(140,maxY-minY+74),
              instances:instIds,
              collapsed:!!op.collapsed,
              portRenames:{},
              params:wParams,
            };
            if(Object.keys(cleanRenames).length){
              const {validAuto,resolve}=_wrapperRenameKeys(w);
              const unmatched=[];
              for(const [key,value] of Object.entries(cleanRenames)){
                const mappedKey=resolve(key);
                if(!validAuto.has(mappedKey))unmatched.push(key);
                w.portRenames[mappedKey]=value;
              }
              if(unmatched.length)opResults.push({index:i,op:'wrap',wrapper:w.instanceName,warnings:['portRenames key(s) did not match current boundary ports: '+unmatched.join(', ')]});
            }
            const boundaryError=_boundaryNameError(w);
            if(boundaryError)throw new Error(boundaryError);
            wrappers.push(w);
            if(typeof rebuildWrapperHierarchy==='function')rebuildWrapperHierarchy();
            if(wParams.length>0){for(const o of instObjs)o.invalidateMeta?.();}
            logs.push(`Wrapped ${instObjs.length} instance(s) into ${w.name} (${w.instanceName})`);
            break;
          }
          case 'set_top_config':{
            if(op.topName!==undefined&&String(op.topName).trim()){
              const tn=String(op.topName).trim();
              if(typeof _SV_ID_RE!=='undefined'&&!_SV_ID_RE.test(tn))throw new Error(`Invalid SV identifier for top module: "${tn}"`);
              confTopName=tn;
            }
            if(op.unconnInput!==undefined){
              const um=String(op.unconnInput).trim().toLowerCase();
              if(!['empty','tie','block'].includes(um))throw new Error(`Invalid unconnInput "${um}" (expected empty, tie, or block)`);
              if(typeof confUnconnInput!=='undefined')confUnconnInput=um;
            }
            if(op.exportPortOrder!==undefined){
              const pm=String(op.exportPortOrder).trim().toLowerCase();
              if(!['decl','group'].includes(pm))throw new Error(`Invalid exportPortOrder "${pm}" (expected decl or group)`);
              if(typeof confExportPortOrder!=='undefined')confExportPortOrder=pm;
            }
            if(op.topParams!==undefined){
              let nextTP=[];
              if(Array.isArray(op.topParams)){
                nextTP=op.topParams.map(p=>({name:String(p.name),default:String(p.default??p.value??'1')}));
              }else if(op.topParams&&typeof op.topParams==='object'){
                nextTP=Object.entries(op.topParams).map(([k,v])=>({name:k,default:String(v)}));
              }else if(typeof op.topParams==='string'&&typeof _parseTopParamsText==='function'){
                nextTP=_parseTopParamsText(op.topParams);
              }
              for(const prm of nextTP){
                if(typeof _SV_ID_RE!=='undefined'&&!_SV_ID_RE.test(prm.name))throw new Error(`Invalid SV top parameter name: "${prm.name}"`);
              }
              if(new Set(nextTP.map(p=>p.name)).size!==nextTP.length)throw new Error('Duplicate top parameter');
              confTopParams=nextTP;
              for(const inst of Object.values(instances))inst.invalidateMeta?.();
            }
            if(op.defines!==undefined){
              const prevDefines=confDefines;
              confDefines=String(op.defines||'');
              parser.setDefines?.(confDefines);
              if(prevDefines!==confDefines&&Object.keys(parser.sourceFiles||{}).length>0){
                if(typeof parser.reparseAllSources==='function')parser.reparseAllSources(confDefines);
                if(typeof autoGroupAll==='function')autoGroupAll(true,{deferRender:true});
              }else{
                for(const inst of Object.values(instances))inst.invalidateMeta?.();
              }
            }
            confDirty=true;
            logs.push(`Updated top config (${confTopName})`);
            break;
          }
          case 'layout':{
            if(op.direction==='lr'||op.direction==='tb')confLayoutDir=op.direction;
            if(['compact','normal','spacious'].includes(op.density))confLayoutDensity=op.density;
            if(Array.isArray(op.scope)&&op.scope.length===1){
              _findInstanceByName(op.scope[0]);
              logs.push(`Skipped layout: scope has only 1 instance ("${op.scope[0]}"); pass 2+ instances or omit scope for full layout`);
              break;
            }
            const prevSelId=selectedId,prevMulti=new Set(multiSelected),prevSelWrap=selectedWrapper;
            if(Array.isArray(op.scope)&&op.scope.length>=2){
              const scopeObjs=op.scope.map(nm=>_findInstanceByName(nm));
              selectedId=null;selectedWrapper=null;
              multiSelected=new Set(scopeObjs.map(o=>o.id));
            }else{
              selectedId=null;selectedWrapper=null;multiSelected=new Set();
            }
            if(typeof autoLayoutCanvas==='function')fitAfterLayout=autoLayoutCanvas({skipSnapshot:true,deferRender:true,silent:dryRun})===true;
            selectedId=prevSelId;multiSelected=prevMulti;selectedWrapper=prevSelWrap;
            logs.push(`Ran layered layout (${confLayoutDir}, ${confLayoutDensity})`);
            break;
          }
          default:
            throw new Error(`Unknown op: "${op.op}"`);
        }
        applied++;
      }

      if(wrappers.length&&ops.some(o=>['instantiate','create_user_module','delete_instance'].includes(o.op)))rebuildWrapperHierarchy();
      if(typeof refreshConnectionWarnings==='function')refreshConnectionWarnings();
      const afterErrs=_collectStructuredErrors();
      const afterKeySet=new Set(afterErrs.all.map(e=>`${e.type}|${e.msg}`));
      // [v3.7 P2-01] Keep all blocking errors; summarize warnings + cap samples to 10 to avoid LLM context bloat
      const newBlocking=afterErrs.blocking.filter(e=>!beforeKeySet.has(`${e.type}|${e.msg}`));
      const newWarningsAll=afterErrs.warnings.filter(e=>!beforeKeySet.has(`${e.type}|${e.msg}`));
      const warningSummary={};
      for(const w of afterErrs.warnings)warningSummary[w.type]=(warningSummary[w.type]||0)+1;
      const newErrors=[...newBlocking,...newWarningsAll.slice(0,10)];
      const resolvedErrors=beforeErrs.all.filter(e=>!afterKeySet.has(`${e.type}|${e.msg}`)).length;

      if(dryRun){
        restoreAll();
        const resObj={
          ok:true,
          dryRun:true,
          applied,
          logs,
          errorsBefore:beforeErrs.blocking.length,
          errorsAfter:afterErrs.blocking.length,
          warningsBefore:beforeErrs.warnings.length,
          warningsAfter:afterErrs.warnings.length,
          warningSummary,
          newErrors,
          ...(newWarningsAll.length>10?{newWarningsOmitted:newWarningsAll.length-10}:{}),
          resolvedErrors,
        };
        if(opResults.length)resObj.opResults=opResults;
        return resObj;
      }

      undoStack.push(rollback);redoStack=[];
      if(typeof MAX_UNDO==='number'&&undoStack.length>MAX_UNDO)undoStack.shift();
      if(typeof _isDirty!=='undefined')_isDirty=true;
      if(typeof _scheduleAutoSave==='function')_scheduleAutoSave();
      if(typeof updateUndoButtons==='function')updateUndoButtons();
      if(typeof refreshModuleList==='function')refreshModuleList();
      if(typeof renderAllInstances==='function')renderAllInstances();
      if(fitAfterLayout&&typeof _fitView==='function'&&typeof canvasWrap!=='undefined')_fitView();
      if(typeof updateProps==='function')updateProps();
      if(typeof renderOutline==='function')renderOutline();
      if(typeof scanErrors==='function')scanErrors();
      const resObj={
        ok:true,
        dryRun:false,
        applied,
        logs,
        errorsBefore:beforeErrs.blocking.length,
        errorsAfter:afterErrs.blocking.length,
        warningsBefore:beforeErrs.warnings.length,
        warningsAfter:afterErrs.warnings.length,
        warningSummary,
        newErrors,
        ...(newWarningsAll.length>10?{newWarningsOmitted:newWarningsAll.length-10}:{}),
        resolvedErrors,
      };
      if(opResults.length)resObj.opResults=opResults;
      if(confDirty&&typeof _saveConf==='function')_saveConf();
      return resObj;
    }catch(err){
      restoreAll();
      return {
        ok:false,
        dryRun,
        applied,
        error:err.message||String(err),
        logs,
      };
    }finally{
      if(dryRun){
        ({instances,connections,wrappers,multiSelected,selectedWrapper}=original);
        _micaPreview=false;
      }
    }
  }

  function _uint8ToBase64(bytes){
    let bin='';
    const chunk=0x8000;
    for(let i=0;i<bytes.length;i+=chunk){
      bin+=String.fromCharCode.apply(null,bytes.subarray(i,i+chunk));
    }
    return btoa(bin);
  }

  function _exportArtifacts(opts={}){
    try{
      if(Object.keys(instances||{}).length===0)return {ok:false,error:'No instances on canvas to export.'};
      const topName=String(opts?.topName||(typeof confTopName!=='undefined'?confTopName:'soc_top')).trim()||'soc_top';
      if(!opts?.force){
        const errs=_collectStructuredErrors(topName);
        if(errs.blocking.length>0){
          return {
            ok:false,
            error:`Blocked by ${errs.blocking.length} blocking error(s)`,
            blockingCount:errs.blocking.length,
            blockingErrors:errs.blocking.slice(0,5),
          };
        }
      }
      if(opts?.topName&&typeof _SV_ID_RE!=='undefined'&&!_SV_ID_RE.test(topName)){
        return {ok:false,error:`Invalid SV identifier for topName: "${topName}"`};
      }
      const sv=_genExportVerilog(topName);
      const files={};
      const blocks=typeof _splitSvModuleBlocks==='function'
        ?_splitSvModuleBlocks(sv)
        :sv.split(/(?=(?:^|\n)\s*module\s+\w+\b)/m).filter(b=>b.trim()).map(b=>{const m=b.match(/^\s*module\s+(\w+)/m);return {name:m?m[1]:'unnamed',content:b};});
      for(const block of blocks){
        const file=(block.name||'unnamed')+'.sv';
        if(Object.hasOwn(files,file))throw new Error('Duplicate generated file: '+file);
        files[file]=block.content;
      }
      let micaJson=null;
      if(typeof _buildWorkspacePayload==='function'){
        const prevTop=typeof confTopName!=='undefined'?confTopName:undefined;
        try{
          if(typeof confTopName!=='undefined')confTopName=topName;
          micaJson=_buildWorkspacePayload(true);
        }finally{
          if(typeof confTopName!=='undefined'&&prevTop!==undefined)confTopName=prevTop;
        }
        if(micaJson&&opts?.diskMeta&&typeof opts.diskMeta==='object'){
          if(opts.diskMeta.sourceFilePaths&&Object.keys(opts.diskMeta.sourceFilePaths).length>0)micaJson.sourceFilePaths=opts.diskMeta.sourceFilePaths;
          if(Array.isArray(opts.diskMeta.incDirs)&&opts.diskMeta.incDirs.length>0)micaJson.incDirs=opts.diskMeta.incDirs;
        }
      }
      const extrasSet=new Set(Array.isArray(opts?.extras)?opts.extras:(opts?.includeExtras?['filelist','connectivity','manifest']:[]));
      const genFileList=Array.isArray(opts?.generatedFiles)&&opts.generatedFiles.length>0?opts.generatedFiles:(opts?.format==='sv'?[topName+'.sv']:Object.keys(files));
      const filelistMode=String(opts?.filelistMode||'self').trim().toLowerCase();
      const filelist=extrasSet.has('filelist')&&typeof _genFilelist==='function'?_genFilelist(topName,{filelistMode,pathMap:opts?.pathMap,generatedFiles:genFileList,onlyInstantiated:opts?.onlyInstantiated,absOnly:!!opts?.absOnly,incDirs:opts?.incDirs,defines:opts?.defines}):undefined;
      const connTab=extrasSet.has('connectivity')&&typeof _genConnectivityTable==='function'?_genConnectivityTable(topName):null;
      const manifest=extrasSet.has('manifest')&&typeof _genConnectivityManifest==='function'?_genConnectivityManifest(topName):undefined;
      let zipBase64=null;
      if(opts?.format==='zip'&&typeof fflate!=='undefined'){
        const zFiles={};
        const enc=new TextEncoder();
        for(const [fn,txt] of Object.entries(files))zFiles[fn]=enc.encode(txt);
        if(micaJson)zFiles[topName+'.mica.json']=enc.encode(JSON.stringify(micaJson,null,2));
        if(filelist)zFiles[topName+'.f']=enc.encode(filelist);
        if(connTab){
          zFiles[topName+'_connectivity.md']=enc.encode(connTab.md);
          zFiles[topName+'_connectivity.csv']=enc.encode(connTab.csv);
        }
        if(manifest)zFiles['connectivity_manifest.json']=enc.encode(JSON.stringify(manifest,null,2));
        zipBase64=_uint8ToBase64(fflate.zipSync(zFiles,{level:6}));
      }
      const topPortCount=micaJson?.wrapMeta?.ports?.length||0;
      if(typeof showInOutputTab==='function')showInOutputTab('export',sv);
      return {
        ok:true,topName,topPortCount,sv,files,micaJson,zipBase64,
        ...(filelist!==undefined?{filelist}:{}),
        ...(connTab?{connectivityMd:connTab.md,connectivityCsv:connTab.csv}:{}),
        ...(manifest!==undefined?{manifest}:{}),
      };
    }catch(err){
      return {ok:false,error:err.message||String(err)};
    }
  }

  function _workspace(opts={}){
    try{
      const action=String(opts?.action||'').trim().toLowerCase();
      if(action==='reset'){
        if(_isReadOnly())return {ok:false,error:RO_ERR};
        instances={};connections=[];wrappers=[];parser.unresolvedModules={};
        if(typeof clearAllWaypoints==='function')clearAllWaypoints();
        else if(typeof waypoints!=='undefined')waypoints.length=0;
        if(typeof matcher!=='undefined'&&matcher?.restoreRules)matcher.restoreRules(null);
        selectedId=null;selectedConnId=null;selectedWrapper=null;
        if(typeof multiSelected!=='undefined')multiSelected.clear();
        undoStack=[];redoStack=[];_isDirty=false;
        if(typeof _cancelAutoSave==='function')_cancelAutoSave(true);
        for(const k of Object.keys(parser.modules||{})){
          if(k.startsWith('__user__::'))delete parser.modules[k];
        }
        if(typeof userModuleIdx!=='undefined')userModuleIdx=0;
        if(opts.clearFiles){
          if(typeof selModKeys!=='undefined')selModKeys.clear();
          parser.modules={};parser.sourceFiles={};parser.defines={};parser.packages={};
          if(parser.userDefines)parser.userDefines={};
          if(typeof confDefines!=='undefined')confDefines='';
          if(typeof confTopParams!=='undefined')confTopParams=[];
          if(parser.structs)parser.structs={};
          if(parser.unitParams)parser.unitParams={};
          if(parser.fileUnitParams)parser.fileUnitParams={};
          if(parser.fileUnitImports)parser.fileUnitImports={};
          parser._unitParamFiles={};parser.fileMissingIncludes={};parser.externalRefs=[];parser.externalPackageFiles={};parser.clearBatch();
          if(parser.missingIncludes)parser.missingIncludes=[];
          if(parser.parseWarnings)parser.parseWarnings=[];
          if(parser.fileIncludes)parser.fileIncludes={};
          if(typeof corpus!=='undefined'&&corpus)corpus.rebuild(parser.modules);
        }
        if(typeof updateUndoButtons==='function')updateUndoButtons();
        if(typeof refreshModuleList==='function')refreshModuleList();
        if(typeof updateBottomSource==='function')updateBottomSource();
        if(typeof renderAllInstances==='function')renderAllInstances();
        if(typeof renderOutline==='function')renderOutline();
        if(typeof renderTopPorts==='function')renderTopPorts();
        if(typeof updateProps==='function')updateProps();
        if(typeof scanErrors==='function')scanErrors();
        return {ok:true,action:'reset',clearFiles:!!opts.clearFiles};
      }
      if(action==='load'){
        if(_isReadOnly())return {ok:false,error:RO_ERR};
        if(!opts.data||typeof opts.data!=='object')return {ok:false,error:'workspace(load) requires workspace JSON data'};
        if(typeof loadWorkspaceFromObject!=='function')return {ok:false,error:'loadWorkspaceFromObject unavailable'};
        loadWorkspaceFromObject(opts.data);
        return {ok:true,action:'load',status:_status()};
      }
      if(action==='save'){
        if(typeof _buildWorkspacePayload!=='function')return {ok:false,error:'_buildWorkspacePayload unavailable'};
        const includeSourceFiles=opts.includeSourceFiles!==false;
        const data=_buildWorkspacePayload(includeSourceFiles);
        return {ok:true,action:'save',data};
      }
      return {ok:false,error:`Unknown workspace action: "${action}" (expected reset, load, or save)`};
    }catch(err){
      return {ok:false,error:err.message||String(err)};
    }
  }

  function _setDefines(defsStr){
    if(_isReadOnly())return {ok:false,error:RO_ERR};
    const next=String(defsStr||'');
    if(typeof confDefines!=='undefined')confDefines=next;
    parser.setDefines?.(next);
    return {ok:true,defines:next};
  }

  const MICA_API={
    version:'3.7.2',
    status:_status,
    loadFiles:_loadFiles,
    inspect:_inspect,
    getInstance:_getInstance,
    matchPreview:_matchPreview,
    getErrors:_getErrors,
    apply:_apply,
    exportArtifacts:_exportArtifacts,
    workspace:_workspace,
    setDefines:_setDefines,
  };

  if(typeof window!=='undefined'){
    window.MICA=MICA_API;
  }else if(typeof globalThis!=='undefined'){
    globalThis.MICA=MICA_API;
  }

  // ============================================================
  // OPTIONAL SAME-ORIGIN SSE BRIDGE (DORMANT UNLESS ?mcp_token=)
  // ============================================================
  if(typeof window==='undefined'||typeof location==='undefined'||typeof EventSource==='undefined')return;
  let token='';
  try{token=new URLSearchParams(location.search||'').get('mcp_token')||'';}catch{return;}
  if(!token)return;

  let badge=null;
  const setBadge=(state)=>{
    if(!badge){
      const brand=document.getElementById('status-info');
      badge=document.createElement('span');
      badge.id='mcp-status-pill';
      badge.style.cssText='font-size:10px;padding:2px 8px;border-radius:10px;border:1px solid var(--border);background:var(--bg2);color:var(--text);white-space:nowrap;user-select:none;flex-shrink:0';
      badge.dataset.tip=`MCP Bridge: ${location.host}`;
      if(brand&&brand.parentNode)brand.parentNode.insertBefore(badge,brand);
    }
    if(state==='connected'){
      badge.textContent='🟢 MCP Connected';
      badge.style.borderColor='var(--success)';
    }else if(state==='superseded'){
      badge.textContent='⚪ MCP Superseded';
      badge.style.borderColor='var(--border)';
    }else{
      badge.textContent='🟠 MCP Reconnecting';
      badge.style.borderColor='var(--warning)';
    }
  };
  setBadge('connecting');

  const es=new EventSource('/events?token='+encodeURIComponent(token));
  es.onopen=()=>setBadge('connected');
  es.onerror=()=>setBadge('reconnecting');
  es.addEventListener('superseded',()=>{es.close();setBadge('superseded');});
  es.onmessage=async(ev)=>{
    let msg;
    try{msg=JSON.parse(ev.data);}catch{return;}
    const {id,method,params}=msg||{};
    if(!id||!method)return;
    let reply;
    try{
      const p=params||{};
      let result;
      if(method==='status')result=MICA_API.status();
      else if(method==='loadFiles')result=MICA_API.loadFiles(p.files,{defines:p.defines,autoRebind:!!p.autoRebind,topOnly:!!p.topOnly,headerOnly:!!p.headerOnly});
      else if(method==='inspect')result=MICA_API.inspect(p);
      else if(method==='getInstance')result=MICA_API.getInstance(p.names,p);
      else if(method==='matchPreview')result=MICA_API.matchPreview(p);
      else if(method==='getErrors')result=MICA_API.getErrors(p);
      else if(method==='apply')result=MICA_API.apply(p.ops,p);
      else if(method==='exportArtifacts')result=MICA_API.exportArtifacts(p);
      else if(method==='workspace')result=MICA_API.workspace(p);
      else if(method==='setDefines')result=MICA_API.setDefines(p.defines);
      else throw new Error(`Unknown MICA method: ${method}`);
      reply={id,ok:true,result};
    }catch(err){
      reply={id,ok:false,error:err.message||String(err)};
    }
    try{
      await fetch('/reply?token='+encodeURIComponent(token),{
        method:'POST',
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify(reply),
      });
    }catch{}
  };
})();
