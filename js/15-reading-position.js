/* 15-reading-position.js — part of OpenLiteraReader.
   Remembers where you stopped reading in each book and puts you back there
   the next time you open it, with no account and no server.
   Loaded as a plain (non-module) script, in numeric order, from index.html —
   it shares one global scope with every other 0X-*.js file, the same as if
   this were all still one <script> block. Keep that load order when adding
   a new file: anything referenced immediately at the top level (not inside
   a function) must already have been loaded by an earlier file. */

/* Why the bookmark lives on the device and not on a server: this app is a
   folder of static files on a CDN, so there is no server-side "you" to hang
   a bookmark on in the first place. The obvious-looking substitute — keying
   the bookmark by IP address — is worse than having no feature at all: an
   entire mobile carrier shares one address behind CGNAT, so strangers would
   overwrite each other's places; home addresses rotate on a DHCP renew; and
   walking out of the front door swaps WiFi for cellular mid-chapter and
   loses the book. The browser already knows which browser it is, and that is
   the only identity a bookmark needs.

   Two honest limitations come with that. The bookmark is per-device, so a
   phone and a laptop keep separate places in the same book. And iOS Safari
   evicts a site's storage after seven days without a visit — unless the site
   has been added to the Home Screen, which manifest.json already supports,
   so the fix there is "install it" rather than anything in this file. */

const POS_KEY='openlitera-pos';
const POS_MAX=80;   /* a bookmark is ~70 bytes, but an unbounded store is still unbounded — keep the most recently read books and drop the tail */

function readPositions(){
  try{ return JSON.parse(localStorage.getItem(POS_KEY))||{}; }catch(e){ return {}; }
}
function writePositions(all){
  const keys=Object.keys(all);
  if(keys.length>POS_MAX){
    keys.sort((a,b)=>(all[b].t||0)-(all[a].t||0));
    const trimmed={};
    keys.slice(0,POS_MAX).forEach(k=>trimmed[k]=all[k]);
    all=trimmed;
  }
  try{ localStorage.setItem(POS_KEY,JSON.stringify(all)); }catch(e){ /* private mode, or the quota is full — reading still works, it just won't be remembered */ }
}

/* A shelf book is identified by its path, which build-books-list.js derives
   from the filename and which therefore survives a redeploy. A dragged-in
   file has no path at all, so name + byte length stands in: the same book
   opened twice from the same folder matches, while two different books that
   happen to share a name almost never do. */
function bookIdFor(file,libPath){
  if(libPath) return 'lib:'+libPath;
  return 'file:'+(file?file.name:'?')+':'+(file&&file.size||0);
}

let posReady=false;
/* Called by loadFile() the moment a book starts opening.
   posReady is the guard against the app overwriting a bookmark with the
   place it hasn't restored yet: between opening a book and restoring it,
   currentPage still reads 1, so a save triggered in that window — closing
   the tab, or switching apps on a phone while the first pages render —
   would file page 1 as "where you got to" and lose the real place. Nothing
   is written until the saved place has been put back. */
function beginReadingPosition(file,libPath){
  bookId=bookIdFor(file,libPath);
  posReady=false;
}

/* Stored as a page number plus how far down that page you were, rather than
   a raw scroll offset. A scroll offset is meaningless the moment anything
   changes the document's height — a different zoom level, a phone turned
   sideways, one-page vs two-page view — whereas "page 137, a third of the
   way down" survives all of them, because it is re-measured against
   whatever that page's box happens to be this time. */
function saveReadingPosition(){
  if(!posReady||!bookId||!pdfDoc||!numPages) return;
  const box=pageBoxes[currentPage-1];
  if(!box||!box.offsetHeight) return;
  let o=(viewer.scrollTop+chromeH()-box.offsetTop)/box.offsetHeight;
  o=o<0?0:o>1?1:o;
  const all=readPositions();
  all[bookId]={p:currentPage,o:+o.toFixed(4),n:numPages,t:Date.now()};
  writePositions(all);
}

function scrollToPosition(pos){
  const box=pageBoxes[pos.p-1];
  if(!box) return;
  viewer.scrollTop=Math.max(0,box.offsetTop-chromeH()+(pos.o||0)*box.offsetHeight);
}

/* Called at the end of buildPages(). The first scroll lands roughly, because
   every page that hasn't rendered yet is still standing at its estimated
   height; forcing the target page to render and then scrolling a second time
   lands exactly, since by then the one box being measured against is real. */
async function restoreReadingPosition(){
  if(!bookId){ posReady=true; return; }
  const pos=readPositions()[bookId];
  if(!pos||!pos.p){ posReady=true; return; }   /* nothing saved for this book — start saving straight away */
  pos.p=Math.max(1,Math.min(numPages,pos.p|0));
  if(pos.p===1&&!(pos.o>0.05)){ posReady=true; return; }   /* never got past the first screen — nothing worth restoring, and no toast about it */
  scrollToPosition(pos);
  updateProgressFromScroll();   /* synchronously, so the page badge can never sit on "1" while the viewer is at 137 — requestAnimationFrame below is suspended entirely while a tab is in the background */
  try{ await renderPage(pos.p); }catch(e){}
  posReady=true;
  requestAnimationFrame(()=>{
    scrollToPosition(pos);
    updateProgressFromScroll();
    showResumeToast(pos.p);
  });
}

/* ---------- saving as you read ----------
   Throttled to once a second: a flung scroll fires scroll events far faster
   than that, and localStorage writes are synchronous, so writing on every
   one would land right in the middle of the frame budget. The trailing call
   matters more than the leading one — it's what records where the fling
   actually stopped. */
let posTimer=null,posPending=false;
function queueSavePosition(){
  if(posTimer){ posPending=true; return; }
  saveReadingPosition();
  posTimer=setTimeout(()=>{
    posTimer=null;
    if(posPending){ posPending=false; queueSavePosition(); }
  },1000);
}
viewer.addEventListener('scroll',()=>{
  if(!pinching&&!layoutSettling) queueSavePosition();
},{passive:true});

/* visibilitychange is the one that actually fires on a phone. Switching apps,
   locking the screen, or closing a tab can end the page without ever firing
   beforeunload — iOS in particular may never run it — so the bookmark is
   committed the moment the page is backgrounded, not on the way out. */
document.addEventListener('visibilitychange',()=>{
  if(document.visibilityState==='hidden') saveReadingPosition();
});
window.addEventListener('pagehide',saveReadingPosition);

/* ---------- the little note along the bottom ----------
   One element reused for anything that needs a word and an undo — resuming
   a book here, confirming a bookmark over in js/16-bookmarks.js. The action
   button carries whatever callback the current message handed it, so there
   is one listener rather than one per kind of message. */
let toastTimer=null,toastFn=null;
function showToast(msg,actionLabel,onAction){
  const t=$('#toast');
  if(!t) return;
  $('#toastMsg').textContent=msg;
  const btn=$('#toastAction');
  toastFn=onAction||null;
  btn.textContent=actionLabel||'';
  btn.style.display=actionLabel?'':'none';
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer=setTimeout(hideToast,6000);
}
function hideToast(){
  clearTimeout(toastTimer);
  const t=$('#toast');
  if(t) t.classList.remove('show');
}
function showResumeToast(page){
  showToast('Picked up at page '+page,'Start over',()=>goToPage(1));
}
$('#toastAction').addEventListener('click',e=>{
  e.stopPropagation();
  const fn=toastFn;
  hideToast();
  if(fn) fn();
});
$('#toast').addEventListener('click',hideToast);

/* ---------- how far in you are, on the shelf ----------
   Read from the same store the reader writes to, so a cover can never
   disagree with the book behind it. */
function shelfProgress(libPath){
  const pos=readPositions()['lib:'+libPath];
  if(!pos||!pos.n||pos.n<2) return null;
  const done=(pos.p-1+(pos.o||0))/pos.n;
  return {pct:Math.max(0,Math.min(1,done)),page:pos.p,total:pos.n};
}
function paintShelfProgress(libPath,itemEl){
  const pr=shelfProgress(libPath);
  if(!pr||pr.pct<=0) return;
  const cover=itemEl.querySelector('.bookCover');
  if(cover){
    const bar=document.createElement('div');
    bar.className='bookProgress';
    bar.innerHTML='<i style="width:'+(pr.pct*100).toFixed(1)+'%"></i>';
    cover.appendChild(bar);
  }
  const meta=document.createElement('span');
  meta.className='bookMeta';
  meta.textContent='p. '+pr.page+' of '+pr.total;
  itemEl.appendChild(meta);
}
