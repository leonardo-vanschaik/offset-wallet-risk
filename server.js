import {createServer} from "node:http";
import {readFile} from "node:fs/promises";
import {minuteBudget, report, reportCached} from "./data.js";
const files=new Map([["/",["public/index.html","text/html"]],["/demo",["public/demo.html","text/html"]],["/app.js",["public/app.js","text/javascript"]],["/wallet.js",["public/wallet.js","text/javascript"]],["/style.css",["public/style.css","text/css"]],["/risk.js",["risk.js","text/javascript"]]]);
const b58="123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
function address(s) {
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s)) return false;
  let n=0n;
  for (const c of s) n=n*58n+BigInt(b58.indexOf(c));
  const bytes=n ? Math.ceil(n.toString(16).length/2) : 0;
  return s.match(/^1*/)[0].length+bytes===32;
}
// Limits apply only to wallet reports that are not in the cache: at most 8 a minute and 5 at once. A cold
// report for 20 new coins uses up to about 60 CoinGecko calls (the key allows 500 a minute) and 3 Phoenix
// requests per market. Cached reports, the example and the sample wallet behind the "Try a real wallet"
// button are always served: each of the two loads at most once per cache period, and the example falls
// back to its snapshot.
const SAMPLE_WALLET="4gtnFprfzM2CRtRZeh8BuscNFTKvkvF4Cfzb1uneuAJs";
const takeBudget=minuteBudget(8);
let inflight=0;
createServer(async (req,res) => {
  res.setHeader("X-Content-Type-Options","nosniff");
  res.setHeader("Referrer-Policy","no-referrer");
  res.setHeader("Content-Security-Policy","default-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
  const send=(status,body,type="application/json")=>{
    res.writeHead(status,{"Content-Type":type+"; charset=utf-8","Cache-Control":"no-store"});res.end(body);
  };
  try {
    const url=new URL(req.url,"http://localhost");
    if(req.method!=="GET") return send(405,"{}");
    if(url.pathname==="/health") return send(200,JSON.stringify({status:"ok"}));
    if(url.pathname==="/demo.vtt") return send(200,await readFile(new URL("./media/demo.vtt",import.meta.url)), "text/vtt");
    if(url.pathname==="/demo.mp4"){
      const media=await readFile(new URL("./media/demo.mp4",import.meta.url));
      res.writeHead(200,{"Content-Type":"video/mp4","Content-Length":media.length,"Cache-Control":"public, max-age=3600"});
      return res.end(media);
    }
    if(files.has(url.pathname)){
      const [name,type]=files.get(url.pathname);
      return send(200,await readFile(new URL("./"+name,import.meta.url)),type);
    }
    if(url.pathname!=="/api/report") return send(404,"{}");
    const owner=url.searchParams.get("wallet");
    if(owner!==null && !address(owner)) return send(400,JSON.stringify({error:"Enter a valid Solana wallet address."}));
    const limited=owner!==null && owner!==SAMPLE_WALLET && !reportCached(owner);
    if(limited && (inflight>=5 || !takeBudget())) return send(429,JSON.stringify({error:"Service is busy. Try again in one minute."}));
    if(limited) inflight++;
    try{return send(200,JSON.stringify(await report(owner)));}finally{if(limited) inflight--;}
  }catch(e){return send(503,JSON.stringify({error:e.message}));}
}).listen(Number(process.env.PORT||3373),"0.0.0.0");
