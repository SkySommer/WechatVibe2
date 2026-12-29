"use strict";
// Only a user-initiated PDF save reaches this resolver. Never send chat content
// or local paths to the network; accept only HTTPS WeChat image CDN URLs.
const MAX_SOURCE_BYTES = 512 * 1024;
const MAX_THUMB_BYTES = 16 * 1024;
const MAX_MEMBERS = 500;
const MAX_CACHE = 500;
const MAX_HTML = 8_000_000;
const cache = new Map();

function cdnUrl(raw) {
  if (typeof raw !== "string" || raw.length > 2048) return null;
  try {
    const u = new URL(raw);
    if (!["http:", "https:"].includes(u.protocol) || u.username || u.password || u.port ||
        !/(^|\.)(qlogo\.cn|qpic\.cn)$/i.test(u.hostname)) return null;
    u.protocol = "https:";
    u.hash = "";
    return u.href;
  } catch { return null; }
}
function validThumb(data) {
  // The native decoder below produces JPEG. Never materialize arbitrary URLs,
  // SVG, HTML or malformed mapping strings into the print document.
  return typeof data==="string" && data.length<=Math.ceil(MAX_THUMB_BYTES/3)*4+32 &&
    /^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]*={0,2}$/.test(data);
}
function remember(url,data) {
  cache.delete(url);
  cache.set(url,data);
  while (cache.size>MAX_CACHE) cache.delete(cache.keys().next().value);
}
function cached(url) {
  const data=cache.get(url);
  if (data) remember(url,data);
  return data;
}
async function readImage(response) {
  if (!response.ok || !/^image\/(?:jpeg|jpg|png|webp|gif)(?:\s*;|$)/i.test(response.headers.get("content-type") || "")) {
    await response.body?.cancel().catch(()=>{});
    return null;
  }
  const len=Number(response.headers.get("content-length"));
  if (len>MAX_SOURCE_BYTES || !response.body) {
    await response.body?.cancel().catch(()=>{});
    return null;
  }
  const reader=response.body.getReader();
  const parts=[];let n=0;
  try {
    for (;;) {
      const {done,value}=await reader.read();
      if (done) break;
      n+=value.byteLength;
      if(n>MAX_SOURCE_BYTES) return null;
      parts.push(Buffer.from(value));
    }
    return Buffer.concat(parts,n);
  } finally {
    await reader.cancel().catch(()=>{});
    reader.releaseLock();
  }
}
function toThumbnail(nativeImage,buffer) {
  // Restrict to raster signatures before Chromium decoding; no SVG parsing.
  if (!buffer || buffer.length<12) return null;
  const raster=buffer.subarray(0,3).equals(Buffer.from([255,216,255])) ||
    buffer.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])) ||
    buffer.subarray(0,6).toString("ascii").match(/^GIF8[79]a$/) ||
    (buffer.subarray(0,4).toString("ascii")==="RIFF" && buffer.subarray(8,12).toString("ascii")==="WEBP");
  if (!raster) return null;
  const img=nativeImage.createFromBuffer(buffer);
  if (img.isEmpty()) return null;
  const {width,height}=img.getSize();
  if (width<1 || height<1 || width>4096 || height>4096) return null;
  const size=Math.min(width,height);
  const square=img.crop({x:Math.floor((width-size)/2),y:Math.floor((height-size)/2),width:size,height:size});
  const bytes=square.resize({width:112,height:112,quality:"good"}).toJPEG(80);
  if (bytes.length>MAX_THUMB_BYTES || bytes.length<4) return null;
  const data="data:image/jpeg;base64,"+bytes.toString("base64");
  return validThumb(data)?data:null;
}
async function download(url,{fetchImpl,decode,signal}) {
  let target=url;
  // Follow at most two redirects, validating every location before requesting.
  for (let hop=0;hop<3;hop++) {
    signal.throwIfAborted();
    const response=await fetchImpl(target,{signal,redirect:"manual",credentials:"omit",
      cache:"force-cache",headers:{Accept:"image/jpeg,image/png,image/webp,image/gif"}});
    if ([301,302,303,307,308].includes(response.status)) {
      let next=null;
      try { const location=response.headers.get("location"); if(location)next=cdnUrl(new URL(location,target).href); } catch {}
      await response.body?.cancel().catch(()=>{});
      if (!next || next===target) return null;
      target=next;continue;
    }
    const buffer=await readImage(response);
    signal.throwIfAborted();
    return buffer?decode(buffer):null;
  }
  return null;
}
function abortable(promise,signal) {
  if (signal.aborted) return Promise.resolve(null);
  return new Promise(resolve=>{
    const abort=()=>resolve(null);
    signal.addEventListener("abort",abort,{once:true});
    Promise.resolve(promise).then(resolve,()=>resolve(null)).finally(()=>signal.removeEventListener("abort",abort));
  });
}
// Resolve all slots with one total deadline and a smaller per-URL deadline.
// Successful normalized thumbnails are reused in an in-memory LRU; Chromium's
// default-session HTTP cache is also preferred through net.fetch.
async function resolveAvatars(sources,{fetchImpl,decode,budgetMs=5000,requestMs=1800,concurrency=8}) {
  const rows=(Array.isArray(sources)?sources:[]).slice(0,MAX_MEMBERS).map(list=>
    [...new Set((Array.isArray(list)?list:[]).slice(0,4).map(cdnUrl).filter(Boolean))]);
  const result=rows.map(()=>null), pending=new Map();
  const global=AbortSignal.timeout(budgetMs);
  let cursor=0;
  async function get(url) {
    const hit=cached(url);if(hit)return hit;
    if(global.aborted)return null;
    if(!pending.has(url)){
      const signal=AbortSignal.any([global,AbortSignal.timeout(requestMs)]);
      const job=abortable(download(url,{fetchImpl,decode,signal}),signal)
        .then(data=>{if(validThumb(data)){remember(url,data);return data;}return null;});
      pending.set(url,job);
    }
    return pending.get(url);
  }
  async function worker(){
    while(cursor<rows.length){
      const i=cursor++,urls=rows[i];
      for(const url of urls){
        const data=await get(url);
        if(data){result[i]=data;break;}
      }
    }
  }
  await Promise.all(Array.from({length:Math.min(concurrency,rows.length)},worker));
  return result;
}
function embedAvatars(html,images) {
  let remaining=Math.max(0,MAX_HTML-html.length);
  return html.replace(/<!--wv-report-avatar:(\d{1,3})-->/g,(_marker,index)=>{
    const data=images[Number(index)];
    if(!validThumb(data))return "";
    const tag=`<img src="${data}" alt="">`;
    if(tag.length>remaining)return "";
    remaining-=tag.length;
    return tag;
  });
}
module.exports={cdnUrl,resolveAvatars,embedAvatars,toThumbnail,MAX_SOURCE_BYTES};
