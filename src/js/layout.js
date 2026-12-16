// ============================================================
// ZOOM
// ============================================================
function _fitView(){
  const ids=Object.keys(instances);
  if(ids.length===0&&wrappers.length===0){zoom=1;panX=0;panY=0;applyTransform();if(typeof renderMinimap==='function')renderMinimap();return;}
  let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
  for(const id of ids){
    if(typeof _getOuterCollapsedWrapper==='function'&&_getOuterCollapsedWrapper(id))continue;
    const inst=instances[id],cache=inst._portOffsets;
    const rect=cache?.w&&cache?.h?null:document.getElementById('inst-'+id)?.getBoundingClientRect();
    minX=Math.min(minX,inst.x);minY=Math.min(minY,inst.y);
    maxX=Math.max(maxX,inst.x+(cache?.w||(rect?rect.width/zoom:200)));
    maxY=Math.max(maxY,inst.y+(cache?.h||(rect?rect.height/zoom:60)));
  }
  const _hasCollapsedAnc=w=>{let p=w.parent;const seen=new Set();while(p&&!seen.has(p)){seen.add(p);const pw=wrappers.find(x=>x.id===p);if(!pw)break;if(pw.collapsed)return true;p=pw.parent;}return false;};
  for(const w of wrappers){
    if(_hasCollapsedAnc(w))continue;
    const wDom=document.getElementById(w.id);
    if(w.collapsed){
      const cw=wDom?wDom.getBoundingClientRect().width/zoom:Math.min(w.w,260);
      const ch=wDom?wDom.getBoundingClientRect().height/zoom:120;
      minX=Math.min(minX,w.x);minY=Math.min(minY,w.y);maxX=Math.max(maxX,w.x+cw);maxY=Math.max(maxY,w.y+ch);
    }else{
      minX=Math.min(minX,w.x);minY=Math.min(minY,w.y);maxX=Math.max(maxX,w.x+w.w);maxY=Math.max(maxY,w.y+w.h);
    }
  }
  if(!Number.isFinite(minX)){
    zoom=1;panX=0;panY=0;applyTransform();
    if(typeof renderMinimap==='function')renderMinimap();
    return;
  }
  const pad=80;minX-=pad;minY-=pad;maxX+=pad;maxY+=pad;
  const wrapRect=canvasWrap.getBoundingClientRect();
  const vpW=wrapRect.width,vpH=wrapRect.height;
  const rawZoom=Math.min(vpW/(maxX-minX),vpH/(maxY-minY),2);
  zoom=(isFinite(rawZoom)&&rawZoom>0)?Math.max(0.1,rawZoom):1;
  panX=(vpW-zoom*(maxX+minX))/2;panY=(vpH-zoom*(maxY+minY))/2;
  applyTransform();if(typeof renderMinimap==='function')renderMinimap();
}
// ============================================================
// PURE JS RECURSIVE LAYERED AUTO-LAYOUT (v3.3 Sugiyama)
// ============================================================
function _snap20Ceil(v){return Math.ceil(v/20)*20;}
function _snap20Round(v){return Math.round(v/20)*20;}

// Core single-level Sugiyama layered layout engine
// nodes: [{ id, w, h, x, y, isInfra }]
// edges: [{ u, v, weight, portBiasU, portBiasV }]  (directed, u !== v)
// opts:  { dir: 'lr'|'tb', density: 'compact'|'normal'|'spacious' }
function _layoutGraphLevel(nodes,edges,opts={}){
  const pos=new Map();
  if(!nodes||nodes.length===0)return {pos,width:0,height:0};
  const dir=opts.dir==='tb'?'tb':'lr';
  const baseGap=opts.density==='compact'?80:opts.density==='spacious'?220:140;
  const sibGap=36;

  const infraNodes=nodes.filter(n=>n.isInfra).sort((a,b)=>(a.x-b.x)||a.id.localeCompare(b.id));
  const restNodes=nodes.filter(n=>!n.isInfra);
  const restIds=new Set(restNodes.map(n=>n.id));

  // Filter data edges inside non-infra set
  const rawEdges=(edges||[]).filter(e=>e.u!==e.v&&restIds.has(e.u)&&restIds.has(e.v));
  const connectedIds=new Set();
  for(const e of rawEdges){connectedIds.add(e.u);connectedIds.add(e.v);}
  const flowNodes=restNodes.filter(n=>connectedIds.has(n.id));
  const isolatedNodes=restNodes.filter(n=>!connectedIds.has(n.id)).sort((a,b)=>(a.y-b.y)||(a.x-b.x)||a.id.localeCompare(b.id));

  // 1. Cycle breaking (reverse minimum-weight edge in each cycle)
  const dagEdges=rawEdges.map((e,idx)=>({
    u:e.u,v:e.v,weight:e.weight||1,
    portBiasU:e.portBiasU??0.5,portBiasV:e.portBiasV??0.5,
    _idx:idx
  }));
  const _findCycle=()=>{
    const adj=new Map();
    for(const n of flowNodes)adj.set(n.id,[]);
    for(const e of dagEdges)adj.get(e.u)?.push(e);
    const color=new Map(); // 0=unvisited, 1=visiting, 2=done
    const parentEdge=new Map();
    for(const n of flowNodes){
      if(color.get(n.id))continue;
      const stack=[{id:n.id,iter:0}];
      color.set(n.id,1);
      while(stack.length){
        const top=stack[stack.length-1];
        const list=adj.get(top.id)||[];
        if(top.iter<list.length){
          const e=list[top.iter++];
          const st=color.get(e.v)||0;
          if(st===1){
            // Found back-edge e: reconstruct cycle edges
            const cyc=[e];
            let cur=e.u;
            while(cur!==e.v){
              const pe=parentEdge.get(cur);
              if(!pe)break;
              cyc.push(pe);
              cur=pe.u;
            }
            return cyc;
          }else if(st===0){
            color.set(e.v,1);
            parentEdge.set(e.v,e);
            stack.push({id:e.v,iter:0});
          }
        }else{
          color.set(top.id,2);
          stack.pop();
        }
      }
    }
    return null;
  };
  let guard=dagEdges.length+16;
  while(guard-->0){
    const cyc=_findCycle();
    if(!cyc)break;
    let minE=cyc[0];
    for(let i=1;i<cyc.length;i++){
      if(cyc[i].weight<minE.weight||(cyc[i].weight===minE.weight&&cyc[i]._idx>minE._idx))minE=cyc[i];
    }
    // Flip minE; merge if parallel edge already exists
    const nu=minE.v,nv=minE.u;
    const existing=dagEdges.find(e=>e!==minE&&e.u===nu&&e.v===nv);
    if(existing){
      existing.weight+=minE.weight;
      dagEdges.splice(dagEdges.indexOf(minE),1);
    }else{
      minE.u=nu;minE.v=nv;
      const tmp=minE.portBiasU;minE.portBiasU=minE.portBiasV;minE.portBiasV=tmp;
    }
  }

  // 2. Longest-path ranking + pull short source chains toward targets
  const rank=new Map();
  if(flowNodes.length>0){
    const inDeg=new Map(),outAdj=new Map();
    for(const n of flowNodes){inDeg.set(n.id,0);outAdj.set(n.id,[]);rank.set(n.id,0);}
    for(const e of dagEdges){
      outAdj.get(e.u).push(e.v);
      inDeg.set(e.v,(inDeg.get(e.v)||0)+1);
    }
    const q=[];
    for(const n of flowNodes){if(inDeg.get(n.id)===0)q.push(n.id);}
    q.sort();
    const topo=[];
    const remIn=new Map(inDeg);
    while(q.length){
      const u=q.shift();topo.push(u);
      for(const v of outAdj.get(u)){
        rank.set(v,Math.max(rank.get(v),rank.get(u)+1));
        remIn.set(v,remIn.get(v)-1);
        if(remIn.get(v)===0)q.push(v);
      }
    }
    // Fallback if any node wasn't visited
    for(const n of flowNodes){if(!topo.includes(n.id))topo.push(n.id);}
    // Pull zero-in-degree sources closer to their earliest consumer
    for(let i=topo.length-1;i>=0;i--){
      const u=topo[i];
      if(inDeg.get(u)===0&&outAdj.get(u).length>0){
        const minTarget=Math.min(...outAdj.get(u).map(v=>rank.get(v)));
        if(minTarget-1>rank.get(u))rank.set(u,minTarget-1);
      }
    }
    const minR=Math.min(...flowNodes.map(n=>rank.get(n.id)));
    if(minR!==0){for(const n of flowNodes)rank.set(n.id,rank.get(n.id)-minR);}
  }

  // 3. Crossing reduction (4 rounds of forward + backward weighted Barycenter)
  const maxRank=flowNodes.length?Math.max(...flowNodes.map(n=>rank.get(n.id))):-1;
  const layers=[];
  for(let r=0;r<=maxRank;r++)layers.push([]);
  for(const n of flowNodes)layers[rank.get(n.id)].push(n);
  for(const layer of layers){
    layer.sort((a,b)=>{
      const d=dir==='lr'?(a.y-b.y):(a.x-b.x);
      return d||a.id.localeCompare(b.id);
    });
  }
  const prevEdges=new Map(),nextEdges=new Map();
  for(const n of flowNodes){prevEdges.set(n.id,[]);nextEdges.set(n.id,[]);}
  for(const e of dagEdges){
    prevEdges.get(e.v)?.push({nbr:e.u,weight:e.weight,bias:e.portBiasU});
    nextEdges.get(e.u)?.push({nbr:e.v,weight:e.weight,bias:e.portBiasV});
  }
  const _orderIndex=()=>{
    const m=new Map();
    for(const layer of layers){
      const denom=Math.max(1,layer.length-1);
      layer.forEach((n,i)=>m.set(n.id,layer.length===1?0.5:i/denom));
    }
    return m;
  };
  for(let iter=0;iter<4;iter++){
    // Forward sweep
    for(let r=1;r<=maxRank;r++){
      const idxMap=_orderIndex();
      const scored=layers[r].map((n,curIdx)=>{
        const inc=prevEdges.get(n.id)||[];
        if(!inc.length)return {n,bc:layers[r].length>1?curIdx/(layers[r].length-1):0.5,curIdx};
        let num=0,den=0;
        for(const pe of inc){
          const pPos=idxMap.get(pe.nbr)??0.5;
          num+=(pPos+(pe.bias-0.5)*0.2)*pe.weight;
          den+=pe.weight;
        }
        return {n,bc:den>0?num/den:0.5,curIdx};
      });
      scored.sort((a,b)=>(a.bc-b.bc)||(a.curIdx-b.curIdx));
      layers[r]=scored.map(s=>s.n);
    }
    // Backward sweep
    for(let r=maxRank-1;r>=0;r--){
      const idxMap=_orderIndex();
      const scored=layers[r].map((n,curIdx)=>{
        const out=nextEdges.get(n.id)||[];
        if(!out.length)return {n,bc:layers[r].length>1?curIdx/(layers[r].length-1):0.5,curIdx};
        let num=0,den=0;
        for(const ne of out){
          const qPos=idxMap.get(ne.nbr)??0.5;
          num+=(qPos+(ne.bias-0.5)*0.2)*ne.weight;
          den+=ne.weight;
        }
        return {n,bc:den>0?num/den:0.5,curIdx};
      });
      scored.sort((a,b)=>(a.bc-b.bc)||(a.curIdx-b.curIdx));
      layers[r]=scored.map(s=>s.n);
    }
  }

  // 4. Coordinate assignment with real outer-edge spacing & 20px grid snap
  const flowPos=new Map();
  let flowW=0,flowH=0;
  if(layers.length>0){
    const primSizes=layers.map(ly=>ly.length?Math.max(...ly.map(n=>dir==='lr'?n.w:n.h)):0);
    const secSpans=layers.map(ly=>{
      if(!ly.length)return 0;
      return ly.reduce((s,n)=>s+(dir==='lr'?n.h:n.w),0)+sibGap*(ly.length-1);
    });
    const maxSec=Math.max(0,...secSpans);
    const primOffsets=[0];
    for(let r=1;r<layers.length;r++){
      let crossCnt=0;
      for(const e of dagEdges){
        const ru=rank.get(e.u),rv=rank.get(e.v);
        if(ru<=r-1&&rv>=r)crossCnt++;
      }
      const extraGap=Math.min(60,crossCnt*4);
      primOffsets[r]=_snap20Ceil(primOffsets[r-1]+primSizes[r-1]+baseGap+extraGap);
    }
    for(let r=0;r<layers.length;r++){
      const ly=layers[r];
      let curSec=_snap20Round(Math.max(0,(maxSec-secSpans[r])/2));
      for(let i=0;i<ly.length;i++){
        const n=ly[i];
        const pCoord=primOffsets[r];
        const sCoord=i===0?curSec:_snap20Ceil(curSec);
        const x=dir==='lr'?pCoord:sCoord;
        const y=dir==='lr'?sCoord:pCoord;
        flowPos.set(n.id,{x,y});
        flowW=Math.max(flowW,x+n.w);
        flowH=Math.max(flowH,y+n.h);
        curSec=sCoord+(dir==='lr'?n.h:n.w)+sibGap;
      }
    }
  }

  // 5. Infrastructure swimlane (top-left)
  let mainOffX=0,mainOffY=0;
  let totalW=0,totalH=0;
  if(infraNodes.length>0){
    if(dir==='lr'){
      let cx=0,maxInfraH=0;
      for(const n of infraNodes){
        const x=_snap20Ceil(cx);
        pos.set(n.id,{x,y:0});
        cx=x+n.w+sibGap;
        maxInfraH=Math.max(maxInfraH,n.h);
        totalW=Math.max(totalW,x+n.w);
        totalH=Math.max(totalH,n.h);
      }
      if(flowNodes.length>0)mainOffY=_snap20Ceil(maxInfraH+60);
    }else{
      let cy=0,maxInfraW=0;
      for(const n of infraNodes){
        const y=_snap20Ceil(cy);
        pos.set(n.id,{x:0,y});
        cy=y+n.h+sibGap;
        maxInfraW=Math.max(maxInfraW,n.w);
        totalW=Math.max(totalW,n.w);
        totalH=Math.max(totalH,y+n.h);
      }
      if(flowNodes.length>0)mainOffX=_snap20Ceil(maxInfraW+60);
    }
  }
  const flowById=new Map(flowNodes.map(n=>[n.id,n]));
  for(const [id,pt] of flowPos.entries()){
    const x=pt.x+mainOffX,y=pt.y+mainOffY;
    pos.set(id,{x,y});
    const n=flowById.get(id);
    totalW=Math.max(totalW,x+(n?n.w:0));
    totalH=Math.max(totalH,y+(n?n.h:0));
  }

  // 6. Isolated nodes grid (neatly arranged below main dataflow)
  if(isolatedNodes.length>0){
    let rowY=totalH>0?_snap20Ceil(totalH+60):0;
    const targetRowW=Math.max(totalW,900);
    let curX=0,rowMaxH=0;
    for(const n of isolatedNodes){
      if(curX>0&&curX+n.w>targetRowW){
        rowY=_snap20Ceil(rowY+rowMaxH+sibGap);
        curX=0;rowMaxH=0;
      }
      const x=curX===0?0:_snap20Ceil(curX);
      pos.set(n.id,{x,y:rowY});
      curX=x+n.w+sibGap;
      rowMaxH=Math.max(rowMaxH,n.h);
      totalW=Math.max(totalW,x+n.w);
      totalH=Math.max(totalH,rowY+n.h);
    }
  }

  return {pos,width:totalW,height:totalH};
}

function autoLayoutCanvas(opts={}){
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  const allIds=Object.keys(instances);
  if(allIds.length===0)return;
  if(!opts?.skipSnapshot)saveSnapshot();
  if(typeof rebuildWrapperHierarchy==='function')rebuildWrapperHierarchy();

  const z=(typeof zoom==='number'&&zoom>0)?zoom:1;
  const dir=(typeof confLayoutDir==='string'&&confLayoutDir==='tb')?'tb':'lr';
  const density=(typeof confLayoutDensity==='string')?confLayoutDensity:'normal';

  // Measure cards and collapsed wrappers (estimate height dynamically when DOM is absent)
  const instSizes=new Map();
  for(const id of allIds){
    const inst=instances[id];
    const dom=typeof document!=='undefined'?document.getElementById('inst-'+id):null;
    let estRows=2;
    if(!dom&&inst){
      let rows=0;
      if((inst.clocks||[]).length>0){
        rows+=1;
        if(!inst._clkCollapsed){
          if(inst.clockGroups&&inst.clockGroups.length>0){
            for(const cg of inst.clockGroups)rows+=1+(cg._collapsed?0:(cg.portNames?.length||0));
          }else rows+=inst.clocks.length;
        }
      }
      if((inst.resets||[]).length>0){
        rows+=1;
        if(!inst._rstCollapsed){
          if(inst.resetGroups&&inst.resetGroups.length>0){
            for(const rg of inst.resetGroups)rows+=1+(rg._collapsed?0:(rg.portNames?.length||0));
          }else rows+=inst.resets.length;
        }
      }
      for(const g of (inst.portGroups||[])){
        rows+=1+(g._collapsed?0:(g.portNames?.length||0));
      }
      rows+=(inst.ungroupedPorts?.length||0);
      estRows=Math.max(2,rows);
    }
    const estH=Math.max(80,44+estRows*22);
    const w=dom?dom.getBoundingClientRect().width/z:220;
    const h=dom?dom.getBoundingClientRect().height/z:estH;
    instSizes.set(id,{w,h});
  }
  const wrapDepth=w=>{
    let d=0,p=w.parent;const seen=new Set();
    while(p&&!seen.has(p)){seen.add(p);d++;const pw=wrappers.find(x=>x.id===p);if(!pw)break;p=pw.parent;}
    return d;
  };
  const hasCollapsedAnc=w=>{
    let p=w.parent;const seen=new Set();
    while(p&&!seen.has(p)){seen.add(p);const pw=wrappers.find(x=>x.id===p);if(!pw)break;if(pw.collapsed)return true;p=pw.parent;}
    return false;
  };
  // Snapshot collapsed wrapper relative offsets for rigid-body translation
  const collapsedSaved=new Map();
  const collapsedSizes=new Map();
  for(const w of wrappers){
    if(!w.collapsed)continue;
    const wDom=typeof document!=='undefined'?document.getElementById(w.id):null;
    const cw=wDom?wDom.getBoundingClientRect().width/z:Math.min(w.w||260,260);
    const ch=wDom?wDom.getBoundingClientRect().height/z:120;
    collapsedSizes.set(w.id,{w:cw,h:ch});
    const offsets=new Map();
    for(const iid of w.instances){
      const inst=instances[iid];
      if(inst)offsets.set(iid,{dx:inst.x-w.x,dy:inst.y-w.y});
    }
    const subWrapOffsets=new Map();
    const q=[w.id],seen=new Set([w.id]);
    while(q.length){
      const pid=q.shift();
      for(const cw2 of wrappers){
        if(cw2.parent===pid&&!seen.has(cw2.id)){
          seen.add(cw2.id);q.push(cw2.id);
          subWrapOffsets.set(cw2.id,{dx:cw2.x-w.x,dy:cw2.y-w.y});
        }
      }
    }
    collapsedSaved.set(w.id,{origX:w.x,origY:w.y,offsets,subWrapOffsets});
  }

  // Helper: map any instance id inside a level's member nodes to its level node id
  const _buildEdgesForLevel=(levelNodes,memberToNode)=>{
    const pairStats=new Map(); // "u|v" -> { wUV, wVU, biasSumU, biasSumV, cnt }
    const clkRstOut=new Map(); // nodeId -> Set<targetNodeId>
    const allOut=new Map();    // nodeId -> Set<targetNodeId>
    const dataInCnt=new Map(); // nodeId -> count
    const dataOutCnt=new Map();// nodeId -> count
    for(const n of levelNodes){
      clkRstOut.set(n.id,new Set());
      allOut.set(n.id,new Set());
      dataInCnt.set(n.id,0);
      dataOutCnt.set(n.id,0);
    }
    const portRelY=(inst,pName)=>{
      if(!inst||!inst.ports||inst.ports.length<=1)return 0.5;
      const idx=inst.getPort?.(pName)?.declIndex??inst.ports.findIndex(p=>p.name===pName);
      return idx>=0?idx/(inst.ports.length-1):0.5;
    };
    for(const c of connections){
      if(c.srcInst===c.dstInst)continue; // skip self-loops
      const u=memberToNode.get(c.srcInst),v=memberToNode.get(c.dstInst);
      if(!u||!v||u===v)continue;
      const si=instances[c.srcInst],di=instances[c.dstInst];
      const sp=si?.getPort(c.srcPort),dp=di?.getPort(c.dstPort);
      const isCR=!!(sp?.isClk||sp?.isRst||dp?.isClk||dp?.isRst||si?.clocks?.includes(c.srcPort)||si?.resets?.includes(c.srcPort)||di?.clocks?.includes(c.dstPort)||di?.resets?.includes(c.dstPort));
      allOut.get(u)?.add(v);
      if(isCR){
        clkRstOut.get(u)?.add(v);
        continue; // skip clk/rst edges from main dataflow
      }
      const w=(sp?.direction==='interface'||dp?.direction==='interface')?10:1;
      dataOutCnt.set(u,(dataOutCnt.get(u)||0)+w);
      dataInCnt.set(v,(dataInCnt.get(v)||0)+w);
      const a=u<v?u:v,b=u<v?v:u;
      const key=a+'|'+b;
      if(!pairStats.has(key))pairStats.set(key,{a,b,wAB:0,wBA:0,bA:0,bB:0,cnt:0});
      const st=pairStats.get(key);
      const pyS=portRelY(si,c.srcPort),pyD=portRelY(di,c.dstPort);
      if(u===a){st.wAB+=w;st.bA+=pyS*w;st.bB+=pyD*w;}
      else{st.wBA+=w;st.bA+=pyD*w;st.bB+=pyS*w;}
      st.cnt+=w;
    }
    // Tag pure infrastructure broadcast nodes (CRG / Reset Gen)
    for(const n of levelNodes){
      const crT=clkRstOut.get(n.id)?.size||0;
      const allT=allOut.get(n.id)?.size||0;
      const dIn=dataInCnt.get(n.id)||0;
      const dOut=dataOutCnt.get(n.id)||0;
      n.isInfra=
        (crT>=2&&dIn<=1&&dOut===0)||
        (allT>=4&&dIn<=1&&(crT>=2||crT>=dOut));
    }
    // Aggregate net directed edges
    const edges=[];
    for(const st of pairStats.values()){
      const total=st.wAB+st.wBA;
      if(total<=0)continue;
      let u=st.a,v=st.b,biasU=st.bA/st.cnt,biasV=st.bB/st.cnt;
      if(st.wBA>st.wAB){u=st.b;v=st.a;biasU=st.bB/st.cnt;biasV=st.bA/st.cnt;}
      else if(st.wAB===st.wBA){
        // Tie-break by protocol role if available
        const ia=instances[st.a],ib=instances[st.b];
        const aIsMaster=ia?.portGroups?.some(g=>g.role==='master');
        const bIsMaster=ib?.portGroups?.some(g=>g.role==='master');
        if(bIsMaster&&!aIsMaster){u=st.b;v=st.a;biasU=st.bB/st.cnt;biasV=st.bA/st.cnt;}
      }
      edges.push({u,v,weight:total,portBiasU:biasU,portBiasV:biasV});
    }
    return edges;
  };

  // Bottom-up recursive solver for a non-collapsed wrapper
  const wrapLayouts=new Map(); // wrapId -> { w, h, children: [{type:'inst'|'wrap', id, rx, ry}] }
  const PAD_X=30,PAD_TOP=44,PAD_BOT=30;

  const _solveWrapper=w=>{
    if(w.collapsed){
      const cs=collapsedSizes.get(w.id)||{w:260,h:120};
      wrapLayouts.set(w.id,{w:cs.w,h:cs.h,children:[]});
      return;
    }
    const childWraps=wrappers.filter(cw=>cw.parent===w.id);
    for(const cw of childWraps){
      if(!wrapLayouts.has(cw.id))_solveWrapper(cw);
    }
    const childWrapInsts=new Set();
    for(const cw of childWraps){for(const iid of cw.instances)childWrapInsts.add(iid);}
    const directInsts=[...w.instances].filter(iid=>instances[iid]&&!childWrapInsts.has(iid));

    const levelNodes=[];
    const memberToNode=new Map();
    for(const iid of directInsts){
      const inst=instances[iid],s=instSizes.get(iid)||{w:220,h:80};
      levelNodes.push({id:iid,w:s.w,h:s.h,x:inst.x,y:inst.y,isInfra:false,_kind:'inst'});
      memberToNode.set(iid,iid);
    }
    for(const cw of childWraps){
      const wl=wrapLayouts.get(cw.id)||{w:cw.w||260,h:cw.h||160};
      levelNodes.push({id:cw.id,w:wl.w,h:wl.h,x:cw.x,y:cw.y,isInfra:false,_kind:'wrap'});
      for(const iid of cw.instances)memberToNode.set(iid,cw.id);
    }
    const edges=_buildEdgesForLevel(levelNodes,memberToNode);
    const res=_layoutGraphLevel(levelNodes,edges,{dir,density});
    const children=[];
    for(const n of levelNodes){
      const pt=res.pos.get(n.id)||{x:0,y:0};
      children.push({type:n._kind,id:n.id,rx:PAD_X+pt.x,ry:PAD_TOP+pt.y});
    }
    const boxW=Math.max(240,res.width+PAD_X*2);
    const boxH=Math.max(140,res.height+PAD_TOP+PAD_BOT);
    wrapLayouts.set(w.id,{w:boxW,h:boxH,children});
  };

  const _applyWrapperAt=(w,wx,wy)=>{
    if(w.collapsed){
      w.x=wx;w.y=wy;
      const saved=collapsedSaved.get(w.id);
      if(saved){
        for(const [iid,off] of saved.offsets.entries()){
          if(instances[iid]){instances[iid].x=wx+off.dx;instances[iid].y=wy+off.dy;}
        }
        for(const [cwid,off] of saved.subWrapOffsets.entries()){
          const cw=wrappers.find(x=>x.id===cwid);
          if(cw){cw.x=wx+off.dx;cw.y=wy+off.dy;}
        }
      }
      return;
    }
    const wl=wrapLayouts.get(w.id);
    if(!wl)return;
    w.x=wx;w.y=wy;w.w=wl.w;w.h=wl.h;
    for(const ch of wl.children){
      if(ch.type==='inst'){
        const inst=instances[ch.id];
        if(inst){inst.x=wx+ch.rx;inst.y=wy+ch.ry;}
      }else{
        const cw=wrappers.find(x=>x.id===ch.id);
        if(cw)_applyWrapperAt(cw,wx+ch.rx,wy+ch.ry);
      }
    }
  };

  // Scope determination: single Wrapper or 2+ selected instances (partial) => local re-layout
  const curSel=typeof getSelectedIds==='function'?getSelectedIds():new Set();
  const selWrap=(typeof selectedWrapper!=='undefined')?selectedWrapper:null;
  const visibleIds=allIds.filter(id=>!(typeof _getOuterCollapsedWrapper==='function'&&_getOuterCollapsedWrapper(id)));

  // Case 1: Single selected wrapper (non-collapsed)
  if(selWrap&&!selWrap.collapsed&&selWrap.instances.size>0&&(curSel.size===0||(curSel.size===selWrap.instances.size&&[...curSel].every(id=>selWrap.instances.has(id))))){
    const origCX=selWrap.x+selWrap.w/2,origCY=selWrap.y+selWrap.h/2;
    _solveWrapper(selWrap);
    const wl=wrapLayouts.get(selWrap.id);
    const nx=Math.max(20,_snap20Round(origCX-wl.w/2));
    const ny=Math.max(20,_snap20Round(origCY-wl.h/2));
    _applyWrapperAt(selWrap,nx,ny);
    // Re-fit ancestor wrappers if any
    let pId=selWrap.parent,topAnc=selWrap;const seen=new Set();
    while(pId&&!seen.has(pId)){
      seen.add(pId);
      const pw=wrappers.find(x=>x.id===pId);if(!pw||pw.collapsed)break;
      let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
      for(const iid of pw.instances){
        if(typeof _getOuterCollapsedWrapper==='function'&&_getOuterCollapsedWrapper(iid))continue;
        const inst=instances[iid],s=instSizes.get(iid);if(!inst||!s)continue;
        minX=Math.min(minX,inst.x);minY=Math.min(minY,inst.y);
        maxX=Math.max(maxX,inst.x+s.w);maxY=Math.max(maxY,inst.y+s.h);
      }
      for(const cw of wrappers.filter(x=>x.parent===pw.id)){
        const cwW=cw.collapsed?(collapsedSizes.get(cw.id)?.w||cw.w):cw.w;
        const cwH=cw.collapsed?(collapsedSizes.get(cw.id)?.h||cw.h):cw.h;
        minX=Math.min(minX,cw.x);minY=Math.min(minY,cw.y);
        maxX=Math.max(maxX,cw.x+cwW);maxY=Math.max(maxY,cw.y+cwH);
      }
      if(minX<Infinity){pw.x=minX-PAD_X;pw.y=minY-PAD_TOP;pw.w=maxX-minX+PAD_X*2;pw.h=maxY-minY+PAD_TOP+PAD_BOT;}
      topAnc=pw;
      pId=pw.parent;
    }
    if(topAnc&&(topAnc.x<20||topAnc.y<20)){
      const dx=Math.max(0,20-topAnc.x),dy=Math.max(0,20-topAnc.y);
      const q=[topAnc],shiftedW=new Set([topAnc.id]),shiftedI=new Set();
      while(q.length){
        const curW=q.shift();
        curW.x+=dx;curW.y+=dy;
        for(const iid of curW.instances){
          if(!shiftedI.has(iid)&&instances[iid]){shiftedI.add(iid);instances[iid].x+=dx;instances[iid].y+=dy;}
        }
        for(const cw of wrappers){
          if(cw.parent===curW.id&&!shiftedW.has(cw.id)){shiftedW.add(cw.id);q.push(cw);}
        }
      }
    }
    if(!opts.deferRender&&typeof resizeCanvasExtent==='function')resizeCanvasExtent();
    if(!opts.deferRender&&typeof renderAllInstances==='function')renderAllInstances();
    if(!opts.silent&&typeof toast==='function')toast(`Re-laid out wrapper ${selWrap.instanceName}`,'success');
    return;
  }

  // Case 2: Partial multi-selection (2+ instances, strictly fewer than all visible instances)
  const selVisible=[...curSel].filter(id=>instances[id]&&!(typeof _getOuterCollapsedWrapper==='function'&&_getOuterCollapsedWrapper(id)));
  if(selVisible.length>=2&&selVisible.length<visibleIds.length){
    let origMinX=Infinity,origMinY=Infinity,origMaxX=-Infinity,origMaxY=-Infinity;
    const levelNodes=[];
    const memberToNode=new Map();
    for(const iid of selVisible){
      const inst=instances[iid],s=instSizes.get(iid)||{w:220,h:80};
      origMinX=Math.min(origMinX,inst.x);origMinY=Math.min(origMinY,inst.y);
      origMaxX=Math.max(origMaxX,inst.x+s.w);origMaxY=Math.max(origMaxY,inst.y+s.h);
      levelNodes.push({id:iid,w:s.w,h:s.h,x:inst.x,y:inst.y,isInfra:false});
      memberToNode.set(iid,iid);
    }
    const origCX=(origMinX+origMaxX)/2,origCY=(origMinY+origMaxY)/2;
    const edges=_buildEdgesForLevel(levelNodes,memberToNode);
    const res=_layoutGraphLevel(levelNodes,edges,{dir,density});
    const shiftX=Math.max(20,_snap20Round(origCX-res.width/2));
    const shiftY=Math.max(20,_snap20Round(origCY-res.height/2));
    for(const n of levelNodes){
      const pt=res.pos.get(n.id)||{x:0,y:0};
      instances[n.id].x=shiftX+pt.x;
      instances[n.id].y=shiftY+pt.y;
    }
    // Expand any enclosing non-collapsed wrappers cleanly
    const depthSorted=[...wrappers].sort((a,b)=>wrapDepth(b)-wrapDepth(a));
    for(const w of depthSorted){
      if(w.collapsed||hasCollapsedAnc(w))continue;
      const touches=selVisible.some(id=>w.instances.has(id));
      if(!touches)continue;
      let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
      for(const iid of w.instances){
        if(typeof _getOuterCollapsedWrapper==='function'&&_getOuterCollapsedWrapper(iid))continue;
        const inst=instances[iid],s=instSizes.get(iid);if(!inst||!s)continue;
        minX=Math.min(minX,inst.x);minY=Math.min(minY,inst.y);
        maxX=Math.max(maxX,inst.x+s.w);maxY=Math.max(maxY,inst.y+s.h);
      }
      for(const cw of wrappers.filter(x=>x.parent===w.id)){
        const cwW=cw.collapsed?(collapsedSizes.get(cw.id)?.w||cw.w):cw.w;
        const cwH=cw.collapsed?(collapsedSizes.get(cw.id)?.h||cw.h):cw.h;
        minX=Math.min(minX,cw.x);minY=Math.min(minY,cw.y);
        maxX=Math.max(maxX,cw.x+cwW);maxY=Math.max(maxY,cw.y+cwH);
      }
      if(minX<Infinity){w.x=minX-PAD_X;w.y=minY-PAD_TOP;w.w=maxX-minX+PAD_X*2;w.h=maxY-minY+PAD_TOP+PAD_BOT;}
    }
    // [v3.7.1 micasoc2 P2-4] Prevent affected root wrappers from going into negative coordinates
    const affectedRoots=wrappers.filter(w=>!w.parent&&!w.collapsed&&selVisible.some(id=>w.instances.has(id)));
    for(const rootW of affectedRoots){
      if(rootW.x<20||rootW.y<20){
        const dxShift=Math.max(0,20-rootW.x),dyShift=Math.max(0,20-rootW.y);
        const subWraps=wrapperSubtree(rootW);
        const shiftedInsts=new Set();
        for(const sw of subWraps){
          sw.x+=dxShift;sw.y+=dyShift;
          for(const iid of sw.instances){
            if(shiftedInsts.has(iid))continue;
            shiftedInsts.add(iid);
            if(instances[iid]){instances[iid].x+=dxShift;instances[iid].y+=dyShift;}
          }
        }
      }
    }
    if(!opts.deferRender&&typeof resizeCanvasExtent==='function')resizeCanvasExtent();
    if(!opts.deferRender&&typeof renderAllInstances==='function')renderAllInstances();
    if(!opts.silent&&typeof toast==='function')toast(`Re-laid out ${selVisible.length} selected instance(s)`,'success');
    return;
  }

  // Case 3: Full canvas recursive layout (bottom-up wrappers, then root)
  const orderedWraps=[...wrappers].filter(w=>!hasCollapsedAnc(w)).sort((a,b)=>wrapDepth(b)-wrapDepth(a));
  for(const w of orderedWraps)_solveWrapper(w);

  const rootWraps=wrappers.filter(w=>!w.parent);
  const inAnyWrap=new Set();
  for(const w of rootWraps){for(const iid of w.instances)inAnyWrap.add(iid);}
  const rootInsts=allIds.filter(id=>!inAnyWrap.has(id));

  const rootNodes=[];
  const memberToNode=new Map();
  for(const iid of rootInsts){
    const inst=instances[iid],s=instSizes.get(iid)||{w:220,h:80};
    rootNodes.push({id:iid,w:s.w,h:s.h,x:inst.x,y:inst.y,isInfra:false,_kind:'inst'});
    memberToNode.set(iid,iid);
  }
  for(const w of rootWraps){
    const wl=wrapLayouts.get(w.id)||{w:w.w||260,h:w.h||160};
    rootNodes.push({id:w.id,w:wl.w,h:wl.h,x:w.x,y:w.y,isInfra:false,_kind:'wrap'});
    for(const iid of w.instances)memberToNode.set(iid,w.id);
  }
  const rootEdges=_buildEdgesForLevel(rootNodes,memberToNode);
  const res=_layoutGraphLevel(rootNodes,rootEdges,{dir,density});
  const baseX=80,baseY=80;
  for(const n of rootNodes){
    const pt=res.pos.get(n.id)||{x:0,y:0};
    if(n._kind==='inst'){
      instances[n.id].x=baseX+pt.x;
      instances[n.id].y=baseY+pt.y;
    }else{
      const w=wrappers.find(x=>x.id===n.id);
      if(w)_applyWrapperAt(w,baseX+pt.x,baseY+pt.y);
    }
  }
  if(!opts.deferRender&&typeof resizeCanvasExtent==='function')resizeCanvasExtent();
  if(!opts.deferRender&&typeof renderAllInstances==='function')renderAllInstances();
  if(!opts.deferRender&&typeof _fitView==='function'&&typeof canvasWrap!=='undefined')_fitView();
  if(!opts.silent&&typeof toast==='function')toast('Layout complete','success');
  return true; // Full canvas layout requests fit after deferred rendering.
}

if(typeof document!=='undefined'){
  document.getElementById('btn-fit')?.addEventListener('click',_fitView);
  document.getElementById('btn-auto-layout')?.addEventListener('click',()=>autoLayoutCanvas());
}
