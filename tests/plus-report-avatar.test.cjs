const {test}=require("node:test");
const assert=require("node:assert/strict");
const {cdnUrl,resolveAvatars,embedAvatars,toThumbnail,MAX_SOURCE_BYTES}=require("../scripts/report-avatars.cjs");
const data="data:image/jpeg;base64,"+Buffer.from([255,216,255,224,0,1,255,217]).toString("base64");
const response=(bytes=Buffer.from("synthetic"),headers={})=>new Response(bytes,{status:200,headers:{"content-type":"image/jpeg",...headers}});
const opts=fetchImpl=>({fetchImpl,decode:()=>data,budgetMs:200,requestMs:60});
test("CDN restricted HTTPS, no local or credential-bearing URL",()=>{
 for(const raw of ["file:///etc/passwd","https://127.0.0.1/x","https://qlogo.cn.evil.test/x","https://foo@wx.qlogo.cn/x","https://wx.qlogo.cn:444/x","data:image/svg+xml,x","https://evil.test/x"]) assert.equal(cdnUrl(raw),null);
 assert.equal(cdnUrl("http://wx.qlogo.cn/mock/a#x"),"https://wx.qlogo.cn/mock/a");
 assert.equal(cdnUrl("https://thirdwx.qlogo.cn/mock/a"),"https://thirdwx.qlogo.cn/mock/a");
});
test("failed primary falls back, deduplicates concurrent fetches, reuses local cache",async()=>{
 const called=[];
 const fetchImpl=async(url,o)=>{
   called.push(url);
   assert.equal(o.credentials,"omit");assert.equal(o.redirect,"manual");
   assert.equal(o.cache,"force-cache");
   return url.includes("missing")?new Response("404",{status:404}):response();
 };
 const missing="https://wx.qlogo.cn/mock/missing",good="https://wx.qlogo.cn/mock/good";
 const rows=await resolveAvatars([[missing,good],[good],["http://localhost/x"],[]],opts(fetchImpl));
 assert.deepEqual(rows,[data,data,null,null]);
 assert.deepEqual(called.sort(),[good,missing].sort());
 assert.deepEqual(await resolveAvatars([[good]],opts(()=>{throw Error("offline");})),[data]);
});
test("invalid redirect, excessive body, non-raster and timeout produce no img",async()=>{
 const requests=[];
 const started=Date.now();
 const keepAlive=setTimeout(()=>{},500);
 try {
 const rows=await resolveAvatars([["https://wx.qlogo.cn/mock/redirect"],["https://wx.qlogo.cn/mock/large"],
   ["https://wx.qlogo.cn/mock/html"],["https://wx.qlogo.cn/mock/hang"],["https://wx.qlogo.cn/mock/corrupt"]],
   {fetchImpl:async(url,o)=>{
     requests.push(url);
     if(url.endsWith("redirect"))return new Response(null,{status:302,headers:{location:"https://evil.test/x"}});
     if(url.endsWith("large"))return response(Buffer.alloc(MAX_SOURCE_BYTES+1));
     if(url.endsWith("html"))return response(Buffer.from("<html>"),{"content-type":"text/html"});
     if(url.endsWith("hang"))return new Promise((_,reject)=>o.signal.addEventListener("abort",()=>reject(o.signal.reason),{once:true}));
     return response();
   },decode:()=>null,budgetMs:120,requestMs:40});
 assert.deepEqual(rows,[null,null,null,null,null]);
 assert.ok(Date.now()-started<350);
 assert.ok(requests.every(url=>url.includes("wx.qlogo.cn")));
 } finally {clearTimeout(keepAlive);}
 const html='<span data-initial="甲"><!--wv-report-avatar:0--></span><span data-initial="乙"><!--wv-report-avatar:1--></span><!--wv-report-avatar:2-->';
 const embedded=embedAvatars(html,[data,null,"https://evil.test/x"]);
 assert.equal((embedded.match(/<img /g)||[]).length,1);
 assert.ok(embedded.includes('<span data-initial="乙"></span>'));
 assert.ok(!embedded.includes("evil.test")&&!embedded.includes("wv-report-avatar"));
});
test("native decoder crops and downsizes only raster bytes",()=>{
 let cropped,resized;
 const raster=Buffer.from([255,216,255,224,0,0,0,0,0,0,0,0,255,217]);
 const fake={createFromBuffer(){return {isEmpty:()=>false,getSize:()=>({width:120,height:240}),
   crop:r=>{cropped=r;return {resize:r=>{resized=r;return {toJPEG:()=>Buffer.from(data.split(",")[1],"base64")};}};}};}};
 assert.equal(toThumbnail(fake,raster),data);
 assert.deepEqual(cropped,{x:0,y:60,width:120,height:120});
 assert.equal(resized.width,112);
 assert.equal(toThumbnail(fake,Buffer.from("<svg><script>bad</script></svg>")),null);
});
