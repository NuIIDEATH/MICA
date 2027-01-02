// ============================================================
// EXPORT
// ============================================================
// Wire name registry ensures unique wire names across entire export
let _wireReg=null;
let _widthResolveWarnings=null;
let _widthMacroWarnings=null;
let _exportNetNames=null;
class WireRegistry{
  constructor(){this.used=new Set();}
  register(baseName,isTop){
    if(isTop){this.used.add(baseName);return baseName;}
    let name=String(baseName||'?').replace(/[^a-z0-9_]/gi,'_');
    if(!name||name.length===0)name='w_anon';
    if(/^\d/.test(name))name='w_'+name;
    if(!this.used.has(name)){this.used.add(name);return name;}
    let n=2;while(this.used.has(name+'_'+n))n++;
    const uniq=name+'_'+n;this.used.add(uniq);return uniq;
  }
}
function _cleanWire(s){return String(s||'?').replace(/[^a-z0-9_]/gi,'_');}
function _wName(a,b){
  if(typeof a==='object'&&a.id&&_exportNetNames?.has(a.id))return _exportNetNames.get(a.id);
  // Build base name
  let base;
  if(typeof a==='object'&&a.srcInst){
    const si=instances[a.srcInst];
    base='w_'+(si?(si.instanceName||'?')+'_'+(a.srcPort||''):(a.srcPort||'?'));
  }else{
    base='w_'+String(a||'?')+'_to_'+String(b||'?');
  }
  // Use registry if available and memoize by conn id to prevent drift on explicit interfaces ([audit P0-1])
  if(_wireReg){
    const regName=_wireReg.register(base);
    if(typeof a==='object'&&a.id&&_exportNetNames)_exportNetNames.set(a.id,regName);
    return regName;
  }
  return base.replace(/[^a-z0-9_]/gi,'_');
}
let _activeExportParamsMap=null;
function _exportParams(inst){
  if(!inst)return {};
  if(_activeExportParamsMap){
    let ep=_activeExportParamsMap.get(inst.id);
    if(!ep){ep=inst.getEvalParams();_activeExportParamsMap.set(inst.id,ep);}
    return ep;
  }
  return inst.getEvalParams();
}
function _buildExportNetNames(registry=new WireRegistry()){
  for(const inst of Object.values(instances||{})){
    if(inst.instanceName)registry.used.add(inst.instanceName);
    for(const p of (inst.ports||[])){
      const tie=inst._ties?.[p.name]||'';
      if(tie.startsWith('top:'))registry.register(tie.slice(4),true);
      const expTop=inst._exposeTop?.[p.name];
      if(expTop)registry.register(expTop,true);
      for(const st of (inst._sliceTopTies?.[p.name]||[])){
        if(st?.topName)registry.register(st.topName,true);
      }
    }
  }
  for(const w of (wrappers||[])){
    if(w.instanceName)registry.used.add(w.instanceName);
    for(const [key,rn] of Object.entries(w.portRenames||{}))if(rn&&key!==rn)registry.register(rn,true);
  }
  const endpointKey=(instId,portName)=>String(instId)+'\0'+String(portName);
  const endpointConns=new Map();
  const netOfConn=new Map();
  for(const c of connections){
    const sp=instances[c.srcInst]?.getPort(c.srcPort);
    const dp=instances[c.dstInst]?.getPort(c.dstPort);
    const isIfConn=sp?.direction==='interface'||dp?.direction==='interface';
    if(isIfConn){
      const isSrcIf=!!parser.modules[instances[c.srcInst]?.moduleKey]?.isInterface;
      const isDstIf=!!parser.modules[instances[c.dstInst]?.moduleKey]?.isInterface;
      if(isSrcIf||isDstIf)continue;
    }
    const sk=(isIfConn&&c.srcSlice)?endpointKey(c.srcInst,c.srcPort+'::'+c.srcSlice):endpointKey(c.srcInst,c.srcPort);
    // [D9] Sliced destinations do not merge unrelated source nets into one wire
    const dk=c.dstSlice?endpointKey(c.dstInst,c.dstPort+'::'+c.dstSlice):endpointKey(c.dstInst,c.dstPort);
    if(!endpointConns.has(sk))endpointConns.set(sk,[]);
    if(!endpointConns.has(dk))endpointConns.set(dk,[]);
    endpointConns.get(sk).push(c);
    endpointConns.get(dk).push(c);
  }
  const seenConns=new Set();
  for(const seed of connections){
    const spSeed=instances[seed.srcInst]?.getPort(seed.srcPort);
    const dpSeed=instances[seed.dstInst]?.getPort(seed.dstPort);
    const isIfSeed=spSeed?.direction==='interface'||dpSeed?.direction==='interface';
    const seedKey=(isIfSeed&&seed.srcSlice)?endpointKey(seed.srcInst,seed.srcPort+'::'+seed.srcSlice):endpointKey(seed.srcInst,seed.srcPort);
    if(seenConns.has(seed.id)||!endpointConns.has(seedKey))continue;
    const component=[],endpoints=new Set(),queue=[seed];
    while(queue.length){
      const c=queue.pop();
      if(seenConns.has(c.id))continue;
      seenConns.add(c.id);component.push(c);
      const cSp=instances[c.srcInst]?.getPort(c.srcPort);
      const cDp=instances[c.dstInst]?.getPort(c.dstPort);
      const cIsIf=cSp?.direction==='interface'||cDp?.direction==='interface';
      const sk=(cIsIf&&c.srcSlice)?endpointKey(c.srcInst,c.srcPort+'::'+c.srcSlice):endpointKey(c.srcInst,c.srcPort);
      const dk=c.dstSlice?endpointKey(c.dstInst,c.dstPort+'::'+c.dstSlice):endpointKey(c.dstInst,c.dstPort);
      endpoints.add(sk);
      if(!c.dstSlice)endpoints.add(dk);
      for(const ek of [sk,dk]){
        for(const next of endpointConns.get(ek)||[])if(!seenConns.has(next.id))queue.push(next);
      }
    }
    // [D9] Prefer user-specified custom netName if any edge in component defines one
    const customNet=component.find(c=>c.netName&&String(c.netName).trim())?.netName?.trim();
    let netName;
    if(customNet){
      netName=registry.register(customNet);
    }else{
      const endpointArray=[...endpoints].map(key=>{
        const [instId,portRaw]=key.split('\0');
        const parts=portRaw.split('::');
        const portName=parts[0];
        const slicePart=parts[1]||'';
        const pt=instances[instId]?.getPort(portName);
        return {key,instId,portName,slicePart,direction:pt?.direction||'',ifModport:pt?.ifModport||''};
      });
      const drivers=endpointArray.filter(e=>e.direction==='output'||(e.direction==='interface'&&/master|initiator|tx|src/i.test(e.ifModport))).sort((a,b)=>a.key.localeCompare(b.key));
      const preferred=drivers[0]||[...endpointArray].sort((a,b)=>a.key.localeCompare(b.key))[0];
      const inst=instances[preferred.instId];
      const sliceSuffix=preferred.slicePart?'_'+_cleanWire(preferred.slicePart).replace(/^_+|_+$/g,''):'';
      const base='w_'+_cleanWire(inst?.instanceName||preferred.instId||'?')+'_'+_cleanWire(preferred.portName||'?')+sliceSuffix;
      netName=registry.register(base);
    }
    for(const c of component)netOfConn.set(c.id,netName);
  }
  // Explicit interface connections are independent of ordinary net components.
  for(const c of connections){
    if(netOfConn.has(c.id))continue;
    const src=instances[c.srcInst];
    netOfConn.set(c.id,registry.register(c.netName?.trim()||'w_'+(src?.instanceName||c.srcInst)+'_'+c.srcPort));
  }
  return netOfConn;
}
function resolveWidthExpr(width,params){
  if(!width)return '';
  const s=String(width);
  const brs=typeof _extractTopBrackets==='function'?_extractTopBrackets(s):[];
  if(!brs.length)return s;
  let out='',pos=0;
  for(const b of brs){
    out+=s.slice(pos,b.start);
    pos=b.end;
    const inner=b.inner;
    const parts=typeof _splitTopColon==='function'?_splitTopColon(inner):null;
    let rep=null;
    if(parts){
      const hi=_resolveExpr(parts[0],params),lo=_resolveExpr(parts[1],params);
      if(hi!==null&&lo!==null)rep=`[${hi}:${lo}]`;
    }else{
      const value=_resolveExpr(inner,params);
      if(value!==null)rep=`[${value}]`;
    }
    if(rep!==null){out+=rep;}
    else{
      const unexp=typeof _findUnexpandedMacros==='function'?_findUnexpandedMacros(s,params):[];
      if(unexp.length>0&&typeof _widthMacroWarnings!=='undefined'&&_widthMacroWarnings){
        for(const um of unexp)_widthMacroWarnings.add(um);
      }else if(typeof _widthResolveWarnings!=='undefined'&&_widthResolveWarnings){
        _widthResolveWarnings.add(s);
      }
      out+=b.raw;
    }
  }
  return out+s.slice(pos);
}
function resolveDimensionExpr(dim,params){
  const parts=typeof _splitTopColon==='function'?_splitTopColon(dim):null;
  if(parts){
    const hi=_resolveExpr(parts[0],params),lo=_resolveExpr(parts[1],params);
    if(hi!==null&&lo!==null)return `${hi}:${lo}`;
  }
  const value=_resolveExpr(dim,params);
  if(value!==null)return String(value);
  const unexp=typeof _findUnexpandedMacros==='function'?_findUnexpandedMacros(String(dim),params):[];
  if(unexp.length>0&&typeof _widthMacroWarnings!=='undefined'&&_widthMacroWarnings){
    for(const um of unexp)_widthMacroWarnings.add(um);
  }else if(typeof _widthResolveWarnings!=='undefined'&&_widthResolveWarnings){
    _widthResolveWarnings.add(String(dim));
  }
  return String(dim);
}
function _sliceWidthSpec(sliceStr,params){
  if(!sliceStr)return null;
  const s=String(sliceStr).trim();
  const brs=typeof _extractTopBrackets==='function'?_extractTopBrackets(s):[];
  if(brs.length!==1||brs[0].start!==0||brs[0].end!==s.length)return null;
  const inner=brs[0].inner.trim();
  const parts=typeof _splitTopColon==='function'?_splitTopColon(inner):null;
  const hi=_resolveExpr(parts?parts[0]:inner,params);
  if(hi===null)return null;
  const lo=parts?_resolveExpr(parts[1],params):hi;
  if(lo===null)return null;
  const bits=Math.abs(hi-lo)+1;
  return bits>1?`[${bits-1}:0]`:'';
}
function _formatSliceRange(start,bits,ascending){
  const last=start+bits-1;
  return bits===1?'['+start+']':'['+(ascending?start+':'+last:last+':'+start)+']';
}
function _formatLowSlice(port,bits,params){
  const range=_parsePortVectorRange(port?.width,params);
  if(!range||bits<1||bits>range.hi-range.lo+1)return null;
  return _formatSliceRange(range.lo,bits,range.ascending);
}
function _parsePortVectorRange(widthStr,params){
  if(!widthStr)return null;
  const s=String(widthStr).trim();
  const brs=typeof _extractTopBrackets==='function'?_extractTopBrackets(s):[];
  if(brs.length!==1||brs[0].start!==0||brs[0].end!==s.length)return null;
  const parts=typeof _splitTopColon==='function'?_splitTopColon(brs[0].inner):null;
  if(!parts)return null;
  const hi=_resolveExpr(parts[0],params),lo=_resolveExpr(parts[1],params);
  if(hi===null||lo===null)return null;
  return {hi:Math.max(hi,lo),lo:Math.min(hi,lo),ascending:hi<lo};
}
// [mica4 A3] Selective symbolic expression preservation
function canPreserveExpr(expr,exposedParamSet){
  if(!expr||!exposedParamSet||exposedParamSet.size===0)return false;
  const ids=typeof _extractParamSymbols==='function'?_extractParamSymbols(expr,[]):(String(expr).match(/\b[A-Za-z_]\w*\b/g)||[]);
  return ids.length>0&&ids.every(id=>exposedParamSet.has(id));
}
// Convert the tap's declared indices to offsets from its least significant bit.
// A tap and its driver can have different origins and opposite packed directions.
function _tapSlice(driver,c){
  if(!c.srcSlice)return driver.srcSlice;
  const src=instances[driver.srcInst],tap=instances[c.srcInst];
  const sp=src.getPort(driver.srcPort),tp=tap.getPort(c.srcPort);
  const scalarVector=p=>!p.dimensions?.length&&_extractTopBrackets(p.width).length===1&&!_hasMultiBitElement(p);
  if(scalarVector(sp)&&scalarVector(tp)){
    const base=_parsePortVectorRange(driver.srcSlice||sp.width,_exportParams(src));
    const range=_parsePortVectorRange(tp.width,_exportParams(tap));
    const selection=_extractTopBrackets(c.srcSlice);
    if(base&&range&&selection.length===1){
      const parts=_splitTopColon(selection[0].inner)||[selection[0].inner];
      const indices=parts.map(expr=>_resolveExpr(expr,_exportParams(tap)));
      if(indices.every(n=>Number.isInteger(n)&&n>=range.lo&&n<=range.hi)){
        const offsets=indices.map(n=>range.ascending?range.hi-n:n-range.lo);
        if(offsets.some(n=>n>base.hi-base.lo))return null;
        return '['+offsets.map(n=>base.ascending?base.hi-n:base.lo+n).join(':')+']';
      }
    }
  }
  return driver.srcSlice?_foldSlice1D(driver.srcSlice,c.srcSlice,sp):c.srcSlice;
}
// A cascaded input is a tap, not a new driver. Resolve forwarding edges
// without modifying the canvas so every consumer sees the same source slice.
function _exportEdges(){
  // Follow input aliases outward from actual drivers, independent of draw order.
  // Keep the original edge IDs for net naming and never mutate the editor graph.
  const key=(id,port)=>id+'\0'+port;
  const aliases=new Map(),drivers=new Map(),resolved=new Map();
  const addAlias=c=>{
    const k=key(c.srcInst,c.srcPort);
    if(!aliases.has(k))aliases.set(k,[]);
    aliases.get(k).push(c);
  };
  for(const c of connections){
    if(instances[c.dstInst]?.getPort(c.dstPort)?.direction!=='input')continue;
    const dir=instances[c.srcInst]?.getPort(c.srcPort)?.direction;
    if(dir==='input'){
      addAlias(c);
      if(!c.srcSlice&&!c.dstSlice)addAlias({...c,srcInst:c.dstInst,srcPort:c.dstPort,dstInst:c.srcInst,dstPort:c.srcPort});
    }else if(!c.dstSlice&&(dir==='output'||dir==='inout')){
      const k=key(c.dstInst,c.dstPort);
      drivers.set(k,drivers.has(k)?null:c);
    }
  }
  const queue=[...drivers.keys()];
  for(let i=0;i<queue.length;i++){
    const k=queue[i],driver=drivers.get(k);
    if(!driver)continue;
    for(const c of aliases.get(k)||[]){
      const dst=key(c.dstInst,c.dstPort);
      if(resolved.has(c.id)||(!c.dstSlice&&drivers.has(dst)))continue;
      const slice=_tapSlice(driver,c);
      if(c.srcSlice&&!slice){
        resolved.set(c.id,{...c,_unresolvedTap:true});
        continue;
      }
      const edge={...c,srcInst:driver.srcInst,srcPort:driver.srcPort,srcSlice:slice,invert:!!driver.invert!==!!c.invert};
      resolved.set(c.id,edge);
      if(!c.dstSlice){drivers.set(dst,edge);queue.push(dst);}
    }
  }
  return connections.map(c=>resolved.get(c.id)||c);
}
function _interfacePeers(id,inst){
  return connections.filter(c=>{
    if(c.srcInst!==id&&c.dstInst!==id)return false;
    return inst.getPort(c.srcInst===id?c.srcPort:c.dstPort)?.direction==='interface';
  }).map(c=>c.srcInst===id?c.dstInst:c.srcInst);
}
function computeWrapperBoundaryPorts(wrapper){
  if(!wrapper)return [];
  const _prevEpMap=_activeExportParamsMap;
  _activeExportParamsMap=new Map();
  try{
  const allInsts=new Set(wrapper.instances||[]);
  if(typeof wrappers!=='undefined'){
    const seen=new Set([wrapper.id]);
    const queue=[wrapper.id];
    while(queue.length){
      const pid=queue.shift();
      for(const cw of wrappers){
        if(cw.parent===pid&&!seen.has(cw.id)){
          seen.add(cw.id);
          queue.push(cw.id);
          for(const ci of (cw.instances||[]))allInsts.add(ci);
        }
      }
    }
  }
  for(const [id,inst] of Object.entries(instances)){
    if(!parser.modules[inst.moduleKey]?.isInterface)continue;
    const peers=_interfacePeers(id,inst);
    if(peers.length<2)continue;
    if(peers.every(other=>allInsts.has(other)))allInsts.add(id);
    else allInsts.delete(id);
  }
  const edges=_exportEdges();
  const nets=_buildExportNetNames();
  const driven=new Set();
  for(const c of connections){
    if(allInsts.has(c.srcInst)&&instances[c.srcInst]?.getPort(c.srcPort)?.direction==='output')driven.add(nets.get(c.id));
  }
  const renames=Object.assign(Object.create(null),wrapper.portRenames);
  const byAuto=new Map();
  // [v3.7.1 micasoc2 P1-1] Pre-scan incoming cross-boundary connections to detect uniform srcSlice / dstSlice narrowing
  const incomingByAuto=new Map();
  for(const c of edges){
    const sIn=allInsts.has(c.srcInst),dIn=allInsts.has(c.dstInst);
    if(sIn===dIn||sIn)continue;
    const autoName=nets.get(c.id);
    if(!incomingByAuto.has(autoName))incomingByAuto.set(autoName,[]);
    incomingByAuto.get(autoName).push(c);
  }
  const uniformSrcSliceByAuto=new Map();
  for(const [an,list] of incomingByAuto.entries()){
    if(list.length>0&&list.every(x=>x.srcSlice&&x.srcSlice===list[0].srcSlice)){
      uniformSrcSliceByAuto.set(an,list[0].srcSlice);
    }
  }
  const exposedSet=new Set((wrapper.params||[]).map(p=>p.name));
  for(const c of edges){
    const sIn=allInsts.has(c.srcInst),dIn=allInsts.has(c.dstInst);
    if(sIn===dIn)continue;
    const insideId=sIn?c.srcInst:c.dstInst;
    const insidePortName=sIn?c.srcPort:c.dstPort;
    const inst=instances[insideId];
    const p=inst?.getPort(insidePortName);
    if(!p)continue;
    const srcInst=instances[c.srcInst];
    const autoName=nets.get(c.id);
    if(!byAuto.has(autoName)){
      let rp=resolvePortForExport(p,_exportParams(inst),exposedSet,inst.params,_localParamsOf(inst));
      if(!sIn){
        const sp=srcInst?.getPort(c.srcPort);
        const srcParams=srcInst?_exportParams(srcInst):{};
        const rsp=sp?resolvePortForExport(sp,srcParams,exposedSet,srcInst.params,_localParamsOf(srcInst)):null;
        const uniSl=uniformSrcSliceByAuto.get(autoName);
        if(uniSl&&rsp&&typeof _slicePortShape==='function'){
          const sh=_slicePortShape(rsp,uniSl,srcParams);
          rp={...rp,width:sh.width||'',dimensions:[...(sh.dimensions||[])],type:_sliceExportType(rsp,uniSl)||''};
        }else if(rsp&&(c.dstSlice||incomingByAuto.get(autoName)?.some(edge=>edge.srcSlice))){
          rp={...rp,width:rsp.width||'',dimensions:[...(rsp.dimensions||[])],type:rsp.type||''};
        }
      }
      byAuto.set(autoName,{
        autoName,
        portName:renames[autoName]||autoName,
        direction:driven.has(autoName)?'output':p.direction,
        width:rp?.width||'',
        type:rp?.type||'',
        dimensions:rp?.dimensions||[],
        conns:[c],
      });
    }else{
      byAuto.get(autoName).conns.push(c);
    }
  }
  for(const id of allInsts){
    const inst=instances[id];if(!inst)continue;
    const lp=_localParamsOf(inst);
    for(const p of inst.ports){
      const tie=inst._ties?.[p.name]||'';
      if(tie.startsWith('top:')){
        const tn=tie.slice(4);
        if(!byAuto.has(tn)){
          const rp=resolvePortForExport(p,_exportParams(inst),exposedSet,inst.params,lp);
          byAuto.set(tn,{autoName:tn,portName:renames[tn]||tn,direction:p.direction,width:rp?.width||'',type:rp?.type||'',dimensions:rp?.dimensions||[],conns:[]});
        }
      }
      const expTop=inst._exposeTop?.[p.name];
      if(expTop&&!byAuto.has(expTop)){
        const rp=resolvePortForExport(p,_exportParams(inst),exposedSet,inst.params,lp);
        byAuto.set(expTop,{autoName:expTop,portName:renames[expTop]||expTop,direction:'output',width:rp?.width||'',type:rp?.type||'',dimensions:rp?.dimensions||[],conns:[]});
      }
      for(const st of (inst._sliceTopTies?.[p.name]||[])){
        if(!st?.topName||byAuto.has(st.topName))continue;
        const ep=_exportParams(inst);
        const rp=resolvePortForExport(p,ep,exposedSet,inst.params,lp);
        const sh=st.slice?_slicePortShape(rp,st.slice,ep):rp;
        byAuto.set(st.topName,{autoName:st.topName,portName:renames[st.topName]||st.topName,direction:p.direction,width:sh?.width||'',type:_sliceExportType(rp,st.slice),dimensions:sh?.dimensions||[],conns:[]});
      }
    }
  }
  return [...byAuto.values()].sort((a,b)=>a.portName.localeCompare(b.portName));
  }finally{
    _activeExportParamsMap=_prevEpMap;
  }
}
// [v3.7.1 P1-1] Extract module localparams for symbolic width expansion
function _localParamsOf(inst){
  if(!inst||typeof parser==='undefined')return null;
  const md=parser.getModule?.(inst.moduleKey);
  if(!md?.params?.length)return null;
  let map=null;
  for(const pm of md.params){
    // Defaults and localparams both refer to names inside this module.
    const value=String(pm.default??pm.value??'').trim();
    if(pm.name&&(pm.isLocal||(inst._paramOverrides?.[pm.name]!==true&&inst.params?.[pm.name]===value))){
      if(!map)map={};
      map[pm.name]=value;
    }
  }
  return map;
}
// [v3.7.1 P1-1] Lexer-safe SV module block splitter (ignores comments & string literals)
function _splitSvModuleBlocks(sv){
  const s=String(sv||'');
  const blocks=[];
  let i=0,n=s.length;
  let curStart=-1,curName='';
  const isIdStart=c=>(c>='a'&&c<='z')||(c>='A'&&c<='Z')||c==='_'||c==='$';
  const isIdCh=c=>isIdStart(c)||(c>='0'&&c<='9');
  while(i<n){
    const ch=s[i];
    if(ch==='/'&&s[i+1]==='/'){
      i+=2;while(i<n&&s[i]!=='\n')i++;continue;
    }
    if(ch==='/'&&s[i+1]==='*'){
      i+=2;while(i<n&&!(s[i]==='*'&&s[i+1]==='/'))i++;i+=2;continue;
    }
    if(ch==='"'){
      i++;while(i<n){if(s[i]==='\\'){i+=2;continue;}if(s[i]==='"'){i++;break;}i++;}continue;
    }
    if(isIdStart(ch)){
      const ws=i;while(i<n&&isIdCh(s[i]))i++;
      const word=s.slice(ws,i);
      if(curStart<0&&word==='module'){
        let p=i;while(p<n&&/\s/.test(s[p]))p++;
        const ns=p;while(p<n&&isIdCh(s[p]))p++;
        let nm=s.slice(ns,p);
        if(nm==='automatic'||nm==='static'){
          while(p<n&&/\s/.test(s[p]))p++;
          const ns2=p;while(p<n&&isIdCh(s[p]))p++;
          nm=s.slice(ns2,p);
        }
        if(nm){
          // Start at beginning of line containing `module`
          let lineStart=ws;
          while(lineStart>0&&s[lineStart-1]!=='\n')lineStart--;
          curStart=lineStart;curName=nm;
        }
      }else if(curStart>=0&&word==='endmodule'){
        let endPos=i;
        while(endPos<n&&s[endPos]!=='\n')endPos++;
        if(endPos<n&&s[endPos]==='\n')endPos++;
        blocks.push({name:curName,content:s.slice(curStart,endPos)});
        curStart=-1;curName='';
        i=endPos;continue;
      }
      continue;
    }
    i++;
  }
  return blocks;
}
// Expand only definitions in the leaf scope. An override is already in the
// parent scope, so its identifiers must never be substituted a second time.
function _bindParamExpr(expr,instParams,localParams){
  const visiting=new Set(),cache=new Map();
  // Skip numeric literals, system functions, macros and qualified names.
  const tokens=/(?:\d[\d_]*)?'[sS]?[bBoOdDhH][0-9a-fA-F_xXzZ?]+|[$\x60]\w+|\b\w+(?:::\w+)+|\b([A-Za-z_]\w*)\b/g;
  let valid=true;
  const expand=text=>String(text).replace(tokens,(word,id)=>{
    if(!id)return word;
    if(cache.has(id))return cache.get(id);
    let value;
    if(localParams&&Object.hasOwn(localParams,id)){
      if(visiting.has(id)){valid=false;return word;}
      visiting.add(id);
      value=expand(localParams[id]);
      visiting.delete(id);
    }else if(instParams&&Object.hasOwn(instParams,id)){
      value=String(instParams[id]??'').trim();
    }else return word;
    if(!value){valid=false;return word;}
    const replacement=/^[A-Za-z_]\w*$|^\d+$/.test(value)?value:'('+value+')';
    cache.set(id,replacement);
    return replacement;
  });
  const mapped=expand(expr);
  return valid?mapped:null;
}
function _tryPreserveExpr(expr,exposedSet,instParams,localParams){
  if(!expr||!exposedSet?.size)return null;
  const mapped=_bindParamExpr(expr,instParams,localParams);
  return canPreserveExpr(mapped,exposedSet)?mapped:null;
}
// [micartl #6] Multi-dimensional slice shape derivation (unpacked dims first, then packed width)
function _sliceExportType(port,slice){
  return slice&&typeof _preservePortTypeForSlice==='function'
    ?_preservePortTypeForSlice(port,slice):(port.type||'');
}
function _slicePortShape(port,sliceStr,params){
  if(!port||!sliceStr)return {width:port?.width||'',dimensions:[...(port?.dimensions||[])]};
  const segs=(typeof _extractTopBrackets==='function'?_extractTopBrackets(String(sliceStr)):[]).map(b=>b.inner.trim());
  if(!segs.length)return {width:port.width||'',dimensions:[...(port.dimensions||[])]};
  const unpacked=[...(port.dimensions||[])];
  const packed=port.width?(typeof _extractTopBrackets==='function'?_extractTopBrackets(port.width):[]).map(b=>b.inner.trim()):[];
  let si=0;
  const remUnpacked=[];
  for(let i=0;i<unpacked.length;i++){
    if(si<segs.length){
      const seg=segs[si++];
      const isRange=typeof _splitTopColon==='function'?_splitTopColon(seg)!==null:seg.includes(':');
      if(isRange){
        const sw=_sliceWidthSpec('['+seg+']',params);
        remUnpacked.push(sw?sw.slice(1,-1):seg);
      }
      // Single index consumes this unpacked dimension
    }else{
      remUnpacked.push(unpacked[i]);
    }
  }
  const remPacked=[];
  for(let i=0;i<packed.length;i++){
    if(si<segs.length){
      const seg=segs[si++];
      const isRange=typeof _splitTopColon==='function'?_splitTopColon(seg)!==null:seg.includes(':');
      if(isRange){
        const sw=_sliceWidthSpec('['+seg+']',params);
        if(sw)remPacked.push(sw);
      }
      // Single bit index consumes this packed dimension
    }else{
      remPacked.push('['+packed[i]+']');
    }
  }
  if(si<segs.length&&((typeof _builtinTypeBits==='function'&&_builtinTypeBits(port.type))||
      (typeof parser!=='undefined'&&parser.getStruct?.(port.type)))){
    const bits=_sliceWidthSpec('['+segs[si]+']',params);
    if(bits)remPacked.push(bits);
  }
  return {width:remPacked.join(''),dimensions:remUnpacked};
}
function resolvePortForExport(port,params,exposedSet,instParams,localParams){
  if(!port)return port;
  const preservedW=_tryPreserveExpr(port.width,exposedSet,instParams,localParams);
  const w=preservedW!==null?preservedW:resolveWidthExpr(port.width||'',params);
  const dims=(port.dimensions||[]).map(d=>{
    const pd=_tryPreserveExpr(d,exposedSet,instParams,localParams);
    return pd!==null?pd:resolveDimensionExpr(d,params);
  });
  return {...port,width:w,dimensions:dims};
}
function _svTieVal(tie,w,dir,params,port,isParametric){
  const hasUnpacked=(port?.dimensions||[]).length>0;
  if(hasUnpacked&&(!tie||tie==='0'||tie==='1')){if(!tie&&dir!=='input')return'';return tie==='1'?`'{default: '1}`:`'{default: '0}`;}
  const useFill=!!port?.type||/\]\s*\[/.test(w||'')||!!isParametric;
  if(useFill&&(!tie||tie==='0'||tie==='1')){if(!tie&&dir!=='input')return'';return tie==='1'?"'1":"'0";}
  let bw=portWidthBits({width:w||'',dimensions:[]},params||{});
  if(bw===null||bw===undefined){
    const m=String(w||'').match(/^\s*\[\s*(\d+)\s*:\s*(\d+)\s*\]\s*$/);
    bw=m?Math.abs(parseInt(m[1])-parseInt(m[2]))+1:null;
  }
  if(!tie||tie===''){if(dir!=='input')return'';return typeof bw==='number'?`${bw}'b0`:"'0";}
  if(tie==='0')return typeof bw==='number'?`${bw}'b0`:"'0";
  if(tie==='1')return typeof bw==='number'?(bw===1?"1'b1":`{${bw}{1'b1}}`):"'1";
  if(tie==='float')return '';
  if(tie.startsWith('top:'))return tie.slice(4);
  return tie;
}
const _vectorNetType=/^(?:bit|byte|shortint|int|integer|longint)(?:\s+(?:signed|unsigned))?$/i;
function _svPortDecl(p,exposedSet){
  if(p._params)p=resolvePortForExport(p,p._params,exposedSet,p._instParams,p._localParams);
  if(p.direction==='interface'&&p.ifType){
    const m=p.ifModport?'.'+p.ifModport:'';
    const d=(p.dimensions||[]).map(x=>`[${x}]`).join('');
    return `${p.ifType}${m} ${p.name}${d}`;
  }
  let t=p.type?p.type+' ':'',extraW='';
  if(p.direction==='inout'&&p.type){
    if(_vectorNetType.test(p.type.trim())){
      t='wire logic ';
      const bits=_builtinTypeBits(p.type);
      if(bits>1)extraW=`[${bits-1}:0] `;
    }else if(!/^\s*wire\b/i.test(p.type))t='wire '+t;
  }
  const w=p.width&&p.width!=='1'?p.width+' ':'';
  const d=(p.dimensions||[]).map(x=>`[${x}]`).join('');
  return `${p.direction} ${t}${w}${extraW}${p.name}${d}`;
}
function setUserModuleBody(inst,value){
  const mod=parser.getModule(inst.moduleKey);
  if(mod){
    if(value===undefined)delete mod.userContent;
    else mod.userContent=value;
  }
  for(const peer of new Set([inst,...Object.values(instances)])){
    if(peer.moduleKey!==inst.moduleKey)continue;
    if(value===undefined)delete peer._userContent;
    else peer._userContent=value;
  }
}
function _genExportVerilog(topName,scopeSnapshot=null){
  const _isCustomSvType=t=>!!(t&&!/^(?:logic|wire|reg|bit|byte|shortint|int|integer|longint)$/i.test(String(t).trim()));
  const _prevEpMap=_activeExportParamsMap;
  _activeExportParamsMap=new Map();
  const _ifMoves=[];
  try{
  _wireReg=new WireRegistry();
  _widthResolveWarnings=new Set();
  _widthMacroWarnings=new Set();
  _exportNetNames=null;
  const wrapperPortMap=new Map();
  // Ensure wrapper hierarchy is up to date
  rebuildWrapperHierarchy();
  // Move interface instances to the smallest wrapper containing both their connections
  const _depth=w=>{let d=0,p=w.parent;const seen=new Set();while(p){if(seen.has(p))break;seen.add(p);d++;const pw=wrappers.find(x=>x.id===p);if(!pw)break;p=pw.parent;}return d;};
  for(const [id,inst] of Object.entries(instances)){
    if(!inst.moduleKey||!parser.modules[inst.moduleKey]?.isInterface)continue;
    const peers=_interfacePeers(id,inst);
    if(peers.length<2)continue;
    const outerIds=[...new Set(peers)];
    const wrapperFor=instanceId=>[...wrappers].filter(w=>w.instances.has(instanceId)).sort((a,b)=>_depth(b)-_depth(a))[0]||null;
    let commonW=null;
    const outerWrappers=outerIds.map(wrapperFor);
    if(outerWrappers.length>0&&outerWrappers.every(Boolean)){
      const ancestors=w=>{const r=[];const seen=new Set();let cur=w;while(cur&&!seen.has(cur.id)){seen.add(cur.id);r.push(cur);cur=wrappers.find(x=>x.id===cur.parent);}return r;};
      const chains=outerWrappers.map(ancestors);
      commonW=chains[0].find(candidate=>chains.every(chain=>chain.includes(candidate)))||null;
    }
    if(commonW){
      const origWrappers=wrappers.filter(ow=>ow.instances.has(id)).map(ow=>ow.id);
      for(const ow of wrappers)ow.instances.delete(id);
      const placeIn=[];
      let cur=commonW;
      while(cur){placeIn.push(cur);cur=wrappers.find(w=>w.id===cur.parent);}
      for(const ow of placeIn)ow.instances.add(id);
      _ifMoves.push({id,wrappers:placeIn,origWrappers});
    }else{
      const origWrappers=wrappers.filter(ow=>ow.instances.has(id)).map(ow=>ow.id);
      for(const ow of wrappers)ow.instances.delete(id);
      _ifMoves.push({id,wrappers:[],origWrappers});
    }
  }
  _exportNetNames=_buildExportNetNames(_wireReg);
  const edges=_exportEdges();
  const allIds=Object.keys(instances);if(allIds.length===0)return'';
  let out='';
  const genUserMods=new Set();
  // Collect external ports/tie signals for a set of instances
  function extSignals(idSet){
    const sigs=Object.create(null);
    const orderedIds=[...idSet].sort((a,b)=>(instances[a]?.instanceName||'').localeCompare(instances[b]?.instanceName||''));
    for(const id of orderedIds){
      const inst=instances[id];if(!inst)continue;
      for(const p of inst.ports){
        const params=_exportParams(inst);
        const rp=resolvePortForExport(p,params);
        const tie=inst._ties[p.name]||'';
        const topPort=tie.startsWith('top:')?tie.slice(4):null;
        const isInt=edges.some(c=>(c.srcInst===id&&c.srcPort===p.name&&idSet.has(c.dstInst))||(c.dstInst===id&&c.dstPort===p.name&&idSet.has(c.srcInst)));
        const extConns=edges.filter(c=>(c.srcInst===id&&c.srcPort===p.name&&!idSet.has(c.dstInst))||(c.dstInst===id&&c.dstPort===p.name&&!idSet.has(c.srcInst)));
        const isExt=extConns.length>0;
        // Skip tie/float (handled internally)
        if(tie&&tie!==''&&!tie.startsWith('top:'))continue;
        // Include if: externally connected, or has top: tie, or is unconnected output
        if(!isExt&&!topPort&&(isInt||p.direction!=='output'))continue;
        // Generate a port for each external connection (fanout support)
        if(topPort){
          const cand={...rp,name:topPort,_params:params};
          if(!sigs[topPort]){
            sigs[topPort]=cand;
          }else{
            const prevB=portWidthBits(sigs[topPort],sigs[topPort]._params);
            const curB=portWidthBits(rp,params);
            if(curB!=null&&(prevB==null||curB>prevB))sigs[topPort]=cand;
          }
        }else if(isExt){
          for(const extConn of extConns){
            const name=_wName(extConn,extConn);
            if(!sigs[name]||p.direction==='output')sigs[name]={...rp,name,_params:params};
          }
        }else if(!sigs[p.name])sigs[p.name]={...rp,_params:params};
      }
    }
    return Object.values(sigs).sort((a,b)=>a.name.localeCompare(b.name));
  }
  // Generate a module for a set of instances, with optional children wrappers & [mica4 A3] exposed scopeParams
  function genModule(modName,instIds,childWrappers,wrapperId=null,scopeParams=[]){
    const exposedSet=new Set((scopeParams||[]).map(p=>p.name));
    const wObj=wrapperId?wrappers.find(x=>x.id===wrapperId):null;
    const wRenames=Object.assign(Object.create(null),wObj?.portRenames);
    const idSet=new Set(instIds); // direct instances only
    // Build map: all wrapper instances (direct + child)
    const allWrapperInsts=new Set(instIds);
    for(const cw of childWrappers||[]){for(const ci of cw.instances)allWrapperInsts.add(ci);}
    const instChildMap={};
    for(const cw of childWrappers||[]){for(const ci of cw.instances)instChildMap[ci]=cw;}
    // Collect all connections touching this wrapper's instances
    const allConns=[];
    for(const c of edges){
      const sa=allWrapperInsts.has(c.srcInst),da=allWrapperInsts.has(c.dstInst);
      if(!sa&&!da)continue;
      // Skip if both ends in the same child wrapper (handled by that child)
      if(instChildMap[c.srcInst]&&instChildMap[c.dstInst]&&instChildMap[c.srcInst]===instChildMap[c.dstInst])continue;
      allConns.push(c);
    }
    allConns.sort((a,b)=>((instances[a.srcInst]?.instanceName||'')+'.'+a.srcPort)
      .localeCompare((instances[b.srcInst]?.instanceName||'')+'.'+b.srcPort));
    // Categorize: internal (both in wrapper) vs external (any outside)
    const internalWires=new Map(); // wireName → info
    const externalPorts=Object.create(null); // name → port info
    const srcWireMap={}; // srcKey → primary wire name
    const srcConsumers={}; // srcKey → [wn, ...]
    // [mica6 P0 #2] Collect incoming edges per wire name to detect uniform vs mixed srcSlice
    const incomingByWn=new Map();
    for(const c of allConns){
      const sIn=allWrapperInsts.has(c.srcInst),dIn=allWrapperInsts.has(c.dstInst);
      if(!sIn&&dIn){
        const wn=_wName(c,c);
        if(!incomingByWn.has(wn))incomingByWn.set(wn,[]);
        incomingByWn.get(wn).push(c);
      }
    }
    const uniformSrcSliceByWn=new Map();
    for(const [wn,incoming] of incomingByWn.entries()){
      const firstSl=incoming[0]?.srcSlice||null;
      if(firstSl&&incoming.every(e=>(e.srcSlice||null)===firstSl)){
        uniformSrcSliceByWn.set(wn,firstSl);
      }
    }
    for(const c of allConns){
      const wn=_wName(c,c);
      const bothIn=allWrapperInsts.has(c.srcInst)&&allWrapperInsts.has(c.dstInst);
      if(bothIn){
        // Internal wire
        const isSrcIf=!!parser.modules[instances[c.srcInst]?.moduleKey]?.isInterface;
        const isDstIf=!!parser.modules[instances[c.dstInst]?.moduleKey]?.isInterface;
        const sp=instances[c.srcInst]?.getPort(c.srcPort);
        const dp=instances[c.dstInst]?.getPort(c.dstPort);
        const prior=internalWires.get(wn);
        if(!prior||(!prior.fromDriver&&sp?.direction==='output')){
          const srcInstTmp=instances[c.srcInst];
          const rsp=resolvePortForExport(sp,_exportParams(srcInstTmp),exposedSet,srcInstTmp?.params,_localParamsOf(srcInstTmp));
          internalWires.set(wn,{fromDriver:sp?.direction==='output',type:rsp?.type||'',width:rsp?.width||'',dims:rsp?.dimensions||[],isInterface:rsp?.direction==='interface'&&rsp?.ifType,ifType:rsp?.ifType||'',ifModport:rsp?.ifModport||'',hasExplicitIf:prior?.hasExplicitIf||isSrcIf||isDstIf,isInout:prior?.isInout||sp?.direction==='inout'||dp?.direction==='inout'});
        }else{
          const iw=internalWires.get(wn);
          if(isSrcIf||isDstIf)iw.hasExplicitIf=true;
          if(instances[c.srcInst]?.getPort(c.srcPort)?.direction==='inout'||instances[c.dstInst]?.getPort(c.dstPort)?.direction==='inout')iw.isInout=true;
        }
        // Track fanout for direct-instance non-interface sources ([audit P0-2])
        if(idSet.has(c.srcInst)&&instances[c.srcInst]?.getPort(c.srcPort)?.direction!=='interface'){
          const srcKey=c.srcInst+'::'+c.srcPort;
          if(!srcConsumers[srcKey]){srcConsumers[srcKey]=[wn];srcWireMap[srcKey]=wn;}
          else{srcConsumers[srcKey].push(wn);}
        }
      }else{
        // External port ([v3 #8 + mica3 #2 + mica6 P0 #2 + P1 #5 + micartl #6/#13])
        const srcIn=allWrapperInsts.has(c.srcInst);
        const inside=srcIn?c.srcInst:c.dstInst;
        const insidePort=srcIn?c.srcPort:c.dstPort;
        const insideInst=instances[inside];
        let ip=insideInst?.getPort(insidePort);
        const params=_exportParams(insideInst);
        const rip=resolvePortForExport(ip,params,exposedSet,insideInst?.params,_localParamsOf(insideInst));
        let extPortBase=rip;
        let extWidth=rip?.width||'';
        let extDims=rip?.dimensions||[];
        let extType=rip?.type||'';
        let extParams=params;
        let extInstParams=insideInst?.params;
        let extLocalParams=_localParamsOf(insideInst);
        let narrowedSrcSlice=null;
        if(!srcIn){
          const srcInstObj=instances[c.srcInst];
          const srcPortObj=srcInstObj?.getPort(c.srcPort);
          const srcParams=_exportParams(srcInstObj);
          const srcLocalParams=_localParamsOf(srcInstObj);
          const rsp=srcPortObj?resolvePortForExport(srcPortObj,srcParams,exposedSet,srcInstObj?.params,srcLocalParams):null;
          const incEdges=incomingByWn.get(wn)||[];
          const hasAnySrcSlice=incEdges.some(e=>!!e.srcSlice);
          if(uniformSrcSliceByWn.has(wn)&&rsp){
            // [micartl #6] Multi-dim slice shape derivation (preserves packed width when slicing unpacked array)
            const shape=_slicePortShape(rsp,c.srcSlice,srcParams);
            extWidth=shape.width;
            extDims=shape.dimensions;
            extType=_sliceExportType(rsp,c.srcSlice);
            extParams=srcParams;
            extInstParams=srcInstObj?.params;
            extLocalParams=srcLocalParams;
            narrowedSrcSlice=c.srcSlice;
          }else if(hasAnySrcSlice&&rsp){
            extPortBase=rsp;
            extWidth=rsp.width||'';
            extDims=rsp.dimensions||[];
            extType=rsp.type||'';
            extParams=srcParams;
            extInstParams=srcInstObj?.params;
            extLocalParams=srcLocalParams;
          }else if(c.dstSlice&&rsp){
            extPortBase=rsp;
            extWidth=rsp.width||'';
            extDims=rsp.dimensions||[];
            extType=rsp.type||'';
            extParams=srcParams;
            extInstParams=srcInstObj?.params;
            extLocalParams=srcLocalParams;
          }
        }
        // [micartl #13.3] If any connection on wn has an output driver inside this wrapper, force direction='output'
        const hasInternalOutDriver=srcIn&&(ip?.direction==='output')||connections.some(oc=>_wName(oc,oc)===wn&&allWrapperInsts.has(oc.srcInst)&&instances[oc.srcInst]?.getPort(oc.srcPort)?.direction==='output');
        const extDir=hasInternalOutDriver?'output':(ip?.direction||'input');
        const extPortName=wRenames[wn]||wn;
        if(!externalPorts[wn]){
          externalPorts[wn]={...extPortBase,width:extWidth,dimensions:extDims,type:extType,name:extPortName,_autoName:wn,direction:extDir,_params:extParams,_instParams:extInstParams,_localParams:extLocalParams,_narrowedSrcSlice:narrowedSrcSlice};
        }else{
          if(hasInternalOutDriver)externalPorts[wn].direction='output';
          else if(extDir==='inout'&&externalPorts[wn].direction!=='output')externalPorts[wn].direction='inout';
          // [mica_wrap 1.2] Downgrade wrapper boundary interface port to bare interface when multiple modports (e.g. slave + monitor) share it
          if(extDir==='interface'&&externalPorts[wn].ifModport&&extPortBase?.ifModport&&externalPorts[wn].ifModport!==extPortBase.ifModport){
            externalPorts[wn].ifModport='';
          }
        }
        if(idSet.has(c.srcInst)&&instances[c.srcInst]?.getPort(c.srcPort)?.direction!=='interface'){
          const srcKey=c.srcInst+'::'+c.srcPort;
          if(!srcConsumers[srcKey]){srcConsumers[srcKey]=[wn];}
          else{srcConsumers[srcKey].push(wn);}
          srcWireMap[srcKey]=wn;
        }
      }
    }
    // [micanew P0 #7] Downgrade wrapper boundary interface port to bare interface if internal connections on wn use multiple distinct modports
    for(const [wn,ep] of Object.entries(externalPorts)){
      if(ep.direction!=='interface'||!ep.ifModport)continue;
      const seenMps=new Set([ep.ifModport]);
      for(const c of allConns){
        if(_wName(c,c)!==wn)continue;
        if(allWrapperInsts.has(c.srcInst)){const mp=instances[c.srcInst]?.getPort(c.srcPort)?.ifModport;if(mp)seenMps.add(mp);}
        if(allWrapperInsts.has(c.dstInst)){const mp=instances[c.dstInst]?.getPort(c.dstPort)?.ifModport;if(mp)seenMps.add(mp);}
      }
      if(seenMps.size>1)ep.ifModport='';
    }
    // Add top-tied signals and [mica4 A1 + MICA-05] _exposeTop outputs as external ports (order-independent)
    const exposeAssigns=[];
    const sortedInstIdsForTop=[...instIds].sort((a,b)=>(instances[a]?.instanceName||'').localeCompare(instances[b]?.instanceName||''));
    for(const id of sortedInstIdsForTop){
      const inst=instances[id];if(!inst)continue;
      for(const p of inst.ports){
        const tie=inst._ties[p.name]||'';
        if(tie.startsWith('top:')){
          const tn=tie.slice(4);
          const params=_exportParams(inst);
          const lps=_localParamsOf(inst);
          const rp=resolvePortForExport(p,params,exposedSet,inst.params,lps);
          const cand={...rp,name:wRenames[tn]||tn,_autoName:tn,_params:params,_instParams:inst.params,_localParams:lps};
          if(!externalPorts[tn]){
            externalPorts[tn]=cand;
          }else{
            const prevB=portWidthBits(externalPorts[tn],externalPorts[tn]._params);
            const curB=portWidthBits(rp,params);
            if(curB!=null&&(prevB==null||curB>prevB))externalPorts[tn]=cand;
          }
        }
        const expTop=inst._exposeTop?.[p.name];
        if(expTop){
          const params=_exportParams(inst);
          const lps=_localParamsOf(inst);
          const rp=resolvePortForExport(p,params,exposedSet,inst.params,lps);
          const portNm=wRenames[expTop]||expTop;
          if(!externalPorts[expTop])externalPorts[expTop]={...rp,name:portNm,_autoName:expTop,direction:'output',_params:params,_instParams:inst.params,_localParams:lps};
          const srcKey=id+'::'+p.name;
          const wireN=srcWireMap[srcKey]||(allConns.find(c=>c.srcInst===id&&c.srcPort===p.name)?_wName(allConns.find(c=>c.srcInst===id&&c.srcPort===p.name),null):null);
          if(wireN)exposeAssigns.push({portNm,wireN});
        }
        // [v3.6 1.1] Per-slot top ties (_sliceTopTies: { [portName]: [{ slice, topName }] })
        const sliceTies=inst._sliceTopTies?.[p.name];
        if(Array.isArray(sliceTies)&&sliceTies.length>0){
          const params=_exportParams(inst);
          const lps=_localParamsOf(inst);
          const rp=resolvePortForExport(p,params,exposedSet,inst.params,lps);
          for(const st of sliceTies){
            if(!st||!st.slice||!st.topName)continue;
            const shaped=typeof _slicePortShape==='function'?_slicePortShape(rp,st.slice,params):rp;
            const portNm=wRenames[st.topName]||st.topName;
            if(!externalPorts[st.topName])externalPorts[st.topName]={...rp,type:_sliceExportType(rp,st.slice),width:shaped.width||'',dimensions:[...(shaped.dimensions||[])],name:portNm,_autoName:st.topName,_params:params,_instParams:inst.params,_localParams:lps};
          }
        }
      }
    }
    // Build ext array and module header
    let ext=Object.values(externalPorts).sort((a,b)=>a.name.localeCompare(b.name));
    // Add child wrapper ports that are externally connected (skip if already internal)
    for(const cw of childWrappers||[]){
      const childPorts=wrapperPortMap.get(cw.id)||extSignals(cw.instances);
      for(const ep of childPorts){
        const keyN=ep._autoName||ep.name;
        if(internalWires.has(keyN)||internalWires.has(ep.name))continue;
        const existing=ext.find(e=>(e._autoName||e.name)===keyN||e.name===keyN);
        if(!existing){
          ext.push({...ep,name:wRenames[keyN]||keyN,_autoName:keyN});
        }else if(ep.direction==='output'){
          existing.direction='output';
        }else if(existing.direction==='interface'&&(!ep.ifModport||(existing.ifModport&&ep.ifModport!==existing.ifModport))){
          existing.ifModport='';
        }
      }
    }
    ext.sort((a,b)=>a.name.localeCompare(b.name));
    if(wrapperId)wrapperPortMap.set(wrapperId,ext);
    if(wrapperId&&scopeSnapshot)scopeSnapshot.set(wrapperId,{ids:new Set(allWrapperInsts),ports:ext});
    // [mica5 P0 #1 + mica6 P0 #1] Unified lookup covering both direct externalPorts and child-wrapper passthrough ports
    const extNameMap=new Map(ext.map(e=>[e._autoName||e.name,e.name]));
    const _sigName=k=>extNameMap.get(k)||(externalPorts[k]?externalPorts[k].name:k);
    // [mica4 A6 + mica4 P2-2] Collect SV package imports only for non-builtin custom types
    const hasCustomType=ext.some(e=>_isCustomSvType(e.type))||[...internalWires.values()].some(info=>_isCustomSvType(info.type));
    const scopeImports=[];
    if(hasCustomType){
      for(const id of allWrapperInsts){
        const inst=instances[id];if(!inst)continue;
        const md=parser.getModule(inst.moduleKey);
        for(const imp of [...(md?.unitImports||[]),...(md?.imports||[])]){
          if(!scopeImports.includes(imp))scopeImports.push(imp);
        }
      }
      scopeImports.sort();
    }
    let v=`module ${modName}`;
    if(scopeImports.length>0){
      v+=`\n`+scopeImports.map(imp=>`    import ${imp};`).join('\n');
    }
    if(scopeParams&&scopeParams.length>0){
      v+=` #(\n`+scopeParams.map(sp=>`    parameter ${sp.name} = ${sp.default}`).join(',\n')+`\n)`;
    }
    v+=` (\n`;
    v+=ext.map(e=>'    '+_svPortDecl(e,exposedSet)).join(',\n')+'\n);\n\n';
    // [D9 + v3.1 2.4] Collect sliced destination vectors & ports with constSlices before wire declarations
    const slicedDstGroups=new Map(); // `${dstInst}::${dstPort}` -> { wireName, port, inst, conns: [] }
    const _ensureSlicedDstGroup=(dstInstId,dstPortName)=>{
      const dKey=dstInstId+'::'+dstPortName;
      if(!slicedDstGroups.has(dKey)){
        const dInst=instances[dstInstId],dPort=dInst?.getPort(dstPortName);
        // Interface slices are bound by ifArrayBindings below. Ordinary
        // vector assignments would refer to nonexistent Modport nets.
        if(!dInst||!dPort||dPort.direction==='interface')return null;
        const rdp=resolvePortForExport(dPort,_exportParams(dInst),exposedSet,dInst.params,_localParamsOf(dInst));
        const vecWire=_wireReg.register('w_'+_cleanWire(dInst.instanceName||dstInstId)+'_'+_cleanWire(dstPortName));
        slicedDstGroups.set(dKey,{wireName:vecWire,port:rdp,inst:dInst,conns:[]});
        if(!internalWires.has(vecWire)){
          internalWires.set(vecWire,{type:rdp?.type||'',width:rdp?.width||'',dims:rdp?.dimensions||[],isInterface:false,ifType:'',ifModport:'',isSlicedDst:true});
        }else{
          internalWires.get(vecWire).isSlicedDst=true;
        }
      }
      return slicedDstGroups.get(dKey);
    };
    for(const c of allConns){
      if(!c.dstSlice||!idSet.has(c.dstInst))continue;
      if(allConns.some(x=>x.dstInst===c.dstInst&&x.dstPort===c.dstPort&&!x.dstSlice))continue;
      const grp=_ensureSlicedDstGroup(c.dstInst,c.dstPort);
      if(grp)grp.conns.push(c);
    }
    for(const id of instIds){
      const inst=instances[id];if(!inst)continue;
      if(inst._constSlices){
        for(const [pn,list] of Object.entries(inst._constSlices)){
          if(Array.isArray(list)&&list.some(cs=>cs&&cs.slice&&cs.value))_ensureSlicedDstGroup(id,pn);
        }
      }
      if(inst._sliceTopTies){
        for(const [pn,list] of Object.entries(inst._sliceTopTies)){
          if(!Array.isArray(list)||!list.some(st=>st&&st.slice&&st.topName))continue;
          const p=inst.getPort(pn);
          if(p?.direction==='input')_ensureSlicedDstGroup(id,pn);
          else if(p?.direction==='output'){
            const srcKey=id+'::'+pn;
            if(!srcWireMap[srcKey]){
              const rp=resolvePortForExport(p,_exportParams(inst),exposedSet,inst.params,_localParamsOf(inst));
              const wn=_wireReg.register('w_'+_cleanWire(inst.instanceName||id)+'_'+_cleanWire(pn));
              srcWireMap[srcKey]=wn;
              if(!internalWires.has(wn))internalWires.set(wn,{type:rp?.type||'',width:rp?.width||'',dims:rp?.dimensions||[],isInterface:false,ifType:'',ifModport:''});
            }
          }
        }
      }
    }
    // [MICA-01] Resolve slice expressions against current module's exposedSet (fold fixed params, map bound params)
    const _emitSlice=(sliceStr,instObj)=>{
      if(!sliceStr||!instObj)return sliceStr||'';
      if(typeof _resolveSliceForScope==='function'){
        const res=_resolveSliceForScope(sliceStr,instObj,exposedSet,wrapperId,_exportParams(instObj));
        if(res&&res.ok)return res.slice;
      }
      return sliceStr;
    };
    // Parameter overrides can change both the port bounds and the selected
    // lanes. Give the elaborated variable a default, then drive its slices.
    if(exposedSet.size){
      for(const grp of slicedDstGroups.values()){
        const pn=grp.port.name;
        const slices=[
          ...grp.conns.map(c=>c.dstSlice),
          ...(grp.inst._constSlices?.[pn]||[]).map(c=>c.slice),
          ...(grp.inst._sliceTopTies?.[pn]||[]).map(c=>c.slice),
        ];
        const dims=[...(grp.port.dimensions||[]),...slices.map(sl=>_emitSlice(sl,grp.inst))];
        if(_extractParamSymbols(grp.port.width,dims).some(id=>exposedSet.has(id))){
          grp.dynamicFill=true;
          internalWires.get(grp.wireName).dynamicFill=true;
        }
      }
    }
    // Declare all wires (skip interface type connections entirely)
    const wireEntries=[...internalWires.entries()].filter(([wn,info])=>!info.isInterface&&!externalPorts[wn])
      .sort((a,b)=>a[0].localeCompare(b[0]));
    for(const [wn,info] of wireEntries){
      const rawT=String(info.type||'').trim();
      const is2StateBuiltin=_vectorNetType.test(rawT);
      let wireDecl='wire';
      let extraW='';
      if(rawT){
        if(info.isInout||info.isSlicedDst){
          if(is2StateBuiltin){
            wireDecl='wire logic';
            const intB=typeof _builtinTypeBits==='function'?_builtinTypeBits(rawT):null;
            if(intB&&intB>1)extraW=` [${intB-1}:0]`;
          }else{
            const st=typeof parser!=='undefined'&&parser.getStruct?.(rawT);
            if(info.isSlicedDst&&st?.hasTwoState&&st.totalBits>0){
              wireDecl='wire logic';
              extraW=` [${st.totalBits-1}:0]`;
            }else{
              if(st?.hasTwoState)v+='    // Check two-state packed struct net support on the target simulator.\n';
              wireDecl=`wire ${rawT}`;
            }
          }
        }else{
          wireDecl=rawT;
        }
      }
      if(info.dynamicFill){
        const dataType=wireDecl.replace(/^wire\b\s*/,'');
        wireDecl=!dataType||/^(signed|unsigned)$/.test(dataType)?('logic '+dataType).trim():dataType;
      }
      const d=(info.dims||[]).map(x=>`[${x}]`).join('');
      if(info.width&&info.width!=='1'){wireDecl+=` ${info.width}`;}
      if(extraW)wireDecl+=extraW;
      v+=`    ${wireDecl} ${wn}${d};\n`;
    }
    // Fanout assign: extra consumers → primary
    for(const [sk,consumers] of Object.entries(srcConsumers)){
      if(consumers.length>1){
        const primary=_sigName(srcWireMap[sk]);
        for(let i=0;i<consumers.length;i++){
          const cons=_sigName(consumers[i]);
          if(cons&&cons!==primary)v+=`    assign ${cons} = ${primary};\n`;
        }
      }
    }
    // [D9 + v3 #17 + mica4 A4 + v3.1 2.4 + MICA-01/02] Emit slice assignments, constSlices, and multi-dim default 0/1 fill
    for(const grp of slicedDstGroups.values()){
      const dstParams=_exportParams(grp.inst);
      const fillBit=grp.inst?._dstDefaultFill?.[grp.port.name]==='1'?'1':'0';
      const rawSlices=[];
      const prefix=grp.dynamicFill?'        ':'    assign ';
      if(grp.dynamicFill){
        v+="    always_comb begin\n";
        const indices=(grp.port.dimensions||[]).map((_,i)=>'mica_idx_'+i);
        const loop=indices.length?'foreach ('+grp.wireName+'['+indices.join(',')+']) ':'';
        const lhs=grp.wireName+indices.map(idx=>'['+idx+']').join('');
        v+="        "+loop+lhs+" = '"+fillBit+";\n";
      }
      for(const c of grp.conns){
        const rawWn=_wName(c,c);
        let srcExpr=_sigName(rawWn);
        if(c.srcSlice&&(allWrapperInsts.has(c.srcInst)||!uniformSrcSliceByWn.has(rawWn)))srcExpr+=_emitSlice(c.srcSlice,instances[c.srcInst]);
        if(c.invert)srcExpr='~'+srcExpr;
        v+=`${prefix}${grp.wireName}${_emitSlice(c.dstSlice,grp.inst)} = ${srcExpr};\n`;
        rawSlices.push(c.dstSlice);
      }
      for(const cs of (grp.inst?._constSlices?.[grp.port.name]||[])){
        if(!cs||!cs.slice||!cs.value)continue;
        v+=`${prefix}${grp.wireName}${_emitSlice(cs.slice,grp.inst)} = ${cs.value};\n`;
        rawSlices.push(cs.slice);
      }
      for(const st of (grp.inst?._sliceTopTies?.[grp.port.name]||[])){
        if(!st||!st.slice||!st.topName)continue;
        v+=`${prefix}${grp.wireName}${_emitSlice(st.slice,grp.inst)} = ${_sigName(st.topName)};\n`;
        rawSlices.push(st.slice);
      }
      if(grp.dynamicFill){
        v+="    end\n";
        continue;
      }
      const origPort=grp.inst?.getPort?.(grp.port.name)||grp.port;
      const cov=typeof _analyzeMultiDimCoverage==='function'?_analyzeMultiDimCoverage(origPort,rawSlices,dstParams):null;
      const useSvTypeFill=!!(grp.port?.type&&!/^\s*(?:logic|bit|wire|reg)(?:\s+(?:signed|unsigned))?\s*$/i.test(grp.port.type));
      const _fmtFillLit=(u)=>{
        if(u.remUnpackedCount>0)return `'{default: '${fillBit}}`;
        if(useSvTypeFill&&u.dimKind!=='struct'&&u.dimKind!=='builtin')return `'${fillBit}`;
        if(typeof u.totalBits==='number'&&u.totalBits>0){
          return u.totalBits===1?`1'b${fillBit}`:(fillBit==='1'?`{${u.totalBits}{1'b1}}`:`${u.totalBits}'b0`);
        }
        return `'${fillBit}`;
      };
      if(cov&&cov.resolvable){
        for(const u of cov.uncovered){
          if(u.isRangeUnpacked&&u.gLo!=null&&u.gHi!=null){
            const basePrefix=u.path.replace(/\[[^\]]+\]$/,'');
            const lit=_fmtFillLit(u);
            for(let k=u.gLo;k<=u.gHi;k++)v+=`    assign ${grp.wireName}${basePrefix}[${k}] = ${lit};\n`;
          }else{
            v+=`    assign ${grp.wireName}${u.path} = ${_fmtFillLit(u)};\n`;
          }
        }
      }else{
        const _isMultiSeg=sl=>(typeof _extractTopBrackets==='function'?_extractTopBrackets(String(sl||'')).length:0)>1;
        const isMultiDimSlice=grp.conns.some(c=>_isMultiSeg(c.dstSlice))
          ||(grp.inst?._constSlices?.[grp.port.name]||[]).some(cs=>_isMultiSeg(cs?.slice))
          ||(grp.inst?._sliceTopTies?.[grp.port.name]||[]).some(st=>_isMultiSeg(st?.slice))
          ||/\]\s*\[/.test(grp.port?.width||'');
        if(isMultiDimSlice)v+=`    // WARNING: partial multi-dim dstSlice on ${grp.wireName}; verify unassigned sub-element bits\n`;
      }
    }
    for(const ea of exposeAssigns){
      const rhs=_sigName(ea.wireN);
      if(ea.portNm!==rhs)v+=`    assign ${ea.portNm} = ${rhs};\n`;
    }
    for(const id of instIds){
      const inst=instances[id];if(!inst||!inst._sliceTopTies)continue;
      for(const [pn,list] of Object.entries(inst._sliceTopTies)){
        const p=inst.getPort(pn);if(!p)continue;
        if(p.direction==='inout'){
          for(const st of (list||[])){
            if(!st||!st.slice||!st.topName)continue;
            v+=`    // WARNING: inout slice top-tie on ${inst.instanceName}.${pn}${st.slice} -> ${_sigName(st.topName)} requires manual alias/bridge\n`;
          }
          continue;
        }
        if(p.direction!=='output')continue;
        const wn=srcWireMap[id+'::'+pn];if(!wn)continue;
        for(const st of (list||[])){
          if(!st||!st.slice||!st.topName)continue;
          v+=`    assign ${_sigName(st.topName)} = ${_sigName(wn)}${_emitSlice(st.slice,inst)};\n`;
        }
      }
    }
    if(wireEntries.length>0||slicedDstGroups.size>0||exposeAssigns.length>0)v+='\n';
    // [mica7 P1 #1 + micartl #10] Pre-scan SV interface array slice connections
    const orderedInstIds=[...instIds].sort((a,b)=>(instances[a]?.instanceName||'').localeCompare(instances[b]?.instanceName||''));
    const ifArrayDecls=[];
    const implicitWireToArrSlice=new Map();
    const implicitArrAbsorbedWires=new Set();
    const ifArrayBindings=new Map(); // `${instId}::${portName}` -> { mergeable, arrInstName, mapNotes }
    const ifInstToArrSlice=new Map(); // merged interface instId -> `${arrInstName}[idx]`
    const arrDimSpecMap=new Map(); // arrInstName -> dimSpec
    const mergedIfInsts=new Set();
    for(const id of orderedInstIds){
      const inst=instances[id];if(!inst)continue;
      if(parser.modules[inst.moduleKey]?.isInterface)continue;
      const instParams=_exportParams(inst);
      for(const p of inst.ports){
        if(p.direction!=='interface'||!(p.dimensions||[]).length)continue;
        const ifSliceConns=allConns.filter(c=>(c.srcInst===id&&c.srcPort===p.name&&c.srcSlice)||(c.dstInst===id&&c.dstPort===p.name&&c.dstSlice));
        if(!ifSliceConns.length)continue;
        // [micartl #10.2 + micanew P0 #6] If all slice peers lie outside current wrapper subtree, skip local merge
        if(ifSliceConns.every(ic=>!allWrapperInsts.has(ic.srcInst===id?ic.dstInst:ic.srcInst)))continue;
        const peerTypes=new Set();
        const paramSigs=new Set();
        const mapNotes=[];
        const peerEntries=[];
        const reuseArrNames=new Set();
        let allReuseMatch=true;
        let canMerge=true;
        const _isSingleIdxSlice=sl=>{
          const s=String(sl||'').trim();
          const br=typeof _extractTopBrackets==='function'?_extractTopBrackets(s):[];
          return br.length===1&&br[0].start===0&&br[0].end===s.length&&!!br[0].inner.trim()&&(typeof _splitTopColon==='function'?!_splitTopColon(br[0].inner):!br[0].inner.includes(':'));
        };
        for(const ic of ifSliceConns){
          const sl=String(ic.srcInst===id?ic.srcSlice:ic.dstSlice||'').trim();
          const normSl=sl.replace(/\s+/g,'');
          const otherId=ic.srcInst===id?ic.dstInst:ic.srcInst;
          const otherInst=instances[otherId];
          const otherMod=otherInst?parser.modules[otherInst.moduleKey]:null;
          mapNotes.push(`${sl}=${otherInst?.instanceName||_sigName(_wName(ic,ic))}`);
          if(!_isSingleIdxSlice(sl)){canMerge=false;allReuseMatch=false;continue;}
          const existingMapped=ifInstToArrSlice.get(otherId);
          if(existingMapped&&existingMapped.replace(/\s+/g,'').endsWith(normSl)){
            const arrPrefix=existingMapped.slice(0,existingMapped.lastIndexOf('['));
            reuseArrNames.add(arrPrefix);
          }else{
            allReuseMatch=false;
          }
          if(!otherInst||!otherMod?.isInterface||!idSet.has(otherId)||mergedIfInsts.has(otherId)){canMerge=false;continue;}
          if(otherInst.ports.some(op=>op.direction!=='interface')){canMerge=false;continue;}
          peerTypes.add(otherMod.name);
          paramSigs.add(JSON.stringify(Object.entries(otherInst.params||{})
            .sort(([a],[b])=>a.localeCompare(b))
            .map(([key,value])=>[key,value,otherInst._paramOverrides?.[key]===true])));
          peerEntries.push({otherId,sl:normSl,inst:otherInst,mod:otherMod});
        }
        const allRegularPeers=ifSliceConns.every(ic=>{
          const oid=ic.srcInst===id?ic.dstInst:ic.srcInst;
          const oPortName=ic.srcInst===id?ic.dstPort:ic.srcPort;
          const oMod=instances[oid]?parser.modules[instances[oid].moduleKey]:null;
          const oPort=instances[oid]?.getPort(oPortName);
          const sl=String(ic.srcInst===id?ic.srcSlice:ic.dstSlice||'').trim();
          // [micanew P0 #6] Skip array merge if peer is also an interface array (avoid dual-side disconnected arrays)
          return instances[oid]&&!oMod?.isInterface&&!(oPort?.dimensions||[]).length&&allWrapperInsts.has(oid)&&_isSingleIdxSlice(sl);
        });
        const dimSpec=(p.dimensions||[]).map(d=>`[${resolveDimensionExpr(d,instParams)}]`).join('');
        const ifTypeName=p.ifType||(peerTypes.size===1?[...peerTypes][0]:'');
        const reusedArr=reuseArrNames.size===1?[...reuseArrNames][0]:null;
        if(allRegularPeers&&ifTypeName&&dimSpec){
          const arrInstName=_wireReg.register(`${_cleanWire(inst.instanceName)}_${_cleanWire(p.name)}_arr`);
          ifArrayDecls.push(`    // [MICA] Implicit interface array for ${inst.instanceName}.${p.name} (${mapNotes.join(', ')})\n    ${ifTypeName} ${arrInstName} ${dimSpec} ();\n`);
          ifArrayBindings.set(id+'::'+p.name,{mergeable:true,arrInstName,mapNotes});
          arrDimSpecMap.set(arrInstName,dimSpec);
          for(const ic of ifSliceConns){
            const normSl=String(ic.srcInst===id?ic.srcSlice:ic.dstSlice||'').replace(/\s+/g,'');
            const icWn=_wName(ic,ic);
            implicitWireToArrSlice.set(icWn,`${arrInstName}${normSl}`);
            implicitArrAbsorbedWires.add(icWn);
          }
        }else if(allReuseMatch&&reusedArr&&arrDimSpecMap.get(reusedArr)===dimSpec){
          ifArrayBindings.set(id+'::'+p.name,{mergeable:true,arrInstName:reusedArr,mapNotes});
        }else if(canMerge&&ifTypeName&&peerTypes.size===1&&paramSigs.size<=1&&dimSpec&&peerEntries.length===ifSliceConns.length){
          const arrInstName=_wireReg.register(`u_${_cleanWire(inst.instanceName)}_${_cleanWire(p.name)}_arr`);
          const firstPeer=peerEntries[0];
          const pDefs={};
          for(const dp of (firstPeer.mod?.params||[]))if(!dp.isLocal)pDefs[dp.name]=dp.default||dp.value||'';
          const pChanged={};
          for(const [k,vl] of Object.entries(firstPeer.inst.params||{})){
            if(pDefs[k]!==vl||firstPeer.inst._paramOverrides?.[k]===true)pChanged[k]=vl;
          }
          const paramClause=Object.keys(pChanged).length>0
            ?` #(\n${Object.entries(pChanged).sort(([a],[b])=>a.localeCompare(b)).map(([k,vl])=>`        .${k}(${vl})`).join(',\n')}\n    )`
            :'';
          ifArrayDecls.push(`    // [MICA] Interface array for ${inst.instanceName}.${p.name} (${mapNotes.join(', ')})\n    ${ifTypeName}${paramClause} ${arrInstName} ${dimSpec} ();\n`);
          ifArrayBindings.set(id+'::'+p.name,{mergeable:true,arrInstName,mapNotes});
          arrDimSpecMap.set(arrInstName,dimSpec);
          for(const pe of peerEntries){
            mergedIfInsts.add(pe.otherId);
            ifInstToArrSlice.set(pe.otherId,`${arrInstName}${_emitSlice(pe.sl,inst)}`);
          }
        }else{
          ifArrayBindings.set(id+'::'+p.name,{mergeable:false,mapNotes});
        }
      }
    }
    // [mica_wrap 1.2] Implicit SV interface instantiations for regular <-> regular interface connections
    const implicitIfEntries=[...internalWires.entries()].filter(([wn,info])=>info.isInterface&&!info.hasExplicitIf&&!externalPorts[wn]&&!implicitArrAbsorbedWires.has(wn))
      .sort((a,b)=>a[0].localeCompare(b[0]));
    for(const [wn,info] of implicitIfEntries){
      v+=`    ${info.ifType} ${wn} ();\n`;
    }
    if(ifArrayDecls.length>0)v+=ifArrayDecls.join('')+'\n';
    else if(implicitIfEntries.length>0)v+='\n';
    // Declare explicit SV interface instances before any wrapper or IP
    // references them. A forward reference may create an implicit net.
    let childInstCode='';
    // Child wrapper instances (black box)
    const orderedChildWrappers=[...(childWrappers||[])].sort((a,b)=>(a.instanceName||'').localeCompare(b.instanceName||''));
    for(const cw of orderedChildWrappers){
      if(cw.instances.size===0)continue;
      const cwInsts=new Set(cw.instances||[]);
      if(typeof wrappers!=='undefined'){
        const q=[cw.id],seen=new Set([cw.id]);
        while(q.length){const pid=q.shift();for(const sub of wrappers){if(sub.parent===pid&&!seen.has(sub.id)){seen.add(sub.id);q.push(sub.id);for(const ci of (sub.instances||[]))cwInsts.add(ci);}}}
      }
      // [mica6 P1 #6] Forward exposed parent parameters to child wrapper instantiation
      const cwParamOverrides=[];
      for(const cp of (cw.params||[])){
        if(exposedSet.has(cp.name))cwParamOverrides.push(`        .${cp.name}(${cp.name})`);
      }
      childInstCode+=`    ${cw.name}`;
      if(cwParamOverrides.length>0)childInstCode+=` #(\n${cwParamOverrides.join(',\n')}\n    )`;
      childInstCode+=` ${cw.instanceName} (\n`;
      const ce=wrapperPortMap.get(cw.id)||extSignals(cw.instances);
      const wired=ce.map(e=>{
        const autoKey=e._autoName||e.name;
        const conn=allConns.find(c=>_wName(c,c)===autoKey&&(cwInsts.has(c.dstInst)||cwInsts.has(c.srcInst)));
        if(conn){
          const otherId=cwInsts.has(conn.srcInst)?conn.dstInst:conn.srcInst;
          const otherInst=instances[otherId];
          const isIf=!!(otherInst&&parser.modules[otherInst.moduleKey]?.isInterface);
          const inSet=idSet.has(otherId);
          const isIfPort=e.direction==='interface';
          if(isIf&&inSet&&isIfPort)return `        .${e.name}(${ifInstToArrSlice.get(otherId)||otherInst.instanceName})`;
          // [v3 #8 + mica6 P0 #2 + mica7 P2 #5] Apply srcSlice in parent when child boundary was narrowed uniformly
          if(e._narrowedSrcSlice&&!cwInsts.has(conn.srcInst)&&(allWrapperInsts.has(conn.srcInst)||!uniformSrcSliceByWn.has(autoKey))){
            return `        .${e.name}(${_sigName(autoKey)}${_emitSlice(e._narrowedSrcSlice,instances[conn.srcInst])})`;
          }
        }
        if(implicitWireToArrSlice.has(autoKey))return `        .${e.name}(${implicitWireToArrSlice.get(autoKey)})`;
        return `        .${e.name}(${_sigName(autoKey)})`;
      });
      childInstCode+=wired.join(',\n');
      childInstCode+='\n    );\n\n';
    }
    // Direct instances
    let directInstCode='';
    for(const id of orderedInstIds){
      if(mergedIfInsts.has(id))continue;
      const inst=instances[id];if(!inst)continue;
      let instBlock=`    ${inst.moduleName}`;
      const modDef=parser.getModule(inst.moduleKey);
      const defs={};if(modDef)for(const p of modDef.params)if(!p.isLocal)defs[p.name]=p.default||p.value||'';
      const changed={};for(const [k,vl] of Object.entries(inst.params)){if(defs[k]!==vl||inst._paramOverrides?.[k]===true)changed[k]=vl;}
      if(Object.keys(changed).length>0)instBlock+=` #(\n${Object.entries(changed).sort(([a],[b])=>a.localeCompare(b)).map(([k,vl])=>`        .${k}(${vl})`).join(',\n')}\n    )`;
      instBlock+=` ${inst.instanceName} (\n`;
      const cnns=[];
      const unconnMode=typeof confUnconnInput!=='undefined'?confUnconnInput:'empty';
      const portOrderMode=typeof confExportPortOrder!=='undefined'?confExportPortOrder:'decl';
      // [v3.7 4.4] Build review-friendly grouped port order or preserve declaration order
      const portEntries=[];
      if(portOrderMode==='group'&&((inst.portGroups||[]).length>0||(inst.clocks||[]).length>0||(inst.resets||[]).length>0)){
        const emitted=new Set();
        const pushSection=(title,names)=>{
          const list=names.map(nm=>inst.getPort(nm)).filter(p=>p&&!emitted.has(p.name)&&!(p.direction==='interface'&&parser.modules[inst.moduleKey]?.isInterface));
          if(!list.length)return;
          list.forEach((p,idx)=>{emitted.add(p.name);portEntries.push({p,sectionHeader:idx===0?title:null});});
        };
        if((inst.clocks||[]).length||(inst.resets||[]).length)pushSection('Clock / Reset',[...(inst.clocks||[]),...(inst.resets||[])]);
        for(const grp of (inst.portGroups||[])){
          const label=grp.slotMeta?.parentGroup||grp.name;
          pushSection(label,grp.portNames||[]);
        }
        const rest=inst.ports.filter(p=>!emitted.has(p.name)&&!(p.direction==='interface'&&parser.modules[inst.moduleKey]?.isInterface));
        if(rest.length){
          rest.forEach((p,idx)=>portEntries.push({p,sectionHeader:idx===0?'Other':null}));
        }
      }else{
        for(const p of inst.ports){
          if(p.direction==='interface'&&parser.modules[inst.moduleKey]?.isInterface)continue;
          portEntries.push({p,sectionHeader:null});
        }
      }
      let pendingHdr=null;
      const _pushCnn=line=>{
        const hdr=pendingHdr;
        pendingHdr=null;
        cnns.push({hdr,line});
      };
      for(const {p,sectionHeader} of portEntries){
        if(sectionHeader)pendingHdr=sectionHeader;
        let tie=inst._ties[p.name]||'';
        const tieKind=(inst._tiesKind||{})[p.name];
        const isParamW=_tryPreserveExpr(p.width,exposedSet,inst.params,_localParamsOf(inst))!==null;
        if(tieKind==='0'||tieKind==='1')tie=_svTieVal(tieKind,p.width,p.direction,_exportParams(inst),p,isParamW);
        const tn=tie.startsWith('top:')?tie.slice(4):p.name;
        // [mica4 A4 + mica6 P0 #3 + mica7 P1 #1] IEEE 1800 compliant SV interface array binding
        const ifArrInfo=ifArrayBindings.get(id+'::'+p.name);
        if(ifArrInfo){
          if(ifArrInfo.mergeable)_pushCnn(`        .${p.name}(${ifArrInfo.arrInstName})`);
          else _pushCnn(`        // WARNING: Manual bridge required for heterogeneous/non-mergeable interface array slices on ${inst.instanceName}.${p.name} (${ifArrInfo.mapNotes.join(', ')})\n        .${p.name}()`);
          continue;
        }
        const iS=allConns.find(c=>c.srcInst===id&&c.srcPort===p.name);
        const iD=allConns.find(c=>c.dstInst===id&&c.dstPort===p.name);
        const hasFullPhysConn=!!(allConns.find(c=>(c.srcInst===id&&c.srcPort===p.name&&!c.srcSlice)||(c.dstInst===id&&c.dstPort===p.name&&!c.dstSlice)));
        const slicedVec=slicedDstGroups.get(id+'::'+p.name);
        if(slicedVec&&!hasFullPhysConn){
          _pushCnn(`        .${p.name}(${slicedVec.wireName})`);
        }else if(iS||iD){
          const conn=p.direction==='input'?(iD||iS):(iS||iD);
          const otherId=conn.srcInst===id?conn.dstInst:conn.srcInst;
          const otherInst=instances[otherId];
          const isIf2=!!(otherInst&&parser.modules[otherInst.moduleKey]?.isInterface);
          const inSet2=idSet.has(otherId);
          const isIfPort=p.direction==='interface';
          const srcKey=id+'::'+p.name;
          const connWn=_wName(conn,conn);
          const rawTarget=implicitWireToArrSlice.get(connWn)||((isIf2&&inSet2&&isIfPort)?(ifInstToArrSlice.get(otherId)||otherInst.instanceName):
            (conn.srcInst===id&&conn.srcPort===p.name&&idSet.has(id)&&srcWireMap[srcKey]?srcWireMap[srcKey]:connWn));
          let target=(implicitWireToArrSlice.has(connWn)||(isIf2&&inSet2&&isIfPort))?rawTarget:_sigName(rawTarget);
          // [D9 + v3 #8/#17 + mica6 P0 #2] Apply srcSlice when src is in same wrapper OR boundary was not narrowed uniformly
          if(conn.dstInst===id&&conn.dstPort===p.name&&!isIfPort){
            if(conn.srcSlice&&(allWrapperInsts.has(conn.srcInst)||!uniformSrcSliceByWn.has(_wName(conn,conn))))target+=_emitSlice(conn.srcSlice,instances[conn.srcInst]);
            if(conn.invert&&p.direction==='input')target='~'+target;
          }
          _pushCnn(`        .${p.name}(${target})`);
        }
        else if(tie.startsWith('top:'))_pushCnn(`        .${p.name}(${_sigName(tn)})`);
        else if(inst._exposeTop?.[p.name])_pushCnn(`        .${p.name}(${_sigName(inst._exposeTop[p.name])})`);
        else if(p.direction==='output'&&inst._sliceTopTies?.[p.name]?.length&&srcWireMap[id+'::'+p.name])_pushCnn(`        .${p.name}(${_sigName(srcWireMap[id+'::'+p.name])})`);
        else if(tie&&tie!==''){if(tie==='float')_pushCnn(`        .${p.name}() /* UNUSED */`);else{const val=_svTieVal(tie,p.width,p.direction,_exportParams(inst),p,isParamW);if(val)_pushCnn(`        .${p.name}(${val})`);}}
        else if(p.direction==='input'){
          if(unconnMode==='tie'){
            const pMeta=typeof ensurePortMeta==='function'?ensurePortMeta(p,_exportParams(inst),false,inst._portOverrides?.[p.name]||null):p._meta;
            const autoTie=pMeta?.activeLow?'1':'0';
            const val=_svTieVal(autoTie,p.width,p.direction,_exportParams(inst),p,isParamW);
            _pushCnn(`        .${p.name}(${val||"'0"})`);
          }else{
            _pushCnn(`        .${p.name}() /* UNCONNECTED */`);
          }
        }else if(p.direction==='interface'){
          _pushCnn(`        // WARNING: unconnected interface port ${inst.instanceName}.${p.name}\n        .${p.name}() /* UNCONNECTED */`);
        }else if(p.direction==='output'){
          _pushCnn(`        .${p.name}() /* UNCONNECTED */`);
        }else if(p.direction==='inout'){
          _pushCnn(`        .${p.name}() /* UNCONNECTED */`);
        }
      }
      const renderedCnns=cnns.map((item,idx)=>{
        const comma=idx<cnns.length-1?',':'';
        const lineWithComma=/ \/\* (UNCONNECTED|UNUSED) \*\/$/.test(item.line)
          ?item.line.replace(/ \/\* (UNCONNECTED|UNUSED) \*\/$/,`${comma} /* $1 */`)
          :item.line+comma;
        return item.hdr?`        // --- ${item.hdr} ---\n${lineWithComma}`:lineWithComma;
      });
      instBlock+=renderedCnns.join('\n')+'\n    );\n\n';
      if(modDef?.isInterface)v+=instBlock;
      else directInstCode+=instBlock;
    }
    v+=childInstCode+directInstCode;
    v+='endmodule\n';
    return v;
  }
  // Generate user module definitions first
  for(const id of allIds){
    const inst=instances[id];if(!inst)continue;
    if(inst.moduleKey.startsWith('__user__::')){
      if(genUserMods.has(inst.moduleName))continue;
      genUserMods.add(inst.moduleName);
      const umMod=parser.getModule(inst.moduleKey);
      const umParams=(umMod?.params||[]).filter(p=>p&&!p.isLocal);
      const umExposedSet=new Set(umParams.map(p=>p.name));
      const content=umMod?.userContent??inst._userContent??_genUserContent(inst);
      const params={..._exportParams(inst)};
      for(const p of umParams)params[p.name]=p.default??p.value??'1';
      const usesParam=expr=>String(expr||'').match(/[A-Za-z_][A-Za-z0-9_$]*/g)?.some(symbol=>umExposedSet.has(symbol));
      const hasAlways=/\balways(?:_comb|_ff|_latch)?\b/.test(content||'');
      const extList=inst.ports.map(p=>{
        const rp=resolvePortForExport(p,params,umExposedSet,null,_localParamsOf(inst));
        if(usesParam(p.width))rp.width=p.width;
        rp.dimensions=rp.dimensions.map((d,i)=>usesParam(p.dimensions[i])?p.dimensions[i]:d);
        if(hasAlways&&rp.direction==='output'&&!rp.type)rp.type='logic';
        return rp;
      }).sort((a,b)=>a.name.localeCompare(b.name));
      // 无条件合入模块自身显式 imports；端口含自定义类型时再扩展扫描邻居模块
      const umImports=[];
      for(const imp of [...(umMod?.unitImports||[]),...(umMod?.imports||[])]){
        if(imp&&!umImports.includes(imp))umImports.push(imp);
      }
      const customTypes=extList.some(e=>_isCustomSvType(e.type));
      const symbolicWidth=extList.some(e=>_extractParamSymbols(e.width,e.dimensions).some(symbol=>!umExposedSet.has(symbol)));
      if(customTypes||symbolicWidth){
        const peerModKeys=new Set();
        const sameKeyIds=new Set(allIds.filter(i=>instances[i]?.moduleKey===inst.moduleKey));
        for(const c of edges){
          if(sameKeyIds.has(c.srcInst)&&!sameKeyIds.has(c.dstInst)&&instances[c.dstInst])peerModKeys.add(instances[c.dstInst].moduleKey);
          if(sameKeyIds.has(c.dstInst)&&!sameKeyIds.has(c.srcInst)&&instances[c.srcInst])peerModKeys.add(instances[c.srcInst].moduleKey);
        }
        const scanKeys=peerModKeys.size||!customTypes?peerModKeys:Object.keys(parser.modules||{});
        for(const mk of scanKeys){
          const md=parser.getModule(mk);
          for(const imp of [...(md?.unitImports||[]),...(md?.imports||[])]){
            if(imp&&!umImports.includes(imp))umImports.push(imp);
          }
        }
      }
      umImports.sort();
      let um=`module ${inst.moduleName}`;
      if(umImports.length>0)um+=`\n`+umImports.map(imp=>`    import ${imp};`).join('\n');
      if(umParams.length>0){
        um+=` #(\n`+umParams.map(sp=>`    parameter ${sp.name} = ${sp.default??sp.value??'1'}`).join(',\n')+`\n)`;
      }
      um+=` (\n`;
      um+=extList.map(e=>'    '+_svPortDecl(e,umExposedSet)).join(',\n')+'\n);\n';
      um+=(content||'// no content')+'\n';
      um+='endmodule\n\n';
      out+=um;
    }
  }
  // Build wrapper tree (deepest first; append after user_mods so output is user_mod -> inner_wrap -> outer_wrap -> top)
  const depth=w=>{
    let d=0,p=w.parent;
    const seen=new Set([w.id]);
    while(p&&!seen.has(p)){
      seen.add(p);d++;
      const pw=wrappers.find(x=>x.id===p);
      if(!pw)break;
      p=pw.parent;
    }
    return d;
  };
  const sorted=[...wrappers].sort((a,b)=>depth(b)-depth(a)); // deepest first
  for(const w of sorted){
    if(w.instances.size===0)continue;
    const childWrs=wrappers.filter(cw=>cw.parent===w.id);
    const childInstSet=new Set();
    for(const cw of childWrs)for(const ci of cw.instances)childInstSet.add(ci);
    const directIds=[...w.instances].filter(id=>instances[id]&&!childInstSet.has(id));
    out+=genModule(w.name,directIds,childWrs,w.id,w.params||[])+'\n';
  }
  // Top module: root wrappers + unwrapped instances
  const roots=wrappers.filter(w=>!w.parent||!wrappers.some(p=>p.id===w.parent));
  const wrappedSet=new Set(wrappers.flatMap(w=>[...w.instances]));
  const freeIds=allIds.filter(id=>!wrappedSet.has(id));
  out+=genModule(topName,freeIds,roots,null,typeof confTopParams!=='undefined'?confTopParams:[]);
  if(_widthMacroWarnings&&_widthMacroWarnings.size>0){
    const mMsg=`External macro(s) not loaded: ${[..._widthMacroWarnings].map(m=>'`'+m).join(', ')}`;
    logMsg(`WARNING: ${mMsg}`);
    toast(mMsg,'info',4000);
  }
  if(_widthResolveWarnings.size>0){
    const msg=`Unresolved symbolic width expressions: ${[..._widthResolveWarnings].join(', ')}`;
    logMsg(`WARNING: ${msg}`);
    toast(msg,'info',4000);
  }
  return out;
  }finally{
    // Restore interface instance placements
    for(const m of _ifMoves){
      for(const ow of m.wrappers||[])ow.instances.delete(m.id);
      for(const wid of m.origWrappers||[]){const ow=wrappers.find(w=>w.id===wid);if(ow)ow.instances.add(m.id);}
    }
    _activeExportParamsMap=_prevEpMap;
  }
}
// [v3.1 1.3 + micartl #1] Pure RTL preview (no download) & unified .sv export
function _getExportBlockingErrors(){
  const all=typeof collectErrors==='function'?collectErrors():[];
  const blockUnconn=typeof confUnconnInput!=='undefined'&&confUnconnInput==='block';
  return all.filter(e=>e.severity!=='warning'&&e.type!=='unconn-out'&&(e.type==='unconn-if'||blockUnconn||e.type!=='unconn-in'));
}
function previewExportRtl(){
  const ids=Object.keys(instances);if(ids.length===0){toast('No instances','error');return null;}
  const v=_genExportVerilog(confTopName);
  if(typeof showInOutputTab==='function')showInOutputTab('export',v);
  if(typeof toast==='function')toast('RTL preview updated','info');
  if(typeof logMsg==='function')logMsg(`Previewed RTL: ${confTopName}`);
  return v;
}
function _performExportDownload(v){
  const ext='sv';
  if(confExportMode==='zip'||confExportMode==='auto'){
    if(typeof fflate==='undefined'){toast('fflate not loaded','error');return}
    const files={};
    const blocks=_splitSvModuleBlocks(v);
    for(const block of blocks){
      const file=(block.name||'unnamed')+'.'+ext;
      if(Object.hasOwn(files,file)){toast('Duplicate generated file: '+file,'error');return;}
      files[file]=new Uint8Array(new TextEncoder().encode(block.content));
    }
    if(typeof _buildWorkspacePayload==='function'){
      const wrapJson=JSON.stringify(_buildWorkspacePayload(true),null,2);
      files[confTopName+'.mica.json']=new Uint8Array(new TextEncoder().encode(wrapJson));
    }
    if(typeof _genFilelist==='function'){
      files[confTopName+'.f']=new Uint8Array(new TextEncoder().encode(_genFilelist(confTopName,{
        filelistMode:'self',
        generatedFiles:Object.keys(files).filter(f=>f.endsWith('.sv')),
      })));
    }
    if(typeof _genConnectivityTable==='function'){
      const ct=_genConnectivityTable(confTopName);
      files[confTopName+'_connectivity.md']=new Uint8Array(new TextEncoder().encode(ct.md));
    }
    if(typeof _genConnectivityManifest==='function'){
      files['connectivity_manifest.json']=new Uint8Array(new TextEncoder().encode(JSON.stringify(_genConnectivityManifest(confTopName),null,2)));
    }
    const zip=fflate.zipSync(files,{level:6});
    const b=new Blob([zip],{type:'application/zip'});
    const u=URL.createObjectURL(b);const a=document.createElement('a');
    a.href=u;a.download=confTopName+'.zip';a.click();URL.revokeObjectURL(u);
    showInOutputTab('export',v);
    toast('ZIP exported (SV + .mica.json)','success');logMsg(`Exported ZIP: ${confTopName}.zip`);
  }else{
    showInOutputTab('export',v);
    const b=new Blob([v],{type:'text/plain'});const u=URL.createObjectURL(b);
    const a=document.createElement('a');a.href=u;a.download=confTopName+'.'+ext;a.click();URL.revokeObjectURL(u);
    toast('SystemVerilog exported','success');logMsg(`Exported SV: ${confTopName}`);
  }
}
function exportWrapperSubtree(wrapperId){
  const w=wrappers.find(x=>x.id===wrapperId);
  if(!w){toast('Wrapper not found','error');return;}
  if(typeof fflate==='undefined'){toast('fflate not loaded','error');return;}
  const result=_buildWrapperSubtree(w);
  if(!result)return;
  const {files,wModName}=result;
  const zip=fflate.zipSync(files,{level:6});
  const b=new Blob([zip],{type:'application/zip'});
  const u=URL.createObjectURL(b);const a=document.createElement('a');
  a.href=u;a.download=wModName+'.zip';a.click();URL.revokeObjectURL(u);
  if(typeof toast==='function')toast('Exported wrapper '+wModName+'.zip','success');
  if(typeof logMsg==='function')logMsg('Exported wrapper subtree: '+wModName+'.zip');
}
function _buildWrapperSubtree(w){
  // [micanew P0 #5] Collect full descendant wrapper tree & instances
  const subWrappers=[];
  const q=[w.id],seenW=new Set([w.id]);
  while(q.length){
    const cur=q.shift();
    for(const cw of wrappers){
      if(cw.parent===cur&&!seenW.has(cw.id)){seenW.add(cw.id);subWrappers.push(cw);q.push(cw.id);}
    }
  }
  const scopeSnapshot=new Map();
  const wModName=w.name.replace(/[^a-zA-Z0-9_]/g,'_');
  const v=_genExportVerilog(confTopName,scopeSnapshot);
  // Reuse the exact interface placements and boundary declarations used for SV.
  if(!scopeSnapshot.has(w.id)){toast('Wrapper contains no exportable instances','error');return;}
  const {ids:subInstIds,ports:boundary}=scopeSnapshot.get(w.id);
  // The enclosing top is always last, even when it shares the subtree name.
  const blocks=_splitSvModuleBlocks(v).slice(0,-1);
  const neededMods=new Set([wModName,...subWrappers.map(sw=>sw.name.replace(/[^a-zA-Z0-9_]/g,'_'))]);
  for(const iid of subInstIds){
    const inst=instances[iid];
    if(inst&&inst.moduleKey.startsWith('__user__::'))neededMods.add(inst.moduleName);
  }
  const selectedBlocks=blocks.filter(b=>neededMods.has(b.name));
  if(!selectedBlocks.some(b=>b.name===wModName)||new Set(selectedBlocks.map(b=>b.name)).size!==selectedBlocks.length){
    toast('Missing or duplicate module in wrapper export','error');return;
  }
  const svBlocks=selectedBlocks.map(b=>b.content);
  const payload=_buildWorkspacePayload(true);
  const subInsts={};
  for(const id of subInstIds)if(payload.instances?.[id])subInsts[id]=payload.instances[id];
  const edges=_exportEdges();
  const internalConns=edges.filter(c=>subInstIds.has(c.srcInst)&&subInstIds.has(c.dstInst)).map(c=>({...c}));
  // [mican2 P0 #1] Convert cross-boundary connections into top: ties (or _exposeTop when output also drives internal net)
  const pinMap=Object.create(null);
  const wRenames=Object.assign(Object.create(null),w.portRenames);
  const pinTransforms=Object.create(null);
  const boundaryByNet=new Map(boundary.map(port=>[port._autoName||port.name,port]));
  for(const c of edges){
    const sIn=subInstIds.has(c.srcInst),dIn=subInstIds.has(c.dstInst);
    if(sIn===dIn)continue;
    const inId=sIn?c.srcInst:c.dstInst;
    const inPort=sIn?c.srcPort:c.dstPort;
    const wn=_wName(c,c);
    const topNm=wRenames[wn]||wn;
    if(subInsts[inId]){
      const instObj=instances[inId];
      const pObj=instObj?.getPort(inPort);
      const hasInternalUse=internalConns.some(ic=>(ic.srcInst===inId&&ic.srcPort===inPort)||(ic.dstInst===inId&&ic.dstPort===inPort));
      if(pObj?.direction==='output'&&hasInternalUse){
        if(!subInsts[inId]._exposeTop)subInsts[inId]._exposeTop={};
        subInsts[inId]._exposeTop[inPort]=topNm;
      }else if(!sIn&&c.dstSlice){
        if(!subInsts[inId]._sliceTopTies)subInsts[inId]._sliceTopTies={};
        if(!Array.isArray(subInsts[inId]._sliceTopTies[inPort]))subInsts[inId]._sliceTopTies[inPort]=[];
        if(!subInsts[inId]._sliceTopTies[inPort].some(x=>x.slice===c.dstSlice)){
          subInsts[inId]._sliceTopTies[inPort].push({slice:c.dstSlice,topName:topNm});
        }
      }else{
        if(!subInsts[inId]._ties)subInsts[inId]._ties={};
        if(!subInsts[inId]._tiesKind)subInsts[inId]._tiesKind={};
        if(!subInsts[inId]._ties[inPort]){
          subInsts[inId]._ties[inPort]='top:'+topNm;
          subInsts[inId]._tiesKind[inPort]='T';
        }
      }
      if(pObj){
        const crossSl=(!sIn&&c.dstSlice)?c.dstSlice:null;
        if(!pinMap[topNm])pinMap[topNm]=[];
        const ref=crossSl?`${instObj.instanceName}.${inPort}${crossSl}`:`${instObj.instanceName}.${inPort}`;
        if(!pinMap[topNm].includes(ref))pinMap[topNm].push(ref);
        if(!sIn){
          const srcSlice=boundaryByNet.get(wn)?._narrowedSrcSlice?null:c.srcSlice;
          if(srcSlice||c.invert){
            (pinTransforms[topNm]??={})[ref]={srcSlice:srcSlice||null,invert:!!c.invert};
          }
        }
      }
    }
  }
  // Include existing top: ties and _exposeTop inside subtree (reading original instObj to avoid chained rename collisions)
  for(const iid of subInstIds){
    const instObj=instances[iid];if(!instObj)continue;
    for(const pObj of (instObj.ports||[])){
      const tv=instObj._ties?.[pObj.name]||'';
      const exp=instObj._exposeTop?.[pObj.name]||'';
      if(tv.startsWith('top:')){
        const rawTn=tv.slice(4);
        const mappedTn=wRenames[rawTn]||rawTn;
        if(mappedTn!==rawTn)subInsts[iid]._ties[pObj.name]='top:'+mappedTn;
        if(!pinMap[mappedTn])pinMap[mappedTn]=[];
        const ref=`${instObj.instanceName}.${pObj.name}`;
        if(!pinMap[mappedTn].includes(ref))pinMap[mappedTn].push(ref);
      }
      if(exp){
        const mappedExp=wRenames[exp]||exp;
        if(mappedExp!==exp)subInsts[iid]._exposeTop[pObj.name]=mappedExp;
        if(!pinMap[mappedExp])pinMap[mappedExp]=[];
        const ref=`${instObj.instanceName}.${pObj.name}`;
        if(!pinMap[mappedExp].includes(ref))pinMap[mappedExp].push(ref);
      }
      const stList=instObj._sliceTopTies?.[pObj.name];
      if(Array.isArray(stList)&&stList.length>0){
        for(let si=0;si<stList.length;si++){
          const st=stList[si];
          if(!st?.topName)continue;
          const mappedSt=wRenames[st.topName]||st.topName;
          if(mappedSt!==st.topName&&subInsts[iid]?._sliceTopTies?.[pObj.name]?.[si]){
            subInsts[iid]._sliceTopTies[pObj.name][si].topName=mappedSt;
          }
          if(!pinMap[mappedSt])pinMap[mappedSt]=[];
          const ref=`${instObj.instanceName}.${pObj.name}${st.slice||''}`;
          if(!pinMap[mappedSt].includes(ref))pinMap[mappedSt].push(ref);
        }
      }
    }
  }
  const subPorts=boundary.map(bp=>({
    name:bp.name,direction:bp.direction,width:bp.width||'',
    dimensions:[...(bp.dimensions||[])],type:bp.type||'',ifType:bp.ifType||'',ifModport:bp.ifModport||''
  }));
  const subPortGroups=typeof _collectWrapPortGroups==='function'
    ?_collectWrapPortGroups(subInstIds,pinMap)
    :[];
  const subParams=(w.params||[]).map(p=>({name:p.name,default:p.default??p.value??'1',value:p.default??p.value??'1'}));
  const sources=_genFilelist(wModName,{filelistMode:'standalone',scope:Object.values(subInsts),collectSources:true});
  for(const fn of Object.keys(payload.sourceFiles))if(!sources.has(fn))delete payload.sourceFiles[fn];
  if(payload.sourceFileRefs)payload.sourceFileRefs=payload.sourceFileRefs.filter(f=>sources.has(f));
  const usedKeys=new Set(Object.values(subInsts).map(i=>i.moduleKey));
  for(const [key,mod] of Object.entries(payload.modules)){
    if(!usedKeys.has(key)&&!sources.has(mod.filename))delete payload.modules[key];
  }
  payload.instances=subInsts;
  payload.connections=internalConns;
  payload.wrappers=subWrappers.filter(sw=>scopeSnapshot.has(sw.id)).map(sw=>({
    id:sw.id,name:sw.name,instanceName:sw.instanceName,
    parent:sw.parent===w.id?null:sw.parent,
    x:sw.x,y:sw.y,w:sw.w,h:sw.h,instances:[...scopeSnapshot.get(sw.id).ids],
    collapsed:!!sw.collapsed,params:JSON.parse(JSON.stringify(sw.params||[])),
    portRenames:Object.fromEntries(Object.entries(sw.portRenames||{})
      .map(([key,value])=>[wRenames[key]||key,value])
      .filter(([key,value])=>value&&key!==value))
  }));
  payload.configuration={...payload.configuration,topName:wModName,topParams:subParams};
  const wrapImports=new Set();
  for(const si of Object.values(subInsts)){
    const md=parser.getModule(si.moduleKey);
    for(const imp of [...(md?.unitImports||[]),...(md?.imports||[])])wrapImports.add(imp);
  }
  payload.wrapMeta={moduleName:wModName,params:subParams,ports:subPorts,portGroups:subPortGroups,imports:[...wrapImports].sort(),pinMap,portSignature:typeof _computePortSignature==='function'?_computePortSignature(subPorts):''};
  if(Object.keys(pinTransforms).length){
    payload.wrapMeta.pinTransforms=pinTransforms;
  }
  const files={};
  files[wModName+'.sv']=new Uint8Array(new TextEncoder().encode(svBlocks.join('\n')));
  files[wModName+'.mica.json']=new Uint8Array(new TextEncoder().encode(JSON.stringify(payload,null,2)));
  return {files,wModName};
}
// [v3.6 2.2 + v3.7 4.1 + v3.7.1 P1-3] Extended Downstream Export Artifacts: two-tier .f filelist (self default / standalone)
function _genFilelist(topName,opts={}){
  const tn=String(topName||(typeof confTopName!=='undefined'?confTopName:'soc_top')).trim()||'soc_top';
  const mode=String(opts?.filelistMode||'self').trim().toLowerCase();
  const genFiles=Array.isArray(opts?.generatedFiles)&&opts.generatedFiles.length>0?opts.generatedFiles:[tn+'.sv'];
  // [v3.7.1 P1-3] Default "self" mode: only MICA-generated .sv (user_mod -> inner wrapper -> outer wrapper -> top.sv), relative paths, no upstream IP / +incdir+ / +define+
  if(mode!=='standalone'){
    const lines=['// MICA v3.7.2 generated filelist (self) for '+tn];
    for(const gf of genFiles){
      const rel=String(gf||'').split(/[\\/]/).pop();
      if(rel)lines.push(rel);
    }
    return lines.join('\n')+'\n';
  }
  const pathMap=opts?.pathMap||{};
  const mapPath=fn=>pathMap[fn]||fn;
  const allSrcFiles=Object.keys(parser.sourceFiles||{}).filter(f=>f&&f!=='__user__'&&!/\.json$/i.test(f));
  const scope=opts.scope||Object.values(instances||{});
  const onlyInst=opts?.onlyInstantiated!==false&&scope.length>0;
  const needed=new Set();
  let srcFiles=allSrcFiles;
  // A lightweight workspace can have package references without the defining text.
  const missingFiles=new Set(parser.externalRefs||[]);
  const pkgToFile=new Map(Object.entries(parser.externalPackageFiles||{}).filter(([,fn])=>missingFiles.has(fn)));
  const macroFiles=new Map(),macroRefs=new Map();
  const pkgDeps=new Map(); // pkgName -> Set<depPkgName>
  const _stripClean=txt=>typeof parser._stripCommentsPreserve==='function'
    ?parser._stripCommentsPreserve(txt)
    :String(txt||'').replace(/"(?:\\.|[^"\\])*"|\/\/[^\n]*|\/\*[\s\S]*?\*\//g,m=>(m[0]==='"'?m:' '));
  for(const fn of allSrcFiles){
    const cleanTxt=_stripClean(String(parser.sourceFiles?.[fn]||'')).replace(/"(?:\\.|[^"\\])*"/g,' ');
    if(onlyInst&&!opts.collectPackageFiles&&cleanTxt.includes('`')){
      if(/\.(?:vh|svh|h)$/i.test(fn)||!/\b(?:module|macromodule|interface)\b/.test(cleanTxt)){
        for(const m of cleanTxt.matchAll(/^[ \t]*`define\s+(\w+)/gm)){
          if(!macroFiles.has(m[1]))macroFiles.set(m[1],new Set());
          macroFiles.get(m[1]).add(fn);
        }
      }
      const refs=new Set();
      for(const m of cleanTxt.matchAll(/`(?:(?:ifdef|ifndef|elsif)\s+)?(\w+)/g))refs.add(m[1]);
      macroRefs.set(fn,refs);
    }
    const pre=/(?<!end)\bpackage\s+(?:automatic\s+|static\s+)?(\w+)\s*;/g;let pm;
    const pkgsInFile=[];
    while((pm=pre.exec(cleanTxt))!==null){pkgToFile.set(pm[1],fn);pkgsInFile.push(pm[1]);}
    if(pkgsInFile.length>0){
      const deps=new Set();
      const depRe=/\b(\w+)::/g;let dm;
      while((dm=depRe.exec(cleanTxt))!==null){if(!pkgsInFile.includes(dm[1]))deps.add(dm[1]);}
      for(const pn of pkgsInFile)pkgDeps.set(pn,deps);
    }
  }
  if(opts.collectPackageFiles)return Object.fromEntries(pkgToFile);
  if(onlyInst){
    const includedHeaders=new Set();
    const modByName=new Map();
    for(const m of Object.values(parser.modules||{})){
      if(m?.name&&!m.key?.startsWith('__user__::'))modByName.set(m.name,m);
    }
    // Only seed standalone headers. Reachable macros can pull other headers back in.
    const referencedHeaders=new Set(Object.values(parser.fileIncludes||{}).flat());
    for(const fn of allSrcFiles){
      if(!opts.collectSources&&!referencedHeaders.has(fn)&&/\.(?:vh|svh|h)$/i.test(fn))needed.add(fn);
    }
    const visitedMods=new Set();
    const visitedFiles=new Set();
    const visitedNeededPkgs=new Set();
    const markIncludes=fn=>{
      for(const inc of (parser.fileIncludes?.[fn]||[])){
        if(!inc||includedHeaders.has(inc))continue;
        includedHeaders.add(inc);
        markIncludes(inc);
      }
    };
    const addFileWithIncludes=fn=>{
      if(!fn||fn==='__user__'||/\.json$/i.test(fn)||visitedFiles.has(fn))return;
      needed.add(fn);
      if(!Object.prototype.hasOwnProperty.call(parser.sourceFiles||{},fn))return;
      visitedFiles.add(fn);
      markIncludes(fn);
    };
    const visitPkg=pkgName=>{
      if(!pkgName||visitedNeededPkgs.has(pkgName)||!pkgToFile.has(pkgName))return;
      visitedNeededPkgs.add(pkgName);
      for(const dep of (pkgDeps.get(pkgName)||[]))visitPkg(dep);
      addFileWithIncludes(pkgToFile.get(pkgName));
    };
    const visitMod=modDef=>{
      if(!modDef||visitedMods.has(modDef.key||modDef.name))return;
      visitedMods.add(modDef.key||modDef.name);
      if(modDef.filename)addFileWithIncludes(modDef.filename);
      for(const pkg of modDef.packageRefs??parser.packageRefs?.(modDef.source)??[])visitPkg(pkg);
      for(const pkg of parser.packageRefs?.(modDef.userContent)||[])visitPkg(pkg);
      for(const imp of [...(modDef.unitImports||[]),...(modDef.imports||[])]){
        const pkg=String(imp).split('::')[0];
        visitPkg(pkg);
      }
      const _scanPkgRefs=expr=>{
        if(!expr)return;
        const re=/\b(\w+)::\w+/g;let pm;
        while((pm=re.exec(String(expr)))!==null){
          visitPkg(pm[1]);
        }
      };
      for(const p of (modDef.ports||[])){
        if(p.ifType&&modByName.has(p.ifType))visitMod(modByName.get(p.ifType));
        if(p.type&&p.type.includes('::')){
          const pkg=p.type.split('::')[0];
          visitPkg(pkg);
        }
        _scanPkgRefs(p.width);
        for(const d of (p.dimensions||[]))_scanPkgRefs(d);
      }
      for(const pm of (modDef.params||[])){
        _scanPkgRefs(pm.default);
        _scanPkgRefs(pm.value);
      }
      for(const sub of (modDef.subModules||[])){
        if(modByName.has(sub))visitMod(modByName.get(sub));
      }
    };
    for(const inst of scope){
      const md=parser.getModule?.(inst.moduleKey);
      if(md)visitMod(md);
    }
    // [v3.7.2 P1-7] Include parameter-only $unit files contributing parser.unitParams
    if(typeof parser!=='undefined'&&parser.unitParams&&Object.keys(parser.unitParams).length>0&&parser.fileUnitParams){
      const filesWithModOrIf=new Set(
        Object.values(parser.modules||{})
          .filter(m=>m&&m.filename&&!m.key?.startsWith('__user__::'))
          .map(m=>m.filename)
      );
      for(const [fn,upMap] of Object.entries(parser.fileUnitParams)){
        const isPureUnit=parser._unitParamFiles?.[fn]||(upMap&&Object.keys(upMap).length>0&&!filesWithModOrIf.has(fn));
        if(isPureUnit){
          addFileWithIncludes(fn);
          for(const imp of parser.fileUnitImports?.[fn]||[])visitPkg(imp.split('::')[0]);
          for(const pkg of parser.packageRefs?.(parser.sourceFiles[fn])||[])visitPkg(pkg);
        }
      }
    }
    // Follow macros transitively, including files that only define macros.
    const pending=new Set([...needed,...includedHeaders]);
    for(const fn of pending){
      for(const name of macroRefs.get(fn)||[]){
        for(const dep of macroFiles.get(name)||[]){
          if(pending.has(dep))continue;
          addFileWithIncludes(dep);
          pending.add(dep);
          for(const inc of includedHeaders)pending.add(inc);
        }
      }
    }
    for(const fn of includedHeaders)needed.add(fn);
    srcFiles=allSrcFiles.filter(f=>needed.has(f)&&!(/\.(?:vh|svh|h)$/i.test(f)&&includedHeaders.has(f)));
  }
  if(opts.collectSources)return needed;
  const missingRefs=(parser.externalRefs||[]).filter(fn=>(!onlyInst||needed.has(fn))&&!Object.hasOwn(parser.sourceFiles,fn));
  if(missingRefs.length)throw new Error('Standalone filelist requires missing sources: '+missingRefs.join(', '));
  const sorted=_orderRtlEntries([...srcFiles].sort((a,b)=>a.localeCompare(b)),fn=>fn,fn=>parser.sourceFiles[fn]);
  const lines=['// MICA v3.7.2 generated filelist (standalone) for '+tn];
  // [v3.7.1 P1-3] Emit deduplicated +define+ flags from confDefines / opts.defines
  const rawDefs=opts?.defines!==undefined?opts.defines:(typeof confDefines!=='undefined'?confDefines:'');
  if(rawDefs){
    const defMap=new Map();
    for(const raw of String(rawDefs).split(/[\n,;]+/)){
      const t=raw.trim();if(!t)continue;
      const m=t.match(/^(?:`define\s+)?(\w+)(?:\s*(?:=\s*|\s+)(.+))?$/);
      if(m)defMap.set(m[1],m[2]!==undefined?m[2].trim():'');
    }
    for(const [k,v] of defMap.entries()){
      lines.push(v?`+define+${k}=${v}`:`+define+${k}`);
    }
  }
  if(Array.isArray(opts?.incDirs)){
    const seenInc=new Set();
    for(const d of opts.incDirs){
      if(d&&!seenInc.has(d)){seenInc.add(d);lines.push(`+incdir+${d}`);}
    }
  }
  for(const sf of sorted){
    const mapped=mapPath(sf);
    if(opts?.absOnly&&!pathMap[sf])throw new Error('Missing source path for standalone filelist: '+sf);
    lines.push(mapped);
  }
  for(const gf of genFiles)lines.push(gf);
  return lines.join('\n')+'\n';
}
function _genConnectivityTable(topName){
  const tn=String(topName||(typeof confTopName!=='undefined'?confTopName:'soc_top')).trim()||'soc_top';
  const wm=typeof _collectWrapMeta==='function'?_collectWrapMeta():{ports:[]};
  const md=[`# Connectivity Specification: \`${tn}\`\n`];
  md.push(`## 1. Top-Level Ports (${(wm.ports||[]).length})\n| Port | Direction | Width | Type |\n| :--- | :---: | :---: | :--- |`);
  for(const p of (wm.ports||[]))md.push(`| \`${p.name}\` | ${p.direction} | ${p.width||'1'} | ${p.ifType?`${p.ifType}${p.ifModport?'.'+p.ifModport:''}`:(p.type||'logic')} |`);
  md.push(`\n## 2. Signal & Bus Connections (${(connections||[]).length})\n| Source | SrcSlice | Destination | DstSlice | Width | Invert | NetName |\n| :--- | :---: | :--- | :---: | :---: | :---: | :--- |`);
  const csv=['Source,SrcSlice,Destination,DstSlice,Width,Invert,NetName'];
  for(const c of (connections||[])){
    const si=instances[c.srcInst],di=instances[c.dstInst];
    const sp=si?.getPort(c.srcPort);
    const sRef=`${si?.instanceName||c.srcInst}.${c.srcPort}`;
    const dRef=`${di?.instanceName||c.dstInst}.${c.dstPort}`;
    const w=sp?.width||'1';
    md.push(`| \`${sRef}\` | ${c.srcSlice||''} | \`${dRef}\` | ${c.dstSlice||''} | ${w} | ${c.invert?'yes':'no'} | ${c.netName||''} |`);
    csv.push([sRef,c.srcSlice||'',dRef,c.dstSlice||'',w,c.invert?'1':'0',c.netName||''].map(v=>`"${String(v).replace(/"/g,'""')}"`).join(','));
  }
  md.push(`\n## 3. Ties & Const Slices\n| Target | Kind | Value / Slice |\n| :--- | :---: | :--- |`);
  for(const inst of Object.values(instances||{})){
    for(const [pn,tv] of Object.entries(inst._ties||{})){
      if(!tv)continue;
      md.push(`| \`${inst.instanceName}.${pn}\` | tie | \`${tv}\` |`);
    }
    for(const [pn,list] of Object.entries(inst._constSlices||{})){
      for(const cs of (list||[]))md.push(`| \`${inst.instanceName}.${pn}\` | constSlice | \`${cs.slice} = ${cs.value}\` |`);
    }
    for(const [pn,list] of Object.entries(inst._sliceTopTies||{})){
      for(const st of (list||[]))md.push(`| \`${inst.instanceName}.${pn}\` | sliceTop | \`${st.slice} -> top:${st.topName}\` |`);
    }
    for(const [pn,exposedName] of Object.entries(inst._exposeTop||{})){
      if(!exposedName)continue;
      md.push(`| \`${inst.instanceName}.${pn}\` | exposeTop | \`top:${exposedName}\` |`);
    }
  }
  return {md:md.join('\n')+'\n',csv:csv.join('\n')+'\n'};
}
function _genConnectivityManifest(topName){
  const tn=String(topName||(typeof confTopName!=='undefined'?confTopName:'soc_top')).trim()||'soc_top';
  const wm=typeof _collectWrapMeta==='function'?_collectWrapMeta():{ports:[],params:[]};
  const instWrap=new Map();
  const _wDepth=w=>{let d=0,cur=w,seen=new Set();while(cur&&cur.parent&&!seen.has(cur.id)){seen.add(cur.id);d++;cur=(wrappers||[]).find(x=>x.id===cur.parent);}return d;};
  const sortedWraps=[...(wrappers||[])].sort((a,b)=>_wDepth(a)-_wDepth(b));
  for(const w of sortedWraps){for(const iid of (w.instances||[]))instWrap.set(iid,w.instanceName);}
  const instList=Object.values(instances||{}).map(i=>({
    name:i.instanceName,module:i.moduleName,wrapper:instWrap.get(i.id)||null,params:{...(i.params||{})},
  }));
  const wrapList=(wrappers||[]).map(w=>({
    name:w.instanceName,module:w.name,parent:(wrappers||[]).find(p=>p.id===w.parent)?.instanceName||null,
    instances:[...(w.instances||[])].map(id=>instances[id]?.instanceName).filter(Boolean),
  }));
  const exportNets=_buildExportNetNames();
  const netMap=new Map();
  const slices=[];
  for(const c of (connections||[])){
    const si=instances[c.srcInst],di=instances[c.dstInst];
    const sRef=`${si?.instanceName||c.srcInst}.${c.srcPort}`;
    const dRef=`${di?.instanceName||c.dstInst}.${c.dstPort}`;
    const netName=exportNets.get(c.id)||c.netName||`w_${_cleanWire(si?.instanceName||c.srcInst)}_${_cleanWire(c.srcPort)}`;
    if(!netMap.has(netName))netMap.set(netName,{name:netName,width:si?.getPort(c.srcPort)?.width||'',drivers:[],loads:[]});
    const entry=netMap.get(netName);
    if(!entry.drivers.includes(sRef))entry.drivers.push(sRef);
    if(!entry.loads.includes(dRef))entry.loads.push(dRef);
    if(c.srcSlice||c.dstSlice||c.invert)slices.push({src:sRef,dst:dRef,srcSlice:c.srcSlice||null,dstSlice:c.dstSlice||null,invert:!!c.invert});
  }
  const ties=[],constSlices=[];
  for(const inst of Object.values(instances||{})){
    for(const [pn,tv] of Object.entries(inst._ties||{})){
      if(tv)ties.push({target:`${inst.instanceName}.${pn}`,value:tv});
    }
    for(const [pn,expTop] of Object.entries(inst._exposeTop||{})){
      if(expTop)ties.push({target:`${inst.instanceName}.${pn}`,value:`expose:${expTop}`});
    }
    for(const [pn,list] of Object.entries(inst._sliceTopTies||{})){
      for(const st of (list||[]))if(st?.slice&&st?.topName)ties.push({target:`${inst.instanceName}.${pn}${st.slice}`,value:`top:${st.topName}`});
    }
    for(const [pn,list] of Object.entries(inst._constSlices||{})){
      for(const cs of (list||[]))if(cs?.slice&&cs?.value)constSlices.push({target:`${inst.instanceName}.${pn}`,slice:cs.slice,value:cs.value});
    }
  }
  return {
    schemaVersion:'1.0',
    top:{name:tn,params:wm.params||[],ports:wm.ports||[]},
    instances:instList,
    wrappers:wrapList,
    nets:[...netMap.values()],
    slices,
    ties,
    constSlices,
  };
}
// [mica_wrap 1.4] SystemVerilog interface unwrap/wrap helpers for Add User Module
function _findComplementaryModport(ifDef,srcModport){
  if(!ifDef||!ifDef.modports||!srcModport)return null;
  const keys=Object.keys(ifDef.modports);
  if(!keys.includes(srcModport))return null;
  if(keys.length===2)return keys.find(k=>k!==srcModport)||null;
  const srcList=ifDef.modports[srcModport]||[];
  const srcDirMap=new Map(srcList.map(s=>[s.name,s.direction]));
  let bestKey=null,bestScore=-1;
  for(const k of keys){
    if(k===srcModport)continue;
    let score=0;
    for(const s of (ifDef.modports[k]||[])){
      const sd=srcDirMap.get(s.name);
      if((sd==='input'&&s.direction==='output')||(sd==='output'&&s.direction==='input'))score+=2;
      else if(sd==='inout'&&s.direction==='inout')score+=1;
    }
    if(score>bestScore){bestScore=score;bestKey=k;}
  }
  return bestScore>0?bestKey:null;
}
function _buildInterfaceFlatPorts(ifDef,modportName,evalParams,ifPortName='u_if'){
  const mpList=ifDef?.modports?.[modportName];
  if(!Array.isArray(mpList)||mpList.length===0)return null;
  // [micanew P0 #8] Merge interface package params & default params before overriding with evalParams
  const mergedParams={};
  if(typeof parser!=='undefined'&&parser.packages){
    for(const imp of (ifDef.imports||[])){
      const pkgName=imp.split('::')[0];
      if(parser.packages[pkgName])Object.assign(mergedParams,parser.packages[pkgName]);
    }
  }
  for(const dp of (ifDef.params||[]))if(dp.name)mergedParams[dp.name]=dp.default??dp.value??'1';
  const cleanEval={};
  for(const [k,v] of Object.entries(evalParams||{})){
    const sv=String(v??'').trim();
    if(!sv||/\w+\.\w+/.test(sv))continue;
    cleanEval[k]=sv;
  }
  const candParams={...mergedParams,...cleanEval};
  for(const [k,sv] of Object.entries(cleanEval)){
    if(Object.prototype.hasOwnProperty.call(mergedParams,k)&&typeof _resolveExpr==='function'&&_resolveExpr(sv,candParams)===null)continue;
    mergedParams[k]=sv;
  }
  if(typeof _resolveExpr==='function'){
    for(let pass=0;pass<4;pass++){
      let changed=false;
      for(const [k,v] of Object.entries(mergedParams)){
        if(/^-?\d+$/.test(String(v).trim()))continue;
        const n=_resolveExpr(String(v),mergedParams);
        if(n!==null){mergedParams[k]=String(n);changed=true;}
      }
      if(!changed)break;
    }
  }
  const flatPorts=[];
  const assigns=[];
  let hasCustomType=false;
  for(const item of mpList){
    const sig=parser.getInterfaceSignal?.(ifDef,item.name)||{name:item.name,width:'',dimensions:[],type:''};
    const resolved=resolvePortForExport(sig,mergedParams);
    const flatDir=item.direction==='input'?'output':(item.direction==='output'?'input':'inout');
    if(resolved.type)hasCustomType=true;
    flatPorts.push({
      name:item.name,direction:flatDir,width:resolved.width||'',
      dimensions:[...(resolved.dimensions||[])],type:resolved.type||'',
      isClk:false,isRst:false
    });
    if(item.direction==='input')assigns.push(`    assign ${item.name} = ${ifPortName}.${item.name};`);
    else if(item.direction==='output')assigns.push(`    assign ${ifPortName}.${item.name} = ${item.name};`);
    else assigns.push(`    alias ${ifPortName}.${item.name} = ${item.name}; // WARNING: bidirectional alias`);
  }
  return {flatPorts,assigns,hasCustomType,imports:hasCustomType?[...(ifDef.imports||[])]:[]};
}
function _unwrapInterfaceIntoUserMod(userInst,ifDef,targetModport,evalParams,groupName,existingIfPortName){
  const ifPortName=existingIfPortName||'u_if';
  const built=_buildInterfaceFlatPorts(ifDef,targetModport,evalParams,ifPortName);
  if(!built)return false;
  const mod=parser.modules[userInst.moduleKey];
  if(!existingIfPortName){
    const uIfPort={name:ifPortName,direction:'interface',width:'',dimensions:[],type:'',isClk:false,isRst:false,ifType:ifDef.name,ifModport:targetModport};
    userInst.ports.push(uIfPort);
    userInst.ungroupedPorts.push(ifPortName);
    if(mod)mod.ports.push({...uIfPort});
  }
  const existingNames=new Set(userInst.ports.map(p=>p.name));
  const addedNames=[];
  const adjustedAssigns=[];
  const gName=groupName||ifDef.name||'if_bus';
  for(let i=0;i<built.flatPorts.length;i++){
    const fp={...built.flatPorts[i]};
    const origName=fp.name;
    let finalName=origName;
    if(existingNames.has(finalName)){
      finalName=`${gName}_${origName}`;
      let k=1;while(existingNames.has(finalName))finalName=`${gName}_${origName}_${++k}`;
      fp.name=finalName;
    }
    existingNames.add(finalName);
    userInst.ports.push(fp);
    if(mod)mod.ports.push({...fp});
    addedNames.push(finalName);
    let line=built.assigns[i];
    if(finalName!==origName){
      line=line.replace(new RegExp(`\\bassign ${origName} =`),`assign ${finalName} =`)
               .replace(new RegExp(`= ${origName};`),`= ${finalName};`)
               .replace(new RegExp(`= ${origName}; //`),`= ${finalName}; //`);
    }
    adjustedAssigns.push(line);
  }
  if(addedNames.length>0){
    let finalGName=gName;
    let gk=1;
    while(userInst.portGroups.some(g=>g.name===finalGName))finalGName=`${gName}_${++gk}`;
    userInst.portGroups.push({name:finalGName,protocol:ifDef.name||'',role:targetModport||'',portNames:addedNames,_collapsed:false,_userCreated:true});
  }
  if(mod&&built.imports.length>0){
    mod.imports=Array.from(new Set([...(mod.imports||[]),...built.imports]));
  }
  const prevContent=(userInst._userContent||'').trim();
  const nextBody=adjustedAssigns.join('\n');
  setUserModuleBody(userInst,prevContent?(prevContent+'\n'+nextBody):nextBody);
  return true;
}
function _expandSingleInterfaceToUserMod(srcInstId,srcPortName,cx,cy,opts={}){
  const sa=instances[srcInstId];
  const sp=sa?.getPort(srcPortName);
  if(!sa||!sp||sp.direction!=='interface')return null;
  const ifType=sp.ifType||'';
  const ifDef=ifType?Object.values(parser.modules||{}).find(m=>m.isInterface&&m.name===ifType):null;
  const isSrcIfInst=!!parser.modules[sa.moduleKey]?.isInterface;
  const targetMp=isSrcIfInst?(sp.ifModport||sp.name):_findComplementaryModport(ifDef,sp.ifModport);
  if(!ifDef||!targetMp||!(ifDef.modports?.[targetMp]?.length)){
    if(typeof toast==='function')toast('Cannot unwrap bare/unknown interface modport; creating empty User Module','info',3500);
    return null;
  }
  const customNm=opts.name&&String(opts.name).trim()?String(opts.name).trim():'';
  if(customNm&&!_SV_ID_RE.test(customNm))return null;
  if(!opts.skipSnapshot)saveSnapshot();
  let name=customNm||((confUserModName||'user_mod')+'_'+(++userModuleIdx));
  if(parser.modules['__user__::'+name]){
    let k=2;
    while(parser.modules['__user__::'+name+'_'+k])k++;
    name=name+'_'+k;
  }
  const key='__user__::'+name;
  const mod={name,filename:'__user__',params:[],ports:[],imports:[],key,source:`// User-defined module: ${name}`};
  parser.modules[key]=mod;
  const inst=new Instance(mod,cx,cy);
  inst.instanceName=typeof inst._autoName==='function'?inst._autoName(name):'u_'+name;
  instances[inst.id]=inst;
  if(typeof assignToWrapper==='function')assignToWrapper(inst,{deferRender:true});
  const groupName=srcPortName||ifDef.name;
  _unwrapInterfaceIntoUserMod(inst,ifDef,targetMp,isSrcIfInst?sa.getEvalParams():{},groupName);
  addConnection(srcInstId,srcPortName,inst.id,'u_if',{skipSnapshot:true,fromAutoConnect:true});
  if(typeof deleteWaypointByInstPort==='function')deleteWaypointByInstPort(srcInstId,srcPortName);
  refreshConnectionWarnings();
  selectedId=inst.id;multiSelected.clear();
  if(typeof rebuildWrapperHierarchy==='function')rebuildWrapperHierarchy();
  if(typeof _micaPreview==='undefined'||!_micaPreview){refreshModuleList();renderAllInstances();updateProps();}
  if(typeof toast==='function')toast(`Expanded ${ifDef.name}.${targetMp} into "${name}"`,'success');
  if(typeof logMsg==='function')logMsg(`Expanded interface ${sa.instanceName}.${srcPortName} → ${name}`);
  return inst;
}
function _expandDualInterfaceConn(conn,opts={}){
  const sa=instances[conn.srcInst],da=instances[conn.dstInst];
  const sp=sa?.getPort(conn.srcPort),dp=da?.getPort(conn.dstPort);
  if(!sa||!da||!sp||!dp||sp.direction!=='interface'||dp.direction!=='interface'){
    return {ok:false,error:'Selected connection is not an interface-to-interface connection'};
  }
  const ifType=sp.ifType||dp.ifType||'';
  const ifDef=ifType?Object.values(parser.modules||{}).find(m=>m.isInterface&&m.name===ifType):null;
  if(!ifDef)return {ok:false,error:`Interface definition "${ifType||'(unknown)'}" not loaded`};
  const isSrcIf=!!parser.modules[sa.moduleKey]?.isInterface;
  const isDstIf=!!parser.modules[da.moduleKey]?.isInterface;
  const nonIfPorts=(ifDef?.ports||[]).filter(p=>p.direction!=='interface');
  if(!isSrcIf&&!isDstIf&&nonIfPorts.length>0){
    const msg=`Interface "${ifType}" has ports (${nonIfPorts.map(p=>p.name).join(', ')}); keep an explicit interface instance`;
    if(typeof toast==='function')toast(msg,'error',4500);
    return {ok:false,error:msg};
  }
  const mp1=isSrcIf?(sp.ifModport||sp.name):_findComplementaryModport(ifDef,sp.ifModport);
  const mp2=isDstIf?(dp.ifModport||dp.name):_findComplementaryModport(ifDef,dp.ifModport);
  if(!mp1||!mp2||!(ifDef.modports?.[mp1]?.length)||!(ifDef.modports?.[mp2]?.length)){
    return {ok:false,error:`Could not resolve complementary modports on interface "${ifType}" (src="${sp.ifModport||''}", dst="${dp.ifModport||''}")`};
  }
  const customBase=opts.name&&String(opts.name).trim()?String(opts.name).trim():'';
  if(customBase&&!_SV_ID_RE.test(customBase))return {ok:false,error:'Invalid SV module name: '+customBase};
  if(!opts.skipSnapshot)saveSnapshot();
  connections=connections.filter(c=>c.id!==conn.id);
  selectedConnId=null;
  const midX=(sa.x+da.x)/2,midY=(sa.y+da.y)/2;
  let name1=customBase?(customBase+'_1'):((confUserModName||'user_mod')+'_'+(++userModuleIdx));
  if(parser.modules['__user__::'+name1]){let k=2;while(parser.modules['__user__::'+name1+'_'+k])k++;name1+='_'+k;}
  const key1='__user__::'+name1;
  const mod1={name:name1,filename:'__user__',params:[],ports:[],imports:[],key:key1,source:`// Unwrap ${ifDef.name}: ${name1}`};
  parser.modules[key1]=mod1;
  const inst1=new Instance(mod1,midX-130,midY);
  inst1.instanceName=typeof inst1._autoName==='function'?inst1._autoName(name1):'u_'+name1;
  instances[inst1.id]=inst1;
  if(typeof assignToWrapper==='function')assignToWrapper(inst1,{deferRender:true});
  _unwrapInterfaceIntoUserMod(inst1,ifDef,mp1,isSrcIf?sa.getEvalParams():{},conn.srcPort||ifDef.name);

  let name2=customBase?(customBase+'_2'):((confUserModName||'user_mod')+'_'+(++userModuleIdx));
  if(parser.modules['__user__::'+name2]){let k=2;while(parser.modules['__user__::'+name2+'_'+k])k++;name2+='_'+k;}
  const key2='__user__::'+name2;
  const mod2={name:name2,filename:'__user__',params:[],ports:[],imports:[],key:key2,source:`// Wrap ${ifDef.name}: ${name2}`};
  parser.modules[key2]=mod2;
  const inst2=new Instance(mod2,midX+130,midY);
  inst2.instanceName=typeof inst2._autoName==='function'?inst2._autoName(name2):'u_'+name2;
  instances[inst2.id]=inst2;
  if(typeof assignToWrapper==='function')assignToWrapper(inst2,{deferRender:true});
  _unwrapInterfaceIntoUserMod(inst2,ifDef,mp2,isDstIf?da.getEvalParams():{},conn.dstPort||ifDef.name);

  addConnection(conn.srcInst,conn.srcPort,inst1.id,'u_if',{skipSnapshot:true,fromAutoConnect:true});
  addConnection(inst2.id,'u_if',conn.dstInst,conn.dstPort,{skipSnapshot:true,fromAutoConnect:true});
  // 1-to-1 flat port connections between UserMod_1 and UserMod_2
  const p2Names=new Set(inst2.ports.filter(p=>p.direction!=='interface').map(p=>p.name));
  for(const p1 of inst1.ports){
    if(p1.direction==='interface'||!p2Names.has(p1.name))continue;
    if(p1.direction==='output')addConnection(inst1.id,p1.name,inst2.id,p1.name,{skipSnapshot:true,fromAutoConnect:true});
    else addConnection(inst2.id,p1.name,inst1.id,p1.name,{skipSnapshot:true,fromAutoConnect:true});
  }
  refreshConnectionWarnings();
  selectedId=inst1.id;multiSelected.clear();
  if(typeof rebuildWrapperHierarchy==='function')rebuildWrapperHierarchy();
  if(typeof _micaPreview==='undefined'||!_micaPreview){refreshModuleList();renderAllInstances();updateProps();}
  if(typeof toast==='function')toast(`Expanded ${ifDef.name} into "${name1}" ↔ "${name2}"`,'success');
  if(typeof logMsg==='function')logMsg(`Dual-expanded interface ${sa.instanceName}.${conn.srcPort} ↔ ${da.instanceName}.${conn.dstPort} via ${name1} & ${name2}`);
  return {ok:true,inst1,inst2};
}
// [v3.6 1.2] One-click typedef struct packed unpack/pack User Module generator
function _flattenStructLeaves(structDef,prefix='',pathPrefix=''){
  const leaves=[];
  for(const f of (structDef?.fields||[])){
    const flatName=prefix?`${prefix}_${f.name}`:f.name;
    const memberPath=pathPrefix?`${pathPrefix}.${f.name}`:f.name;
    const nested=f.type&&typeof parser!=='undefined'?parser.getStruct?.(f.type):null;
    if(nested&&(!f.width)&&!(f.dimensions?.length)){
      leaves.push(..._flattenStructLeaves(nested,flatName,memberPath));
    }else{
      const wStr=f.width||(typeof f.bits==='number'&&f.bits>1?`[${f.bits-1}:0]`:'');
      leaves.push({name:flatName,path:memberPath,width:wStr,dimensions:[...(f.dimensions||[])],type:nested?f.type:''});
    }
  }
  return leaves;
}
function _expandStructPortToUserMod(srcInstId,srcPortName,cx,cy,opts={}){
  const sa=instances[srcInstId];
  const sp=sa?.getPort(srcPortName);
  if(!sa||!sp||!sp.type||typeof parser==='undefined')return null;
  if(sp.direction==='inout'||(sp.width&&String(sp.width).trim())||(sp.dimensions&&sp.dimensions.length>0)){
    if(typeof toast==='function')toast(`Cannot expand array/inout struct port "${srcPortName}"`,'error');
    return null;
  }
  const structDef=parser.getStruct?.(sp.type);
  if(structDef?.hasUnsupportedFields){
    if(typeof toast==='function')toast('Cannot expand struct with unsupported fields: '+sp.type,'error');
    return null;
  }
  if(!structDef||!structDef.fields?.length)return null;
  const leaves=_flattenStructLeaves(structDef);
  if(!leaves.length)return null;
  const customNm=opts.name&&String(opts.name).trim()?String(opts.name).trim():'';
  if(customNm&&!_SV_ID_RE.test(customNm))return null;
  if(!opts.skipSnapshot)saveSnapshot();
  const isUnpack=sp.direction==='output';
  let name=customNm||((isUnpack?'unpack_':'pack_')+_cleanWire(structDef.name)+'_'+(++userModuleIdx));
  if(parser.modules['__user__::'+name]){
    let k=2;while(parser.modules['__user__::'+name+'_'+k])k++;name+='_'+k;
  }
  const key='__user__::'+name;
  const structPortName=isUnpack?'s_in':'m_out';
  const structPort={name:structPortName,direction:isUnpack?'input':'output',width:'',dimensions:[],type:sp.type,isClk:false,isRst:false};
  const usedFlatNames=new Set([structPortName]);
  const flatPorts=[];
  const assigns=[];
  for(const lf of leaves){
    let pnm=lf.name;
    if(usedFlatNames.has(pnm)){let k=1;while(usedFlatNames.has(`${pnm}_${k}`))k++;pnm=`${pnm}_${k}`;}
    usedFlatNames.add(pnm);
    flatPorts.push({name:pnm,direction:isUnpack?'output':'input',width:lf.width||'',dimensions:[...(lf.dimensions||[])],type:lf.type||'',isClk:false,isRst:false});
    assigns.push(isUnpack
      ?`    assign ${pnm} = ${structPortName}.${lf.path};`
      :`    assign ${structPortName}.${lf.path} = ${pnm};`);
  }
  const imports=structDef.pkgName?[`${structDef.pkgName}::*`]:[];
  const mod={name,filename:'__user__',params:[],ports:[structPort,...flatPorts],imports,key,source:`// ${isUnpack?'Unpack':'Pack'} ${sp.type}: ${name}`};
  parser.modules[key]=mod;
  const inst=new Instance(mod,cx,cy);
  inst.instanceName=typeof inst._autoName==='function'?inst._autoName(name):'u_'+name;
  setUserModuleBody(inst,assigns.join('\n'));
  inst.portGroups.push({name:srcPortName||structDef.name,protocol:'',role:'',portNames:flatPorts.map(p=>p.name),_collapsed:false,_userCreated:true});
  inst.ungroupedPorts=[structPortName];
  instances[inst.id]=inst;
  if(typeof assignToWrapper==='function')assignToWrapper(inst,{deferRender:true});
  if(isUnpack)addConnection(srcInstId,srcPortName,inst.id,structPortName,{skipSnapshot:true,fromAutoConnect:true});
  else addConnection(inst.id,structPortName,srcInstId,srcPortName,{skipSnapshot:true,fromAutoConnect:true});
  refreshConnectionWarnings();
  selectedId=inst.id;multiSelected.clear();
  if(typeof rebuildWrapperHierarchy==='function')rebuildWrapperHierarchy();
  if(typeof _micaPreview==='undefined'||!_micaPreview){refreshModuleList();renderAllInstances();updateProps();}
  if(typeof toast==='function')toast(`${isUnpack?'Unpacked':'Packed'} ${sp.type} into "${name}"`,'success');
  if(typeof logMsg==='function')logMsg(`${isUnpack?'Unpacked':'Packed'} struct ${sa.instanceName}.${srcPortName} (${sp.type}) → ${name}`);
  return inst;
}
// ============================================================
if(typeof document!=='undefined'){
document.getElementById('btn-export')?.addEventListener('click',()=>{
  const ids=Object.keys(instances);if(ids.length===0){toast('No instances','error');return;}
  const blocking=_getExportBlockingErrors();
  if(blocking.length>0&&typeof showModal==='function'){
    const listHtml=blocking.slice(0,5).map(e=>`<div style="padding:3px 6px;border-bottom:1px solid var(--border);font-size:11px;color:var(--danger)">• ${escHtml(e.msg)}</div>`).join('');
    const more=blocking.length>5?`<div style="padding:4px 6px;font-size:10px;color:#888">… and ${blocking.length-5} more error(s)</div>`:'';
    const body=`<p style="font-size:12px;margin:0 0 8px">Found <b>${blocking.length}</b> blocking error(s) before export:</p><div style="border:1px solid var(--border);border-radius:4px;background:var(--bg1);max-height:200px;overflow-y:auto">${listHtml}${more}</div>`;
    const actions=`<button class="mica-btn accent" id="btn-export-review">🛑 Review Errors</button>
      <button class="mica-btn danger" id="btn-export-anyway">⚠ Export Anyway</button>`;
    showModal('⚠ Export Pre-Flight Check',body,actions);
    document.getElementById('btn-export-review')?.addEventListener('click',function(){
      this.closest('.modal-overlay')?.remove();
      document.querySelector('#bottom-tabs .btab[data-tab="errors"]')?.click();
    });
    document.getElementById('btn-export-anyway')?.addEventListener('click',function(){
      this.closest('.modal-overlay')?.remove();
      _performExportDownload(_genExportVerilog(confTopName));
    });
    return;
  }
  _performExportDownload(_genExportVerilog(confTopName));
});
document.getElementById('btn-user-module')?.addEventListener('click',()=>{
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  // [mica_wrap 1.4] Check dual-side interface connection or single-sided explicit interface instance first
  let conn=null;
  if(selectedConnId){
    conn=connections.find(c=>c.id===selectedConnId);
    if(!conn){selectedConnId=null;}
  }
  if(conn){
    const sa=instances[conn.srcInst],da=instances[conn.dstInst];
    const sp=sa?.getPort(conn.srcPort),dp=da?.getPort(conn.dstPort);
    if(sp?.direction==='interface'&&dp?.direction==='interface'){
      if(_expandDualInterfaceConn(conn)?.ok)return;
    }
  }
  // [micanew P1 #9] Check single-sided interface waypoint before creating empty user module
  if(!conn&&typeof waypoints!=='undefined'&&waypoints.length>0){
    const ifWp=waypoints.find(wp=>instances[wp.srcInstId]?.getPort(wp.srcPortName)?.direction==='interface');
    if(ifWp&&_expandSingleInterfaceToUserMod(ifWp.srcInstId,ifWp.srcPortName,ifWp.x,ifWp.y))return;
  }
  // Check selected single-sided explicit interface instance
  if(!conn&&selectedId&&instances[selectedId]&&parser.modules[instances[selectedId].moduleKey]?.isInterface){
    const ifInst=instances[selectedId];
    const ifConns=connections.filter(c=>c.srcInst===selectedId||c.dstInst===selectedId);
    if(ifConns.length===1){
      const usedMp=ifConns[0].srcInst===selectedId?ifConns[0].srcPort:ifConns[0].dstPort;
      const freePort=ifInst.ports.find(p=>p.direction==='interface'&&p.name!==usedMp);
      if(freePort&&_expandSingleInterfaceToUserMod(selectedId,freePort.name,ifInst.x+260,ifInst.y))return;
    }
  }
  saveSnapshot();
  let name=(confUserModName||'user_mod')+'_'+(++userModuleIdx);
  if(parser.modules['__user__::'+name]){let k=2;while(parser.modules['__user__::'+name+'_'+k])k++;name+='_'+k;}
  const key='__user__::'+name;
  const mod={name,filename:'__user__',params:[],ports:[],key,source:`// User-defined module: ${name}`};
  parser.modules[key]=mod;
  const vpW=canvasWrap.getBoundingClientRect().width/zoom,vpH=canvasWrap.getBoundingClientRect().height/zoom;
  let cx,cy;
  if(conn){
    // Position user module between the two connected instances
    const sa=instances[conn.srcInst],da=instances[conn.dstInst];
    if(sa&&da){cx=(sa.x+da.x)/2;cy=(sa.y+da.y)/2;}
    else{cx=vpW/2-110-panX/zoom;cy=vpH/2-50-panY/zoom;}
  }else{cx=vpW/2-110-panX/zoom;cy=vpH/2-50-panY/zoom;}
  const inst=new Instance(mod,cx,cy);
  inst.instanceName=typeof inst._autoName==='function'?inst._autoName(name):'u_'+name;
  instances[inst.id]=inst;
  if(typeof assignToWrapper==='function')assignToWrapper(inst,{deferRender:true});
  if(conn){
    // Get source and destination port info
    const sa=instances[conn.srcInst],da=instances[conn.dstInst];
    const sp=sa?.getPort(conn.srcPort),dp=da?.getPort(conn.dstPort);
    if(sp&&dp){
      // Remove the connection
      connections=connections.filter(c=>c.id!==conn.id);
      selectedConnId=null;
      // Create input port (matching source) and output port (matching destination) on user module
      const isSrcIf=sp.direction==='interface',isDstIf=dp.direction==='interface';
      const srcPortResolved=resolvePortForExport(sp,sa.getEvalParams());
      const dstPortResolved=resolvePortForExport(dp,da.getEvalParams());
      const srcShape=(conn.srcSlice&&!isSrcIf&&typeof _slicePortShape==='function')?_slicePortShape(srcPortResolved,conn.srcSlice,sa.getEvalParams()):srcPortResolved;
      const dstShape=(conn.dstSlice&&!isDstIf&&typeof _slicePortShape==='function')?_slicePortShape(dstPortResolved,conn.dstSlice,da.getEvalParams()):dstPortResolved;
      const srcType=typeof _preservePortTypeForSlice==='function'?_preservePortTypeForSlice(sp,conn.srcSlice):(srcPortResolved.type||'');
      const dstType=typeof _preservePortTypeForSlice==='function'?_preservePortTypeForSlice(dp,conn.dstSlice):(dstPortResolved.type||'');
      const bidir=sp.direction==='inout'&&dp.direction==='inout';
      const inPort={name:conn.srcPort,direction:bidir?'inout':isSrcIf?'interface':'input',width:srcShape.width||'',dimensions:[...(srcShape.dimensions||[])],type:srcType,isClk:false,isRst:false,ifType:srcPortResolved.ifType||'',ifModport:srcPortResolved.ifModport||''};
      const outPort={name:conn.dstPort,direction:bidir?'inout':isDstIf?'interface':'output',width:dstShape.width||'',dimensions:[...(dstShape.dimensions||[])],type:dstType,isClk:false,isRst:false,ifType:dstPortResolved.ifType||'',ifModport:dstPortResolved.ifModport||''};
      // Avoid name conflicts
      let inName=conn.srcPort,outName=conn.dstPort;
      if(inName===outName){inName+='_i';outName+='_o';}
      inPort.name=inName;outPort.name=outName;
      inst.ports.push(inPort);inst.ungroupedPorts.push(inName);
      inst.ports.push(outPort);inst.ungroupedPorts.push(outName);
      parser.modules[key].ports.push({...inPort},{...outPort});
      // Connect source → user input, user output → destination (preserve srcSlice/dstSlice/invert)
      addConnection(conn.srcInst,conn.srcPort,inst.id,inName,{skipSnapshot:true,fromAutoConnect:true,srcSlice:conn.srcSlice,invert:conn.invert});
      addConnection(inst.id,outName,conn.dstInst,conn.dstPort,{skipSnapshot:true,fromAutoConnect:true,dstSlice:conn.dstSlice});
      refreshConnectionWarnings();
      logMsg(`Spliced user module "${name}" into connection ${sa?.instanceName||'?'}.${conn.srcPort} → ${da?.instanceName||'?'}.${conn.dstPort}`);
    }
  }
  if(typeof rebuildWrapperHierarchy==='function')rebuildWrapperHierarchy();
  refreshModuleList();selectedId=inst.id;multiSelected.clear();
  renderAllInstances();renderAllConnectionsRaf();updateProps();
  toast(conn?`User module "${name}" spliced into connection`:`User module "${name}" created`,'success');
  logMsg(`Created user module: ${name}`);
});
}
