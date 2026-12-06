// ============================================================
// ZOOM
// ============================================================
function _fitView(){
  const ids=Object.keys(instances);
  if(ids.length===0&&wrappers.length===0){zoom=1;panX=0;panY=0;applyTransform();renderAllConnections();return;}
  let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
  for(const id of ids){
    if(typeof _getOuterCollapsedWrapper==='function'&&_getOuterCollapsedWrapper(id))continue;
    const inst=instances[id];const dom=document.getElementById('inst-'+id);
    if(dom){const r=dom.getBoundingClientRect();minX=Math.min(minX,inst.x);minY=Math.min(minY,inst.y);maxX=Math.max(maxX,inst.x+r.width/zoom);maxY=Math.max(maxY,inst.y+r.height/zoom);}
    else{minX=Math.min(minX,inst.x);minY=Math.min(minY,inst.y);maxX=Math.max(maxX,inst.x+200);maxY=Math.max(maxY,inst.y+60);}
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
  const pad=80;minX-=pad;minY-=pad;maxX+=pad;maxY+=pad;
  const wrapRect=canvasWrap.getBoundingClientRect();
  const vpW=wrapRect.width,vpH=wrapRect.height;
  zoom=Math.min(vpW/(maxX-minX),vpH/(maxY-minY),2);
  panX=(vpW-zoom*(maxX+minX))/2;panY=(vpH-zoom*(maxY+minY))/2;
  applyTransform();renderAllConnections();
}
document.getElementById('btn-fit').addEventListener('click',_fitView);
// Auto Layout: single grid
document.getElementById('btn-auto-layout').addEventListener('click',function(){
  var ids=Object.keys(instances);if(ids.length===0)return;
  if(typeof cola==='undefined'){toast('Auto Layout library is unavailable','error');return;}
  saveSnapshot();
  // Compute instance sizes
  var sizes={},nodeMap={},nodeIdx=0,nodes=[],links=[];
  for(var i=0;i<ids.length;i++){
    var id=ids[i],dom=document.getElementById('inst-'+id);
    var w=dom?dom.getBoundingClientRect().width/zoom:220;
    var h=dom?dom.getBoundingClientRect().height/zoom:60;
    sizes[id]={w:w,h:h};
    nodes.push({id:id,x:instances[id].x+w/2,y:instances[id].y+h/2,width:w+40,height:h+40});
    nodeMap[id]=nodeIdx++;
  }
  // Edges from connections (validate indices)
  var edgeSet=new Set();
  for(var ci=0;ci<connections.length;ci++){
    var c=connections[ci],a=nodeMap[c.srcInst],b=nodeMap[c.dstInst];
    if(a===undefined||b===undefined||a>=nodes.length||b>=nodes.length)continue;
    var key=a<b?a+','+b:b+','+a;
    if(edgeSet.has(key))continue;edgeSet.add(key);
    links.push({source:nodes[a],target:nodes[b]});
  }
  // Build wrapper groups — same hierarchy as outline
  rebuildWrapperHierarchy();
  // [mica6 P1 #7 + mica7 P2 #6] Snapshot collapsed wrapper relative offsets for both internal instances and nested child wrappers
  var collapsedSaved=new Map();
  for(const w of wrappers){
    if(!w.collapsed)continue;
    const offsets=new Map();
    for(const iid of w.instances){
      const inst=instances[iid];
      if(inst)offsets.set(iid,{dx:inst.x-w.x,dy:inst.y-w.y});
    }
    const subWrapOffsets=new Map();
    const q=[w.id],seen=new Set([w.id]);
    while(q.length){
      const pid=q.shift();
      for(const cw of wrappers){
        if(cw.parent===pid&&!seen.has(cw.id)){
          seen.add(cw.id);q.push(cw.id);
          subWrapOffsets.set(cw.id,{dx:cw.x-w.x,dy:cw.y-w.y});
        }
      }
    }
    collapsedSaved.set(w.id,{origX:w.x,origY:w.y,offsets,subWrapOffsets});
  }
  var allGroups=[],wrapGid={};
  var wrapDepth=function(w){var d=0,p=w.parent,seen=new Set();while(p&&!seen.has(p)){seen.add(p);d++;var pw=wrappers.find(x=>x.id===p);if(!pw)break;p=pw.parent;}return d;};
  var orderedWrappers=[...wrappers].sort((a,b)=>wrapDepth(b)-wrapDepth(a));
  for(var wi=0;wi<orderedWrappers.length;wi++){
    var w=orderedWrappers[wi],gidx=allGroups.length;
    var childInsts=new Set(wrappers.filter(cw=>cw.parent===w.id).flatMap(cw=>[...cw.instances]));
    var leaves=[];for(var id of w.instances){if(!childInsts.has(id)){var ni=nodeMap[id];if(ni!==undefined&&ni<nodes.length)leaves.push(ni);}}
    var chGids=[];for(var cw of wrappers)if(cw.parent===w.id&&wrapGid[cw.id]!==undefined)chGids.push(wrapGid[cw.id]);
    allGroups.push({leaves:leaves,groups:chGids,padding:30});wrapGid[w.id]=gidx;
  }
  // Use instance positions as initial, seed grid only for unplaced
  var seedIdx=0;
  for(var i=0;i<nodes.length;i++){
    var s=sizes[nodes[i].id],inst=instances[nodes[i].id];
    if(inst&&inst.x!==0&&inst.y!==0){nodes[i].x=inst.x+s.w/2;nodes[i].y=inst.y+s.h/2;}
    else{nodes[i].x=200+(seedIdx%6)*250;nodes[i].y=200+Math.floor(seedIdx/6)*200;seedIdx++;}
  }
  var groups=allGroups;
  var ratioSize=confLayoutRatio==='portrait'?[675,1200]:confLayoutRatio==='square'?[1200,1200]:[1200,675];
  var linkDist=confLayoutDensity==='compact'?80:confLayoutDensity==='spacious'?250:150;
  var layout=new cola.Layout()
    .nodes(nodes)
    .size(ratioSize)
    .avoidOverlaps(true)
    .handleDisconnected(true);
  if(links.length>0)layout.links(links).linkDistance(linkDist);
  if(groups.length>0)layout.groups(groups);
  layout.start(0,50,80,50);
  for(var i=0;i<nodes.length;i++){
      var n=nodes[i],s=sizes[n.id];
      instances[n.id].x=n.x-s.w/2;
      instances[n.id].y=n.y-s.h/2;
    }
    var depthSorted=[...wrappers].sort((a,b)=>wrapDepth(b)-wrapDepth(a));
    for(const w of depthSorted){
      if(w.collapsed){
        const saved=collapsedSaved.get(w.id);
        let cMinX=Infinity,cMinY=Infinity;
        for(const iid of w.instances){
          const inst=instances[iid];if(!inst)continue;
          cMinX=Math.min(cMinX,inst.x);cMinY=Math.min(cMinY,inst.y);
        }
        if(cMinX<Infinity){w.x=cMinX-30;w.y=cMinY-40;}
        if(saved){
          for(const [iid,off] of saved.offsets.entries()){
            if(instances[iid]){instances[iid].x=w.x+off.dx;instances[iid].y=w.y+off.dy;}
          }
          for(const [cwid,off] of (saved.subWrapOffsets||new Map()).entries()){
            const cw=wrappers.find(x=>x.id===cwid);
            if(cw){cw.x=w.x+off.dx;cw.y=w.y+off.dy;}
          }
        }
        continue;
      }
      var minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
      for(const iid of w.instances){
        const inst=instances[iid],s=sizes[iid];if(!inst||!s)continue;
        minX=Math.min(minX,inst.x);minY=Math.min(minY,inst.y);
        maxX=Math.max(maxX,inst.x+s.w);maxY=Math.max(maxY,inst.y+s.h);
      }
      for(const cw of wrappers.filter(x=>x.parent===w.id)){
        minX=Math.min(minX,cw.x);minY=Math.min(minY,cw.y);
        maxX=Math.max(maxX,cw.x+cw.w);maxY=Math.max(maxY,cw.y+cw.h);
      }
      if(minX<Infinity){w.x=minX-30;w.y=minY-40;w.w=maxX-minX+60;w.h=maxY-minY+70;}
    }
    resizeCanvasExtent();
    renderAllInstances();renderWrappers();renderAllConnectionsRaf();
    _fitView();
    toast('Layout complete','success');
});
