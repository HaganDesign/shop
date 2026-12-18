"use strict";
// Shop supplies - online counts of consumables (rags, gloves, water, boxes), same storage and passwords as the F-031 log.
// The page is public and holds no records. The log is one JSON file in a private GitHub repo, read and written with a
// token that only reaches that repo. The token is stored here encrypted with the shop password (config.js), and
// "Remember me" keeps the unlocked token on this device only. Every save is a commit, so GitHub keeps the full history.

const APP="Supplies";
const $=id=>document.getElementById(id);
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const uid=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,8);
const today=()=>{const d=new Date();return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0")};
const fmtDate=s=>{const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(s||"");return m?`${+m[2]}/${+m[3]}/${m[1]}`:esc(s)};
const say=(el,cls,txt)=>{el.innerHTML=txt?`<div class="msg ${cls}">${txt}</div>`:"";};
const LS={get:k=>{try{return localStorage.getItem(k)}catch(e){return null}},set:(k,v)=>{try{localStorage.setItem(k,v)}catch(e){}},del:k=>{try{localStorage.removeItem(k)}catch(e){}}};
const CFG=window.F031_CONFIG||null;
const LOG_PATH=(CFG&&CFG.suppliesPath)||"supplies-log.json";

function blank(){ return {app:APP,v:1,form:"Supplies",rev:"-",areas:[],buyers:[],items:[],log:[],deleted:[]}; }
let D=blank(), SHA=null, TOKEN=null;
const mySign=()=>LS.get("f031sign")||"";
const natural=(a,b)=>String(a).localeCompare(String(b),undefined,{numeric:true,sensitivity:"base"});
// ---------- GitHub ----------
const b64e=s=>{ const b=new TextEncoder().encode(s); let t=""; for(let i=0;i<b.length;i+=0x8000) t+=String.fromCharCode.apply(null,b.subarray(i,i+0x8000)); return btoa(t); };
const b64d=s=>new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\s/g,"")),c=>c.charCodeAt(0)));
const api=(path,opt={})=>fetch(`https://api.github.com/repos/${CFG.owner}/${CFG.repo}/${path}`,{...opt,headers:{"Authorization":"Bearer "+TOKEN,"Accept":"application/vnd.github+json","X-GitHub-Api-Version":"2022-11-28",...(opt.headers||{})}});
// Files over 1 MB: GitHub's normal read returns no content for them, so read through the "object" form
// (gives the sha and, for small files, the content) and fetch big ones as a raw blob (good to 100 MB).
const OBJ={"Accept":"application/vnd.github.object"};
async function jText(j){ if(j.encoding!=="none") return b64d(j.content||"");
  const b=await api(`git/blobs/${j.sha}`,{cache:"no-store",headers:{"Accept":"application/vnd.github.raw+json"}});
  if(b.status===401||b.status===403) throw Object.assign(new Error("auth"),{auth:true});
  if(!b.ok) throw new Error("GitHub answered "+b.status); return await b.text(); }
let SH=null;   // shop-wide settings (Shop settings page): company name, logo, QR logo shape
async function pullShop(){ try{ const r=await api(`contents/${encodeURIComponent(window.SHOP_SETTINGS_PATH||"shop-settings.json")}?ref=${encodeURIComponent(CFG.branch||"main")}&t=${Date.now()}`,{cache:"no-store",headers:OBJ});
  if(!r.ok) return null; const j=await r.json(); return JSON.parse(await jText(j)); }catch(e){ return null; } }
async function pull(){ // read the log; a missing file is an empty log
  pullShop().then(s=>{ if(window.devBlocked&&window.devBlocked(s)) return; SH=s; if(TOKEN&&!$("app").hidden) showBrand(); });
  const r=await api(`contents/${encodeURIComponent(LOG_PATH).replace(/%2F/g,"/")}?ref=${encodeURIComponent(CFG.branch||"main")}&t=${Date.now()}`,{cache:"no-store",headers:OBJ});
  if(r.status===404) return {d:blank(),sha:null};
  if(r.status===401||r.status===403) throw Object.assign(new Error("auth"),{auth:true});
  if(!r.ok) throw new Error("GitHub answered "+r.status);
  const j=await r.json(); let d; try{ d=JSON.parse(await jText(j)); }catch(e){ throw new Error("The log file on GitHub isn't readable."); }
  return {d:Object.assign(blank(),d),sha:j.sha};
}
async function push(d,sha,msg){
  const body={message:msg,content:b64e(JSON.stringify(d,null,1)),branch:CFG.branch||"main"}; if(sha) body.sha=sha;
  const r=await api(`contents/${encodeURIComponent(LOG_PATH).replace(/%2F/g,"/")}`,{method:"PUT",body:JSON.stringify(body),headers:{"Content-Type":"application/json"}});
  if(r.status===409||r.status===422) return null;          // someone saved first: pull and apply again
  if(r.status===401||r.status===403) throw Object.assign(new Error("auth"),{auth:true});
  if(!r.ok) throw new Error("GitHub answered "+r.status);
  return (await r.json()).content.sha;
}
// every change is a small function applied to the newest log; if another device saved in between, it's applied again on top of theirs
let busy=false;
// saves line up one after another, so a change made while another is still saving is never lost
let saveChain=Promise.resolve();
function commit(op,msg){ const p=saveChain.then(()=>commitNow(op,msg)); saveChain=p.catch(()=>{}); return p; }
async function commitNow(op,msg){
  busy=true; document.body.classList.add("busy"); setSync("Saving...");
  try{
    for(let tries=0;tries<4;tries++){
      const {d,sha}=tries?await pull():{d:JSON.parse(JSON.stringify(D)),sha:SHA};
      const snap=window.devBefore?window.devBefore(d):null; if(op(d)===false) return false; if(snap) window.devStamp(snap,d);
      const ns=await push(d,sha,msg);
      if(ns){ D=d; SHA=ns; setSync(); renderAll(); return true; }
    }
    throw new Error("The log kept changing while saving. Try again.");
  }catch(e){ failed(e); return false; }
  finally{ busy=false; document.body.classList.remove("busy"); }
}
async function refresh(quiet){
  if(busy||!TOKEN) return; try{ const {d,sha}=await pull(); if(sha!==SHA){ D=d; SHA=sha; renderAll(); } setSync(); }
  catch(e){ if(!quiet) failed(e); else setSync("Couldn't reach the log. Check the Wi-Fi."); }
}
// ---------- pictures ----------
// A small picture of each item, kept in its own file (supplies-thumbs.json) so the counts file stays small and quick
// to save. Each device keeps a copy and only downloads the file again when it has changed.
const THUMB_PATH=(CFG&&CFG.suppliesThumbsPath)||"supplies-thumbs.json";
let TH={}, THSHA=null, THET=null;
try{ const c=JSON.parse(LS.get("f031supthumbs")||"null"); if(c&&c.t){ TH=c.t; THSHA=c.sha||null; THET=c.etag||null; } }catch(e){}
const thPath=()=>encodeURIComponent(THUMB_PATH).replace(/%2F/g,"/")+`?ref=${encodeURIComponent(CFG.branch||"main")}`;
const pic=(it,cls)=>it&&TH[it.id]?`<img class="${cls||"th"}" src="${TH[it.id]}" alt="">`
  :(cls||"th")!=="thb"&&(cls||"th")!=="thp"&&Object.keys(TH).length?`<span class="${cls||"th"} none"></span>`:"";   // an empty square keeps names lined up once some items have pictures
function keepThumbs(){ LS.set("f031supthumbs",JSON.stringify({sha:THSHA,etag:THET,t:TH})); }
async function loadThumbs(){ try{
  const r=await api(`contents/${thPath()}&t=${Date.now()}`,{cache:"no-store",headers:{...OBJ,...(THET?{"If-None-Match":THET}:{})}});
  if(r.status===304) return;
  if(r.status===404){ if(Object.keys(TH).length){ TH={}; THSHA=THET=null; keepThumbs(); renderAll(); } return; }
  if(!r.ok) return;
  const j=await r.json(); if(j.sha===THSHA){ THET=r.headers.get("ETag"); keepThumbs(); return; }
  const d=JSON.parse(await jText(j)); TH=d.thumbs||{}; THSHA=j.sha; THET=r.headers.get("ETag"); keepThumbs(); renderAll();
}catch(e){} }
async function saveThumbNow(id,url,label){ busy=true; document.body.classList.add("busy"); setSync("Saving the picture...");
  try{ for(let tries=0;tries<4;tries++){
      let t=TH, sha=THSHA;
      if(tries){ const r=await api(`contents/${thPath()}&t=${Date.now()}`,{cache:"no-store",headers:OBJ});
        if(r.status===404){ t={}; sha=null; } else { if(r.status===401||r.status===403) throw Object.assign(new Error("auth"),{auth:true}); if(!r.ok) throw new Error("GitHub answered "+r.status); const j=await r.json(); t=JSON.parse(await jText(j)).thumbs||{}; sha=j.sha; } }
      t={...t}; if(url) t[id]=url; else delete t[id];
      const body={message:`Supplies picture: ${label}`,content:b64e(JSON.stringify({app:"Supplies pictures",v:1,thumbs:t})),branch:CFG.branch||"main"}; if(sha) body.sha=sha;
      const r=await api(`contents/${encodeURIComponent(THUMB_PATH).replace(/%2F/g,"/")}`,{method:"PUT",body:JSON.stringify(body),headers:{"Content-Type":"application/json"}});
      if(r.status===409||r.status===422) continue;
      if(r.status===401||r.status===403) throw Object.assign(new Error("auth"),{auth:true});
      if(!r.ok) throw new Error("GitHub answered "+r.status);
      TH=t; THSHA=(await r.json()).content.sha; THET=null; keepThumbs(); setSync(); renderAll(); return true; }
    throw new Error("The pictures file kept changing while saving. Try again.");
  }catch(e){ failed(e); return false; }
  finally{ busy=false; document.body.classList.remove("busy"); } }
function saveThumb(id,url,label){ const p=saveChain.then(()=>saveThumbNow(id,url,label)); saveChain=p.catch(()=>{}); return p; }
// shrink a photo to a 160 px square thumbnail, the whole item showing on white
async function shrinkPic(file){
  const img=await new Promise((ok,no)=>{ const u=URL.createObjectURL(file), im=new Image(); im.onload=()=>{ URL.revokeObjectURL(u); ok(im); }; im.onerror=()=>{ URL.revokeObjectURL(u); no(new Error("That file isn't a picture this browser can open.")); }; im.src=u; });
  const S=160, w=img.naturalWidth, h=img.naturalHeight, k=S/Math.max(w,h), c=document.createElement("canvas"); c.width=c.height=S;
  const g=c.getContext("2d"); g.fillStyle="#fff"; g.fillRect(0,0,S,S); g.drawImage(img,(S-w*k)/2,(S-h*k)/2,w*k,h*k);
  return c.toDataURL("image/jpeg",0.78); }

function failed(e){
  if(e&&e.auth){ TOKEN=null; LS.del("f031token"); showLock("The supplies list refused this device's key, probably because the key was changed. Enter the shop password again."); return; }
  setSync(`<span style="color:var(--bad)">Not saved: ${esc(e&&e.message||e)}. Nothing was lost on this screen; try again.</span>`);
}
function setSync(t){ $("syncLine").innerHTML=t||`Online log &middot; up to date ${new Date().toLocaleTimeString([], {hour:"numeric",minute:"2-digit"})} &middot; <a href="#" id="syncNow">refresh</a>`;
  const a=$("syncNow"); if(a) a.onclick=ev=>{ev.preventDefault();refresh(false);}; }

// ---------- unlock ----------
async function unlockToken(pw){ const L=CFG.lock, u=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
  const base=await crypto.subtle.importKey("raw",new TextEncoder().encode(pw),"PBKDF2",false,["deriveKey"]);
  const key=await crypto.subtle.deriveKey({name:"PBKDF2",salt:u(L.salt),iterations:L.iter,hash:"SHA-256"},base,{name:"AES-GCM",length:256},false,["decrypt"]);
  return new TextDecoder().decode(await crypto.subtle.decrypt({name:"AES-GCM",iv:u(L.iv)},key,u(L.ct))); }
// settings (machines, buttons, form, import) need the admin password; its check value is in config.js, which the shop key can't change
let adminOK=false;
async function adminHash(pw){ const A=CFG.admin, u=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
  const base=await crypto.subtle.importKey("raw",new TextEncoder().encode(pw),"PBKDF2",false,["deriveBits"]);
  const bits=new Uint8Array(await crypto.subtle.deriveBits({name:"PBKDF2",salt:u(A.salt),iterations:A.iter,hash:"SHA-256"},base,256));
  return btoa(String.fromCharCode(...bits)); }
function adminView(){ $("sAdminLock").hidden=adminOK; $("sAdmin").hidden=!adminOK; document.querySelectorAll(".adminOnly").forEach(e=>e.hidden=!adminOK); }
function showLock(msg){ try{ const c=JSON.parse(LS.get("f031brand")||"null"); if(c&&!TOKEN){ SH=c; showBrand(); SH=null; } }catch(e){} $("app").hidden=true; $("lockScreen").hidden=false; say($("lkMsg"),msg?"warn":"",msg||""); setTimeout(()=>$("lkPw").focus(),50); }
async function open_(){ $("lockScreen").hidden=true; $("app").hidden=false; setSync("Loading the log...");
  try{ const {d,sha}=await pull(); D=d; SHA=sha; setSync(); renderAll(); pickFromLink(); loadThumbs();
    if(!D.items.length){ document.querySelector('nav button[data-tab="setup"]').click(); say($("sMsg"),"warn",adminOK?"First time here: add areas, buyers and items below.":"No supplies in the list yet. Unlock settings with the admin password to add them."); } }
  catch(e){ failed(e); } }
$("sAdGo").addEventListener("click",async()=>{ const pw=$("sAdPw").value; if(!pw) return;
  const h=await adminHash(pw); if(h!==CFG.admin.hash) return say($("sAdMsg"),"bad","That isn't the admin password.");
  adminOK=true; $("sAdPw").value=""; hidePw(); say($("sAdMsg")); if($("sAdKeep").checked) LS.set("f031admin",h); adminView(); renderSetup(); });
$("sAdPw").addEventListener("keydown",e=>{ if(e.key==="Enter") $("sAdGo").click(); });
$("sAdLock").addEventListener("click",()=>{ adminOK=false; LS.del("f031admin"); adminView(); say($("sMsg")); });
$("lkGo").addEventListener("click",async()=>{ const pw=$("lkPw").value; if(!pw) return;
  try{ TOKEN=await unlockToken(pw); }catch(e){ return say($("lkMsg"),"bad","That isn't the shop password."); }
  if($("lkRemember").checked) LS.set("f031token",TOKEN); $("lkPw").value=""; hidePw(); open_(); });
$("lkPw").addEventListener("keydown",e=>{ if(e.key==="Enter") $("lkGo").click(); });
$("sForget").addEventListener("click",()=>{ LS.del("f031token"); TOKEN=null; showLock("Signed out on this device."); });


const commitRaw=commit;
commit=(op,msg)=>commitRaw(d=>{ migrate(d); const r=op(d); if(r!==false) migrate(d); return r; },msg);

// ---------- tabs ----------
document.querySelectorAll("nav button").forEach(b=>b.addEventListener("click",()=>{
  document.querySelectorAll("nav button").forEach(x=>x.classList.toggle("on",x===b));
  ["entry","shop","records","setup"].forEach(t=>$("tab-"+t).hidden=t!==b.dataset.tab);
  renderAll(); window.scrollTo(0,0);
}));

// ---------- the supplies list ----------
// Areas (Cafe, Shipping, a rack) each with optional shelves. Each item: name, item #, area, shelf, the unit it's
// counted in (box, case, roll), on hand, reorder point, and its buyer (who restocks it). "Running low" puts a flag on
// an item until the next count or delivery; flagged items and items at or below their point go to their buyer.
function migrate(d){
  d.areas=Array.isArray(d.areas)?d.areas:[]; d.buyers=Array.isArray(d.buyers)?d.buyers:[];
  d.items=d.items||[]; d.log=d.log||[]; d.deleted=d.deleted||[];
  d.areas.forEach(a=>a.shelves=a.shelves||[]);
  d.items.forEach(it=>{ if(it.area&&!d.areas.some(a=>a.name===it.area)) d.areas.push({name:it.area,shelves:[]});
    const A=d.areas.find(a=>a.name===it.area); if(A&&it.shelf&&!A.shelves.includes(it.shelf)) A.shelves.push(it.shelf);
    if(it.buyer&&!d.buyers.some(b=>b.name===it.buyer)) d.buyers.push({name:it.buyer,emails:""}); });
  d.v=1; }
const areas=()=>D.areas||[], buyers=()=>D.buyers||[];
const isLow=it=>!!(it.counted&&it.min>0&&it.qty<=it.min);
const needs=it=>isLow(it)||!!it.flag;
const unitOf=(it,n)=>{ const u=(it.unit||"each").trim(); return n===1||u==="each"?u:(/(s|sh|ch|x)$/i.test(u)?u+"es":u+"s"); };
const label=it=>`<b>${esc(it.name)}</b>${it.pn?` <span class="hint" style="display:inline">#${esc(it.pn)}</span>`:""}`;
const plain=it=>it.name+(it.pn?" #"+it.pn:"");
const where=it=>[it.area,it.shelf].filter(Boolean).join(" / ");
const fmtWhen=iso=>{ const d=new Date(iso); return `${d.getMonth()+1}/${d.getDate()}/${String(d.getFullYear()).slice(2)} ${d.toLocaleTimeString([],{hour:"numeric",minute:"2-digit"})}`; };
const fmtDay=iso=>{ if(!iso) return ""; const d=new Date(iso); return `${d.getMonth()+1}/${d.getDate()}/${String(d.getFullYear()).slice(2)}`; };
const dayOf=iso=>{ const d=new Date(iso); return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0"); };
const words=s=>String(s||"").toLowerCase().split(/\s+/).filter(Boolean);
const matches=(it,q)=>{ const hay=[it.name,it.pn,it.vendor,it.area,it.shelf,it.buyer,it.unit].join(" ").toLowerCase(); return words(q).every(w=>hay.includes(w)); };
const byName=(a,b)=>natural(a.shelf||"",b.shelf||"")||natural(a.name,b.name);
const KIND={count:"Counted",recv:"Came in",low:"Marked running low",add:"Added",remove:"Removed"};
const tags=it=>(it.flag?`<span class="tag flag">Running low</span>`:"")+(isLow(it)?`<span class="tag low">Reorder</span>`:"")+(!it.counted?`<span class="tag new">Not counted yet</span>`:"");
const qtyTxt=it=>it.counted?String(it.qty):"?";

// ---------- supplies by area ----------
const openK=new Set();
const itemBtn=it=>`<button type="button" class="it${it.flag?" flag":isLow(it)?" low":""}" data-id="${esc(it.id)}">${pic(it)}<span class="d">${label(it)}${tags(it)}<span class="hint">${esc([it.buyer&&"Buyer: "+it.buyer,it.vendor].filter(Boolean).join(" · "))}</span></span><span class="q">${qtyTxt(it)}<small>${esc(unitOf(it,it.qty))}</small></span></button>`;
function renderEntry(){ const q=$("oFind").value.trim(), A=areas();
  if(!A.length){ $("oList").innerHTML=`<p class="hint">No areas set up yet. The admin adds them in Setup.</p>`; return; }
  if(A.length===1) openK.add(A[0].name);
  const html=A.map(a=>{ const all=D.items.filter(i=>i.area===a.name), L=(q?all.filter(i=>matches(i,q)):all).sort(byName); if(q&&!L.length) return "";
    const n=all.filter(needs).length;
    const groups=[["",L.filter(i=>!i.shelf)],...a.shelves.map(s=>[s,L.filter(i=>i.shelf===s)])].filter(g=>g[1].length);
    const body=!all.length?`<p class="hint" style="margin:8px 12px">Nothing here yet.</p>`
      :`<div style="padding:6px 10px">${groups.map(([s,R])=>(s?`<h3 class="shelf">${esc(s)}</h3>`:"")+R.map(itemBtn).join("")).join("")}
        <div class="btns"><button type="button" class="btn alt small" data-count="${esc(a.name)}">Count this area</button></div></div>`;
    const open=q||openK.has(a.name);
    return `<details class="unit" data-k="${esc(a.name)}"${open?" open":""}><summary><span class="nm"><b>${esc(a.name)}</b><span>${all.length} item${all.length===1?"":"s"}${a.shelves.length?` on ${a.shelves.length} shel${a.shelves.length===1?"f":"ves"}`:""}</span></span><span class="cnt">${n?`<i>${n} to buy</i>`:""}</span></summary>${body}</details>`; }).join("");
  $("oList").innerHTML=html||`<p class="hint">Nothing matches "${esc(q)}". Try fewer words.</p>`;
  $("oList").querySelectorAll("details").forEach(d=>d.addEventListener("toggle",()=>{ if($("oFind").value.trim()) return; d.open?openK.add(d.dataset.k):openK.delete(d.dataset.k); }));
  $("oList").querySelectorAll("[data-id]").forEach(b=>b.addEventListener("click",()=>openItem(b.dataset.id)));
  $("oList").querySelectorAll("[data-count]").forEach(b=>b.addEventListener("click",()=>openCount(b.dataset.count))); }
$("oFind").addEventListener("input",renderEntry);

// one item: count it, log a delivery, or mark it running low
let curId=null;
function openItem(id){ const it=D.items.find(x=>x.id===id); if(!it) return; curId=id;
  const last=[...D.log].reverse().find(e=>e.item===id&&(e.kind==="count"||e.kind==="add"));
  $("oItem").innerHTML=`${pic(it,"thb")}<div class="big">${label(it)}${tags(it)}</div><div class="hint">${esc([where(it),it.buyer&&"Buyer: "+it.buyer,it.vendor].filter(Boolean).join(" · "))}</div>
    <div class="onhand${needs(it)?" low":""}"><b>${qtyTxt(it)}</b> ${esc(unitOf(it,it.qty))} on hand${it.min>0?` <span class="hint">(reorder at ${it.min})</span>`:""}</div>
    ${last?`<p class="hint">Last counted ${fmtDay(last.at)} by ${esc(last.by)}.</p>`:`<p class="hint">Never counted.</p>`}`;
  $("oLowTxt").innerHTML=it.flag?`Marked running low by <b>${esc(it.flag.by)}</b> on ${fmtDay(it.flag.at)}. ${it.buyer?esc(it.buyer)+" has":"The buyer has"} been told. A new count or delivery clears it.`:`No time to count? Let ${it.buyer?esc(it.buyer):"the buyer"} know it's getting low.`;
  $("oLow").hidden=!!it.flag; $("oEdit").hidden=!adminOK;
  oStart=it.counted?it.qty:null; $("oCnt").value=it.counted?String(it.qty):""; $("oCnt").placeholder=it.counted?"":"?"; oChg(); if(!$("oSign").value) $("oSign").value=mySign(); say($("oDMsg"));
  $("oDlg").hidden=false; }
// Stepper: starts at the current count; - and + change it by one, or tap the number and type a new total.
let oStart=null;
const oVal=()=>{ const v=$("oCnt").value.trim(); return v===""?null:(/^\d+$/.test(v)?+v:NaN); };
function oChg(){ const v=oVal(), it=D.items.find(x=>x.id===curId), u=n=>esc(it?unitOf(it,n):"");
  $("oChg").innerHTML=v===null?(oStart===null?"Never counted: type what's on the shelf, or tap + to count up.":"")
    :isNaN(v)?`<span style="color:var(--bad)">Whole numbers only.</span>`
    :oStart===null?`New count: <b>${v}</b>`
    :v===oStart?"No change yet."
    :`Was ${oStart}, now <b>${v}</b> (${v<oStart?`${oStart-v} ${u(oStart-v)} taken`:`${v-oStart} ${u(v-oStart)} added`}).`; }
$("oMinus").addEventListener("click",()=>{ const v=oVal(); $("oCnt").value=String(Math.max(0,(isNaN(v)||v===null?(oStart||0):v)-1)); oChg(); });
$("oPlus").addEventListener("click",()=>{ const v=oVal(); $("oCnt").value=String((isNaN(v)||v===null?(oStart||0):v)+1); oChg(); });
$("oCnt").addEventListener("input",oChg);
// Tapping the number selects it, so typing replaces the total instead of adding digits to it.
let oJust=false;
$("oCnt").addEventListener("focus",()=>{ $("oCnt").select(); oJust=true; });
$("oCnt").addEventListener("mouseup",e=>{ if(oJust){ e.preventDefault(); oJust=false; } });
$("oCnt").addEventListener("blur",()=>{ oJust=false; });
function closeItem(){ $("oDlg").hidden=true; curId=null; }
$("oCancel").addEventListener("click",closeItem);
$("oDlg").addEventListener("click",e=>{ if(e.target===$("oDlg")) closeItem(); });
function signOf(el,msgEl){ const s=el.value.trim().toUpperCase(); if(!s){ say(msgEl,"bad","Enter your initials."); return ""; } if(!mySign()) LS.set("f031sign",s); return s; }
async function itemAct(kind){ const it=D.items.find(x=>x.id===curId); if(!it) return closeItem();
  const sign=signOf($("oSign"),$("oDMsg")); if(!sign) return;
  const id=it.id, now=new Date().toISOString(); let n=0;
  if(kind==="count"){ const v=oVal(); if(v===null||isNaN(v)) return say($("oDMsg"),"bad","Enter how many are on the shelf, 0 or more."); n=v; }
  if(kind==="recv"){ if(!((n=Math.round(+$("oRecv").value))>0)) return say($("oDMsg"),"bad","Enter how many came in."); }
  if(kind==="low"){ const B=buyers().find(b=>b.name===it.buyer), who=it.buyer&&B&&B.emails?it.buyer:"The shop alert address";
    if(!confirm(`Mark ${it.name} running low?\n\n${who} gets an email about it.`)) return; }
  const ok=await commit(d=>{ const x=d.items.find(q=>q.id===id); if(!x) return false;
    if(kind==="count"){ d.log.push({id:uid(),item:id,kind,qty:n,was:x.counted?x.qty:null,by:sign,at:now}); x.qty=n; x.counted=true; x.flag=null; }
    if(kind==="recv"){ x.qty=(x.counted?x.qty:0)+n; x.counted=true; x.flag=null; d.log.push({id:uid(),item:id,kind,qty:n,by:sign,at:now,left:x.qty}); }
    if(kind==="low"){ if(x.flag) return false; x.flag={by:sign,at:now}; d.log.push({id:uid(),item:id,kind,qty:x.counted?x.qty:"",by:sign,at:now}); } },
    `Supplies ${kind==="count"?"count":kind==="recv"?"received":"running low"}: ${plain(it)}${kind!=="low"?" "+n:""} ${sign}`);
  if(ok!==true) return; closeItem(); const x=D.items.find(q=>q.id===id); if(!x) return;
  const who=x.buyer?esc(x.buyer):"the buyer";
  say($("oMsg"),kind==="low"||isLow(x)?"warn":"good",kind==="low"?`Marked <b>${esc(x.name)}</b> running low. ${who} gets an email about it.`
    :`${kind==="count"?"Saved":"Added"} ${esc(x.name)}: <b>${x.qty} ${esc(unitOf(x,x.qty))} on hand.</b>${isLow(x)?` That's at or below the reorder point (${x.min}), so ${who} gets an email.`:""}`);
  window.scrollTo(0,0); }
$("oCount").addEventListener("click",()=>itemAct("count"));
$("oEdit").addEventListener("click",()=>{ const id=curId; closeItem(); document.querySelector('nav button[data-tab="setup"]').click(); editItem(id); });
$("oLow").addEventListener("click",()=>itemAct("low"));

// count a whole area in one go
let cArea=null;
function openCount(name){ cArea=name; const L=D.items.filter(i=>i.area===name).sort(byName);
  $("cHead").textContent="Count: "+name; let shelf=null;
  $("cRows").innerHTML=L.map(it=>{ const h=it.shelf!==shelf?`<h3 class="shelf">${esc(it.shelf||"")}</h3>`:""; shelf=it.shelf;
    return `${it.shelf?h:""}<div class="ctrow">${pic(it,"ths")}<span class="d">${label(it)}<span class="hint">now ${qtyTxt(it)} ${esc(unitOf(it,it.qty))}${it.min>0?` · reorder at ${it.min}`:""}</span></span><input type="number" min="0" step="1" inputmode="numeric" data-cid="${esc(it.id)}" aria-label="Count for ${esc(it.name)}"></div>`; }).join("");
  if(!$("cSign").value) $("cSign").value=mySign(); say($("cMsg")); $("cDlg").hidden=false; }
function closeCount(){ $("cDlg").hidden=true; cArea=null; }
$("cCancel").addEventListener("click",()=>{ if([...$("cRows").querySelectorAll("input")].some(i=>i.value.trim())&&!confirm("Close without saving these counts?")) return; closeCount(); });
$("cSave").addEventListener("click",async()=>{ const sign=signOf($("cSign"),$("cMsg")); if(!sign) return;
  const got=[...$("cRows").querySelectorAll("input")].filter(i=>i.value.trim()!=="").map(i=>({id:i.dataset.cid,n:Math.round(+i.value)}));
  if(!got.length) return say($("cMsg"),"bad","Type a count for at least one item.");
  if(got.some(g=>!(g.n>=0))) return say($("cMsg"),"bad","Counts have to be 0 or more.");
  const now=new Date().toISOString(), area=cArea;
  const ok=await commit(d=>{ got.forEach(g=>{ const x=d.items.find(q=>q.id===g.id); if(!x) return;
    d.log.push({id:uid(),item:x.id,kind:"count",qty:g.n,was:x.counted?x.qty:null,by:sign,at:now}); x.qty=g.n; x.counted=true; x.flag=null; }); },`Supplies count: ${area} (${got.length} item${got.length===1?"":"s"}) ${sign}`);
  if(ok!==true) return; closeCount(); const low=got.map(g=>D.items.find(q=>q.id===g.id)).filter(x=>x&&isLow(x));
  say($("oMsg"),low.length?"warn":"good",`Saved ${got.length} count${got.length===1?"":"s"} for ${esc(area)}.${low.length?` At or below the reorder point: ${low.map(x=>esc(x.name)).join(", ")}. Their buyers get an email.`:""}`); window.scrollTo(0,0); });

// ---------- shopping list ----------
function renderShop(){ const sel=$("bWho"), cur=sel.value||LS.get("f031supbuyer")||"";
  const B=buyers().map(b=>b.name), none=D.items.some(i=>!i.buyer);
  sel.innerHTML=`<option value="">Everyone</option>`+B.map(n=>`<option>${esc(n)}</option>`).join("")+(none?`<option value="~">(no buyer set)</option>`:"");
  sel.value=[...sel.options].some(o=>o.value===cur)?cur:"";
  // Store list: every "buy at" on the items, plus items with none. Find matches name, item #, store, area, shelf.
  const ss=$("bStore"), scur=ss.value, V=[...new Set(D.items.map(i=>(i.vendor||"").trim()).filter(Boolean))].sort(natural), nov=D.items.some(i=>!(i.vendor||"").trim());
  ss.innerHTML=`<option value="">Any store</option>`+V.map(v=>`<option>${esc(v)}</option>`).join("")+(nov?`<option value="~">(no store set)</option>`:"");
  ss.value=[...ss.options].some(o=>o.value===scur)?scur:"";
  const who=sel.value, st=ss.value, q=$("bFind").value.trim();
  const mine=D.items.filter(i=>(!who||(who==="~"?!i.buyer:i.buyer===who))&&(!st||(st==="~"?!(i.vendor||"").trim():(i.vendor||"").trim()===st))&&(!q||matches(i,q))).sort((a,b)=>natural(a.area,b.area)||byName(a,b));
  const narrowed=st||q, nar=[st&&(st==="~"?"no store set":"at "+st),q&&`matching "${q}"`].filter(Boolean).join(", ");
  const lastCount=id=>[...D.log].reverse().find(e=>e.item===id&&(e.kind==="count"||e.kind==="add"||e.kind==="recv"));
  const why=it=>[it.flag?`Running low (${esc(it.flag.by)} ${fmtDay(it.flag.at)})`:"",isLow(it)?`At or below the reorder point (${it.min})`:""].filter(Boolean).join("; ");
  const lastTxt=it=>{ const e=lastCount(it.id); return e?`counted ${fmtDay(e.at)} by ${esc(e.by)}`:"never counted"; };
  const card=(it,need)=>`<div class="ctrow">${pic(it,"ths")}<span class="d">${label(it)}<span class="hint">${esc([where(it),!who&&it.buyer,it.vendor&&"buy at "+it.vendor].filter(Boolean).join(" · "))}</span><span class="hint"${need?' style="color:var(--bad)"':""}>${need?why(it):lastTxt(it)+(it.min>0?` · reorder at ${it.min}`:"")}</span></span><span class="q mono" style="text-align:right;font-size:20px;font-weight:bold;min-width:64px">${qtyTxt(it)}<small style="display:block;font-size:11px;font-weight:normal;color:var(--soft)">${esc(unitOf(it,it.qty))}</small></span></div>`;
  const ptab=(L,need)=>`<table class="plog"><thead><tr><th>Item</th><th>Where</th><th>On hand</th><th>Reorder at</th><th>${need?"Why":"Last counted"}</th><th>Buy at</th></tr></thead><tbody>${L.map(it=>`<tr><td>${pic(it,"thp")}${label(it)}</td><td>${esc(where(it))}</td><td>${qtyTxt(it)} ${esc(unitOf(it,it.qty))}</td><td>${it.min||""}</td><td>${need?why(it):lastTxt(it)}</td><td>${esc(it.vendor)}</td></tr>`).join("")}</tbody></table>`;
  const N=mine.filter(needs), R=mine.filter(i=>!needs(i));
  $("bNeed").innerHTML=(narrowed?`<p class="hint" style="margin-top:0">Showing only items ${esc(nar)}.</p>`:"")+(N.length?N.map(i=>card(i,true)).join(""):`<p class="hint">Nothing needs buying${who?" for "+esc(who==="~"?"items with no buyer":who):""}${narrowed?" "+esc(nar):""} right now.</p>`);
  $("bRest").innerHTML=R.length?R.map(i=>card(i,false)).join(""):`<p class="hint">Nothing else${narrowed?" "+esc(nar):""}.</p>`;
  const nc=R.filter(i=>!i.counted).length; if(nc) $("bRest").innerHTML+=`<p class="hint">${nc} item${nc===1?" hasn't":"s haven't"} been counted yet, so ${nc===1?"it":"they"} can't warn anyone.</p>`;
  shopPrint=`<h3>Needs buying</h3>${N.length?ptab(N,true):"<p>Nothing.</p>"}<h3>Everything else</h3>${R.length?ptab(R,false):"<p>Nothing.</p>"}`; }
let shopPrint="";
$("bWho").addEventListener("change",()=>{ LS.set("f031supbuyer",$("bWho").value); renderShop(); });
$("bStore").addEventListener("change",renderShop);
$("bFind").addEventListener("input",renderShop);
$("bPrint").addEventListener("click",()=>{ const who=$("bWho").value;
  const st=$("bStore").value, q=$("bFind").value.trim(), ex=[st&&(st==="~"?"no store set":st),q&&`"${q}"`].filter(Boolean).join(", ");
  $("printArea").innerHTML=`<div class="sheet"><div class="ttl">Supplies shopping list${who?" - "+esc(who==="~"?"no buyer set":who):""}${ex?" - "+esc(ex):""}</div><p>${new Date().toLocaleDateString()}</p>${shopPrint}</div>`;
  window.print(); });

// ---------- activity ----------
let rLimit=50;
function renderRecords(){ const sel=$("rArea"), cur=sel.value; sel.innerHTML=`<option value="">Everywhere</option>`+areas().map(a=>`<option>${esc(a.name)}</option>`).join(""); if([...sel.options].some(o=>o.value===cur)) sel.value=cur;
  const fr=$("pFrom").value, to=$("pTo").value, ar=sel.value, q=$("rFind").value.trim().toLowerCase(), ranged=!!(fr||to);
  const byId=Object.fromEntries(D.items.map(i=>[i.id,i]));
  const L=D.log.filter(e=>{ const it=byId[e.item]||e.snap||{}, day=dayOf(e.at);
    if(fr&&day<fr||to&&day>to) return false; if(ar&&it.area!==ar) return false;
    if(q&&![e.by,it.name,it.pn,it.buyer,KIND[e.kind],e.dev,window.devLabel(SH,e.dev)].join(" ").toLowerCase().includes(q)) return false; return true; }).slice().reverse();
  const shown=ranged||q?L:L.slice(0,rLimit), n=L.length;
  $("rInfo").textContent=!D.log.length?"":`${n} entr${n===1?"y":"ies"}, newest first.${shown.length<n?` Showing the newest ${shown.length}; pick dates to see a stretch.`:""}`;
  $("rBody").innerHTML=shown.length?shown.map(e=>{ const it=byId[e.item]||e.snap||{name:"(removed item)"};
    const what=e.kind==="count"?`Counted${e.was!=null?` (was ${e.was})`:""}`:KIND[e.kind]||e.kind;
    return `<tr><td class="mono">${fmtWhen(e.at)}</td><td>${esc(e.by)}${e.dev?`<span class="hint" style="display:block;margin:0">${esc(window.devLabel(SH,e.dev))}</span>`:""}</td><td>${what}</td><td class="mono">${e.qty??""}</td><td>${label(it)}<span class="hint" style="display:block;margin:0">${esc(where(it))}</span></td></tr>`; }).join(""):`<tr><td colspan="5" class="hint">${D.log.length?"Nothing matches.":"No activity yet."}</td></tr>`;
  $("rMore").innerHTML=shown.length<n?`<button type="button" class="btn alt small" id="rOlder">Show 50 older</button>`:"";
  if($("rOlder")) $("rOlder").onclick=()=>{ rLimit+=50; renderRecords(); }; }
["pFrom","pTo","rArea"].forEach(k=>$(k).addEventListener("change",renderRecords));
$("rFind").addEventListener("input",renderRecords);
$("pPrint").addEventListener("click",()=>{ const fr=$("pFrom").value, to=$("pTo").value;
  $("printArea").innerHTML=`<div class="sheet"><div class="ttl">Supplies activity${$("rArea").value?" - "+esc($("rArea").value):""}</div><p>${fr||to?`${fr?fmtDate(fr):"First entry"} to ${to?fmtDate(to):"latest"}`:"All dates"}</p><table class="plog"><thead><tr><th>When</th><th>Who</th><th>What</th><th>Qty</th><th>Item</th></tr></thead><tbody>${$("rBody").innerHTML}</tbody></table></div>`;
  window.print(); });
$("xSave").addEventListener("click",()=>{ const blob=new Blob([JSON.stringify(D,null,1)],{type:"application/json"}), a=document.createElement("a");
  a.href=URL.createObjectURL(blob); a.download=`supplies_${today()}.json`; document.body.appendChild(a); a.click(); setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove();},1500);
  say($("xMsg"),"good",`Saved a backup of ${D.items.length} items and ${D.log.length} log entries.`); });

// ---------- setup ----------
let sId=null;
const sOpen=new Set();   // Setup item areas left open
const S_=(op,msg)=>adminOK?commit(op,msg):(adminView(),false);
const cleanName=v=>v.trim().replace(/\s+/g," ");
function renderSetup(){ adminView(); $("sSign").value=mySign(); formNav($("formLine"),D.rev); if(!adminOK) return;
  const q=$("sFind").value.trim(), L=(q?D.items.filter(it=>matches(it,q)):D.items.slice()).sort((a,b)=>areas().findIndex(x=>x.name===a.area)-areas().findIndex(x=>x.name===b.area)||byName(a,b));
  const btn=it=>`<button type="button" class="it small${needs(it)?" low":""}" data-sid="${esc(it.id)}"><span class="d">${label(it)}<span class="hint">${esc(it.shelf?it.shelf+" · ":"")}${it.buyer?esc(it.buyer):"no buyer"}${it.min>0?` · reorder at ${it.min}`:" · no reorder point"}</span></span><span class="q">${qtyTxt(it)}</span></button>`;
  const groups=areas().map(a=>[a.name,L.filter(i=>i.area===a.name)]).filter(g=>g[1].length);
  $("sList").innerHTML=!D.items.length?`<p class="hint">No items yet. Add one below, or paste a list.</p>`
    :!L.length?`<p class="hint">Nothing matches.</p>`
    :`<p class="hint">${q?`${L.length} of ${D.items.length} items match.`:`${D.items.length} items. Open an area and tap an item to change it.`}</p>`
      +groups.map(([n,R])=>`<details class="drw" data-sk="${esc(n)}"${q||sOpen.has(n)?" open":""}><summary><span class="nm"><b>${esc(n)}</b></span><span class="cnt">${R.length} item${R.length===1?"":"s"}${R.filter(needs).length?`<i>${R.filter(needs).length} to buy</i>`:""}</span></summary><div style="padding:6px 10px">${R.map(btn).join("")}</div></details>`).join("");
  $("sList").querySelectorAll("details").forEach(d=>d.addEventListener("toggle",()=>{ if($("sFind").value.trim()) return; d.open?sOpen.add(d.dataset.sk):sOpen.delete(d.dataset.sk); }));
  $("sList").querySelectorAll("[data-sid]").forEach(b=>b.addEventListener("click",()=>editItem(b.dataset.sid)));
  $("sVendors").innerHTML=[...new Set(D.items.map(i=>i.vendor).filter(Boolean))].sort(natural).map(v=>`<option value="${esc(v)}">`).join("");
  $("sUnits").innerHTML=[...new Set(["box","case","roll","pack","bag","bottle","sleeve","carton","each",...D.items.map(i=>i.unit).filter(Boolean)])].map(v=>`<option value="${esc(v)}">`).join("");
  renderBuyers(); renderAreas(); renderLinks();
  if(sId!==null){ const it=D.items.find(x=>x.id===sId); if(sId&&!it) return closeEdit(); $("sEditHead").innerHTML=it?`${label(it)} <span class="hint">&middot; ${qtyTxt(it)} on hand</span>`:"New item"; } }
$("sFind").addEventListener("input",renderSetup);

function renderBuyers(){ const used=n=>D.items.filter(i=>i.buyer===n).length;
  $("sBuyers").innerHTML=buyers().length?buyers().map((b,i)=>`<div class="buyerbox"><div class="item"><input data-bn="${i}" value="${esc(b.name)}" aria-label="Buyer name" style="font-weight:bold;max-width:180px"><span class="hint" style="margin:0">${used(b.name)} item${used(b.name)===1?"":"s"}</span>${used(b.name)?"":`<button type="button" class="btn danger small" data-bdel="${i}">Remove</button>`}</div>
    <div class="item"><input data-be="${i}" value="${esc(b.emails||"")}" type="email" multiple placeholder="email@company.com, another@company.com" aria-label="Email addresses for ${esc(b.name)}"></div>${b.emails?"":`<p class="hint" style="margin:4px 0 0">No email yet: their alerts only go to the shop alert address.</p>`}</div>`).join("")
    :`<p class="hint">No buyers yet.</p>`;
  $("sBuyers").querySelectorAll("[data-bn]").forEach(el=>el.addEventListener("change",()=>{ const old=buyers()[+el.dataset.bn].name, v=cleanName(el.value); if(!v||v===old){ el.value=old; return; }
    if(buyers().some(b=>b.name===v)){ el.value=old; return say($("sMsg"),"bad",`There's already a buyer called ${esc(v)}.`); }
    S_(d=>{ const B=d.buyers.find(b=>b.name===old); if(!B) return false; B.name=v; d.items.forEach(i=>{ if(i.buyer===old) i.buyer=v; }); },`Supplies setup: rename buyer ${old} to ${v}`); }));
  $("sBuyers").querySelectorAll("[data-be]").forEach(el=>el.addEventListener("change",()=>{ const n=buyers()[+el.dataset.be].name;
    const list=el.value.split(/[,;\s]+/).map(s=>s.trim()).filter(Boolean), bad=list.filter(s=>!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s));
    if(bad.length) return say($("sMsg"),"bad",`${esc(bad.join(", "))} doesn't look like an email address. Put a comma between addresses.`);
    S_(d=>{ const B=d.buyers.find(b=>b.name===n); if(!B) return false; B.emails=list.join(", "); },`Supplies setup: ${n} emails`).then(ok=>{ if(ok===true) say($("sMsg"),"good",`Saved the email${list.length===1?"":"s"} for ${esc(n)}.`); }); }));
  $("sBuyers").querySelectorAll("[data-bdel]").forEach(b=>b.addEventListener("click",()=>{ const n=buyers()[+b.dataset.bdel].name;
    S_(d=>{ if(d.items.some(i=>i.buyer===n)) return false; d.buyers=d.buyers.filter(x=>x.name!==n); },`Supplies setup: remove buyer ${n}`); })); }
$("sBuyerAdd").addEventListener("click",()=>{ const v=cleanName($("sBuyerNew").value); if(!v) return;
  if(buyers().some(b=>b.name===v)) return say($("sMsg"),"bad",`There's already a buyer called ${esc(v)}.`);
  S_(d=>{ d.buyers.push({name:v,emails:""}); },`Supplies setup: add buyer ${v}`).then(ok=>{ if(ok===true) $("sBuyerNew").value=""; }); });

function renderAreas(){ const used=n=>D.items.some(i=>i.area===n);
  $("sAreas").innerHTML=areas().map((a,i)=>`<div class="unitbox"><div class="item"><input data-an="${i}" value="${esc(a.name)}" aria-label="Area name" style="font-weight:bold">${used(a.name)?"":`<button type="button" class="btn danger small" data-adel="${i}">Remove</button>`}</div>
    <div class="item secs"><span class="hint">Shelves</span><input data-as="${i}" value="${esc(a.shelves.join(", "))}" placeholder="none, or e.g. Small boxes, Medium boxes" aria-label="Shelves in ${esc(a.name)}"></div></div>`).join("")||`<p class="hint">No areas yet.</p>`;
  $("sAreas").querySelectorAll("[data-an]").forEach(el=>el.addEventListener("change",()=>{ const old=areas()[+el.dataset.an].name, v=cleanName(el.value); if(!v||v===old){ el.value=old; return; }
    if(areas().some(a=>a.name===v)){ el.value=old; return say($("sMsg"),"bad",`There's already an area called ${esc(v)}.`); }
    S_(d=>{ const A=d.areas.find(a=>a.name===old); if(!A) return false; A.name=v; d.items.forEach(i=>{ if(i.area===old) i.area=v; }); d.log.forEach(e=>{ if(e.snap&&e.snap.area===old) e.snap.area=v; }); },`Supplies setup: rename ${old} to ${v}`); }));
  $("sAreas").querySelectorAll("[data-as]").forEach(el=>el.addEventListener("change",()=>{ const A=areas()[+el.dataset.as], n=A.name;
    const want=[...new Set(el.value.split(",").map(cleanName).filter(Boolean))], miss=[...new Set(D.items.filter(i=>i.area===n&&i.shelf).map(i=>i.shelf))].filter(s=>!want.includes(s));
    if(miss.length){ el.value=A.shelves.join(", "); return say($("sMsg"),"bad",`${esc(miss.join(", "))} still ha${miss.length===1?"s":"ve"} items on ${miss.length===1?"it":"them"}. Move them to another shelf first.`); }
    S_(d=>{ const X=d.areas.find(a=>a.name===n); if(!X) return false; X.shelves=want; },`Supplies setup: ${n} shelves`); }));
  $("sAreas").querySelectorAll("[data-adel]").forEach(b=>b.addEventListener("click",()=>{ const n=areas()[+b.dataset.adel].name;
    S_(d=>{ if(d.items.some(i=>i.area===n)) return false; d.areas=d.areas.filter(a=>a.name!==n); },`Supplies setup: remove ${n}`); })); }
$("sAreaAdd").addEventListener("click",()=>{ const v=cleanName($("sAreaNew").value); if(!v) return;
  if(areas().some(a=>a.name===v)) return say($("sMsg"),"bad",`There's already an area called ${esc(v)}.`);
  S_(d=>{ d.areas.push({name:v,shelves:[]}); },`Supplies setup: add area ${v}`).then(ok=>{ if(ok===true) $("sAreaNew").value=""; }); });

function fillArea(a,s){ $("s_area").innerHTML=areas().map(x=>`<option>${esc(x.name)}</option>`).join(""); if(a&&areas().some(x=>x.name===a)) $("s_area").value=a; fillShelf(s); }
function fillShelf(s){ const A=areas().find(x=>x.name===$("s_area").value)||{shelves:[]};
  $("s_shelf").innerHTML=`<option value="">(no shelf)</option>`+A.shelves.map(x=>`<option>${esc(x)}</option>`).join(""); $("s_shelf").value=s&&A.shelves.includes(s)?s:"";
  // an area with no shelves hides the Shelf box and says where shelves come from
  $("s_shelf").closest("label").hidden=!A.shelves.length;
  $("sShelfHint").innerHTML=A.shelves.length?"":`${esc(A.name||"This area")} has no shelves, so items just go in the area. If it has shelves (the box rack by size, say), type them in the <b>Shelves</b> box under <b>Areas</b> below and they'll show up here.`; }
$("s_area").addEventListener("change",()=>fillShelf());
function fillBuyer(b){ $("s_buyer").innerHTML=`<option value="">(none yet)</option>`+buyers().map(x=>`<option>${esc(x.name)}</option>`).join(""); $("s_buyer").value=b&&buyers().some(x=>x.name===b)?b:""; }
const F=["name","pn","vendor","unit"];
function editItem(id){ const it=id?D.items.find(x=>x.id===id):null; sId=it?it.id:""; if(it) sOpen.add(it.area);
  F.forEach(k=>$("s_"+k).value=it?(it[k]||""):"");
  const prev=D.items[D.items.length-1]||{};
  fillArea(it?it.area:prev.area, it?it.shelf:prev.shelf); fillBuyer(it?it.buyer:prev.buyer);
  $("s_min").value=it&&it.min?it.min:""; $("sDel").hidden=!it; $("sNewQty").value=""; qtyLbl(it);
  showPicEdit(it);
  $("sEdit").hidden=false; say($("sEMsg")); renderSetup(); $("sEdit").scrollIntoView({behavior:"smooth",block:"start"}); }
function qtyLbl(it){ $("sQtyLbl").textContent=!it?"On hand now (blank if not counted yet)":it.counted?`Count now (blank keeps it at ${it.qty})`:"On hand now (not counted yet, blank leaves it that way)"; }
function showPicEdit(it){ $("sPicPrev").innerHTML=it&&TH[it.id]?pic(it,"thb"):`<div class="thb none">No picture</div>`;
  $("sPicBtns").hidden=!it; $("sPicDel").hidden=!(it&&TH[it.id]); $("sPicHint").textContent=it?"A photo of the actual box on the shelf works best. It's shrunk to a small square, so shoot it close.":"Save the item first, then add its picture."; }
$("sPicFile").addEventListener("change",async()=>{ const f=$("sPicFile").files[0]; $("sPicFile").value=""; if(!f||!adminOK) return;
  const it=D.items.find(x=>x.id===sId); if(!it) return;
  let url; try{ url=await shrinkPic(f); }catch(e){ return say($("sEMsg"),"bad",esc(e.message)); }
  if(await saveThumb(it.id,url,it.name)){ showPicEdit(it); say($("sEMsg"),"good","Picture saved."); } });
$("sPicDel").addEventListener("click",async()=>{ const it=D.items.find(x=>x.id===sId); if(!it||!TH[it.id]) return;
  if(!confirm(`Remove the picture for ${plain(it)}?`)) return;
  if(await saveThumb(it.id,null,it.name+" (removed)")){ showPicEdit(it); say($("sEMsg"),"good","Picture removed."); } });
function closeEdit(){ sId=null; $("sEdit").hidden=true; renderSetup(); }
$("sNew").addEventListener("click",()=>{ if(!adminOK) return adminView(); if(!areas().length) return say($("sMsg"),"bad","Add an area first (under Areas below)."); editItem(null); });
$("sClose").addEventListener("click",closeEdit);
$("sSave").addEventListener("click",async()=>{ if(!adminOK) return adminView();
  const v=Object.fromEntries(F.map(k=>[k,$("s_"+k).value.trim()])); v.area=$("s_area").value; v.shelf=$("s_shelf").value; v.buyer=$("s_buyer").value; v.unit=v.unit||"each";
  const min=Math.max(0,Math.round(+$("s_min").value||0));
  if(!v.name) return say($("sEMsg"),"bad","Enter a name.");
  if(!v.area) return say($("sEMsg"),"bad","Pick an area.");
  const sign=mySign()||"ADMIN", now=new Date().toISOString();
  if(sId){ const id=sId, t=$("sNewQty").value.trim(), n=Math.round(+t); if(t&&!(n>=0)) return say($("sEMsg"),"bad","The count has to be 0 or more, or blank.");
    if(await commit(d=>{ const x=d.items.find(q=>q.id===id); if(!x) return false; Object.assign(x,v,{min});
      if(t){ d.log.push({id:uid(),item:id,kind:"count",qty:n,was:x.counted?x.qty:null,by:sign,at:now}); x.qty=n; x.counted=true; x.flag=null; } },`Supplies setup: ${v.name}${t?" count "+n+" "+sign:""}`)){
      const x=D.items.find(q=>q.id===id); $("sNewQty").value=""; qtyLbl(x);
      if(!t||!x) say($("sEMsg"),"good","Saved.");
      else say($("sEMsg"),isLow(x)?"warn":"good",`Saved. <b>${x.qty} ${esc(unitOf(x,x.qty))} on hand.</b>${isLow(x)?` That's at or below the reorder point (${x.min}), so ${x.buyer?esc(x.buyer):"the buyer"} gets an email.`:""}`); }
    return; }
  if(D.items.some(i=>i.name.toLowerCase()===v.name.toLowerCase()&&i.area===v.area&&(i.shelf||"")===v.shelf)) return say($("sEMsg"),"bad","That item is already in that spot.");
  const t=$("sNewQty").value.trim(), q0=Math.round(+t); if(t&&!(q0>=0)) return say($("sEMsg"),"bad","On hand has to be 0 or more, or blank.");
  const id=uid(); if(await commit(d=>{ d.items.push(Object.assign({id,qty:t?q0:0,counted:!!t,min,flag:null,at:now},v)); d.log.push({id:uid(),item:id,kind:"add",qty:t?q0:"",by:sign,at:now}); },`Supplies add: ${v.name}`)){ editItem(id); say($("sEMsg"),"good","Added."); } });
$("sDel").addEventListener("click",async()=>{ const it=D.items.find(x=>x.id===sId); if(!it) return;
  if(!confirm(`Remove ${plain(it)} from the list? Its past activity stays in the log.`)) return;
  const id=it.id, snap={name:it.name,pn:it.pn,area:it.area,shelf:it.shelf}, sign=mySign()||"ADMIN", now=new Date().toISOString();
  if(await commit(d=>{ const x=d.items.find(q=>q.id===id); if(!x) return false; d.items=d.items.filter(q=>q.id!==id); d.log.forEach(e=>{ if(e.item===id) e.snap=snap; }); d.log.push({id:uid(),item:id,kind:"remove",qty:x.counted?x.qty:"",by:sign,at:now,snap}); d.deleted.push(id); },`Supplies remove: ${plain(it)}`)){ if(TH[id]) saveThumb(id,null,plain(it)+" (item removed)"); closeEdit(); say($("sMsg"),"good","Removed."); } });

// paste a list: Name | Item # | Area | Shelf | Counted in | On hand | Reorder at | Buyer | Where bought
function parseBulk(txt){ const rows=[], bad=[];
  txt.split(/\r?\n/).forEach((line,i)=>{ if(!line.trim()) return; const c=(line.includes("\t")?line.split("\t"):line.split("|")).map(s=>s.trim());
    if(/^(columns:\s*)?name$/i.test(c[0]||"")||/^area$/i.test(c[2]||"")) return;   // the header line
    const [name,pn,area,shelf,unit,qty,min,buyer,vendor]=c;
    if(!name||!area) return bad.push(i+1);
    const qn=String(qty||"").trim(), q=Math.round(+qn), m=Math.round(+(min||0));
    if(qn&&!(q>=0)||!(m>=0)) return bad.push(i+1);
    rows.push({name:cleanName(name),pn:(pn||"").replace(/^'/,""),area:cleanName(area),shelf:cleanName(shelf||""),unit:unit||"each",qty:qn?q:0,counted:!!qn,min:m,buyer:cleanName(buyer||""),vendor:vendor||""}); });
  return {rows,bad}; }
const keyOf=r=>[r.name,r.area,r.shelf].map(s=>String(s||"").toLowerCase()).join("|");
$("sBulkGo").addEventListener("click",async()=>{ if(!adminOK) return adminView();
  const {rows,bad}=parseBulk($("sBulk").value);
  if(!rows.length) return say($("sBulkMsg"),"bad",bad.length?`None of those lines could be read (line${bad.length===1?"":"s"} ${bad.slice(0,8).join(", ")}). Each line needs at least a name and an area, separated by |.`:"Paste the list first.");
  const have=new Set(D.items.map(keyOf)), add=rows.filter(r=>!have.has(keyOf(r))), skip=rows.length-add.length;
  if(!add.length) return say($("sBulkMsg"),"warn",`All ${rows.length} are already in the list.`);
  if(!confirm(`Add ${add.length} item${add.length===1?"":"s"}${skip?` (${skip} already in the list ${skip===1?"is":"are"} skipped)`:""}?`)) return;
  const sign=mySign()||"ADMIN", now=new Date().toISOString();
  const ok=await commit(d=>{ const h=new Set(d.items.map(keyOf)); add.forEach(r=>{ if(h.has(keyOf(r))) return; h.add(keyOf(r)); const id=uid();
    d.items.push(Object.assign({id,flag:null,at:now},r)); d.log.push({id:uid(),item:id,kind:"add",qty:r.counted?r.qty:"",by:sign,at:now}); }); },`Supplies: add ${add.length} items`);
  if(ok!==true) return; $("sBulk").value="";
  say($("sBulkMsg"),"good",`Added ${add.length}.${skip?` ${skip} ${skip===1?"was":"were"} already in the list.`:""}${bad.length?` Line${bad.length===1?"":"s"} ${bad.slice(0,8).join(", ")} couldn't be read.`:""} Set the buyers' email addresses under Buyers below.`); });

$("sSign").addEventListener("change",()=>{ LS.set("f031sign",$("sSign").value.trim().toUpperCase()); $("oSign").value=mySign(); $("cSign").value=mySign(); });

// ---------- QR codes: one per area ----------
function qrSvg(text){ const B=brand(); return window.shopQr(text,B.logo,'',B.qrShape); }
const pageUrl=()=>location.href.split(/[?#]/)[0];
$("sQr").addEventListener("click",()=>{ if(!adminOK) return;
  if(location.protocol==="file:") return say($("sMsg"),"bad","Open this page from its web address first; the codes point at whatever address this page has.");
  if(!areas().length) return say($("sMsg"),"bad","Add an area first.");
  $("printArea").innerHTML=`<div class="qrs">${areas().map(a=>`<div class="qc">${qrSvg(pageUrl()+"?a="+encodeURIComponent(a.name))}<div class="qn">${esc(a.name)}</div><div class="qt">Scan to count supplies or report one running low</div></div>`).join("")}</div>`;
  window.print(); });
const areaLink=a=>pageUrl()+"?a="+encodeURIComponent(a);
function renderLinks(){ $("sLinks").innerHTML=!areas().length?`<p class="hint">Add an area first.</p>`
  :areas().map(a=>`<div class="item"><span class="d"><b>${esc(a.name)}</b><span class="hint" style="display:block;word-break:break-all">${esc(areaLink(a.name))}</span></span><button type="button" class="btn alt small" data-link="${esc(a.name)}">Copy link</button></div>`).join(""); }
$("sLinks").addEventListener("click",async e=>{ const b=e.target.closest("[data-link]"); if(!b) return; const url=areaLink(b.dataset.link);
  try{ await navigator.clipboard.writeText(url); say($("sLinkMsg"),"good",`Copied the link for <b>${esc(b.dataset.link)}</b>. Paste it into a text or email.`); }
  catch(_){ window.prompt("Copy this link:",url); } });
function pickFromLink(){ const a=new URLSearchParams(location.search).get("a"); if(!a||!areas().some(x=>x.name===a)) return;
  openK.clear(); openK.add(a); renderEntry(); const el=[...$("oList").querySelectorAll("details")].find(x=>x.dataset.k===a); if(el) el.scrollIntoView({block:"start"}); }

// ---------- company name and logo come from Shop settings ----------
const brand=()=>window.shopBrand(SH,{});
function showBrand(){ const B=brand(), co=B.company, lg=B.logo;
  [["coBrand","coLogo","coName"],["lkBrand","lkLogo","lkCo"]].forEach(([b,i,n])=>{ $(n).textContent=co; $(n).hidden=!co; $(i).hidden=!lg; if(lg) $(i).src=lg; else $(i).removeAttribute("src"); $(b).hidden=!co&&!lg; });
  if(TOKEN&&(co||lg)) LS.set("f031brand",JSON.stringify({company:co,logo:lg})); }

window.formDirty=()=>!!((!$("oDlg").hidden&&$("oCnt").value.trim()!==(oStart===null?"":String(oStart)))||(!$("cDlg").hidden&&[...$("cRows").querySelectorAll("input")].some(i=>i.value.trim()))||$("sBulk").value.trim());
function renderAll(){ migrate(D); showBrand(); renderEntry(); renderShop(); renderRecords(); renderSetup(); }

const hidePw=()=>document.querySelectorAll(".pwwrap").forEach(w=>{ const i=w.querySelector("input"), b=w.querySelector("button"); i.type="password"; b.textContent="Show"; b.setAttribute("aria-label","Show password"); });
// ---------- start ----------
document.querySelectorAll('input[type="password"]').forEach(inp=>{ const w=document.createElement("span"); w.className="pwwrap";
  inp.parentNode.insertBefore(w,inp); w.appendChild(inp); const b=document.createElement("button"); b.type="button"; b.className="pwbtn"; b.textContent="Show"; b.setAttribute("aria-label","Show password");
  b.addEventListener("click",()=>{ const show=inp.type==="password"; inp.type=show?"text":"password"; b.textContent=show?"Hide":"Show"; b.setAttribute("aria-label",(show?"Hide":"Show")+" password"); inp.focus(); });
  w.appendChild(b); });

document.addEventListener("visibilitychange",()=>{ if(document.visibilityState==="visible"&&$("oDlg").hidden&&$("cDlg").hidden) refresh(true); });
if(!CFG||!CFG.lock) { document.body.innerHTML='<div class="lock"><h2>Not set up yet</h2><p class="hint">config.js is missing. Use the same config.js as the F-031 log: put a copy next to this page.</p></div>'; }
else { adminOK=!CFG.admin||LS.get("f031admin")===CFG.admin.hash; TOKEN=LS.get("f031token"); if(TOKEN) open_(); else showLock(); }
