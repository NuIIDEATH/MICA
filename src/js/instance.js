// ============================================================
// INSTANCE CLASS
// ============================================================
class Instance{
  constructor(modDef,x,y,{skipInitMeta=false}={}){
    this.id='inst_'+ (nextId++);
    this.moduleKey=modDef.key; this.moduleName=modDef.name;
    this.instanceName=this._autoName(modDef.name);
    if(modDef.userContent!==undefined)this._userContent=modDef.userContent;
    this.params={};
    this._paramOverrides={};
    for(const p of modDef.params)if(!p.isLocal)this.params[p.name]=p.default||p.value||'';
    this.layoutStyle=modDef.layoutStyle||'grouped';
    this.ports=modDef.ports.map((p,idx)=>{
      const copy={...p,dimensions:[...(p.dimensions||[])],cooccurInsts:[...(p.cooccurInsts||[])]};
      delete copy._meta; delete copy._diffPair;
      if(copy.declIndex==null)copy.declIndex=idx;
      return copy;
    });
    // Assign source-format group IDs before invalidateMeta ([v3 #16])
    if(modDef.sourceGroups&&modDef.sourceGroups.length>0){
      for(let gi=0;gi<modDef.sourceGroups.length;gi++){
        for(const nm of modDef.sourceGroups[gi]){
          const p=this.ports.find(port=>port.name===nm);
          if(p)p._srcGroupId=gi;
        }
      }
    }
    this.portGroups=[]; this._portOverrides=Object.create(null);
    if(!skipInitMeta)this.invalidateMeta();
    // For interface modules, add modports as interface ports
    if(modDef.isInterface&&modDef.modports){
      const existing=new Set(this.ports.map(p=>p.name));
      for(const [mpName,sigs] of Object.entries(modDef.modports)){
        if(existing.has(mpName))continue;
        this.ports.push({name:mpName,direction:'interface',width:'',dimensions:[],isClk:false,isRst:false,ifType:modDef.name,ifModport:mpName,ifSigs:sigs});
      }
    }
    this.clocks=this.ports.filter(p=>p.isClk).map(p=>p.name);
    this.resets=this.ports.filter(p=>p.isRst).map(p=>p.name);
    this.ungroupedPorts=this.ports.map(p=>p.name); this.x=Number.isFinite(x)?x:100;this.y=Number.isFinite(y)?y:100;
    this._ties=Object.create(null);this._tiesKind=Object.create(null);
    this._exposeTop=Object.create(null);this._dstDefaultFill=Object.create(null);
    this._constSlices=Object.create(null);this._sliceTopTies=Object.create(null);
    this._clkCollapsed=false; this._rstCollapsed=false;
    const LINE_HUES=[25,35,45,55,30,40,50,28,38,48,58,32,42,52,36,46,56];
    this.hue=LINE_HUES[instHueCounter%LINE_HUES.length];
    instHueCounter++;
  }
  _autoName(name){
    const clean=String(name||'inst').toLowerCase().replace(/[^a-z0-9_]/g,'_');
    const base=clean.startsWith('u_')?clean:('u_'+clean);
    const used=new Set(Object.values(instances||{}).map(i=>i.instanceName));
    if(typeof wrappers!=='undefined'&&Array.isArray(wrappers))for(const w of wrappers)if(w?.instanceName)used.add(w.instanceName);
    if(!used.has(base))return base;
    let n=1;while(used.has(base+'_'+n))n++;
    return base+'_'+n;
  }
  rename(n){this.instanceName=n}
  // [D8 + v3.7 P2-03] Unified derived-cache invalidation entry point (honors _portOverrides)
  invalidateMeta(){
    delete this._evalCache;
    delete this._portMap;
    // Restoring JSON reintroduces Object.prototype. SV ports may be named constructor or toString.
    for(const key of ['_ties','_tiesKind','_exposeTop','_dstDefaultFill','_constSlices','_sliceTopTies','_portOverrides']){
      if(this[key]&&Object.getPrototypeOf(this[key])!==null)this[key]=Object.assign(Object.create(null),this[key]);
    }
    const ep=this.getEvalParams();
    if(typeof annotateDiffPairs==='function')annotateDiffPairs(this.ports,ep,this._portOverrides||null);
    for(const p of this.ports){
      delete p._meta;
      const ov=this._portOverrides?.[p.name]||null;
      const meta=typeof ensurePortMeta==='function'?ensurePortMeta(p,ep,true,ov):null;
      p.isClk=meta?meta.infraKind==='clk':grouper._isClock(p.name);
      p.isRst=meta?meta.infraKind==='rst':grouper._isReset(p.name);
    }
    // [v3.6 1.1] Recalculate virtual slot group slices & count when parameters change
    if(Array.isArray(this.portGroups)&&this.portGroups.some(g=>g.slotMeta)&&typeof grouper!=='undefined'&&typeof grouper.splitGroupIntoSlots==='function'){
      const byParent=new Map();
      for(const g of this.portGroups){
        if(!g.slotMeta?.parentGroup)continue;
        const pk=g.slotMeta.parentGroup;
        if(!byParent.has(pk))byParent.set(pk,[]);
        byParent.get(pk).push(g);
      }
      if(byParent.size>0){
        const nextGroups=[];
        const handledParents=new Set();
        for(const g of this.portGroups){
          const pk=g.slotMeta?.parentGroup;
          if(!pk){nextGroups.push(g);continue;}
          if(handledParents.has(pk))continue;
          handledParents.add(pk);
          const list=byParent.get(pk);
          const rep=list[0];
          const sm=rep.slotMeta;
          let targetN=sm.slotCount;
          if(sm.slotCountParam&&ep[sm.slotCountParam]!==undefined){
            const ev=typeof _resolveExpr==='function'?_resolveExpr(String(ep[sm.slotCountParam]),ep):parseInt(ep[sm.slotCountParam],10);
            if(Number.isInteger(ev)&&ev>=1)targetN=ev;
          }
          // [v3.6 P1-12] When slotCountParam shrinks to 1, merge virtual slots back into original unsplit group
          const rebuilt=targetN>=2?grouper.splitGroupIntoSlots(rep,this.ports,ep,{
            slotCount:targetN,slotCountParam:sm.slotCountParam,order:sm.order,
            origin:rep.origin,locked:rep.locked,
          }):null;
          // A width or port change can invalidate every slot. Do not retain stale bit ranges.
          if(!rebuilt?.slotGroups.length){
            nextGroups.push({
              name:pk,
              role:rep.role||null,
              protocol:rep.protocol||null,
              family:rep.family||null,
              origin:rep.origin||'auto',
              locked:!!rep.locked,
              residualKey:rep.residualKey||'',
              sigMap:{...(rep.sigMap||{})},
              portNames:[...(rep.portNames||[])],
            });
            continue;
          }
          for(let idx=0;idx<rebuilt.slotGroups.length;idx++){
            if(list[idx]&&list[idx]._collapsed!==undefined)rebuilt.slotGroups[idx]._collapsed=list[idx]._collapsed;
          }
          nextGroups.push(...rebuilt.slotGroups);
          for(const pn of rebuilt.leftover||[]){
            if(!this.ungroupedPorts.includes(pn))this.ungroupedPorts.push(pn);
          }
        }
        this.portGroups=nextGroups;
      }
    }
  }
  autoGroup(){
    const g=grouper.groupPorts(this.ports,{evalParams:this.getEvalParams(),layoutStyle:this.layoutStyle,portOverrides:this._portOverrides});
    this.portGroups=g.groups.map(x=>({name:x.name,role:x.role,protocol:x.protocol,family:x.family||null,origin:x.origin||'auto',locked:!!x.locked,residualKey:x.residualKey||'',sigMap:x.sigMap||{},infraKind:x.infraKind||null,portNames:x.portNames,...(x.isParitySideband?{isParitySideband:true}:{}),...(x.slotMeta?{slotMeta:x.slotMeta}:{})})).filter(group=>group.portNames.length>=2);
    this.clocks=g.clocks.map(p=>p.name); this.resets=g.resets.map(p=>p.name);
    this.ungroupedPorts=g.ungrouped.map(p=>p.name);
    this._subGroupClkRst();
  }
  _subGroupClkRst(){
    if(Array.isArray(this.clockGroups)&&this.clockGroups.some(g=>g._userCreated||g.origin==='user')){
      const validClk=new Set(this.clocks||[]);
      this.clockGroups.forEach(g=>{g.portNames=(g.portNames||[]).filter(n=>validClk.has(n));});
    }else{
      this.clockGroups=null;
      if(this.clocks.length>7){
        const clkPorts=this.clocks.map(n=>this.getPort(n)).filter(Boolean);
        const grps=grouper.heuristicGroup(clkPorts,[],[],[],{evalParams:this.getEvalParams(),layoutStyle:this.layoutStyle});
        if(grps.length>0)this.clockGroups=grps.filter(g=>g.portNames.length>=2);
      }
    }
    if(Array.isArray(this.resetGroups)&&this.resetGroups.some(g=>g._userCreated||g.origin==='user')){
      const validRst=new Set(this.resets||[]);
      this.resetGroups.forEach(g=>{g.portNames=(g.portNames||[]).filter(n=>validRst.has(n));});
    }else{
      this.resetGroups=null;
      if(this.resets.length>7){
        const rstPorts=this.resets.map(n=>this.getPort(n)).filter(Boolean);
        const grps=grouper.heuristicGroup(rstPorts,[],[],[],{evalParams:this.getEvalParams(),layoutStyle:this.layoutStyle});
        if(grps.length>0)this.resetGroups=grps.filter(g=>g.portNames.length>=2);
      }
    }
  }
  autoGroupProtocols({inherit=true}={}){
    // [v3.7.1 P2-11] Priority 1: inherit from any sibling instance with same moduleKey & port set (incl. _portOverrides);
    // Priority 2: fallback to persisted parser.modules[moduleKey]._savedGroupTemplate
    const modDef=typeof parser!=='undefined'?parser.modules[this.moduleKey]:null;
    if(inherit&&this.moduleKey){
      const myPortSig=this.ports.map(p=>p.name).sort().join('\0');
      const _applyTemplate=src=>{
        const defCol=this.ports.length>120;
        const cleanUi=g=>{const c=JSON.parse(JSON.stringify(g));c._collapsed=defCol;delete c._open;return c;};
        this.portGroups=(src.portGroups||[]).filter(g=>g.portNames.length>=2||g._userCreated||g._roleUser).map(cleanUi);
        this.clocks=[...(src.clocks||[])];
        this.resets=[...(src.resets||[])];
        this.ungroupedPorts=[...(src.ungroupedPorts||[])];
        this.clockGroups=src.clockGroups?src.clockGroups.map(cleanUi):null;
        this.resetGroups=src.resetGroups?src.resetGroups.map(cleanUi):null;
        this._portOverrides=JSON.parse(JSON.stringify(src._portOverrides||{}));
        if(defCol){
          if(this.clocks.length>0)this._clkCollapsed=true;
          if(this.resets.length>0)this._rstCollapsed=true;
        }
        this.invalidateMeta?.();
      };
      const myWidthSig=typeof _instWidthSig==='function'?_instWidthSig(this):'';
      const _hasUserEdits=inst=>(inst.portGroups||[]).some(g=>g._userCreated||g.locked||g._roleUser)||Object.keys(inst._portOverrides||{}).length>0;
      const peers=Object.values(instances||{}).filter(inst=>inst.id!==this.id&&inst.moduleKey===this.moduleKey&&inst.ports.map(p=>p.name).sort().join('\0')===myPortSig&&(!myWidthSig||typeof _instWidthSig!=='function'||_instWidthSig(inst)===myWidthSig));
      const myParamsSig=JSON.stringify(this.params||{});
      const peer=peers.find(inst=>JSON.stringify(inst.params||{})===myParamsSig)||peers.find(inst=>_hasUserEdits(inst))||peers[0];
      if(peer){
        _applyTemplate(peer);
        return;
      }
      const tmplByWidth=myWidthSig?modDef?._savedGroupTemplates?.[myWidthSig]:null;
      const tmpl=tmplByWidth||(modDef?._savedGroupTemplate&&modDef._savedGroupTemplate.portSig===myPortSig&&(!modDef._savedGroupTemplate.widthSig||modDef._savedGroupTemplate.widthSig===myWidthSig)?modDef._savedGroupTemplate:null);
      if(tmpl){
        _applyTemplate(tmpl);
        return;
      }
    }
    // [micanew P1 #11] Inherit wrapMeta.portGroups when instantiating a Wrap module
    if(modDef?.wrapMeta?.portGroups?.length>0){
      const validNames=new Set(this.ports.map(p=>p.name));
      this.portGroups=modDef.wrapMeta.portGroups
        .map(g=>({name:g.name,role:g.role||'',protocol:g.protocol||'',origin:'wrap',portNames:(g.portNames||[]).filter(n=>validNames.has(n))}))
        .filter(g=>g.portNames.length>=2);
      const inGrp=new Set(this.portGroups.flatMap(g=>g.portNames));
      this.clocks=[];this.resets=[];this.ungroupedPorts=[];
      for(const p of this.ports){
        if(inGrp.has(p.name))continue;
        if(p.direction==='interface')this.ungroupedPorts.push(p.name);
        else if(p.isClk)this.clocks.push(p.name);
        else if(p.isRst)this.resets.push(p.name);
        else this.ungroupedPorts.push(p.name);
      }
      this._subGroupClkRst();
      if(this.ports.length>120){
        for(const grp of this.portGroups)if(grp.portNames.length>0)grp._collapsed=true;
        if(this.clocks.length>0)this._clkCollapsed=true;
        if(this.resets.length>0)this._rstCollapsed=true;
        if(this.clockGroups)for(const cg of this.clockGroups)cg._collapsed=true;
        if(this.resetGroups)for(const rg of this.resetGroups)rg._collapsed=true;
      }
      return;
    }
    // Exclude interface ports from grouping
    const nonIfPorts=this.ports.filter(p=>p.direction!=='interface');
    const g=grouper.groupPortsProtocol(nonIfPorts,{evalParams:this.getEvalParams(),layoutStyle:this.layoutStyle,portOverrides:this._portOverrides});
    this.portGroups=g.groups.map(x=>({name:x.name,role:x.role,protocol:x.protocol,family:x.family||null,origin:x.origin||'auto',locked:!!x.locked,residualKey:x.residualKey||'',sigMap:x.sigMap||{},infraKind:x.infraKind||null,portNames:x.portNames,...(x.isParitySideband?{isParitySideband:true}:{}),...(x.slotMeta?{slotMeta:x.slotMeta}:{})})).filter(group=>group.portNames.length>=2);
    this.clocks=g.clocks.map(p=>p.name); this.resets=g.resets.map(p=>p.name);
    this.ungroupedPorts=g.ungrouped.map(p=>p.name);
    // Also add interface ports to ungrouped
    for(const p of this.ports)if(p.direction==='interface')this.ungroupedPorts.push(p.name);
    this._subGroupClkRst();
    // [v3.7 4.4] Mega-IP (>120 ports) default-collapse non-empty groups for smooth canvas rendering
    if(this.ports.length>120){
      for(const grp of this.portGroups)if(grp.portNames.length>0)grp._collapsed=true;
      if(this.clocks.length>0)this._clkCollapsed=true;
      if(this.resets.length>0)this._rstCollapsed=true;
      if(this.clockGroups)for(const cg of this.clockGroups)cg._collapsed=true;
      if(this.resetGroups)for(const rg of this.resetGroups)rg._collapsed=true;
    }
  }
  applyHeuristicGroups(){
    const nonIfPorts=this.ports.filter(p=>p.direction!=='interface');
    const grps=grouper.heuristicGroup(nonIfPorts, this.portGroups, this.clocks, this.resets,{evalParams:this.getEvalParams(),layoutStyle:this.layoutStyle,portOverrides:this._portOverrides});
    for(const g of grps){
      if(g.portNames.length<2)continue;
      if(this.portGroups.some(x=>x.name===g.name))continue;
      this.portGroups.push({name:g.name,role:g.role,protocol:null,family:null,origin:'auto',locked:false,residualKey:g.residualKey||'',sigMap:{},portNames:[...g.portNames],...(g.isParitySideband?{isParitySideband:true}:{})});
    }
    const grouped=new Set();
    for(const g of this.portGroups){if(g.portNames.length>=2)for(const n of g.portNames)grouped.add(n);}
    for(const c of this.clocks)grouped.add(c);for(const r of this.resets)grouped.add(r);
    this.ungroupedPorts=this.ports.filter(p=>!grouped.has(p.name)).map(p=>p.name);
    this.portGroups=this.portGroups.filter(g=>g.portNames.length>=2||g._userCreated);
  }
  getPort(name){
    if(!name)return undefined;
    if(this._portMap&&this._portMapSrc===this.ports&&this._portMapLen===this.ports.length){
      const hit=this._portMap.get(name);
      if(hit===undefined)return undefined;
      if(hit.name===name)return hit;
    }
    const m=new Map();
    for(const p of this.ports)m.set(p.name,p);
    this._portMap=m;this._portMapSrc=this.ports;this._portMapLen=this.ports.length;
    return m.get(name);
  }
  getEvalParams(){
    // [micartl #3 + mica8 #2] Keep top/wrapper defaults separate so self-ref (DATA_W=DATA_W) overrides module default
    const scopeDefaults={};
    if(typeof confTopParams!=='undefined'&&Array.isArray(confTopParams)){
      for(const tp of confTopParams)if(tp?.name&&tp.default!=null)scopeDefaults[tp.name]=String(tp.default);
    }
    if(typeof wrappers!=='undefined'&&Array.isArray(wrappers)){
      const wDepth=w=>{let d=0,cur=w,seen=new Set();while(cur&&cur.parent&&!seen.has(cur.id)){seen.add(cur.id);d++;cur=wrappers.find(x=>x.id===cur.parent);}return d;};
      const containing=wrappers.filter(w=>w.instances?.has(this.id)&&Array.isArray(w.params)).sort((a,b)=>wDepth(a)-wDepth(b));
      for(const w of containing){
        for(const wp of w.params)if(wp?.name&&wp.default!=null&&!Object.hasOwn(scopeDefaults,wp.name))scopeDefaults[wp.name]=String(wp.default);
      }
    }
    const defines=Object.fromEntries(Object.entries(parser.defines||{}).filter(([,v])=>typeof v==='string'||typeof v==='number'));
    const out=Object.assign({},defines,parser.userDefines,parser.unitParams||{});
    const mod=parser.getModule(this.moduleKey);
    const _applyImports=impList=>{
      if(!Array.isArray(impList)||!parser.packages)return;
      for(const imp of impList){
        const m=String(imp).match(/^(\w+)::(\*|\w+)$/);
        if(!m)continue;
        const pkg=parser.packages[m[1]];
        if(!pkg)continue;
        if(m[2]==='*')Object.assign(out,pkg);
        else if(Object.prototype.hasOwnProperty.call(pkg,m[2]))out[m[2]]=pkg[m[2]];
      }
    };
    // IEEE 1800 §26.3: file-level $unit imports < same-file $unit params < module-level imports < module params < instance params
    _applyImports(mod?.unitImports);
    if(mod?.filename&&parser.fileUnitParams?.[mod.filename]){
      Object.assign(out,parser.fileUnitParams[mod.filename]);
    }
    Object.assign(out,scopeDefaults);
    _applyImports(mod?.imports);
    if(!mod?.params?.length&&!Object.keys(this.params||{}).length)return out;
    const parentValues={...out};
    const defaults=new Map();
    if(mod)for(const p of mod.params){
      out[p.name]=p.default||p.value||'';
      defaults.set(p.name,out[p.name]);
    }
    for(const [k,v] of Object.entries(this.params||{})){
      const sv=String(v??'').trim();
      if(!sv)continue;
      if(this._paramOverrides?.[k]!==true&&sv===defaults.get(k))continue;
      // Evaluate parent references before child names can shadow them.
      const refs=typeof _extractParamSymbols==='function'?_extractParamSymbols(sv,[]):[];
      const resolved=refs.some(id=>defaults.has(id))&&typeof _resolveExpr==='function'
        ?_resolveExpr(sv,parentValues):null;
      if(resolved!==null)out[k]=String(resolved);
      else if(sv!==k)out[k]=sv;
      else if(Object.hasOwn(scopeDefaults,k))out[k]=scopeDefaults[k];
    }
    return out;
  }
  getConnectedPorts(){
    const s=new Set();
    for(const c of connections){if(c.srcInst===this.id)s.add(c.srcPort);if(c.dstInst===this.id)s.add(c.dstPort);}
    // Also mark ports with tie/float values as connected
    for(const [pn,tv] of Object.entries(this._ties||{})){if(tv)s.add(pn);}
    return s;
  }
  getDisplayPorts(){
    const r=[];const a=new Set();const slotSeen=new Set();
    const add=(p,sec,gn=null,gidx=null,slotSlice=null)=>{
      if(slotSlice!==null&&gn){
        const sk=gn+'::'+p.name;
        if(!slotSeen.has(sk)){r.push({...p,section:sec,groupName:gn,_gidx:gidx,_slotSlice:slotSlice});slotSeen.add(sk);a.add(p.name);}
      }else if(!a.has(p.name)){
        r.push({...p,section:sec,groupName:gn,_gidx:gidx});a.add(p.name);
      }
    };
    for(const c of this.clocks){
      const p=this.getPort(c);if(!p)continue;
      if(this.clockGroups&&this.clockGroups.some(g=>g.portNames.includes(c))){
        // Will be added via clockGroups below — skip
      }else{
        add(p,'clk');
      }
    }
    // Clock sub-groups — always show header if groups exist
    if(this.clockGroups&&this.clockGroups.length>0){
      const hasClkHeader=r.some(x=>x.section==='clk');
      if(!hasClkHeader)r.push({section:'clk',groupName:null,name:''});
      for(const g of this.clockGroups){
        for(const n of g.portNames){
          const p=this.getPort(n);if(p)add(p,'clk_grp',g.name);
        }
      }
    }
    for(const c of this.resets){
      const p=this.getPort(c);if(!p)continue;
      if(this.resetGroups&&this.resetGroups.some(g=>g.portNames.includes(c))){
        // Will be added via resetGroups below — skip
      }else{
        add(p,'rst');
      }
    }
    // Reset sub-groups — always show header if groups exist
    if(this.resetGroups&&this.resetGroups.length>0){
      const hasRstHeader=r.some(x=>x.section==='rst');
      if(!hasRstHeader)r.push({section:'rst',groupName:null,name:''});
      for(const g of this.resetGroups){
        for(const n of g.portNames){
          const p=this.getPort(n);if(p)add(p,'rst_grp',g.name);
        }
      }
    }
    for(const g of this.portGroups){
      if(g.portNames.length<2)continue;
      const gidx=this.portGroups.indexOf(g);
      const uniq=[...new Set(g.portNames)];
      // Section 5.5: protocol groups sorted by PROTOCOL_DEFS signal order via sigMap; non-protocol by declIndex
      const declOf=name=>{
        const p=this.getPort(name);
        return p&&p.declIndex!=null?p.declIndex:999999;
      };
      const sorted=g.protocol?[...uniq].sort((left,b)=>{
        const pdef=grouper.protocols[g.protocol];
        const order=s=>{
          if(!pdef)return 999;
          const sig=(g.sigMap&&g.sigMap[s])||grouper._protoSignalMatch(grouper._bareSignalName(s,''),pdef.signals);
          const idx=sig?pdef.signals.indexOf(sig):-1;
          return idx>=0?idx:999;
        };
        return order(left)-order(b)||declOf(left)-declOf(b)||left.localeCompare(b);
      }):[...uniq].sort((left,b)=>declOf(left)-declOf(b)||left.localeCompare(b));
      for(const n of sorted){
        const p=this.getPort(n);
        if(p)add(p,'group',g.name,gidx,g.slotMeta?(g.slotMeta.portSlices?.[n]||null):null);
      }
    }
    for(const p of this.ports){
      if(!a.has(p.name)&&(p.direction==='inout'||p.direction==='interface'))add(p,'inout');
    }
    for(const p of this.ports){if(!a.has(p.name)&&p.direction==='input')add(p,'input');}
    for(const p of this.ports){if(!a.has(p.name)&&p.direction==='output')add(p,'output');}
    return r;
  }
}
