/* 07-bookmarks.js — part of OpenLiteraReader.
   Bookmarks you set by hand: the ribbon button in the text reader's top
   bar, listed again under the chapters sheet (js/08).
   Loaded as a plain (non-module) script, in numeric order, from index.html —
   it shares one global scope with every other 0X-*.js file, the same as if
   this were all still one <script> block. Keep that load order when adding
   a new file: anything referenced immediately at the top level (not inside
   a function) must already have been loaded by an earlier file. */

/* Separate from the reading position in js/06, deliberately, even though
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

/* The open book's pages are held in memory as well as on disk:
   syncMarkBtn runs whenever the page being read changes, and re-parsing
   the whole store out of localStorage each time to answer "is this one
   page bookmarked" would be pointless work in the middle of a scroll. */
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

/* An outlined ribbon means "not bookmarked", a filled one means it is. */
function syncMarkBtn(){
  const b=$('#rdMarkBtn');
  if(!b) return;
  const on=curMarks.indexOf(currentPage)>=0;
  b.title=on?'Remove the bookmark on page '+currentPage:'Bookmark page '+currentPage;
  b.setAttribute('aria-label',b.title);
  b.setAttribute('aria-pressed',on?'true':'false');
}

/* Called whenever the marks change, and once per book when it opens. */
function refreshBookmarks(){
  loadMarks();
  syncMarkBtn();
}
