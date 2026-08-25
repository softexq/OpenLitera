/* 04-select-mode.js — part of OpenLiteraReader.
   "Select text" sweep-select mode (Kindle-style drag-to-select) and the Copy pill.
   Loaded as a plain (non-module) script, in numeric order, from index.html —
   it shares one global scope with every other 0X-*.js file, the same as if
   this were all still one <script> block. Keep that load order when adding
   a new file: anything referenced immediately at the top level (not inside
   a function) must already have been loaded by an earlier file. */

/* ---------- SELECT MODE: drag across text to sweep-select (Kindle-style) ---------- */
const copyPill=$('#copyPill'), quickPop=$('#quickPop'), selectHint=$('#selectHint');
const dictPanel=$('#dictPanel'), dictScrim=$('#dictScrim'), dictBody=$('#dictBody');
function caretRange(x,y){
  if(document.caretRangeFromPoint) return document.caretRangeFromPoint(x,y);
  if(document.caretPositionFromPoint){
    const p=document.caretPositionFromPoint(x,y);
    if(p){ const r=document.createRange(); r.setStart(p.offsetNode,p.offset); r.collapse(true); return r; }
  }
  return null;
}
function inTextLayer(node){
  const el=node && (node.nodeType===1?node:node.parentElement);
  return el && el.closest && el.closest('.textLayer,.transLayer');
}

let anchorR=null, anchorWord=null, selecting=false, lastPt=null, selRaf=0;
/* first-use hints for select-mode / quick-translate — each shown once
   ever, then remembered (falls back to "always show" if storage isn't
   available, e.g. some restrictive embedded contexts) */
function hintSeen(key){
  try{ return localStorage.getItem('olr-hint-'+key)==='1'; }catch(e){ return false; }
}
function markHintSeen(key){
  try{ localStorage.setItem('olr-hint-'+key,'1'); }catch(e){}
}
function showHintOnce(key,text){
  if(hintSeen(key)){ selectHint.classList.remove('show'); return; }
  selectHint.textContent=text;
  selectHint.classList.add('show');
  markHintSeen(key);
}

function enterSelectMode(on){
  selectMode=on;
  document.body.classList.toggle('selectmode',on);
  $('#selectBtn').classList.toggle('active',on);
  if(on) showHintOnce('selectMode','Drag across the text to select · tap the button again to exit');
  else selectHint.classList.remove('show');
  const s=window.getSelection(); if(s) s.removeAllRanges();
  copyPill.classList.remove('show');
  anchorR=null; anchorWord=null; selecting=false; lastPt=null;
  if(selRaf){ cancelAnimationFrame(selRaf); selRaf=0; }   /* a mode flip mid-drag would otherwise leave the edge-scroll ticking */
  if(on) document.body.classList.remove('hud-hidden');
  syncModeNavGuard();
}
$('#selectBtn').addEventListener('click',()=>enterSelectMode(!selectMode));

/* ---------- where a word starts and ends ----------
   Snapping both ends of a sweep out to whole words is what makes this
   usable with a fingertip. Text on a page sits about ten pixels tall while
   a fingertip covers forty of them — so asking someone to land on an exact
   character is asking them to aim at something they can't see, because
   their own finger is on top of it. Snapping means being roughly right is
   enough. It also makes a plain tap select the word under it without any
   extra gesture handling, since the anchor by itself is already a word. */
const WORD_CH=/[\p{L}\p{N}'’\-]/u;
function wordRangeAt(r){
  const n=r&&r.startContainer;
  if(!n||n.nodeType!==3) return null;
  const t=n.nodeValue||'';
  if(!t.length) return null;
  let i=Math.min(r.startOffset,t.length-1);
  if(!WORD_CH.test(t[i])){
    if(i>0&&WORD_CH.test(t[i-1])) i--;
    else return null;               /* genuinely in a gap — let the plain caret stand */
  }
  let a=i,b=i;
  while(a>0&&WORD_CH.test(t[a-1])) a--;
  while(b+1<t.length&&WORD_CH.test(t[b+1])) b++;
  const w=document.createRange();
  w.setStart(n,a); w.setEnd(n,b+1);
  return w;
}

/* caretRangeFromPoint answers for one exact pixel, and between two lines —
   or just past the end of a short line — that pixel belongs to no text at
   all. Trying a few points above and below turns those misses into the
   word the person obviously meant, rather than a gesture that does
   nothing and reads as the app ignoring them. */
const PROBE=[0,-6,6,-12,12];
function textCaretAt(x,y){
  for(let k=0;k<PROBE.length;k++){
    const r=caretRange(x,y+PROBE[k]);
    if(r&&inTextLayer(r.startContainer)) return r;
  }
  return null;
}

function unionRange(a,b){
  if(!a) return b||null;
  if(!b) return a;
  try{
    const r=document.createRange();
    const aFirst=a.compareBoundaryPoints(Range.START_TO_START,b)<=0;
    r.setStart(aFirst?a.startContainer:b.startContainer,aFirst?a.startOffset:b.startOffset);
    const aLast=a.compareBoundaryPoints(Range.END_TO_END,b)>=0;
    r.setEnd(aLast?a.endContainer:b.endContainer,aLast?a.endOffset:b.endOffset);
    return r;
  }catch(e){ return null; }   /* boundaries in nodes that have since been re-rendered */
}
function applySelection(r){
  if(!r) return;
  const sel=window.getSelection();
  if(!sel) return;
  sel.removeAllRanges(); sel.addRange(r);
}
function extendSelectionTo(x,y){
  const c=textCaretAt(x,y);
  if(!c) return;
  applySelection(unionRange(anchorWord||anchorR,wordRangeAt(c)||c));
}

viewer.addEventListener('pointerdown',e=>{
  if(!selectMode) return;
  const r=textCaretAt(e.clientX,e.clientY);
  if(!r) return;
  e.preventDefault();
  anchorR=r; anchorWord=wordRangeAt(r)||r; selecting=true;
  lastPt={x:e.clientX,y:e.clientY};
  applySelection(anchorWord.cloneRange());   /* a tap on its own already selects that word */
  copyPill.classList.remove('show');
  viewer.setPointerCapture&&viewer.setPointerCapture(e.pointerId);
});
viewer.addEventListener('pointermove',e=>{
  if(!selectMode||!selecting||!anchorWord) return;
  e.preventDefault();
  lastPt={x:e.clientX,y:e.clientY};
  if(!selRaf) selRaf=requestAnimationFrame(tickSelect);
},{passive:false});

/* One selection rebuild per frame instead of one per pointer event: a
   finger crossing a page fires moves faster than the screen refreshes, and
   every rebuild tears the range down and re-adds it, which is what the
   jitter during a drag actually was. The same tick handles dragging past
   the top or bottom edge, so a sweep can carry on past the end of the
   screen the way it does in a book app rather than stopping at the fold —
   select mode holds the page still, so without this there was no way to
   take a selection beyond what was already visible. */
const EDGE_ZONE=70, EDGE_SPEED=20;
function tickSelect(){
  selRaf=0;
  if(!selecting||!lastPt) return;
  extendSelectionTo(lastPt.x,lastPt.y);
  const box=viewer.getBoundingClientRect();
  let dy=0;
  if(lastPt.y<box.top+EDGE_ZONE) dy=-(box.top+EDGE_ZONE-lastPt.y)/EDGE_ZONE*EDGE_SPEED;
  else if(lastPt.y>box.bottom-EDGE_ZONE) dy=(lastPt.y-(box.bottom-EDGE_ZONE))/EDGE_ZONE*EDGE_SPEED;
  if(dy){
    viewer.scrollTop+=dy;
    selRaf=requestAnimationFrame(tickSelect);   /* keep going while the finger stays at the edge */
  }
}
['pointerup','pointercancel'].forEach(ev=>viewer.addEventListener(ev,()=>{
  if(!selectMode) return;
  selecting=false; lastPt=null;
  if(selRaf){ cancelAnimationFrame(selRaf); selRaf=0; }
  const s=window.getSelection();
  copyPill.classList.toggle('show', !!(s && !s.isCollapsed && s.toString().trim()));
}));

async function doCopy(text){
  try{ await navigator.clipboard.writeText(text); }
  catch(e){
    const ta=document.createElement('textarea'); ta.value=text;
    ta.style.position='fixed'; ta.style.opacity='0'; document.body.appendChild(ta);
    ta.select(); document.execCommand('copy'); ta.remove();
  }
}
copyPill.addEventListener('click',async()=>{
  const s=window.getSelection(); const text=s?s.toString().trim():'';
  if(text){ await doCopy(text); copyPill.textContent='Copied ✓'; setTimeout(()=>copyPill.textContent='Copy',1200); }
});
