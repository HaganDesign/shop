// The shop's online forms, for the switcher under each page title.
// To add a department form: upload its page files, then add one line here.
//   id    = form number, name = short description, page = the html file
window.SHOP_FORMS=[
  {id:"F-030", name:"ICC Orbit Sheet",      page:"icc.html"},
  {id:"F-031", name:"EDM Filter / Maint.",  page:"index.html"},
  {id:"F-034", name:"Wire EDM Maint.",      page:"wire.html"},
  {id:"F-035", name:"Makino Daily Maint.",  page:"makino.html"},
  {id:"F-036", name:"CNC Mills Daily",      page:"mills.html"},
  {id:"F-037", name:"CMM Daily Maint.",     page:"cmm.html"},
  {id:"",      name:"Tool crib sign-out",   page:"crib.html"},
  {id:"",      name:"Shop supplies",        page:"supplies.html"},
  {id:"",      name:"Shop settings",        page:"shop.html"}
];
// Shop-wide settings (company name, logo, QR logo shape) live in this file in the data repo.
window.SHOP_SETTINGS_PATH="shop-settings.json";
// Company name/logo/QR shape for display: the Shop settings file if it has them, else the older ones saved in F-031.
window.shopBrand=function(S,legacy){ S=S||{}; legacy=legacy||{};
  var useS=!!((S.company||"").trim()||S.logo);
  return {company:((useS?S.company:legacy.company)||"").trim(), logo:(useS?S.logo:legacy.logo)||"", qrShape:S.qrShape==="circle"?"circle":"square"}; };

// Draws the switcher into el. rev = this form's revision. links = extra address bits per page, e.g. {"index.html":"?m=abc"}.
// window.formDirty(), if a page defines it, says whether something typed would be lost by leaving.
window.formNav=function(el,rev,links){
  var here=(location.pathname.split("/").pop()||"index.html"), F=window.SHOP_FORMS||[], esc=function(s){return String(s).replace(/[&<>"]/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c];});};
  var cur=F.filter(function(f){return f.page===here;})[0];
  el.innerHTML='<select class="formnav" aria-label="Switch to another form">'+F.map(function(f,i){   // a divider between the F-0xx forms and the shop tools below them
    var line=(!f.id&&i>0&&F[i-1].id)?'<option disabled>\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500</option>':'';
    return line+'<option value="'+esc(f.page)+'"'+(f===cur?" selected":"")+'>'+esc(f.id?f.id+"  "+f.name:f.name)+'</option>';}).join("")+'</select><span class="formrev">Rev '+esc(rev||"-")+'</span><span class="formrev" title="This phone or computer\'s code. Admin names it in Shop settings.">Device '+esc(window.shopDevice?window.shopDevice():"")+'</span>';
  var s=el.querySelector("select");
  s.onchange=function(){ var p=s.value; if(p===here) return;
    if(window.formDirty&&window.formDirty()&&!confirm("Something typed here isn't saved yet. Leave this form anyway?")){ s.value=here; return; }
    location.href=p+((links&&links[p])||""); };
};

// Paid holidays. Daily checklists (CMM, mills) print the holiday name on these days instead of
// counting them as missed. Weekend holidays: when the shop votes on the day off, add that date
// to SHOP_HOLIDAY_EXTRA (yyyy-mm-dd) so it shows as the holiday too.
window.SHOP_HOLIDAY_EXTRA=[
  // "2027-07-05",   example: July 4th 2027 falls on a Sunday, observed Monday
];
window.shopHoliday=function(ds){ // ds = "yyyy-mm-dd"; returns the holiday name or ""
  var p=ds.split("-"), y=+p[0], m=+p[1], d=+p[2], dt=new Date(y,m-1,d), wd=dt.getDay();
  function nth(mo,wday,n){ var x=new Date(y,mo-1,1); x.setDate(1+((wday-x.getDay()+7)%7)+7*(n-1)); return x.getDate(); }
  function last(mo,wday){ var x=new Date(y,mo,0); x.setDate(x.getDate()-((x.getDay()-wday+7)%7)); return x.getDate(); }
  var tg=nth(11,4,4);
  var L=[[1,1,"New Year's Day"],[5,last(5,1),"Memorial Day"],[7,4,"July 4th"],[9,nth(9,1,1),"Labor Day"],[11,tg,"Thanksgiving Day"],[11,tg+1,"Friday after Thanksgiving"],[12,24,"Christmas Eve"],[12,25,"Christmas Day"],[12,31,"New Year's Eve"]];
  for(var i=0;i<L.length;i++) if(L[i][0]===m&&L[i][1]===d) return L[i][2];
  if((window.SHOP_HOLIDAY_EXTRA||[]).indexOf(ds)>=0) return "Holiday (observed)";
  return "";
};

// QR code as an SVG. With a logo, it uses the highest error correction (about 30% of the code can be
// covered and still scan) and puts the logo in a white box in the middle, sized well under that limit.
window.shopQr=function(text,logo,style,shape){
  var q=new QRCode(-1,logo?2:0); q.addData(text); q.make();       // 2 = level H, 0 = level M
  var n=q.getModuleCount(), b=4, W=n+2*b, p="", r, c;
  for(r=0;r<n;r++) for(c=0;c<n;c++) if(q.isDark(r,c)) p+="M"+(c+b)+" "+(r+b)+"h1v1h-1z";
  var logoSvg="";
  if(logo){ var box=Math.round(n*0.26), x=(W-box)/2, pad=1, cx=W/2;
    if(shape==="circle"){   // round logos: a white circle just outside the logo, and the logo clipped to a circle
      var id="qc"+Math.random().toString(36).slice(2,8);
      logoSvg='<circle cx="'+cx+'" cy="'+cx+'" r="'+(box/2+0.6)+'" fill="#fff"/>'+
              '<clipPath id="'+id+'"><circle cx="'+cx+'" cy="'+cx+'" r="'+(box/2)+'"/></clipPath>'+
              '<image href="'+logo+'" x="'+x+'" y="'+x+'" width="'+box+'" height="'+box+'" preserveAspectRatio="xMidYMid slice" clip-path="url(#'+id+')"/>'; }
    else logoSvg='<rect x="'+(x-pad)+'" y="'+(x-pad)+'" width="'+(box+2*pad)+'" height="'+(box+2*pad)+'" rx="1.5" fill="#fff"/>'+
            '<image href="'+logo+'" x="'+x+'" y="'+x+'" width="'+box+'" height="'+box+'" preserveAspectRatio="xMidYMid meet"/>'; }
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 '+W+' '+W+'" shape-rendering="crispEdges"'+(style?' style="'+style+'"':'')+'><rect width="100%" height="100%" fill="#fff"/><path d="'+p+'" fill="#000"/>'+logoSvg+'</svg>';
};

// favicon: the company logo from Shop settings (each page keeps a copy once someone has signed in on this device),
// drawn round so it reads at tab size; also used when the page is added to a phone's home screen
(function(){ let last="";
  function setIcon(){ let logo=""; try{ logo=(JSON.parse(localStorage.getItem("f031brand")||"null")||{}).logo||""; }catch(e){}
    if(!logo||logo===last) return; last=logo; const img=new Image();
    img.onload=()=>{ const mk=(size,round)=>{ const c=document.createElement("canvas"); c.width=c.height=size; const g=c.getContext("2d");
        if(round){ g.beginPath(); g.arc(size/2,size/2,size/2,0,Math.PI*2); g.clip(); } else { g.fillStyle="#fff"; g.fillRect(0,0,size,size); }
        const s=Math.min(size/img.width,size/img.height)*(round?1:.86), w=img.width*s, h=img.height*s; g.drawImage(img,(size-w)/2,(size-h)/2,w,h); return c.toDataURL("image/png"); };
      const put=(rel,href,sizes)=>{ let l=document.querySelector(`link[rel="${rel}"]`); if(!l){ l=document.createElement("link"); l.rel=rel; document.head.appendChild(l); } l.href=href; if(sizes) l.sizes=sizes; };
      try{ put("icon",mk(64,true),"64x64"); put("apple-touch-icon",mk(180,false),"180x180"); }catch(e){} };
    img.src=logo; }
  setIcon(); window.addEventListener("load",()=>setTimeout(setIcon,2500)); document.addEventListener("visibilitychange",()=>{ if(document.visibilityState==="visible") setIcon(); });
  window.shopFavicon=setIcon; })();

// ---------- Device tags ----------
// Each phone or PC gets a random code the first time it opens a form. Every new entry a save
// creates carries it (dev), and an entry that gets edited records the editing device (edDev).
// Initials can be typed by anyone; the code comes from the device itself. Names for the codes
// are set by admin in Shop settings (devices: {CODE: "name"}).
window.shopDevice=function(){ var k="shopDev", v=null; try{ v=localStorage.getItem(k); }catch(e){}
  if(!v||!/^[A-Z0-9]{4,8}$/.test(v)){ var a="ABCDEFGHJKMNPQRSTUVWXYZ23456789", r=new Uint8Array(4); (window.crypto||window.msCrypto).getRandomValues(r);
    v=""; for(var i=0;i<4;i++) v+=a[r[i]%a.length]; try{ localStorage.setItem(k,v); }catch(e){} }
  return v; };
// Before a save's change runs: remember every object already there, and each one's edit time.
window.devBefore=function(d){ var seen=new WeakSet(), ed=new Map();
  (function w(o){ if(!o||typeof o!=="object"||seen.has(o)) return; seen.add(o);
    if(!Array.isArray(o)&&(typeof o.at==="string"||Object.prototype.hasOwnProperty.call(o,"ed"))) ed.set(o,o.ed);
    for(var k in o) if(Object.prototype.hasOwnProperty.call(o,k)) w(o[k]); })(d);
  return {seen:seen,ed:ed}; };
// After it runs: new entries (anything with its own "at" time that wasn't there before) get dev;
// entries whose edit time changed get edDev. Old values kept in an entry's history are left alone.
window.devStamp=function(snap,d){ var dev=window.shopDevice(), done=new WeakSet();
  (function w(o){ if(!o||typeof o!=="object"||done.has(o)) return; done.add(o);
    if(!Array.isArray(o)){
      if(!snap.seen.has(o)&&typeof o.at==="string"&&!o.dev) o.dev=dev;
      else if(snap.ed.has(o)&&snap.ed.get(o)!==o.ed) o.edDev=dev; }
    for(var k in o) if(Object.prototype.hasOwnProperty.call(o,k)) w(o[k]); })(d); };
// "Mike's phone" if admin named the code in Shop settings, else the code itself.
window.devLabel=function(shop,code){ if(!code) return ""; var n=shop&&shop.devices&&shop.devices[code]; return n?n+" ("+code+")":"device "+code; };

// ---------- Device block ----------
// Admin can block a device code in Shop settings (blocked: {CODE: "when"}). On a blocked device every
// form wipes what the shop forms keep in this browser (keys starting with f031: the saved shop key,
// admin key, ICC key, initials...) and shows a no-access message. The device code itself stays, so it
// stays blocked. A soft lock: a different device, or clearing the browser, gets past it; for someone
// who would do that, change the shop password.
window.devBlocked=function(shop){
  var code=window.shopDevice?window.shopDevice():"";
  if(!shop||!shop.blocked||!code||!shop.blocked[code]) return false;
  try{ for(var i=localStorage.length-1;i>=0;i--){ var k=localStorage.key(i); if(k&&k.indexOf("f031")===0) localStorage.removeItem(k); } }catch(e){}
  try{ for(var j=sessionStorage.length-1;j>=0;j--){ var s=sessionStorage.key(j); if(s&&s.indexOf("f031")===0) sessionStorage.removeItem(s); } }catch(e){}
  document.title="No access";
  if(!document.getElementById("devBlockedMsg")){
    for(var c=0;c<document.body.children.length;c++) document.body.children[c].style.display="none";   // hidden, not removed, so the page's own code doesn't trip
    var m=document.createElement("main"); m.id="devBlockedMsg"; m.setAttribute("style","max-width:440px;margin:60px auto;padding:0 20px;font-family:system-ui,Arial,sans-serif;color:#1b1f24;text-align:center");
    m.innerHTML='<h1 style="font-size:22px">No access</h1><p style="line-height:1.5">This device no longer has access to the shop forms.</p><p style="color:#666;font-size:14px">Device '+code+'</p>';
    document.body.appendChild(m); }
  return true; };
