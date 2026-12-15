/* 08-text-reader.js — part of OpenLiteraReader.
   The reader: the PDF's own words poured into one comfortable column — big
   type on a dark page, a chapter at a time, with a next button and a
   draggable reading bubble along the bottom — because a whole PDF page
   shrunk to a phone's width is too small to read without zooming and
   panning on every line. Pages with no text (covers, photos, scans) are
   drawn into the column as pictures. Also its Aa / chapters / translate
   sheets, the selection bar, and opening and closing a book.
   Loaded as a plain (non-module) script, in numeric order, from index.html —
   it shares one global scope with every other 0X-*.js file, the same as if
   this were all still one <script> block. Keep that load order when adding
   a new file: anything referenced immediately at the top level (not inside
   a function) must already have been loaded by an earlier file. */

/* Nothing is parsed here. The paragraphs come from extractPage() in js/03,
   with running headers and page numbers already dropped, so this file only
   lays them out and keeps track of the reader's place, which the reading
   position (js/06) and bookmarks (js/07) read back through textPosition()
   and currentPage. */

const RD_KEY='openlitera-rd';
const RD={size:18,font:'serif',leading:'normal',theme:'night',tr:false,show:'both'};
try{ Object.assign(RD,JSON.parse(localStorage.getItem(RD_KEY))||{}); }catch(e){}
delete RD.on;   // left over from when this view was optional
const RD_LEADING={compact:1.55,normal:1.75,relaxed:1.95};
const RD_THEMES=['night','slate','black'];
RD.size=Math.min(28,Math.max(14,+RD.size||18));
if(RD.font!=='sans') RD.font='serif';
if(!RD_LEADING[RD.leading]) RD.leading='normal';
if(RD_THEMES.indexOf(RD.theme)<0) RD.theme='night';
RD.tr=!!RD.tr;
if(RD.show!=='tgt') RD.show='both';
function saveRD(){
  try{ localStorage.setItem(RD_KEY,JSON.stringify(RD)); }catch(e){}
}

const RD_PART=12;    /* most pages one sitting pulls out — a long chapter becomes parts, so jumping into it never waits on a hundred pages */
const RD_CHUNK=10;   /* pages per section when the PDF has no outline to make chapters from */
const RD_WPM=230;    /* reading speed behind "time left" */

const rdView=$('#rdView'), rdText=$('#rdText'), rdSheet=$('#rdSheet'),
      rdToc=$('#rdToc'), rdScrim=$('#rdScrim');

let rdSections=[], rdSec=-1, rdToken=0, rdLoading=false, rdWant=null, rdSpin=null;
const rdLoaded=new Set();     // pages of the open section already on screen
let rdPin=null;               // a place being held while the text around it is still arriving
const rdWords=new Map();      // page -> word count, for the time-left estimate
let rdBookTitle='', rdAuthor='';

/* "readmode" on the body means a book is open */
const isReading=()=>document.body.classList.contains('readmode');

/* ---------- chapters, from the PDF's own outline ---------- */
function buildSections(){
  const out=[];
  const add=(from,to,base)=>{
    const parts=Math.max(1,Math.ceil((to-from+1)/RD_PART));
    const per=Math.ceil((to-from+1)/parts);   // even parts, rather than 12 + 12 + 1
    for(let k=0,a=from;a<=to;k++,a+=per)
      out.push(Object.assign({from:a,to:Math.min(to,a+per-1),part:k+1,parts:parts},base));
  };
  const starts=[];
  toc.forEach(c=>{
    if(c.page<1||c.page>numPages) return;
    if(starts.length&&starts[starts.length-1].page===c.page) return;   // two entries on one page read as one chapter
    starts.push(c);
  });
  if(starts.length>=2){
    if(starts[0].page>1) add(1,starts[0].page-1,{kind:'opening',title:'Opening pages'});
    starts.forEach((c,i)=>add(c.page,i+1<starts.length?starts[i+1].page-1:numPages,
      {kind:'chapter',title:c.title,ci:i+1,cn:starts.length}));
  } else {
    for(let a=1;a<=numPages;a+=RD_CHUNK){
      const b=Math.min(numPages,a+RD_CHUNK-1);
      out.push({kind:'pages',title:a===b?'Page '+a:'Pages '+a+'–'+b,from:a,to:b,part:1,parts:1});
    }
  }
  return out;
}
function secLabel(s){
  const part=s.parts>1?' · part '+s.part+'/'+s.parts:'';
  if(s.kind==='chapter') return 'Chapter '+s.ci+' of '+s.cn+part;
  if(s.kind==='opening') return 'Opening pages'+part;
  return s.title+' of '+numPages;
}
function secIndexFor(n){
  for(let i=0;i<rdSections.length;i++) if(n<=rdSections[i].to) return i;
  return rdSections.length-1;
}
/* first part of whichever chapter section i belongs to */
function chapterHead(i){
  while(i>0&&rdSections[i].part>1) i--;
  return i;
}

/* ---------- pouring a section's pages into the column ---------- */
const titleKey=s=>String(s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu,'');
const ENDS_SENTENCE=/[.!?:;…"”’»)\]]$/;
/* A page break lands mid-paragraph more often than not; a line that stops
   without punctuation and a next page that picks up in lower case are the
   same paragraph, and reading it as one is most of what makes this feel
   like a book rather than a stack of pages. */
function runsOn(prev,next){
  if(!/^\p{Ll}/u.test(next)) return false;
  return /\p{Ll}-$/u.test(prev)||!ENDS_SENTENCE.test(prev);
}

async function openSection(i,want){
  if(!rdSections.length) return;
  i=Math.max(0,Math.min(rdSections.length-1,i));
  const s=rdSections[i], token=++rdToken;
  rdSec=i; rdLoaded.clear(); rdWant=want||null; rdLoading=true; rdPin=null;
  if(!rdWant) posReady=true;   // the top of a chapter is a real place to save

  $('#rdEyebrow').textContent=rdBookTitle;
  $('#rdHeading').textContent=s.title;
  $('#rdPartNote').textContent=s.parts>1?'Part '+s.part+' of '+s.parts:'';
  $('#rdContinue').hidden=true;
  $('#rdTheEnd').hidden=true;
  rdText.querySelectorAll('canvas').forEach(c=>{ c.width=c.height=0; });   // let a scan's page pictures go now, not whenever
  rdText.innerHTML='';
  rdSpin=document.createElement('div');
  rdSpin.className='rd-loading';
  rdSpin.textContent='Getting the text ready…';
  rdText.appendChild(rdSpin);
  rdView.scrollTop=0; rdLastY=0;
  document.body.classList.remove('rd-calm');
  rdUpdate();

  /* the chapter's own title usually opens its first page, and it is
     already the heading above — so the leading lines that are part of it
     are left out rather than printed twice */
  const st={last:null, skip:s.kind==='chapter'&&s.part===1?titleKey(s.title):''};
  for(let n=s.from;n<=s.to;n++){
    let paras=[];
    try{ paras=await extractPage(n); }catch(e){}
    if(token!==rdToken) return;   // another section was opened meanwhile
    appendPage(n,paras,st);
    rdText.appendChild(rdSpin);
    rdLoaded.add(n);
    if(rdWant&&n>=rdWant.p){
      const w=rdWant; rdWant=null;
      pinPlace(w);
      posReady=true;   // the saved place is on screen — saving can start
    } else holdPlace();   // more text below: the place may be reachable only now
  }
  rdSpin.remove(); rdSpin=null;
  rdLoading=false;
  posReady=true;
  finishSection(i);
  holdPlace();
  rdUpdate();
}

function appendPage(n,paras,st){
  const mark=document.createElement('span');
  mark.className='rd-pg'; mark.dataset.page=n;
  rdWords.set(n,paras.reduce((a,p)=>a+p.text.split(/\s+/).length,0));

  if(!paras.length){
    rdText.append(mark,pageFigure(n));
    st.last=null;
    return;
  }

  let placed=false;
  const book=titleKey(rdBookTitle);
  for(const p of paras){
    if(p.head){
      const k=titleKey(p.text);
      if(k.length>=6&&book.indexOf(k)>=0) continue;      // the book's name in the margin of a chapter opening
      if(st.skip&&k&&st.skip.indexOf(k)>=0) continue;
    } else st.skip='';
    const prev=st.last;
    if(!placed&&prev&&!p.head&&runsOn(prev.text,p.text)){
      const tail=prev.el.lastChild;
      if(/\p{Ll}-$/u.test(prev.text)&&tail&&tail.nodeType===3){
        tail.data=tail.data.replace(/-$/,'');          // "exam-" + "ple" was one word
        prev.el.append(mark,p.text);
        prev.text=prev.text.slice(0,-1)+p.text;
      } else {
        prev.el.append(' ',mark,p.text);
        prev.text+=' '+p.text;
      }
      if(prev.el._tr) trElement(prev.el);   // translated before the rest of it arrived — redo it whole
      placed=true;
      continue;
    }
    if(!placed){ rdText.appendChild(mark); placed=true; }
    const el=document.createElement(p.head?'h3':'p');
    if(p.head) el.className='rd-h';
    el.textContent=p.text;
    rdText.appendChild(el);
    if(RD.tr) watchForTranslation(el);
    st.last=p.head?null:{el:el,text:p.text};
  }
  if(!placed) rdText.appendChild(mark);
}

function finishSection(i){
  const next=rdSections[i+1], c=$('#rdContinue');
  if(!next){ $('#rdTheEnd').hidden=false; return; }
  c.textContent = next.part>1 ? 'Continue · part '+next.part+' of '+next.parts
                : next.kind==='chapter' ? 'Next chapter: '+next.title
                : 'Continue · '+next.title.toLowerCase();
  c.hidden=false;
}

/* ---------- pages with no text: the page itself ----------
   A cover, a photograph, a scanned page — anything without a text layer —
   is drawn into the column as a picture of the page. Only while it is near
   the screen, though: it is dropped again once it is far away, so a
   scanned book doesn't keep a hundred page-sized pictures in a phone's
   memory. A page that is all greys (a scan of printed text) is recoloured
   to the theme's own ink and paper so it reads like the rest of the
   column; anything with real colour in it is left exactly as it is. */
let rdFigIO=null;
function pageFigure(n){
  const f=document.createElement('figure');
  f.className='rd-fig';
  f.dataset.page=n;
  if(!rdFigIO) rdFigIO=new IntersectionObserver(es=>es.forEach(e=>{
    if(e.isIntersecting) drawFigure(e.target); else dropFigure(e.target);
  }),{root:rdView,rootMargin:'1200px 0px'});
  rdFigIO.observe(f);
  return f;
}
function dropFigure(f){
  f._want=false;
  const c=f.querySelector('canvas');
  if(c){ c.width=c.height=0; c.remove(); }
}
async function drawFigure(f){
  f._want=true;
  if(f._busy||f.querySelector('canvas')) return;
  f._busy=true;
  const n=+f.dataset.page, doc=pdfDoc;
  try{
    const page=await doc.getPage(n);
    const vp=page.getViewport({scale:1});
    f.style.aspectRatio=vp.width+' / '+vp.height;
    const w=Math.min(640,f.clientWidth||rdText.clientWidth||360);
    const svp=page.getViewport({scale:w*Math.min(DPR,2)/vp.width});
    const c=document.createElement('canvas');
    c.width=Math.round(svp.width); c.height=Math.round(svp.height);
    await page.render({canvasContext:c.getContext('2d',{willReadFrequently:true}),viewport:svp}).promise;
    if(doc!==pdfDoc||!f.isConnected||!f._want){ c.width=c.height=0; return; }
    if(darkenIfGrey(c)) f.dataset.dark='1'; else delete f.dataset.dark;
    f.appendChild(c);
  }catch(e){
    /* the placeholder just stays empty — one bad page shouldn't stop the chapter */
  }finally{
    f._busy=false;
  }
}
function cssRGB(name){
  let h=getComputedStyle(document.body).getPropertyValue(name).trim().replace('#','');
  if(h.length===3) h=h.split('').map(c=>c+c).join('');
  return [parseInt(h.slice(0,2),16)||0,parseInt(h.slice(2,4),16)||0,parseInt(h.slice(4,6),16)||0];
}
/* Black point and white point clamp first, the same idea as Levels in an
   image editor: a scan's slightly grey paper and slightly brown ink both
   snap to the exact theme colours, while the narrow band in between keeps
   the smooth edge of each letter. */
function darkenIfGrey(c){
  const cx=c.getContext('2d',{willReadFrequently:true});
  let img;
  try{ img=cx.getImageData(0,0,c.width,c.height); }catch(e){ return false; }
  const d=img.data;
  let colour=0,total=0;
  for(let i=0;i<d.length;i+=4*37){   // a sparse sample is plenty to tell a photo from a page of print
    if(Math.max(d[i],d[i+1],d[i+2])-Math.min(d[i],d[i+1],d[i+2])>40) colour++;
    total++;
  }
  if(!total||colour/total>=0.02) return false;
  const ink=cssRGB('--rd-body'), paper=cssRGB('--rd-paper');
  const lo=0.15, span=0.92-0.15;
  for(let i=0;i<d.length;i+=4){
    let L=(d[i]*0.299+d[i+1]*0.587+d[i+2]*0.114)/255;   // 0 = ink, 1 = paper
    L=(L-lo)/span; L=L<0?0:L>1?1:L;
    d[i]  =ink[0]+(paper[0]-ink[0])*L;
    d[i+1]=ink[1]+(paper[1]-ink[1])*L;
    d[i+2]=ink[2]+(paper[2]-ink[2])*L;
  }
  cx.putImageData(img,0,0);
  return true;
}

/* ---------- where the reader is ----------
   Each PDF page leaves an invisible marker where its text starts, so a
   place in the column can be told as "page 137, a third of the way
   through its text" — the shape js/06 stores, which keeps a saved place
   valid whatever the text size, theme or screen width is next time. */
function readLine(){ return $('#rdBar').offsetHeight+12; }
function textEnd(){
  return rdSpin&&rdSpin.parentNode ? rdSpin.getBoundingClientRect().top
                                   : rdText.getBoundingClientRect().bottom;
}
function textPosition(){
  if(!isReading()||rdSec<0) return null;
  const marks=rdText.querySelectorAll('.rd-pg');
  if(!marks.length) return null;
  const line=readLine();
  let k=0;
  for(let j=0;j<marks.length;j++){
    if(marks[j].getBoundingClientRect().top<=line) k=j; else break;
  }
  const top=marks[k].getBoundingClientRect().top;
  const end=marks[k+1]?marks[k+1].getBoundingClientRect().top:textEnd();
  let o=end>top?(line-top)/(end-top):0;
  o=o<0?0:o>1?1:o;
  return {p:+marks[k].dataset.page,o:o};
}
/* A page fraction drifts when the text around it is not all there: the end
   of the column is still loading, or translations haven't arrived. So the
   exact line is also kept as "this paragraph, this far down it" (or down
   its translation), which a reopened book can find again. */
function placeAnchor(){
  const line=readLine();
  for(const el of rdOriginals()){
    const t=el._tr;
    if((t||el).getBoundingClientRect().bottom<=line) continue;
    let r=el.getBoundingClientRect(), tr=0;
    if(t&&line>=t.getBoundingClientRect().top){ r=t.getBoundingClientRect(); tr=1; }
    if(r.top-line>80||!r.height) return null;   // a picture of a page is under the line, not text
    return {x:el.textContent.slice(0,48),t:tr,d:+((line-r.top)/r.height).toFixed(4)};
  }
  return null;
}
/* puts the anchored line back under the top bar; false if it isn't here yet */
function scrollToAnchor(a,p){
  const m=rdText.querySelector('.rd-pg[data-page="'+p+'"]');
  if(!m) return false;
  /* the same opening words can occur twice: take the one nearest the page */
  const at=m.getBoundingClientRect().top;
  const dist=el=>Math.abs(el.getBoundingClientRect().top-at);
  const el=[...rdOriginals()].filter(e=>e.textContent.startsWith(a.x))
    .sort((x,y)=>dist(x)-dist(y))[0];
  if(!el) return false;
  const r=(a.t&&el._tr&&!el._tr.classList.contains('pending')?el._tr:el).getBoundingClientRect();
  rdView.scrollTop=Math.max(0,rdView.scrollTop+r.top+a.d*r.height-readLine());
  return true;
}
/* a restored or jumped-to place is held until the reader takes over */
function pinPlace(w){
  rdPin=w;
  holdPlace();
}
function holdPlace(){
  if(rdPin) scrollToText(rdPin.p,rdPin.o,rdPin.a);
}
['wheel','touchstart','pointerdown'].forEach(type=>
  rdView.addEventListener(type,()=>{ rdPin=null; },{passive:true}));
document.addEventListener('keydown',()=>{ rdPin=null; });

function scrollToText(p,o,a){
  const s=rdSections[rdSec];
  if(!s) return;
  if(p<=s.from&&!(o>0.01)) rdView.scrollTop=0;   // the start of a chapter shows its heading
  else if(!a||!scrollToAnchor(a,p)){
    const m=rdText.querySelector('.rd-pg[data-page="'+p+'"]');
    if(!m) return;
    const all=[...rdText.querySelectorAll('.rd-pg')], nx=all[all.indexOf(m)+1];
    const top=m.getBoundingClientRect().top;
    const end=nx?nx.getBoundingClientRect().top:textEnd();
    rdView.scrollTop=Math.max(0,rdView.scrollTop+top+(o||0)*Math.max(0,end-top)-readLine());
  }
  rdLastY=rdView.scrollTop;
  rdLast={p:p,o:o||0};
  rdUpdate();
}
/* every jump — a saved place, a bookmark, the reading bubble, "Start
   over" — lands here */
function rdGoTo(p,o,a){
  if(!pdfDoc||!rdSections.length) return;
  rdPin=null;
  p=Math.max(1,Math.min(numPages,(p|0)||1));
  o=o||0;
  const i=secIndexFor(p);
  if(i===rdSec){
    if(rdLoaded.has(p)){ pinPlace({p:p,o:o,a:a}); return; }
    if(rdLoading){ rdWant={p:p,o:o,a:a}; return; }   // still being poured in — the loop scrolls there when it arrives
  }
  openSection(i,{p:p,o:o,a:a});
}

/* ---------- the bars ---------- */
function timeLeft(done){
  /* averaged over pages of running text only — a cover or a title page
     would make the whole book look like a ten-minute read */
  let sum=0,cnt=0;
  rdWords.forEach(w=>{ if(w>=60){ sum+=w; cnt++; } });
  const min=Math.round((cnt>=2?sum/cnt:280)*numPages*(1-done)/RD_WPM);
  if(min<1) return 'under a minute';
  if(min<60) return min+' min';
  const h=Math.floor(min/60), m=min%60;
  return h+' h'+(m?' '+m+' min':'');
}
function rdUpdate(){
  const s=rdSections[rdSec];
  if(!s||!isReading()) return;
  /* the page under the upper third of the screen is "the page you're on" */
  const mid=rdView.clientHeight*0.35;
  let cur=s.from;
  for(const m of rdText.querySelectorAll('.rd-pg')){
    if(m.getBoundingClientRect().top<=mid) cur=+m.dataset.page; else break;
  }
  if(cur!==currentPage){
    currentPage=cur;
    syncMarkBtn();
  }
  $('#rdMeta').textContent=(rdAuthor?rdAuthor+' · ':'')+'Page '+currentPage+' of '+numPages;

  const pos=textPosition();
  let done=pos?(pos.p-1+pos.o)/numPages:(s.from-1)/numPages;
  if(rdSec===rdSections.length-1&&!rdLoading&&
     rdView.scrollTop+rdView.clientHeight>=rdView.scrollHeight-4) done=1;
  if(!rdDrag) paintProgress(done);   // while the bubble is held, it shows where it is, not where the text is
  $('#rdWhereMain').textContent=secLabel(s);
  $('#rdWhereSub').textContent=done>=1?'Finished':
    Math.floor(done*100)+'% read · '+timeLeft(done)+' left';
  $('#rdPrev').disabled=rdSec<=0;
  $('#rdNext').disabled=rdSec>=rdSections.length-1;
}

/* ---------- the reading bubble ----------
   A knob on the progress line that can be dragged anywhere in the book.
   While it is held, a bubble above it names the page and chapter it would
   land on; nothing is loaded until it is let go, so scrubbing across five
   hundred pages costs nothing. Letting go jumps there, with "Go back" in
   the note along the bottom in case it was a slip. */
const rdTrack=$('#rdTrack'), rdKnob=$('#rdKnob'), rdScrub=$('#rdScrub');
let rdDrag=null;
function paintProgress(done){
  done=done<0?0:done>1?1:done;
  rdTrack.style.setProperty('--pct',done);
  rdKnob.setAttribute('aria-valuenow',Math.round(done*100));
  rdKnob.setAttribute('aria-valuetext',Math.round(done*100)+'% · page '+currentPage+' of '+numPages);
}
function pctAt(x){
  const r=rdTrack.getBoundingClientRect();
  const p=(x-r.left-11)/Math.max(1,r.width-22);
  return p<0?0:p>1?1:p;
}
/* "37.4% of the way" -> page and how far into it, the shape js/06 stores */
function posAtPct(pct){
  const x=pct*numPages;
  const p=Math.min(numPages,Math.floor(x)+1);
  return {p:p,o:Math.min(1,Math.max(0,x-(p-1)))};
}
function scrubTo(x){
  const pct=pctAt(x), at=posAtPct(pct);
  paintProgress(pct);
  const s=rdSections[secIndexFor(at.p)];
  rdScrub.querySelector('b').textContent='Page '+at.p;
  rdScrub.querySelector('span').textContent=(s&&s.kind!=='pages'?s.title+' · ':'')+Math.round(pct*100)+'%';
  rdScrub.classList.add('show');
  const tr=rdTrack.getBoundingClientRect();
  const kx=tr.left+11+(tr.width-22)*pct, half=rdScrub.offsetWidth/2;
  rdScrub.style.left=Math.max(8+half,Math.min(innerWidth-8-half,kx))+'px';
}
rdTrack.addEventListener('pointerdown',e=>{
  if(!pdfDoc||!rdSections.length||e.button>0) return;
  e.preventDefault();
  try{ rdTrack.setPointerCapture(e.pointerId); }catch(err){}
  rdDrag={id:e.pointerId, from:textPosition()||{p:currentPage,o:0}, x0:e.clientX, x:e.clientX};
  document.body.classList.add('rd-scrubbing');
  scrubTo(e.clientX);
});
rdTrack.addEventListener('pointermove',e=>{
  if(!rdDrag||e.pointerId!==rdDrag.id) return;
  rdDrag.x=e.clientX;
  scrubTo(e.clientX);
});
['pointerup','pointercancel'].forEach(type=>rdTrack.addEventListener(type,e=>{
  if(!rdDrag||e.pointerId!==rdDrag.id) return;
  const {from,x0,x}=rdDrag;
  rdDrag=null;
  document.body.classList.remove('rd-scrubbing');
  rdScrub.classList.remove('show');
  /* a drag the browser took over part-way (a system swipe) still lands
     where the bubble was pointing; one cancelled before it moved doesn't */
  if(type==='pointercancel'&&Math.abs(x-x0)<4){ rdUpdate(); return; }
  const at=posAtPct(pctAt(type==='pointercancel'?x:e.clientX));
  if(at.p===from.p&&Math.abs(at.o-from.o)<0.05){ rdUpdate(); return; }   // a tap on the knob itself, not a move
  rdGoTo(at.p,at.o);
  showToast('Jumped to page '+at.p,'Go back',()=>rdGoTo(from.p,from.o));
}));

/* scrolling down tucks both bars away for a clean page; any scroll back up,
   or reaching the end, brings them back */
let rdLastY=0, rdRaf=0;
rdView.addEventListener('scroll',()=>{
  const y=rdView.scrollTop, dy=y-rdLastY;
  if(Math.abs(dy)>6){
    const atEnd=y+rdView.clientHeight>=rdView.scrollHeight-40;
    document.body.classList.toggle('rd-calm',dy>0&&y>120&&!atEnd);
    rdLastY=y;
  }
  if(!rdRaf) rdRaf=requestAnimationFrame(()=>{ rdRaf=0; rdUpdate(); });
  trackTextPosition();
  queueSavePosition();
},{passive:true});

/* a tap on the text shows or hides the bars */
let rdTap=null;
rdView.addEventListener('pointerdown',e=>{ rdTap={x:e.clientX,y:e.clientY,t:Date.now()}; });
rdView.addEventListener('pointerup',e=>{
  const t=rdTap; rdTap=null;
  if(!t||e.pointerType==='mouse'||!settings.tapHud) return;
  if(e.target.closest('button,a,input')) return;
  if(Math.hypot(e.clientX-t.x,e.clientY-t.y)>10||Date.now()-t.t>350) return;
  const sel=window.getSelection();
  if(sel&&!sel.isCollapsed) return;
  document.body.classList.toggle('rd-calm');
});

/* ---------- turning the phone ----------
   The column reflows to the new width, so the same scrollTop is suddenly a
   different line. Remember the place while the screen holds still, aim
   back at it once the width settles. */
let rdLast=null, rdVW=0, rdVH=0, rdLayoutW=0, rdAnchor=null, rdResizeTimer=null;
function trackTextPosition(){
  if(rdView.clientWidth!==rdVW||rdView.clientHeight!==rdVH){
    rdVW=rdView.clientWidth; rdVH=rdView.clientHeight; return;   // this scroll came from the screen changing shape
  }
  const p=textPosition();
  if(p) rdLast=p;
}
window.addEventListener('resize',()=>{
  if(!isReading()) return;
  if(rdAnchor===null) rdAnchor=rdLast||textPosition();
  clearTimeout(rdResizeTimer);
  rdResizeTimer=setTimeout(()=>{
    const keep=rdAnchor; rdAnchor=null;
    if(rdView.clientWidth===rdLayoutW) return;   // only the height moved (address bar, keyboard) — nothing reflowed
    rdLayoutW=rdView.clientWidth;
    if(keep) scrollToText(keep.p,keep.o);
  },180);
});

/* ---------- opening and closing a book ---------- */
const themeMeta=document.querySelector('meta[name="theme-color"]');
const baseThemeColor=themeMeta?themeMeta.content:'';
function setThemeColor(on){
  if(!themeMeta) return;
  themeMeta.content=on?getComputedStyle(document.body).getPropertyValue('--rd-paper').trim():baseThemeColor;
}

/* Called by loadFile() (js/02) once the PDF is open: back to where you
   stopped last time, or the first page. */
function startTextReader(){
  rdToken++; rdTrToken++; rdSec=-1; rdLoading=false; rdWant=null; rdLast=null;
  rdLoaded.clear(); rdWords.clear();
  rdSections=buildSections();
  rdBookTitle=String(TR.docId||'').replace(/\.pdf$/i,''); rdAuthor='';
  document.body.classList.add('readmode');
  document.body.classList.remove('rd-calm');
  rdVW=rdLayoutW=rdView.clientWidth; rdVH=rdView.clientHeight;
  setThemeColor(true);
  paintBookInfo();
  const doc=pdfDoc;
  doc.getMetadata().then(md=>{
    if(doc!==pdfDoc) return;
    const info=(md&&md.info)||{};
    if(info.Title&&String(info.Title).trim()) rdBookTitle=String(info.Title).trim();
    if(info.Author&&String(info.Author).trim()) rdAuthor=String(info.Author).trim();
    paintBookInfo();
  }).catch(()=>{});
  paintCover(doc);
  refreshBookmarks();
  pushBookEntry();
  const pos=savedPosition();
  currentPage=pos?pos.p:1;
  rdGoTo(currentPage,pos?pos.o:0,pos&&pos.a);
  if(pos) showResumeToast(pos.p);
}
/* Called by loadChapters() (js/02) once the outline has been read — which
   can be after the book has already opened on page-sized sections. */
function textReaderTocReady(){
  if(!pdfDoc) return;
  const next=buildSections();
  if(JSON.stringify(next)===JSON.stringify(rdSections)) return;
  const at=isReading()?(rdPin||rdWant||textPosition()||{p:currentPage,o:0}):null;
  rdSections=next;
  rdSec=-1;
  if(at) rdGoTo(at.p,at.o,at.a);
}
function paintBookInfo(){
  $('#rdTitle').textContent=rdBookTitle;
  $('#rdEyebrow').textContent=rdBookTitle;
  document.title=rdBookTitle?rdBookTitle+' · OpenLiteraReader':'OpenLiteraReader';
  rdUpdate();
}
/* page 1, small and in its real colours — a cover, like the shelf's */
async function paintCover(doc){
  const box=$('#rdCover');
  box.innerHTML='';
  try{
    const page=await doc.getPage(1);
    const vp=page.getViewport({scale:1});
    const svp=page.getViewport({scale:(30*Math.min(DPR,3))/vp.width});
    const c=document.createElement('canvas');
    c.width=Math.round(svp.width); c.height=Math.round(svp.height);
    await page.render({canvasContext:c.getContext('2d'),viewport:svp}).promise;
    if(doc===pdfDoc) box.appendChild(c);
  }catch(e){}
}
/* Back to the shelf: reached through leaveBook() or the phone's back
   button (js/05). The place is saved first; the PDF itself is let go. */
function closeBook(){
  if(!pdfDoc) return;
  saveReadingPosition();
  closeRdSheets(true);
  clearSelection();
  hideToast();
  rdToken++; rdTrToken++; rdLoading=false; rdSec=-1; rdWant=null; rdPin=null; rdSections=[];
  if(rdTrIO) rdTrIO.disconnect();
  if(rdFigIO) rdFigIO.disconnect();
  rdText.querySelectorAll('canvas').forEach(c=>{ c.width=c.height=0; });
  rdText.innerHTML='';
  $('#rdCover').innerHTML='';
  document.body.classList.remove('readmode','rd-calm','rd-scrubbing');
  setThemeColor(false);
  document.title='OpenLiteraReader';
  landing.classList.remove('hidden');
  const doc=pdfDoc;
  pdfDoc=null; numPages=0; bookId=null; posReady=false; toc=[];
  bookNav=0; modeNavGuarded=false;
  try{ doc.destroy(); }catch(e){}
  refreshShelfProgress();
}

/* ---------- Aa: size, font, spacing, theme ---------- */
function applyRD(){
  document.body.dataset.rdtheme=RD.theme;
  document.body.dataset.rdfont=RD.font;
  document.documentElement.style.setProperty('--rd-size',RD.size+'px');
  document.documentElement.style.setProperty('--rd-leading',RD_LEADING[RD.leading]);
  $('#rdSizeLbl').textContent=RD.size+' px';
  $('#rdSizeRange').value=RD.size;
  document.querySelectorAll('#rdSheet .rd-choices').forEach(g=>
    [...g.children].forEach(b=>b.classList.toggle('on',b.dataset.v===RD[g.dataset.rd])));
}
/* anything that reflows the column keeps the line you were reading */
function changeRD(fn){
  const at=textPosition(), theme=RD.theme;
  fn(); applyRD(); saveRD();
  if(isReading()) setThemeColor(true);
  if(RD.theme!==theme)   // recoloured scans were painted in the old theme's ink and paper
    rdText.querySelectorAll('.rd-fig[data-dark]').forEach(f=>{ if(f.querySelector('canvas')){ dropFigure(f); drawFigure(f); } });
  if(at) requestAnimationFrame(()=>scrollToText(at.p,at.o));
}
function rdTextSize(d){
  changeRD(()=>{ RD.size=Math.min(28,Math.max(14,RD.size+d)); });
}
$('#rdSmaller').addEventListener('click',()=>rdTextSize(-1));
$('#rdBigger').addEventListener('click',()=>rdTextSize(1));
$('#rdSizeRange').addEventListener('input',e=>changeRD(()=>{ RD.size=+e.target.value; }));
document.querySelectorAll('#rdSheet .rd-choices').forEach(g=>g.addEventListener('click',e=>{
  const b=e.target.closest('.rd-choice'); if(!b) return;
  changeRD(()=>{ RD[g.dataset.rd]=b.dataset.v; });
}));
applyRD();

/* ---------- sheets ----------
   Aa, chapters, translate and a selection's translation share one scrim;
   the dictionary keeps its own panel (js/05) but counts as one of them, so
   the phone's back button closes it too. */
const rdTrSheet=$('#rdTrSheet'), rdPop=$('#rdPop');
const RD_SHEETS=[rdSheet,rdToc,rdTrSheet,rdPop];
function rdSheetOpen(){
  return RD_SHEETS.some(s=>s.classList.contains('open'))||dictPanel.classList.contains('open');
}
function openRdSheet(el){
  RD_SHEETS.forEach(s=>s.classList.toggle('open',s===el));
  hideDictPanel();
  rdScrim.classList.add('show');
  syncModeNavGuard();
}
function closeRdSheets(quiet){
  RD_SHEETS.forEach(s=>s.classList.remove('open'));
  rdScrim.classList.remove('show');
  if(dictPanel.classList.contains('open')) hideDictPanel();
  if(!quiet) syncModeNavGuard();
}
rdScrim.addEventListener('click',()=>closeRdSheets());
document.querySelectorAll('.rd-sheet .rd-close').forEach(b=>b.addEventListener('click',()=>closeRdSheets()));

function paintToc(){
  const list=$('#rdTocList');
  list.innerHTML='';
  const cur=rdSec>=0?chapterHead(rdSec):-1;
  $('#rdTocTitle').textContent=rdSections.length&&rdSections[0].kind==='pages'?'Sections':'Chapters';
  rdSections.forEach((s,i)=>{
    if(s.part>1) return;   // a chapter is listed once, however many parts it has
    const b=document.createElement('button');
    b.className='rd-toc-item';
    const t=document.createElement('span'); t.textContent=s.title;
    const pg=document.createElement('i'); pg.textContent='p. '+s.from;
    b.append(t,pg);
    if(i===cur) b.setAttribute('aria-current','true');
    b.addEventListener('click',()=>{ closeRdSheets(); openSection(i); });
    list.appendChild(b);
  });
  const ml=$('#rdMarkList');
  ml.innerHTML='';
  $('#rdMarks').hidden=!curMarks.length;
  curMarks.forEach(p=>{
    const b=document.createElement('button');
    b.className='rd-toc-item rd-mark-item';
    const t=document.createElement('span'); t.textContent='Page '+p;
    const s=rdSections[secIndexFor(p)];
    const where=document.createElement('i'); where.textContent=s&&s.kind!=='pages'?s.title:'';
    b.append(t,where);
    b.addEventListener('click',()=>{ closeRdSheets(); rdGoTo(p,0); });
    ml.appendChild(b);
  });
  requestAnimationFrame(()=>{
    const c=list.querySelector('[aria-current]');
    if(c) c.scrollIntoView({block:'center'});
  });
}

/* ---------- translating the text ----------
   Paragraph by paragraph, each translation set right under its original,
   and only as paragraphs come near the screen — a free engine's daily
   allowance goes on what is actually read, not on a whole chapter at once.
   The engines, the cache and the language settings are in js/04. */
let rdTrToken=0, rdTrIO=null;
function watchForTranslation(el){
  if(!rdTrIO) rdTrIO=new IntersectionObserver(es=>es.forEach(e=>{
    if(!e.isIntersecting) return;
    rdTrIO.unobserve(e.target);
    trElement(e.target);
  }),{root:rdView,rootMargin:'700px 0px'});
  rdTrIO.observe(el);
}
const rdOriginals=()=>rdText.querySelectorAll(':scope > p:not(.rd-tr), :scope > .rd-h:not(.rd-tr)');
function trElement(el){
  if(!RD.tr) return;
  const text=el.textContent.replace(/\s+/g,' ').trim();
  if(!text) return;
  let t=el._tr;
  if(!t){
    t=document.createElement(el.tagName==='H3'?'h3':'p');
    t.className='rd-tr'+(el.tagName==='H3'?' rd-h':'');
    if(RTL.has(TR.target)) t.dir='rtl';
    el.after(t);
    el._tr=t;
  }
  t.className=t.className.replace(/\s*(pending|err)\b/g,'')+' pending';
  t.textContent='';
  el.classList.remove('rd-has');
  const token=rdTrToken;
  queue(()=>translateText(text)).then(out=>{
    if(token!==rdTrToken||el._tr!==t) return;
    t.classList.remove('pending');
    t.textContent=out;
    el.classList.add('rd-has');
    queueMirror();   // its original may already be selected
    holdPlace();     // text just grew; stay on the same line
  },e=>{
    if(token!==rdTrToken||el._tr!==t) return;
    t.classList.remove('pending');
    t.classList.add('err');
    t.textContent='Not translated · '+cleanErr(e)+' — tap to try again';
  });
}
rdText.addEventListener('click',e=>{
  const t=e.target.closest('.rd-tr.err');
  if(t&&t.previousElementSibling) trElement(t.previousElementSibling);
});
function clearTextTranslations(){
  rdTrToken++;
  if(rdTrIO) rdTrIO.disconnect();
  rdText.querySelectorAll('.rd-tr').forEach(t=>t.remove());
  rdOriginals().forEach(el=>{ el._tr=null; el.classList.remove('rd-has'); });
}
function trLabel(){
  const from=LANG_NAME[TR.srcResolved]||TR.srcResolved;
  return from+' → '+(LANG_NAME[TR.target]||TR.target)+
         (TR.active?' · '+ENGINE_LABEL[TR.active.id]:'');
}
/* the engine is proven on a short probe before anything is switched on,
   so a blocked network shows up as one clear message, not as an error
   under every paragraph */
async function startTextTranslation(){
  const go=$('#rdTrToggle');
  go.disabled=true;
  setStatus('Starting the translator…');
  stopFlag=false;
  try{ await ensureEngine(); }
  catch(e){
    go.disabled=false;
    RD.tr=false; saveRD(); paintTrUI();
    setStatus((e&&e.all?'No translator answered — '+e.all.join(' · '):cleanErr(e)),'err');
    return;
  }
  go.disabled=false;
  RD.tr=true; saveRD();
  clearTextTranslations();
  rdOriginals().forEach(watchForTranslation);
  paintTrUI();
  setStatus(trLabel());
}
function stopTextTranslation(){
  RD.tr=false; saveRD();
  clearTextTranslations();
  paintTrUI();
  setStatus('');
}
/* a language or engine change: everything shown so far was for the old one */
function retranslateText(){
  TR.active=null; saveTR();
  if(RD.tr) startTextTranslation(); else clearTextTranslations();
}
function paintTrUI(){
  document.body.dataset.rdshow=RD.show;
  const b=$('#rdTrBtn');
  b.setAttribute('aria-pressed',RD.tr?'true':'false');
  b.title=RD.tr?'Translation on — settings':'Translate';
  const go=$('#rdTrToggle');
  go.textContent=RD.tr?'Show the original only':'Translate the book';
  go.classList.toggle('off',RD.tr);
  $('#rdTrSheet [data-rdtr="show"]').querySelectorAll('.rd-choice').forEach(c=>
    c.classList.toggle('on',c.dataset.v===RD.show));
  $('#rdTgtLang').value=TR.target;
  $('#rdSrcLang').value=TR.source;
  $('#rdEngine').value=TR.engine;
  $('#rdHost').value=TR.host||'';
  const wantsHost=TR.engine==='libre'||TR.engine==='lingva'||TR.engine==='mymemory';
  $('#rdHostRow').hidden=!wantsHost;
  $('#rdHost').placeholder = TR.engine==='libre' ? 'http://localhost:5000'
                           : TR.engine==='lingva' ? 'https://lingva.ml'
                           : 'you@example.com (optional)';
  $('#rdEngineHint').innerHTML=HINTS[TR.engine]||'';
}
fillSelect($('#rdTgtLang'),false);
fillSelect($('#rdSrcLang'),true);
$('#rdTrToggle').addEventListener('click',()=>{ if(RD.tr) stopTextTranslation(); else startTextTranslation(); });
$('#rdTrSheet [data-rdtr="show"]').addEventListener('click',e=>{
  const c=e.target.closest('.rd-choice'); if(!c) return;
  const at=textPosition();
  RD.show=c.dataset.v; saveRD(); paintTrUI();
  if(at) requestAnimationFrame(()=>scrollToText(at.p,at.o));
});
$('#rdTgtLang').addEventListener('change',e=>{ TR.target=e.target.value; retranslateText(); });
$('#rdSrcLang').addEventListener('change',e=>{ TR.source=e.target.value; retranslateText(); });
$('#rdEngine').addEventListener('change',e=>{ TR.engine=e.target.value; paintTrUI(); retranslateText(); });
$('#rdHost').addEventListener('change',e=>{ TR.host=e.target.value.trim(); retranslateText(); });
$('#rdTrClear').addEventListener('click',async e=>{
  await cacheClear();
  e.currentTarget.textContent='Cleared';
  setTimeout(()=>{ $('#rdTrClear').textContent='Clear saved translations'; },1500);
});
$('#rdTrBtn').addEventListener('click',()=>{
  paintTrUI();
  if(RD.tr&&TR.active) setStatus(trLabel());
  openRdSheet(rdTrSheet);
});
paintTrUI();

/* ---------- selected text: Translate · Define · Copy ----------
   A small bar above the bottom one rather than a bubble at the selection,
   which is where a phone puts its own Copy / Share menu. */
const rdSelBar=$('#rdSelBar');
let rdSelText='', rdSelTimer=null, rdPopToken=0;
function rdSelection(){
  const s=window.getSelection();
  if(!s||s.isCollapsed||!s.rangeCount) return '';
  if(!rdText.contains(s.getRangeAt(0).commonAncestorContainer)) return '';
  return s.toString().replace(/\s+/g,' ').trim();
}
/* ---------- selecting one language lights up the other ----------
   The engines translate a whole paragraph and say nothing about which word
   became which, so the two sides are matched sentence by sentence: the
   same-numbered sentence when both have as many, otherwise the one sitting
   the same way along the paragraph. Painted with the CSS Custom Highlight
   API, which leaves the text nodes, and so the selection itself, alone; a
   browser without it tints the whole other paragraph instead. */
const rdMirror=window.Highlight&&window.CSS&&CSS.highlights?new Highlight():null;
if(rdMirror) CSS.highlights.set('rd-mirror',rdMirror);
let rdMirrorRaf=0;

/* [start,end] of each sentence, trailing space left out */
function sentenceSpans(text){
  const parts=window.Intl&&Intl.Segmenter
    ? Array.from(new Intl.Segmenter(undefined,{granularity:'sentence'}).segment(text),s=>s.segment)
    : text.match(/[^.!?…。！？]*[.!?…。！？]+["'”’»)\]]*\s*|[^.!?…。！？]+$/g)||[text];
  const out=[];
  let at=0;
  for(const p of parts){
    const len=p.replace(/\s+$/,'').length;
    if(len) out.push([at,at+len]);
    at+=p.length;
  }
  return out;
}
/* characters a..b of one paragraph -> the matching [start,end] in the other */
function mirrorSpan(from,to,a,b){
  const src=sentenceSpans(from), dst=sentenceSpans(to);
  let first=-1, last=-1;
  src.forEach(([s,e],i)=>{ if(a<e&&b>s){ if(first<0) first=i; last=i; } });
  if(first<0||!dst.length) return null;
  if(src.length===dst.length) return [dst[first][0],dst[last][1]];
  const lo=src[first][0]/from.length*to.length, hi=src[last][1]/from.length*to.length;
  let hit=dst.filter(([s,e])=>(s+e)/2>=lo&&(s+e)/2<=hi);
  if(!hit.length) hit=[dst.find(d=>(lo+hi)/2<d[1])||dst[dst.length-1]];
  return [hit[0][0],hit[hit.length-1][1]];
}
/* which characters of el the selection covers, or null */
function selectedIn(range,el){
  if(!range.intersectsNode(el)) return null;
  const offset=(node,o)=>{
    const r=document.createRange();
    r.setStart(el,0); r.setEnd(node,o);
    return r.toString().length;
  };
  const a=el.contains(range.startContainer)?offset(range.startContainer,range.startOffset):0;
  const b=el.contains(range.endContainer)?offset(range.endContainer,range.endOffset):el.textContent.length;
  return b>a?[a,b]:null;
}
/* a Range over characters a..b of el — a paragraph carried over a page
   break holds several text nodes */
function textRange(el,a,b){
  const r=document.createRange(), walk=document.createTreeWalker(el,NodeFilter.SHOW_TEXT);
  let at=0, started=false, node;
  while((node=walk.nextNode())){
    const end=at+node.length;
    if(!started&&a<end){ r.setStart(node,a-at); started=true; }
    if(started&&b<=end){ r.setEnd(node,b-at); return r; }
    at=end;
  }
  return null;
}
function mirrorSelection(){
  rdMirrorRaf=0;
  if(rdMirror) rdMirror.clear();
  rdText.querySelectorAll('.rd-mirror').forEach(el=>el.classList.remove('rd-mirror'));
  if(!RD.tr||RD.show!=='both'||!rdSelection()) return;
  const range=window.getSelection().getRangeAt(0);
  const mirror=(from,to,sel)=>{
    const span=mirrorSpan(from.textContent,to.textContent,sel[0],sel[1]);
    if(!span) return;
    if(!rdMirror){ to.classList.add('rd-mirror'); return; }
    const r=textRange(to,span[0],span[1]);
    if(r) rdMirror.add(r);
  };
  rdOriginals().forEach(el=>{
    const t=el._tr;
    if(!t||!el.classList.contains('rd-has')) return;   // still waiting for its translation
    const here=selectedIn(range,el), there=selectedIn(range,t);
    if(here) mirror(el,t,here);
    if(there) mirror(t,el,there);
  });
}
function queueMirror(){
  if(!rdMirrorRaf) rdMirrorRaf=requestAnimationFrame(mirrorSelection);
}

document.addEventListener('selectionchange',()=>{
  if(!isReading()) return;
  queueMirror();
  clearTimeout(rdSelTimer);
  const t=rdSelection();
  /* shown quickly, hidden slowly: tapping one of the bar's buttons clears
     the selection on a phone a moment before the tap itself lands */
  rdSelTimer=setTimeout(()=>{
    if(t) rdSelText=t;
    rdSelBar.classList.toggle('show',!!t);
  },t?160:450);
});
rdSelBar.addEventListener('mousedown',e=>e.preventDefault());   // a mouse click keeps the selection
function clearSelection(){
  const s=window.getSelection(); if(s) s.removeAllRanges();
  rdSelBar.classList.remove('show');
}

$('#rdSelTr').addEventListener('click',async()=>{
  const text=rdSelText; if(!text) return;
  clearSelection();
  const out=$('#rdPopOut');
  $('#rdPopSrc').textContent=text;
  $('#rdPopLangs').textContent='';
  out.className='pending'; out.textContent='Translating…';
  openRdSheet(rdPop);
  const token=++rdPopToken;
  stopFlag=false;
  try{
    const res=await translateText(text.slice(0,3000));
    if(token!==rdPopToken) return;
    out.className=''; out.textContent=res;
    $('#rdPopLangs').textContent=trLabel();
  }catch(e){
    if(token!==rdPopToken) return;
    out.className='err';
    out.textContent=(e&&e.all?'No translator answered — '+e.all.join(' · '):'Couldn’t translate — '+cleanErr(e));
  }
});
$('#rdSelDef').addEventListener('click',()=>{
  const text=rdSelText; if(!text) return;
  clearSelection();
  openDictionary(text);
});
$('#rdSelCopy').addEventListener('click',()=>{
  const text=rdSelText; if(!text) return;
  clearSelection();
  const done=()=>showToast('Copied');
  if(navigator.clipboard&&navigator.clipboard.writeText)
    navigator.clipboard.writeText(text).then(done,()=>showToast('Couldn’t copy — use your phone’s own Copy'));
  else showToast('Couldn’t copy — use your phone’s own Copy');
});

/* ---------- the dictionary ----------
   Opened straight from the bar or from a selection (js/05 does the
   looking up), with a box to type any word into. */
function openDictionary(text){
  RD_SHEETS.forEach(s=>s.classList.remove('open'));
  rdScrim.classList.remove('show');
  const word=String(text||'').trim().split(/\s+/)[0]||'';
  const input=$('#dictInput');
  input.value=word.replace(/^[^\p{L}]+|[^\p{L}'-]+$/gu,'');
  if(input.value) runDictLookup(input.value);
  else{
    dictBody.innerHTML='<div class="dictMsg">Type a word, or select one in the text and tap Define.</div>';
    dictPanel.classList.add('open');
    dictScrim.classList.add('show');
    setTimeout(()=>input.focus(),320);
  }
  syncModeNavGuard();
}
$('#dictSearch').addEventListener('submit',e=>{
  e.preventDefault();
  const input=$('#dictInput');
  if(!input.value.trim()) return;
  input.blur();
  runDictLookup(input.value);
});
$('#rdDictBtn').addEventListener('click',()=>openDictionary(''));

/* ---------- full screen, from the Aa sheet ---------- */
function toggleFullscreen(){
  if(document.fullscreenElement){ if(document.exitFullscreen) document.exitFullscreen(); }
  else if(document.documentElement.requestFullscreen)
    document.documentElement.requestFullscreen().catch(()=>{});
}
$('#rdFullBtn').addEventListener('click',toggleFullscreen);
document.addEventListener('fullscreenchange',()=>{
  $('#rdFullBtn span').textContent=document.fullscreenElement?'Leave full screen':'Full screen';
});

/* ---------- buttons ---------- */
$('#rdBack').addEventListener('click',leaveBook);
$('#rdAaBtn').addEventListener('click',()=>openRdSheet(rdSheet));
$('#rdMarkBtn').addEventListener('click',()=>toggleMark(currentPage));
$('#rdWhere').addEventListener('click',()=>{ paintToc(); openRdSheet(rdToc); });
$('#rdPrev').addEventListener('click',()=>{ if(rdSec>0) openSection(rdSec-1); });
$('#rdNext').addEventListener('click',()=>{ if(rdSec<rdSections.length-1) openSection(rdSec+1); });
$('#rdContinue').addEventListener('click',()=>openSection(rdSec+1));

/* ---------- keys, since there is a keyboard ---------- */
function rdKey(e){
  const k=e.key;
  if(k==='Escape'){ if(rdSheetOpen()) closeRdSheets(); return; }
  if(rdSheetOpen()) return;
  if(e.target===rdKnob&&(k==='ArrowRight'||k==='ArrowLeft')){   // the bubble, from the keyboard: a page at a time
    rdGoTo(currentPage+(k==='ArrowRight'?1:-1),0); e.preventDefault(); return;
  }
  const by=d=>{ rdView.scrollBy({top:d,behavior:'smooth'}); e.preventDefault(); };
  const page=rdView.clientHeight*0.85;
  switch(k){
    case 'ArrowDown': by(60); break;
    case 'ArrowUp':   by(-60); break;
    case 'PageDown':  by(page); break;
    case 'PageUp':    by(-page); break;
    case ' ':         by(e.shiftKey?-page:page); break;
    case 'ArrowRight': if(rdSec<rdSections.length-1) openSection(rdSec+1); e.preventDefault(); break;
    case 'ArrowLeft':  if(rdSec>0) openSection(rdSec-1); e.preventDefault(); break;
    case 'Home': rdGoTo(1,0); e.preventDefault(); break;
    case 'End':  openSection(rdSections.length-1); e.preventDefault(); break;
    case '+': case '=': rdTextSize(1);  e.preventDefault(); break;
    case '-': case '_': rdTextSize(-1); e.preventDefault(); break;
    case 'f': case 'F': toggleFullscreen(); break;
  }
}
document.addEventListener('keydown',e=>{
  if(!pdfDoc) return;
  const t=e.target;
  if(t&&(t.tagName==='INPUT'||t.tagName==='SELECT'||t.tagName==='TEXTAREA'||t.isContentEditable)) return;
  if(e.ctrlKey||e.metaKey||e.altKey) return;
  rdKey(e);
});
