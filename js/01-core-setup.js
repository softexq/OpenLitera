/* 01-core-setup.js — part of OpenLiteraReader.
   PDF.js worker config, the service worker, the $() and escapeHtml() helpers,
   and the app state every other file shares (the open book, its page count,
   the page being read).
   Loaded as a plain (non-module) script, in numeric order, from index.html —
   it shares one global scope with every other 0X-*.js file, the same as if
   this were all still one <script> block. Keep that load order when adding
   a new file: anything referenced immediately at the top level (not inside
   a function) must already have been loaded by an earlier file. */


pdfjsLib.GlobalWorkerOptions.workerSrc =
  'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

/* Registering this is what makes Chrome/Brave on Android offer
   "Install app" / "Add to Home screen" with a standalone (no address
   bar) window, and it's also the prerequisite PWABuilder needs to
   package a real .apk from this site's URL. Wrapped in try/catch and a
   feature check since this should never be able to break the reader
   itself if a browser doesn't support it or a request is blocked. */
if('serviceWorker' in navigator){
  window.addEventListener('load',()=>{
    navigator.serviceWorker.register('sw.js').catch(()=>{});
  });
}

const $ = s => document.querySelector(s);
function escapeHtml(s){
  return String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
}

const landing=$('#landing');
const audioPanel=$('#audioPanel'), audioScrim=$('#audioScrim'),
      audioTitleEl=$('#audioTitle'), audioEl=$('#audioEl');

let pdfDoc=null, numPages=0, currentPage=1;
let bookId=null;             // identity of the open book, so its reading position can be found again — see js/06-reading-position.js
let settings={ tapHud:true, skipRunning:true };   // tap the text to hide the bars; leave running headers and page numbers out of the text
const DPR=Math.min(window.devicePixelRatio||1,3);
