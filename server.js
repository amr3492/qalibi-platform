// Qalibi Platform MVP. TEST MODE. Zero dependencies, Node 22+.
"use strict";
const http=require("http"),fs=require("fs"),path=require("path"),crypto=require("crypto");
const ROOT=__dirname,PUB=path.join(ROOT,"public");
const DATA_DIR=process.env.DATA_DIR||path.join(ROOT,"data"),DB_FILE=path.join(DATA_DIR,"platform.json"),FILES=path.join(DATA_DIR,"files");
const PORT=Number(process.env.PORT||3000),HOST=process.env.HOST||"127.0.0.1";
fs.mkdirSync(FILES,{recursive:true});
// ---------- storage (JSON file, atomic write) ----------
let db={users:[],stores:[],products:[],discounts:[],orders:[],customers:[]};
try{db={...db,...JSON.parse(fs.readFileSync(DB_FILE,"utf8"))}}catch{}
const save=()=>{const t=DB_FILE+".tmp";fs.writeFileSync(t,JSON.stringify(db));fs.renameSync(t,DB_FILE)};
const uid=()=>crypto.randomBytes(8).toString("hex"),tok=()=>crypto.randomBytes(18).toString("hex");
// ---------- helpers ----------
const cents=v=>{const n=Number(v);return Number.isFinite(n)&&n>=0&&n<=1e7?Math.round(n*100):null};
const str=(v,max)=>typeof v==="string"?v.trim().slice(0,max):"";
const SLUG=/^[a-z0-9](?:[a-z0-9-]{1,28}[a-z0-9])$/,EMAIL=/^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const RESERVED=new Set(["admin","api","s","t","dashboard","templates","download","static","order","www","app"]);
const hashPw=(pw,salt=crypto.randomBytes(16).toString("hex"))=>salt+":"+crypto.scryptSync(pw,salt,32).toString("hex");
const checkPw=(pw,h)=>{const [s,k]=h.split(":");const a=Buffer.from(k,"hex"),b=crypto.scryptSync(pw,s,32);return a.length===b.length&&crypto.timingSafeEqual(a,b)};
const sessions=new Map(),SESSION_MS=12*3600e3;
const cookies=req=>Object.fromEntries((req.headers.cookie||"").split(";").map(s=>s.trim().split("=")).filter(a=>a[0]&&a[1]));
const sessionUser=req=>{const s=sessions.get(cookies(req).sid);if(!s)return null;if(s.exp<Date.now()){sessions.delete(cookies(req).sid);return null}return db.users.find(u=>u.id===s.uid)||null};
const buckets=new Map();
const limited=(key,max,winMs)=>{const now=Date.now();let b=buckets.get(key);if(!b||b.t<now){b={t:now+winMs,n:0};buckets.set(key,b)}return ++b.n>max};
const SEC={"X-Content-Type-Options":"nosniff","X-Frame-Options":"SAMEORIGIN","Referrer-Policy":"same-origin","Content-Security-Policy":"default-src 'self'; img-src 'self' https: data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'self'"};
const send=(res,code,body,type="application/json; charset=utf-8",h={})=>{res.writeHead(code,{"Content-Type":type,...SEC,...h});res.end(body)};
const json=(res,code,o,h)=>send(res,code,JSON.stringify(o),undefined,h);
const err=(res,code,msg)=>json(res,code,{error:msg});
const readBody=(req,max=1e6)=>new Promise((ok,no)=>{const c=[];let n=0;req.on("data",d=>{n+=d.length;if(n>max){no(new Error("too large"));req.destroy()}else c.push(d)});req.on("end",()=>ok(Buffer.concat(c)));req.on("error",no)});
const readJson=async req=>{const ct=req.headers["content-type"]||"";if(!ct.startsWith("application/json"))throw new Error("json only");try{return JSON.parse((await readBody(req)).toString()||"{}")}catch{throw new Error("bad json")}};
const money=c=>c/100;
// ---------- views (strip private fields) ----------
const pubProduct=p=>({id:p.id,name:p.name,nameEn:p.nameEn,description:p.description,descriptionEn:p.descriptionEn,price:money(p.priceCents),type:p.type,imageUrl:p.imageUrl,inStock:p.type==="digital"||p.stock==null||p.stock>0});
const effWa=s=>s.whatsapp||(s.slug==="qalibi-demo"?String(process.env.DEMO_WA||"").replace(/\D/g,""):"");
const pubStore=s=>({slug:s.slug,name:s.name,lang:s.lang,color:s.color,whatsapp:!!effWa(s),paymentInstructions:s.paymentInstructions,cod:s.cod!==false,currency:"EGP"});
const mProduct=p=>({...pubProduct(p),stock:p.stock,active:p.active,hasFile:!!p.file,fileName:p.fileName||"",deliveryNote:p.deliveryNote||""});
// ---------- core logic ----------
function priceOrder(store,items,code){
  if(!Array.isArray(items)||!items.length||items.length>30)return {error:"cart"};
  const lines=[];let sub=0;
  for(const it of items){const p=db.products.find(x=>x.id===it.productId&&x.storeId===store.id&&x.active);const q=Math.floor(Number(it.qty));
    if(!p||!(q>=1&&q<=50))return {error:"item"};
    if(p.type==="physical"&&p.stock!=null&&p.stock<q)return {error:"stock",productId:p.id};
    lines.push({productId:p.id,name:p.name,nameEn:p.nameEn,unitCents:p.priceCents,qty:q});sub+=p.priceCents*q}
  let disc=0,applied=null;
  if(code){const d=db.discounts.find(x=>x.storeId===store.id&&x.active&&x.code.toLowerCase()===String(code).trim().toLowerCase());
    if(!d)return {error:"code"};
    if(d.maxUses&&d.uses>=d.maxUses)return {error:"code_used"};
    if(d.minCents&&sub<d.minCents)return {error:"code_min"};
    disc=d.kind==="percent"?Math.round(sub*d.value/100):Math.min(sub,Math.round(d.value*100));applied=d}
  return {lines,sub,disc,total:Math.max(0,sub-disc),applied};}
const waText=(store,o)=>{const l=o.lines.map(x=>x.qty+" x "+(store.lang==="en"&&x.nameEn?x.nameEn:x.name)).join("\n");
  const pm=(o.payMethod||"transfer")==="cod"?(store.lang==="en"?"Cash on delivery":"الدفع عند الاستلام"):(store.lang==="en"?"Manual transfer":"تحويل يدوي");
  return (store.lang==="en"?"New order ":"طلب جديد ")+o.number+"\n"+o.customer.name+"\n"+l+"\n"+(store.lang==="en"?"Total: ":"الإجمالي: ")+money(o.totalCents)+" EGP"+"\n"+(store.lang==="en"?"Payment: ":"الدفع: ")+pm};
const waUrl=(store,o,forOwner)=>{const n=effWa(store);if(!n)return null;return forOwner?"https://wa.me/"+n+"?text="+encodeURIComponent(waText(store,o)):"/wa/"+store.slug+"/"+o.token};
function upsertCustomer(store,c){
  let x=db.customers.find(k=>k.storeId===store.id&&((c.phone&&k.phone===c.phone)||(c.email&&k.email===c.email)));
  if(!x){x={id:uid(),storeId:store.id,name:c.name,phone:c.phone,email:c.email,notes:"",tags:[],createdAt:new Date().toISOString()};db.customers.push(x)}
  return x}
const orderView=(o,store,forOwner)=>({number:o.number,status:o.status,payMethod:o.payMethod||"transfer",lines:o.lines.map(l=>({productId:l.productId,name:l.name,nameEn:l.nameEn,unit:money(l.unitCents),qty:l.qty})),subtotal:money(o.subCents),discount:money(o.discCents),total:money(o.totalCents),code:o.code||null,createdAt:o.createdAt,
  paymentInstructions:store.paymentInstructions,whatsappUrl:waUrl(store,o,forOwner),
  downloads:o.status==="paid"||o.status==="delivered"?o.lines.filter(l=>{const p=db.products.find(x=>x.id===l.productId);return p&&p.file}).map(l=>({productId:l.productId,name:l.name,url:"/download/"+o.token+"/"+l.productId})):[],
  notes:(db.products.filter(p=>o.lines.some(l=>l.productId===p.id)&&p.deliveryNote&&(o.status==="paid"||o.status==="delivered")).map(p=>p.deliveryNote)),
  ...(forOwner?{id:o.id,customer:o.customer,customerId:o.customerId,address:o.address}:{})});
const csvCell=v=>{let s=String(v??"");if(/^[=+\-@\t\r]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"'};
const STATUSES=["pending","paid","delivered","cancelled"];
// ---------- router ----------
const server=http.createServer(async(req,res)=>{
 const url=new URL(req.url,"http://x"),p=url.pathname,m=req.method,ip=req.socket.remoteAddress;
 try{
  // ----- public API -----
  let r;
  if((r=p.match(/^\/api\/stores\/([a-z0-9-]+)$/))&&m==="GET"){const s=db.stores.find(x=>x.slug===r[1]);if(!s)return err(res,404,"not_found");
    return json(res,200,{store:pubStore(s),products:db.products.filter(x=>x.storeId===s.id&&x.active).map(pubProduct)})}
  if((r=p.match(/^\/api\/stores\/([a-z0-9-]+)\/quote$/))&&m==="POST"){const s=db.stores.find(x=>x.slug===r[1]);if(!s)return err(res,404,"not_found");
    const b=await readJson(req),q=priceOrder(s,b.items,b.code);if(q.error)return err(res,400,q.error);
    return json(res,200,{subtotal:money(q.sub),discount:money(q.disc),total:money(q.total)})}
  if((r=p.match(/^\/api\/stores\/([a-z0-9-]+)\/orders$/))&&m==="POST"){
    if(limited("ord:"+ip,20,3600e3))return err(res,429,"rate");
    const s=db.stores.find(x=>x.slug===r[1]);if(!s)return err(res,404,"not_found");
    const b=await readJson(req),name=str(b.name,80),phone=str(b.phone,20).replace(/[^\d+]/g,""),email=str(b.email,120);
    if(!name)return err(res,400,"name");if(phone.length<8)return err(res,400,"phone");if(email&&!EMAIL.test(email))return err(res,400,"email");
    const q=priceOrder(s,b.items,b.code);if(q.error)return err(res,400,q.error);
    const pm=b.payMethod==="cod"?"cod":"transfer";if(pm==="cod"&&s.cod===false)return err(res,400,"cod_off");
    const cust=upsertCustomer(s,{name,phone,email});
    const o={id:uid(),token:tok(),storeId:s.id,number:"Q"+String(db.orders.filter(x=>x.storeId===s.id).length+1001),customerId:cust.id,customer:{name,phone,email},address:str(b.address,300),payMethod:pm,
      lines:q.lines,subCents:q.sub,discCents:q.disc,totalCents:q.total,code:q.applied?q.applied.code:null,status:q.total===0?"paid":"pending",createdAt:new Date().toISOString()};
    for(const l of o.lines){const pr=db.products.find(x=>x.id===l.productId);if(pr.type==="physical"&&pr.stock!=null)pr.stock-=l.qty}
    if(q.applied)q.applied.uses++;
    db.orders.push(o);save();
    return json(res,200,{token:o.token,order:orderView(o,s,false)})}
  if((r=p.match(/^\/wa\/([a-z0-9-]+)(?:\/([a-f0-9]{36}))?$/))&&m==="GET"){const s=db.stores.find(x=>x.slug===r[1]),n=s&&effWa(s);if(!n)return err(res,404,"not_found");
    const o=r[2]?db.orders.find(x=>x.token===r[2]&&x.storeId===s.id):null;
    res.writeHead(302,{Location:"https://wa.me/"+n+(o?"?text="+encodeURIComponent(waText(s,o)):""),"Cache-Control":"no-store","Referrer-Policy":"no-referrer"});return res.end()}
  if((r=p.match(/^\/api\/orders\/([a-f0-9]{36})$/))&&m==="GET"){const o=db.orders.find(x=>x.token===r[1]);if(!o)return err(res,404,"not_found");
    const s=db.stores.find(x=>x.id===o.storeId);return json(res,200,{store:pubStore(s),order:orderView(o,s,false)})}
  if((r=p.match(/^\/download\/([a-f0-9]{36})\/([a-f0-9]{16})$/))&&m==="GET"){
    const o=db.orders.find(x=>x.token===r[1]);const pr=db.products.find(x=>x.id===r[2]);
    if(!o||!pr||!pr.file||!o.lines.some(l=>l.productId===pr.id)||!(o.status==="paid"||o.status==="delivered"))return err(res,403,"forbidden");
    const fp=path.join(FILES,path.basename(pr.file));if(!fs.existsSync(fp))return err(res,404,"missing");
    return send(res,200,fs.readFileSync(fp),"application/octet-stream",{"Content-Disposition":"attachment; filename*=UTF-8''"+encodeURIComponent(pr.fileName||"file")})}
  if(p==="/api/templates"&&m==="GET"){return send(res,200,fs.readFileSync(path.join(ROOT,"templates.json")))}
  // ----- auth -----
  if(p==="/api/register"&&m==="POST"){
    if(limited("reg:"+ip,10,3600e3))return err(res,429,"rate");
    const b=await readJson(req),email=str(b.email,120).toLowerCase(),pw=typeof b.password==="string"?b.password:"",slug=str(b.slug,30).toLowerCase(),name=str(b.storeName,60);
    if(!EMAIL.test(email))return err(res,400,"email");if(pw.length<8||pw.length>200)return err(res,400,"password");
    if(!SLUG.test(slug)||RESERVED.has(slug))return err(res,400,"slug");if(!name)return err(res,400,"store_name");
    if(db.users.some(u=>u.email===email))return err(res,409,"email_taken");if(db.stores.some(s=>s.slug===slug))return err(res,409,"slug_taken");
    const u={id:uid(),email,pw:hashPw(pw)},s={id:uid(),ownerId:u.id,slug,name,lang:b.lang==="en"?"en":"ar",color:"#0E4A48",whatsapp:"",paymentInstructions:"",cod:true};
    db.users.push(u);db.stores.push(s);save();return json(res,200,{ok:true})}
  if(p==="/api/login"&&m==="POST"){
    if(limited("login:"+ip,10,900e3))return err(res,429,"rate");
    const b=await readJson(req),u=db.users.find(x=>x.email===str(b.email,120).toLowerCase());
    if(!u||typeof b.password!=="string"||!checkPw(b.password,u.pw))return err(res,401,"bad_login");
    const sid=tok();sessions.set(sid,{uid:u.id,exp:Date.now()+SESSION_MS});
    return json(res,200,{ok:true},{"Set-Cookie":"sid="+sid+"; HttpOnly; SameSite=Strict; Path=/; Max-Age="+SESSION_MS/1000})}
  if(p==="/api/logout"&&m==="POST"){sessions.delete(cookies(req).sid);return json(res,200,{ok:true},{"Set-Cookie":"sid=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0"})}
  // ----- merchant API -----
  if(p.startsWith("/api/m/")||p==="/api/me"){
    const u=sessionUser(req);if(!u)return err(res,401,"auth");
    const store=db.stores.find(s=>s.ownerId===u.id);
    if(p==="/api/me")return json(res,200,{email:u.email,store:pubStore(store)});
    if(m!=="GET"&&m!=="DELETE"&&!(req.headers["content-type"]||"").match(/^(application\/json|application\/octet-stream)/))return err(res,415,"type");
    if(p==="/api/m/store"){
      if(m==="GET")return json(res,200,{store:pubStore(store)});
      if(m==="PUT"){const b=await readJson(req);
        if(b.name!==undefined){const n=str(b.name,60);if(!n)return err(res,400,"store_name");store.name=n}
        if(b.lang!==undefined)store.lang=b.lang==="en"?"en":"ar";
        if(b.color!==undefined){if(!/^#[0-9a-fA-F]{6}$/.test(b.color))return err(res,400,"color");store.color=b.color}
        if(b.whatsapp!==undefined){const w=str(b.whatsapp,20).replace(/\D/g,"");if(w&&w.length<8)return err(res,400,"whatsapp");store.whatsapp=w}
        if(b.paymentInstructions!==undefined)store.paymentInstructions=str(b.paymentInstructions,600);
        if(b.cod!==undefined)store.cod=!!b.cod;
        save();return json(res,200,{store:pubStore(store)})}}
    if(p==="/api/m/products"){
      if(m==="GET")return json(res,200,{products:db.products.filter(x=>x.storeId===store.id).map(mProduct)});
      if(m==="POST"){const b=await readJson(req);const name=str(b.name,100),pc=cents(b.price);
        if(!name)return err(res,400,"name");if(pc===null)return err(res,400,"price");
        if(db.products.filter(x=>x.storeId===store.id).length>=200)return err(res,400,"limit");
        const pr={id:uid(),storeId:store.id,name,nameEn:str(b.nameEn,100),description:str(b.description,600),descriptionEn:str(b.descriptionEn,600),priceCents:pc,type:b.type==="physical"?"physical":"digital",
          stock:b.stock===""||b.stock==null?null:Math.max(0,Math.floor(Number(b.stock))||0),imageUrl:/^https:\/\/[^\s]+$/.test(b.imageUrl||"")?str(b.imageUrl,300):"",deliveryNote:str(b.deliveryNote,300),active:b.active!==false,file:null,fileName:""};
        db.products.push(pr);save();return json(res,200,{product:mProduct(pr)})}}
    if((r=p.match(/^\/api\/m\/products\/([a-f0-9]{16})(\/file)?$/))){
      const pr=db.products.find(x=>x.id===r[1]&&x.storeId===store.id);if(!pr)return err(res,404,"not_found");
      if(r[2]){if(m!=="POST")return err(res,405,"method");
        const buf=await readBody(req,5*1024*1024);if(!buf.length)return err(res,400,"empty");
        const fn=crypto.randomBytes(12).toString("hex");fs.writeFileSync(path.join(FILES,fn),buf);
        if(pr.file)try{fs.unlinkSync(path.join(FILES,path.basename(pr.file)))}catch{}
        pr.file=fn;pr.fileName=str(decodeURIComponent(req.headers["x-filename"]||"file"),100).replace(/[\\\/\r\n"]/g,"_")||"file";save();return json(res,200,{product:mProduct(pr)})}
      if(m==="PUT"){const b=await readJson(req);
        if(b.name!==undefined){const n=str(b.name,100);if(!n)return err(res,400,"name");pr.name=n}
        if(b.nameEn!==undefined)pr.nameEn=str(b.nameEn,100);if(b.description!==undefined)pr.description=str(b.description,600);if(b.descriptionEn!==undefined)pr.descriptionEn=str(b.descriptionEn,600);
        if(b.price!==undefined){const c=cents(b.price);if(c===null)return err(res,400,"price");pr.priceCents=c}
        if(b.type!==undefined)pr.type=b.type==="physical"?"physical":"digital";
        if(b.stock!==undefined)pr.stock=b.stock===""||b.stock===null?null:Math.max(0,Math.floor(Number(b.stock))||0);
        if(b.active!==undefined)pr.active=!!b.active;if(b.deliveryNote!==undefined)pr.deliveryNote=str(b.deliveryNote,300);
        if(b.imageUrl!==undefined)pr.imageUrl=/^https:\/\/[^\s]+$/.test(b.imageUrl||"")?str(b.imageUrl,300):"";
        save();return json(res,200,{product:mProduct(pr)})}
      if(m==="DELETE"){db.products=db.products.filter(x=>x!==pr);if(pr.file)try{fs.unlinkSync(path.join(FILES,path.basename(pr.file)))}catch{};save();return json(res,200,{ok:true})}}
    if(p==="/api/m/discounts"){
      if(m==="GET")return json(res,200,{discounts:db.discounts.filter(x=>x.storeId===store.id).map(d=>({id:d.id,code:d.code,kind:d.kind,value:d.value,minOrder:d.minCents/100,maxUses:d.maxUses,uses:d.uses,active:d.active}))});
      if(m==="POST"){const b=await readJson(req),code=str(b.code,20).toUpperCase(),v=Number(b.value),kind=b.kind==="fixed"?"fixed":"percent";
        if(!/^[A-Z0-9_-]{3,20}$/.test(code))return err(res,400,"code");if(!(v>0)||(kind==="percent"&&v>100)||v>1e6)return err(res,400,"value");
        if(db.discounts.some(x=>x.storeId===store.id&&x.code===code))return err(res,409,"code_taken");
        const d={id:uid(),storeId:store.id,code,kind,value:v,minCents:cents(b.minOrder||0)||0,maxUses:Math.max(0,Math.floor(Number(b.maxUses))||0),uses:0,active:true};db.discounts.push(d);save();return json(res,200,{ok:true,id:d.id})}}
    if((r=p.match(/^\/api\/m\/discounts\/([a-f0-9]{16})$/))&&m==="DELETE"){const d=db.discounts.find(x=>x.id===r[1]&&x.storeId===store.id);if(!d)return err(res,404,"not_found");db.discounts=db.discounts.filter(x=>x!==d);save();return json(res,200,{ok:true})}
    if(p==="/api/m/orders"&&m==="GET")return json(res,200,{orders:db.orders.filter(o=>o.storeId===store.id).slice().reverse().map(o=>orderView(o,store,true))});
    if((r=p.match(/^\/api\/m\/orders\/([a-f0-9]{16})\/status$/))&&m==="POST"){const o=db.orders.find(x=>x.id===r[1]&&x.storeId===store.id);if(!o)return err(res,404,"not_found");
      const b=await readJson(req);if(!STATUSES.includes(b.status))return err(res,400,"status");
      if(b.status==="cancelled"&&o.status!=="cancelled"){for(const l of o.lines){const pr=db.products.find(x=>x.id===l.productId);if(pr&&pr.type==="physical"&&pr.stock!=null)pr.stock+=l.qty}}
      if(o.status==="cancelled"&&b.status!=="cancelled"){for(const l of o.lines){const pr=db.products.find(x=>x.id===l.productId);if(pr&&pr.type==="physical"&&pr.stock!=null){if(pr.stock<l.qty)return err(res,400,"stock");pr.stock-=l.qty}}}
      o.status=b.status;save();return json(res,200,{order:orderView(o,store,true)})}
    if(p==="/api/m/customers"&&m==="GET"){const rows=db.customers.filter(c=>c.storeId===store.id).map(c=>{const os=db.orders.filter(o=>o.customerId===c.id&&o.status!=="cancelled");
      return {id:c.id,name:c.name,phone:c.phone,email:c.email,notes:c.notes,tags:c.tags,orders:os.length,spent:money(os.filter(o=>o.status==="paid"||o.status==="delivered").reduce((a,o)=>a+o.totalCents,0)),createdAt:c.createdAt}});
      return json(res,200,{customers:rows})}
    if(p==="/api/m/customers.csv"&&m==="GET"){const rows=db.customers.filter(c=>c.storeId===store.id);
      const csv=["name,phone,email,tags,notes,orders"].concat(rows.map(c=>[c.name,c.phone,c.email,c.tags.join(";"),c.notes,db.orders.filter(o=>o.customerId===c.id).length].map(csvCell).join(","))).join("\n");
      return send(res,200,"\ufeff"+csv,"text/csv; charset=utf-8",{"Content-Disposition":"attachment; filename=customers.csv"})}
    if((r=p.match(/^\/api\/m\/customers\/([a-f0-9]{16})$/))&&m==="PUT"){const c=db.customers.find(x=>x.id===r[1]&&x.storeId===store.id);if(!c)return err(res,404,"not_found");
      const b=await readJson(req);if(b.notes!==undefined)c.notes=str(b.notes,500);if(Array.isArray(b.tags))c.tags=b.tags.map(t=>str(t,20)).filter(Boolean).slice(0,10);save();return json(res,200,{ok:true})}
    return err(res,404,"not_found")}
  // ----- static -----
  if(m!=="GET")return err(res,404,"not_found");
  let f=p;
  if(p==="/")f="/index.html";else if(p==="/dashboard")f="/dashboard.html";else if(p==="/order")f="/order.html";else if(/^\/s\/[a-z0-9-]+\/?$/.test(p))f="/store.html";
  const fp=path.normalize(path.join(PUB,f));
  if(!fp.startsWith(PUB+path.sep)||!fs.existsSync(fp)||fs.statSync(fp).isDirectory())return send(res,404,"<h1>404</h1>","text/html; charset=utf-8");
  const types={".html":"text/html; charset=utf-8",".css":"text/css",".js":"text/javascript",".svg":"image/svg+xml",".png":"image/png",".webp":"image/webp",".json":"application/json",".woff2":"font/woff2"};
  send(res,200,fs.readFileSync(fp),types[path.extname(fp)]||"application/octet-stream");
 }catch(e){if(e.message==="json only")return err(res,415,"type");if(e.message==="bad json"||e.message==="too large")return err(res,400,e.message.replace(" ","_"));console.error(e);err(res,500,"server")}
});
if(require.main===module)server.listen(PORT,HOST,()=>console.log("Qalibi platform (TEST MODE) http://"+HOST+":"+PORT));
module.exports={server,db};
