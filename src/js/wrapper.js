// ============================================================
// WRAPPER
// ============================================================
if(typeof document!=='undefined'){
document.getElementById('btn-add-wrapper')?.addEventListener('click',()=>{
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  addWrapperBox();
});
}
function showInOutputTab(name,v){
  if(typeof document==='undefined')return;
  document.querySelectorAll('#bottom-tabs .btab').forEach(t=>t.classList.remove('active'));
  document.querySelector('#bottom-tabs .btab[data-tab="output"]').classList.add('active');
  document.getElementById('bottom-source').style.display='none';
  document.getElementById('bottom-output').style.display='block';
  document.getElementById('bottom-log').style.display='none';
  document.getElementById('bottom-outline').style.display='none';
  const tp=document.getElementById('bottom-topports');if(tp)tp.style.display='none';
  document.getElementById('bottom-errors').style.display='none';
  highlightSV(document.getElementById('bottom-output').querySelector('code'),v);
  if(!bottomVisible){document.getElementById('bottom-panel').style.display='flex';bottomVisible=true;}
}
// ============================================================
// DUPLICATE BUTTON
// ============================================================
if(typeof document!=='undefined'){
document.getElementById('btn-duplicate')?.addEventListener('click',()=>{
  if(typeof guardReadOnly==='function'&&guardReadOnly())return;
  if(getSelectedIds().size)duplicateInstance(selectedId);else toast('Select an instance first','error');
});
}
