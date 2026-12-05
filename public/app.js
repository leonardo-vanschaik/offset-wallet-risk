const $=id=>document.getElementById(id);
const dollars=new Intl.NumberFormat("en-US",{style:"currency",currency:"USD",maximumFractionDigits:2});
const units=new Intl.NumberFormat("en-US",{maximumSignificantDigits:6});
const asDate=t=>new Date(t).toISOString().slice(0,10);
const node=(tag,text,cls)=>{const n=document.createElement(tag);n.textContent=text;if(cls)n.className=cls;return n;};
let report, paths=[], request=0;
async function load(wallet){
  const index=++request;
  $("status").textContent="Reading holdings, markets and dated prices...";
  $("desk").hidden=true;$("assets").hidden=true;
  try{
    const res=await fetch("/api/report"+(wallet?"?wallet="+encodeURIComponent(wallet):""));
    const data=await res.json();
    if(index!==request)return;
    if(!res.ok)throw Error(data.error||"Report unavailable.");
    report=data;
    const source=data.source==="wallet"?"Public wallet":data.source==="snapshot"?"Saved example portfolio":"Example portfolio";
    $("status").textContent=source+" · "+(data.source==="wallet"?"Read-only balances":"Illustrative holdings")+" · Data read "+new Date(data.readAt).toLocaleString()+".";
    $("assets").hidden=false;$("desk").hidden=!data.holdings.some(h=>h.model);
    $("period").textContent=asDate(data.start)+" to "+asDate(data.end)+" UTC";
    $("scope").textContent=data.holdings.filter(h=>h.model).length+" in replay / "+data.count+" reported";
    drawRows(); render();
  } catch(e){if(index===request)$("status").textContent=e.message;}
}
function drawRows(){
  $("list").replaceChildren();
  if(!report.holdings.length)$("list").append(node("p","No holdings returned for this address.","sub"));
  for(const [index,h] of report.holdings.entries()){
    const row=node("div","","row"),name=node("div",""),reason=node("div","");
    name.append(node("strong",h.symbol),node("span",units.format(h.units)+" units","sub"));
    const meta=node("details","");meta.append(node("summary","Mint and data source"),node("p",h.mint+" / "+(h.coin||"Unknown ID")));
    reason.append(node("span",h.reason,"sub"),meta);
    if(h.model && !["Direct"].includes(h.kind))reason.append(node("span","Training beta "+h.model.beta.toFixed(2)+" · R² "+h.model.r2.toFixed(2),"sub"));
    const instrument=node("div","","route"); instrument.append(node("strong",h.kind));
    if(h.model){const amount=node("span","","sub");amount.id="size-"+index;instrument.append(amount);}
    row.append(name,reason,instrument);$("list").append(row);
  }
}
function render(){
  if(!report || $("desk").hidden)return;
  const fraction=Number($("coverage").value)/100;
  $("fraction").textContent=Math.round(fraction*100)+"%";
  if(![$("fee"),$("carry")].every(i=>i.value!=="" && i.checkValidity())){
    $("figures").textContent="Enter costs within the allowed range.";paths=[];draw();return;
  }
  const fee=Number($("fee").value)/10000, funding=Number($("carry").value)/10000;
  paths=Array.from({length:15},()=>[0,0]);
  for(const [index,h] of report.holdings.entries()){
    if(!h.model)continue;
    $("size-"+index).textContent=h.model.tradable ? "Paper short "+units.format(fraction*h.model.hedgeUnits)+" "+h.market : "No paper short";
    let carry=0;
    h.model.path.forEach(({spot,hedge,exitNotional},i)=>{
      if(i>0)carry+=h.model.path[i-1].exitNotional*funding;
      paths[i][0]+=spot;
      paths[i][1]+=spot+fraction*(hedge-carry-fee*(h.model.startNotional+exitNotional));
    });
  }
  const [hold,paper]=paths.at(-1);
  $("figures").replaceChildren(node("strong",dollars.format(paper)),node("span","Hold only "+dollars.format(hold)));
  draw();
}
function draw(){
  const c=$("plot");
  if(!c.clientWidth)return;
  const w=c.clientWidth,h=c.clientHeight,r=window.devicePixelRatio||1;
  c.width=w*r;c.height=h*r;
  const ctx=c.getContext("2d");ctx.scale(r,r);
  if(!paths.length)return;
  const vals=paths.flat(), min=Math.min(0,...vals),max=Math.max(0,...vals);
  const l=8,right=w-70, top=12,bottom=h-14, y=n=>bottom-(n-min)/(max-min||1)*(bottom-top);
  for(const n of [...new Set([min,0,max])]){
    ctx.beginPath();ctx.strokeStyle="#34463d";ctx.moveTo(l,y(n));ctx.lineTo(right,y(n));ctx.stroke();
    ctx.font="11px monospace";ctx.fillStyle="#a6b8ab";ctx.fillText("$"+n.toFixed(1),right+7,y(n)+4);
  }
  for(const s of [0,1]){
    ctx.beginPath();ctx.strokeStyle=s?"#adf3bb":"#99a9a3";ctx.lineWidth=s?2.7:1.7;
    paths.forEach((p,i)=>{const x=l+i/(paths.length-1)*(right-l);if(i===0)ctx.moveTo(x,y(p[s]));else ctx.lineTo(x,y(p[s]));});ctx.stroke();
  }
  c.setAttribute("aria-label","14-day portfolio change with paper hedge "+dollars.format(paths.at(-1)[1])+"; hold only "+dollars.format(paths.at(-1)[0]));
}
$("scan").addEventListener("submit",e=>{e.preventDefault();load($("wallet").value.trim());});
$("example").addEventListener("click",()=>{$("wallet").value="";load("");});
for(const id of ["coverage","fee","carry"])$(id).addEventListener("input",render);
new ResizeObserver(draw).observe($("plot"));
load("");
