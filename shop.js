"use strict";
// Shop settings - company name, logo, QR logo shape, shared by every log page. Same lock, key and admin password as the F-031 log (shared config.js).
// Its own file in the private data repo; it reads the F-031 log (never writes it) only for the company name/logo.

const APP="Shop settings";
const $=id=>document.getElementById(id);
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const uid=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,8);
const today=()=>{const d=new Date();return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0")};
const dayOf=iso=>{ const d=new Date(iso); return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0"); };
const fmtDate=s=>{const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(s||"");return m?`${+m[2]}/${+m[3]}/${m[1]}`:esc(s)};
const shortDate=s=>{const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(s||"");return m?`${+m[2]}/${+m[3]}/${m[1].slice(2)}`:esc(s)};
const say=(el,cls,txt)=>{el.innerHTML=txt?`<div class="msg ${cls}">${txt}</div>`:"";};
const LS={get:k=>{try{return localStorage.getItem(k)}catch(e){return null}},set:(k,v)=>{try{localStorage.setItem(k,v)}catch(e){}},del:k=>{try{localStorage.removeItem(k)}catch(e){}}};
const CFG=window.F031_CONFIG||null;
const ICC_PATH=window.SHOP_SETTINGS_PATH||"shop-settings.json";

function blank(){ return {app:APP,v:1,company:"",logo:"",qrShape:"square"}; }
let I=blank(), SHA=null, F=null, S=null, TOKEN=null, adminOK=false;
const mySign=()=>LS.get("f031sign")||"";

// ---------- GitHub ----------
const b64e=s=>{ const b=new TextEncoder().encode(s); let t=""; for(let i=0;i<b.length;i+=0x8000) t+=String.fromCharCode.apply(null,b.subarray(i,i+0x8000)); return btoa(t); };
const b64d=s=>new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\s/g,"")),c=>c.charCodeAt(0)));
const enc=p=>encodeURIComponent(p).replace(/%2F/g,"/");
const api=(path,opt={})=>fetch(`https://api.github.com/repos/${CFG.owner}/${CFG.repo}/${path}`,{...opt,headers:{"Authorization":"Bearer "+TOKEN,"Accept":"application/vnd.github+json","X-GitHub-Api-Version":"2022-11-28",...(opt.headers||{})}});
// Files over 1 MB: GitHub's normal read returns no content for them, so read through the "object" form
// (gives the sha and, for small files, the content) and fetch big ones as a raw blob (good to 100 MB).
const OBJ={"Accept":"application/vnd.github.object"};
async function jText(j){ if(j.encoding!=="none") return b64d(j.content||"");
  const b=await api(`git/blobs/${j.sha}`,{cache:"no-store",headers:{"Accept":"application/vnd.github.raw+json"}});
  if(b.status===401||b.status===403) throw Object.assign(new Error("auth"),{auth:true});
  if(!b.ok) throw new Error("GitHub answered "+b.status); return await b.text(); }
async function pullFile(path){
  const r=await api(`contents/${enc(path)}?ref=${encodeURIComponent(CFG.branch||"main")}&t=${Date.now()}`,{cache:"no-store",headers:OBJ});
  if(r.status===404) return {d:null,sha:null};
  if(r.status===401||r.status===403) throw Object.assign(new Error("auth"),{auth:true});
  if(!r.ok) throw new Error("GitHub answered "+r.status);
  const j=await r.json(); try{ return {d:JSON.parse(await jText(j)),sha:j.sha}; }catch(e){ throw new Error("A log file on GitHub isn't readable."); }
}
async function pull(){ const [a,b]=await Promise.all([pullFile(ICC_PATH),pullFile(CFG.path)]); S=a.d;
  const d=Object.assign(blank(),a.d||{}); return {d,sha:a.sha,f:b.d}; }
async function push(d,sha,msg){
  const body={message:msg,content:b64e(JSON.stringify(d,null,1)),branch:CFG.branch||"main"}; if(sha) body.sha=sha;
  const r=await api(`contents/${enc(ICC_PATH)}`,{method:"PUT",body:JSON.stringify(body),headers:{"Content-Type":"application/json"}});
  if(r.status===409||r.status===422) return null;
  if(r.status===401||r.status===403) throw Object.assign(new Error("auth"),{auth:true});
  if(!r.ok) throw new Error("GitHub answered "+r.status);
  return (await r.json()).content.sha;
}
let busy=false;
// saves line up one after another, so a change made while another is still saving is never lost
let saveChain=Promise.resolve();
function commit(op,msg){ const p=saveChain.then(()=>commitNow(op,msg)); saveChain=p.catch(()=>{}); return p; }
async function commitNow(op,msg){
  busy=true; document.body.classList.add("busy"); setSync("Saving...");
  try{
    for(let tries=0;tries<4;tries++){
      let d,sha; if(tries){ const p=await pull(); d=p.d; sha=p.sha; F=p.f||F; } else { d=JSON.parse(JSON.stringify(I)); sha=SHA; }
      const snap=window.devBefore?window.devBefore(d):null; if(op(d)===false) return "skip"; if(snap) window.devStamp(snap,d);
      const ns=await push(d,sha,msg);
      if(ns){ I=d; SHA=ns; setSync(); renderAll(); return true; }
    }
    throw new Error("The log kept changing while saving. Try again.");
  }catch(e){ failed(e); return false; }
  finally{ busy=false; document.body.classList.remove("busy"); }
}
async function refresh(quiet){
  if(busy||!TOKEN) return; try{ const p=await pull(); I=p.d; SHA=p.sha; F=p.f; renderAll(); setSync(); }
  catch(e){ if(!quiet) failed(e); else setSync("Couldn't reach the log. Check the Wi-Fi."); }
}
function failed(e){
  if(e&&e.auth){ TOKEN=null; LS.del("f031token"); showLock("The log refused this device's key, probably because the key was changed. Enter the shop password again."); return; }
  setSync(`<span style="color:var(--bad)">Not saved: ${esc(e&&e.message||e)}. Nothing was lost on this screen; try again.</span>`);
}
function setSync(t){ $("syncLine").innerHTML=t||`Online log &middot; up to date ${new Date().toLocaleTimeString([], {hour:"numeric",minute:"2-digit"})} &middot; <a href="#" id="syncNow">refresh</a>`;
  const a=$("syncNow"); if(a) a.onclick=ev=>{ev.preventDefault();refresh(false);}; }

// ---------- unlock / admin ----------
async function unlockToken(pw){ const L=CFG.lock, u=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
  const base=await crypto.subtle.importKey("raw",new TextEncoder().encode(pw),"PBKDF2",false,["deriveKey"]);
  const key=await crypto.subtle.deriveKey({name:"PBKDF2",salt:u(L.salt),iterations:L.iter,hash:"SHA-256"},base,{name:"AES-GCM",length:256},false,["decrypt"]);
  return new TextDecoder().decode(await crypto.subtle.decrypt({name:"AES-GCM",iv:u(L.iv)},key,u(L.ct))); }
async function adminHash(pw){ const A=CFG.admin, u=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
  const base=await crypto.subtle.importKey("raw",new TextEncoder().encode(pw),"PBKDF2",false,["deriveBits"]);
  const bits=new Uint8Array(await crypto.subtle.deriveBits({name:"PBKDF2",salt:u(A.salt),iterations:A.iter,hash:"SHA-256"},base,256));
  return btoa(String.fromCharCode(...bits)); }
function adminView(){ $("sAdminLock").hidden=adminOK; $("sAdmin").hidden=!adminOK; }
function showBrand(src){ const co=((src&&src.company)||"").trim(), lg=(src&&src.logo)||"";
  [["coBrand","coLogo","coName"],["lkBrand","lkLogo","lkCo"]].forEach(([b,i,n])=>{ $(n).textContent=co; $(n).hidden=!co; $(i).hidden=!lg; if(lg) $(i).src=lg; else $(i).removeAttribute("src"); $(b).hidden=!co&&!lg; }); }
function showLock(msg){ try{ showBrand(JSON.parse(LS.get("f031brand")||"null")); }catch(e){}
  $("app").hidden=true; $("lockScreen").hidden=false; say($("lkMsg"),msg?"warn":"",msg||""); setTimeout(()=>$("lkPw").focus(),50); }
async function open_(){ $("lockScreen").hidden=true; $("app").hidden=false; setSync("Loading...");
  try{ const p=await pull(); I=p.d; SHA=p.sha; F=p.f; setSync(); renderAll(); }catch(e){ failed(e); } }
$("lkGo").addEventListener("click",async()=>{ const pw=$("lkPw").value; if(!pw) return;
  try{ TOKEN=await unlockToken(pw); }catch(e){ return say($("lkMsg"),"bad","That isn't the shop password."); }
  if($("lkRemember").checked) LS.set("f031token",TOKEN); $("lkPw").value=""; hidePw(); open_(); });
$("lkPw").addEventListener("keydown",e=>{ if(e.key==="Enter") $("lkGo").click(); });
$("sAdGo").addEventListener("click",async()=>{ const pw=$("sAdPw").value; if(!pw) return;
  const h=await adminHash(pw); if(h!==CFG.admin.hash) return say($("sAdMsg"),"bad","That isn't the admin password.");
  adminOK=true; $("sAdPw").value=""; hidePw(); say($("sAdMsg")); if($("sAdKeep").checked) LS.set("f031admin",h); adminView(); renderSetup(); });
$("sAdPw").addEventListener("keydown",e=>{ if(e.key==="Enter") $("sAdGo").click(); });
$("sAdLock").addEventListener("click",()=>{ adminOK=false; LS.del("f031admin"); renderAll(); });

// ---------- settings ----------
let migrated=false;
function fromF031(){ return {company:(F&&F.company)||"",logo:(F&&F.logo)||""}; }
function renderAll(){ const B=window.shopBrand(S||I,F); showBrand(B); LS.set("f031brand",JSON.stringify({company:B.company,logo:B.logo}));
  formNav($("formLine"),"-"); const rev=document.querySelector("#formLine .formrev"); if(rev) rev.remove();
  adminView(); if(!adminOK) return;
  // no settings file yet: show what F-031 has, and save it as the shop settings with the first change
  migrated=!SHA&&!!(fromF031().company||fromF031().logo)&&!I.company&&!I.logo;
  if(migrated) Object.assign(I,fromF031());
  $("sMig").innerHTML=migrated?`<div class="msg warn">These came from the F-031 Setup. Change anything here (or tap <a href="#" id="sMigSave">save as shop settings</a>) and they become the shop-wide settings.</div>`:"";
  const ms=$("sMigSave"); if(ms) ms.onclick=ev=>{ ev.preventDefault(); save({}, "Shop settings: start from F-031"); };
  $("sCo").value=I.company||""; renderDevs();
  $("sLogoClear").hidden=!I.logo; $("sLogoPrev").innerHTML=I.logo?`<img src="${I.logo}" alt="Current logo"><span class="hint">Current logo</span>`:`<span class="hint">No logo yet. PNG with a transparent background looks best.</span>`;
  $("sShape").innerHTML=[["square","Rounded square"],["circle","Circle"]].map(([k,t])=>`<button type="button" class="chip${(I.qrShape||"square")===k?" on":""}" data-sh="${k}">${t}</button>`).join("");
  $("sShape").querySelectorAll("[data-sh]").forEach(b=>b.addEventListener("click",()=>save({qrShape:b.dataset.sh},`Shop settings: QR logo ${b.dataset.sh}`)));
  const base=location.href.split(/[?#]/)[0].replace(/shop\.html$/,"");
  $("sQrPrev").innerHTML=I.logo?window.shopQr(base+"index.html?m=preview",I.logo,"",I.qrShape)+`<span class="hint">Preview. Scan it with your phone to check.</span>`:`<span class="hint">Add a logo to see the QR preview.</span>`; }
function renderDevs(){ const D=I.devices||{}, me=window.shopDevice(), codes=Object.keys(D).sort();
  $("sDevMe").textContent=me+(D[me]?` (${D[me]})`:"");
  $("sDevs").innerHTML=codes.length?codes.map(c=>`<div class="devrow"><b>${esc(c)}</b><span>${esc(D[c])}${c===me?' <span class="hint">(this device)</span>':""}</span><button type="button" class="btn alt small" data-devdel="${esc(c)}">Remove</button></div>`).join("")
    :`<p class="hint">No devices named yet. Read the code off the top of a form on each phone or computer and name it below.</p>`;
  $("sDevs").querySelectorAll("[data-devdel]").forEach(b=>b.onclick=()=>{ const c=b.dataset.devdel; if(!confirm(`Remove the name for ${c}? Its entries will show the code only.`)) return;
    save({devices:Object.fromEntries(Object.entries(I.devices||{}).filter(([k])=>k!==c))},`Shop settings: device ${c} unnamed`); });
  if(!$("sDevCode").value) $("sDevCode").placeholder=me; }
$("sDevAdd").addEventListener("click",()=>{ const c=$("sDevCode").value.trim().toUpperCase(), n=$("sDevName").value.trim();
  if(!/^[A-Z0-9]{4,8}$/.test(c)) return say($("sMsg"),"bad","Enter the device code as shown at the top of a form, like K7Q2.");
  if(!n) return say($("sMsg"),"bad","Enter a name for that device, like Mike's phone or Shop PC.");
  save({devices:Object.assign({},I.devices||{},{[c]:n})},`Shop settings: device ${c} named`).then(ok=>{ if(ok===true){ $("sDevCode").value=""; $("sDevName").value=""; say($("sMsg"),"good",`Saved: ${esc(c)} is ${esc(n)}.`); } }); });
function save(patch,msg){ if(!adminOK) return; const carry=migrated?fromF031():{};
  return commit(d=>{ Object.assign(d,carry,patch); },msg); }
$("sCo").addEventListener("change",()=>save({company:$("sCo").value.trim()},"Shop settings: company name"));
$("sLogoClear").addEventListener("click",()=>{ migrated=false; save({logo:""},"Shop settings: remove logo"); });
$("sLogoFile").addEventListener("change",e=>{ const f=e.target.files&&e.target.files[0]; e.target.value=""; if(!f||!adminOK) return;
  const rd=new FileReader(); rd.onload=()=>{ const im=new Image();
    im.onload=()=>{ const sc=Math.min(1,320/(im.naturalHeight||320),640/(im.naturalWidth||640)), cw=Math.max(1,Math.round((im.naturalWidth||640)*sc)), ch=Math.max(1,Math.round((im.naturalHeight||320)*sc));
      const c=document.createElement("canvas"); c.width=cw; c.height=ch; c.getContext("2d").drawImage(im,0,0,cw,ch); let u; try{ u=c.toDataURL("image/png"); }catch(err){ u=rd.result; } save({logo:u},"Shop settings: logo"); };
    im.onerror=()=>say($("sMsg"),"bad","That file couldn't be read as an image. Try a PNG or JPG."); im.src=rd.result; }; rd.readAsDataURL(f); });
$("sCalcSet").addEventListener("change",async e=>{ const f=e.target.files&&e.target.files[0]; e.target.value=""; if(!f||!adminOK) return;
  let d; try{ d=JSON.parse(await f.text()); }catch(err){ d=null; }
  if(!d||!("company" in d||"logo" in d)) return say($("sMsg"),"bad","That isn't a settings file with a company name or logo. In the calculator or Part Checker, save the settings file, then pick that file here.");
  const p={}; if(d.company) p.company=String(d.company); if(d.logo&&/^data:image\//.test(d.logo)) p.logo=d.logo;
  if(!Object.keys(p).length) return say($("sMsg"),"bad","That settings file has no company name or logo filled in.");
  save(p,"Shop settings: company from settings file"); say($("sMsg"),"good",`Copied the ${[p.company&&"company name",p.logo&&"logo"].filter(Boolean).join(" and ")}.`); });
function renderSetup(){ renderAll(); }
// ---------- start ----------
const hidePw=()=>document.querySelectorAll(".pwwrap").forEach(w=>{ const i=w.querySelector("input"), b=w.querySelector("button"); i.type="password"; b.textContent="Show"; b.setAttribute("aria-label","Show password"); });
document.querySelectorAll('input[type="password"]').forEach(inp=>{ const w=document.createElement("span"); w.className="pwwrap";
  inp.parentNode.insertBefore(w,inp); w.appendChild(inp); const b=document.createElement("button"); b.type="button"; b.className="pwbtn"; b.textContent="Show"; b.setAttribute("aria-label","Show password");
  b.addEventListener("click",()=>{ const show=inp.type==="password"; inp.type=show?"text":"password"; b.textContent=show?"Hide":"Show"; b.setAttribute("aria-label",(show?"Hide":"Show")+" password"); inp.focus(); });
  w.appendChild(b); });
document.addEventListener("visibilitychange",()=>{ if(document.visibilityState==="visible") refresh(true); });
if(!CFG||!CFG.lock){ document.body.innerHTML='<div class="lock"><h2>Not set up yet</h2><p class="hint">config.js is missing. It is the same config.js the F-031 log uses; put this page next to it.</p></div>'; }
else { adminOK=!CFG.admin||LS.get("f031admin")===CFG.admin.hash; TOKEN=LS.get("f031token"); if(TOKEN) open_(); else showLock(); }
