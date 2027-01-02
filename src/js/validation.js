// ============================================================
// ERROR SCANNER
// ============================================================
function _findUnexpandedMacros(expr,evalParams={},depth=0,visited=new Set()){
  if(!expr||depth>6)return [];
  const s=String(expr);
  const out=new Set();
  const re=/`([A-Za-z_]\w*)/g;
  let m;
  while((m=re.exec(s))!==null){
    const nm=m[1];
    if(typeof _PREPROC_DIRS!=='undefined'&&_PREPROC_DIRS.has(nm))continue;
    if(typeof parser!=='undefined'&&typeof parser._hasDef==='function'&&parser._hasDef(nm))continue;
    out.add(nm);
  }
  if(evalParams&&typeof evalParams==='object'){
    const idRe=/(?<!`)\b([A-Za-z_]\w*)\b/g;
    while((m=idRe.exec(s))!==null){
      const id=m[1];
      if(!Object.prototype.hasOwnProperty.call(evalParams,id)||visited.has(id))continue;
      const v=evalParams[id];
      if(v!=null&&typeof v!=='number'){
        const nextVisited=new Set(visited);
        nextVisited.add(id);
        for(const sub of _findUnexpandedMacros(String(v),evalParams,depth+1,nextVisited))out.add(sub);
      }
    }
  }
  return [...out];
}
function _boundaryNameError(w,renames=w.portRenames||{}){
  if(typeof computeWrapperBoundaryPorts!=='function')return '';
  const seen=new Set();
  for(const bp of computeWrapperBoundaryPorts(w)){
    const name=Object.hasOwn(renames,bp.autoName)&&renames[bp.autoName]||bp.autoName;
    if(typeof _SV_ID_RE!=='undefined'&&!_SV_ID_RE.test(name))return `Invalid boundary port "${name}" in wrapper "${w.name}"`;
    if(seen.has(name))return `Duplicate boundary port "${name}" in wrapper "${w.name}"`;
    seen.add(name);
  }
  return '';
}
function _extractPortDims(port,params){
  const parseDimRange=(expr,kind)=>{
    const parts=typeof _splitTopColon==='function'?_splitTopColon(expr):null;
    if(parts){
      const a=_resolveExpr(parts[0],params),b=_resolveExpr(parts[1],params);
      if(a!==null&&b!==null&&Number.isInteger(a)&&Number.isInteger(b)){
        return {left:a,right:b,lo:Math.min(a,b),hi:Math.max(a,b),bits:Math.abs(a-b)+1,ascending:a===b?null:a<b,kind};
      }
      return null;
    }
    const n=_resolveExpr(expr,params);
    if(n!==null&&Number.isInteger(n)&&n>0){
      return {left:0,right:n-1,lo:0,hi:n-1,bits:n,ascending:n>1?true:null,kind};
    }
    return null;
  };
  const unpacked=(port?.dimensions||[]).map(d=>parseDimRange(d,'unpacked'));
  const packed=[];
  if(port?.width){
    const wBrs=typeof _extractTopBrackets==='function'?_extractTopBrackets(port.width):[];
    for(const b of wBrs)packed.push(parseDimRange(b.inner.trim(),'packed'));
  }
  const allDims=[...unpacked,...packed];
  let hasStructBitDim=false;
  let hasBuiltinIntDim=false;
  const intB=typeof _builtinTypeBits==='function'?_builtinTypeBits(port?.type):null;
  if(port?.type&&typeof parser!=='undefined'&&typeof parser.getStruct==='function'){
    const st=parser.getStruct(port.type);
    if(st&&typeof st.totalBits==='number'&&st.totalBits>0){
      allDims.push({left:st.totalBits-1,right:0,lo:0,hi:st.totalBits-1,bits:st.totalBits,ascending:st.totalBits>1?false:null,kind:'struct',isStructBitDim:true});
      hasStructBitDim=true;
    }
  }
  if(!hasStructBitDim&&intB&&intB>0){
    allDims.push({left:intB-1,right:0,lo:0,hi:intB-1,bits:intB,ascending:intB>1?false:null,kind:'builtin',isBuiltinIntDim:true});
    hasBuiltinIntDim=true;
  }
  return {unpacked,packed,allDims,unpackedCount:unpacked.length,hasStructBitDim,hasBuiltinIntDim,intB};
}
// [D9 + mica3 #9 + mica4 A4 + mica6 P1 #9 + MICA-03/04] Multi-dimensional slice parser (unpacked first, then packed; preserves direction & negative bounds)
function _parseMultiSlice(port,sliceStr,params){
  if(!sliceStr)return null;
  const brs=typeof _extractTopBrackets==='function'?_extractTopBrackets(String(sliceStr)):[];
  const segs=brs.map(b=>b.inner.trim());
  if(!segs.length||segs.map(s=>'['+s.replace(/\s+/g,'')+']').join('')!==String(sliceStr).replace(/\s+/g,''))return {valid:false};
  const {allDims,unpackedCount,hasStructBitDim,hasBuiltinIntDim,intB}=_extractPortDims(port,params);
  if((allDims.length>0&&segs.length>allDims.length)||(allDims.length===0&&segs.length>1))return {valid:false};
  const dimRanges=[];
  let si=0;
  const remDims=[];
  const remUnpacked=[];
  const remPacked=[];
  let hasUnresolvedDim=false;
  let structDimConsumed=false;
  let builtinIntConsumed=false;
  for(let di=0;di<allDims.length;di++){
    const dim=allDims[di];
    const isUnp=di<unpackedCount;
    if(si<segs.length){
      const seg=segs[si++];
      const parts=typeof _splitTopColon==='function'?_splitTopColon(seg):null;
      // A part select must terminate the selector chain, even for [i:i].
      if(parts&&si<segs.length)return {valid:false};
      const a=_resolveExpr(parts?parts[0]:seg,params),b=parts?_resolveExpr(parts[1],params):a;
      if(a===null||b===null){
        const macs=[
          ..._findUnexpandedMacros(seg,params),
          ..._findUnexpandedMacros(port?.width,params),
          ..._findUnexpandedMacros((port?.dimensions||[]).join(' '),params),
        ];
        if(macs.length>0)return {valid:true,outOfBounds:false,totalBits:null,dimRanges:[],unresolvedMacro:[...new Set(macs)]};
        return {valid:false};
      }
      const lo=Math.min(a,b),hi=Math.max(a,b),bits=hi-lo+1;
      if(dim&&(lo<dim.lo||hi>dim.hi))return {valid:true,outOfBounds:true,dimRanges};
      if(parts&&dim&&a!==b&&dim.left!==dim.right&&((a<b)!==(dim.left<dim.right))){
        return {valid:true,outOfBounds:false,wrongDirection:true,badSeg:seg,dimDecl:`[${dim.left}:${dim.right}]`,dimRanges};
      }
      dimRanges.push({lo,hi,left:a,right:b,bits,isRange:!!parts});
      if(dim?.isStructBitDim)structDimConsumed=true;
      if(dim?.isBuiltinIntDim)builtinIntConsumed=true;
      if(parts){
        remDims.push(bits);
        if(isUnp)remUnpacked.push({bits,raw:seg});
        else remPacked.push({bits,raw:seg});
      }
    }else if(dim){
      if(dim.isStructBitDim)structDimConsumed=true;
      if(dim.isBuiltinIntDim)builtinIntConsumed=true;
      remDims.push(dim.bits);
      if(isUnp)remUnpacked.push({bits:dim.bits,raw:`${dim.left}:${dim.right}`});
      else remPacked.push({bits:dim.bits,raw:`${dim.left}:${dim.right}`});
    }else{
      hasUnresolvedDim=true;
      if(isUnp)remUnpacked.push({bits:null,raw:(port?.dimensions||[])[di]||''});
      else remPacked.push({bits:null,raw:''});
    }
  }
  if(si<segs.length){
    // [audit P1-7] Bit-selecting a 1-bit scalar is illegal in SV-2012 (VCS/Verilator/DC)
    return {valid:false};
  }
  let baseBits=1;
  if(!hasStructBitDim&&!structDimConsumed&&port?.type&&typeof parser!=='undefined'&&typeof parser.getStruct==='function'){
    const st=parser.getStruct(port.type);
    if(st){
      if(typeof st.totalBits==='number'&&st.totalBits>0)baseBits=st.totalBits;
      else hasUnresolvedDim=true;
    }
  }
  if(!hasStructBitDim&&!hasBuiltinIntDim&&!builtinIntConsumed&&intB&&intB>0)baseBits=intB;
  const totalBits=hasUnresolvedDim?null:remDims.reduce((acc,x)=>acc*x,baseBits);
  return {valid:true,outOfBounds:false,wrongDirection:false,totalBits,dimRanges,remDims,remUnpacked,remPacked};
}
// [MICA-02] Unified multi-dimensional coverage analyzer for unpacked + multi-dim packed inputs
function _analyzeMultiDimCoverage(port,sliceList,params){
  if(!port||!Array.isArray(sliceList)||sliceList.length===0){
    return {resolvable:false,totalBindings:0,uncovered:[],fullyCovered:false};
  }
  const {allDims}=_extractPortDims(port,params);
  if(!allDims.length)return {resolvable:false,totalBindings:sliceList.length,uncovered:[],fullyCovered:false};
  const parsed=[];
  for(const sl of sliceList){
    const pm=_parseMultiSlice(port,sl,params);
    if(!pm||!pm.valid||pm.outOfBounds||pm.wrongDirection||pm.unresolvedMacro||!pm.dimRanges?.length){
      return {resolvable:false,totalBindings:sliceList.length,uncovered:[],fullyCovered:false};
    }
    parsed.push(pm);
  }
  const maxDepth=Math.max(...parsed.map(p=>p.dimRanges.length));
  for(let i=0;i<maxDepth;i++){
    if(!allDims[i])return {resolvable:false,totalBindings:parsed.length,uncovered:[],fullyCovered:false};
  }
  const uncovered=[];
  let resolvable=true;
  const emitGap=(dimIdx,prefix,gLo,gHi)=>{
    const dim=allDims[dimIdx];
    const remDims=allDims.slice(dimIdx+1);
    const remUnpackedCount=remDims.filter(d=>d&&d.kind==='unpacked').length;
    const remExplicitPacked=remDims.filter(d=>d&&d.kind==='packed');
    const remPackedList=remDims.filter(d=>d&&d.kind!=='unpacked');
    const remHasUnresolved=remDims.some(d=>!d);
    const remPackedBits=remHasUnresolved?null:remPackedList.reduce((acc,d)=>acc*d.bits,1);
    const count=gHi-gLo+1;
    if(dim.kind==='unpacked'){
      if(count<=256){
        for(let k=gLo;k<=gHi;k++){
          uncovered.push({path:`${prefix}[${k}]`,totalBits:remPackedBits,remUnpackedCount,dimKind:'unpacked'});
        }
      }else{
        const sl=dim.ascending?`[${gLo}:${gHi}]`:`[${gHi}:${gLo}]`;
        uncovered.push({path:`${prefix}${sl}`,gLo,gHi,totalBits:remPackedBits,remUnpackedCount,dimKind:'unpacked',isRangeUnpacked:true});
      }
      return;
    }
    if(remExplicitPacked.length>0&&count>1&&count<=64){
      for(let k=gLo;k<=gHi;k++){
        uncovered.push({path:`${prefix}[${k}]`,totalBits:remPackedBits,remUnpackedCount:0,dimKind:dim.kind});
      }
    }else{
      const sl=gLo===gHi?`[${gLo}]`:(dim.ascending?`[${gLo}:${gHi}]`:`[${gHi}:${gLo}]`);
      uncovered.push({path:`${prefix}${sl}`,totalBits:remPackedBits!=null?count*remPackedBits:null,remUnpackedCount:0,dimKind:dim.kind});
    }
  };
  const walk=(dimIdx,prefix,active)=>{
    if(!resolvable)return;
    if(active.some(b=>b.dimRanges.length<=dimIdx))return;
    const dim=allDims[dimIdx];
    if(!dim){resolvable=false;return;}
    const hasDeeper=active.some(b=>b.dimRanges.length>dimIdx+1);
    if(!hasDeeper){
      const ivs=active.map(b=>[b.dimRanges[dimIdx].lo,b.dimRanges[dimIdx].hi]).sort((a,b)=>a[0]-b[0]);
      const merged=[];
      for(const iv of ivs){
        if(!merged.length||iv[0]>merged[merged.length-1][1]+1)merged.push([iv[0],iv[1]]);
        else merged[merged.length-1][1]=Math.max(merged[merged.length-1][1],iv[1]);
      }
      let cur=dim.lo;
      for(const [lo,hi] of merged){
        if(lo>cur)emitGap(dimIdx,prefix,cur,lo-1);
        cur=Math.max(cur,hi+1);
      }
      if(cur<=dim.hi)emitGap(dimIdx,prefix,cur,dim.hi);
      return;
    }
    const ptSet=new Set([dim.lo,dim.hi+1]);
    for(const b of active){
      const r=b.dimRanges[dimIdx];
      if(r.lo>=dim.lo&&r.lo<=dim.hi+1)ptSet.add(r.lo);
      if(r.hi+1>=dim.lo&&r.hi+1<=dim.hi+1)ptSet.add(r.hi+1);
    }
    const pts=[...ptSet].sort((a,b)=>a-b);
    for(let i=0;i<pts.length-1;i++){
      const segLo=pts[i],segHi=pts[i+1]-1;
      if(segLo>segHi)continue;
      const sub=active.filter(b=>b.dimRanges[dimIdx].lo<=segLo&&b.dimRanges[dimIdx].hi>=segHi);
      if(sub.length===0){
        emitGap(dimIdx,prefix,segLo,segHi);
      }else if(!sub.some(b=>b.dimRanges.length<=dimIdx+1)){
        if(segHi-segLo+1>1024){resolvable=false;return;}
        for(let k=segLo;k<=segHi;k++)walk(dimIdx+1,`${prefix}[${k}]`,sub);
      }
    }
  };
  walk(0,'',parsed);
  return {resolvable,totalBindings:parsed.length,uncovered,fullyCovered:resolvable&&uncovered.length===0};
}
// [MICA-01] Scope-aware slice expression resolver shared by validation.js and export.js
function _wrapperChainOfInst(instId){
  if(typeof wrappers==='undefined'||!Array.isArray(wrappers)||!instId)return [];
  const depth=w=>{let d=0,cur=w,seen=new Set();while(cur&&cur.parent&&!seen.has(cur.id)){seen.add(cur.id);d++;cur=wrappers.find(x=>x.id===cur.parent);}return d;};
  return wrappers.filter(w=>w.instances?.has(instId)).sort((a,b)=>depth(b)-depth(a)); // innermost first
}
function _directWrapperOf(instId){
  const ch=_wrapperChainOfInst(instId);
  return ch.length?ch[0]:null;
}
function _scopeExposedSetOf(wrapperId){
  if(wrapperId&&typeof wrappers!=='undefined'){
    const w=wrappers.find(x=>x.id===wrapperId);
    return new Set((w?.params||[]).map(p=>p.name));
  }
  return new Set((typeof confTopParams!=='undefined'&&Array.isArray(confTopParams)?confTopParams:[]).map(p=>p.name));
}
function _effectiveExposedForInst(instId,scopeExposedSet,scopeWrapperId=null){
  const eff=new Set(scopeExposedSet||[]);
  const chain=_wrapperChainOfInst(instId); // innermost -> outermost
  for(const w of chain){
    if(scopeWrapperId&&w.id===scopeWrapperId)break;
    const wpSet=new Set((w.params||[]).map(p=>p.name));
    for(const name of [...eff])if(!wpSet.has(name))eff.delete(name);
  }
  return eff;
}
function _resolveSliceForScope(sliceStr,inst,scopeExposedSet,scopeWrapperId=null,evalParams=null){
  if(!sliceStr||!inst)return {ok:true,slice:sliceStr||''};
  const brs=typeof _extractTopBrackets==='function'?_extractTopBrackets(String(sliceStr)):[];
  if(!brs.length)return {ok:true,slice:String(sliceStr)};
  const ep=evalParams||inst.getEvalParams();
  const directW=_directWrapperOf(inst.id);
  const directExposed=_scopeExposedSetOf(directW?directW.id:null);
  const effExposed=_effectiveExposedForInst(inst.id,scopeExposedSet,scopeWrapperId);
  const instParams=inst.params||{};
  const mod=typeof parser!=='undefined'?parser.getModule?.(inst.moduleKey):null;
  const localParams=_localParamsOf(inst);
  const _isConstSym=sym=>{
    if(typeof parser==='undefined')return false;
    if(parser.defines&&Object.prototype.hasOwnProperty.call(parser.defines,sym))return true;
    if(parser.userDefines&&Object.prototype.hasOwnProperty.call(parser.userDefines,sym))return true;
    if(parser.unitParams&&Object.prototype.hasOwnProperty.call(parser.unitParams,sym))return true;
    if(mod?.filename&&parser.fileUnitParams?.[mod.filename]&&Object.prototype.hasOwnProperty.call(parser.fileUnitParams[mod.filename],sym))return true;
    for(const imp of [...(mod?.unitImports||[]),...(mod?.imports||[])]){
      const m=String(imp).match(/^(\w+)::(\*|\w+)$/);
      if(!m||!parser.packages?.[m[1]])continue;
      if(m[2]==='*'&&Object.prototype.hasOwnProperty.call(parser.packages[m[1]],sym))return true;
      if(m[2]===sym&&Object.prototype.hasOwnProperty.call(parser.packages[m[1]],sym))return true;
    }
    return false;
  };
  const _stripPkgQual=s=>String(s).replace(/(?:\$unit|\b[A-Za-z_]\w*)::[A-Za-z_]\w*/g,' 0 ');
  const _extractBareIds=s=>typeof _extractParamSymbols==='function'?_extractParamSymbols(_stripPkgQual(s),[]):(_stripPkgQual(s).match(/\b[A-Za-z_]\w*\b/g)||[]);
  const resolvePart=rawExpr=>{
    const s=String(rawExpr||'').trim();
    if(!s)return {ok:false,unmapped:[],expr:s};
    if(/^-?\d+$/.test(s))return {ok:true,expr:s};
    const macs=_findUnexpandedMacros(s,ep);
    if(macs.length>0&&_resolveExpr(s,ep)===null)return {ok:true,expr:s,hasMacro:true};
    const mapped=_bindParamExpr(s,instParams,localParams);
    if(mapped===null)return {ok:false,unmapped:_extractBareIds(s),expr:s};
    const bareIds=_extractBareIds(mapped);
    const unmapped=bareIds.filter(id=>!directExposed.has(id)&&!_isConstSym(id));
    if(unmapped.length)return {ok:false,unmapped,expr:s};
    if(bareIds.every(id=>effExposed.has(id))&&!/\$unit::/.test(mapped)
        &&(bareIds.length||/\b[A-Za-z_]\w*::[A-Za-z_]\w*/.test(mapped))){
      return {ok:true,expr:mapped};
    }
    // Fold numerically in inst's own evaluation scope
    const val=_resolveExpr(s,ep);
    if(val!==null&&Number.isInteger(val))return {ok:true,expr:String(val)};
    return {ok:false,unmapped:bareIds,expr:s};
  };
  const outSegs=[];
  const allUnmapped=[];
  for(const b of brs){
    const inner=b.inner.trim();
    const parts=typeof _splitTopColon==='function'?_splitTopColon(inner):null;
    if(parts){
      const r0=resolvePart(parts[0]),r1=resolvePart(parts[1]);
      if(!r0.ok||!r1.ok){
        allUnmapped.push(...(r0.unmapped||[]),...(r1.unmapped||[]));
      }else{
        outSegs.push(`[${r0.expr}:${r1.expr}]`);
      }
    }else{
      const r0=resolvePart(inner);
      if(!r0.ok)allUnmapped.push(...(r0.unmapped||[]));
      else outSegs.push(`[${r0.expr}]`);
    }
  }
  if(allUnmapped.length>0||outSegs.length!==brs.length){
    return {ok:false,unmapped:[...new Set(allUnmapped)],slice:String(sliceStr)};
  }
  return {ok:true,slice:outSegs.join('')};
}
function collectErrors(topName=confTopName){
  const errors=[];
  // 1. Instance name conflicts (including wrappers)
  const nameMap=Object.create(null);
  const _idOk=s=>typeof _SV_ID_RE==='undefined'||_SV_ID_RE.test(String(s||''));
  for(const [id,inst] of Object.entries(instances)){
    if(!_idOk(inst.instanceName))errors.push({type:'name',msg:`Invalid SV identifier for instance: "${inst.instanceName}"`,ids:[id],instId:id});
    if(!nameMap[inst.instanceName])nameMap[inst.instanceName]=[];
    nameMap[inst.instanceName].push(id);
  }
  for(const w of wrappers){
    if(!_idOk(w.instanceName))errors.push({type:'name',msg:`Invalid SV identifier for wrapper instance: "${w.instanceName}"`,ids:['wrap:'+w.id]});
    if(!nameMap[w.instanceName])nameMap[w.instanceName]=[];
    nameMap[w.instanceName].push('wrap:'+w.id);
  }
  for(const [name,ids] of Object.entries(nameMap)){
    if(ids.length>1){
      const instIds=ids.filter(i=>!i.startsWith('wrap:')),wrapIds=ids.filter(i=>i.startsWith('wrap:'));
      errors.push({type:'name',msg:`Duplicate instance name: "${name}"${instIds.length?' (instances: '+instIds.length+'x)':''}${wrapIds.length?' (wrappers: '+wrapIds.length+'x)':''}`,ids});
    }
  }
  // 1.5 Module name conflicts: one definition per wrapper and one per user-module key.
  const modDefs=[];
  for(const w of wrappers)modDefs.push({name:w.name,key:'__wrapper__::'+w.id,ref:'wrap:'+w.id});
  const userDefs=new Map();
  for(const [id,inst] of Object.entries(instances)){
    if(!inst.moduleKey.startsWith('__user__::'))continue;
    if(!userDefs.has(inst.moduleKey))userDefs.set(inst.moduleKey,{name:inst.moduleName,key:inst.moduleKey,ref:'inst:'+id});
  }
  modDefs.push(...userDefs.values());
  const byModName={};
  for(const d of modDefs){(byModName[d.name]||(byModName[d.name]=[])).push(d);}
  for(const [mn,defs] of Object.entries(byModName)){
    if(defs.length>1){
      errors.push({type:'module',msg:`Duplicate module name: "${mn}" (${defs.length}x)`,ids:defs.map(d=>d.ref)});
      continue;
    }
    const d=defs[0];
    if(parser.getModules().some(m=>m.name===mn&&m.key!==d.key)){
      errors.push({type:'module',msg:`Duplicate module name: "${mn}" (conflicts with built-in/file module)`,ids:[d.ref]});
    }
  }
  for(const d of modDefs){
    if(!_idOk(d.name))errors.push({type:'module',msg:`Invalid SV identifier for module: "${d.name}"`,ids:[d.ref]});
    if(d.name===topName)errors.push({type:'module',msg:`Module name "${d.name}" conflicts with top module`,ids:[d.ref]});
  }
  const seenDefs=new Set();
  const checkParams=(scope,params)=>{
    const seen=new Set();
    for(const p of params||[]){
      if(!_idOk(p.name))errors.push({type:'module',msg:`Invalid SV parameter identifier "${p.name}" in ${scope}`});
      if(seen.has(p.name))errors.push({type:'module',msg:'Duplicate parameter '+p.name+' in '+scope});
      seen.add(p.name);
    }
  };
  if(typeof confTopParams!=='undefined')checkParams(topName,confTopParams);
  for(const w of wrappers){
    checkParams(w.name,w.params);
    const msg=_boundaryNameError(w);
    if(msg)errors.push({type:'wrap',msg,ids:['wrap:'+w.id]});
  }
  for(const inst of Object.values(instances)){
    if(seenDefs.has(inst.moduleKey))continue;
    seenDefs.add(inst.moduleKey);
    const md=parser.getModule(inst.moduleKey);
    if(!md)errors.push({type:'module',msg:'Missing module definition: '+inst.moduleKey,instId:inst.id});
    else if(inst.moduleKey.startsWith('__user__::'))checkParams(md.name,md.params);
  }
  const loaded=parser.getModules();
  const conflicts=loaded.filter(m=>m.name===topName&&!m.key.startsWith('__user__::'));
  if(conflicts.length){
    // An unused library file may contain a previous version of the intended top.
    const byName=new Map(loaded.map(m=>[m.name,m]));
    const files=new Set();
    const reachable=new Set([...seenDefs].map(key=>parser.getModule(key)).filter(Boolean));
    for(const md of reachable){
      if(md.filename)files.add(md.filename);
      for(const name of md.subModules||[])if(byName.has(name))reachable.add(byName.get(name));
      for(const p of md.ports||[])if(p.ifType&&byName.has(p.ifType))reachable.add(byName.get(p.ifType));
    }
    if(conflicts.some(m=>reachable.has(m)||files.has(m.filename))){
      errors.push({type:'module',msg:'Top name conflicts with required module: '+topName});
    }
  }
  if(topName&&!_idOk(topName)){
    errors.push({type:'topname',msg:`Invalid SV identifier for top module: "${topName}"`});
  }
  // 2. [mica4 A1] Top name conflicts — shared inputs (or shared inouts) are allowed; multiple outputs or output+input conflict
  const topNames=Object.create(null);
  for(const [id,inst] of Object.entries(instances)){
    for(const p of inst.ports){
      const t=inst._ties[p.name]||'';
      if(t.startsWith('top:')){
        const tn=t.slice(4);
        if(!topNames[tn])topNames[tn]=[];
        topNames[tn].push({instId:id,portName:p.name,dir:p.direction});
      }
      const expTop=inst._exposeTop?.[p.name];
      if(expTop){
        if(!topNames[expTop])topNames[expTop]=[];
        topNames[expTop].push({instId:id,portName:p.name,dir:'output'});
      }
      for(const st of (inst._sliceTopTies?.[p.name]||[])){
        if(!st?.topName)continue;
        if(!topNames[st.topName])topNames[st.topName]=[];
        topNames[st.topName].push({instId:id,portName:p.name,slice:st.slice||'',dir:p.direction});
      }
    }
  }
  const topParamNames=new Set((typeof confTopParams==='undefined'?[]:confTopParams).map(p=>p.name));
  for(const conn of connections){
    const net=String(conn.netName||'').trim();
    if(!net)continue;
    if(!_idOk(net))errors.push({type:'topname',msg:'Invalid SV net identifier: "'+net+'"',conn});
    else if(topNames[net]||nameMap[net]||topParamNames.has(net))errors.push({type:'topname',msg:'Net name "'+net+'" conflicts with a port, instance or parameter',conn});
  }
  for(const [tn,refs] of Object.entries(topNames)){
    if(nameMap[tn]||topParamNames.has(tn))errors.push({type:'topname',msg:'Top port "'+tn+'" conflicts with an instance or parameter',refs});
    if(!/^[A-Za-z_][A-Za-z0-9_$]*$/.test(tn)){
      errors.push({type:'topname',msg:`Invalid top port identifier: "${tn}"`,refs});
    }
    if(refs.length>1){
      const outCnt=refs.filter(r=>r.dir==='output').length;
      const inCnt=refs.filter(r=>r.dir==='input').length;
      const ioCnt=refs.filter(r=>r.dir==='inout').length;
      const ifCnt=refs.filter(r=>r.dir==='interface').length;
      // [mica4 P1-20] Only all-input or all-inout sharing is legal; any output/interface/mixed conflict is an error
      const isSharedOk=(inCnt===refs.length)||(ioCnt===refs.length);
      if(!isSharedOk){
        errors.push({type:'topname',msg:`Duplicate top name: "${tn}" (${refs.length}x, ${outCnt} out / ${inCnt} in / ${ioCnt} inout / ${ifCnt} if)`,refs});
      }
    }
  }
  // 3. Warning connections (output→output, no-driver input→input, or interface↔signal mismatch)
  for(const c of connections){
    if(c.warn){
      const si=instances[c.srcInst],di=instances[c.dstInst];
      const sp=si?.getPort(c.srcPort),dp=di?.getPort(c.dstPort);
      if(sp&&dp&&((sp.direction==='interface')!==(dp.direction==='interface'))){
        errors.push({type:'conn',msg:`Interface/signal mismatch: ${si?.instanceName||'?'}.${c.srcPort} (${sp.direction}) ↔ ${di?.instanceName||'?'}.${c.dstPort} (${dp.direction})`,conn:c});
      }else{
        errors.push({type:'conn',msg:`Bad connection: ${c.srcPort}→${c.dstPort} (${si?.instanceName||'?'}→${di?.instanceName||'?'})`,conn:c});
      }
    }
  }
  // 3.2 [v3 #5] Interface connection check: align with matcher.js (interface inst <-> regular module requires same modport; regular <-> regular forbids same modport)
  for(const c of connections){
    const si=instances[c.srcInst],di=instances[c.dstInst];
    const sp=si?.getPort(c.srcPort),dp=di?.getPort(c.dstPort);
    if(!sp||!dp||sp.direction!=='interface'||dp.direction!=='interface')continue;
    const st=sp.ifType||'',dt=dp.ifType||'';
    const sm=sp.ifModport||'',dm=dp.ifModport||'';
    const isSrcIf=!!parser.modules[si.moduleKey]?.isInterface;
    const isDstIf=!!parser.modules[di.moduleKey]?.isInterface;
    if(st&&dt&&st!==dt){
      errors.push({type:'conn',msg:`Interface type mismatch: ${si?.instanceName||'?'}.${c.srcPort} (${st}.${sm}) ↔ ${di?.instanceName||'?'}.${c.dstPort} (${dt}.${dm})`,conn:c});
    }else if((isSrcIf!==isDstIf)&&sm&&dm&&sm!==dm){
      errors.push({type:'conn',msg:`Interface modport mismatch: ${si?.instanceName||'?'}.${c.srcPort} (${sm}) ↔ ${di?.instanceName||'?'}.${c.dstPort} (${dm})`,conn:c});
    }else if(!isSrcIf&&!isDstIf&&sm&&dm&&sm===dm){
      errors.push({type:'conn',msg:`Interface same modport: both ${sm} (${si?.instanceName||'?'}.${c.srcPort} ↔ ${di?.instanceName||'?'}.${c.dstPort})`,conn:c});
    }
  }
  // 3.3 [mica_wrap 1.2] Interface direct-connect check: allow regular <-> regular when interface has no non-interface ports
  for(const c of connections){
    const si=instances[c.srcInst],di=instances[c.dstInst];
    const sp=si?.getPort(c.srcPort),dp=di?.getPort(c.dstPort);
    if(!sp||!dp||sp.direction!=='interface'||dp.direction!=='interface')continue;
    const isSrcIf=!!parser.modules[si.moduleKey]?.isInterface;
    const isDstIf=!!parser.modules[di.moduleKey]?.isInterface;
    if(!isSrcIf&&!isDstIf){
      const ifType=sp.ifType||dp.ifType||'';
      const ifDef=ifType?Object.values(parser.modules||{}).find(m=>m.isInterface&&m.name===ifType):null;
      const nonIfPorts=(ifDef?.ports||[]).filter(p=>p.direction!=='interface');
      if(nonIfPorts.length>0){
        const pList=nonIfPorts.map(p=>p.name).join(', ');
        errors.push({type:'conn',msg:`Interface "${ifType}" has port(s) (${pList}) and cannot be implicitly instantiated; place an explicit interface instance card (${si.instanceName}.${c.srcPort} ↔ ${di.instanceName}.${c.dstPort})`,conn:c});
      }
    }else if(isSrcIf&&isDstIf){
      errors.push({type:'conn',msg:`Interface-to-interface on two interface instances: ${si.instanceName}.${c.srcPort} ↔ ${di.instanceName}.${c.dstPort}`,conn:c});
    }
  }
  function _dimRangesOverlap(rA,rB){
    if(!rA||!rB||!rA.valid||!rB.valid)return true;
    const dA=rA.dimRanges||[],dB=rB.dimRanges||[];
    const n=Math.min(dA.length,dB.length);
    if(n===0)return true;
    for(let k=0;k<n;k++){
      if(Math.max(dA[k].lo,dB[k].lo)>Math.min(dA[k].hi,dB[k].hi))return false;
    }
    return true;
  }
  // [v3.7.1 P1-6] Scoped read-only evalParamsMap for collectErrors()
  const _epMap=new Map();
  const _epOf=instObj=>{
    if(!instObj)return {};
    let ep=_epMap.get(instObj.id);
    if(!ep){ep=instObj.getEvalParams();_epMap.set(instObj.id,ep);}
    return ep;
  };
  // Shared inputs must agree on unpacked shape as well as total bits.
  for(const [tn,refs] of Object.entries(topNames)){
    if(refs.length<2)continue;
    const inCnt=refs.filter(r=>r.dir==='input').length;
    const ioCnt=refs.filter(r=>r.dir==='inout').length;
    if(inCnt!==refs.length&&ioCnt!==refs.length)continue;
    const widths=new Set();
    let shape=null,shapeMismatch=false;
    for(const r of refs){
      const instObj=instances[r.instId];
      const pObj=instObj?.getPort(r.portName);
      if(!pObj)continue;
      const ep=_epOf(instObj);
      let b=null;
      let dims=(pObj.dimensions||[]).map(d=>_dimBits(d,ep));
      if(r.slice){
        const pm=_parseMultiSlice(pObj,r.slice,ep);
        if(!pm?.valid||pm.outOfBounds||pm.wrongDirection||!pm.remUnpacked)continue;
        b=pm.totalBits;
        dims=pm.remUnpacked.map(d=>d.bits);
      }else{
        const pw=portWidthBits(pObj,ep);
        if(pw!=null)b=pw;
      }
      if(b!=null)widths.add(b);
      if(!shape)shape=dims;
      else if(shape.length!==dims.length||shape.some((v,i)=>v!=null&&dims[i]!=null&&dims[i]!==v))shapeMismatch=true;
    }
    if(shapeMismatch){
      errors.push({type:'width',msg:'Shared top port "'+tn+'" has incompatible unpacked dimensions',refs});
    }else if(widths.size>1){
      errors.push({type:'width',msg:`Shared top port "${tn}" width mismatch across ${refs.length} pins (${[...widths].sort((a,b)=>a-b).map(w=>w+'b').join(' vs ')})`,refs});
    }
  }
  const dstMap={};
  // A reverse-drawn input alias consumes a net and must not count as a second driver.
  const driverEdges=typeof _exportEdges==='function'?_exportEdges():connections;
  for(const c of driverEdges){
    if(c._unresolvedTap)errors.push({type:'width',msg:'Cannot resolve cascaded slice on '+instances[c.srcInst].instanceName+'.'+c.srcPort,conn:c});
    const key=c.dstInst+'::'+c.dstPort;
    if(!dstMap[key])dstMap[key]=[];
    dstMap[key].push(c);
  }
  // [v3.1 2.4 + v3.6 P1-19] Include ports with constSlices or input sliceTopTies even when wire count < 2
  for(const [iid,inst] of Object.entries(instances)){
    for(const [pn,list] of Object.entries(inst._constSlices||{})){
      if(Array.isArray(list)&&list.length>0){
        const key=iid+'::'+pn;
        if(!dstMap[key])dstMap[key]=[];
      }
    }
    for(const [pn,list] of Object.entries(inst._sliceTopTies||{})){
      if(Array.isArray(list)&&list.length>0&&inst.getPort(pn)?.direction==='input'){
        const key=iid+'::'+pn;
        if(!dstMap[key])dstMap[key]=[];
      }
    }
  }
  for(const [key,conns] of Object.entries(dstMap)){
    const [dstId,dp]=key.split('::');
    const di=instances[dstId];
    const dpPort=di?.getPort(dp);
    const constSlices=(di?._constSlices?.[dp]||[]).filter(cs=>cs&&cs.slice);
    const sliceTopDrvs=dpPort?.direction==='input'?(di?._sliceTopTies?.[dp]||[]).filter(st=>st&&st.slice&&st.topName):[];
    const fullTie=dpPort?.direction==='input'?(di?._ties?.[dp]||''):'';
    const hasFullTie=!!fullTie;
    const totalDrivers=conns.length+constSlices.length+sliceTopDrvs.length+(hasFullTie?1:0);
    if(totalDrivers<2)continue;
    if(dpPort?.direction==='inout'||dpPort?.direction==='interface')continue;
    // [D9 + mica5 P1 #14 + v3.1 2.4] Multi-dimensional slice overlap check (wires + constSlices + sliceTopTies)
    if(!hasFullTie&&conns.every(c=>c.dstSlice)){
      const dpParams=_epOf(di);
      const parsed=[
        ...conns.map(c=>_parseMultiSlice(dpPort,c.dstSlice,dpParams)),
        ...constSlices.map(cs=>_parseMultiSlice(dpPort,cs.slice,dpParams)),
        ...sliceTopDrvs.map(st=>_parseMultiSlice(dpPort,st.slice,dpParams)),
      ];
      let hasOverlap=false;
      for(let i=0;i<parsed.length&&!hasOverlap;i++){
        for(let j=i+1;j<parsed.length;j++){
          if(_dimRangesOverlap(parsed[i],parsed[j])){
            hasOverlap=true;break;
          }
        }
      }
      if(!hasOverlap)continue;
    }
    const srcs=[
      ...conns.map(c=>{const si=instances[c.srcInst];return (si?.instanceName||'?')+'.'+c.srcPort+(c.dstSlice?`→${c.dstSlice}`:'');}),
      ...constSlices.map(cs=>`${cs.value||'const'}→${cs.slice}`),
      ...sliceTopDrvs.map(st=>`top:${st.topName}→${st.slice}`),
      ...(hasFullTie?[`tie:${fullTie}`]:[]),
    ].join(', ');
    errors.push({type:'multidrv',msg:`Multi-driver: ${di?.instanceName||'?'}.${dp} ← [${srcs}]`,conn:conns[0]||null,instId:dstId,portName:dp});
  }
  // 3.5 Width/dims mismatch — [D9] slice-aware comparison
  for(const c of connections){
    const si=instances[c.srcInst],di=instances[c.dstInst];
    const sp=si?.getPort(c.srcPort),dp=di?.getPort(c.dstPort);
    if(!sp||!dp)continue;
    if(c.srcSlice||c.dstSlice){
      // [v3 #20 + mica4 A4] Multi-dimensional slice syntax, bounds, and effective bit-width check
      const spMulti=c.srcSlice?_parseMultiSlice(sp,c.srcSlice,_epOf(si)):null;
      const dpMulti=c.dstSlice?_parseMultiSlice(dp,c.dstSlice,_epOf(di)):null;
      const fullSb=portWidthBits(sp,_epOf(si)),fullDb=portWidthBits(dp,_epOf(di));
      if(c.srcSlice&&(!spMulti||!spMulti.valid)){
        errors.push({type:'width',msg:`Invalid srcSlice "${c.srcSlice}" on ${si?.instanceName||'?'}.${c.srcPort}`,conn:c});
        continue;
      }
      if(c.dstSlice&&(!dpMulti||!dpMulti.valid)){
        errors.push({type:'width',msg:`Invalid dstSlice "${c.dstSlice}" on ${di?.instanceName||'?'}.${c.dstPort}`,conn:c});
        continue;
      }
      if(spMulti?.outOfBounds){
        errors.push({type:'width',msg:`Out-of-bounds srcSlice ${c.srcSlice} on ${si?.instanceName||'?'}.${c.srcPort} (${sp.width||fullSb+'b'})`,conn:c});
        continue;
      }
      if(dpMulti?.outOfBounds){
        errors.push({type:'width',msg:`Out-of-bounds dstSlice ${c.dstSlice} on ${di?.instanceName||'?'}.${c.dstPort} (${dp.width||fullDb+'b'})`,conn:c});
        continue;
      }
      if(spMulti?.wrongDirection){
        errors.push({type:'width',msg:`Slice direction mismatch: srcSlice "${c.srcSlice}" reverses declared range ${spMulti.dimDecl} on ${si?.instanceName||'?'}.${c.srcPort}`,conn:c});
        continue;
      }
      if(dpMulti?.wrongDirection){
        errors.push({type:'width',msg:`Slice direction mismatch: dstSlice "${c.dstSlice}" reverses declared range ${dpMulti.dimDecl} on ${di?.instanceName||'?'}.${c.dstPort}`,conn:c});
        continue;
      }
      if(spMulti?.unresolvedMacro||dpMulti?.unresolvedMacro){
        const macs=[...new Set([...(spMulti?.unresolvedMacro||[]),...(dpMulti?.unresolvedMacro||[])])];
        errors.push({type:'macro-width',severity:'warning',undefinedMacros:macs,msg:`Unresolved width (external macro not loaded: ${macs.map(x=>'`'+x).join(', ')}): ${si?.instanceName||'?'}.${c.srcPort}${c.srcSlice||sp.width||''} ↔ ${di?.instanceName||'?'}.${c.dstPort}${c.dstSlice||dp.width||''} — load the macro header (.vh/.svh) or define it in Conf / +define+`,conn:c});
        continue;
      }
      // [MICA-01] Verify slice parameter symbols map cleanly into their emitting parent scope
      if(c.srcSlice){
        const dstW=_directWrapperOf(di.id);
        const srcScopeRes=_resolveSliceForScope(c.srcSlice,si,_scopeExposedSetOf(dstW?dstW.id:null),dstW?dstW.id:null,_epOf(si));
        if(!srcScopeRes.ok){
          errors.push({type:'width',msg:`Unmapped parameter(s) [${(srcScopeRes.unmapped||[]).join(', ')}] in srcSlice "${c.srcSlice}" on ${si?.instanceName||'?'}.${c.srcPort}`,conn:c});
          continue;
        }
      }
      if(c.dstSlice){
        const dstW=_directWrapperOf(di.id);
        const dstScopeRes=_resolveSliceForScope(c.dstSlice,di,_scopeExposedSetOf(dstW?dstW.id:null),dstW?dstW.id:null,_epOf(di));
        if(!dstScopeRes.ok){
          errors.push({type:'width',msg:`Unmapped parameter(s) [${(dstScopeRes.unmapped||[]).join(', ')}] in dstSlice "${c.dstSlice}" on ${di?.instanceName||'?'}.${c.dstPort}`,conn:c});
          continue;
        }
      }
      if(sp.direction==='interface'||dp.direction==='interface'){
        const sd=spMulti?.remUnpacked?.map(d=>d.bits)??(sp.dimensions||[]).map(d=>_dimBits(d,_epOf(si)));
        const dd=dpMulti?.remUnpacked?.map(d=>d.bits)??(dp.dimensions||[]).map(d=>_dimBits(d,_epOf(di)));
        if(sd.length!==dd.length)errors.push({type:'width',msg:'Interface array rank mismatch: '+c.srcPort+' ↔ '+c.dstPort,conn:c});
        else if(sd.some((n,i)=>n!=null&&dd[i]!=null&&n!==dd[i]))errors.push({type:'width',msg:'Interface array length mismatch: '+c.srcPort+' ↔ '+c.dstPort,conn:c});
        continue;
      }
      // [MICA-04] Check remaining unpacked array dimensions before comparing scalar/packed total bits
      const sUnp=spMulti?spMulti.remUnpacked:(sp.dimensions||[]).map(d=>({bits:_dimBits(d,_epOf(si)),raw:d}));
      const dUnp=dpMulti?dpMulti.remUnpacked:(dp.dimensions||[]).map(d=>({bits:_dimBits(d,_epOf(di)),raw:d}));
      if(sUnp.length!==dUnp.length){
        errors.push({type:'width',msg:`Unpacked dim mismatch: ${c.srcPort}${c.srcSlice||sp.width||''} (${sUnp.length} unpacked) ↔ ${c.dstPort}${c.dstSlice||dp.width||''} (${dUnp.length} unpacked) (${si?.instanceName||'?'}→${di?.instanceName||'?'})`,conn:c});
        continue;
      }
      let unpMismatch=false;
      for(let ui=0;ui<sUnp.length;ui++){
        if(sUnp[ui].bits!=null&&dUnp[ui].bits!=null&&sUnp[ui].bits!==dUnp[ui].bits){
          errors.push({type:'width',msg:`Unpacked dim mismatch: ${c.srcPort}${c.srcSlice||sp.width||''} ↔ ${c.dstPort}${c.dstSlice||dp.width||''} (${si?.instanceName||'?'}→${di?.instanceName||'?'})`,conn:c});
          unpMismatch=true;break;
        }
      }
      if(unpMismatch)continue;
      const sb=spMulti?spMulti.totalBits:fullSb;
      const db=dpMulti?dpMulti.totalBits:fullDb;
      if(sb!=null&&db!=null&&sb!==db){
        errors.push({type:'width',msg:`Width mismatch: ${c.srcPort}${c.srcSlice||sp.width||''} (${sb}b) ↔ ${c.dstPort}${c.dstSlice||dp.width||''} (${db}b) (${si?.instanceName||'?'}→${di?.instanceName||'?'})`,conn:c,srcBits:sb,dstBits:db});
      }else if(sb==null||db==null){
        const macs=[...new Set([
          ..._findUnexpandedMacros(sp.width,_epOf(si)),..._findUnexpandedMacros(c.srcSlice,_epOf(si)),
          ..._findUnexpandedMacros((sp.dimensions||[]).join(' '),_epOf(si)),
          ..._findUnexpandedMacros(dp.width,_epOf(di)),..._findUnexpandedMacros(c.dstSlice,_epOf(di)),
          ..._findUnexpandedMacros((dp.dimensions||[]).join(' '),_epOf(di)),
        ])];
        if(macs.length>0){
          errors.push({type:'macro-width',severity:'warning',undefinedMacros:macs,msg:`Unresolved width (external macro not loaded: ${macs.map(x=>'`'+x).join(', ')}): ${c.srcPort}${c.srcSlice||sp.width||''} ↔ ${c.dstPort}${c.dstSlice||dp.width||''} — load the macro header (.vh/.svh) or define it in Conf / +define+`,conn:c});
        }else if((c.srcSlice||sp.width||'')!==(c.dstSlice||dp.width||'')){
          errors.push({type:'width-unresolved',severity:'warning',msg:`Unresolved width: ${c.srcPort}${c.srcSlice||sp.width||''} ↔ ${c.dstPort}${c.dstSlice||dp.width||''} (${si?.instanceName||'?'}→${di?.instanceName||'?'})`,conn:c});
        }
      }
      continue;
    }
    const sw=sp.width||'',dw=dp.width||'';
    if(!sw&&!dw&&(!sp.dimensions||sp.dimensions.length===0)&&(!dp.dimensions||dp.dimensions.length===0)){
      const sb=portWidthBits(sp,_epOf(si)),db=portWidthBits(dp,_epOf(di));
      if(sb!=null&&db!=null&&sb!==db){
        errors.push({type:'width',msg:`Width mismatch: ${c.srcPort} (${sb}b) ↔ ${c.dstPort} (${db}b) (${si?.instanceName||'?'}→${di?.instanceName||'?'})`,conn:c,srcBits:sb,dstBits:db});
      }
      continue;
    }
    // [v3.7.1 micasoc2 P1-5] Compare unpacked and packed dimensions separately
    const _packedDims=port=>{
      const r=[];
      if(port.width){
        const wBrs=typeof _extractTopBrackets==='function'?_extractTopBrackets(port.width):[];
        for(const b of wBrs)r.push(b.inner.trim());
      }
      if(port.type){
        const intB=typeof _builtinTypeBits==='function'?_builtinTypeBits(port.type):null;
        if(intB&&intB>0)r.push(`${intB-1}:0`);
        if(!intB&&typeof parser!=='undefined'&&typeof parser.getStruct==='function'){
          const st=parser.getStruct(port.type);
          if(st&&typeof st.totalBits==='number'&&st.totalBits>0)r.push(`${st.totalBits-1}:0`);
        }
      }
      return r;
    };
    const sUnpacked=[...(sp.dimensions||[])],dUnpacked=[...(dp.dimensions||[])];
    const sPacked=_packedDims(sp),dPacked=_packedDims(dp);
    let mismatch='';
    if(sUnpacked.length!==dUnpacked.length){
      mismatch='unpacked_count';
    }else{
      for(let i=0;i<sUnpacked.length;i++){
        const sb=_dimBits(sUnpacked[i],_epOf(si)),db=_dimBits(dUnpacked[i],_epOf(di));
        if(sb===null||db===null){if(sUnpacked[i]!==dUnpacked[i]){mismatch='unpacked';break;}}
        else if(sb!==db){mismatch='unpacked';break;}
      }
    }
    if(!mismatch){
      const maxLen=Math.max(sPacked.length,dPacked.length);
      for(let i=0;i<maxLen;i++){
        const sa=sPacked[i],da=dPacked[i];
        if(!sa&&!da)continue;
        if(!sa){if(da){const db=_dimBits(da,_epOf(di));if(db===null)mismatch='unresolved';else if(db!==1)mismatch='extra dim';}}
        else if(!da){if(sa){const sb=_dimBits(sa,_epOf(si));if(sb===null)mismatch='unresolved';else if(sb!==1)mismatch='extra dim';}}
        else{
          const sb=_dimBits(sa,_epOf(si)),db=_dimBits(da,_epOf(di));
          if(sb===null||db===null){if(sa!==da)mismatch='unresolved';}else if(sb!==db)mismatch='width';
        }
        if(mismatch)break;
      }
    }
    if(mismatch){
      const sl=sw||'1',dl=dw||'1';
      const sd=sp.dimensions?.length?sp.dimensions.map(x=>'['+x+']').join(''):'';
      const dd=dp.dimensions?.length?dp.dimensions.map(x=>'['+x+']').join(''):'';
      const sb=portWidthBits(sp,_epOf(si)),db=portWidthBits(dp,_epOf(di));
      if(mismatch==='unresolved'||(mismatch==='unpacked'&&(sb===null||db===null))){
        const macs=[...new Set([
          ..._findUnexpandedMacros(sw,_epOf(si)),..._findUnexpandedMacros((sp.dimensions||[]).join(' '),_epOf(si)),
          ..._findUnexpandedMacros(dw,_epOf(di)),..._findUnexpandedMacros((dp.dimensions||[]).join(' '),_epOf(di)),
        ])];
        if(macs.length>0){
          errors.push({type:'macro-width',severity:'warning',undefinedMacros:macs,msg:`Unresolved width (external macro not loaded: ${macs.map(x=>'`'+x).join(', ')}): ${c.srcPort}${sl}${sd} ↔ ${c.dstPort}${dl}${dd} (${si?.instanceName||'?'}→${di?.instanceName||'?'})`,conn:c});
        }else{
          errors.push({type:'width-unresolved',severity:'warning',msg:`Unresolved width: ${c.srcPort}${sl}${sd} ↔ ${c.dstPort}${dl}${dd} (${si?.instanceName||'?'}→${di?.instanceName||'?'})`,conn:c});
        }
      }else{
        const label=(mismatch==='unpacked'||mismatch==='unpacked_count')?'Unpacked dim mismatch':(mismatch==='extra dim'?'Dim count mismatch':'Width mismatch');
        errors.push({type:'width',msg:`${label}: ${c.srcPort}${sl}${sd} ↔ ${c.dstPort}${dl}${dd} (${si?.instanceName||'?'}→${di?.instanceName||'?'})`,conn:c,srcBits:sb,dstBits:db});
      }
    }
  }
  // 3.5b [mica3 #6 + v3.6 P1-19] Validate _constSlices and _sliceTopTies syntax and bounds
  for(const [iid,inst] of Object.entries(instances)){
    const ep=_epOf(inst);
    for(const [pn,list] of Object.entries(inst._constSlices||{})){
      const port=inst.getPort(pn);
      if(!port||!Array.isArray(list))continue;
      const fullB=portWidthBits(port,ep);
      for(const cs of list){
        if(!cs||!cs.slice)continue;
        const parsed=_parseMultiSlice(port,cs.slice,ep);
        if(parsed?.unresolvedMacro){
          errors.push({type:'macro-width',severity:'warning',undefinedMacros:parsed.unresolvedMacro,msg:`Macro-dependent constSlice "${cs.slice}" on ${inst.instanceName}.${pn}`,instId:iid,portName:pn});
        }else if(!parsed||!parsed.valid){
          errors.push({type:'width',msg:`Invalid constSlice "${cs.slice}" on ${inst.instanceName}.${pn}`,instId:iid,portName:pn});
        }else if(parsed.outOfBounds){
          errors.push({type:'width',msg:`Out-of-bounds constSlice ${cs.slice} on ${inst.instanceName}.${pn} (${port.width||fullB+'b'})`,instId:iid,portName:pn});
        }else if(parsed.wrongDirection){
          errors.push({type:'width',msg:`Slice direction mismatch: constSlice "${cs.slice}" reverses declared range ${parsed.dimDecl} on ${inst.instanceName}.${pn}`,instId:iid,portName:pn});
        }else{
          const dw=_directWrapperOf(iid);
          const sc=_resolveSliceForScope(cs.slice,inst,_scopeExposedSetOf(dw?dw.id:null),dw?dw.id:null,ep);
          if(!sc.ok)errors.push({type:'width',msg:`Unmapped parameter(s) [${(sc.unmapped||[]).join(', ')}] in constSlice "${cs.slice}" on ${inst.instanceName}.${pn}`,instId:iid,portName:pn});
        }
      }
    }
    for(const [pn,list] of Object.entries(inst._sliceTopTies||{})){
      const port=inst.getPort(pn);
      if(!port||!Array.isArray(list))continue;
      const fullB=portWidthBits(port,ep);
      for(const st of list){
        if(!st||!st.slice)continue;
        const parsed=_parseMultiSlice(port,st.slice,ep);
        if(parsed?.unresolvedMacro){
          errors.push({type:'macro-width',severity:'warning',undefinedMacros:parsed.unresolvedMacro,msg:`Macro-dependent sliceTopTie "${st.slice}" on ${inst.instanceName}.${pn}`,instId:iid,portName:pn});
        }else if(!parsed||!parsed.valid){
          errors.push({type:'width',msg:`Invalid sliceTopTie "${st.slice}" on ${inst.instanceName}.${pn}`,instId:iid,portName:pn});
        }else if(parsed.outOfBounds){
          errors.push({type:'width',msg:`Out-of-bounds sliceTopTie ${st.slice} on ${inst.instanceName}.${pn} (${port.width||fullB+'b'})`,instId:iid,portName:pn});
        }else if(parsed.wrongDirection){
          errors.push({type:'width',msg:`Slice direction mismatch: sliceTopTie "${st.slice}" reverses declared range ${parsed.dimDecl} on ${inst.instanceName}.${pn}`,instId:iid,portName:pn});
        }else{
          const dw=_directWrapperOf(iid);
          const sc=_resolveSliceForScope(st.slice,inst,_scopeExposedSetOf(dw?dw.id:null),dw?dw.id:null,ep);
          if(!sc.ok)errors.push({type:'width',msg:`Unmapped parameter(s) [${(sc.unmapped||[]).join(', ')}] in sliceTopTie "${st.slice}" on ${inst.instanceName}.${pn}`,instId:iid,portName:pn});
        }
      }
    }
  }
  // 3.7 [D10] Polarity mismatch warning (when !c.invert)
  if(typeof ensurePortMeta==='function'){
    for(const c of connections){
      if(c.invert)continue;
      const si=instances[c.srcInst],di=instances[c.dstInst];
      const sp=si?.getPort(c.srcPort),dp=di?.getPort(c.dstPort);
      if(!sp||!dp||sp.direction==='interface'||dp.direction==='interface')continue;
      const sm=sp._meta||ensurePortMeta(sp,_epOf(si)),dm=dp._meta||ensurePortMeta(dp,_epOf(di));
      if(!sm.isDiffPair&&!dm.isDiffPair&&sm.activeLow!==dm.activeLow&&(sm.infraKind==='rst'||dm.infraKind==='rst')){
        errors.push({type:'polarity',severity:'warning',msg:`Polarity mismatch: ${si.instanceName}.${c.srcPort} (${sm.activeLow?'low':'high'}) → ${di.instanceName}.${c.dstPort} (${dm.activeLow?'low':'high'})`,conn:c});
      }
    }
  }
  function _dimBits(dim,params){
    if(!dim)return null;
    const rb=_rangeBits(dim,params);
    if(rb!==null)return rb;
    const sv=_resolveExpr(dim,params);
    return (sv!==null&&sv>=0)?sv:null;
  }
  // 3.6 Type mismatch (SSOT _effectiveSlicedType)
  for(const c of connections){
    const si=instances[c.srcInst],di=instances[c.dstInst];
    const sp=si?.getPort(c.srcPort),dp=di?.getPort(c.dstPort);
    if(!sp||!dp)continue;
    const st=_effectiveSlicedType(sp,c.srcSlice),dt=_effectiveSlicedType(dp,c.dstSlice);
    if(st!==dt){
      errors.push({type:'type',msg:`Type mismatch: ${c.srcPort} ${st||'wire'} ↔ ${c.dstPort} ${dt||'wire'} (${si?.instanceName||'?'}→${di?.instanceName||'?'})`,conn:c});
    }
  }
  // [v3.7.2 Phase 2.2] Pre-index connections by instId::portName for O(1) Check 4 & Check 5 lookups
  const connsByInstPort=new Map();
  for(const c of connections){
    const ks=`${c.srcInst}::${c.srcPort}`;
    let ls=connsByInstPort.get(ks);if(!ls){ls=[];connsByInstPort.set(ks,ls);}ls.push(c);
    const kd=`${c.dstInst}::${c.dstPort}`;
    if(kd!==ks){let ld=connsByInstPort.get(kd);if(!ld){ld=[];connsByInstPort.set(kd,ld);}ld.push(c);}
  }
  // 4. Interface instance connection count check ([mica4 P2-16] count non-monitor connections)
  for(const [id,inst] of Object.entries(instances)){
    const ifPorts=inst.ports.filter(p=>p.direction==='interface');
    // Dedup by name (in case of duplicate modport entries from migration)
    const seenMp=new Set();const uniqueIf=ifPorts.filter(p=>{const key=p.name;if(seenMp.has(key))return false;seenMp.add(key);return true;});
    const isIfInst=!!parser.modules[inst.moduleKey]?.isInterface;
    if(isIfInst&&ifPorts.length>0){
      let connCnt=0,nonMonCnt=0;
      for(const p of uniqueIf){
        const pConns=connsByInstPort.get(`${id}::${p.name}`)||[];
        connCnt+=pConns.length;
        if(!/monitor/i.test(p.ifModport||p.name||''))nonMonCnt+=pConns.length;
      }
      if(nonMonCnt!==2){
        const mpDetails=uniqueIf.map(p=>{
          const cnt=(connsByInstPort.get(`${id}::${p.name}`)||[]).length;
          return p.name+(cnt>0?`(${cnt})`:'');
        }).join(', ');
        errors.push({type:'if-count',severity:'warning',msg:`Interface instance has ${connCnt} connected modport connection(s) [${mpDetails}]: ${inst.instanceName} (${inst.moduleName}); 1-to-N monitor fanout is allowed`,instId:id,portName:uniqueIf[0]?.name});
      }
    }
  }
  // 5. Unconnected ports
  for(const [id,inst] of Object.entries(instances)){
    const conned=inst.getConnectedPorts();
    for(const p of inst.ports){
      if(p.direction==='interface'){
        const relIf=connsByInstPort.get(`${id}::${p.name}`)||[];
        const cnt=relIf.length;
        const isIfInst=!!parser.modules[inst.moduleKey]?.isInterface;
        const tieStr=inst._ties[p.name]||'';
        if(!isIfInst&&tieStr.startsWith('top:')){
          errors.push({type:'if-top',severity:'warning',msg:`Top-level SV interface port "${tieStr.slice(4)}" may not be supported by synthesis/LEC/DFT tools; consider unwrapping via Add User Module`,instId:id,portName:p.name});
        }
        if(!isIfInst&&cnt===0&&!tieStr)errors.push({type:'unconn-if',msg:`Unconnected interface: ${inst.instanceName}.${p.name}`,instId:id,portName:p.name});
        else if(!isIfInst&&cnt>1){
          // [mica4 A4 + mica5 P1 #14 + micanew P1 #17] Allow non-overlapping interface array slices OR 1-to-N monitor fanout on scalar interface
          const hasDims=(p.dimensions||[]).length>0;
          const allSliced=hasDims&&relIf.every(c=>c.srcInst===id?!!c.srcSlice:!!c.dstSlice);
          let hasIfOverlap=!allSliced;
          if(!hasDims){
            const nonMonPeers=relIf.filter(c=>{
              const oid=c.srcInst===id?c.dstInst:c.srcInst;
              const opn=c.srcInst===id?c.dstPort:c.srcPort;
              const op=instances[oid]?.getPort(opn);
              return !/monitor/i.test(op?.ifModport||'');
            }).length;
            if(nonMonPeers<=1)hasIfOverlap=false;
          }else if(allSliced){
            const pParams=_epOf(inst);
            const parsedIf=relIf.map(c=>_parseMultiSlice(p,c.srcInst===id?c.srcSlice:c.dstSlice,pParams));
            for(let i=0;i<parsedIf.length&&!hasIfOverlap;i++){
              for(let j=i+1;j<parsedIf.length;j++){
                if(_dimRangesOverlap(parsedIf[i],parsedIf[j])){hasIfOverlap=true;break;}
              }
            }
          }
          if(hasIfOverlap){
            errors.push({type:'multidrv',severity:'warning',msg:`Interface port with ${cnt} overlapping/unsliced connections: ${inst.instanceName}.${p.name}`,instId:id,portName:p.name});
          }
        }
        continue;
      }
      const hasConst=(inst._constSlices?.[p.name]||[]).some(cs=>cs&&cs.slice&&cs.value);
      const hasSliceTop=(inst._sliceTopTies?.[p.name]||[]).some(st=>st&&st.slice&&st.topName);
      if(!conned.has(p.name)&&!inst._ties[p.name]&&!inst._exposeTop?.[p.name]&&!hasConst&&!hasSliceTop){
        errors.push({type:p.direction==='output'?'unconn-out':'unconn-in',msg:`Unconnected ${p.direction}: ${inst.instanceName}.${p.name}`,instId:id,portName:p.name});
      }else if(p.direction==='input'&&!inst._ties[p.name]){
        // [MICA-02] Check partial multi-dim/sliced coverage on inputs without explicit _dstDefaultFill
        const rel=connsByInstPort.get(`${id}::${p.name}`)||[];
        const hasFullWire=rel.some(c=>(c.dstInst===id&&c.dstPort===p.name&&!c.dstSlice)||(c.srcInst===id&&c.srcPort===p.name&&!c.srcSlice));
        const hasExplicitFill=inst._dstDefaultFill?.[p.name]==='0'||inst._dstDefaultFill?.[p.name]==='1';
        if(!hasFullWire&&!hasExplicitFill){
          const sliceBindings=[
            ...rel.filter(c=>c.dstInst===id&&c.dstPort===p.name&&c.dstSlice).map(c=>c.dstSlice),
            ...(inst._constSlices?.[p.name]||[]).filter(cs=>cs&&cs.slice&&cs.value).map(cs=>cs.slice),
            ...(inst._sliceTopTies?.[p.name]||[]).filter(st=>st&&st.slice&&st.topName).map(st=>st.slice),
          ];
          if(sliceBindings.length>0){
            const cov=_analyzeMultiDimCoverage(p,sliceBindings,_epOf(inst));
            if(cov.resolvable&&cov.uncovered.length>0){
              const paths=cov.uncovered.slice(0,8).map(u=>u.path).join(', ')+(cov.uncovered.length>8?', ...':'');
              errors.push({type:'unconn-in',msg:`Partially unconnected input: ${inst.instanceName}.${p.name} (uncovered: ${paths})`,instId:id,portName:p.name});
            }
          }
        }
      }
    }
  }
  // 6. Wrapper instance conflicts: instance cannot belong to multiple unrelated wrappers
  const instWrappers={};
  for(const w of wrappers){for(const iid of w.instances){if(!instWrappers[iid])instWrappers[iid]=[];instWrappers[iid].push(w);}}
  for(const [iid,ws] of Object.entries(instWrappers)){
    if(ws.length<=1)continue;
    for(let i=0;i<ws.length;i++){
      for(let j=i+1;j<ws.length;j++){
        const a=ws[i],b=ws[j];
        const isParent=(p,c)=>{const seen=new Set();let cur=c;while(cur&&!seen.has(cur.id)){seen.add(cur.id);if(cur.parent===p.id)return true;cur=wrappers.find(x=>x.id===cur.parent);}return false;};
        if(!isParent(a,b)&&!isParent(b,a)){
          const inst=instances[iid];
          errors.push({type:'wrap',msg:`Instance in unrelated wrappers: ${inst?.instanceName||iid} in "${a.name}" and "${b.name}"`,instId:iid});
        }
      }
    }
  }
  // 7. [mica_wrap 2.2] Wrap JSON portSignature drift check against merged .sv module
  if(typeof _computePortSignature==='function'){
    for(const mod of Object.values(parser.modules||{})){
      if(!mod.isWrap&&mod.wrapMeta?.portSignature){
        const curSig=_computePortSignature(mod.ports||[]);
        if(curSig!==mod.wrapMeta.portSignature){
          errors.push({type:'wrap',severity:'warning',msg:`Wrap JSON out of sync with ${mod.filename} (${mod.name})`});
        }
      }
    }
  }
  // 8. [v3.6 P1-19] Missing `include warnings
  if(typeof parser!=='undefined'&&Array.isArray(parser.missingIncludes)){
    for(const inc of parser.missingIncludes){
      errors.push({type:'include',severity:'warning',msg:`Missing \`include file: "${inc}"`});
    }
  }
  // 8.5 [v3.7.2 P1-8 + rc2] Unexpanded macro summary warning (aggregated per macro name)
  {
    const byMacro=new Map();
    for(const [iid,inst] of Object.entries(instances)){
      const ep=_epOf(inst);
      for(const p of (inst.ports||[])){
        const ms=[...new Set([..._findUnexpandedMacros(p.width,ep),..._findUnexpandedMacros((p.dimensions||[]).join(' '),ep)])];
        for(const mn of ms){
          let refs=byMacro.get(mn);
          if(!refs){refs=[];byMacro.set(mn,refs);}
          refs.push({instId:iid,portName:p.name,label:`${inst.instanceName}.${p.name}`});
        }
      }
    }
    for(const [mName,refs] of byMacro.entries()){
      const preview=refs.slice(0,5).map(r=>r.label).join(', ');
      const more=refs.length>5?` + ${refs.length-5} more`:'';
      errors.push({type:'macro',severity:'warning',undefinedMacros:[mName],msg:`External macro "\`${mName}" is not loaded (referenced by ${preview}${more}) — load its .vh/.svh header or define in Conf → Defines / +define+`,refs});
    }
  }
  // 9. [v3.7 P0-01] Parser skipped-declaration warnings
  if(typeof parser!=='undefined'&&Array.isArray(parser.parseWarnings)){
    for(const pw of parser.parseWarnings){
      errors.push({type:'parse',severity:'warning',msg:pw.msg||`Parse warning in ${pw.file||'RTL'}`});
    }
  }
  return errors;
}
function scanErrors(){
  const errors=collectErrors();
  if(typeof window!=='undefined')window._scanErrorList=errors;
  if(typeof document==='undefined')return errors;
  const errTab=document.querySelector?.('#bottom-tabs .btab[data-tab="errors"]');
  if(errTab){
    const blockUnconn=typeof confUnconnInput!=='undefined'&&confUnconnInput==='block';
    const blockCnt=errors.filter(e=>e&&e.severity!=='warning'&&e.type!=='unconn-out'&&(e.type==='unconn-if'||blockUnconn||e.type!=='unconn-in')).length;
    errTab.textContent=blockCnt>0?`🛑 Errors (${blockCnt})`:'🛑 Errors';
  }
  if(typeof window!=='undefined')window._scanErrOverflow={};
  const el=document.getElementById('bottom-errors');
  if(!el)return errors;
  if(errors.length===0){el.innerHTML='<span class="no-content">✅ No errors detected.</span>';return errors;}
  const groups=[
    {type:'name',icon:'🏷',label:'Duplicate Names'},
    {type:'module',icon:'📦',label:'Module Name Conflicts'},
    {type:'topname',icon:'🔝',label:'Top Name Conflicts'},
    {type:'conn',icon:'⚠',label:'Bad Connections'},
    {type:'if-count',icon:'⚠',label:'Interface Warnings'},
    {type:'if-top',icon:'⚠',label:'Top-Level Interface Warnings'},
    {type:'multidrv',icon:'⛔',label:'Multi-Driver'},
    {type:'width',icon:'📏',label:'Width Mismatch'},
    {type:'macro-width',icon:'📏',label:'Macro Width Warnings'},
    {type:'width-unresolved',icon:'❓',label:'Unresolved Widths'},
    {type:'polarity',icon:'⚡',label:'Polarity Warnings'},
    {type:'type',icon:'🔤',label:'Type Mismatch'},
    {type:'unconn-out',icon:'🔼',label:'Unconnected Outputs'},
    {type:'unconn-in',icon:'🔽',label:'Unconnected Inputs'},
    {type:'unconn-if',icon:'🔌',label:'Unconnected Interfaces'},
    {type:'include',icon:'📄',label:'Missing Includes'},
    {type:'macro',icon:'🔖',label:'Unexpanded Macros'},
    {type:'parse',icon:'⚠',label:'Parser Warnings'},
    {type:'wrap',icon:'📦',label:'Wrapper Conflicts'}
  ];
  errors.forEach((e,i)=>{e._scanIdx=i;});
  let h='';
  let total=0;
  const _SCAN_CAP=100;
  for(const g of groups){
    const items=errors.filter(e=>e.type===g.type);
    if(items.length===0)continue;
    total+=items.length;
    const gid='errgrp_'+g.type;
    h+=`<div style="border-bottom:1px solid var(--border);padding:4px 0;cursor:pointer" onclick="document.getElementById(\'${gid}\').style.display=document.getElementById(\'${gid}\').style.display===\'none\'?\'block\':\'none\'">
      ${g.icon} ${g.label} (${items.length})</div>
      <div id="${gid}" style="display:block">`;
    const roMode=typeof isReadOnlyView==='function'&&isReadOnlyView();
    const renderItem=e=>{
      const idx=e._scanIdx;
      let fixBtns='';
      if(!roMode&&e.type==='polarity'&&e.conn){
        fixBtns=` <button class="mica-btn sm" style="margin-left:4px" onclick="event.stopPropagation();_quickFixInvert('${e.conn.id}')">⚡ Invert (~)</button>`;
      }else if(!roMode&&e.type==='width'&&e.conn){
        const spObj=instances[e.conn.srcInst]?.getPort(e.conn.srcPort);
        const dpObj=instances[e.conn.dstInst]?.getPort(e.conn.dstPort);
        if(spObj?.direction!=='interface'&&dpObj?.direction!=='interface'){
          if(e.srcBits>e.dstBits&&e.dstBits>0&&!e.conn.srcSlice&&!spObj?.dimensions?.length&&!_hasMultiBitElement(spObj)&&_extractTopBrackets(spObj?.width).length<=1){
            const sl=_formatLowSlice(spObj,e.dstBits,instances[e.conn.srcInst].getEvalParams());
            if(sl)fixBtns+=` <button class="mica-btn sm" style="margin-left:4px" onclick="event.stopPropagation();_quickFixSlice('${e.conn.id}','${sl}')">✂️ Slice ${sl}</button>`;
          }else if(e.srcBits<e.dstBits&&!e.conn.dstSlice&&typeof _suggestNextDstSlice==='function'){
            const nextSl=_suggestNextDstSlice(e.conn);
            if(nextSl)fixBtns+=` <button class="mica-btn sm" style="margin-left:4px" onclick="event.stopPropagation();_quickFixDstSlice('${e.conn.id}','${nextSl}')">✂️ Dst Slice ${nextSl}</button>`;
          }
          fixBtns+=` <button class="mica-btn sm" style="margin-left:4px" onclick="event.stopPropagation();_quickFixSplice('${e.conn.id}')">🎨 Splice Adapter</button>`;
        }
      }
      return `<div style="padding:2px 0 2px 16px;font-size:10px;cursor:pointer;color:${e.severity==='warning'?'var(--warning)':''}" onclick="event.stopPropagation();_focusScanError(${idx})" title="Click to focus">
        ${escHtml(e.msg)}${fixBtns}</div>`;
    };
    const shown=items.length>_SCAN_CAP?items.slice(0,_SCAN_CAP):items;
    for(const e of shown)h+=renderItem(e);
    if(items.length>_SCAN_CAP){
      const moreId=gid+'_more';
      window._scanErrOverflow=window._scanErrOverflow||{};
      window._scanErrOverflow[moreId]=items.slice(_SCAN_CAP).map(renderItem).join('');
      h+=`<div id="${moreId}" style="padding:2px 0 4px 16px"><button class="mica-btn sm" onclick="event.stopPropagation();const d=document.getElementById('${moreId}');d.outerHTML=window._scanErrOverflow['${moreId}']||'';delete window._scanErrOverflow['${moreId}'];window._scanErrOverflow=window._scanErrOverflow;">Show all ${items.length} (+${items.length-_SCAN_CAP} more)</button></div>`;
    }
    h+='</div>';
  }
  el.innerHTML=`<div style="font-weight:600;margin-bottom:6px">${total} issue(s)</div>${h}`;
  return errors;
}
function _focusScanError(index){
  const e=window._scanErrorList?.[index];if(!e)return;
  if((e.type==='conn'||e.type==='width'||e.type==='macro-width'||e.type==='width-unresolved'||e.type==='type'||e.type==='polarity'||e.type==='topname')&&e.conn){
    selectConnection(e.conn.id,false);
  }else if(e.type==='topname'&&e.refs?.[0]){
    const ref=e.refs[0];
    selectInstanceQuiet(ref.instId);focusSourceQuiet(ref.instId);
    flashPort(ref.instId,ref.portName,ref.slice);centerOnInstance(ref.instId);
  }else if(e.type==='name'||e.type==='module'||e.type==='wrap'){
    const ref=(e.ids||[])[0]||e.instId||'';
    if(String(ref).startsWith('wrap:')){
      selectedWrapper=wrappers.find(w=>w.id===String(ref).slice(5))||null;
      selectedId=null;selectedConnId=null;multiSelected.clear();
      document.querySelectorAll('.instance').forEach(d=>d.classList.remove('selected','multi-selected'));
      document.querySelectorAll('.port-flash').forEach(el=>el.classList.remove('port-flash'));
      if(typeof liftSelectedInstance==='function')liftSelectedInstance(null);
      renderWrappers();centerOnWrapper(selectedWrapper);renderAllConnectionsRaf();updateProps();
    }else{
      const id=String(ref).replace(/^inst:/,'');
      if(instances[id]){selectInstanceQuiet(id);focusSourceQuiet(id);centerOnInstance(id);}
    }
  }else if(e.instId&&instances[e.instId]){
    selectInstanceQuiet(e.instId);focusSourceQuiet(e.instId);
    if(e.portName)flashPort(e.instId,e.portName);
    centerOnInstance(e.instId);
  }else if(e.refs?.[0]&&instances[e.refs[0].instId]){
    const ref=e.refs[0];
    selectInstanceQuiet(ref.instId);focusSourceQuiet(ref.instId);
    if(ref.portName)flashPort(ref.instId,ref.portName,ref.slice);
    centerOnInstance(ref.instId);
  }
  document.getElementById('bottom-source').style.display='none';
  document.getElementById('bottom-output').style.display='none';
  document.getElementById('bottom-log').style.display='none';
  if(document.getElementById('bottom-outline'))document.getElementById('bottom-outline').style.display='none';
  if(document.getElementById('bottom-topports'))document.getElementById('bottom-topports').style.display='none';
  document.getElementById('bottom-errors').style.display='block';
  showBottomPanel();
}
function showBottomPanel(){
  document.getElementById('bottom-panel').style.display='flex';bottomVisible=true;
}
// Bottom panel resizer
let bottomResizing=false, bottomStartY=0, bottomStartH=0;
if(typeof document!=='undefined'){
document.getElementById('bottom-resizer')?.addEventListener('mousedown',e=>{
  bottomResizing=true;bottomStartY=e.clientY;
  bottomStartH=document.getElementById('bottom-panel').offsetHeight;
  e.preventDefault();
});
document.addEventListener('mousemove',e=>{
  if(!bottomResizing)return;
  const nh=Math.max(60,Math.min((typeof window!=='undefined'?window.innerHeight-160:600),bottomStartH+(bottomStartY-e.clientY)));
  document.getElementById('bottom-panel').style.height=nh+'px';
});
document.addEventListener('mouseup',()=>{bottomResizing=false;});
}
