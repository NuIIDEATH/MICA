// ====== parser.js ======
// ============================================================
class VerilogParser{
  constructor(){this.defines={};this.userDefines={};this.modules={};this.sourceFiles={};this.packages={}}
  setDefines(text){
    this.userDefines={};
    for(const raw of String(text||'').split(/[\n,;]+/)){
      const line=raw.trim();if(!line)continue;
      const m=line.match(/^(?:`define\s+)?(\w+)(?:\s*(?:=\s*|\s+)(.+))?$/);
      if(m)this.userDefines[m[1]]=(m[2]??'1').trim()||'1';
    }
  }
  _blankPreserve(s){return s.replace(/[^\n]/g,' ');}
  _stripCommentsPreserve(content){
    const a=content.split('');
    let quote='',escaped=false;
    for(let i=0;i<a.length;i++){
      const c=a[i],n=a[i+1];
      if(quote){
        if(escaped){escaped=false;continue;}
        if(c==='\\'){escaped=true;continue;}
        if(c===quote)quote='';
        continue;
      }
      if(c==='"'){quote=c;continue;}
      if(c==='/'&&n==='/'){
        while(i<a.length&&a[i]!=='\n')a[i++]=' ';
        i--;
      }else if(c==='/'&&n==='*'){
        a[i]=' ';a[i+1]=' ';i+=2;
        while(i<a.length&&!(a[i]==='*'&&a[i+1]==='/')){
          if(a[i]!=='\n')a[i]=' ';
          i++;
        }
        if(i<a.length){a[i]=' ';if(i+1<a.length)a[i+1]=' ';i++;}
      }
    }
    return a.join('');
  }
  _preprocess(content){
    const defs=Object.assign({},this.defines,this.userDefines);
    const out=[];
    const stack=[];
    const active=()=>stack.every(s=>s.active);
    for(const line of content.match(/[^\n]*\n|[^\n]*$/g)||[]){
      const dm=line.match(/^\s*`(ifdef|ifndef|elsif|else|endif)\b\s*(\w+)?/);
      if(dm){
        const op=dm[1];
        if(op==='ifdef'||op==='ifndef'){
          const parent=active();
          const defined=Object.prototype.hasOwnProperty.call(defs,dm[2]||'');
          const hit=op==='ifdef'?defined:!defined;
          stack.push({parent,matched:hit,active:parent&&hit});
        }else if(op==='elsif'&&stack.length){
          const top=stack[stack.length-1];
          const defined=Object.prototype.hasOwnProperty.call(defs,dm[2]||'');
          top.active=top.parent&&!top.matched&&defined;
          top.matched=top.matched||defined;
        }else if(op==='else'&&stack.length){
          const top=stack[stack.length-1];
          top.active=top.parent&&!top.matched;
          top.matched=true;
        }else if(op==='endif'&&stack.length){stack.pop();}
        out.push(this._blankPreserve(line));
      }else{
        out.push(active()?line:this._blankPreserve(line));
      }
    }
    return out.join('');
  }
  parseFile(filename,content){
    this.sourceFiles[filename]=content;
    this._parseDefines(this._stripCommentsPreserve(content));
    const prepared=this._preprocess(content);
    const pkgBefore=Object.keys(this.packages).length;
    this._parsePackages(this._stripCommentsPreserve(prepared));
    this._parseModules(filename,prepared,content);
    if(Object.keys(this.packages).length>=pkgBefore&&typeof instances!=='undefined'){
      for(const inst of Object.values(instances))inst.invalidateMeta?.();
    }
    if(typeof refreshConnectionWarnings==='function')refreshConnectionWarnings();
  }
  _parsePackages(clean){
    const pkgRe=/(?<!end)\bpackage\s+(?:automatic\s+|static\s+)?(\w+)\s*;([\s\S]*?)endpackage\b/g;
    let m;
    while((m=pkgRe.exec(clean))!==null){
      const pkgName=m[1],body=m[2];
      this.packages[pkgName]={};
      const pre=/\b(?:parameter|localparam)\b([^;]*);/g;
      let pm;
      while((pm=pre.exec(body))!==null){
        for(const p of this._parseParamList(this._splitComma(pm[1]),false)){
          if(p&&p.name)this.packages[pkgName][p.name]=p.default||p.value||'';
        }
      }
    }
  }
  _parseDefines(content){
    const lines=content.match(/[^\n]*\n|[^\n]*$/g)||[];
    const stack=[];
    const active=()=>stack.every(s=>s.active);
    const isDefined=name=>
      Object.prototype.hasOwnProperty.call(this.defines,name)||
      Object.prototype.hasOwnProperty.call(this.userDefines,name);
    for(let i=0;i<lines.length;i++){
      const raw=lines[i].replace(/\n$/,'');
      const dm=raw.match(/^\s*`(ifdef|ifndef|elsif|else|endif)\b\s*(\w+)?/);
      if(dm){
        const op=dm[1];
        if(op==='ifdef'||op==='ifndef'){
          const parent=active(),defined=isDefined(dm[2]||'');
          const hit=op==='ifdef'?defined:!defined;
          stack.push({parent,matched:hit,active:parent&&hit});
        }else if(op==='elsif'&&stack.length){
          const top=stack[stack.length-1],defined=isDefined(dm[2]||'');
          top.active=top.parent&&!top.matched&&defined;
          top.matched=top.matched||defined;
        }else if(op==='else'&&stack.length){const top=stack[stack.length-1];top.active=top.parent&&!top.matched;top.matched=true;}
        else if(op==='endif'&&stack.length)stack.pop();
        continue;
      }
      if(!active())continue;
      const m=raw.match(/^\s*`define\s+(\w+)(?:\s+(.*))?$/);
      if(!m)continue;
      let val=(m[2]||'1').replace(/\/\/.*$/,'').trim()||'1';
      while(val.endsWith('\\')&&i+1<lines.length){
        val=val.slice(0,-1).trim()+' '+lines[++i].replace(/\n$/,'').trim();
      }
      this.defines[m[1]]=val;
    }
  }
  _findBalanced(str,start,open,close){
    let d=1;
    for(let i=start+1;i<str.length;i++){
      if(str[i]===open)d++;
      else if(str[i]===close){d--;if(d===0)return i;}
    }
    return -1;
  }
  _parseModules(filename,content,originalContent=content){
    const clean=this._stripCommentsPreserve(content);
    const knownInterfaces=new Set(Object.values(this.modules).filter(m=>m.isInterface).map(m=>m.name));
    {
      const ire=/\binterface\s+(?:(?:automatic|static)\s+)?(\w+)/g;let im;
      while((im=ire.exec(clean))!==null)knownInterfaces.add(im[1]);
    }
    const modRe=/\bmodule\s+(?:(?:automatic|static)\s+)?(\w+)\s*/g;
    let m;
    while((m=modRe.exec(clean))!==null){
      const modName=m[1];
      // Skip common keywords that contain 'module'
      if(modName==='endmodule'||modName==='macromodule')continue;
      let pos=m.index+m[0].length;
      // Skip whitespace
      while(pos<clean.length&&/\s/.test(clean[pos]))pos++;
      // [mica4 A6] Extract SystemVerilog package imports between module name and parameter/port lists
      const imports=[];
      while(true){
        const rest=clean.substring(pos);
        const im=rest.match(/^import\s+([\w:.*,\s]+);/);
        if(!im)break;
        for(const item of im[1].split(',').map(s=>s.trim()).filter(Boolean)){
          if(!imports.includes(item))imports.push(item);
        }
        pos+=im[0].length;
        while(pos<clean.length&&/\s/.test(clean[pos]))pos++;
      }
      // Parse #(params)
      let paramStr='';
      if(clean[pos]==='#'){
        while(pos<clean.length&&clean[pos]!=='(')pos++;
        const end=this._findBalanced(clean,pos,'(',')');
        if(end>=0){paramStr=clean.substring(pos+1,end);pos=end+1;}
        else break;
      }
      // Skip whitespace to find (ports)
      while(pos<clean.length&&/\s/.test(clean[pos]))pos++;
      // Parse (ports)
      let portStr='';
      let portStart=pos+1;
      if(pos<clean.length&&clean[pos]==='('){
        const end=this._findBalanced(clean,pos,'(',')');
        if(end>=0){portStr=clean.substring(pos+1,end);pos=end+1;}
        else break;
      }
      // Skip ; and whitespace
      while(pos<clean.length&&(clean[pos]===';'||/\s/.test(clean[pos])))pos++;
      // Find endmodule
      const endMod=this._findEndmodule(clean,pos);
      if(endMod<0)continue;
      modRe.lastIndex=endMod+9;
      const bodyStr=clean.substring(pos,endMod);
      const key=filename+'::'+modName;
      const isOverwrite=!!this.modules[key];
      const params=this._parseParams(paramStr,bodyStr);
      let ports=this._parsePortsANSI(portStr,params,portStart,knownInterfaces);
      const bodyPorts=this._parseBodyPortDecls(bodyStr,pos,knownInterfaces);
      if(bodyPorts.length>0){
        const pm={};for(const p of ports)pm[p.name]=p;
        for(const bp of bodyPorts){
          if(pm[bp.name])Object.assign(pm[bp.name],bp);
          else ports.push(bp);
        }
      }
      // [mica4 A6] Also scan top-level body imports (outside function/task)
      {
        let maskedImp=bodyStr;
        for(const [sr,er] of [[/\bfunction\b/g,/\bendfunction\b/g],[/\btask\b/g,/\bendtask\b/g]]){
          let sm;
          while((sm=sr.exec(maskedImp))!==null){
            er.lastIndex=sm.index+sm[0].length;
            const em=er.exec(maskedImp);
            if(!em)break;
            const end=em.index+em[0].length;
            maskedImp=maskedImp.slice(0,sm.index)+this._blankPreserve(maskedImp.slice(sm.index,end))+maskedImp.slice(end);
            sr.lastIndex=end;
          }
        }
        const impRe=/^\s*import\s+([\w:.*,\s]+);/gm;
        let bim;
        while((bim=impRe.exec(maskedImp))!==null){
          for(const item of bim[1].split(',').map(s=>s.trim()).filter(Boolean)){
            if(!imports.includes(item))imports.push(item);
          }
        }
      }
      // Extract Layer 0 static features: line boundaries, layout style, and P2 body scan
      const sourceGroups=this._extractPortLayout(originalContent,ports);
      const layoutStyle=this._detectLayoutStyle(ports);
      this._scanModuleBody(bodyStr,ports);
      const prevMod=this.modules[key];
      const prevWrap=Object.values(this.modules).find(x=>x.isWrap&&x.name===modName);
      this.modules[key]={name:modName,filename,params,ports,imports,key,sourceGroups,layoutStyle,
        source:originalContent.substring(m.index,endMod+9),srcPos:m.index};
      const wrapSrc=prevWrap||(prevMod?.wrapData?prevMod:null);
      if(wrapSrc){
        this.modules[key].wrapData=wrapSrc.wrapData;
        this.modules[key].wrapMeta=wrapSrc.wrapMeta;
        this.modules[key].wrapFilename=wrapSrc.wrapFilename;
      }
      if(prevWrap){
        delete this.modules[prevWrap.key];
        if(typeof corpus!=='undefined'&&corpus&&typeof corpus.removeModule==='function')corpus.removeModule(prevWrap.key);
        if(typeof instances!=='undefined'&&instances){
          for(const inst of Object.values(instances)){
            if(inst.moduleKey===prevWrap.key)inst.moduleKey=key;
          }
        }
      }
      if(typeof corpus!=='undefined'&&corpus&&typeof corpus.updateModule==='function'){
        corpus.updateModule(key,this.modules[key]);
      }
      // If overwriting or merging a Wrap module into .sv, migrate all instances using this module ([audit P0-7])
      if((isOverwrite||prevWrap)&&typeof instances!=='undefined'&&instances){
        const newPorts=new Set(ports.map(p=>p.name));
        const newParamDefs={};
        for(const p of params)if(!p.isLocal)newParamDefs[p.name]=p.default||p.value||'';
        const oldParamDefs={};
        for(const p of (prevMod?.params||prevWrap?.params||[]))if(!p.isLocal)oldParamDefs[p.name]=p.default||p.value||'';
        for(const [id,inst] of Object.entries(instances)){
          if(inst.moduleKey!==key)continue;
          const oldPorts=new Set(inst.ports.map(p=>p.name));
          // Sync inst.params: prune removed, update unchanged defaults, add new params
          const nextParams={};
          for(const [pk,defVal] of Object.entries(newParamDefs)){
            const curVal=inst.params?.[pk];
            if(curVal===undefined||curVal===oldParamDefs[pk])nextParams[pk]=defVal;
            else nextParams[pk]=curVal;
          }
          inst.params=nextParams;
          // Migrate port groups
          inst.portGroups=inst.portGroups.filter(g=>{
            g.portNames=g.portNames.filter(n=>newPorts.has(n));
            return g.portNames.length>=2||(g.portNames.length>0&&g._userCreated);
          });
          // Migrate clocks/resets
          inst.clocks=inst.clocks.filter(n=>newPorts.has(n));
          inst.resets=inst.resets.filter(n=>newPorts.has(n));
          inst.ungroupedPorts=(inst.ungroupedPorts||[]).filter(n=>newPorts.has(n));
          inst.clockGroups=inst.clockGroups?.map(g=>({...g,portNames:g.portNames.filter(n=>newPorts.has(n))})).filter(g=>g.portNames.length>=2)||null;
          inst.resetGroups=inst.resetGroups?.map(g=>({...g,portNames:g.portNames.filter(n=>newPorts.has(n))})).filter(g=>g.portNames.length>=2)||null;
          // Migrate ties
          const newTies={};
          for(const [k,v] of Object.entries(inst._ties||{})){if(newPorts.has(k))newTies[k]=v;}
          inst._ties=newTies;
          inst._tiesKind=Object.fromEntries(Object.entries(inst._tiesKind||{}).filter(([k])=>newPorts.has(k)));
          // Migrate connections ([mica4 3.4] collect dropped connections for reload summary)
          const dropped=[];
          if(typeof connections!=='undefined'){
            for(const c of connections.filter(c=>c.srcInst===id||c.dstInst===id)){
              const srcInst=instances[c.srcInst],dstInst=instances[c.dstInst];
              const srcOk=srcInst?(c.srcInst===id?newPorts.has(c.srcPort):srcInst.ports.some(p=>p.name===c.srcPort)):false;
              const dstOk=dstInst?(c.dstInst===id?newPorts.has(c.dstPort):dstInst.ports.some(p=>p.name===c.dstPort)):false;
              if(!srcOk||!dstOk){
                dropped.push(`${srcInst?.instanceName||c.srcInst}.${c.srcPort} → ${dstInst?.instanceName||c.dstInst}.${c.dstPort}`);
                if(typeof selectedConnId!=='undefined'&&selectedConnId===c.id)selectedConnId=null;
                connections=connections.filter(x=>x.id!==c.id);
                if(c.dstSlice&&typeof _cleanupOrphanConstSlices==='function')_cleanupOrphanConstSlices(c.dstInst,c.dstPort);
              }
            }
          }
          if(dropped.length>0){
            if(typeof logMsg==='function')for(const line of dropped)logMsg('[Reload] Dropped: '+line);
            if(typeof toast==='function')toast(`Reloaded ${modName}: ${dropped.length} connection(s) dropped (see Log)`,'info',4000);
          }
          if(inst._exposeTop){
            for(const k of Object.keys(inst._exposeTop))if(!newPorts.has(k))delete inst._exposeTop[k];
          }
          if(inst._constSlices){
            for(const k of Object.keys(inst._constSlices))if(!newPorts.has(k))delete inst._constSlices[k];
          }
          if(inst._dstDefaultFill){
            for(const k of Object.keys(inst._dstDefaultFill))if(!newPorts.has(k))delete inst._dstDefaultFill[k];
          }
          // Update ports with clk/rst detection and [D8] invalidateMeta + [v3 #12] sync layoutStyle
          inst.layoutStyle=layoutStyle;
          inst.ports=ports.map(p=>({...p,dimensions:[...(p.dimensions||[])],cooccurInsts:[...(p.cooccurInsts||[])],isClk:typeof grouper!=='undefined'?grouper._isClock(p.name):false,isRst:typeof grouper!=='undefined'?grouper._isReset(p.name):false}));
          inst.invalidateMeta?.();
          for(const p of inst.ports){
            if(oldPorts.has(p.name))continue;
            if(inst.portGroups.some(g=>g.portNames.includes(p.name)))continue;
            if(p.isClk)inst.clocks.push(p.name);
            else if(p.isRst)inst.resets.push(p.name);
            else inst.ungroupedPorts.push(p.name);
          }
          inst.clocks=[...new Set(inst.clocks)];
          inst.resets=[...new Set(inst.resets)];
          const assignedPorts=new Set([
            ...inst.portGroups.flatMap(g=>g.portNames),
            ...inst.clocks,
            ...inst.resets,
          ]);
          inst.ungroupedPorts=inst.ungroupedPorts.filter(name=>!assignedPorts.has(name));
          inst.ungroupedPorts=[...new Set(inst.ungroupedPorts)];
        }
      }
    }
    // Parse interfaces
    const ifRe=/\binterface\s+(?:(?:automatic|static)\s+)?(\w+)\s*/g;
    while((m=ifRe.exec(clean))!==null){
      const ifName=m[1];
      let pos=m.index+m[0].length;
      const ifImports=[];
      while(pos<clean.length&&/\s/.test(clean[pos]))pos++;
      // Optional SV-2012 header imports before #() or ()
      while(clean.slice(pos).startsWith('import')){
        const im=clean.slice(pos).match(/^import\s+([\w:.*,\s]+?)\s*;/);
        if(!im)break;
        for(const item of im[1].split(',')){const s=item.trim();if(s)ifImports.push(s);}
        pos+=im[0].length;
        while(pos<clean.length&&/\s/.test(clean[pos]))pos++;
      }
      let paramStr='';
      if(clean[pos]==='#'){
        while(pos<clean.length&&clean[pos]!=='(')pos++;
        const end=this._findBalanced(clean,pos,'(',')');
        if(end>=0){paramStr=clean.substring(pos+1,end);pos=end+1;}
      }
      while(pos<clean.length&&/\s/.test(clean[pos]))pos++;
      let portStr='';
      let portStart=pos+1;
      if(pos<clean.length&&clean[pos]==='('){
        const end=this._findBalanced(clean,pos,'(',')');
        if(end>=0){portStr=clean.substring(pos+1,end);pos=end+1;}
      }
      while(pos<clean.length&&(clean[pos]===';'||/\s/.test(clean[pos])))pos++;
      const endIf=this._findEndinterface(clean,pos);
      if(endIf<0)continue;
      ifRe.lastIndex=endIf+13;
      const bodyStr=clean.substring(pos,endIf);
      // Extract top-level imports in interface body
      const ifImpRe=/\bimport\s+([\w:.*,\s]+?)\s*;/g;
      let iim;
      while((iim=ifImpRe.exec(bodyStr))!==null){
        for(const item of iim[1].split(',')){const s=item.trim();if(s&&!ifImports.includes(s))ifImports.push(s);}
      }
      const key=filename+'::'+ifName;
      const params=this._parseParams(paramStr,bodyStr);
      let ports=this._parsePortsANSI(portStr,params,portStart,knownInterfaces);
      const modports=this._parseModports(bodyStr);
      const bodyPorts=this._parseBodyPortDecls(bodyStr,pos,knownInterfaces);
      if(bodyPorts.length>0){const pm={};for(const p of ports)pm[p.name]=p;for(const bp of bodyPorts){if(pm[bp.name])Object.assign(pm[bp.name],bp);}}
      const ifSignals=this._parseInterfaceSignals(bodyStr);
      this.modules[key]={name:ifName,filename,params,ports,imports:ifImports,ifSignals,key,isInterface:true,modports,source:originalContent.substring(m.index,endIf+13),srcPos:m.index};
    }
  }
  _findEndmodule(str,start){
    const re=/endmodule\b/g;re.lastIndex=start;
    const m=re.exec(str);return m?m.index:-1;
  }
  _findEndinterface(str,start){
    const re=/endinterface\b/g;re.lastIndex=start;
    const m=re.exec(str);return m?m.index:-1;
  }
  _parseModports(bodyStr){
    const modports={};
    const re=/\bmodport\s+(\w+)\s*\(/g;
    let m;
    while((m=re.exec(bodyStr))!==null){
      const name=m[1];
      const openIdx=m.index+m[0].length-1;
      const closeIdx=this._findBalanced(bodyStr,openIdx,'(',')');
      if(closeIdx<0)continue;
      const inner=bodyStr.substring(openIdx+1,closeIdx);
      re.lastIndex=closeIdx+1;
      const items=this._splitComma(inner);
      const list=[];
      let curDir='inout';
      let hasUnsupported=false;
      for(const raw of items){
        const s=raw.trim();
        if(!s)continue;
        if(/^(?:clocking|import|export)\b/i.test(s)){
          hasUnsupported=true;
          continue;
        }
        const dm=s.match(/^(input|output|inout|ref)\b\s*([\s\S]*)$/i);
        let sigPart=s;
        if(dm){
          curDir=dm[1].toLowerCase()==='ref'?'inout':dm[1].toLowerCase();
          sigPart=dm[2].trim();
        }
        if(!sigPart)continue;
        const nm=sigPart.match(/^\.?(\w+)/);
        if(nm)list.push({direction:curDir,name:nm[1]});
      }
      if(hasUnsupported)list.hasUnsupported=true;
      modports[name]=list;
    }
    return modports;
  }
  _parseInterfaceSignals(bodyStr){
    const sigs=[];
    let masked=bodyStr;
    for(const [startRe,endRe] of [
      [/\bfunction\b/g,/\bendfunction\b/g],
      [/\btask\b/g,/\bendtask\b/g],
      [/\bclocking\b/g,/\bendclocking\b/g],
      [/\bgenerate\b/g,/\bendgenerate\b/g],
      [/\bproperty\b/g,/\bendproperty\b/g],
      [/\bsequence\b/g,/\bendsequence\b/g],
    ]){
      let sm;
      while((sm=startRe.exec(masked))!==null){
        endRe.lastIndex=sm.index+sm[0].length;
        const em=endRe.exec(masked);
        if(!em)break;
        const end=em.index+em[0].length;
        masked=masked.slice(0,sm.index)+this._blankPreserve(masked.slice(sm.index,end))+masked.slice(end);
        startRe.lastIndex=end;
      }
    }
    masked=masked.replace(/\bmodport\b[\s\S]*?;/g,m=>this._blankPreserve(m));
    masked=masked.replace(/\btypedef\b[\s\S]*?;/g,m=>this._blankPreserve(m));
    masked=masked.replace(/\b(?:parameter|localparam)\b[\s\S]*?;/g,m=>this._blankPreserve(m));
    masked=masked.replace(/\bimport\b[\s\S]*?;/g,m=>this._blankPreserve(m));
    masked=masked.replace(/\b(?:assign|initial|always(?:_ff|_comb|_latch)?|assert|assume|cover)\b[\s\S]*?;/g,m=>this._blankPreserve(m));
    const stmts=masked.split(';');
    const seen=new Set();
    for(const rawStmt of stmts){
      const stmt=rawStmt.trim();
      if(!stmt)continue;
      if(/^(?:input|output|inout|ref|endinterface|begin|end|if|else|for|case|default)\b/i.test(stmt))continue;
      // Match optional net-type + data-type combo: [var] [wire|tri|wand|wor] (logic|reg|bit|...|CustomType) [signed|unsigned] [packed dims] vars
      const headM=stmt.match(/^(?:var\s+)?((?:(?:wire|tri|wand|wor|supply0|supply1)\s+)?(?:(?:logic|reg|bit|byte|shortint|int|longint|integer|time|\w+(?:::\w+)?)\s+)?(?:(?:signed|unsigned)\s+)*)((?:\[[^\]]+\]\s*)*)([\s\S]+)$/);
      if(!headM)continue;
      const rawType=headM[1].trim();
      if(!rawType)continue;
      if(/^(?:module|interface|package|class|struct|enum|union|covergroup|constraint|virtual|extern|automatic|static)$/i.test(rawType))continue;
      const cleanType=rawType.replace(/\b(?:wire|reg|logic|tri|wand|wor|bit|signed|unsigned|var)\b/gi,' ').replace(/\s+/g,' ').trim();
      const brackets=[];const bre=/\[([^\]]+)\]/g;let bm;
      while((bm=bre.exec(headM[2]||''))!==null)brackets.push('['+bm[1].trim()+']');
      const width=brackets.join('');
      const varList=this._splitComma(headM[3]);
      for(const v of varList){
        const cleaned=v.replace(/=[\s\S]*$/,'').trim();
        const vm=cleaned.match(/^(\w+)(\s*(?:\[[^\]]+\]\s*)*)$/);
        if(!vm)continue;
        const name=vm[1];
        if(seen.has(name))continue;
        seen.add(name);
        const dims=[];const dre=/\[([^\]]+)\]/g;let dm;
        while((dm=dre.exec(vm[2]||''))!==null)dims.push(dm[1].trim());
        sigs.push({name,width,dimensions:dims,type:cleanType});
      }
    }
    return sigs;
  }
  getInterfaceSignal(ifMod,sigName){
    if(!ifMod)return null;
    return (ifMod.ports||[]).find(p=>p.name===sigName)||(ifMod.ifSignals||[]).find(s=>s.name===sigName)||null;
  }
  _parseParams(headerStr,bodyStr){
    const params=[];
    if(headerStr&&headerStr.trim()){
      params.push(...this._parseParamList(this._splitComma(headerStr),false));
    }
    if(bodyStr){
      let masked=bodyStr;
      for(const [sr,er] of [[/\bfunction\b/g,/\bendfunction\b/g],[/\btask\b/g,/\bendtask\b/g],[/\bgenerate\b/g,/\bendgenerate\b/g]]){
        let sm;
        while((sm=sr.exec(masked))!==null){
          er.lastIndex=sm.index+sm[0].length;
          const em=er.exec(masked);if(!em)break;
          const end=em.index+em[0].length;
          masked=masked.slice(0,sm.index)+this._blankPreserve(masked.slice(sm.index,end))+masked.slice(end);
          sr.lastIndex=end;
        }
      }
      const pRe=/\b(parameter|localparam)\b([^;]*);/g;
      let pm;
      while((pm=pRe.exec(masked))!==null){
        const isLoc=pm[1]==='localparam';
        const parsed=this._parseParamList(this._splitComma(pm[2]),isLoc);
        for(const p of parsed)if(!params.some(x=>x.name===p.name))params.push(p);
      }
    }
    return params;
  }
  _parseParamList(parts,isLocalDefault){
    const out=[];
    let context={isLocal:isLocalDefault};
    for(const raw of parts){
      const parsed=this._parseSingleParam(raw,context);
      if(!parsed)continue;
      context={isLocal:parsed.isLocal};
      out.push(parsed);
    }
    return out;
  }
  _parseSingleParam(str,context){
    const s=str.trim();if(!s)return null;
    let local=!!context?.isLocal;
    let body=s;
    const head=body.match(/^(parameter|localparam)\b\s*/);
    if(head){local=head[1]==='localparam';body=body.slice(head[0].length);}
    // [audit P1-5] Support parameter type T = logic [31:0]
    const tm=body.match(/^type\s+(\w+)\s*(?:=\s*(.+))?$/);
    if(tm){
      const val=(tm[2]||'logic').trim();
      const p={name:tm[1],default:val,value:val,isType:true};
      if(local)p.isLocal=true;
      return p;
    }
    const m=body.match(/^(?:(?:automatic|static|integer|int|longint|shortint|byte|real|realtime|signed|unsigned|logic|bit|reg|string|\w+::\w+)\s+)*(?:(?:\[[^\]]+\]\s*)*)(\w+)\s*(?:=\s*(.+))?$/);
    if(m){
      const val=(m[2]||'1').trim();
      const p={name:m[1],default:val,value:val};
      if(local)p.isLocal=true;
      return p;
    }
    return null;
  }
  _splitComma(str){
    const parts=[];let d=0,start=0;
    for(let i=0;i<str.length;i++){
      const c=str[i];
      if(c==='('||c==='['||c==='{')d++;
      else if(c===')'||c===']'||c==='}')d--;
      else if(c===','&&d===0){parts.push(str.substring(start,i));start=i+1;}
    }
    parts.push(str.substring(start));return parts.map(s=>s.trim()).filter(Boolean);
  }
  _parsePortsANSI(headerStr,params,baseIndex=0,knownInterfaces=new Set()){
    const ports=[];let lastIdx=0;
    if(!headerStr||!headerStr.trim())return ports;
    const parts=this._splitComma(headerStr);
    let ctx={direction:null,type:'',width:''};
    for(const part of parts){
      let p=part.trim();if(!p)continue;
      const srcIdx=headerStr.indexOf(p,lastIdx);if(srcIdx>=0)lastIdx=srcIdx+p.length;
      const absIdx=baseIndex+(srcIdx>=0?srcIdx:0);
      // [P1] Extract SystemVerilog/Verilog (* ... *) attributes (e.g. X_INTERFACE_INFO)
      let pragmaBus=null;
      const attrRe=/\(\*([\s\S]*?)\*\)\s*/g;
      let am;
      while((am=attrRe.exec(p))!==null){
        const parsedPragma=this._parsePragmaAttr(am[1]);
        if(parsedPragma)pragmaBus=parsedPragma;
      }
      p=p.replace(/\(\*[\s\S]*?\*\)\s*/g,'').trim();
      if(!p)continue;
      if(p.startsWith('.')||/^interface\s+/.test(p)){
        const nm=p.match(/\.(\w+)\s*\(/);
        const name=nm?nm[1]:p.replace(/^interface\s+/,'').trim().split(/\s+/).pop();
        ports.push({name,direction:'interface',width:'',dimensions:[],isClk:false,isRst:false,_srcIdx:absIdx,pragmaBus});
        continue;
      }
      const dirMatch=p.match(/^(input|output|inout|ref)\b\s*/i);
      let rest=(dirMatch?p.slice(dirMatch[0].length).trim():p).replace(/\s*=[\s\S]*$/,'').trim();
      const named=rest.match(/^([\s\S]*?)(\w+)(\s*(?:\[[^\]]+\]\s*)*)$/);
      if(!named)continue;
      const prefix=named[1].trim();
      const name=named[2];
      const dims=[];
      const dre=/\[([^\]]+)\]/g;let dm;
      while((dm=dre.exec(named[3]||''))!==null)dims.push(dm[1].trim());
      const ifM=prefix.match(/^(\w+)(?:\.(\w+))?$/);
      if(!dirMatch&&ifM&&(ifM[2]||knownInterfaces.has(ifM[1]))){
        ctx={direction:null,type:'',width:''};
        ports.push({name,direction:'interface',width:'',dimensions:dims,isClk:false,isRst:false,
          ifType:ifM[1],ifModport:ifM[2]||'',_srcIdx:absIdx,pragmaBus});
        continue;
      }
      const brackets=[];const bre=/\[([^\]]+)\]/g;let bm;
      while((bm=bre.exec(prefix))!==null)brackets.push(bm[1].trim());
      let type=prefix.replace(/\[[^\]]+\]/g,' ').replace(/\b(?:wire|reg|logic|tri|wand|wor|supply0|supply1|signed|unsigned|var)\b/gi,' ').replace(/\s+/g,' ').trim();
      if(dirMatch){
        ctx={direction:dirMatch[1].toLowerCase()==='ref'?'inout':dirMatch[1].toLowerCase(),
          type,width:brackets.length?brackets.map(b=>'['+b+']').join(''):''};
      }else if(ctx.direction){
        if(prefix){
          const hasExplicitType=/\b(?:wire|reg|logic|tri|wand|wor|supply0|supply1|signed|unsigned|var|bit|byte|int|integer|shortint|longint)\b/i.test(prefix)||!!type;
          if(hasExplicitType){
            ctx.type=type;
            ctx.width=brackets.length?brackets.map(b=>'['+b+']').join(''):'';
          }else if(brackets.length){
            ctx.width=brackets.map(b=>'['+b+']').join('');
          }
        }
      }else{
        const first=rest.match(/^(\w+)/);
        if(first)ports.push({name:first[1],direction:'inout',width:'',dimensions:[],type:'',isClk:false,isRst:false,_srcIdx:absIdx,pragmaBus});
        continue;
      }
      ports.push({name,direction:ctx.direction,width:ctx.width||'',dimensions:dims,type:ctx.type||'',
        isClk:false,isRst:false,_srcIdx:absIdx,pragmaBus});
    }
    return ports;
  }
  _parseBodyPortDecls(bodyStr,baseIndex=0,knownInterfaces=new Set()){
    const ports=[];
    let masked=bodyStr;
    for(const [startRe,endRe] of [[/\bfunction\b/g,/\bendfunction\b/g],[/\btask\b/g,/\bendtask\b/g],[/\bgenerate\b/g,/\bendgenerate\b/g]]){
      let sm;
      while((sm=startRe.exec(masked))!==null){
        endRe.lastIndex=sm.index+sm[0].length;
        const em=endRe.exec(masked);
        if(!em)break;
        const end=em.index+em[0].length;
        masked=masked.slice(0,sm.index)+this._blankPreserve(masked.slice(sm.index,end))+masked.slice(end);
        startRe.lastIndex=end;
      }
    }
    masked=masked.replace(/\bmodport\b[\s\S]*?;/g,m=>this._blankPreserve(m));
    const re=/\b(input|output|inout)\b[^;]*;/g;
    let m;
    while((m=re.exec(masked))!==null){
      const stmt=m[0].replace(/;\s*$/,'');
      const parsed=this._parsePortsANSI(stmt,{},baseIndex+m.index,knownInterfaces);
      for(const p of parsed)ports.push(p);
    }
    return ports;
  }
  getModules(){return Object.values(this.modules)}
  getModule(key){return this.modules[key]}
  _parsePragmaAttr(attrBody){
    if(!attrBody)return null;
    const m=attrBody.match(/X_INTERFACE_INFO\s*=\s*"([^"]+)"/i);
    if(!m)return null;
    const parts=m[1].trim().split(/\s+/);
    if(parts.length<3)return null;
    const vlnv=parts[0].split(':');
    const rawProto=(vlnv.length>=3?vlnv[2]:vlnv[0]).toLowerCase();
    // [v3 #12] Align pragma protocol map with exact PROTOCOL_DEFS keys
    const protoMap={
      aximm:'AXI4',axi:'AXI4',axi4:'AXI4',axi4lite:'AXI4-Lite',axilite:'AXI4-Lite',
      axis:'AXI4-Stream',axi_stream:'AXI4-Stream',
      apb:'APB4',apb4:'APB4',apb3:'APB',apb5:'APB5',
      ahblite:'AHB-Lite',ahb:'AHB',ahb5:'AHB5-Initiator',
      uart:'UART',iic:'I2C_EXT',i2c:'I2C_EXT',i2c_int:'I2C_INT',spi:'SPI',qspi:'QSPI',gpio:'GPIO',
      jtag:'JTAG',can:'CAN',rgmii:'RGMII',rmii:'RMII',mii:'MII',swd:'SWD',
    };
    const proto=protoMap[rawProto]||rawProto.toUpperCase();
    return {proto,busName:parts[1],sigName:parts[2].toLowerCase(),rawProto};
  }
  _cleanBannerLine(line){
    let s=line.trim();
    s=s.replace(/^\/\/+\s*/,'').replace(/^\/\*+\s*/,'').replace(/\*+\/$/,'').replace(/^\*+\s*/,'');
    s=s.replace(/^[\s=\-*#~+_:\/\\|]+/,'').replace(/[\s=\-*#~+_:\/\\|]+$/,'').trim();
    return s;
  }
  _extractInlineComment(line){
    if(!line)return '';
    const sl=line.indexOf('//');
    if(sl>=0)return line.slice(sl+2).trim();
    const bl=line.match(/\/\*([\s\S]*?)\*\//);
    return bl?bl[1].trim():'';
  }
  _extractPortLayout(originalContent,ports){
    if(!ports||!ports.length)return [];
    const lines=originalContent.split(/\r?\n/);
    const lineStarts=[0];
    for(let i=0;i<originalContent.length;i++){
      if(originalContent[i]==='\n')lineStarts.push(i+1);
    }
    const idxToLine=idx=>{
      let lo=0,hi=lineStarts.length-1;
      while(lo<=hi){
        const mid=(lo+hi)>>1;
        if(lineStarts[mid]<=idx)lo=mid+1;
        else hi=mid-1;
      }
      return Math.max(1,hi+1); // 1-based
    };
    // Assign declIndex and 1-based lineNo in declaration order
    for(let i=0;i<ports.length;i++){
      ports[i].declIndex=i;
      ports[i].lineNo=ports[i]._srcIdx!=null?idxToLine(ports[i]._srcIdx):i+1;
      ports[i].inlineComment=this._extractInlineComment(lines[ports[i].lineNo-1]||'');
    }
    // Check leading banner lines right before the first port (up to 4 lines back inside port list)
    let softBlockId=0,hardBlockId=0,currentBanner='';
    if(ports.length>0&&ports[0].lineNo>1){
      const firstLine=ports[0].lineNo;
      const banners=[];
      for(let ln=Math.max(0,firstLine-5);ln<firstLine-1;ln++){
        const text=lines[ln]||'';
        if(/^\s*(\/\/|\/\*|\*)/.test(text)){
          const c=this._cleanBannerLine(text);
          if(c)banners.push(c);
        }else if(!/^\s*$/.test(text)){
          banners.length=0; // reset if code appeared before comment
        }
      }
      if(banners.length)currentBanner=banners.join(' ');
    }
    ports[0].softBlockId=softBlockId;
    ports[0].hardBlockId=hardBlockId;
    ports[0].blockBanner=currentBanner;
    for(let i=1;i<ports.length;i++){
      const prev=ports[i-1],curr=ports[i];
      let hasBlank=false,hasComment=false;
      const banners=[];
      // Strictly between prev.lineNo and curr.lineNo (0-based: prev.lineNo .. curr.lineNo - 2)
      for(let ln=prev.lineNo;ln<=curr.lineNo-2;ln++){
        const text=lines[ln]||'';
        if(/^\s*$/.test(text)){
          hasBlank=true;
        }else if(/^\s*(\/\/|\/\*|\*)/.test(text)){
          hasComment=true;
          const cleaned=this._cleanBannerLine(text);
          if(cleaned)banners.push(cleaned);
        }
      }
      if(hasComment){
        hardBlockId++;
        softBlockId++;
        currentBanner=banners.join(' ');
      }else if(hasBlank){
        softBlockId++;
      }
      curr.softBlockId=softBlockId;
      curr.hardBlockId=hardBlockId;
      curr.blockBanner=currentBanner;
    }
    // Build legacy sourceGroups from softBlockId for backward compatibility
    const bySoft=new Map();
    for(const p of ports){
      if(!bySoft.has(p.softBlockId))bySoft.set(p.softBlockId,[]);
      bySoft.get(p.softBlockId).push(p.name);
    }
    return [...bySoft.values()].filter(g=>g.length>=2);
  }
  _detectLayoutStyle(ports){
    const isClkRstQuick=name=>{
      const l=name.toLowerCase();
      if(/(div|cfg|cnt|sel|en|gate|mux|mon|stat|err|ratio|delay|block|lock|burst|first|worst|interest)/.test(l))return false;
      return /(?:^|_)(?:clk|clock|tck|sclk|pclk|hclk|aclk|refclk|rst|reset|por|arst|srst|rstn|resetn|aresetn|presetn|hresetn)(?:$|_|\d)/.test(l);
    };
    const filtered=ports.filter(p=>p.direction!=='interface'&&!isClkRstQuick(p.name));
    const n=filtered.length;
    if(n>=8){
      let sortedPairs=0;
      for(let i=0;i<n-1;i++){
        if(filtered[i].name.toLowerCase()<=filtered[i+1].name.toLowerCase())sortedPairs++;
      }
      if(sortedPairs/(n-1)>0.85)return 'alpha_sorted';
    }
    const ins=filtered.filter(p=>p.direction==='input');
    const outs=filtered.filter(p=>p.direction==='output');
    if(ins.length>=3&&outs.length>=3){
      const minIn=ins[0].declIndex,maxIn=ins[ins.length-1].declIndex;
      const minOut=outs[0].declIndex,maxOut=outs[outs.length-1].declIndex;
      const overlap=Math.max(0,Math.min(maxIn,maxOut)-Math.max(minIn,minOut)+1);
      const totalSpan=Math.max(maxIn,maxOut)-Math.min(minIn,minOut)+1;
      if(totalSpan>0&&(overlap/totalSpan)<0.15)return 'dir_split';
    }
    return 'grouped';
  }
  _scanModuleBody(bodyStr,ports){
    if(!bodyStr||!ports||!ports.length)return;
    const portMap=new Map();
    for(const p of ports){
      portMap.set(p.name,p);
      p.bodyPolarity=null;
      p.cooccurInsts=[];
      p.subInstId=null;
      p.isPassthrough=false;
    }
    const cooccurSets=new Map();
    // 1. [D4] Zero-false-positive sensitivity-list reset polarity scan (no regex block-body CDC)
    const alwaysRe=/\balways(?:_ff)?\s*@\s*\(([^)]+)\)/g;
    let am;
    while((am=alwaysRe.exec(bodyStr))!==null){
      const sens=am[1];
      const edges=[];
      const edgeRe=/\b(posedge|negedge)\s+(\w+)/g;
      let em;
      while((em=edgeRe.exec(sens))!==null)edges.push({edge:em[1],sig:em[2]});
      if(edges.length===0)continue;
      for(const e of edges){
        if(!portMap.has(e.sig))continue;
        if(e.edge==='negedge'){
          portMap.get(e.sig).bodyPolarity='low';
        }else if(edges.length>=2&&/(?:rst|reset|por|arst|srst)/i.test(e.sig)){
          portMap.get(e.sig).bodyPolarity='high';
        }
      }
    }
    // 2. [D4 + v3 #12] Sub-module instantiation co-occurrence scan using _findBalanced for nested #(...)
    const kwSkip=new Set(['module','endmodule','if','else','for','while','case','casex','casez','endcase',
      'always','always_ff','always_comb','always_latch','assign','begin','end','function','endfunction',
      'task','endtask','generate','endgenerate','initial','localparam','parameter','wire','reg','logic',
      'input','output','inout','return','assert','cover','assume','property','sequence','typedef','struct',
      'enum','union','interface','modport','import','export','package','class','virtual','static','automatic']);
    const headRe=/\b([A-Za-z_]\w*)\s*(#)?/g;
    let im;
    while((im=headRe.exec(bodyStr))!==null){
      const modT=im[1];
      if(kwSkip.has(modT))continue;
      let pos=im.index+im[0].length;
      if(im[2]==='#'){
        while(pos<bodyStr.length&&/\s/.test(bodyStr[pos]))pos++;
        if(bodyStr[pos]!=='(')continue;
        const pEnd=this._findBalanced(bodyStr,pos,'(',')');
        if(pEnd<0)continue;
        pos=pEnd+1;
      }
      while(pos<bodyStr.length&&/\s/.test(bodyStr[pos]))pos++;
      // [mica3 #7] Use sticky regex instead of O(L) bodyStr.slice(pos) per identifier
      const instSticky=/([A-Za-z_]\w*)\s*\(/y;
      instSticky.lastIndex=pos;
      const instM=instSticky.exec(bodyStr);
      if(!instM)continue;
      const instN=instM[1];
      if(kwSkip.has(instN))continue;
      const openIdx=pos+instM[0].length-1;
      const closeIdx=this._findBalanced(bodyStr,openIdx,'(',')');
      if(closeIdx<0)continue;
      const connStr=bodyStr.slice(openIdx+1,closeIdx);
      if(!connStr.includes('.')){headRe.lastIndex=closeIdx+1;continue;}
      const portConnRe=/\.\w+\s*\(([^)]*)\)/g;
      let pm;
      const hitPorts=new Set();
      while((pm=portConnRe.exec(connStr))!==null){
        const ids=pm[1].match(/\b[A-Za-z_]\w*\b/g)||[];
        for(const id of ids){
          if(portMap.has(id))hitPorts.add(id);
        }
      }
      if(hitPorts.size>=2){
        for(const pn of hitPorts){
          if(!cooccurSets.has(pn))cooccurSets.set(pn,new Set());
          cooccurSets.get(pn).add(instN);
        }
      }
      headRe.lastIndex=closeIdx+1;
    }
    for(const [name,instSet] of cooccurSets.entries()){
      const arr=[...instSet];
      portMap.get(name).cooccurInsts=arr;
      if(arr.length===1)portMap.get(name).subInstId=arr[0];
    }
    // 3. Direct passthrough assign scan
    const assignRe=/\bassign\s+(\w+)\s*=\s*(\w+)\s*;/g;
    let asgn;
    while((asgn=assignRe.exec(bodyStr))!==null){
      const lhs=asgn[1],rhs=asgn[2];
      if(portMap.has(lhs)&&portMap.has(rhs)){
        portMap.get(lhs).isPassthrough=true;
        portMap.get(rhs).isPassthrough=true;
      }
    }
  }
  _buildSourceGroups(originalContent,ports){
    return this._extractPortLayout(originalContent,ports);
  }
}
