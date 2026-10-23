/* 05-dictionary-and-back-button.js — part of OpenLiteraReader.
   The free dictionary lookup panel, and what the phone's back button does:
   close whatever sheet or panel is open, and otherwise close the book and
   go back to the shelf.
   Loaded as a plain (non-module) script, in numeric order, from index.html —
   it shares one global scope with every other 0X-*.js file, the same as if
   this were all still one <script> block. Keep that load order when adding
   a new file: anything referenced immediately at the top level (not inside
   a function) must already have been loaded by an earlier file. */

/* ---------- DICTIONARY ----------
   Free, no-key, CORS-enabled APIs called straight from the browser, no
   server involved on this app's side: dictionaryapi.dev first, Wiktionary
   when that is down or has no entry. English only, and a multi-word
   selection just looks up its first word, since both are single-word
   lookups, not phrase ones. Results are cached in memory for the session,
   since a definition doesn't change from one lookup to the next. */
const dictPanel=$('#dictPanel'), dictScrim=$('#dictScrim'), dictBody=$('#dictBody');
let dictToken=0;
const dictCache=new Map();

function hideDictPanel(){
  dictToken++;
  dictPanel.classList.remove('open');
  dictScrim.classList.remove('show');
}
dictScrim.addEventListener('click',()=>{ hideDictPanel(); syncModeNavGuard(); });

/* Wiktionary's own definitions, reshaped like a dictionaryapi.dev entry so
   renderDictResult() needn't care where they came from — for when that free
   service is down (it answers 530 for hours at a time) or has no entry.
   Its definitions arrive as HTML; DOMParser reads them in an inert document,
   so nothing in them can load or run. */
async function wiktionaryEntry(word){
  const res=await fetch('https://en.wiktionary.org/api/rest_v1/page/definition/'+encodeURIComponent(word));
  if(!res.ok) return null;
  const j=await res.json();
  const plain=html=>html?new DOMParser().parseFromString(html,'text/html').body.textContent.replace(/\s+/g,' ').trim():'';
  const meanings=(j.en||[]).map(m=>({
    partOfSpeech:m.partOfSpeech||'',
    definitions:(m.definitions||[])
      .map(d=>({definition:plain(d.definition),example:plain((d.examples||[])[0])}))
      .filter(d=>d.definition)
  })).filter(m=>m.definitions.length);
  return meanings.length?[{word:word,meanings:meanings}]:null;
}

async function runDictLookup(text){
  const token=++dictToken;
  const word=text.trim().split(/\s+/)[0].toLowerCase().replace(/[^a-z'-]/g,'');
  if(!word) return;
  dictBody.innerHTML='<div class="dictMsg pending">Looking up “'+escapeHtml(word)+'”…</div>';
  dictPanel.classList.add('open');
  dictScrim.classList.add('show');

  if(dictCache.has(word)){
    renderDictResult(word, dictCache.get(word));
    return;
  }
  try{
    let data=null;
    try{
      const res=await fetch('https://api.dictionaryapi.dev/api/v2/entries/en/'+encodeURIComponent(word));
      if(res.ok) data=await res.json();
    }catch(e){ /* down or blocked — Wiktionary below */ }
    if(token!==dictToken) return;   // superseded by a newer lookup, or closed while waiting
    if(!Array.isArray(data)||!data.length) data=await wiktionaryEntry(word);
    dictCache.set(word,data);
    if(token!==dictToken) return;
    renderDictResult(word,data);
  }catch(e){
    if(token!==dictToken) return;
    dictBody.innerHTML='<div class="dictMsg">Couldn’t reach the dictionary — check your connection and try again.</div>';
  }
}

function renderDictResult(word,data){
  if(!data||!data.length){
    dictBody.innerHTML='<div class="dictMsg">No dictionary entry found for \u201c'+escapeHtml(word)+'\u201d.</div>';
    return;
  }
  const entry=data[0];
  const phon=entry.phonetic||(entry.phonetics||[]).map(p=>p.text).find(Boolean)||'';
  const audioRaw=(entry.phonetics||[]).map(p=>p.audio).find(a=>a);
  const audioUrl=audioRaw?(audioRaw.indexOf('//')===0?'https:'+audioRaw:audioRaw):'';

  let html='<div class="dictWord"><h2>'+escapeHtml(entry.word||word)+'</h2>';
  if(phon) html+='<span class="dictPhon">'+escapeHtml(phon)+'</span>';
  if(audioUrl) html+='<button class="dictPlay" type="button" aria-label="Play pronunciation">'+
    '<svg viewBox="0 0 24 24" fill="currentColor" stroke="none"><polygon points="6 4 20 12 6 20"/></svg></button>';
  html+='</div>';

  (entry.meanings||[]).forEach(m=>{
    html+='<div class="dictPos">'+escapeHtml(m.partOfSpeech||'')+'</div>';
    const defs=m.definitions||[];
    defs.slice(0,4).forEach((d,i)=>{
      html+='<div class="dictDef">';
      if(defs.length>1) html+='<span class="n">'+(i+1)+'.</span>';
      html+=escapeHtml(d.definition||'');
      if(d.example) html+='<div class="dictEx">\u201c'+escapeHtml(d.example)+'\u201d</div>';
      html+='</div>';
      if(d.synonyms&&d.synonyms.length)
        html+='<div class="dictSyn">'+d.synonyms.slice(0,8).map(sy=>'<span>'+escapeHtml(sy)+'</span>').join('')+'</div>';
    });
  });

  dictBody.innerHTML=html;
  if(audioUrl){
    const btn=dictBody.querySelector('.dictPlay');
    if(btn) btn.addEventListener('click',()=>{ new Audio(audioUrl).play().catch(()=>{}); });
  }
}

/* ---------- the phone's back button ----------
   Two kinds of history entry. Opening a book pushes one, so back closes
   the book and returns to the shelf instead of leaving the site. Opening a
   sheet or panel pushes another on top, so back closes just that. Each
   entry carries the open book's token: after a pop, an entry for this book
   means "still reading", anything else means the book's entry is gone.
   Closing a sheet normally (scrim, ✕) cleans its entry back up with
   history.back(), and that pop lands on the book's own entry, so it
   changes nothing. */
let bookNav=0, modeNavGuarded=false, suppressNavSync=false;
function syncModeNavGuard(){
  if(suppressNavSync||!bookNav) return;
  if(rdSheetOpen()){
    if(!modeNavGuarded){ modeNavGuarded=true; history.pushState({readerMode:true,book:bookNav},''); }
  }else if(modeNavGuarded){
    modeNavGuarded=false;
    history.back();
  }
}
function pushBookEntry(){
  bookNav=Date.now();
  modeNavGuarded=false;
  history.pushState({book:bookNav},'');
}
/* the bar's back arrow: the same as the phone's back button */
function leaveBook(){
  const st=history.state||{};
  if(bookNav&&st.book===bookNav&&!st.readerMode) history.back();
  else closeBook();
}
window.addEventListener('popstate',e=>{
  const st=e.state||{};
  if(modeNavGuarded&&!st.readerMode){
    modeNavGuarded=false;
    suppressNavSync=true;
    closeRdSheets();
    suppressNavSync=false;
  }
  if(bookNav&&st.book!==bookNav){ bookNav=0; closeBook(); }
});
