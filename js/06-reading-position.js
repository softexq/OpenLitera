/* 06-reading-position.js — part of OpenLiteraReader.
   Remembers where you stopped reading in each book and puts you back there
   the next time you open it, with no account and no server. Also the little
   note along the bottom, and the how-far-in bar on each shelf cover.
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

/* posReady is the guard against overwriting a bookmark with a place the
   reader hasn't been put back to yet: while a book opens on its saved page,
   the text is still arriving and the column briefly sits at the top of
   that chapter, so a save in that window — switching apps on a phone,
   say — would file the chapter's first page as "where you got to". The
   text reader (js/08) sets it once the saved place is on screen. */
let posReady=false;
function beginReadingPosition(file,libPath){
  bookId=bookIdFor(file,libPath);
  posReady=false;
}

/* Stored as a page number plus how far through that page's text you were —
   "page 137, a third of the way" — which survives a different text size, a
   phone turned sideways, or a translation shown under every paragraph,
   where a raw scroll offset would not. textPosition() is in js/08. */
function capturePosition(){
  return textPosition();
}
function saveReadingPosition(){
  /* while a place is still held, what is stored is better than what is on screen */
  if(!posReady||(rdPin&&rdPin.a)||!bookId||!pdfDoc||!numPages) return;
  const pos=capturePosition();
  if(!pos) return;
  const all=readPositions();
  all[bookId]={p:pos.p,o:+pos.o.toFixed(4),a:placeAnchor()||undefined,n:numPages,t:Date.now()};
  writePositions(all);
}
/* the place to reopen this book at, or null for "from the start" */
function savedPosition(){
  if(!bookId) return null;
  const pos=readPositions()[bookId];
  if(!pos||!pos.p) return null;
  const p=Math.max(1,Math.min(numPages,pos.p|0));
  if(p===1&&!(pos.o>0.05)) return null;   /* never got past the first screen — nothing worth restoring, and no note about it */
  return {p:p,o:pos.o||0,a:pos.a};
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
   a book, a jump with the reading bubble, a bookmark in js/07. The action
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
  showToast('Picked up at page '+page,'Start over',()=>rdGoTo(1,0));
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
/* back on the shelf after reading: the covers show where you got to now */
function refreshShelfProgress(){
  document.querySelectorAll('.bookItem[data-file]').forEach(b=>{
    b.querySelectorAll('.bookProgress,.bookMeta').forEach(el=>el.remove());
    paintShelfProgress(b.dataset.file,b);
  });
}
