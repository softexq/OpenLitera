/* 16-bookmarks.js — part of OpenLiteraReader.
   Bookmarks you set by hand: the ribbon button in the top bar, the ribbons
   that then show on the page rail's thumbnails, and the list of them pinned
   at the top of that rail.
   Loaded as a plain (non-module) script, in numeric order, from index.html —
   it shares one global scope with every other 0X-*.js file, the same as if
   this were all still one <script> block. Keep that load order when adding
   a new file: anything referenced immediately at the top level (not inside
   a function) must already have been loaded by an earlier file. */

/* Separate from the reading position in js/15, deliberately, even though
   both are "a page in a book kept on this device". The reading position is
   one page that the app overwrites constantly and may prune away; a
   bookmark is a page a person chose, and losing one because they read
   eighty other books since is not a trade worth making. Different meaning,
   different lifetime, different key. */
const MARK_KEY='openlitera-marks';
const MARK_MAX=200;   /* books tracked, not bookmarks — a book keeps as many as it likes */

function readMarks(){
  try{ return JSON.parse(localStorage.getItem(MARK_KEY))||{}; }catch(e){ return {}; }
}
function writeMarks(all){
  const keys=Object.keys(all);
  if(keys.length>MARK_MAX){
    keys.sort((a,b)=>(all[b].t||0)-(all[a].t||0));
    const trimmed={};
    keys.slice(0,MARK_MAX).forEach(k=>trimmed[k]=all[k]);
    all=trimmed;
  }
  try{ localStorage.setItem(MARK_KEY,JSON.stringify(all)); }catch(e){}
}

/* The open book's pages are held in memory as well as on disk: syncMarkBtn
   runs on scroll, and re-parsing the whole store out of localStorage on
   every scroll event to answer "is this one page bookmarked" would be
   pointless work in the middle of the frame budget. */
let curMarks=[];
function loadMarks(){
  const e=bookId?readMarks()[bookId]:null;
  curMarks=(e&&Array.isArray(e.pages))?e.pages.slice():[];
}

function toggleMark(page){
  if(!bookId||!pdfDoc) return;
  page=Math.max(1,Math.min(numPages,page|0));
  const all=readMarks();
  const entry=all[bookId]||{pages:[]};
  const i=entry.pages.indexOf(page);
  const adding=i<0;
  if(adding){ entry.pages.push(page); entry.pages.sort((a,b)=>a-b); }
  else entry.pages.splice(i,1);
  entry.t=Date.now();
  if(entry.pages.length) all[bookId]=entry; else delete all[bookId];
  writeMarks(all);
  refreshBookmarks();
  showToast(adding?'Bookmarked page '+page:'Bookmark removed from page '+page,
            'Undo',()=>toggleMark(page));
}

/* ---------- the button ---------- */
function syncMarkBtn(){
  const b=$('#markBtn');
  if(!b) return;
  const on=curMarks.indexOf(currentPage)>=0;
  b.classList.toggle('active',on);
  b.title=on?'Remove the bookmark on page '+currentPage:'Bookmark page '+currentPage;
  b.setAttribute('aria-pressed',on?'true':'false');
}
$('#markBtn').addEventListener('click',()=>toggleMark(currentPage));

/* currentPage is updated by updateProgressFromScroll (js/06) before this
   listener runs, since that one is registered first. Only touching the DOM
   when the page number actually changes keeps this off the scroll path for
   all the events where nothing about the button would differ. */
let lastMarkPage=-1;
viewer.addEventListener('scroll',()=>{
  if(currentPage!==lastMarkPage){ lastMarkPage=currentPage; syncMarkBtn(); }
},{passive:true});

/* ---------- ribbons on the page rail ---------- */
function paintThumbRibbons(){
  sidebar.querySelectorAll('.thumb').forEach(t=>
    t.classList.toggle('marked',curMarks.indexOf(+t.dataset.page)>=0));
}

/* The rail already lists every page and already jumps to one when tapped,
   so the bookmarks get pinned to the top of it rather than put in a panel
   of their own — but as their own short list, because hunting for three
   ribbons among five hundred thumbnails is not a list. */
function paintMarkStrip(){
  let strip=$('#markStrip');
  if(!curMarks.length){ if(strip) strip.remove(); return; }
  if(!strip){
    strip=document.createElement('div');
    strip.id='markStrip';
  }
  /* Placed relative to the CONTENTS box rather than just prepended, because
     buildContents() (js/12) prepends that box whenever chapters load or the
     chapter toggle flips — which can happen before or after a bookmark is
     made. Recomputing the spot each time keeps the rail reading
     contents, then bookmarks, then pages, whichever order they arrived in. */
  const tocEl=sidebar.querySelector('.tocBox');
  if(tocEl) tocEl.after(strip); else sidebar.prepend(strip);
  strip.innerHTML='<div class="markStripLabel">Bookmarks</div>';
  const chips=document.createElement('div');
  chips.className='markChips';
  curMarks.forEach(p=>{
    const c=document.createElement('button');
    c.className='markChip';
    c.textContent='p. '+p;
    c.title='Go to page '+p;
    c.addEventListener('click',()=>{ goToPage(p); closeSidebar(); });
    chips.appendChild(c);
  });
  strip.appendChild(chips);
}

/* Called whenever the marks change, and once per book from buildPages()
   after the rail's thumbnails exist to hang ribbons on. */
function refreshBookmarks(){
  loadMarks();
  lastMarkPage=currentPage;
  syncMarkBtn();
  paintThumbRibbons();
  paintMarkStrip();
}
