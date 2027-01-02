// ====== utils.js ======
// ============================================================
function escHtml(s){return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;')}
function _escJsAttr(s){return escHtml(String(s).replace(/\\/g,'\\\\').replace(/'/g,"\\'"));}
// [v3.7.2 P1-3] SSOT port type & built-in integer width helpers
const _SV_ID_RE=/^[A-Za-z_][A-Za-z0-9_$]*$/;
const _SV_NET_TYPE_KW_RE=/\b(?:wire|reg|logic|bit|byte|shortint|int|integer|longint|tri|wand|wor|supply0|supply1|signed|unsigned|var)\b/gi;
const _SV_BUILTIN_INT_BITS={byte:8,shortint:16,int:32,integer:32,longint:64};
function _parseTopParamsText(text){
  const map=new Map();
  for(const raw of String(text||'').split(/\r?\n/)){
    const line=raw.trim();if(!line||line.startsWith('//'))continue;
    const m=line.match(/^([A-Za-z_][A-Za-z0-9_$]*)\s*=\s*(.+)$/);
    if(m)map.set(m[1],{name:m[1],default:m[2].trim()});
  }
  return [...map.values()];
}
function _builtinTypeBits(raw){
  if(!raw)return null;
  const clean=String(raw).replace(/\b(?:wire|reg|logic|bit|tri|wand|wor|supply0|supply1|signed|unsigned|var)\b/gi,' ').replace(/\s+/g,' ').trim();
  return _SV_BUILTIN_INT_BITS[clean]||null;
}
function _hasMultiBitElement(port){
  return !!port?.type&&(_builtinTypeBits(port.type)>1||
    (typeof parser!=='undefined'&&parser.getStruct?.(port.type)?.totalBits>1));
}
function _normalizePortType(raw){
  const nt=String(raw||'').replace(_SV_NET_TYPE_KW_RE,' ').replace(/\s+/g,' ').trim();
  if(!nt)return '';
  const st=typeof parser!=='undefined'&&typeof parser.getStruct==='function'?parser.getStruct(nt):null;
  return st?(st.pkgName?`${st.pkgName}::${st.name}`:st.name):nt;
}
function _preservePortTypeForSlice(port, sliceStr){
  if(!port||!port.type)return '';
  const intB=typeof _builtinTypeBits==='function'?_builtinTypeBits(port.type):null;
  if(intB){
    // 未切片保留内置整型（如 int/byte）；若做了位切片则退化为无类型向量
    if(!sliceStr)return String(port.type).replace(/\b(?:wire|reg|logic|tri|wand|wor|supply0|supply1|var)\b/gi,' ').replace(/\s+/g,' ').trim();
    const segs=typeof _extractTopBrackets==='function'?_extractTopBrackets(String(sliceStr)).length:0;
    const wBrs=port.width&&typeof _extractTopBrackets==='function'?_extractTopBrackets(port.width).length:0;
    const dimCnt=(port.dimensions?.length||0)+wBrs;
    return segs>dimCnt?'':String(port.type).replace(/\b(?:wire|reg|logic|tri|wand|wor|supply0|supply1|var)\b/gi,' ').replace(/\s+/g,' ').trim();
  }
  return typeof _effectiveSlicedType==='function'?_effectiveSlicedType(port,sliceStr):(sliceStr?'':(port.type||''));
}
function _effectiveSlicedType(port,sliceStr){
  const nt=_normalizePortType(port?.type);
  if(!nt||!sliceStr)return nt;
  if(typeof parser!=='undefined'&&typeof parser.getStruct==='function'&&parser.getStruct(port.type)){
    const segs=typeof _extractTopBrackets==='function'?_extractTopBrackets(String(sliceStr)).length:0;
    const wBrs=port?.width&&typeof _extractTopBrackets==='function'?_extractTopBrackets(port.width).length:0;
    const dimCnt=(port?.dimensions?.length||0)+wBrs;
    if(segs>dimCnt)return '';
  }
  return nt;
}
// [v3.6 2.1 + P0-03] Queued IP Reload Diff & Re-bind Modal (defers cleanup until Apply/Skip)
const _reloadDiffQueue=[];
let _reloadDiffActive=false;
function _drainReloadDiffQueue(){
  if(_reloadDiffActive||!_reloadDiffQueue.length)return;
  _reloadDiffActive=true;
  const item=_reloadDiffQueue.shift();
  const {modName,instList,diff,onFinalize}=item;
  let finalized=false;
  const finish=(rmap,reboundCnt=0)=>{
    if(finalized)return;
    finalized=true;
    if(typeof onFinalize==='function')onFinalize(rmap);
    if(typeof refreshConnectionWarnings==='function')refreshConnectionWarnings();
    if(typeof renderAllInstances==='function')renderAllInstances();
    if(typeof updateProps==='function')updateProps();
    if(typeof scanErrors==='function')scanErrors();
    if(reboundCnt>0)toast(`Re-bound ${reboundCnt} renamed port(s) on ${modName}`,'success');
    _reloadDiffActive=false;
    _drainReloadDiffQueue();
  };
  if(typeof showModal!=='function'||!instList?.length){finish(null);return;}
  const sug=parser.suggestPortRebinds(instList[0],diff.removed,diff.added);
  const rows=diff.removed.map(rp=>{
    const info=sug[rp.name]||{best:'',candidates:[]};
    const opts=[`<option value="">— Drop connection/tie —</option>`]
      .concat(diff.added.filter(ap=>ap.direction===rp.direction).map(ap=>{
        const sc=info.candidates.find(c=>c.name===ap.name)?.score||0;
        return `<option value="${escHtml(ap.name)}" ${info.best===ap.name?'selected':''}>${escHtml(ap.name)}${sc?` (${sc})`:''}</option>`;
      })).join('');
    return `<tr><td style="padding:3px 6px;font-family:monospace;color:var(--danger)">${escHtml(rp.name)}</td><td style="padding:3px 6px">→</td><td style="padding:3px 6px"><select data-rebind-old="${escHtml(rp.name)}" style="width:100%;font-size:11px;background:var(--bg1);color:var(--text);border:1px solid var(--border);border-radius:3px;padding:2px 4px">${opts}</select></td></tr>`;
  }).join('');
  const body=`<div style="font-size:11px;margin-bottom:8px">Module <b>${escHtml(modName)}</b> reloaded (+${diff.added.length} added, -${diff.removed.length} removed, ${diff.widthChanged.length} width changed, ${diff.dirChanged.length} dir changed).</div>
    <table style="width:100%;border-collapse:collapse;font-size:11px"><thead><tr><th style="text-align:left;padding:3px 6px">Removed Port</th><th></th><th style="text-align:left;padding:3px 6px">Re-bind To</th></tr></thead><tbody>${rows}</tbody></table>`;
  const actions=`<button class="mica-btn accent" id="btn-rebind-apply">✅ Apply Re-bind</button><button class="mica-btn ghost" id="btn-rebind-skip">Skip</button>`;
  const ov=showModal(`🔄 IP Reload Diff & Re-bind: ${modName}`,body,actions);
  document.getElementById('btn-rebind-apply')?.addEventListener('click',function(){
    const overlay=this.closest('.modal-overlay');
    const rmap={};
    const seenNew=new Set();
    let dupTarget=null;
    overlay?.querySelectorAll('select[data-rebind-old]').forEach(sel=>{
      if(!sel.value)return;
      if(seenNew.has(sel.value))dupTarget=sel.value;
      seenNew.add(sel.value);
      rmap[sel.dataset.rebindOld]=sel.value;
    });
    if(dupTarget){
      if(typeof toast==='function')toast(`Multiple removed ports cannot re-bind to the same target "${dupTarget}"`,'error');
      return;
    }
    const cnt=Object.keys(rmap).length;
    overlay?.remove();
    finish(cnt>0?rmap:null,cnt);
  });
  document.getElementById('btn-rebind-skip')?.addEventListener('click',function(){
    this.closest('.modal-overlay')?.remove();
    finish(null,0);
  });
  if(ov){
    const obs=new MutationObserver(()=>{if(!document.body.contains(ov)){obs.disconnect();finish(null,0);}});
    obs.observe(document.body,{childList:true});
  }
}
function showReloadDiffModal(modName,instList,diff,onFinalize){
  _reloadDiffQueue.push({modName,instList,diff,onFinalize});
  _drainReloadDiffQueue();
}
function _extractTopBrackets(str){
  const s=String(str||'');
  const out=[];
  let depth=0,start=-1;
  for(let i=0;i<s.length;i++){
    const ch=s[i];
    if(ch==='['){
      if(depth===0)start=i;
      depth++;
    }else if(ch===']'){
      if(depth>0){
        depth--;
        if(depth===0&&start>=0){
          out.push({raw:s.slice(start,i+1),inner:s.slice(start+1,i),start,end:i+1});
          start=-1;
        }
      }
    }
  }
  return out;
}
function _stripTopBrackets(str,repl=' '){
  const s=String(str||'');
  const brs=_extractTopBrackets(s);
  if(!brs.length)return s;
  let res='',pos=0;
  for(const b of brs){
    res+=s.slice(pos,b.start)+repl;
    pos=b.end;
  }
  return res+s.slice(pos);
}
function _splitTopColon(str){
  const s=String(str||'');
  let bd=0,pd=0,cd=0,q=0;
  for(let i=0;i<s.length;i++){
    const ch=s[i];
    if(ch==='[')bd++;
    else if(ch===']'&&bd>0)bd--;
    else if(ch==='(')pd++;
    else if(ch===')'&&pd>0)pd--;
    else if(ch==='{')cd++;
    else if(ch==='}'&&cd>0)cd--;
    else if(ch==='?'&&bd===0&&pd===0&&cd===0)q++;
    else if(ch===':'&&s[i+1]===':'){i++;continue;}
    else if(ch===':'&&(s[i-1]==='+'||s[i-1]==='-')&&bd===0&&pd===0&&cd===0){continue;}
    else if(ch===':'&&bd===0&&pd===0&&cd===0){
      if(q>0){q--;continue;}
      return [s.slice(0,i).trim(),s.slice(i+1).trim()];
    }
  }
  return null;
}
function _splitTrailingBrackets(str){
  let s=String(str||'').trimEnd();
  const dims=[];
  while(s.endsWith(']')){
    let depth=0,start=-1;
    for(let i=s.length-1;i>=0;i--){
      const ch=s[i];
      if(ch===']')depth++;
      else if(ch==='['){
        depth--;
        if(depth===0){start=i;break;}
      }
    }
    if(start<0)break;
    dims.unshift(s.slice(start+1,s.length-1).trim());
    s=s.slice(0,start).trimEnd();
  }
  return {head:s,dims};
}
function _isValidSliceExpr(str){
  const s=String(str||'').trim();
  if(!s)return false;
  const brs=_extractTopBrackets(s);
  if(!brs.length)return false;
  let pos=0;
  for(const b of brs){
    if(s.slice(pos,b.start).trim()!=='')return false;
    if(!b.inner.trim())return false;
    pos=b.end;
  }
  return s.slice(pos).trim()==='';
}
function _micaFileOrder(nm,txt,preStripped=false){
  if(/\.(?:svh|vh|h)$/i.test(nm))return 0;
  if(/\.json$/i.test(nm))return 5;
  const raw=String(txt||'');
  const s=preStripped?raw:(typeof parser!=='undefined'&&typeof parser._stripCommentsPreserve==='function')
    ?parser._stripCommentsPreserve(raw)
    :raw.replace(/"(?:\\.|[^"\\])*"|\/\/[^\n]*|\/\*[\s\S]*?\*\//g,m=>(m[0]==='"'?m:' '));
  // Keep leading whitespace on one line: comment masking can leave megabytes
  // of blank lines, where multiline ^\s* would repeatedly scan the suffix.
  const hasMod=/^[ \t]*(?:module|macromodule)\s+(?:(?:automatic|static)\s+)?\w+/m.test(s);
  const hasIf=/^[ \t]*interface\s+(?:(?:automatic|static)\s+)?\w+/m.test(s);
  if(hasMod)return 4;
  if(hasIf)return 3;
  return /^[ \t]*package\s+(?:(?:automatic|static)\s+)?\w+/m.test(s)?2:1;
}
// Stable file-kind ordering is a fallback. Explicit dependencies take priority
// even for mixed package/module files and $unit declarations importing a package.
function _orderRtlEntries(entries,getName=e=>e[0],getText=e=>e[1]){
  const packages=new Map(),macros=new Map();
  const nodes=entries.map(entry=>{
    const file=getName(entry),text=String(getText(entry)||'');
    if(/\.json$/i.test(file))return {entry,rank:5,deps:[]};
    const clean=parser._stripCommentsPreserve(text).replace(/"(?:\\.|[^"\\])*"/g,' ');
    const rank=_micaFileOrder(file,clean,true);
    const node={entry,rank,deps:[]};
    for(const m of clean.matchAll(/\bpackage\s+(?:(?:automatic|static)\s+)?(\w+)\s*;/g))packages.set(m[1],node);
    if(rank<=2)for(const m of clean.matchAll(/^[ \t]*`define\s+(\w+)/gm))macros.set(m[1],node);
    for(const m of clean.matchAll(/\b(\w+)::|`(?:(?:ifdef|ifndef|elsif)\s+)?(\w+)/g)){
      node.deps.push(m[1]?[packages,m[1]]:[macros,m[2]]);
    }
    return node;
  });
  const seen=new Set(),ordered=[];
  const visit=node=>{
    if(!node||seen.has(node))return;
    seen.add(node);
    for(const [providers,name] of node.deps)visit(providers.get(name));
    ordered.push(node.entry);
  };
  nodes.sort((a,b)=>a.rank-b.rank).forEach(visit);
  return ordered;
}
function highlightSV(el,code){
  if(!el)return;
  if(!code){el.innerHTML='<span class="no-content">No source available.</span>';return;}
  if(el.dataset.needsHighlight==='0'&&el.textContent===code)return;
  delete el.dataset.needsHighlight;
  const seq=(el._hlSeq=(el._hlSeq||0)+1);
  el.textContent=code;
  if(code.length>200000){el.dataset.needsHighlight='0';return;}
  requestAnimationFrame(()=>{
    requestAnimationFrame(()=>{
      if(el._hlSeq!==seq)return;
      if(typeof Prism==='undefined')return;
      const lang=Prism.languages.verilog||Prism.languages.clike;
      el.innerHTML=Prism.highlight(code,lang,'verilog');
      el.dataset.needsHighlight='0';
    });
  });
}
let _micaPreview=false;
function toast(msg,type='info',duration=2500){
  if(_micaPreview)return;
  if(typeof document==='undefined')return;
  const t=document.getElementById('toast');
  if(!t)return;
  t.textContent=msg;t.className=type+' show';
  clearTimeout(t._tid);t._tid=setTimeout(()=>t.className='',duration);
}
const _TIPS=[
  'Tip: Drag a module from the module list onto the canvas to instantiate it',
  'Tip: Ctrl+click instances to select multiple at once',
  'Tip: Drag a group header from one instance to another to auto-connect all ports',
  'Tip: Ctrl+G runs auto-group on selected instances',
  'Tip: Press Delete to remove selected connections or instances',
  'Tip: Press Escape to cancel a connection you\'re drawing',
  'Tip: Ctrl+D to duplicate the selected instance',
  'Tip: Ctrl+A to select all instances on the canvas',
  'Tip: Right-click an instance for quick actions (Duplicate, Auto Group, Delete)',
  'Tip: Right-click a connected port dot to jump to the connected instance',
  'Tip: Right-click a waypoint dot to delete it; drag it to continue the route',
  'Tip: Use the bus connection panel to filter, batch-add, or recover connections',
  'Tip: Select two instances and click Auto Connect to connect ports',
  'Tip: Ctrl+click modules in the list to drag multiple onto the canvas',
  'Tip: Drag the corner handles of a wrapper to resize it',
  'Tip: Click the minimap to quickly navigate to any area of the canvas',
  'Tip: Custom protocols can be defined in Configuration → Custom Protocol',
  'Tip: Export modes: Auto exports ZIP (.sv + .mica.json); switch to Single for a bare .sv file',
  'Tip: Channel-aware splitting separates AXI write (WR) and read (RD) channels',
  'Tip: Click Auto Layout in the toolbar to arrange instances',
  'Tip: Drag a port onto a user module\'s drop area to auto-create and connect',
  'Tip: Ctrl+scroll zooms, Shift+scroll pans horizontally',
  'Tip: Click a wrapper in the Outline panel to expand/collapse its children',
  'Tip: Use Ctrl+Z to undo the last action, Ctrl+Y to redo',
  'Tip: Click a module in the module list to view its RTL source',
  'Tip: Tie values let you set unconnected inputs to 0, 1, top-level, or user-defined',
  'Tip: User-defined modules can be spliced into existing connections',
  'Tip: Drag the bottom panel resizer to resize the source/view area',
  'Tip: Protocol groups show role (master/slave/monitor) — use it for correct auto-connect',
  'Tip: Click the 🧹 Clear button in the tie section to remove all ties',
  'Tip: The minimap shows a live preview — green dots are connected ports',
  'Tip: Use the bus connection panel\'s filter to quickly find specific signals',
  'Tip: Save and Load your workspace as JSON to resume later',
  'Tip: Select instances and click Add Wrap to group them into a sub-module',
  'Tip: Toggle all port groups expanded or collapsed with the Toggle All Groups button',
  'Tip: Switch to Select mode to draw a selection rectangle around instances',
  'Tip: Click Fit to view to zoom the canvas to show all instances',
  'Tip: Type in the module filter to quickly find modules by name',
  'Tip: Switch between Source, Output, Outline, Log, and Errors tabs in the bottom panel',
  'Tip: Switch between Dark and Light themes in Configuration',
  'Tip: Toggle the background grid on or off in Configuration',
  'Tip: Configure top-level port naming in Configuration → Top Signal Arrangement',
  'Tip: Check the Errors tab for validation warnings before export',
  'Tip: Click the MICA logo in the toolbar to view version info and credits',
];
let _tipIdx=Math.floor(Math.random()*_TIPS.length);
function showTip(){
  const el=document.getElementById('bottom-tips');
  if(!el)return;
  el.style.display='block';
  document.getElementById('tip-text').textContent=_TIPS[_tipIdx];
}
function nextTip(){
  _tipIdx=(_tipIdx+1)%_TIPS.length;
  showTip();
}
let _logScrollRaf=null;
function logMsg(msg){
  if(_micaPreview)return;
  if(typeof document==='undefined')return;
  const el=document.getElementById('bottom-log');
  if(!el)return;
  const time=new Date().toLocaleTimeString();
  if(el.querySelector('.no-content'))el.textContent='';
  el.appendChild(document.createTextNode(`[${time}] ${msg}\n`));
  while(el.childNodes.length>2000)el.removeChild(el.firstChild);
  if(!_logScrollRaf&&typeof requestAnimationFrame==='function'){
    _logScrollRaf=requestAnimationFrame(()=>{_logScrollRaf=null;el.scrollTop=el.scrollHeight;});
  }
}
// File loading - placed early for inline handler access
function _deriveLegacyWrapMeta(data,filename){
  const portsMap=new Map(),pinMap=Object.create(null),imports=new Set();
  for(const d of Object.values(data.instances||{})){
    const md=data.modules?.[d.moduleKey];
    for(const imp of [...(md?.unitImports||[]),...(md?.imports||[])])if(imp)imports.add(imp);
    for(const p of (d.ports||md?.ports||[])){
      const tie=Object.hasOwn(d._ties||{},p.name)?d._ties[p.name]:'';
      const exp=Object.hasOwn(d._exposeTop||{},p.name)?d._exposeTop[p.name]:'';
      const list=[];
      if(tie.startsWith('top:'))list.push({tn:tie.slice(4),dir:p.direction,slice:null});
      if(exp)list.push({tn:exp,dir:'output',slice:null});
      for(const st of (Object.hasOwn(d._sliceTopTies||{},p.name)?d._sliceTopTies[p.name]:[])){
        if(st?.topName)list.push({tn:st.topName,dir:p.direction,slice:st.slice||null});
      }
      for(const {tn,dir,slice} of list){
        if(!tn)continue;
        if(!pinMap[tn])pinMap[tn]=[];
        const ref=`${d.instanceName}.${p.name}${slice||''}`;
        if(!pinMap[tn].includes(ref))pinMap[tn].push(ref);
        if(!portsMap.has(tn)){
          const sh=(slice&&typeof _slicePortShape==='function')?_slicePortShape(p,slice,{}):p;
          portsMap.set(tn,{name:tn,direction:dir,width:sh?.width||'',dimensions:[...(sh?.dimensions||[])],type:_preservePortTypeForSlice(p,slice),ifType:p.ifType||'',ifModport:p.ifModport||''});
        }
      }
    }
  }
  const ports=[...portsMap.values()].sort((a,b)=>a.name.localeCompare(b.name));
  const params=(data.configuration?.topParams||[]).map(p=>({name:p.name,default:p.default??p.value??'1',value:p.default??p.value??'1'}));
  return {
    moduleName:data.configuration?.topName||filename.replace(/\.mica\.json$/i,'').replace(/\.json$/i,''),
    imports:[...imports].sort(),params,ports,portGroups:[],pinMap,
    portSignature:typeof _computePortSignature==='function'?_computePortSignature(ports):''
  };
}
function loadWrapJsonObject(data,filename){
  if(!data||typeof data!=='object'||Array.isArray(data))throw new Error('Invalid JSON');
  const hasWrapMeta=!!(data.wrapMeta&&typeof data.wrapMeta==='object'&&Array.isArray(data.wrapMeta.ports));
  const hasWorkspace=!!(data.instances&&typeof data.instances==='object'&&Object.keys(data.instances).length>0&&data.modules&&typeof data.modules==='object');
  if(!hasWrapMeta&&!hasWorkspace)throw new Error('Not a MICA Wrap/Workspace JSON (missing wrapMeta or instances)');
  const wm=hasWrapMeta?data.wrapMeta:_deriveLegacyWrapMeta(data,filename);
  const modName=wm.moduleName||data.configuration?.topName||filename.replace(/\.mica\.json$/i,'').replace(/\.json$/i,'');
  const ports=(wm.ports||[]).map(p=>({...p,dimensions:[...(p.dimensions||[])]}));
  const params=(wm.params||[]).map(p=>({name:p.name,default:p.default??p.value??'1',value:p.default??p.value??'1'}));
  const portGroups=(wm.portGroups||[]).map(g=>({...g,portNames:[...(g.portNames||[])]}));
  // Check if a same-name .sv module is already loaded -> merge wrapData into it without duplicating
  const existingSv=Object.values(parser.modules||{}).find(m=>m.name===modName&&!m.isWrap&&!m.key.startsWith('__user__::'));
  if(existingSv){
    existingSv.wrapData=data;
    existingSv.wrapMeta=wm;
    existingSv.wrapFilename=filename;
    parser.sourceFiles[filename]=JSON.stringify(wm,null,2);
    if(typeof corpus!=='undefined'&&corpus)corpus.updateModule(existingSv.key,existingSv);
    return existingSv;
  }
  const key=filename+'::'+modName;
  const prevMod=parser.modules[key];
  const prevPorts=prevMod?.ports||[];
  const isReload=!!prevMod;
  const mod={
    name:modName,filename,params,ports,imports:[...(wm.imports||[])],key,
    isWrap:true,wrapData:data,wrapMeta:wm,wrapFilename:filename,
    sourceGroups:portGroups.map(g=>[...g.portNames]),
    source:`// Wrap JSON: ${filename} (${modName})\n`
  };
  if(prevMod?._savedGroupTemplate)mod._savedGroupTemplate=prevMod._savedGroupTemplate;
  if(prevMod?._savedGroupTemplates)mod._savedGroupTemplates=prevMod._savedGroupTemplates;
  parser.modules[key]=mod;
  parser.sourceFiles[filename]=JSON.stringify(wm,null,2);
  if(typeof corpus!=='undefined'&&corpus)corpus.updateModule(key,mod);
  if(isReload&&typeof instances!=='undefined'){
    const affectedInsts=Object.values(instances).filter(inst=>inst.moduleKey===key);
    const diff=typeof parser.computeModulePortDiff==='function'
      ?parser.computeModulePortDiff(prevPorts,ports)
      :{added:[],removed:[],widthChanged:[],dirChanged:[]};
    const autoRebinds={};
    if(parser._reloadOpts?.autoRebind&&diff.removed.length>0&&diff.added.length>0&&affectedInsts.length>0&&typeof parser.suggestPortRebinds==='function'){
      const sug=parser.suggestPortRebinds(affectedInsts[0],diff.removed,diff.added);
      for(const [oldNm,info] of Object.entries(sug)){
        if(info.best&&info.score>=70)autoRebinds[oldNm]=info.best;
      }
      if(Object.keys(autoRebinds).length>0){
        for(const inst of affectedInsts)parser.applyPortRebindMap?.(inst,autoRebinds);
      }
    }
    if(Array.isArray(parser._lastReloadDiffs)&&(diff.added.length||diff.removed.length||diff.widthChanged.length||diff.dirChanged.length)){
      parser._lastReloadDiffs.push({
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
    const finalizeReload=rmap=>{
      if(rmap&&Object.keys(rmap).length>0){
        for(const inst of affectedInsts)parser.applyPortRebindMap?.(inst,rmap);
      }
      for(const [id,inst] of Object.entries(instances)){
        if(inst.moduleKey!==key)continue;
        const dropped=[];
        for(const c of connections.filter(edge=>edge.srcInst===id||edge.dstInst===id)){
          const ok=(c.srcInst===id?newPorts.has(c.srcPort):true)&&(c.dstInst===id?newPorts.has(c.dstPort):true);
          if(!ok){
            dropped.push(`${c.srcInst}.${c.srcPort} → ${c.dstInst}.${c.dstPort}`);
            if(typeof selectedConnId!=='undefined'&&selectedConnId===c.id)selectedConnId=null;
            connections=connections.filter(x=>x.id!==c.id);
            if(c.dstSlice&&typeof _cleanupOrphanConstSlices==='function')_cleanupOrphanConstSlices(c.dstInst,c.dstPort);
          }
        }
        inst.portGroups=(inst.portGroups||[]).filter(g=>{g.portNames=(g.portNames||[]).filter(n=>newPorts.has(n));return g.portNames.length>=2||(g.portNames.length>0&&g._userCreated);});
        inst.clocks=(inst.clocks||[]).filter(n=>newPorts.has(n));
        inst.resets=(inst.resets||[]).filter(n=>newPorts.has(n));
        inst.ungroupedPorts=(inst.ungroupedPorts||[]).filter(n=>newPorts.has(n));
        for(const k of Object.keys(inst._ties||{}))if(!newPorts.has(k))delete inst._ties[k];
        for(const k of Object.keys(inst._tiesKind||{}))if(!newPorts.has(k))delete inst._tiesKind[k];
        for(const k of Object.keys(inst._exposeTop||{}))if(!newPorts.has(k))delete inst._exposeTop[k];
        for(const k of Object.keys(inst._constSlices||{}))if(!newPorts.has(k))delete inst._constSlices[k];
        for(const k of Object.keys(inst._dstDefaultFill||{}))if(!newPorts.has(k))delete inst._dstDefaultFill[k];
        for(const k of Object.keys(inst._sliceTopTies||{}))if(!newPorts.has(k))delete inst._sliceTopTies[k];
        if(inst.clockGroups){
          inst.clockGroups=inst.clockGroups.map(g=>({...g,portNames:(g.portNames||[]).filter(n=>newPorts.has(n))})).filter(g=>g.portNames.length>=2);
          if(inst.clockGroups.length===0)inst.clockGroups=null;
        }
        if(inst.resetGroups){
          inst.resetGroups=inst.resetGroups.map(g=>({...g,portNames:(g.portNames||[]).filter(n=>newPorts.has(n))})).filter(g=>g.portNames.length>=2);
          if(inst.resetGroups.length===0)inst.resetGroups=null;
        }
        const oldDefs=Object.fromEntries((prevMod?.params||[]).map(p=>[p.name,p.default??p.value]));
        syncInstanceParams(inst,oldDefs,Object.fromEntries(params.map(p=>[p.name,p.default??p.value??'1'])));
        const oldPortNames=new Set((inst.ports||[]).map(p=>p.name));
        if(inst._portOverrides){for(const k of Object.keys(inst._portOverrides))if(!newPorts.has(k))delete inst._portOverrides[k];}
        inst.ports=ports.map(p=>({...p,dimensions:[...(p.dimensions||[])]}));
        if(typeof _cleanDirectionBindings==='function')for(const p of inst.ports)_cleanDirectionBindings(inst,p.name,p.direction);
        inst.invalidateMeta?.();
        for(const p of inst.ports){
          if(oldPortNames.has(p.name))continue;
          if((inst.portGroups||[]).some(g=>(g.portNames||[]).includes(p.name)))continue;
          if(p.isClk&&!inst.clocks.includes(p.name))inst.clocks.push(p.name);
          else if(p.isRst&&!inst.resets.includes(p.name))inst.resets.push(p.name);
          else if(!inst.ungroupedPorts.includes(p.name))inst.ungroupedPorts.push(p.name);
        }
        const assignedPorts=new Set([
          ...(inst.portGroups||[]).flatMap(g=>g.portNames||[]),
          ...(inst.clocks||[]),
          ...(inst.resets||[]),
        ]);
        inst.ungroupedPorts=[...new Set([...inst.ungroupedPorts,...newPorts])].filter(nm=>!assignedPorts.has(nm));
        inst._subGroupClkRst?.();
        if(dropped.length>0&&typeof logMsg==='function')logMsg(`[Reload Wrap] ${modName}: dropped ${dropped.length} connection(s)`);
      }
      if(typeof refreshConnectionWarnings==='function')refreshConnectionWarnings();
    };
    if(!parser._reloadOpts?.silent&&!parser._reloadOpts?.autoRebind&&hasWiredRemoved&&diff.added.length>0&&typeof showReloadDiffModal==='function'){
      showReloadDiffModal(modName,affectedInsts,diff,finalizeReload);
    }else{
      finalizeReload(null);
    }
  }
  return mod;
}
// Header and package changes affect previously parsed files as well as the new batch.
function _stageRtlBatch(files,{definesChanged=false,headerOnly=false}={}){
  const incoming=new Map();
  for(const file of files){
    const name=String(file?.name||'').trim();
    if(name&&!/\.json$/i.test(name)&&typeof file.content==='string')incoming.set(name,file.content);
  }
  const shared=/^[ \t]*(?:`(?:define|undef|include)\b|(?:package|typedef|localparam|parameter)\b)/m;
  const included=new Set(Object.values(parser.fileIncludes||{}).flat());
  const refresh=Object.keys(parser.sourceFiles).some(name=>!/\.json$/i.test(name))&&(
    definesChanged||[...incoming].some(([name,text])=>{
      const old=parser.sourceFiles[name];
      return old!==text&&(/\.(?:svh|vh|h)$/i.test(name)||included.has(name)||shared.test(text)||shared.test(old||'')||
        parser.missingIncludes.some(path=>path===name||path.endsWith('/'+name)));
    })
  );
  // Make includes available even when their provider is later in the batch.
  for(const [name,text] of incoming)parser.sourceFiles[name]=text;
  if(!refresh)return new Set();
  const names=new Set(incoming.keys());
  _reparseAndRegroup({names,headerOnly});
  return names;
}
function loadFiles(files){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  const arr=[...(files||[])];
  if(!arr.length)return;
  const workspaceHistory=undoStack;
  const readProms=arr.map(f=>new Promise(res=>{
    const r=new FileReader();
    r.onload=()=>res({name:f.name,text:r.result});
    r.onerror=r.onabort=()=>res({name:f.name,text:null});
    r.readAsText(f);
  }));
  return Promise.all(readProms).then(items=>{
    if(workspaceHistory!==undoStack||isReadOnlyView()){
      toast('Workspace changed while reading files. Import cancelled.','warning');return;
    }
    items=_orderRtlEntries(items,e=>e.name,e=>e.text);
    const before=captureState({includeParser:true});
    let okCount=0,failCount=0;
    try{
      const reparsed=_stageRtlBatch(items.map(({name,text})=>({name,content:text})));
      for(const {name,text} of items){
        if(text==null){failCount++;continue;}
        if(/\.json$/i.test(name)){
          try{
            const mod=loadWrapJsonObject(JSON.parse(text),name);
            logMsg('Loaded Wrap JSON: '+name+' → '+mod.name);
          }catch(err){failCount++;toast('Wrap JSON failed: '+err.message,'error');continue;}
        }else if(!reparsed.has(name)){
          parser.parseFile(name,text,{deferBackfill:true,deferRefresh:true});
        }
        okCount++;
      }
      parser.finishBatchParse();
    }catch(err){
      parser.clearBatch();_restoreSnapshot(before);
      toast('RTL import rolled back: '+err.message,'error');return;
    }
    if(!okCount){toast('No files imported','error');return;}
    saveSnapshot({before});
    refreshModuleList();updateBottomSource();
    if(typeof renderAllInstances==='function')renderAllInstances();
    if(typeof updateProps==='function')updateProps();
    if(typeof scanErrors==='function')scanErrors();
    const n=Object.keys(parser.modules).length;
    if(failCount===0){
      toast(`Loaded ${okCount} file(s), ${n} module(s)`,'success');
    }else if(okCount>0){
      toast(`Loaded ${okCount} file(s), ${failCount} failed`,'warning');
    }
    logMsg(`Loaded ${okCount}/${arr.length} file(s)${failCount?` (${failCount} failed)`:''} → ${n} module(s)`);
  });
}
let selModKeys=new Set(); // multi-selected modules (Ctrl+click)
let _filterTopOnly=false;
function toggleTopModuleFilter(){
  _filterTopOnly=!_filterTopOnly;
  const btn=typeof document!=='undefined'?document.getElementById('btn-filter-top'):null;
  if(btn)btn.classList.toggle('active',_filterTopOnly);
  filterModuleList();
}
function refreshModuleList(){
  if(typeof document==='undefined')return;
  const tree=document.getElementById('module-tree'),fl=document.getElementById('file-list');
  if(!tree||!fl)return;
  const mods=parser.getModules();
  const files=new Set([
    ...Object.keys(parser.sourceFiles||{}).filter(f=>f!=='__user__'),
    ...Object.entries(parser.unresolvedModules||{}).map(([k,m])=>m.filename||k.split('::')[0]).filter(Boolean),
    ...mods.map(m=>m.filename).filter(f=>f&&f!=='__user__'),
  ]);
  fl.innerHTML='';
  let flHTML='';
  for(const f of files){
    const fm=mods.filter(m=>m.filename===f);
    const isWrapFile=fm.some(m=>m.isWrap)||mods.some(m=>m.wrapFilename===f);
    const hasUnresolved=Object.values(parser.unresolvedModules||{}).some(m=>m.filename===f);
    const badge=isWrapFile?'<span class="badge-wrap">wrap</span>':`<span style="font-size:10px;color:#8a92a0">${hasUnresolved?'missing':fm.length>0?fm.length+'m':'pkg'}</span>`;
    flHTML+=`<div class="file-item" onclick="showSourceFile('${_escJsAttr(f)}')" data-tip="Click to view source"><span class="file-name">📄 ${escHtml(f)}</span> ${badge}<span class="del-btn" onclick="event.stopPropagation();removeFile('${_escJsAttr(f)}')">&times;</span></div>`;
  }
  fl.innerHTML=flHTML;
  const clrBtn=document.getElementById('btn-clear-files');
  if(clrBtn)clrBtn.style.opacity=files.size?'1':'0.45';
  const nonUserMods=mods.filter(m=>!m.key.startsWith('__user__::'));
  const hierMeta=typeof parser.getModuleHierarchy==='function'?parser.getModuleHierarchy(nonUserMods):new Map();
  const _rank=m=>{
    if(m.isInterface)return 1;
    const hm=hierMeta.get(m.key);
    return (hm?hm.isTop:true)?0:2;
  };
  nonUserMods.sort((a,b)=>_rank(a)-_rank(b)||a.name.localeCompare(b.name));
  let topCount=0,totalRealMods=0;
  tree.innerHTML='';
  for(const mod of nonUserMods){
    const hm=hierMeta.get(mod.key)||{isTop:!mod.isInterface,isFileTop:!mod.isInterface,isMultiModFile:false,usedBy:[]};
    if(!mod.isInterface){
      totalRealMods++;
      if(hm.isTop)topCount++;
    }
    const keepInTop=!!(hm.isTop||mod.isInterface);
    const div=document.createElement('div');div.className='mod-item';div.draggable=true;
    if(!mod.isInterface)div.classList.add(hm.isTop?'mod-top':'mod-sub');
    div.dataset.modName=mod.name.toLowerCase();div.dataset.key=mod.key;
    div.dataset.isTop=keepInTop?'1':'0';
    if(!mod.isInterface&&!hm.isTop&&hm.usedBy.length>0){
      div.dataset.tip=`Sub-module · instantiated by: ${hm.usedBy.join(', ')} · ${mod.filename}`;
    }
    if(selModKeys.has(mod.key))div.classList.add('mod-selected');
    const icon=mod.isInterface?'🔌':(hm.isTop?'👑':'💠');
    const roleBadge=mod.isInterface?'':(hm.isTop?'<span class="badge-top">TOP</span>':'<span class="badge-sub">SUB</span>');
    const jsonBadge=mod.wrapData?'<span class="badge-json">JSON</span>':'';
    div.innerHTML=`<span>${icon}</span> <span class="mod-name">${escHtml(mod.name)}</span> ${roleBadge}${jsonBadge}<span class="mod-badge">${mod.isInterface?(mod.modports?Object.keys(mod.modports).length+'mp':'if'):mod.ports.length+'p'}</span>`;
    div.addEventListener('dragstart',e=>{
      // If this module is in multi-select, drag all selected
      const keys=selModKeys.size>0&&selModKeys.has(mod.key)?[...selModKeys]:[mod.key];
      e.dataTransfer.setData('text/plain',JSON.stringify(keys));e.dataTransfer.effectAllowed='copy';
      const g=document.createElement('div');g.className='drag-ghost';g.textContent=keys.length>1?keys.length+' modules':mod.name;document.body.appendChild(g);
      e.dataTransfer.setDragImage(g,0,0);setTimeout(()=>g.remove(),100);
    });
    div.addEventListener('click',e=>{
      if(e.target.closest('.mod-badge'))return;
      if(e.ctrlKey||e.metaKey){
        if(selModKeys.has(mod.key))selModKeys.delete(mod.key);
        else selModKeys.add(mod.key);
        refreshModuleList();
      }else{
        selModKeys.clear();refreshModuleList();
        showModuleSource(mod);
      }
    });
    tree.appendChild(div);
  }
  const topBtn=document.getElementById('btn-filter-top');
  if(topBtn){
    topBtn.textContent=totalRealMods>0?`👑 Top ${topCount}/${totalRealMods}`:'👑 Top';
    topBtn.classList.toggle('active',_filterTopOnly);
  }
  filterModuleList();
}
function filterModuleList(){
  const inp=typeof document!=='undefined'?document.getElementById('module-search'):null;
  const tree=typeof document!=='undefined'?document.getElementById('module-tree'):null;
  if(!tree)return;
  const q=(inp?.value||'').trim();
  let re=null;if(q)try{re=new RegExp(q,'i')}catch{}
  tree.querySelectorAll('.mod-item').forEach(el=>{
    const name=el.dataset.modName||'';
    const topOk=!_filterTopOnly||el.dataset.isTop==='1';
    el.style.display=(topOk&&(!re||re.test(name)))?'':'none';
  });
}
function removeFile(fn){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  const ks=[...Object.keys(parser.modules),...Object.keys(parser.unresolvedModules||{})].filter(k=>k.startsWith(fn+'::'));
  const affected=Object.values(instances).filter(inst=>ks.includes(inst.moduleKey));
  if(affected.length>0&&!confirm(`Remove ${fn} and delete ${affected.length} instance(s) that reference it from the canvas?`))return;
  saveSnapshot({includeParser:true});
  for(const inst of affected)deleteInstance(inst.id,{skipSnapshot:true,deferRender:true});
  if(affected.length&&typeof refreshConnectionWarnings==='function')refreshConnectionWarnings();
  if(affected.length>0&&typeof rebuildWrapperHierarchy==='function')rebuildWrapperHierarchy();
  const dependency=_micaFileOrder(fn,parser.sourceFiles[fn])<=2||
    /^[ \t]*(?:`(?:define|undef)|package|localparam|parameter)\b/m.test(parser.sourceFiles[fn]||'')||
    Object.values(parser.fileIncludes||{}).some(files=>files.includes(fn));
  const attached=new Set(ks.map(k=>parser.modules[k]?.wrapFilename).filter(Boolean));
  for(const k of ks){delete parser.unresolvedModules[k];delete parser.modules[k];if(typeof corpus!=='undefined'&&corpus)corpus.removeModule(k);}delete parser.sourceFiles[fn];
  for(const json of attached){
    if(!Object.values(parser.modules).some(m=>m.wrapFilename===json||m.filename===json))delete parser.sourceFiles[json];
  }
  for(const [pkg,file] of Object.entries(parser.externalPackageFiles||{}))if(file===fn)delete parser.externalPackageFiles[pkg];
  parser.externalRefs=(parser.externalRefs||[]).filter(f=>f!==fn);
  for(const m of Object.values(parser.modules||{})){
    if(m.wrapFilename===fn){delete m.wrapData;delete m.wrapMeta;delete m.wrapFilename;}
  }
  parser.parseWarnings=(parser.parseWarnings||[]).filter(w=>w.file!==fn);
  if(dependency&&Object.keys(parser.sourceFiles).length)parser.reparseAllSources();
  else parser.rebuildGlobalMeta();
  for(const inst of Object.values(instances))inst.invalidateMeta?.();
  refreshConnectionWarnings();
  refreshModuleList();updateBottomSource();renderAllInstances();
  if(typeof renderAllConnectionsRaf==='function')renderAllConnectionsRaf();
  if(typeof updateProps==='function')updateProps();
  if(typeof scanErrors==='function')scanErrors();
  toast(`Removed ${fn}${affected.length?` and ${affected.length} instance(s)`:''}`,'info');
  logMsg(`Removed file: ${fn}${affected.length?`, deleted ${affected.length} instance(s)`:''}`);
}
function clearAllFiles(){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  const mods=parser.getModules();
  const files=[...new Set([
    ...Object.keys(parser.sourceFiles||{}).filter(f=>f!=='__user__'),
    ...Object.entries(parser.unresolvedModules||{}).map(([k,m])=>m.filename||k.split('::')[0]).filter(Boolean),
    ...mods.map(m=>m.filename).filter(f=>f&&f!=='__user__'),
  ])];
  if(!files.length){toast('No imported files to clear','info');return;}
  const fileSet=new Set(files);
  const ks=new Set([...Object.keys(parser.modules||{}),...Object.keys(parser.unresolvedModules||{})]
    .filter(k=>!k.startsWith('__user__::')));
  const affected=Object.values(instances).filter(inst=>ks.has(inst.moduleKey));
  const msg=affected.length>0
    ?`Clear all ${files.length} imported file(s) and delete ${affected.length} instance(s) that reference them from the canvas?`
    :`Clear all ${files.length} imported file(s)?`;
  if(!confirm(msg))return;
  saveSnapshot({includeParser:true});
  for(const inst of affected)deleteInstance(inst.id,{skipSnapshot:true,deferRender:true});
  if(affected.length&&typeof refreshConnectionWarnings==='function')refreshConnectionWarnings();
  if(affected.length>0&&typeof rebuildWrapperHierarchy==='function')rebuildWrapperHierarchy();
  for(const k of ks){
    delete parser.modules[k];
    if(typeof corpus!=='undefined'&&corpus)corpus.removeModule(k);
  }
  parser.externalRefs=[];parser.externalPackageFiles={};parser.unresolvedModules={};
  for(const f of files)delete parser.sourceFiles[f];
  for(const m of Object.values(parser.modules||{})){
    if(m.wrapFilename&&fileSet.has(m.wrapFilename)){delete m.wrapData;delete m.wrapMeta;delete m.wrapFilename;}
  }
  selModKeys.clear();
  parser.parseWarnings=[];
  parser.rebuildGlobalMeta();
  for(const inst of Object.values(instances))inst.invalidateMeta?.();
  refreshModuleList();updateBottomSource();renderAllInstances();
  if(typeof renderAllConnectionsRaf==='function')renderAllConnectionsRaf();
  if(typeof updateProps==='function')updateProps();
  if(typeof scanErrors==='function')scanErrors();
  toast(`Cleared ${files.length} file(s)${affected.length?` and ${affected.length} instance(s)`:''}`,'info');
  logMsg(`Cleared all ${files.length} file(s)${affected.length?`, deleted ${affected.length} instance(s)`:''}`);
}
function showSourceFile(fn){
  document.querySelectorAll('#bottom-tabs .btab').forEach(t=>t.classList.remove('active'));
  document.querySelector('#bottom-tabs .btab[data-tab="source"]').classList.add('active');
  document.getElementById('bottom-source').style.display='block';
  document.getElementById('bottom-output').style.display='none';
  document.getElementById('bottom-log').style.display='none';
  document.getElementById('bottom-outline').style.display='none';
  const tp=document.getElementById('bottom-topports');if(tp)tp.style.display='none';
  document.getElementById('bottom-errors').style.display='none';
  if(!bottomVisible){document.getElementById('bottom-panel').style.display='flex';bottomVisible=true;}
  if(parser.sourceFiles[fn]){highlightSV(document.getElementById('bottom-source').querySelector('code'),parser.sourceFiles[fn]);}
}
function showModuleSource(modDef){
  document.querySelectorAll('#bottom-tabs .btab').forEach(t=>t.classList.remove('active'));
  document.querySelector('#bottom-tabs .btab[data-tab="source"]').classList.add('active');
  document.getElementById('bottom-source').style.display='block';
  document.getElementById('bottom-output').style.display='none';
  document.getElementById('bottom-log').style.display='none';
  document.getElementById('bottom-errors').style.display='none';
  document.getElementById('bottom-outline').style.display='none';
  const tp=document.getElementById('bottom-topports');if(tp)tp.style.display='none';
  if(!bottomVisible){document.getElementById('bottom-panel').style.display='flex';bottomVisible=true;}
  const el=document.getElementById('bottom-source');
  const fullSrc=parser.sourceFiles[modDef.filename];
  highlightSV(el.querySelector('code'),fullSrc||'');
  if(fullSrc&&modDef.srcPos!=null){
    const pos=modDef.srcPos;
    setTimeout(()=>{
      const ratio=pos/fullSrc.length;
      const container=document.getElementById('bottom-content');
      if(container)container.scrollTop=ratio*container.scrollHeight;
    });
  }
}
let _pendingSourceMod=null;
function showModuleSourceQuiet(modDef){
  _pendingSourceMod=modDef||null;
  const el=typeof document!=='undefined'?document.getElementById('bottom-source'):null;
  if(!el||el.style.display==='none'){return;}
  const fullSrc=parser.sourceFiles[modDef.filename];
  highlightSV(el.querySelector('code'),fullSrc||'');
  if(fullSrc&&modDef.srcPos!=null){
    const pos=modDef.srcPos;
    setTimeout(()=>{
      const ratio=pos/fullSrc.length;
      const container=document.getElementById('bottom-content');
      if(container)container.scrollTop=ratio*container.scrollHeight;
    });
  }
}
function updateBottomSource(){
  if(typeof document==='undefined')return;
  const srcEl=document.getElementById('bottom-source');
  const code=document.querySelector('#bottom-source code');
  if(!code)return;
  const srcTab=document.querySelector('#bottom-tabs .btab[data-tab="source"]');
  const isVisible=(srcTab&&srcTab.classList.contains('active'))||(srcEl&&srcEl.style.display!=='none');
  if(!isVisible){_pendingSourceMod=null;return;}
  if(_pendingSourceMod&&parser.sourceFiles[_pendingSourceMod.filename]){
    const m=_pendingSourceMod;_pendingSourceMod=null;
    showModuleSourceQuiet(m);return;
  }
  _pendingSourceMod=null;
  const fns=Object.keys(parser.sourceFiles);
  if(fns.length===0){code.innerHTML='<span class="no-content">No files loaded.</span>';return;}
  let txt='';
  for(const fn of fns){txt+=`// ========== ${fn} ==========\n${parser.sourceFiles[fn]}\n\n`;}
  highlightSV(code,txt);
}
// [v3.1 1.4] OS File Drag-and-Drop Import (.v/.sv/.vh/.svh RTL & .json Workspace)
(function _initOsFileDrop(){
  if(typeof window==='undefined'||typeof document==='undefined')return;
  const hasFiles=e=>Array.from(e.dataTransfer?.types||[]).includes('Files');
  window.addEventListener('dragover',e=>{if(hasFiles(e))e.preventDefault();});
  window.addEventListener('drop',e=>{if(hasFiles(e))e.preventDefault();});
  const lp=document.getElementById('left-panel');
  if(!lp)return;
  let dragDepth=0;
  lp.addEventListener('dragenter',e=>{
    if(!hasFiles(e))return;
    e.preventDefault();dragDepth++;lp.classList.add('drop-highlight');
  });
  lp.addEventListener('dragover',e=>{
    if(!hasFiles(e))return;
    e.preventDefault();e.dataTransfer.dropEffect='copy';lp.classList.add('drop-highlight');
  });
  lp.addEventListener('dragleave',e=>{
    if(!hasFiles(e))return;
    dragDepth=Math.max(0,dragDepth-1);
    if(dragDepth===0)lp.classList.remove('drop-highlight');
  });
  lp.addEventListener('drop',e=>{
    if(!hasFiles(e))return;
    e.preventDefault();e.stopPropagation();dragDepth=0;lp.classList.remove('drop-highlight');
    if(typeof guardReadOnly==='function'&&guardReadOnly())return;
    const all=[...(e.dataTransfer?.files||[])];
    const accepted=all.filter(f=>/\.(v|sv|vh|svh|h|json)$/i.test(f.name));
    if(accepted.length>0)loadFiles(accepted);
    else toast('Drop .v/.sv/.vh/.svh/.h or .mica.json files','info');
  });
})();

function _cleanDirectionBindings(inst,pn,dir){
  const tv=inst._ties?.[pn];
  const isUserInout=dir==='inout'&&inst._tiesKind?.[pn]==='U';
  const keep=typeof tv==='string'&&tv.startsWith('top:')||
    (tv==='float'?dir==='output':dir==='input'||isUserInout);
  if(!keep){delete inst._ties?.[pn];delete inst._tiesKind?.[pn];}
  if(dir!=='output')delete inst._exposeTop?.[pn];
  if(dir!=='input'){
    delete inst._constSlices?.[pn];
    delete inst._dstDefaultFill?.[pn];
  }
  if(dir==='interface')delete inst._sliceTopTies?.[pn];
}

// Compose a sub-selection with an earlier slice of the same driver.
function _foldSlice1D(baseSl,subSl,targetPort){
  const base=_extractTopBrackets(baseSl),sub=_extractTopBrackets(subSl);
  if(base.length>1||sub.length>1){
    const leading=base.slice(0,-1);
    if(!base.length||!sub.length||leading.some(b=>b.inner.includes(':')))return null;
    const dims=targetPort?.dimensions||[];
    const packed=_extractTopBrackets(targetPort?.width);
    const remaining={...targetPort,dimensions:dims.slice(leading.length),
      width:packed.slice(Math.max(0,leading.length-dims.length)).map(b=>b.raw).join('')};
    const folded=_foldSlice1D(base.at(-1).raw,sub[0].raw,remaining);
    return folded?leading.map(b=>b.raw).join('')+folded+sub.slice(1).map(b=>b.raw).join(''):null;
  }
  const bm=String(baseSl||'').match(/^\[\s*(\d+)\s*(?::\s*(\d+)\s*)?\]$/);
  const sm=String(subSl||'').match(/^\[\s*(\d+)\s*(?::\s*(\d+)\s*)?\]$/);
  if(!bm||!sm)return null;
  const hasUnpacked=(targetPort?.dimensions?.length||0)>0;
  // 单下标（如 unpacked 数组元素 [2]）叠加子切片 [0] -> 拼接为 [2][0]，绝不能折叠为 [2]
  const packedCnt=targetPort?.width?_extractTopBrackets(targetPort.width).length:0;
  if(bm[2]==null&&(hasUnpacked||packedCnt>=2||(packedCnt===1&&_hasMultiBitElement(targetPort))))return `${baseSl.trim()}${subSl.trim()}`;
  const bHi=+bm[1],bLo=bm[2]!=null?+bm[2]:bHi;
  const sHi=+sm[1],sLo=sm[2]!=null?+sm[2]:sHi;
  const lo=Math.min(bHi,bLo),hi=Math.max(bHi,bLo);
  const nLo=lo+Math.min(sHi,sLo),nHi=lo+Math.max(sHi,sLo);
  if(nHi>hi)return null;
  if(bHi<bLo){
    const start=hi-Math.max(sHi,sLo),end=hi-Math.min(sHi,sLo);
    return start===end?'['+start+']':'['+start+':'+end+']';
  }
  return nHi===nLo?`[${nLo}]`:`[${nHi}:${nLo}]`;
}

// Bindings are parent expressions even when their text equals a leaf default.
function setParamOverride(inst,name,value){
  inst.params[name]=String(value);
  (inst._paramOverrides??={})[name]=true;
}

// A reload keeps explicit bindings, updates inherited values and forgets
// removed names. Older snapshots only record values differing from defaults
// implicitly, so retain those too.
function syncInstanceParams(inst,oldDefs,newDefs){
  const params={...newDefs},overrides={};
  for(const name of Object.keys(newDefs)){
    if(!Object.hasOwn(inst.params||{},name))continue;
    const current=inst.params[name];
    if(inst._paramOverrides?.[name]===true||current!==oldDefs[name]){
      params[name]=current;
      overrides[name]=true;
    }
  }
  inst.params=params;
  inst._paramOverrides=overrides;
}
