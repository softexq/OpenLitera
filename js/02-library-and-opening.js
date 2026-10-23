/* 02-library-and-opening.js — part of OpenLiteraReader.
   Opening a PDF (drag/drop + file picker), the book and audiobook shelves on
   the start screen, and reading a book's chapters from its outline.
   Loaded as a plain (non-module) script, in numeric order, from index.html —
   it shares one global scope with every other 0X-*.js file, the same as if
   this were all still one <script> block. Keep that load order when adding
   a new file: anything referenced immediately at the top level (not inside
   a function) must already have been loaded by an earlier file. */

/* ---------- open file ---------- */
$('#openBtn').addEventListener('click',()=>$('#fileInput').click());
$('#fileInput').addEventListener('change',e=>{
  const f=e.target.files[0];
  e.target.value='';   // so picking the same file again, after closing it, still counts as a change
  if(f) loadFile(f);
});
const dz=$('#dropzone');
['dragenter','dragover'].forEach(ev=>dz.addEventListener(ev,e=>{e.preventDefault();dz.classList.add('drag');}));
['dragleave','drop'].forEach(ev=>dz.addEventListener(ev,e=>{e.preventDefault();dz.classList.remove('drag');}));
dz.addEventListener('drop',e=>{
  const f=e.dataTransfer.files[0];
  if(f && f.type==='application/pdf') loadFile(f);
});

async function loadFile(file,libPath){
  let doc;
  try{
    doc=await pdfjsLib.getDocument({data:await file.arrayBuffer()}).promise;
  }catch(e){
    showToast('Couldn’t open “'+file.name+'” — is it a PDF?');
    return;
  }
  if(pdfDoc) closeBook();
  beginReadingPosition(file,libPath);
  pdfDoc=doc;
  numPages=pdfDoc.numPages;
  landing.classList.add('hidden');
  resetTranslation(file);
  loadChapters();
  startTextReader();
}

/* ---------- chapters, read from the document's own outline ---------- */
let toc=[];
async function loadChapters(){
  toc=[];
  const doc=pdfDoc;
  let out=null;
  try{ out=await doc.getOutline(); }catch(e){}
  if(out&&out.length){
    for(const it of out.slice(0,80)){
      try{
        let dest=it.dest;
        if(typeof dest==='string') dest=await doc.getDestination(dest);
        if(!dest||!dest[0]) continue;
        const idx=await doc.getPageIndex(dest[0]);
        toc.push({title:(it.title||'').trim()||'Untitled',page:idx+1});
      }catch(e){}
    }
    toc.sort((a,b)=>a.page-b.page);
  }
  if(doc===pdfDoc) textReaderTocReady();
}

/* ---------- optional personal library ----------
   Fully optional and self-hosted: if the person deploying this drops PDFs
   into a books/ folder alongside index.html (see build-books-list.js),
   those show up as a tappable shelf under the dropzone. No books.json (or
   a fetch failure, e.g. no books/ folder at all) just leaves the landing
   page exactly as it was, no broken empty section. A tapped entry is
   fetched from the same origin (no CORS to worry about, since it's served
   alongside the app itself), wrapped in a real File so it can go through
   the exact same loadFile() every other PDF already goes through. */
/* Both shelves wait for this before drawing anything: they call helpers
   from files loaded after this one (paintShelfProgress in js/06), and a
   books.json answered straight from the browser's cache can arrive while
   those files are still downloading — which used to throw inside the
   .then, get swallowed by the .catch, and leave no shelf at all. */
const allScriptsLoaded=new Promise(r=>{
  if(document.readyState!=='loading') r();
  else document.addEventListener('DOMContentLoaded',()=>r(),{once:true});
});
(function initBookshelf(){
  const shelf=$('#bookShelf'), list=$('#bookList');
  if(!shelf||!list) return;
  fetch('books/books.json',{cache:'no-store'})
    .then(r=>r.ok?r.json():null)
    .then(items=>allScriptsLoaded.then(()=>items))
    .then(items=>{
      if(!Array.isArray(items)||!items.length) return;
      list.innerHTML='';
      items.forEach(it=>{
        if(!it||!it.file) return;
        const title=(it.title&&String(it.title).trim())||String(it.file).replace(/\.pdf$/i,'');
        const b=document.createElement('button');
        b.className='bookItem';
        b.dataset.file=String(it.file);
        b.innerHTML=
          '<div class="bookCover">'+
            '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">'+
            '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></svg>'+
          '</div>'+
          '<span class="bookTitle">'+escapeHtml(title)+'</span>';
        b.addEventListener('click',()=>openLibraryBook(String(it.file),title));
        list.appendChild(b);
        renderBookCover(String(it.file), b.querySelector('.bookCover'));
        paintShelfProgress(String(it.file), b);
      });
      if(list.children.length) shelf.style.display='flex';
    })
    .catch(()=>{ /* no books/books.json — landing page just stays as it was */ });
})();

/* One page-1 render per shelf entry, small and cheap: getDocument(url)
   (rather than handing it a pre-fetched ArrayBuffer) lets pdf.js use
   range requests, so this only pulls down as much of each PDF as
   rendering page 1 actually needs, not the whole file. A cover is drawn
   in its real colours in any theme, the same way an actual book on a
   shelf doesn't change colour because the room it's in happens to be dim. */
async function renderBookCover(path, coverEl){
  if(!coverEl) return;
  let doc=null;
  try{
    doc=await pdfjsLib.getDocument('books/'+path).promise;
    const page=await doc.getPage(1);
    const vp=page.getViewport({scale:1});
    const targetW=140*Math.min(DPR,2);
    const svp=page.getViewport({scale:targetW/vp.width});
    const c=document.createElement('canvas');
    c.width=Math.round(svp.width); c.height=Math.round(svp.height);
    await page.render({canvasContext:c.getContext('2d'),viewport:svp}).promise;
    coverEl.querySelectorAll('svg,canvas').forEach(el=>el.remove());   /* not innerHTML='' — the progress bar lives in this box too */
    coverEl.appendChild(c);
  }catch(e){
    /* leave the placeholder document icon showing — a missing or corrupt
       PDF in the shelf shouldn't break the rest of the covers */
  }finally{
    if(doc) doc.destroy();
  }
}

async function openLibraryBook(path,title){
  try{
    const res=await fetch('books/'+path);
    if(!res.ok) throw new Error('missing');
    const blob=await res.blob();
    const name=/\.pdf$/i.test(title)?title:title+'.pdf';
    loadFile(new File([blob],name,{type:'application/pdf'}),path);
  }catch(e){
    alert('Couldn’t open "'+title+'" — check it’s still in the books folder.');
  }
}

/* ---------- optional personal library: audiobooks ----------
   Exactly the bookshelf idea above, for audio instead of PDFs — same
   auto-detection (see build-books-list.js), same "empty list = shelf
   just doesn't show" graceful default. No embedded-cover-art parsing for
   now (that would mean reading ID3/MP4 tags client-side across several
   audio formats) — every entry gets the same generic icon, and tapping
   one opens the Now Playing panel, where the browser's own <audio
   controls> UI provides play/pause/seek/volume for free. */
(function initAudioShelf(){
  const shelf=$('#audioShelf'), list=$('#audioList');
  if(!shelf||!list) return;
  fetch('audiobooks/audiobooks.json',{cache:'no-store'})
    .then(r=>r.ok?r.json():null)
    .then(items=>allScriptsLoaded.then(()=>items))
    .then(items=>{
      if(!Array.isArray(items)||!items.length) return;
      list.innerHTML='';
      items.forEach(it=>{
        if(!it||!it.file) return;
        const title=(it.title&&String(it.title).trim())||String(it.file).replace(/\.[a-z0-9]+$/i,'');
        const b=document.createElement('button');
        b.className='audioItem';
        b.innerHTML=
          '<div class="audioCover">'+
            '<svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">'+
            '<path d="M4 15V9a8 8 0 0 1 16 0v6"/><rect x="2" y="13" width="5" height="7" rx="2"/><rect x="17" y="13" width="5" height="7" rx="2"/></svg>'+
          '</div>'+
          '<span class="bookTitle">'+escapeHtml(title)+'</span>';
        b.addEventListener('click',()=>openAudiobook(String(it.file),title));
        list.appendChild(b);
      });
      if(list.children.length) shelf.style.display='flex';
    })
    .catch(()=>{ /* no audiobooks/audiobooks.json — landing page just stays as it was */ });
})();

function openAudiobook(path,title){
  audioTitleEl.textContent=title;
  audioEl.src='audiobooks/'+path;
  audioPanel.classList.add('open');
  audioScrim.classList.add('show');
  audioEl.play().catch(()=>{ /* autoplay can be blocked — the visible controls still work */ });
}
function closeAudioPanel(){
  audioPanel.classList.remove('open');
  audioScrim.classList.remove('show');
  audioEl.pause();
}
audioScrim.addEventListener('click',closeAudioPanel);
