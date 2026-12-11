"use strict";
// Tool crib sign-out - online inventory, same storage and passwords as the F-031 log.
// The page is public and holds no records. The log is one JSON file in a private GitHub repo, read and written with a
// token that only reaches that repo. The token is stored here encrypted with the shop password (config.js), and
// "Remember me" keeps the unlocked token on this device only. Every save is a commit, so GitHub keeps the full history.

const APP="Tool Crib";
const $=id=>document.getElementById(id);
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const uid=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,8);
const today=()=>{const d=new Date();return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0")};
const fmtDate=s=>{const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(s||"");return m?`${+m[2]}/${+m[3]}/${m[1]}`:esc(s)};
const say=(el,cls,txt)=>{el.innerHTML=txt?`<div class="msg ${cls}">${txt}</div>`:"";};
const LS={get:k=>{try{return localStorage.getItem(k)}catch(e){return null}},set:(k,v)=>{try{localStorage.setItem(k,v)}catch(e){}},del:k=>{try{localStorage.removeItem(k)}catch(e){}}};
const CFG=window.F031_CONFIG||null;
const LOG_PATH=(CFG&&CFG.cribPath)||"crib-log.json";

// ---------- the crib ----------
// Where tools live: storage units (a Lista cabinet, a wire rack), each with its spots (drawers, shelves),
// each spot with optional sections in the order they sit (Front/Middle/Back, Left/Middle/Right, box names, or none).
// A tool's location is one line: "Lista 31 / Drawer 1 / Front", or "Lista 31 / Drawer 5" with no section.
const DRAWERS=[["Drawer 1","Drills / Chamfer Tools"],["Drawer 2","Reamers / Long Drills"],["Drawer 3","Steel Endmills"],["Drawer 4","Corner Rounders / Dovetails / T-Cutters"],
  ["Drawer 5","Endmills With Rads"],["Drawer 6","Endmills / 5FLT Endmills / Roughing Endmills"],["Drawer 7","Long / Large Endmills"],["Drawer 8","Taps"],["Drawer 9",""]];
const FIRST_UNIT="Lista 31";
function blank(){ return {app:APP,v:2,items:[],log:[],form:"Tool Crib",rev:"-",deleted:[]}; }
let D=blank(), SHA=null, TOKEN=null;
const mySign=()=>LS.get("f031sign")||"";
const natural=(a,b)=>String(a).localeCompare(String(b),undefined,{numeric:true,sensitivity:"base"});
const SEC_ORDER=["front","middle","back","left","right"];
const secSort=(a,b)=>{ const x=SEC_ORDER.indexOf(String(a).toLowerCase()), y=SEC_ORDER.indexOf(String(b).toLowerCase()); return (x<0?9:x)-(y<0?9:y)||natural(a,b); };
const P=loc=>String(loc||"").split(" / ").map(x=>x.trim());          // [unit, spot, section]
const joinLoc=(u,sp,se)=>[u,sp,se].filter(Boolean).join(" / ");
const under=(loc,path)=>loc===path||String(loc||"").startsWith(path+" / ");
// old locations ("Drawer 1 - Front") become "Lista 31 / Drawer 1 / Front"; every unit, spot and section in use is listed
function normLoc(loc,u0){ loc=String(loc||"").trim(); if(!loc||loc.includes(" / ")) return loc; const m=/^(.*?)\s+-\s+(.*)$/.exec(loc); return joinLoc(u0,m?m[1]:loc,m?m[2]:""); }
function migrate(d){
  if(!Array.isArray(d.units)){ const dr=Array.isArray(d.drawers)&&d.drawers.length?d.drawers:DRAWERS.map(([name,label])=>({name,label})); d.units=[{name:FIRST_UNIT,spots:dr.map(x=>({name:x.name,label:x.label||"",secs:[]}))}]; }
  delete d.drawers; const u0=(d.units[0]||{}).name||FIRST_UNIT;
  (d.items||[]).forEach(it=>{ it.loc=normLoc(it.loc,u0); });
  (d.log||[]).forEach(e=>{ if(e.snap&&e.snap.loc) e.snap.loc=normLoc(e.snap.loc,u0); });
  (d.items||[]).forEach(it=>{ const [u,sp,se]=P(it.loc); if(!u) return;
    let U=d.units.find(x=>x.name===u); if(!U){ U={name:u,spots:[]}; d.units.push(U); } if(!sp) return;
    let S=U.spots.find(x=>x.name===sp); if(!S){ S={name:sp,label:"",secs:[]}; U.spots.push(S); }
    S.secs=S.secs||[]; if(se&&!S.secs.includes(se)){ S.secs.push(se); S.secs.sort(secSort); } });
  d.v=2; }
const units=()=>D.units||[];
const findSpot=(u,sp)=>((units().find(x=>x.name===u)||{}).spots||[]).find(x=>x.name===sp);
const spotPaths=()=>units().flatMap(U=>U.spots.map(S=>joinLoc(U.name,S.name)));
const rank=loc=>{ const [u,sp,se]=P(loc), ui=units().findIndex(x=>x.name===u), U=units()[ui]||{spots:[]}, si=U.spots.findIndex(x=>x.name===sp), S=U.spots[si]||{secs:[]}, ei=se?(S.secs||[]).indexOf(se):-1;
  return [ui<0?999:ui, si<0?999:si, se?(ei<0?999:ei+1):0]; };
const locSort=(a,b)=>{ const x=rank(a), y=rank(b); return x[0]-y[0]||x[1]-y[1]||x[2]-y[2]||natural(a,b); };
const isLow=it=>(it.low>0&&it.qty<=it.low)||it.qty<0;
const label=it=>`${it.pn?`<b>${esc(it.pn)}</b> `:""}${esc(it.desc)}`;
const plain=it=>(it.pn?it.pn+" ":"")+it.desc;
const fmtWhen=iso=>{ const d=new Date(iso); return `${d.getMonth()+1}/${d.getDate()}/${String(d.getFullYear()).slice(2)} ${d.toLocaleTimeString([],{hour:"numeric",minute:"2-digit"})}`; };
const dayOf=iso=>{ const d=new Date(iso); return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0"); };
const words=s=>String(s||"").toLowerCase().split(/\s+/).filter(Boolean);
const matches=(it,q)=>{ const hay=[it.pn,it.desc,it.cat,it.brand,it.loc,(findSpot(...P(it.loc))||{}).label].join(" ").toLowerCase(); return words(q).every(w=>hay.includes(w)); };
const KIND={out:"Signed out",ret:"Put back",recv:"Received",count:"Counted",add:"Added",remove:"Removed"};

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
function failed(e){
  if(e&&e.auth){ TOKEN=null; LS.del("f031token"); showLock("The crib list refused this device's key, probably because the key was changed. Enter the shop password again."); return; }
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
  try{ const {d,sha}=await pull(); D=d; SHA=sha; setSync(); renderAll(); pickFromLink();
    if(!D.items.length){ document.querySelector('nav button[data-tab="setup"]').click(); say($("sMsg"),"warn",adminOK?"First time here: add the tools under Items.":"No tools in the list yet. Unlock settings with the admin password to add them."); } }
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
commit=(op,msg)=>commitRaw(d=>{ migrate(d); const r=op(d); if(r!==false&&r!=="skip") migrate(d); return r; },msg);

// ---------- tabs ----------
document.querySelectorAll("nav button").forEach(b=>b.addEventListener("click",()=>{
  document.querySelectorAll("nav button").forEach(x=>x.classList.toggle("on",x===b));
  ["entry","records","setup"].forEach(t=>$("tab-"+t).hidden=t!==b.dataset.tab);
  renderAll(); window.scrollTo(0,0);
}));

// ---------- sign out ----------
function fillPlaces(sel,all){ const cur=sel.value;
  sel.innerHTML=`<option value="">${all}</option>`+units().map(U=>`<option value="${esc(U.name)}">${esc(U.name)} (all)</option>`+U.spots.map(S=>`<option value="${esc(joinLoc(U.name,S.name))}">&nbsp;&nbsp;${esc(S.name)}${S.label?" - "+esc(S.label):""}</option>`).join("")).join("");
  if([...sel.options].some(o=>o.value===cur)) sel.value=cur; }
// units, spots and sections fold open and shut; what's open stays open while the list refreshes
const openK=new Set(), seenK=new Set();
const itemBtn=it=>`<button type="button" class="it${isLow(it)?" low":""}" data-id="${esc(it.id)}"><span class="d">${label(it)}<span class="hint">${esc([it.cat,it.brand].filter(Boolean).join(" · "))}</span></span><span class="q">${it.qty}<small>on hand</small></span></button>`;
const byItem=(a,b)=>natural(a.cat||"",b.cat||"")||natural(a.desc,b.desc);
const counts=(all,L,q)=>`<span class="cnt">${all.length?`${q?L.length+" of ":""}${all.length} tool${all.length===1?"":"s"}`:"empty"}${all.filter(isLow).length?`<i>${all.filter(isLow).length} low</i>`:""}</span>`;
function fold(cls,key,head,cnt,body,q){ const open=q||openK.has(key); return `<details class="${cls}" data-k="${esc(key)}"${open?" open":""}><summary>${head}${cnt}</summary>${body}</details>`; }
function renderEntry(){ const q=$("oFind").value.trim(), U0=units();
  if(!U0.length){ $("oList").innerHTML=`<p class="hint">No storage set up yet. The admin adds it in Setup.</p>`; return; }
  if(U0.length===1&&!seenK.has("u:"+U0[0].name)){ seenK.add("u:"+U0[0].name); openK.add(U0[0].name); }   // only one unit: start it open
  const html=U0.map(U=>{ const uAll=D.items.filter(i=>P(i.loc)[0]===U.name), uL=q?uAll.filter(i=>matches(i,q)):uAll; if(q&&!uL.length) return "";
    const spots=U.spots.map(S=>{ const path=joinLoc(U.name,S.name), all=uAll.filter(i=>P(i.loc)[1]===S.name), L=q?all.filter(i=>matches(i,q)):all; if(q&&!L.length) return "";
      const loose=L.filter(i=>!P(i.loc)[2]).sort(byItem), secs=(S.secs||[]).filter(se=>L.some(i=>P(i.loc)[2]===se));
      const body=!all.length?`<p class="hint" style="margin:8px 12px">Not inventoried yet.</p>`
        :(loose.length?`<div class="its" style="padding:6px 10px 0">${loose.map(itemBtn).join("")}</div>`:"")
        +secs.map(se=>{ const R=L.filter(i=>P(i.loc)[2]===se).sort(byItem); return fold("sec",joinLoc(path,se),esc(se),`<span class="cnt">${R.length}</span>`,`<div class="its">${R.map(itemBtn).join("")}</div>`,q); }).join("");
      return fold("drw",path,`<span class="nm"><b>${esc(S.name)}</b>${S.label?`<span>${esc(S.label)}</span>`:""}</span>`,counts(all,L,q),body,q); }).join("");
    return fold("unit",U.name,`<span class="nm"><b>${esc(U.name)}</b><span>${U.spots.length} ${U.spots.length===1?"spot":"spots"}</span></span>`,counts(uAll,uL,q),spots||`<p class="hint" style="margin:8px 12px">Nothing set up in here yet.</p>`,q); }).join("");
  $("oList").innerHTML=html||`<p class="hint">Nothing matches "${esc(q)}". Try fewer words.</p>`;
  $("oList").querySelectorAll("details").forEach(d=>d.addEventListener("toggle",()=>{ if($("oFind").value.trim()) return; d.open?openK.add(d.dataset.k):openK.delete(d.dataset.k); }));
  $("oList").querySelectorAll("[data-id]").forEach(b=>b.addEventListener("click",()=>openItem(b.dataset.id))); }
$("oFind").addEventListener("input",renderEntry);

let curId=null;
function openItem(id){ const it=D.items.find(x=>x.id===id); if(!it) return; curId=id;
  $("oItem").innerHTML=`<div class="big">${label(it)}</div><div class="hint">${esc([it.loc,it.cat,it.brand].filter(Boolean).join(" · "))}</div>
    <div class="onhand${isLow(it)?" low":""}"><b>${it.qty}</b> on hand${it.low>0?` <span class="hint">(reorder at ${it.low})</span>`:""}</div>`;
  $("oQty").value="1"; $("oJob").value=""; if(!$("oSign").value) $("oSign").value=mySign(); say($("oDMsg"));
  $("oDlg").hidden=false; }
function closeItem(){ $("oDlg").hidden=true; curId=null; }
$("oCancel").addEventListener("click",closeItem);
$("oDlg").addEventListener("click",e=>{ if(e.target===$("oDlg")) closeItem(); });
$("oMinus").addEventListener("click",()=>{ $("oQty").value=Math.max(1,(Math.round(+$("oQty").value)||1)-1); });
$("oPlus").addEventListener("click",()=>{ $("oQty").value=(Math.round(+$("oQty").value)||0)+1; });
async function move(kind){ const it=D.items.find(x=>x.id===curId); if(!it) return closeItem();
  const n=Math.round(+$("oQty").value), sign=$("oSign").value.trim().toUpperCase(), job=$("oJob").value.trim();
  if(!(n>0)) return say($("oDMsg"),"bad","Enter how many.");
  if(!sign) return say($("oDMsg"),"bad","Enter your initials.");
  if(kind==="out"&&n>it.qty&&!confirm(`The count shows ${it.qty} on hand. Sign out ${n} anyway? The count will need checking.`)) return;
  if(!mySign()) LS.set("f031sign",sign);
  const id=it.id, now=new Date().toISOString();
  const ok=await commit(d=>{ const x=d.items.find(q=>q.id===id); if(!x) return false; x.qty+=kind==="out"?-n:n;
    d.log.push({id:uid(),item:id,kind,qty:n,by:sign,job,at:now,left:x.qty}); },`Crib ${kind==="out"?"sign out":"return"}: ${n} x ${plain(it)} ${sign}${job?" job "+job:""}`);
  if(ok!==true) return; closeItem(); const x=D.items.find(q=>q.id===id); if(!x) return;
  say($("oMsg"),isLow(x)?"warn":"good",`${kind==="out"?"Signed out":"Put back"} ${n} &times; ${label(x)}${job?` for job ${esc(job)}`:""}. <b>${x.qty} left.</b>${x.qty<0?" That's below zero, so the count needs checking.":x.low>0&&x.qty<=x.low?` At or below the reorder point (${x.low}): the reorder email goes out.`:""}`);
  window.scrollTo(0,0); }
$("oOut").addEventListener("click",()=>move("out"));
$("oRet").addEventListener("click",()=>{ const n=Math.round(+$("oQty").value)||0; if(n>0&&!confirm(`Put ${n} back in stock? This adds ${n} to the count. (Close just goes back without changing anything.)`)) return; move("ret"); });

// ---------- activity ----------
let rLimit=50;
function renderRecords(){ fillPlaces($("rDrawer"),"Everywhere");
  const lowL=D.items.filter(isLow).sort((a,b)=>locSort(a.loc,b.loc)), noPt=D.items.filter(i=>!(i.low>0)).length;
  $("rLow").innerHTML=(lowL.length?`<div class="tbl"><table class="log"><thead><tr><th>Part</th><th>Brand</th><th>Where</th><th>On hand</th><th>Reorder at</th></tr></thead><tbody>${lowL.map(it=>`<tr><td>${label(it)}</td><td>${esc(it.brand)}</td><td>${esc(it.loc)}</td><td class="mono${it.qty<0?" neg":""}">${it.qty}</td><td class="mono">${it.low||""}</td></tr>`).join("")}</tbody></table></div>`:`<p class="hint">Nothing is at or below its reorder point.</p>`)
    +(noPt?`<p class="hint">${noPt} of ${D.items.length} items have no reorder point yet, so they can't warn anyone. Set them in Setup.</p>`:"");
  const fr=$("pFrom").value, to=$("pTo").value, dr=$("rDrawer").value, q=$("rFind").value.trim().toLowerCase(), ranged=!!(fr||to);
  const byId=Object.fromEntries(D.items.map(i=>[i.id,i]));
  const L=D.log.filter(e=>{ const it=byId[e.item]||e.snap||{}, day=dayOf(e.at);
    if(fr&&day<fr||to&&day>to) return false; if(dr&&!under(it.loc,dr)) return false;
    if(q&&![e.by,e.job,it.pn,it.desc,it.loc,KIND[e.kind],e.dev,window.devLabel(SH,e.dev)].join(" ").toLowerCase().includes(q)) return false; return true; }).slice().reverse();
  const shown=ranged||q?L:L.slice(0,rLimit), n=L.length;
  $("rInfo").textContent=!D.log.length?"":`${n} entr${n===1?"y":"ies"}${ranged?` from ${fr?fmtDate(fr):"the first"} to ${to?fmtDate(to):"the latest"}`:""}, newest first.${shown.length<n?` Showing the newest ${shown.length}; pick dates to see a stretch.`:""}`;
  $("rBody").innerHTML=shown.length?shown.map(e=>{ const it=byId[e.item]||e.snap||{pn:"",desc:"(removed item)"};
    const what=e.kind==="count"?`Counted${e.was!=null?` (was ${e.was})`:""}`:KIND[e.kind]||e.kind;
    return `<tr><td class="mono">${fmtWhen(e.at)}</td><td>${esc(e.by)}${e.dev?`<span class="hint" style="display:block;margin:0">${esc(window.devLabel(SH,e.dev))}</span>`:""}</td><td>${what}</td><td class="mono">${e.qty}</td><td>${label(it)}${it.loc?`<span class="hint" style="display:block;margin:2px 0 0">${esc(it.loc)}</span>`:""}</td><td>${esc(e.job)}</td></tr>`; }).join(""):`<tr><td colspan="6" class="hint">${D.log.length?"Nothing matches.":"No activity yet."}</td></tr>`;
  $("rMore").innerHTML=shown.length<n?`<button type="button" class="btn alt small" id="rOlder">Show 50 older</button>`:"";
  if($("rOlder")) $("rOlder").onclick=()=>{ rLimit+=50; renderRecords(); }; }
["pFrom","pTo","rDrawer"].forEach(k=>$(k).addEventListener("change",renderRecords));
$("rFind").addEventListener("input",renderRecords);
$("pPrint").addEventListener("click",()=>{ const fr=$("pFrom").value, to=$("pTo").value;
  $("printArea").innerHTML=`<div class="sheet"><div class="ttl">Tool crib activity${$("rDrawer").value?" - "+esc($("rDrawer").value):""}</div><p>${fr||to?`${fr?fmtDate(fr):"First entry"} to ${to?fmtDate(to):"latest"}`:"All dates"}${$("rFind").value.trim()?` &middot; matching "${esc($("rFind").value.trim())}"`:""}</p><table class="plog"><thead><tr><th>When</th><th>Who</th><th>What</th><th>Qty</th><th>Part</th><th>Job</th></tr></thead><tbody>${$("rBody").innerHTML}</tbody></table></div>`;
  window.print(); });
$("xSave").addEventListener("click",()=>{ const blob=new Blob([JSON.stringify(D,null,1)],{type:"application/json"}), a=document.createElement("a");
  a.href=URL.createObjectURL(blob); a.download=`tool-crib_${today()}.json`; document.body.appendChild(a); a.click(); setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove();},1500);
  say($("xMsg"),"good",`Saved a backup of ${D.items.length} items and ${D.log.length} log entries.`); });

// ---------- setup ----------
let sId=null;   // item being edited; "" = a new one
function renderSetup(){ adminView(); $("sSign").value=mySign(); formNav($("formLine"),D.rev); if(!adminOK) return;
  const q=$("sFind").value.trim(), L=q?D.items.filter(it=>matches(it,q)).sort((a,b)=>locSort(a.loc,b.loc)||natural(a.desc,b.desc)).slice(0,40):[];
  $("sList").innerHTML=q?(L.length?L.map(it=>`<button type="button" class="it small${isLow(it)?" low":""}" data-sid="${esc(it.id)}"><span class="d">${label(it)}<span class="hint">${esc(it.loc)}${it.low>0?` · reorder at ${it.low}`:" · no reorder point"}</span></span><span class="q">${it.qty}</span></button>`).join(""):`<p class="hint">Nothing matches.</p>`)
    :`<p class="hint">${D.items.length} items in ${units().length} storage unit${units().length===1?"":"s"}. Type above to find one.</p>`;
  $("sList").querySelectorAll("[data-sid]").forEach(b=>b.addEventListener("click",()=>editItem(b.dataset.sid)));
  renderStorage();
  $("sCats").innerHTML=[...new Set(D.items.map(i=>i.cat).filter(Boolean))].sort(natural).map(l=>`<option value="${esc(l)}">`).join("");
  if(sId!==null){ const it=D.items.find(x=>x.id===sId); if(sId&&!it) return closeEdit(); $("sEditHead").innerHTML=it?`${label(it)} <span class="hint">&middot; ${it.qty} on hand</span>`:"New item"; }
}
$("sFind").addEventListener("input",renderSetup);
// renaming a unit, spot or section rewrites every tool's location (and the log's) that sits under it
function renamePath(d,from,to){ const fix=l=>under(l,from)?to+String(l).slice(from.length):l; d.items.forEach(it=>it.loc=fix(it.loc)); (d.log||[]).forEach(e=>{ if(e.snap&&e.snap.loc) e.snap.loc=fix(e.snap.loc); }); }
const nextName=list=>{ const last=list[list.length-1]||"", m=/^(.*?)(\d+)$/.exec(last), base=m?m[1]:(last?last+" ":"Drawer "); let k=m?+m[2]+1:1; while(list.includes(base+k)) k++; return base+k; };
function renderStorage(){ const used=p=>D.items.some(it=>under(it.loc,p));
  $("sStore").innerHTML=units().map((U,ui)=>`<div class="unitbox"><div class="item"><input data-un="${ui}" value="${esc(U.name)}" aria-label="Storage unit name" style="font-weight:bold">${used(U.name)?"":`<button type="button" class="btn danger small" data-udel="${ui}">Remove</button>`}</div>
    ${U.spots.map((S,si)=>`<div class="spotrow"><div class="item"><input data-sn="${ui}|${si}" value="${esc(S.name)}" aria-label="Spot name" style="max-width:120px"><input data-sl="${ui}|${si}" value="${esc(S.label||"")}" placeholder="Label on it" aria-label="Label for ${esc(S.name)}">${used(joinLoc(U.name,S.name))?"":`<button type="button" class="btn danger small" data-sdel="${ui}|${si}">Remove</button>`}</div>
      <div class="item secs"><span class="hint">Sections</span><input data-ss="${ui}|${si}" value="${esc((S.secs||[]).join(", "))}" placeholder="none, or e.g. Front, Middle, Back" aria-label="Sections in ${esc(S.name)}"></div></div>`).join("")}
    <div class="btns"><button type="button" class="btn alt small" data-sadd="${ui}">+ Add ${esc(nextName(U.spots.map(x=>x.name)))}</button></div></div>`).join("");
  const S=(op,msg)=>adminOK?commit(op,msg):(adminView(),false), ix=v=>v.split("|").map(Number);
  $("sStore").querySelectorAll("[data-un]").forEach(el=>el.addEventListener("change",()=>{ const old=units()[+el.dataset.un].name, v=el.value.trim().replace(/\s*\/\s*/g," "); if(!v||v===old){ el.value=old; return; }
    if(units().some(x=>x.name===v)){ el.value=old; return say($("sMsg"),"bad",`There's already a unit called ${esc(v)}.`); }
    S(d=>{ const U=d.units.find(x=>x.name===old); if(!U) return false; renamePath(d,old,v); U.name=v; },`Crib setup: rename ${old} to ${v}`); }));
  $("sStore").querySelectorAll("[data-sn]").forEach(el=>el.addEventListener("change",()=>{ const [ui,si]=ix(el.dataset.sn), U=units()[ui], old=U.spots[si].name, v=el.value.trim().replace(/\s*\/\s*/g," "); if(!v||v===old){ el.value=old; return; }
    if(U.spots.some(x=>x.name===v)){ el.value=old; return say($("sMsg"),"bad",`${esc(U.name)} already has a ${esc(v)}.`); }
    S(d=>{ const X=d.units.find(x=>x.name===U.name), Y=X&&X.spots.find(x=>x.name===old); if(!Y) return false; renamePath(d,joinLoc(U.name,old),joinLoc(U.name,v)); Y.name=v; },`Crib setup: rename ${U.name} ${old} to ${v}`); }));
  $("sStore").querySelectorAll("[data-sl]").forEach(el=>el.addEventListener("change",()=>{ const [ui,si]=ix(el.dataset.sl), U=units()[ui], sp=U.spots[si].name, v=el.value.trim();
    S(d=>{ const Y=(d.units.find(x=>x.name===U.name)||{spots:[]}).spots.find(x=>x.name===sp); if(!Y) return false; Y.label=v; },`Crib setup: ${U.name} ${sp} label`); }));
  $("sStore").querySelectorAll("[data-ss]").forEach(el=>el.addEventListener("change",()=>{ const [ui,si]=ix(el.dataset.ss), U=units()[ui], sp=U.spots[si].name, path=joinLoc(U.name,sp);
    const want=[...new Set(el.value.split(",").map(x=>x.trim().replace(/\s*\/\s*/g," ")).filter(Boolean))], inUse=[...new Set(D.items.filter(it=>under(it.loc,path)).map(it=>P(it.loc)[2]).filter(Boolean))], miss=inUse.filter(x=>!want.includes(x));
    if(miss.length){ el.value=U.spots[si].secs.join(", "); return say($("sMsg"),"bad",`${esc(miss.join(", "))} still ha${miss.length===1?"s":"ve"} tools in it. Move them first, or rename it by changing that tool's location.`); }
    S(d=>{ const Y=(d.units.find(x=>x.name===U.name)||{spots:[]}).spots.find(x=>x.name===sp); if(!Y) return false; Y.secs=want; },`Crib setup: ${U.name} ${sp} sections`); }));
  $("sStore").querySelectorAll("[data-sdel]").forEach(b=>b.addEventListener("click",()=>{ const [ui,si]=ix(b.dataset.sdel), U=units()[ui], sp=U.spots[si].name;
    S(d=>{ if(d.items.some(it=>under(it.loc,joinLoc(U.name,sp)))) return false; const X=d.units.find(x=>x.name===U.name); if(!X) return false; X.spots=X.spots.filter(x=>x.name!==sp); },`Crib setup: remove ${U.name} ${sp}`); }));
  $("sStore").querySelectorAll("[data-sadd]").forEach(b=>b.addEventListener("click",()=>{ const U=units()[+b.dataset.sadd];
    S(d=>{ const X=d.units.find(x=>x.name===U.name); if(!X) return false; X.spots.push({name:nextName(X.spots.map(x=>x.name)),label:"",secs:[]}); },`Crib setup: add a spot to ${U.name}`); }));
  $("sStore").querySelectorAll("[data-udel]").forEach(b=>b.addEventListener("click",()=>{ const n=units()[+b.dataset.udel].name; if(!confirm(`Remove ${n} and its empty spots?`)) return;
    S(d=>{ if(d.items.some(it=>under(it.loc,n))) return false; d.units=d.units.filter(x=>x.name!==n); },`Crib setup: remove ${n}`); }));
}
$("sUnitAdd").addEventListener("click",()=>{ if(!adminOK) return adminView(); const kind=$("sUnitKind").value;
  commit(d=>{ const names=d.units.map(x=>x.name); let k=1; while(names.includes(kind+" "+k)) k++; d.units.push({name:kind+" "+k,spots:[{name:kind==="Rack"?"Shelf 1":"Drawer 1",label:"",secs:[]}]}); },`Crib setup: add ${kind}`); });
// item location: three dropdowns so it can't be mistyped
function fillLoc(loc){ const [u,sp,se]=P(loc);
  $("s_u").innerHTML=units().map(U=>`<option>${esc(U.name)}</option>`).join(""); if(u&&units().some(x=>x.name===u)) $("s_u").value=u;
  fillSpot(sp,se); }
function fillSpot(sp,se){ const U=units().find(x=>x.name===$("s_u").value)||{spots:[]};
  $("s_sp").innerHTML=U.spots.map(S=>`<option>${esc(S.name)}</option>`).join(""); if(sp&&U.spots.some(x=>x.name===sp)) $("s_sp").value=sp; fillSec(se); }
function fillSec(se){ const S=findSpot($("s_u").value,$("s_sp").value)||{secs:[]};
  $("s_se").innerHTML=`<option value="">(no section)</option>`+(S.secs||[]).map(x=>`<option>${esc(x)}</option>`).join(""); $("s_se").value=se&&(S.secs||[]).includes(se)?se:""; $("s_se").disabled=!(S.secs||[]).length; }
$("s_u").addEventListener("change",()=>fillSpot());
$("s_sp").addEventListener("change",()=>fillSec());
const F=["pn","desc","cat","brand","unit"];
function editItem(id){ const it=id?D.items.find(x=>x.id===id):null; sId=it?it.id:"";
  F.forEach(k=>$("s_"+k).value=it?(it[k]||""):(k==="unit"?"each":""));
  fillLoc(it?it.loc:(D.items.length?D.items[D.items.length-1].loc:""));
  $("s_low").value=it&&it.low?it.low:""; $("sCnt").value=""; $("sRecv").value="";
  $("sStockRow").hidden=!it; $("sNewQtyRow").hidden=!!it; $("sDel").hidden=!it; $("sNewQty").value="";
  $("sEdit").hidden=false; say($("sEMsg")); renderSetup(); $("sEdit").scrollIntoView({behavior:"smooth",block:"start"}); }
function closeEdit(){ sId=null; $("sEdit").hidden=true; renderSetup(); }
$("sNew").addEventListener("click",()=>{ if(!adminOK) return adminView(); editItem(null); });
$("sClose").addEventListener("click",closeEdit);
$("sSave").addEventListener("click",async()=>{ if(!adminOK) return adminView();
  const v=Object.fromEntries(F.map(k=>[k,$("s_"+k).value.trim()])), low=Math.max(0,Math.round(+$("s_low").value||0));
  v.loc=joinLoc($("s_u").value,$("s_sp").value,$("s_se").value);
  if(!v.desc) return say($("sEMsg"),"bad","Enter a description.");
  if(!$("s_u").value||!$("s_sp").value) return say($("sEMsg"),"bad","Pick where it is. Add the storage unit or spot under Storage first if it's not there.");
  const sign=mySign()||"ADMIN", now=new Date().toISOString();
  if(sId){ const id=sId, cTxt=$("sCnt").value.trim(), rTxt=$("sRecv").value.trim(), cnt=Math.round(+cTxt), rcv=Math.round(+rTxt);
    if(cTxt&&!(cnt>=0)) return say($("sEMsg"),"bad","The shelf count has to be 0 or more.");
    if(rTxt&&!(rcv>0)) return say($("sEMsg"),"bad","Received has to be 1 or more.");
    const done=[];
    const ok=await commit(d=>{ const x=d.items.find(q=>q.id===id); if(!x) return false; done.length=0; Object.assign(x,v,{low});
      if(cTxt){ d.log.push({id:uid(),item:id,kind:"count",qty:cnt,was:x.qty,by:sign,at:now}); x.qty=cnt; done.push(`count set to ${cnt}`); }
      if(rTxt){ x.qty+=rcv; d.log.push({id:uid(),item:id,kind:"recv",qty:rcv,by:sign,at:now,left:x.qty}); done.push(`${rcv} received`); } },`Crib setup: ${v.pn||v.desc}${cTxt?" count "+cnt:""}${rTxt?" received "+rcv:""}`);
    if(ok===true){ $("sCnt").value=""; $("sRecv").value=""; const x=D.items.find(q=>q.id===id); say($("sEMsg"),"good",`Saved${done.length?": "+done.join(", "):""}. ${x?x.qty:""} on hand now.`); } return; }
  const q0=Math.round(+$("sNewQty").value); if(!(q0>=0)||$("sNewQty").value.trim()==="") return say($("sEMsg"),"bad","Enter how many are on the shelf now.");
  const id=uid(); if(await commit(d=>{ d.items.push(Object.assign({id,qty:q0,low,at:now},v)); d.log.push({id:uid(),item:id,kind:"add",qty:q0,by:sign,at:now}); },`Crib add: ${v.pn||v.desc}`)){ sId=id; editItem(id); say($("sEMsg"),"good","Added."); } });
$("sDel").addEventListener("click",async()=>{ const it=D.items.find(x=>x.id===sId); if(!it) return;
  if(!confirm(`Remove ${plain(it)} from the list? Its past activity stays in the log.`)) return;
  const id=it.id, snap={pn:it.pn,desc:it.desc,loc:it.loc}, sign=mySign()||"ADMIN", now=new Date().toISOString();
  if(await commit(d=>{ const x=d.items.find(q=>q.id===id); if(!x) return false; d.items=d.items.filter(q=>q.id!==id); d.log.forEach(e=>{ if(e.item===id) e.snap=snap; }); d.log.push({id:uid(),item:id,kind:"remove",qty:x.qty,by:sign,at:now,snap}); d.deleted.push(id); },`Crib remove: ${plain(it)}`)){ closeEdit(); say($("sMsg"),"good","Removed."); } });

// paste from the inventory spreadsheet: Part #, Description, Qty, Check, Location, Category, Brand, Unit, (Reorder point)
function parseBulk(txt){ const rows=[], bad=[];
  txt.split(/\r?\n/).forEach((line,i)=>{ if(!line.trim()) return; const c=line.split("\t").map(s=>s.trim());
    if(i===0&&/part/i.test(c[0]||"")&&/desc/i.test(c[1]||"")) return;   // the header row
    const pn=(c[0]||"").replace(/^'/,""), desc=c[1]||"", qty=Math.round(+String(c[2]||"").replace(/,/g,""));
    if(!desc||c.length<5||!(qty>=0)||!String(c[4]||"").trim()) return bad.push(i+1);
    rows.push({pn,desc,qty,check:c[3]||"",loc:normLoc(c[4]||"",(units()[0]||{}).name||FIRST_UNIT),cat:c[5]||"",brand:c[6]||"",unit:c[7]||"each",low:Math.max(0,Math.round(+(c[8]||0))||0)}); });
  return {rows,bad}; }
const keyOf=r=>[r.pn,r.desc,r.loc].map(s=>String(s||"").toLowerCase().replace(/\s+/g," ")).join("|");
$("sBulkGo").addEventListener("click",async()=>{ if(!adminOK) return adminView();
  const {rows,bad}=parseBulk($("sBulk").value);
  if(!rows.length) return say($("sBulkMsg"),"bad",bad.length?`None of those lines could be read (line${bad.length===1?"":"s"} ${bad.slice(0,8).join(", ")}). Copy the rows straight from the spreadsheet so the columns stay apart.`:"Paste the rows first.");
  const have=new Set(D.items.map(keyOf)), add=rows.filter(r=>!have.has(keyOf(r))), skip=rows.length-add.length, chk=add.filter(r=>r.check).length;
  if(!add.length) return say($("sBulkMsg"),"warn",`All ${rows.length} are already in the list.`);
  if(!confirm(`Add ${add.length} item${add.length===1?"":"s"}${skip?` (${skip} already in the list ${skip===1?"is":"are"} skipped)`:""}?${chk?`\n\n${chk} still ha${chk===1?"s":"ve"} a note in the Check column.`:""}`)) return;
  const sign=mySign()||"ADMIN", now=new Date().toISOString();
  const ok=await commit(d=>{ const h=new Set(d.items.map(keyOf)); add.forEach(r=>{ if(h.has(keyOf(r))) return; h.add(keyOf(r)); const id=uid();
    d.items.push({id,pn:r.pn,desc:r.desc,qty:r.qty,loc:r.loc,cat:r.cat,brand:r.brand,unit:r.unit,low:r.low,at:now}); d.log.push({id:uid(),item:id,kind:"add",qty:r.qty,by:sign,at:now}); }); },`Crib: add ${add.length} items`);
  if(ok!==true) return; $("sBulk").value="";
  say($("sBulkMsg"),"good",`Added ${add.length}.${skip?` ${skip} ${skip===1?"was":"were"} already in the list.`:""}${bad.length?` Line${bad.length===1?"":"s"} ${bad.slice(0,8).join(", ")} couldn't be read.`:""}${chk?` ${chk} had a Check note: look those over.`:""}`); });
$("sSign").addEventListener("change",()=>{ LS.set("f031sign",$("sSign").value.trim().toUpperCase()); $("oSign").value=mySign(); });

// ---------- QR codes: one per drawer or shelf, and one per unit; ?d= opens the page there ----------
function qrSvg(text){ const B=brand(); return window.shopQr(text,B.logo,'',B.qrShape); }
const pageUrl=()=>location.href.split(/[?#]/)[0];
$("sQr").addEventListener("click",()=>{ if(!adminOK) return;
  if(location.protocol==="file:") return say($("sMsg"),"bad","Open this page from its web address first; the codes point at whatever address this page has.");
  const which=$("sQrWhich").value, L=[];
  units().forEach(U=>{ if(which&&which!==U.name) return; L.push({path:U.name,name:U.name,sub:"Whole unit"}); U.spots.forEach(S=>L.push({path:joinLoc(U.name,S.name),name:`${U.name} · ${S.name}`,sub:S.label})); });
  if(!L.length) return say($("sMsg"),"bad","Set up some storage first.");
  $("printArea").innerHTML=`<div class="qrs">${L.map(x=>`<div class="qc">${qrSvg(pageUrl()+"?d="+encodeURIComponent(x.path))}<div class="qn">${esc(x.name)}</div><div class="qt">${x.sub?esc(x.sub)+"<br>":""}Scan to sign out tools</div></div>`).join("")}</div>`;
  window.print(); });
function pickFromLink(){ const d=new URLSearchParams(location.search).get("d"); if(!d) return; const [u,sp]=P(normLoc(d,(units()[0]||{}).name||FIRST_UNIT));
  if(!units().some(x=>x.name===u)) return; openK.clear(); openK.add(u); seenK.add("u:"+u); if(sp) openK.add(joinLoc(u,sp)); renderEntry();
  const el=[...$("oList").querySelectorAll("details")].find(x=>x.dataset.k===joinLoc(u,sp)); if(el) el.scrollIntoView({block:"start"}); }

// ---------- company name and logo come from Shop settings ----------
const brand=()=>window.shopBrand(SH,{});
function showBrand(){ const B=brand(), co=B.company, lg=B.logo;
  [["coBrand","coLogo","coName"],["lkBrand","lkLogo","lkCo"]].forEach(([b,i,n])=>{ $(n).textContent=co; $(n).hidden=!co; $(i).hidden=!lg; if(lg) $(i).src=lg; else $(i).removeAttribute("src"); $(b).hidden=!co&&!lg; });
  if(TOKEN&&(co||lg)) LS.set("f031brand",JSON.stringify({company:co,logo:lg})); }

window.formDirty=()=>!!((!$("oDlg").hidden&&$("oJob").value.trim())||$("sBulk").value.trim());
function renderAll(){ migrate(D); showBrand(); renderEntry(); renderRecords(); renderSetup();
  const w=$("sQrWhich").value; $("sQrWhich").innerHTML=`<option value="">All units</option>`+units().map(U=>`<option>${esc(U.name)}</option>`).join(""); if(units().some(U=>U.name===w)) $("sQrWhich").value=w; }

const hidePw=()=>document.querySelectorAll(".pwwrap").forEach(w=>{ const i=w.querySelector("input"), b=w.querySelector("button"); i.type="password"; b.textContent="Show"; b.setAttribute("aria-label","Show password"); });
// ---------- start ----------
document.querySelectorAll('input[type="password"]').forEach(inp=>{ const w=document.createElement("span"); w.className="pwwrap";
  inp.parentNode.insertBefore(w,inp); w.appendChild(inp); const b=document.createElement("button"); b.type="button"; b.className="pwbtn"; b.textContent="Show"; b.setAttribute("aria-label","Show password");
  b.addEventListener("click",()=>{ const show=inp.type==="password"; inp.type=show?"text":"password"; b.textContent=show?"Hide":"Show"; b.setAttribute("aria-label",(show?"Hide":"Show")+" password"); inp.focus(); });
  w.appendChild(b); });

document.addEventListener("visibilitychange",()=>{ if(document.visibilityState==="visible"&&$("oDlg").hidden) refresh(true); });
if(!CFG||!CFG.lock) { document.body.innerHTML='<div class="lock"><h2>Not set up yet</h2><p class="hint">config.js is missing. Use the same config.js as the F-031 log: put a copy next to this page.</p></div>'; }
else { adminOK=!CFG.admin||LS.get("f031admin")===CFG.admin.hash; TOKEN=LS.get("f031token"); if(TOKEN) open_(); else showLock(); }
