// ====== parser.js ======
// ============================================================
const _PREPROC_DIRS=new Set(['define','undef','ifdef','ifndef','elsif','else','endif','include','timescale','default_nettype','celldefine','endcelldefine','resetall','pragma','line','begin_keywords','end_keywords','unconnected_drive','nounconnected_drive']);
class VerilogParser{
  constructor(){this.unresolvedModules={};this.externalRefs=[];this.externalPackageFiles={};this.defines={};this.userDefines={};this.modules={};this.sourceFiles={};this.packages={};this.structs={};this.fileUnitParams={};this.fileUnitImports={};this.unitParams={};this._unitParamFiles={};this.fileMissingIncludes={};this.missingIncludes=[];this.parseWarnings=[];this.fileIncludes={};this._lastLineMap=null;this._curFile='';}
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
    return String(content||'').replace(
      /"(?:\\.|[^"\\])*"|\/\/[^\n]*|\/\*[\s\S]*?\*\//g,
      m=>(m[0]==='"'?m:m.replace(/[^\n]/g,' '))
    );
  }
  _lookupDef(nm){
    if(Object.prototype.hasOwnProperty.call(this.userDefines,nm))return this.userDefines[nm];
    if(Object.prototype.hasOwnProperty.call(this.defines,nm))return this.defines[nm];
    return undefined;
  }
  _hasDef(nm){
    return Object.prototype.hasOwnProperty.call(this.userDefines,nm)||Object.prototype.hasOwnProperty.call(this.defines,nm);
  }
  _findIncludeFile(incPath){
    const norm=String(incPath||'').trim().replace(/\\/g,'/');
    if(!norm)return null;
    if(Object.prototype.hasOwnProperty.call(this.sourceFiles,norm))return {key:norm,content:this.sourceFiles[norm]};
    const base=norm.split('/').pop();
    let suffixHit=null,baseHit=null;
    for(const [k,v] of Object.entries(this.sourceFiles||{})){
      const nk=k.replace(/\\/g,'/');
      if(nk===norm)return {key:k,content:v};
      if(!suffixHit&&nk.endsWith('/'+norm))suffixHit={key:k,content:v};
      if(!baseHit&&nk.split('/').pop()===base)baseHit={key:k,content:v};
    }
    return suffixHit||baseHit;
  }
  _expandMacrosInLine(line){
    let exp=line;
    for(let pass=0;pass<8&&exp.includes('`');pass++){
      let changed=false,res='',i=0;
      while(i<exp.length){
        if(exp[i]==='`'&&exp[i+1]==='`'){res+='``';i+=2;continue;}
        if(exp[i]==='`'){
          const m=exp.slice(i+1).match(/^([A-Za-z_]\w*)/);
          if(m){
            const nm=m[1];
            const def=_PREPROC_DIRS.has(nm)?undefined:this._lookupDef(nm);
            if(def!==undefined){
              if(def&&typeof def==='object'&&Array.isArray(def.params)){
                let p=i+1+nm.length;
                while(p<exp.length&&(exp[p]===' '||exp[p]==='\t'))p++;
                if(exp[p]==='('){
                  const end=this._findBalanced(exp,p,'(',')');
                  if(end>=0){
                    const rawArgs=this._splitComma(exp.substring(p+1,end),true);
                    let body=String(def.body||'').replace(/\r?\n/g,' ');
                    if(def.params.length>0){
                      const pMap=Object.create(null);
                      for(let ai=0;ai<def.params.length;ai++){
                        pMap[def.params[ai]]=rawArgs[ai]||def.defaults?.[ai]||'';
                      }
                      const pRe=new RegExp(`(?<![\\w$])(${def.params.map(pn=>pn.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('|')})(?![\\w$])`,'g');
                      body=body.replace(pRe,(_,k)=>pMap[k]);
                    }
                    body=body.replace(/``/g,'');
                    res+=body;
                    i=end+1;
                    changed=true;
                    continue;
                  }
                }
              }else{
                res+=String(def).replace(/\r?\n/g,' ');
                i+=1+nm.length;
                changed=true;
                continue;
              }
            }
          }
        }
        res+=exp[i++];
      }
      exp=res.replace(/``/g,'');
      if(!changed)break;
    }
    return exp;
  }
  _preprocess(content,includeStack=new Set(),origLineOverride=null,opts={}){
    const headerOnly=!!opts.headerOnly;
    const stripped=this._stripCommentsPreserve(content);
    const out=[];
    const lineMap=[];
    const stack=[];
    const active=()=>stack.every(s=>s.active);
    let hasDefs=Object.keys(this.userDefines).length>0||Object.keys(this.defines).length>0;
    let inModHeader=false,headerParenDepth=0,inBody=false,inNonAnsiDecl=false,headerBuf='',headerInStr=false,headerEsc=false;
    const maskStrings=str=>str.replace(/"(?:\\.|[^"\\])*"/g,m=>this._blankPreserve(m));
    const unfinishedDecl=code=>/\b(?:input|output|inout|parameter|localparam)\b[^;]*$/.test(code);
    const _advanceHeaderState=str=>{
      if(!headerOnly)return;
      str=maskStrings(str);
      if(inBody){
        if(/\bendmodule\b/.test(str))inBody=false;
        if(!inBody||str.includes(';'))inNonAnsiDecl=inBody&&unfinishedDecl(str);
        return;
      }
      let idx=0;
      if(!inModHeader){
        const mm=str.match(/\b(?:module|macromodule)\s+(?:(?:automatic|static)\s+)?(\w+)/);
        if(!mm||mm[1]==='endmodule'||mm[1]==='macromodule')return;
        if(/\bextern\s+$/.test(str.slice(Math.max(0,mm.index-16),mm.index)))return;
        inModHeader=true;headerParenDepth=0;headerBuf='';headerInStr=false;headerEsc=false;
        idx=mm.index+mm[0].length;
      }
      for(let i=idx;i<str.length;i++){
        const ch=str[i];
        if(headerInStr){
          if(headerEsc){headerEsc=false;continue;}
          if(ch==='\\'){headerEsc=true;continue;}
          if(ch==='"')headerInStr=false;
          continue;
        }
        if(ch==='"'){headerInStr=true;continue;}
        if(ch==='(')headerParenDepth++;
        else if(ch===')'){if(headerParenDepth>0)headerParenDepth--;}
        else if(ch===';'&&headerParenDepth===0){
          const seg=headerBuf.trim();
          headerBuf='';
          if(!/^import\b/.test(seg)){
            inModHeader=false;inBody=true;
            const tail=str.slice(i+1);
            inBody=!/\bendmodule\b/.test(tail);
            inNonAnsiDecl=inBody&&unfinishedDecl(tail);
            return;
          }
          continue;
        }
        if(headerParenDepth===0)headerBuf+=ch;
      }
    };
    const lines=stripped.match(/[^\n]*\n|[^\n]*$/g)||[];
    for(let li=0;li<lines.length;li++){
      const line=lines[li];
      const origLn=origLineOverride!=null?origLineOverride:(li+1);
      const hasTick=line.includes('`');
      if(hasTick){
        const dm=line.match(/^\s*`(ifdef|ifndef|elsif|else|endif)\b\s*(\w+)?/);
        if(dm){
          const op=dm[1];
          if(op==='ifdef'||op==='ifndef'){
            const parent=active();
            const defined=this._hasDef(dm[2]||'');
            const hit=op==='ifdef'?defined:!defined;
            stack.push({parent,matched:hit,active:parent&&hit});
          }else if(op==='elsif'&&stack.length){
            const top=stack[stack.length-1];
            const defined=this._hasDef(dm[2]||'');
            top.active=top.parent&&!top.matched&&defined;
            top.matched=top.matched||defined;
          }else if(op==='else'&&stack.length){
            const top=stack[stack.length-1];
            top.active=top.parent&&!top.matched;
            top.matched=true;
          }else if(op==='endif'&&stack.length){stack.pop();}
          out.push(this._blankPreserve(line));
          lineMap.push(origLn);
          continue;
        }
      }
      if(!active()){
        out.push(this._blankPreserve(line));
        lineMap.push(origLn);
        continue;
      }
      // [v3.7.1 P0 + P1-11] headerOnly skips body `include / macro expansion except non-ANSI port/param decls
      if(headerOnly&&inBody&&!/^\s*`(?:define|undef)\b/.test(line)){
        const code=maskStrings(line);
        const decl=inNonAnsiDecl||/\b(?:input|output|inout|parameter|localparam)\b/.test(code);
        const ending=/\bendmodule\b/.test(code);
        inNonAnsiDecl=!ending&&decl&&(!code.includes(';')||unfinishedDecl(code));
        if(ending)inBody=false;
        if(!hasTick||!hasDefs||(!decl&&!ending)||/^\s*`include\b/.test(line)){
          out.push(line);
          lineMap.push(origLn);
          continue;
        }
        // Fall through to the normal expander for multiline macro invocations.
      }
      if(!hasTick){
        out.push(line);
        lineMap.push(origLn);
        if(headerOnly)_advanceHeaderState(line);
        continue;
      }
      // [v3.6 P1-09 + P2-06] Handle `define (including multiline \ continuations) and `undef dynamically, blanking them from RTL output
      const rawLine=line.replace(/\r?\n$/,'');
      const fnHead=rawLine.match(/^\s*`define\s+(\w+)\(/);
      const fnEnd=fnHead?this._findBalanced(rawLine,fnHead[0].length-1,'(',')'):-1;
      const defFnM=fnEnd>=0;
      const defObjM=!defFnM?rawLine.match(/^\s*`define\s+(\w+)(?:\s+(.*))?$/):null;
      if(defFnM||defObjM){
        let body=defFnM?rawLine.slice(fnEnd+1).trim():((defObjM[2]||'1').trim()||'1');
        out.push(this._blankPreserve(line));
        lineMap.push(origLn);
        while(body.endsWith('\\')&&li+1<lines.length){
          li++;
          const nextLine=lines[li];
          const nextOrig=origLineOverride!=null?origLineOverride:(li+1);
          body=body.slice(0,-1).trim()+' '+nextLine.replace(/\r?\n$/,'').trim();
          out.push(this._blankPreserve(nextLine));
          lineMap.push(nextOrig);
        }
        if(defFnM){
          const args=this._splitComma(rawLine.slice(fnHead[0].length,fnEnd));
          const params=args.map(a=>a.split('=',1)[0].trim());
          const defaults=args.map(a=>a.includes('=')?a.slice(a.indexOf('=')+1).trim():'');
          this.defines[fnHead[1]]={params,defaults,body};
        }else{
          this.defines[defObjM[1]]=body||'1';
        }
        hasDefs=true;
        continue;
      }
      const undefM=rawLine.match(/^\s*`undef\s+(\w+)/);
      if(undefM){
        delete this.defines[undefM[1]];
        out.push(this._blankPreserve(line));
        lineMap.push(origLn);
        continue;
      }
      const incM=line.match(/^\s*`include\s+"([^"]+)"/);
      if(incM){
        const incName=incM[1];
        const found=this._findIncludeFile(incName);
        if(found&&!includeStack.has(found.key)){
          if(this._curFile){
            if(!this.fileIncludes[this._curFile])this.fileIncludes[this._curFile]=[];
            if(!this.fileIncludes[this._curFile].includes(found.key))this.fileIncludes[this._curFile].push(found.key);
          }
          const nextStack=new Set(includeStack);
          nextStack.add(found.key);
          const sub=this._preprocess(found.content,nextStack,origLn,{headerOnly});
          hasDefs=hasDefs||Object.keys(this.defines).length>0;
          const subLines=sub.match(/[^\n]*\n|[^\n]*$/g)||[];
          let pushedAny=false;
          for(const sl of subLines){
            if(sl===''&&subLines.length>1)continue;
            out.push(sl);
            lineMap.push(origLn);
            if(headerOnly)_advanceHeaderState(sl);
            pushedAny=true;
          }
          if(pushedAny&&!out[out.length-1].endsWith('\n')){
            out[out.length-1]+='\n';
          }
        }else if(!found){
          const missing=(this.fileMissingIncludes[this._curFile]||=[]);
          if(!missing.includes(incName))missing.push(incName);
          if(!this.missingIncludes.includes(incName)){
            this.missingIncludes.push(incName);
            if(typeof logMsg==='function')logMsg(`[Parser] Missing include: "${incName}"`);
          }
          out.push(this._blankPreserve(line));
          lineMap.push(origLn);
        }else{
          out.push(this._blankPreserve(line));
          lineMap.push(origLn);
        }
        continue;
      }
      let exp=line;
      if(hasDefs&&!/^\s*`(?:define|undef|include|timescale|default_nettype|pragma|line)\b/.test(exp)){
        // [v3.6 P1-09] Support multi-line function-like macro invocations
        const extraLines=[];
        let combined=exp;
        const _hasUnclosedFnMacro=str=>{
          const re=/`([A-Za-z_]\w*)\s*\(/g;let mm;
          while((mm=re.exec(str))!==null){
            const d=this._lookupDef(mm[1]);
            if(d&&typeof d==='object'&&Array.isArray(d.params)){
              const openIdx=mm.index+mm[0].length-1;
              if(this._findBalanced(str,openIdx,'(',')')<0)return true;
            }
          }
          return false;
        };
        while(_hasUnclosedFnMacro(combined)&&li+1<lines.length){
          li++;
          const nl=lines[li];
          const nOrig=origLineOverride!=null?origLineOverride:(li+1);
          extraLines.push(nOrig);
          combined=combined.replace(/\r?\n$/,' ')+nl;
        }
        exp=this._expandMacrosInLine(combined);
        out.push(exp);
        lineMap.push(origLn);
        for(const eOrig of extraLines){
          out.push('\n');
          lineMap.push(eOrig);
        }
        if(headerOnly)_advanceHeaderState(exp);
        continue;
      }
      out.push(exp);
      lineMap.push(origLn);
      if(headerOnly)_advanceHeaderState(exp);
    }
    if(origLineOverride===null)this._lastLineMap=lineMap;
    return out.join('');
  }
  parseFile(filename,content,opts={}){
    const previous=Object.values(this.modules).filter(m=>m.filename===filename&&!m.isWrap&&!m.key.startsWith('__user__::'));
    if(this.fileMissingIncludes[filename]){
      delete this.fileMissingIncludes[filename];
      this.missingIncludes=[...new Set(Object.values(this.fileMissingIncludes).flat())];
    }
    if(this.externalRefs.length)this.externalRefs=this.externalRefs.filter(f=>f!==filename);
    this.sourceFiles[filename]=content;
    this._curFile=filename;
    this.parseWarnings=(this.parseWarnings||[]).filter(w=>w.file!==filename);
    this.fileIncludes[filename]=[];
    const isHeaderOnly=!!opts.headerOnly||(typeof content==='string'&&content.length>2*1024*1024);
    const hasPreprocDirectives=/`[A-Za-z_]\w*/.test(content);
    let prepared;
    if(hasPreprocDirectives){
      prepared=this._preprocess(content,new Set(),null,{headerOnly:isHeaderOnly});
    }else{
      this._lastLineMap=null;
      prepared=this._stripCommentsPreserve(content);
    }
    const pkgBefore=Object.keys(this.packages).length;
    const structBefore=Object.keys(this.structs).length;
    const unitBefore=Object.keys(this.unitParams||{}).length;
    const hasPkg= /\bpackage\b/.test(prepared);
    if(hasPkg)this._parsePackages(prepared);
    if(opts.deferBackfill){
      if(!this._batchNewModNames)this._batchNewModNames=new Set();
      if(!this._batchBodyMap)this._batchBodyMap=new Map();
    }
    this._parseModules(filename,prepared,content,{headerOnly:isHeaderOnly,preStripped:true,deferBackfill:!!opts.deferBackfill});
    for(const old of previous){
      if(this.modules[old.key]!==old)continue;
      delete this.modules[old.key];
      if(typeof corpus!=='undefined')corpus?.removeModule?.(old.key);
      if(typeof instances!=='undefined'&&Object.values(instances).some(i=>i.moduleKey===old.key)){
        // Keep the port contract for repair and undo, outside the live module library.
        const {key,name,params,ports,modports,isInterface}=old;
        this.unresolvedModules[key]={key,name,filename,params,ports,modports,isInterface};
        this.parseWarnings.push({file:filename,module:old.name,msg:'Instantiated module removed: '+old.name});
      }
    }
    const metaChanged=hasPkg||Object.keys(this.packages).length>pkgBefore||Object.keys(this.structs).length>structBefore||Object.keys(this.unitParams||{}).length>unitBefore;
    if(metaChanged&&opts.deferRefresh)this._batchMetaChanged=true;
    const newModNames=new Set(Object.values(this.modules).filter(m=>m&&m.filename===filename&&!m.isInterface&&!m.key?.startsWith('__user__::')).map(m=>m.name));
    if(opts.deferBackfill){
      for(const nm of newModNames)this._batchNewModNames.add(nm);
    }else if(newModNames.size>0){
      this._backfillHeaderOnlyModules(newModNames,new Set([filename]));
    }
    if(!opts.deferRefresh){
      if(metaChanged&&typeof instances!=='undefined'){
        for(const inst of Object.values(instances))inst.invalidateMeta?.();
      }
      if(typeof refreshConnectionWarnings==='function')refreshConnectionWarnings();
    }
  }
  packageRefs(text,{preStripped=false}={}){
    if(!text?.includes('::'))return [];
    const code=(preStripped?text:this._stripCommentsPreserve(text)).replace(/"(?:\\.|[^"\\])*"/g,' ');
    return [...new Set(Array.from(code.matchAll(/\b([A-Za-z_]\w*)\s*::/g),m=>m[1]))];
  }
  _sliceHeaderOnlyModules(cleanSrc){
    const slices=new Map();
    const re=/"|\b(?:module|macromodule)\s+(?:(?:automatic|static)\s+)?(\w+)\b/g;
    let m;
    while((m=re.exec(cleanSrc))!==null){
      if(m[0]==='"'){
        let i=m.index+1;
        while(i<cleanSrc.length){if(cleanSrc[i]==='\\'){i+=2;continue;}if(cleanSrc[i]==='"')break;i++;}
        re.lastIndex=i+1;continue;
      }
      if(/\bextern\s+$/.test(cleanSrc.slice(Math.max(0,m.index-16),m.index)))continue;
      const modName=m[1];
      const end=this._findEndmodule(cleanSrc,m.index+m[0].length);
      if(end<0)continue;
      slices.set(modName,cleanSrc.slice(m.index+m[0].length,end));
      re.lastIndex=end+9;
    }
    return slices;
  }
  _backfillHeaderOnlyModules(targetModNames,skipFiles=null){
    if(!targetModNames||targetModNames.size===0)return;
    const allKnownModNames=new Set(
      Object.values(this.modules)
        .filter(m=>m&&!m.isInterface&&!m.key?.startsWith('__user__::'))
        .map(m=>m.name)
    );
    const fileSliceCache=new Map();
    for(const hm of Object.values(this.modules)){
      if(!hm||!hm.isHeaderOnly)continue;
      if(skipFiles&&skipFiles.has(hm.filename))continue;
      const isNewBatchMod=!!this._batchBodyMap?.has(hm.key);
      let modSlice=this._batchBodyMap?.get(hm.key);
      if(modSlice===undefined){
        let slices=fileSliceCache.get(hm.filename);
        if(!slices){
          const src=this.sourceFiles?.[hm.filename];
          if(!src)continue;
          const cleanSrc=this._stripCommentsPreserve(src);
          slices=this._sliceHeaderOnlyModules(cleanSrc);
          fileSliceCache.set(hm.filename,slices);
        }
        modSlice=slices.get(hm.name);
      }
      if(!modSlice)continue;
      // 本批新载入的 headerOnly 模块用全库模块名扫描；历史批次仍只扫本批新增模块名
      const scanSet=isNewBatchMod?allKnownModNames:targetModNames;
      const hits=this._scanSubModulesOnly(modSlice,scanSet,{targetedOnly:true});
      if(hits.length>0){
        if(!Array.isArray(hm.subModules))hm.subModules=[];
        for(const h of hits)if(h!==hm.name&&!hm.subModules.includes(h))hm.subModules.push(h);
      }
    }
  }
  clearBatch(){
    this._batchNewModNames=null;
    this._batchBodyMap=null;
    this._batchMetaChanged=false;
  }
  finishBatchParse(opts={}){
    const changed=this._batchMetaChanged;
    try{
      if(this._batchNewModNames?.size)this._backfillHeaderOnlyModules(this._batchNewModNames,null);
    }finally{this.clearBatch();}
    if(changed){
      if(typeof instances!=='undefined'&&instances){
        for(const inst of Object.values(instances))inst.invalidateMeta?.();
      }
    }
    if(!opts.skipRefresh&&typeof refreshConnectionWarnings==='function')refreshConnectionWarnings();
  }
  rebuildGlobalMeta(){
    this.defines={};
    this.packages={};
    this.structs={};
    this.fileUnitParams={};
    this.fileUnitImports={};
    this.unitParams={};
    this._unitParamFiles={};
    this.fileMissingIncludes={};this.missingIncludes=[];
    this.fileIncludes={};
    for(const [fName,code] of _orderRtlEntries(Object.entries(this.sourceFiles||{}))){
      if(/\.json$/i.test(fName))continue;
      this._curFile=fName;
      this.fileIncludes[fName]=[];
      const pre=this._preprocess(code||'',new Set(),null,{headerOnly:(code||'').length>2*1024*1024});
      this._parsePackages(pre);
      const {unitEvalCtx}=this._parseUnitDecls(fName,pre);
      const noPkg=pre.replace(/(?<!end)\bpackage\s+(?:automatic\s+|static\s+)?\w+\s*;[\s\S]*?endpackage\b/g,s=>this._blankPreserve(s));
      this._parseStructs(noPkg,null,unitEvalCtx);
    }
  }
  reparseAllSources(definesStr,batch=null){
    if(definesStr!==undefined)this.setDefines(definesStr);
    const sources={...(this.sourceFiles||{})};
    if(!Object.keys(sources).length)return {reparsedFiles:0,disappearedModules:[]};
    const headerFiles=new Set(Object.values(this.modules).filter(m=>m.isHeaderOnly).map(m=>m.filename));
    const savedWraps={};
    const savedWrapAttach=new Map();
    const savedTemplates=new Map();
    const prevNonUserMods={};
    for(const [k,m] of Object.entries(this.modules)){
      if(!m)continue;
      if(m._savedGroupTemplate||m._savedGroupTemplates)savedTemplates.set(k,{one:m._savedGroupTemplate,map:m._savedGroupTemplates});
      if(m.isWrap)savedWraps[k]=m;
      else if(!k.startsWith('__user__::')){
        prevNonUserMods[k]=m;
        if(m.wrapData)savedWrapAttach.set(m.name,{wrapData:m.wrapData,wrapMeta:m.wrapMeta,wrapFilename:m.wrapFilename});
      }
    }
    this.defines={};this.packages={};this.structs={};this.fileUnitParams={};this.fileUnitImports={};this.unitParams={};this._unitParamFiles={};this.fileMissingIncludes={};this.missingIncludes=[];this.parseWarnings=[];this.fileIncludes={};
    // Pre-populate sourceFiles so sibling .sv cross-`include` resolves cleanly on the first pass
    this.sourceFiles={...sources};
    const orderedEntries=typeof _orderRtlEntries==='function'?_orderRtlEntries(Object.entries(sources)):Object.entries(sources);
    const prevReloadOpts=this._reloadOpts;
    this._reloadOpts=batch?prevReloadOpts:{silent:true};
    try{
      for(const [name,text] of orderedEntries){
        if(/\.json$/i.test(name))continue;
        this.parseFile(name,text,{deferBackfill:true,deferRefresh:true,headerOnly:batch?.names.has(name)?!!batch.headerOnly:headerFiles.has(name)});
      }
      this.finishBatchParse({skipRefresh:true});
    }finally{
      this.clearBatch();
      this._reloadOpts=prevReloadOpts||null;
    }
    for(const [k,oldRef] of Object.entries(prevNonUserMods)){
      if(this.modules[k]===oldRef&&Object.hasOwn(sources,oldRef.filename)&&!/\.json$/i.test(oldRef.filename))delete this.modules[k];
    }
    const liveNames=new Set(Object.values(this.modules).filter(m=>!m.isWrap&&!m.key?.startsWith('__user__::')).map(m=>m.name));
    for(const [k,m] of Object.entries(savedWraps))if(!liveNames.has(m.name))this.modules[k]=m;
    for(const [k,m] of Object.entries(this.modules)){
      if(!m)continue;
      const att=savedWrapAttach.get(m.name);
      if(att&&!m.isWrap&&!m.wrapData){m.wrapData=att.wrapData;m.wrapMeta=att.wrapMeta;m.wrapFilename=att.wrapFilename;}
      if(savedTemplates.has(k)){
        const st=savedTemplates.get(k);
        if(st.one&&!m._savedGroupTemplate)m._savedGroupTemplate=st.one;
        if(st.map&&!m._savedGroupTemplates)m._savedGroupTemplates=st.map;
      }
    }
    // Warn if any instantiated module disappeared under updated defines
    const disappearedModules=[];
    if(typeof instances!=='undefined'&&instances){
      for(const inst of Object.values(instances)){
        if(!inst||inst.moduleKey?.startsWith('__user__::'))continue;
        if(!this.modules[inst.moduleKey]){
          const msg=`Instantiated module "${inst.moduleName}" (${inst.instanceName}) disappeared under updated defines`;
          disappearedModules.push(inst.moduleName);
          const file=inst.moduleKey.split('::')[0];
          if(!this.parseWarnings.some(w=>w.file===file&&w.module===inst.moduleName&&/removed|disappeared/.test(w.msg)))this.parseWarnings.push({file,module:inst.moduleName,msg});
          if(typeof logMsg==='function')logMsg(`[Defines] ${msg}`);
        }
        inst.invalidateMeta?.();
      }
    }
    if(typeof corpus!=='undefined'&&corpus)corpus.rebuild(this.modules);
    if(typeof refreshConnectionWarnings==='function')refreshConnectionWarnings();
    return {reparsedFiles:orderedEntries.filter(([n])=>!/\.json$/i.test(n)).length,disappearedModules};
  }
  getStruct(typeName){
    if(!typeName)return null;
    const t=String(typeName).trim();
    if(this.structs[t])return this.structs[t];
    if(t.includes('::')){
      const bare=t.split('::').pop();
      if(this.structs[bare])return this.structs[bare];
    }
    return null;
  }
  _parseStructs(clean,pkgName=null,evalParams={}){
    const re=/\btypedef\s+struct\s+packed(?:\s+(?:signed|unsigned))?\s*\{/g;
    let m;
    while((m=re.exec(clean))!==null){
      const openIdx=m.index+m[0].length-1;
      const closeIdx=this._findBalanced(clean,openIdx,'{','}');
      if(closeIdx<0)continue;
      const tail=clean.slice(closeIdx+1);
      const nmM=tail.match(/^\s*(\w+)\s*;/);
      if(!nmM)continue;
      const typeName=nmM[1];
      const body=clean.substring(openIdx+1,closeIdx);
      const fields=[];
      let hasUnsupportedFields=false,depth=0,start=0;
      const stmts=[];
      for(let i=0;i<=body.length;i++){
        if(body[i]==='{')depth++;
        if(body[i]==='}')depth--;
        if(i<body.length&&(body[i]!==';'||depth))continue;
        const stmt=body.slice(start,i).trim();
        start=i+1;
        if(/[{}]/.test(stmt))hasUnsupportedFields=true;
        else if(stmt)stmts.push(stmt);
      }
      let allKnown=!hasUnsupportedFields;
      const paramsCtx={...(pkgName&&this.packages[pkgName]?this.packages[pkgName]:{}),...(evalParams||{})};
      for(const stmt of stmts){
        const fm=stmt.match(/^((?:(?:wire|reg)\s+)?(?:logic|bit|int|integer|byte|shortint|longint|[\w:]+)(?:\s+(?:signed|unsigned))?(?:\s+|(?=\[)))([\s\S]+)$/);
        if(!fm){hasUnsupportedFields=true;allKnown=false;continue;}
        const peeled=this._peelLeadingBrackets(fm[2]);
        if(!peeled.rest){hasUnsupportedFields=true;allKnown=false;continue;}
        // Extract explicit custom type if first token is not a builtin keyword
        const headTok=stmt.match(/^([\w:]+)/)?.[1]||'logic';
        const isBuiltin=/^(?:logic|bit|reg|wire|signed|unsigned|int|integer|byte|shortint|longint)$/.test(headTok);
        const fType=isBuiltin?'':headTok;
        const wStr=peeled.brackets.join('').replace(/\s+/g,'');
        const namesPart=peeled.rest;
        for(const rawNm of this._splitComma(namesPart)){
          const sp=typeof _splitTrailingBrackets==='function'?_splitTrailingBrackets(rawNm):null;
          const nmMatch=(sp?sp.head:rawNm).match(/^(\w+)$/);
          if(!nmMatch){hasUnsupportedFields=true;allKnown=false;continue;}
          const fName=nmMatch[1];
          const dims=sp?sp.dims:[];
          let fBits=1;
          if(fType){
            const subSt=this.getStruct(fType);
            fBits=subSt?(subSt.totalBits!=null?subSt.totalBits:null):null;
          }else if(headTok==='int'||headTok==='integer')fBits=32;
          else if(headTok==='byte')fBits=8;
          else if(headTok==='shortint')fBits=16;
          else if(headTok==='longint')fBits=64;
          if(wStr){
            const wBrs=typeof _extractTopBrackets==='function'?_extractTopBrackets(wStr):[];
            for(const wb of wBrs){
              const rb=typeof _rangeBits==='function'?_rangeBits(wb.inner,paramsCtx):null;
              if(rb!=null&&fBits!=null)fBits*=rb;
              else{
                const sv=typeof _resolveExpr==='function'?_resolveExpr(wb.inner,paramsCtx):null;
                if(sv!=null&&sv>0&&fBits!=null)fBits*=sv;else fBits=null;
              }
            }
          }
          for(const d of dims){
            const db=typeof _rangeBits==='function'?_rangeBits(d,paramsCtx):null;
            if(db!=null&&fBits!=null)fBits*=db;
            else{
              const sv=typeof _resolveExpr==='function'?_resolveExpr(d,paramsCtx):null;
              if(sv!=null&&sv>0&&fBits!=null)fBits*=sv;else fBits=null;
            }
          }
          fields.push({name:fName,type:fType,width:wStr,dimensions:dims,bits:fBits,offset:0});
        }
      }
      // Compute LSB-up packed offsets (SV packed struct: last field is LSB 0)
      let acc=0;
      for(let i=fields.length-1;i>=0;i--){
        fields[i].offset=acc;
        if(typeof fields[i].bits==='number')acc+=fields[i].bits;
        else allKnown=false;
      }
      const def={name:typeName,pkgName,fields,totalBits:allKnown?acc:null};
      if(hasUnsupportedFields||fields.some(f=>f.type&&this.getStruct(f.type)?.hasUnsupportedFields))def.hasUnsupportedFields=true;
      if(stmts.some(stmt=>/^(?:bit|byte|shortint|int|longint)\b/.test(stmt))||
         fields.some(f=>f.type&&this.getStruct(f.type)?.hasTwoState))def.hasTwoState=true;
      this.structs[typeName]=def;
      if(pkgName)this.structs[`${pkgName}::${typeName}`]=def;
      re.lastIndex=closeIdx+1+nmM[0].length;
    }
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
      this._parseStructs(body,pkgName,this.packages[pkgName]);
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
      const fm=raw.match(/^\s*`define\s+(\w+)\(([^)]*)\)(?:\s*(.*))?$/);
      if(fm){
        let body=(fm[3]||'').replace(/\/\/.*$/,'').trim();
        while(body.endsWith('\\')&&i+1<lines.length){
          body=body.slice(0,-1).trim()+' '+lines[++i].replace(/\n$/,'').trim();
        }
        const mParams=fm[2].split(',').map(s=>s.trim().replace(/=.*$/,'').trim()).filter(Boolean);
        this.defines[fm[1]]={params:mParams,body};
        continue;
      }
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
    let d=1,inStr=false,esc=false;
    for(let i=start+1;i<str.length;i++){
      const ch=str[i];
      if(inStr){
        if(esc){esc=false;continue;}
        if(ch==='\\'){esc=true;continue;}
        if(ch==='"')inStr=false;
        continue;
      }
      if(ch==='"'){inStr=true;continue;}
      if(ch===open)d++;
      else if(ch===close){d--;if(d===0)return i;}
    }
    return -1;
  }
  _maskTopLevelBlocks(clean,interfaceStarts,moduleStarts){
    const s=String(clean||'');
    let out='',i=0,n=s.length;
    const isIdStart=c=>(c>='a'&&c<='z')||(c>='A'&&c<='Z')||c==='_'||c==='$';
    const isIdCh=c=>isIdStart(c)||(c>='0'&&c<='9');
    const endMap={
      package:'endpackage',module:'endmodule',macromodule:'endmodule',interface:'endinterface',
      class:'endclass',program:'endprogram',checker:'endchecker',config:'endconfig',
      primitive:'endprimitive',function:'endfunction',task:'endtask',
    };
    while(i<n){
      const ch=s[i];
      if(ch==='"'){
        const st=i;i++;
        while(i<n){if(s[i]==='\\'){i+=2;continue;}if(s[i]==='"'){i++;break;}i++;}
        out+=this._blankPreserve(s.slice(st,i));
        continue;
      }
      if(isIdStart(ch)){
        const ws=i;
        while(i<n&&isIdCh(s[i]))i++;
        const word=s.slice(ws,i);
        const endKw=endMap[word];
        if(endKw){
          const prefix=s.slice(Math.max(0,ws-256),ws);
          const stmtPrefix=prefix.slice(Math.max(prefix.lastIndexOf(';'),prefix.lastIndexOf('}'))+1);
          const isForwardOrDpi=/\b(?:extern|typedef|pure\s+virtual)\b|\b(?:import|export)\s+"DPI(?:-C)?"/i.test(stmtPrefix);
          const pseudoIf=word==='interface'&&(/\bvirtual\s*$/.test(stmtPrefix)||/^\s+class\b/.test(s.slice(i,i+64)));
          if(!isForwardOrDpi&&!pseudoIf){
            if(word==='interface')interfaceStarts?.add(ws);
            if(word==='module'||word==='macromodule')moduleStarts?.add(ws);
            const endRe=new RegExp(`"|\\b${endKw}\\b`,'g');
            endRe.lastIndex=i;
            let em,endPos=n;
            while((em=endRe.exec(s))!==null){
              if(em[0]==='"'){
                let si=em.index+1;
                while(si<n){if(s[si]==='\\'){si+=2;continue;}if(s[si]==='"')break;si++;}
                endRe.lastIndex=si+1;continue;
              }
              endPos=em.index+endKw.length;break;
            }
            out+=this._blankPreserve(s.slice(ws,endPos));
            i=endPos;
            continue;
          }
        }
        out+=word;
        continue;
      }
      out+=ch;
      i++;
    }
    return out;
  }
  _parseUnitDecls(filename,clean){
    const interfaceStarts=new Set(),moduleStarts=new Set();
    const masked=this._maskTopLevelBlocks(clean,interfaceStarts,moduleStarts);
    const uImports=[];
    const impRe=/\bimport\s+([\w:.*,\s]+?)\s*;/g;
    let im;
    while((im=impRe.exec(masked))!==null){
      for(const item of im[1].split(',').map(x=>x.trim()).filter(Boolean)){
        if(!uImports.includes(item))uImports.push(item);
      }
    }
    const uParams={};
    const pRe=/\b(parameter|localparam)\b([^;]*);/g;
    let pm;
    while((pm=pRe.exec(masked))!==null){
      for(const seg of this._splitComma(pm[2])){
        const parsed=this._parseSingleParam(seg);
        if(parsed?.name){
          const v=String(parsed.default??parsed.value??'').trim();
          if(v)uParams[parsed.name]=v;
        }
      }
    }
    if(!this.fileUnitImports)this.fileUnitImports={};
    if(!this.fileUnitParams)this.fileUnitParams={};
    if(!this._unitParamFiles)this._unitParamFiles={};
    this.fileUnitImports[filename]=uImports;
    this.fileUnitParams[filename]=uParams;
    const hasModOrIf=moduleStarts.size>0||interfaceStarts.size>0;
    this._unitParamFiles[filename]=!hasModOrIf&&Object.keys(uParams).length>0;
    this.unitParams={};
    for(const [fn,up] of Object.entries(this.fileUnitParams)){
      if(this._unitParamFiles[fn])Object.assign(this.unitParams,up);
    }
    const unitEvalCtx={...(this.unitParams||{}),...uParams};
    for(const imp of uImports){
      const pkgNm=String(imp).split('::')[0];
      if(this.packages?.[pkgNm])Object.assign(unitEvalCtx,this.packages[pkgNm]);
    }
    return {unitImports:uImports,unitParams:uParams,unitEvalCtx,interfaceStarts,moduleStarts};
  }
  _parseModules(filename,content,originalContent=content,opts={}){
    const headerOnly=!!opts.headerOnly;
    const clean=opts.preStripped?content:this._stripCommentsPreserve(content);
    const {unitImports,unitEvalCtx,interfaceStarts,moduleStarts}=this._parseUnitDecls(filename,clean);
    // [v3.6 P1-08] Mask package...endpackage blocks so global _parseStructs never clobbers package-scoped structs
    const cleanNoPkg=clean.replace(/(?<!end)\bpackage\s+(?:automatic\s+|static\s+)?\w+\s*;[\s\S]*?endpackage\b/g,s=>this._blankPreserve(s));
    if(/\btypedef\s+struct\s+packed\b/.test(cleanNoPkg))this._parseStructs(cleanNoPkg,null,unitEvalCtx);
    const _buildLS=s=>{const ls=[0];for(let i=0;i<s.length;i++)if(s[i]==='\n')ls.push(i+1);return ls;};
    const _idxToLine=(ls,idx)=>{let lo=0,hi=ls.length-1;while(lo<=hi){const mid=(lo+hi)>>1;if(ls[mid]<=idx)lo=mid+1;else hi=mid-1;}return Math.max(1,hi+1);};
    const prepLS=_buildLS(clean);
    const origLS=_buildLS(originalContent);
    const lineMap=Array.isArray(this._lastLineMap)&&this._lastLineMap.length>=prepLS.length-1?this._lastLineMap:null;
    const _prepIdxToOrigLine=idx=>{
      const pLn=_idxToLine(prepLS,idx);
      return lineMap&&lineMap[pLn-1]!=null?lineMap[pLn-1]:pLn;
    };
    const _origRange=(startIdx,endIdx)=>{
      const sLine=_prepIdxToOrigLine(startIdx);
      const eLine=_prepIdxToOrigLine(endIdx);
      const sPos=origLS[Math.min(sLine-1,origLS.length-1)]||0;
      const ePos=eLine<origLS.length?origLS[eLine]:originalContent.length;
      return {sPos,text:originalContent.substring(sPos,ePos).replace(/\r?\n$/,'')};
    };
    const knownInterfaces=new Set(Object.values(this.modules).filter(m=>m.isInterface).map(m=>m.name));
    {
      const ire=/\binterface\s+(?:(?:automatic|static)\s+)?(\w+)/g;let im;
      while((im=ire.exec(clean))!==null)if(interfaceStarts.has(im.index))knownInterfaces.add(im[1]);
    }
    let knownModNames=null;
    if(headerOnly){
      knownModNames=new Set(Object.values(this.modules).filter(m=>m&&!m.isInterface&&!m.key?.startsWith('__user__::')).map(m=>m.name));
      const mrePre=/\b(?:module|macromodule)\s+(?:(?:automatic|static)\s+)?(\w+)/g;let mm;
      while((mm=mrePre.exec(clean))!==null){if(moduleStarts.has(mm.index)&&mm[1]!=='endmodule'&&mm[1]!=='macromodule')knownModNames.add(mm[1]);}
    }
    const modRe=/\b(?:module|macromodule)\s+(?:(?:automatic|static)\s+)?(\w+)\s*/g;
    let m;
    while((m=modRe.exec(clean))!==null){
      if(!moduleStarts.has(m.index))continue;
      const modName=m[1];
      // Skip common keywords that contain 'module' or forward `extern module` declarations
      if(modName==='endmodule'||modName==='macromodule')continue;
      if(/\bextern\s+$/.test(clean.slice(Math.max(0,m.index-16),m.index)))continue;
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
      if(this._batchBodyMap&&headerOnly)this._batchBodyMap.set(key,bodyStr);
      const isOverwrite=!!(this.modules[key]||this.unresolvedModules[key]);
      const params=this._parseParams(paramStr,bodyStr);
      let ports=this._parsePortsANSI(portStr,params,portStart,knownInterfaces,modName);
      const needsBodyPorts=ports.length>0&&!ports.some(p=>p._ansiExplicit);
      const pending=needsBodyPorts&&headerOnly?new Set(ports.map(p=>p.name)):null;
      const bodyPorts=needsBodyPorts?this._parseBodyPortDecls(bodyStr,pos,knownInterfaces,modName,pending):[];
      if(pending?.size)this.parseWarnings.push({file:filename,module:modName,msg:'Unresolved non-ANSI ports: '+[...pending].join(', ')});
      for(const p of ports)delete p._ansiExplicit;
      if(bodyPorts.length>0){
        const pm={};for(const p of ports)pm[p.name]=p;
        for(const bp of bodyPorts){
          delete bp._ansiExplicit;
          if(pm[bp.name])Object.assign(pm[bp.name],bp);
          else ports.push(bp);
        }
      }
      // [mica4 A6 + v3.7 P1-04] Scan top-level body imports (outside function/task); including late declarations
      {
        let maskedImp=bodyStr;
        for(const [sr,er] of [[/\bfunction\b/g,/\bendfunction\b/g],[/\btask\b/g,/\bendtask\b/g]]){
          let sm;
          while((sm=sr.exec(maskedImp))!==null){
            er.lastIndex=sm.index+sm[0].length;
            const em=er.exec(maskedImp);
            const end=em?(em.index+em[0].length):maskedImp.length;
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
      // Extract Layer 0 static features: line boundaries (1:1 mapped via prepLS -> lineMap -> origLS), layout style, and P2 body scan
      for(const p of ports){if(p._srcIdx!=null)p._lineNo=_prepIdxToOrigLine(p._srcIdx);}
      if(!this._curOrigLines||this._curOrigLinesSrc!==originalContent){
        this._curOrigLines=originalContent.split(/\r?\n/);
        this._curOrigLinesSrc=originalContent;
      }
      const sourceGroups=this._extractPortLayout(originalContent,ports,this._curOrigLines);
      const layoutStyle=this._detectLayoutStyle(ports);
      const subModules=headerOnly?(opts.deferBackfill?[]:this._scanSubModulesOnly(bodyStr,knownModNames)):this._scanModuleBody(bodyStr,ports);
      const prevMod=this.modules[key]||this.unresolvedModules[key];
      delete this.unresolvedModules[key];
      const prevWrap=Object.values(this.modules).find(x=>x.isWrap&&x.name===modName);
      const modSrc=headerOnly?{sPos:0,text:`// [Header-Only] ${filename}::${modName} (${ports.length} ports)`}:_origRange(m.index,endMod+8);
      this.modules[key]={name:modName,filename,params,ports,imports,unitImports:[...unitImports],key,sourceGroups,layoutStyle,
        packageRefs:this.packageRefs(paramStr+'\n'+portStr+'\n'+bodyStr,{preStripped:true}),subModules,isHeaderOnly:headerOnly,source:modSrc.text,srcPos:modSrc.sPos};
      if(prevMod?._savedGroupTemplate)this.modules[key]._savedGroupTemplate=prevMod._savedGroupTemplate;
      if(prevMod?._savedGroupTemplates)this.modules[key]._savedGroupTemplates=prevMod._savedGroupTemplates;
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
      // [v3.6 2.1] Structured IP Reload Diff & Re-bind
      if((isOverwrite||prevWrap)&&typeof instances!=='undefined'&&instances){
        const affectedInsts=Object.values(instances).filter(inst=>inst.moduleKey===key);
        const diff=this.computeModulePortDiff(prevMod?.ports||prevWrap?.ports||[],ports);
        const autoRebinds={};
        if(this._reloadOpts?.autoRebind&&diff.removed.length>0&&diff.added.length>0&&affectedInsts.length>0){
          const sug=this.suggestPortRebinds(affectedInsts[0],diff.removed,diff.added);
          for(const [oldNm,info] of Object.entries(sug)){
            if(info.best&&info.score>=70)autoRebinds[oldNm]=info.best;
          }
          if(Object.keys(autoRebinds).length>0){
            for(const inst of affectedInsts)this.applyPortRebindMap(inst,autoRebinds);
          }
        }
        if(Array.isArray(this._lastReloadDiffs)&&(diff.added.length||diff.removed.length||diff.widthChanged.length||diff.dirChanged.length)){
          this._lastReloadDiffs.push({
            module:modName,
            added:diff.added.map(p=>p.name),
            removed:diff.removed.map(p=>p.name),
            widthChanged:diff.widthChanged,
            dirChanged:diff.dirChanged,
            rebindsApplied:autoRebinds,
          });
        }
        const hasWiredRemoved=diff.removed.some(rp=>affectedInsts.some(inst=>
          (typeof connections!=='undefined'&&connections.some(c=>(c.srcInst===inst.id&&c.srcPort===rp.name)||(c.dstInst===inst.id&&c.dstPort===rp.name)))||
          !!inst._ties?.[rp.name]||!!inst._exposeTop?.[rp.name]||!!inst._sliceTopTies?.[rp.name]
        ));
        const newPorts=new Set(ports.map(p=>p.name));
        const newParamDefs={};
        for(const p of params)if(!p.isLocal)newParamDefs[p.name]=p.default||p.value||'';
        const oldParamDefs={};
        for(const p of (prevMod?.params||prevWrap?.params||[]))if(!p.isLocal)oldParamDefs[p.name]=p.default||p.value||'';
        const finalizeReload=rmap=>{
          if(rmap&&Object.keys(rmap).length>0){
            for(const inst of affectedInsts)this.applyPortRebindMap(inst,rmap);
          }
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
              for(const map of [g.sigMap,g.slotMeta?.portSlices]){
                if(map)for(const name of Object.keys(map))if(!newPorts.has(name))delete map[name];
              }
              return g.portNames.length>=2||(g.portNames.length>0&&(g._userCreated||g.locked||g.origin==='wrap'));
            });
            // Migrate clocks/resets
            inst.clocks=inst.clocks.filter(n=>newPorts.has(n));
            inst.resets=inst.resets.filter(n=>newPorts.has(n));
            inst.ungroupedPorts=(inst.ungroupedPorts||[]).filter(n=>newPorts.has(n));
            if(inst.clockGroups){
              inst.clockGroups=inst.clockGroups.map(g=>({...g,portNames:g.portNames.filter(n=>newPorts.has(n))})).filter(g=>g.portNames.length>=2);
              if(inst.clockGroups.length===0)inst.clockGroups=null;
            }
            if(inst.resetGroups){
              inst.resetGroups=inst.resetGroups.map(g=>({...g,portNames:g.portNames.filter(n=>newPorts.has(n))})).filter(g=>g.portNames.length>=2);
              if(inst.resetGroups.length===0)inst.resetGroups=null;
            }
            // Migrate ties
            const newTies=Object.create(null);
            for(const [k,v] of Object.entries(inst._ties||{})){if(newPorts.has(k))newTies[k]=v;}
            inst._ties=newTies;
            inst._tiesKind=Object.fromEntries(Object.entries(inst._tiesKind||{}).filter(([k])=>newPorts.has(k)));
            // Migrate connections ([mica4 3.4] collect dropped connections for reload summary)
            const dropped=[];
            if(typeof connections!=='undefined'){
              for(const c of connections.filter(edge=>edge.srcInst===id||edge.dstInst===id)){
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
            if(inst._sliceTopTies){
              for(const k of Object.keys(inst._sliceTopTies))if(!newPorts.has(k))delete inst._sliceTopTies[k];
            }
            if(inst._portOverrides){
              for(const k of Object.keys(inst._portOverrides))if(!newPorts.has(k))delete inst._portOverrides[k];
            }
            // Update ports with clk/rst detection and [D8] invalidateMeta + [v3 #12] sync layoutStyle
            inst.layoutStyle=layoutStyle;
            inst.ports=ports.map(p=>({...p,dimensions:[...(p.dimensions||[])],cooccurInsts:[...(p.cooccurInsts||[])],isClk:typeof grouper!=='undefined'?grouper._isClock(p.name):false,isRst:typeof grouper!=='undefined'?grouper._isReset(p.name):false}));
            if(typeof _cleanDirectionBindings==='function')for(const p of inst.ports)_cleanDirectionBindings(inst,p.name,p.direction);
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
            inst._subGroupClkRst?.();
            const assignedPorts=new Set([
              ...inst.portGroups.flatMap(g=>g.portNames),
              ...inst.clocks,
              ...inst.resets,
            ]);
            // Also return the last member of a dissolved automatic group.
            inst.ungroupedPorts=[...new Set([...inst.ungroupedPorts,...newPorts])].filter(name=>!assignedPorts.has(name));
          }
        };
        if(!this._reloadOpts?.silent&&!this._reloadOpts?.autoRebind&&hasWiredRemoved&&diff.added.length>0&&typeof showReloadDiffModal==='function'){
          showReloadDiffModal(modName,affectedInsts,diff,finalizeReload);
        }else{
          finalizeReload(null);
        }
      }
    }
    this._curOrigLines=null;
    this._curOrigLinesSrc=null;
    // Parse interfaces
    const ifRe=/\binterface\s+(?:(?:automatic|static)\s+)?(\w+)\s*/g;
    while((m=ifRe.exec(clean))!==null){
      if(!interfaceStarts.has(m.index))continue;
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
      const needsIfBodyPorts=ports.length>0&&!ports.some(p=>p._ansiExplicit);
      const bodyPorts=needsIfBodyPorts?this._parseBodyPortDecls(bodyStr,pos,knownInterfaces):[];
      for(const p of ports)delete p._ansiExplicit;
      if(bodyPorts.length>0){const pm={};for(const p of ports)pm[p.name]=p;for(const bp of bodyPorts){delete bp._ansiExplicit;if(pm[bp.name])Object.assign(pm[bp.name],bp);}}
      const ifSignals=this._parseInterfaceSignals(bodyStr);
      const prevIf=this.modules[key]||this.unresolvedModules[key];
      delete this.unresolvedModules[key];
      const ifSrc=_origRange(m.index,endIf+12);
      this.modules[key]={name:ifName,filename,params,ports,imports:ifImports,unitImports:[...unitImports],ifSignals,key,packageRefs:this.packageRefs(paramStr+'\n'+portStr+'\n'+bodyStr,{preStripped:true}),isInterface:true,modports,source:ifSrc.text,srcPos:ifSrc.sPos};
      if(prevIf?._savedGroupTemplates)this.modules[key]._savedGroupTemplates=prevIf._savedGroupTemplates;
      if(prevIf?._savedGroupTemplate)this.modules[key]._savedGroupTemplate=prevIf._savedGroupTemplate;
      if(typeof corpus!=='undefined'&&corpus&&typeof corpus.updateModule==='function')corpus.updateModule(key,this.modules[key]);
      // [v3.7.1 P0-1] Migrate instantiated interface cards on reload / define reparse (preserving modport ports & wires)
      if(prevIf&&typeof instances!=='undefined'&&instances){
        const effectiveIfPorts=ports.map(p=>({...p,dimensions:[...(p.dimensions||[])],cooccurInsts:[...(p.cooccurInsts||[])]}));
        const seenIfPortNames=new Set(effectiveIfPorts.map(p=>p.name));
        for(const [mpName,sigs] of Object.entries(modports||{})){
          if(seenIfPortNames.has(mpName))continue;
          seenIfPortNames.add(mpName);
          effectiveIfPorts.push({name:mpName,direction:'interface',width:'',dimensions:[],isClk:false,isRst:false,ifType:ifName,ifModport:mpName,ifSigs:sigs});
        }
        const newPorts=new Set(effectiveIfPorts.map(p=>p.name));
        const newParamDefs={};
        for(const p of params)if(!p.isLocal)newParamDefs[p.name]=p.default||p.value||'';
        const oldParamDefs={};
        for(const p of (prevIf.params||[]))if(!p.isLocal)oldParamDefs[p.name]=p.default||p.value||'';
        for(const inst of Object.values(instances)){
          if(inst.moduleKey!==key)continue;
          const oldPortNames=new Set((inst.ports||[]).map(p=>p.name));
          const nextParams={};
          for(const [pk,defVal] of Object.entries(newParamDefs)){
            const curVal=inst.params?.[pk];
            nextParams[pk]=(curVal===undefined||curVal===oldParamDefs[pk])?defVal:curVal;
          }
          inst.params=nextParams;
          inst.ports=JSON.parse(JSON.stringify(effectiveIfPorts));
          if(typeof _cleanDirectionBindings==='function')for(const p of inst.ports)_cleanDirectionBindings(inst,p.name,p.direction);
          inst.portGroups=(inst.portGroups||[]).filter(g=>{
            g.portNames=(g.portNames||[]).filter(n=>newPorts.has(n));
            return g.portNames.length>=2||g._userCreated;
          });
          inst.clocks=(inst.clocks||[]).filter(n=>newPorts.has(n));
          inst.resets=(inst.resets||[]).filter(n=>newPorts.has(n));
          inst.ungroupedPorts=(inst.ungroupedPorts||[]).filter(n=>newPorts.has(n));
          if(inst.clockGroups){
            inst.clockGroups=inst.clockGroups.map(g=>({...g,portNames:(g.portNames||[]).filter(n=>newPorts.has(n))})).filter(g=>g.portNames.length>=2);
            if(inst.clockGroups.length===0)inst.clockGroups=null;
          }
          if(inst.resetGroups){
            inst.resetGroups=inst.resetGroups.map(g=>({...g,portNames:(g.portNames||[]).filter(n=>newPorts.has(n))})).filter(g=>g.portNames.length>=2);
            if(inst.resetGroups.length===0)inst.resetGroups=null;
          }
          for(const prop of ['_ties','_tiesKind','_exposeTop','_constSlices','_dstDefaultFill','_sliceTopTies','_portOverrides']){
            if(!inst[prop])continue;
            for(const pn of Object.keys(inst[prop]))if(!newPorts.has(pn))delete inst[prop][pn];
          }
          if(typeof connections!=='undefined'){
            for(let ci=connections.length-1;ci>=0;ci--){
              const c=connections[ci];
              if((c.srcInst===inst.id&&!newPorts.has(c.srcPort))||(c.dstInst===inst.id&&!newPorts.has(c.dstPort))){
                if(typeof selectedConnId!=='undefined'&&selectedConnId===c.id)selectedConnId=null;
                connections.splice(ci,1);
                if(c.dstSlice&&typeof _cleanupOrphanConstSlices==='function')_cleanupOrphanConstSlices(c.dstInst,c.dstPort);
              }
            }
          }
          inst.invalidateMeta?.();
          for(const np of inst.ports){
            if(oldPortNames.has(np.name))continue;
            if((inst.portGroups||[]).some(g=>(g.portNames||[]).includes(np.name)))continue;
            if(np.direction==='interface'){if(!inst.ungroupedPorts.includes(np.name))inst.ungroupedPorts.push(np.name);}
            else if(np.isClk){if(!inst.clocks.includes(np.name))inst.clocks.push(np.name);}
            else if(np.isRst){if(!inst.resets.includes(np.name))inst.resets.push(np.name);}
            else if(!inst.ungroupedPorts.includes(np.name))inst.ungroupedPorts.push(np.name);
          }
          const assigned=new Set([...(inst.portGroups||[]).flatMap(g=>g.portNames||[]),...inst.clocks,...inst.resets]);
          inst.ungroupedPorts=[...new Set(inst.ungroupedPorts.filter(n=>!assigned.has(n)))];
          inst._subGroupClkRst?.();
        }
      }
    }
  }
  computeModulePortDiff(oldPorts,newPorts){
    const oldMap=new Map((oldPorts||[]).map(p=>[p.name,p]));
    const newMap=new Map((newPorts||[]).map(p=>[p.name,p]));
    const added=[],removed=[],widthChanged=[],dirChanged=[];
    for(const [nm,np] of newMap.entries()){
      if(!oldMap.has(nm)){added.push(np);continue;}
      const op=oldMap.get(nm);
      if((op.width||'')!==(np.width||''))widthChanged.push({name:nm,oldWidth:op.width||'',newWidth:np.width||''});
      if(op.direction!==np.direction)dirChanged.push({name:nm,oldDir:op.direction,newDir:np.direction});
    }
    for(const [nm,op] of oldMap.entries()){
      if(!newMap.has(nm))removed.push(op);
    }
    return {added,removed,widthChanged,dirChanged};
  }
  suggestPortRebinds(inst,removedPorts,addedPorts){
    const out={};
    const usedAdded=new Set();
    const flipDir=d=>d==='input'?'output':(d==='output'?'input':d);
    const _canonToks=nm=>{
      const raw=(typeof _tokenize==='function'?_tokenize(nm):String(nm||'').toLowerCase().split('_').filter(Boolean));
      return raw.map(t=>(typeof _TOKEN_CANONICAL!=='undefined'&&_TOKEN_CANONICAL[t])||(typeof _TOKEN_ABBREV!=='undefined'&&_TOKEN_ABBREV[t])||t);
    };
    for(const rp of (removedPorts||[])){
      const cands=[];
      const aCanon=_canonToks(rp.name).join('_');
      for(const ap of (addedPorts||[])){
        if(ap.direction!==rp.direction)continue;
        let score=0;
        if(typeof matcher!=='undefined'&&typeof matcher.scorePortPair==='function'){
          const dummyAdded={...ap,direction:flipDir(ap.direction)};
          const res=matcher.scorePortPair(inst,rp,inst,dummyAdded,{});
          score=isFinite(res.score)?res.score:0;
        }
        // Boost close lexical & canonical/abbreviation renames (e.g. pkt_valid <-> pkt_vld, tx_data -> tx_dat)
        const aL=rp.name.toLowerCase(),bL=ap.name.toLowerCase();
        let lcp=0;const minL=Math.min(aL.length,bL.length);
        while(lcp<minL&&aL[lcp]===bL[lcp])lcp++;
        const aFlat=aL.replace(/_/g,''),bFlat=bL.replace(/_/g,'');
        const flatMatch=aFlat===bFlat?92:0;
        const bCanon=_canonToks(ap.name).join('_');
        const canonMatch=(aCanon&&aCanon===bCanon)?90:0;
        const pfxScore=Math.round((lcp/Math.max(1,Math.max(aL.length,bL.length)))*85)+((rp.width||'')===(ap.width||'')?10:0);
        score=Math.max(score,flatMatch,canonMatch,pfxScore);
        cands.push({name:ap.name,score});
      }
      cands.sort((a,b)=>b.score-a.score);
      const topCand=cands.find(c=>!usedAdded.has(c.name)&&c.score>=70)||null;
      const runnerUp=topCand?cands.find(c=>c.name!==topCand.name&&!usedAdded.has(c.name)):null;
      const clearWinner=topCand&&(!runnerUp||(topCand.score-runnerUp.score)>=15)?topCand:null;
      if(clearWinner)usedAdded.add(clearWinner.name);
      out[rp.name]={best:clearWinner?clearWinner.name:'',score:clearWinner?clearWinner.score:(cands[0]?.score||0),candidates:cands};
    }
    return out;
  }
  applyPortRebindMap(inst,renameMap){
    if(!inst||!renameMap)return;
    const entries=Object.entries(renameMap).filter(([o,n])=>o&&n&&o!==n);
    if(!entries.length)return;
    const map=new Map(entries);
    if(typeof connections!=='undefined'){
      for(const c of connections){
        if(c.srcInst===inst.id&&map.has(c.srcPort))c.srcPort=map.get(c.srcPort);
        if(c.dstInst===inst.id&&map.has(c.dstPort))c.dstPort=map.get(c.dstPort);
      }
    }
    for(const prop of ['_ties','_tiesKind','_exposeTop','_constSlices','_dstDefaultFill','_sliceTopTies','_portOverrides']){
      if(!inst[prop])continue;
      for(const [o,n] of entries){
        if(Object.prototype.hasOwnProperty.call(inst[prop],o)){
          inst[prop][n]=inst[prop][o];
          delete inst[prop][o];
        }
      }
    }
    for(const g of (inst.portGroups||[])){
      g.portNames=(g.portNames||[]).map(pn=>map.get(pn)||pn);
      if(g.sigMap){
        for(const [o,n] of entries){if(g.sigMap[o]){g.sigMap[n]=g.sigMap[o];delete g.sigMap[o];}}
      }
      if(g.slotMeta?.portSlices){
        for(const [o,n] of entries){if(g.slotMeta.portSlices[o]){g.slotMeta.portSlices[n]=g.slotMeta.portSlices[o];delete g.slotMeta.portSlices[o];}}
      }
    }
    inst.clocks=(inst.clocks||[]).map(pn=>map.get(pn)||pn);
    inst.resets=(inst.resets||[]).map(pn=>map.get(pn)||pn);
    inst.ungroupedPorts=(inst.ungroupedPorts||[]).map(pn=>map.get(pn)||pn);
    if(Array.isArray(inst.clockGroups))for(const g of inst.clockGroups)g.portNames=(g.portNames||[]).map(pn=>map.get(pn)||pn);
    if(Array.isArray(inst.resetGroups))for(const g of inst.resetGroups)g.portNames=(g.portNames||[]).map(pn=>map.get(pn)||pn);
  }
  _findEndmodule(str,start){
    return this._findBlockEnd(str,start,/"|\bendmodule\b/g);
  }
  _findBlockEnd(str,start,re){
    re.lastIndex=start;
    let m;
    while((m=re.exec(str))!==null){
      if(m[0]==='"'){
        let i=m.index+1;
        while(i<str.length){
          if(str[i]==='\\'){i+=2;continue;}
          if(str[i]==='"')break;
          i++;
        }
        re.lastIndex=i+1;
        continue;
      }
      return m.index;
    }
    return -1;
  }
  _findEndinterface(str,start){
    return this._findBlockEnd(str,start,/"|\bendinterface\b/g);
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
        const end=em?(em.index+em[0].length):masked.length;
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
      const headM=stmt.match(/^(?:var\s+)?((?:(?:wire|tri|wand|wor|supply0|supply1)\s+)?(?:(?:logic|reg|bit|byte|shortint|int|longint|integer|time|\w+(?:::\w+)?)\s+)?(?:(?:signed|unsigned)\s+)*)([\s\S]+)$/);
      if(!headM)continue;
      let rawType=headM[1].trim();
      if(!rawType)continue;
      if(/^(?:module|interface|package|class|struct|enum|union|covergroup|constraint|virtual|extern|automatic|static)$/i.test(rawType))continue;
      const peeled=this._peelLeadingBrackets(headM[2]);
      let width=peeled.brackets.map(b=>'['+b.slice(1,-1).trim()+']').join('');
      let varRest=peeled.rest;
      // [v3.7 P1-01] Recover signal name swallowed into rawType on unpacked-only decls like "wire a [3:0];"
      if(!varRest){
        const rec=rawType.match(/^((?:(?:wire|tri|wand|wor|supply0|supply1)\s+)?(?:(?:logic|reg|bit|byte|shortint|int|longint|integer|time)\b)(?:\s+(?:signed|unsigned))*|(?:wire|tri|wand|wor|supply0|supply1)(?:\s+(?:signed|unsigned))*)\s+(\w+)$/i);
        if(!rec)continue;
        rawType=rec[1].trim();
        varRest=rec[2]+(peeled.brackets.length?' '+peeled.brackets.join(''):'');
        width='';
      }
      const cleanType=rawType.replace(/\b(?:wire|reg|logic|tri|wand|wor|bit|signed|unsigned|var)\b/gi,' ').replace(/\s+/g,' ').trim();
      const varList=this._splitComma(varRest);
      for(const v of varList){
        const cleaned=this._stripPortDefaultAssign(v);
        const sp=typeof _splitTrailingBrackets==='function'?_splitTrailingBrackets(cleaned):{head:cleaned,dims:[]};
        const vm=sp.head.match(/^(\w+)$/);
        if(!vm)continue;
        const name=vm[1];
        if(seen.has(name))continue;
        seen.add(name);
        const dims=sp.dims;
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
          const em=er.exec(masked);
          const end=em?(em.index+em[0].length):masked.length;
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
    let afterType=body.replace(/^(?:(?:automatic|static|integer|int|longint|shortint|byte|real|realtime|signed|unsigned|logic|bit|reg|string|\w+::\w+)(?:\s+|(?=\[)))*/,'');
    const customArrType=afterType.match(/^([A-Za-z_]\w*)\s*(?=\[)/);
    if(customArrType){
      const trial=this._peelLeadingBrackets(afterType.slice(customArrType[0].length));
      if(/^[A-Za-z_]\w*\b/.test(trial.rest))afterType=afterType.slice(customArrType[0].length);
    }
    const peeled=this._peelLeadingBrackets(afterType);
    const m=peeled.rest.match(/^(?:[\w:]+\s+)?(\w+)(?:\s*\[[^\]]*\])*\s*(?:=\s*([\s\S]+))?$/);
    if(m){
      const val=(m[2]||'1').trim();
      const p={name:m[1],default:val,value:val};
      if(local)p.isLocal=true;
      return p;
    }
    return null;
  }
  _peelLeadingBrackets(str){
    let s=String(str||'').trimStart();
    const brackets=[];
    while(s.startsWith('[')){
      const end=this._findBalanced(s,0,'[',']');
      if(end<0)break;
      brackets.push(s.slice(0,end+1));
      s=s.slice(end+1).trimStart();
    }
    return {brackets,rest:s};
  }
  _splitComma(str,keepEmpty=false){
    const parts=[];let d=0,start=0,inStr=false,esc=false;
    for(let i=0;i<str.length;i++){
      const c=str[i];
      if(inStr){
        if(esc){esc=false;continue;}
        if(c==='\\'){esc=true;continue;}
        if(c==='"')inStr=false;
        continue;
      }
      if(c==='"'){inStr=true;continue;}
      if(c==='('||c==='['||c==='{')d++;
      else if(c===')'||c===']'||c==='}'){if(d>0)d--;}
      else if(c===','&&d===0){parts.push(str.substring(start,i));start=i+1;}
    }
    parts.push(str.substring(start));return parts.map(s=>s.trim()).filter(s=>keepEmpty||s);
  }
  // [v3.7 P0-01] Strip top-level default assignment (= expr) only at depth 0, after port name, and never on comparison ops (<=, >=, ==, !=, ===, !==)
  _stripPortDefaultAssign(str){
    const s=String(str||'');
    let par=0,brk=0,brc=0,inStr=false,esc=false;
    for(let i=0;i<s.length;i++){
      const c=s[i];
      if(inStr){
        if(esc){esc=false;continue;}
        if(c==='\\'){esc=true;continue;}
        if(c==='"')inStr=false;
        continue;
      }
      if(c==='"'){inStr=true;continue;}
      if(c==='(')par++;
      else if(c===')'){if(par>0)par--;}
      else if(c==='[')brk++;
      else if(c===']'){if(brk>0)brk--;}
      else if(c==='{')brc++;
      else if(c==='}'){if(brc>0)brc--;}
      else if(c==='='&&par===0&&brk===0&&brc===0){
        const prev=i>0?s[i-1]:'';
        const next=i+1<s.length?s[i+1]:'';
        if(prev==='='||prev==='!'||prev==='<'||prev==='>'||next==='='||next==='>')continue;
        const left=s.slice(0,i).trim();
        const sp=typeof _splitTrailingBrackets==='function'?_splitTrailingBrackets(left):{head:left};
        if(/\w$/.test(sp.head))return left;
      }
    }
    return s.trim();
  }
  _parsePortsANSI(headerStr,params,baseIndex=0,knownInterfaces=new Set(),modName=''){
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
        ports.push({name,direction:'interface',width:'',dimensions:[],isClk:false,isRst:false,_srcIdx:absIdx,pragmaBus,_ansiExplicit:true});
        continue;
      }
      const dirMatch=p.match(/^(input|output|inout|ref)\b\s*/i);
      let rest=this._stripPortDefaultAssign(dirMatch?p.slice(dirMatch[0].length).trim():p);
      const sp=typeof _splitTrailingBrackets==='function'?_splitTrailingBrackets(rest):{head:rest,dims:[]};
      const named=sp.head.match(/^([\s\S]*?)(\w+)$/);
      if(!named){
        if(rest&&!/^`/.test(rest)){
          this.parseWarnings.push({file:this._curFile||'',module:modName||'',raw:p.slice(0,120),msg:`Skipped unparseable port declaration in ${modName||this._curFile||'module'}: "${p.slice(0,80)}"`});
        }
        continue;
      }
      const prefix=named[1].trim();
      const name=named[2];
      const dims=sp.dims;
      const ifM=prefix.match(/^(\w+)(?:\.(\w+))?$/);
      if(!dirMatch&&ifM&&(ifM[2]||knownInterfaces.has(ifM[1]))){
        ctx={direction:null,type:'',width:''};
        ports.push({name,direction:'interface',width:'',dimensions:dims,isClk:false,isRst:false,
          ifType:ifM[1],ifModport:ifM[2]||'',_srcIdx:absIdx,pragmaBus,_ansiExplicit:true});
        continue;
      }
      const brackets=(typeof _extractTopBrackets==='function'?_extractTopBrackets(prefix):[]).map(b=>b.inner.trim());
      const strippedPrefix=typeof _stripTopBrackets==='function'?_stripTopBrackets(prefix,' '):prefix.replace(/\[[^\]]+\]/g,' ');
      let type=strippedPrefix.replace(/\b(?:wire|reg|logic|tri|wand|wor|supply0|supply1|signed|unsigned|var)\b/gi,' ').replace(/\s+/g,' ').trim();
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
        isClk:false,isRst:false,_srcIdx:absIdx,pragmaBus,_ansiExplicit:true});
    }
    return ports;
  }
  _parseBodyPortDecls(bodyStr,baseIndex=0,knownInterfaces=new Set(),modName='',pending=null){
    const ports=[];
    let masked=bodyStr;
    for(const [startRe,endRe] of [
      [/\bfunction\b/g,/\bendfunction\b/g],
      [/\btask\b/g,/\bendtask\b/g],
      [/\bgenerate\b/g,/\bendgenerate\b/g],
      [/\bclocking\b/g,/\bendclocking\b/g],
      [/\bproperty\b/g,/\bendproperty\b/g],
      [/\bsequence\b/g,/\bendsequence\b/g],
      [/\bchecker\b/g,/\bendchecker\b/g],
    ]){
      let sm;
      while((sm=startRe.exec(masked))!==null){
        endRe.lastIndex=sm.index+sm[0].length;
        const em=endRe.exec(masked);
        const end=em?(em.index+em[0].length):masked.length;
        masked=masked.slice(0,sm.index)+this._blankPreserve(masked.slice(sm.index,end))+masked.slice(end);
        startRe.lastIndex=end;
      }
    }
    masked=masked.replace(/\bmodport\b[\s\S]*?;/g,m=>this._blankPreserve(m));
    masked=masked.replace(/"(?:\\.|[^"\\])*"/g,m=>this._blankPreserve(m));
    const re=/\b(input|output|inout)\b[^;]*;/g;
    let m;
    while((m=re.exec(masked))!==null){
      const stmt=m[0].replace(/;\s*$/,'');
      const parsed=this._parsePortsANSI(stmt,{},baseIndex+m.index,knownInterfaces,modName);
      for(const p of parsed){ports.push(p);pending?.delete(p.name);}
      if(pending&&!pending.size)break;
    }
    return ports;
  }
  getModules(){return Object.values(this.modules)}
  getModule(key){return this.modules[key]}
  getModuleHierarchy(mods=null){
    const allReal=this.getModules().filter(m=>m&&!m.key?.startsWith('__user__::'));
    const targetList=(mods||allReal).filter(m=>m&&!m.key?.startsWith('__user__::'));
    const fileModCount=new Map();
    const subRefsByFile=new Map();
    const globalUsedBy=new Map();
    for(const m of allReal){
      const fn=m.filename||'';
      fileModCount.set(fn,(fileModCount.get(fn)||0)+1);
      if(!subRefsByFile.has(fn))subRefsByFile.set(fn,new Set());
      const fSet=subRefsByFile.get(fn);
      for(const sm of (m.subModules||[])){
        if(!sm||sm===m.name)continue;
        fSet.add(sm);
        if(!globalUsedBy.has(sm))globalUsedBy.set(sm,new Set());
        globalUsedBy.get(sm).add(m.name);
      }
    }
    const meta=new Map();
    for(const m of targetList){
      const fn=m.filename||'';
      const usedBy=[...(globalUsedBy.get(m.name)||[])].sort();
      const isTop=!m.isInterface&&usedBy.length===0;
      const isFileTop=!m.isInterface&&!(subRefsByFile.get(fn)?.has(m.name));
      const isMultiModFile=(fileModCount.get(fn)||0)>1;
      meta.set(m.key,{isTop,isFileTop,isMultiModFile,usedBy});
    }
    return meta;
  }
  getFileTopMeta(mods=null){return this.getModuleHierarchy(mods);}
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
      mdio:'MDIO_EXT',xgmii:'XGMII',ulpi:'ULPI',utmi:'UTMI+',
      pipe:'PIPE',dpi:'DPI',avalon:'Avalon-MM',avalon_st:'Avalon-ST',
      tilelink:'TileLink',obi:'OBI',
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
  _extractPortLayout(originalContent,ports,preLines=null){
    if(!ports||!ports.length)return [];
    const lines=preLines||originalContent.split(/\r?\n/);
    let lineStarts=null;
    const idxToLine=idx=>{
      if(!lineStarts){
        lineStarts=[0];
        for(let i=0;i<originalContent.length;i++)if(originalContent[i]==='\n')lineStarts.push(i+1);
      }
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
      ports[i].lineNo=ports[i]._lineNo!=null?ports[i]._lineNo:(ports[i]._srcIdx!=null?idxToLine(ports[i]._srcIdx):i+1);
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
  _scanSubModulesOnly(bodyStr,knownModNames=null,opts={}){
    const subModules=new Set();
    if(!bodyStr)return [];
    const _SV_GATE_PRIMS=new Set(['and','nand','or','nor','xor','xnor','buf','not','bufif0','bufif1','notif0','notif1','pullup','pulldown','nmos','pmos','cmos','rnmos','rpmos','rcmos','tran','rtran','tranif0','tranif1','rtranif0','rtranif1']);
    const kwSkip=new Set(['module','endmodule','if','else','for','while','case','casex','casez','endcase',
      'always','always_ff','always_comb','always_latch','assign','begin','end','function','endfunction',
      'task','endtask','generate','endgenerate','initial','localparam','parameter','wire','reg','logic',
      'input','output','inout','return','assert','cover','assume','property','sequence','typedef','struct',
      'enum','union','interface','modport','import','export','package','class','virtual','static','automatic']);
    const _DECL_PRE_KW=new Set(['function','task','typedef','class','extern','virtual','pure']);
    const _isWordCh=c=>!!c&&/[A-Za-z0-9_$]/.test(c);
    const _hasDeclPrev=(str,idx)=>{
      const m=str.slice(Math.max(0,idx-32),idx).match(/\b([A-Za-z_]\w*)\s*$/);
      return !!(m&&_DECL_PRE_KW.has(m[1]));
    };
    const _hasInstTerm=(str,closeIdx)=>{
      let p=closeIdx+1;
      while(p<str.length&&/\s/.test(str[p]))p++;
      return str[p]===';'||str[p]===',';
    };
    // [micas #6 + mica3 1.1 + v3.7.1 P1-11/P2-7] Fast targeted scan for >512KB bodies or explicit targetedOnly using indexOf
    if((opts.targetedOnly||bodyStr.length>512*1024)&&knownModNames&&knownModNames.size>0){
      const instSticky=/([A-Za-z_]\w*)\s*(?:\[[^\]]*\]\s*)*\(/y;
      for(const modT of knownModNames){
        if(!modT||kwSkip.has(modT)||_SV_GATE_PRIMS.has(modT))continue;
        let searchFrom=0;
        while(searchFrom<bodyStr.length){
          const idx=bodyStr.indexOf(modT,searchFrom);
          if(idx<0)break;
          searchFrom=idx+modT.length;
          if((idx>0&&_isWordCh(bodyStr[idx-1]))||_isWordCh(bodyStr[searchFrom]))continue;
          if(_hasDeclPrev(bodyStr,idx))continue;
          let pos=searchFrom;
          while(pos<bodyStr.length&&/\s/.test(bodyStr[pos]))pos++;
          if(bodyStr[pos]==='#'){
            pos++;
            while(pos<bodyStr.length&&/\s/.test(bodyStr[pos]))pos++;
            if(bodyStr[pos]!=='(')continue;
            const pEnd=this._findBalanced(bodyStr,pos,'(',')');
            if(pEnd<0)continue;
            pos=pEnd+1;
            while(pos<bodyStr.length&&/\s/.test(bodyStr[pos]))pos++;
          }
          instSticky.lastIndex=pos;
          const instM=instSticky.exec(bodyStr);
          if(!instM||kwSkip.has(instM[1]))continue;
          const openIdx=pos+instM[0].length-1;
          const closeIdx=this._findBalanced(bodyStr,openIdx,'(',')');
          if(closeIdx<0||!_hasInstTerm(bodyStr,closeIdx))continue;
          subModules.add(modT);
          break;
        }
      }
      return [...subModules];
    }
    const scanStr=bodyStr.length>512*1024?bodyStr.slice(0,512*1024):bodyStr;
    const headRe=/\b([A-Za-z_]\w*)\s*(#)?/g;
    let im;
    while((im=headRe.exec(scanStr))!==null){
      const modT=im[1];
      if(kwSkip.has(modT)||_SV_GATE_PRIMS.has(modT)||_hasDeclPrev(scanStr,im.index))continue;
      let pos=im.index+im[0].length;
      if(im[2]==='#'){
        while(pos<scanStr.length&&/\s/.test(scanStr[pos]))pos++;
        if(scanStr[pos]!=='(')continue;
        const pEnd=this._findBalanced(scanStr,pos,'(',')');
        if(pEnd<0)continue;
        pos=pEnd+1;
      }
      while(pos<scanStr.length&&/\s/.test(scanStr[pos]))pos++;
      const instSticky=/([A-Za-z_]\w*)\s*(?:\[[^\]]*\]\s*)*\(/y;
      instSticky.lastIndex=pos;
      const instM=instSticky.exec(scanStr);
      if(!instM)continue;
      const instN=instM[1];
      if(kwSkip.has(instN))continue;
      const openIdx=pos+instM[0].length-1;
      const closeIdx=this._findBalanced(scanStr,openIdx,'(',')');
      if(closeIdx<0||!_hasInstTerm(scanStr,closeIdx))continue;
      subModules.add(modT);
      headRe.lastIndex=closeIdx+1;
    }
    return [...subModules];
  }
  _scanModuleBody(bodyStr,ports){
    const subModules=new Set();
    if(!bodyStr)return [];
    if(!ports?.length)return this._scanSubModulesOnly(bodyStr);
    const portMap=new Map();
    let nonInfraTotal=0;
    const _isInfraName=nm=>/(?:^|_)(?:clk|clock|aclk|pclk|hclk|rst|reset|arst|srst|aresetn|presetn|hresetn)(?:$|_|\d)/i.test(nm);
    for(const p of ports){
      portMap.set(p.name,p);
      p.bodyPolarity=null;
      p.cooccurInsts=[];
      p.subInstId=null;
      p.isPassthrough=false;
      if(!_isInfraName(p.name))nonInfraTotal++;
    }
    const cooccurSets=new Map();
    const _SKIP_SUB_RE=/(?:assert|sva|chk|checker|cov|coverage|mon|monitor|bind)/i;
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
    // 2. [D4 + v3 #12 + mica3 1.1] Sub-module instantiation co-occurrence scan (supports array & positional insts, excludes gate primitives)
    const _SV_GATE_PRIMS=new Set(['and','nand','or','nor','xor','xnor','buf','not','bufif0','bufif1','notif0','notif1','pullup','pulldown','nmos','pmos','cmos','rnmos','rpmos','rcmos','tran','rtran','tranif0','tranif1','rtranif0','rtranif1']);
    const kwSkip=new Set(['module','endmodule','if','else','for','while','case','casex','casez','endcase',
      'always','always_ff','always_comb','always_latch','assign','begin','end','function','endfunction',
      'task','endtask','generate','endgenerate','initial','localparam','parameter','wire','reg','logic',
      'input','output','inout','return','assert','cover','assume','property','sequence','typedef','struct',
      'enum','union','interface','modport','import','export','package','class','virtual','static','automatic']);
    const _DECL_PRE_KW=new Set(['function','task','typedef','class','extern','virtual','pure']);
    const headRe=/\b([A-Za-z_]\w*)\s*(#)?/g;
    let im;
    while((im=headRe.exec(bodyStr))!==null){
      const modT=im[1];
      if(kwSkip.has(modT)||_SV_GATE_PRIMS.has(modT))continue;
      const preM=bodyStr.slice(Math.max(0,im.index-32),im.index).match(/\b([A-Za-z_]\w*)\s*$/);
      if(preM&&_DECL_PRE_KW.has(preM[1]))continue;
      let pos=im.index+im[0].length;
      if(im[2]==='#'){
        while(pos<bodyStr.length&&/\s/.test(bodyStr[pos]))pos++;
        if(bodyStr[pos]!=='(')continue;
        const pEnd=this._findBalanced(bodyStr,pos,'(',')');
        if(pEnd<0)continue;
        pos=pEnd+1;
      }
      while(pos<bodyStr.length&&/\s/.test(bodyStr[pos]))pos++;
      // [mica3 #7 + mica3 1.1] Sticky regex supporting optional instance array dims (e.g. u_sub [3:0] (...))
      const instSticky=/([A-Za-z_]\w*)\s*(?:\[[^\]]*\]\s*)*\(/y;
      instSticky.lastIndex=pos;
      const instM=instSticky.exec(bodyStr);
      if(!instM)continue;
      const instN=instM[1];
      if(kwSkip.has(instN))continue;
      const openIdx=pos+instM[0].length-1;
      const closeIdx=this._findBalanced(bodyStr,openIdx,'(',')');
      if(closeIdx<0)continue;
      let termPos=closeIdx+1;
      while(termPos<bodyStr.length&&/\s/.test(bodyStr[termPos]))termPos++;
      if(bodyStr[termPos]!==';'&&bodyStr[termPos]!==',')continue;
      const connStr=bodyStr.slice(openIdx+1,closeIdx);
      subModules.add(modT);
      if(!connStr.includes('.')){headRe.lastIndex=closeIdx+1;continue;}
      // [v3.7 P1-14] Skip assertion/checker/coverage/monitor sub-instances and mega-wrapper >60% coverage pollution
      if(!_SKIP_SUB_RE.test(modT)&&!_SKIP_SUB_RE.test(instN)){
        const portConnRe=/\.\w+\s*\(([^)]*)\)/g;
        let pm;
        const hitPorts=new Set();
        let hitNonInfra=0;
        while((pm=portConnRe.exec(connStr))!==null){
          const ids=pm[1].match(/\b[A-Za-z_]\w*\b/g)||[];
          for(const id of ids){
            if(portMap.has(id)&&!hitPorts.has(id)){
              hitPorts.add(id);
              if(!_isInfraName(id))hitNonInfra++;
            }
          }
        }
        const overCovered=nonInfraTotal>=12&&(hitNonInfra/nonInfraTotal)>0.6;
        if(hitPorts.size>=2&&!overCovered){
          for(const pn of hitPorts){
            if(!cooccurSets.has(pn))cooccurSets.set(pn,new Set());
            cooccurSets.get(pn).add(instN);
          }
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
    return [...subModules];
  }
  _buildSourceGroups(originalContent,ports){
    return this._extractPortLayout(originalContent,ports);
  }
}
