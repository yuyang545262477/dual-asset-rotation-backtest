"use strict";
const labels=["总资产","证券市值","可用资金","可取资金","持仓盈亏","当日盈亏"];
const money=n=>new Intl.NumberFormat("zh-CN",{style:"currency",currency:"CNY"}).format(n);
const hasNumber=Number.isFinite;
const signed=(n,format)=>!hasNumber(n)?"—":(n>0?"+":n<0?"−":"")+format(Math.abs(n));
const tone=n=>n>0?"live-up":n<0?"live-down":"";
const percent=n=>decimal(n,2)+"%";
const cents=n=>Math.round((n+Number.EPSILON)*100)/100;
const decimal=(n,d)=>n.toLocaleString("zh-CN",{minimumFractionDigits:d,maximumFractionDigits:d});
function collectSnapshots(snapshot,history=[],valuations=[]){
 const byDate=new Map();
 for(const day of [...valuations,...history,snapshot]){
  if(day&&/^\d{4}-\d{2}-\d{2}$/.test(day.date)&&Number.isFinite(day.totals?.[0]))byDate.set(day.date,day);
 }
 return [...byDate.values()].sort((a,b)=>a.date.localeCompare(b.date));
}
function latestValuation(days,trades,etf,stock){
 const base=days.at(-1);
 if(!base||!hasNumber(base.totals?.[2])||trades.some(t=>t.date?.slice(0,10)>base.date))return null;
 const codes=["588170","600900"], prices=[etf,stock];
 const positions=codes.map(code=>base.positions?.find(p=>p.code===code));
 if(positions.some(p=>!p||!hasNumber(p.quantity)||!hasNumber(p.price)))return null;
 const closing=([date,,price]=[])=>/^\d{4}-\d{2}-\d{2}$/.test(date)&&hasNumber(price)&&price>0;
 if(prices.some(rows=>!Array.isArray(rows)||!closing(rows.at(-1))||!closing(rows.at(-2))))return null;
 const date=etf.at(-1)[0], previous=etf.at(-2)[0];
 if(date<=base.date||stock.at(-1)[0]!==date||stock.at(-2)[0]!==previous||previous<base.date)return null;
 for(const [i,rows] of prices.entries()){
  const match=rows.find(row=>row[0]===base.date);
  // Compare with the recorded close; the broker snapshot can be an intraday price.
  if(!closing(match)||((base.source==="trade_close"||base.source==="market_close")&&Math.abs(match[2]-positions[i].price)>1e-6))return null;
  const recent=rows.slice(rows.indexOf(match));
  if(recent.some((row,j)=>!closing(row)||(j&&Math.abs(row[2]/recent[j-1][2]-1)>(i===0?.202:.102))))return null;
 }
 const moved=positions.map((p,i)=>({code:p.code,name:p.name,quantity:p.quantity,price:prices[i].at(-1)[2],value:cents(p.quantity*prices[i].at(-1)[2])}));
 const value=cents(moved.reduce((sum,p)=>sum+p.value,0)), cash=base.totals[2];
 const prior=previous===base.date&&base.source==="trade_close"?base.totals[0]:cents(cash+positions.reduce((sum,p,i)=>sum+p.quantity*prices[i].at(-2)[2],0));
 const pnl=cents(value+cash-prior);
 return {date,positions:moved,totals:[cents(value+cash),value,cash],source:"market_close",holdingsDate:base.date,dayPnl:pnl,dayReturnPct:prior>0?100*pnl/prior:null};
}
function marketData(source,name){
 const prefix="globalThis."+name+"=";
 const line=source.trim();
 if(!line.startsWith(prefix))throw Error("invalid prices");
 return JSON.parse(line.slice(prefix.length).replace(/;$/,""));
}
// Keep the first recorded quantities and cash unchanged. Subsequent points use raw closes,
 // not the post-trade holdings or the broker's intraday marks.
function holdValues(days,etf,stock){
 const first=days[0], codes=["588170","600900"];
 const holdings=codes.map(code=>first?.positions?.find(p=>p.code===code)?.quantity);
 const cash=first?.totals?.[2];
 if(!hasNumber(cash)||holdings.some(n=>!hasNumber(n)||n<0))return new Map();
 const raw=[etf,stock].map(rows=>new Map((rows??[]).flatMap(row=>
  hasNumber(row?.[2])&&row[2]>0?[[row[0],row[2]]]:[]
 )));
 const points=new Map([[first.date,first.totals[0]]]);
 for(const day of days.slice(1)){
  const isClose=day.source==="trade_close"||day.source==="market_close";
  const prices=codes.map((code,i)=>{
   const price=isClose?day.positions?.find(p=>p.code===code)?.price:undefined;
   return hasNumber(price)&&price>0?price:raw[i].get(day.date);
  });
  if(prices.some((p,i)=>holdings[i]>0&&!hasNumber(p)))continue;
  points.set(day.date,cents(cash+holdings.reduce((total,n,i)=>total+(n===0?0:n*prices[i]),0)));
 }
 return points;
}
// Raw closes lack exchange reference prices on these split/ex-dividend dates (see app-close-holdings.js).
const actionDates={
 "588170":new Set(["2026-07-06"]),
 "600900":new Set(["2024-07-19","2025-01-24","2025-07-18","2026-02-12","2026-07-17"])
};
function dailyChanges(code,rows){
 const changes=new Map();
 if(!Array.isArray(rows))return changes;
 for(let i=1;i<rows.length;i++){
  const prev=rows[i-1], current=rows[i];
  if(![prev,current].every(row=>Array.isArray(row)&&/^\d{4}-\d{2}-\d{2}$/.test(row[0])&&hasNumber(row[2])&&row[2]>0))continue;
  const date=current[0];
  if(prev[0]>=date||actionDates[code].has(date))continue;
  const move=current[2]/prev[2]-1;
  if(Math.abs(move)<=(code==="588170"?.202:.102))changes.set(date,100*move);
 }
 return changes;
}
function tradeSummary(trades){
 if(!trades.length)return null;
 const known=trades.filter(t=>t.code==="588170"||t.code==="600900").sort((a,b)=>b.date.localeCompare(a.date));
 // 优先最近的买入，只有卖出时用卖出的标的判断箭头方向。
 const trade=known.find(t=>t.side==="买入")||known[0];
 const toB=trade&&(trade.side==="买入"?trade.code==="600900":trade.code==="588170");
 if(known.length!==trades.length||known.some(t=>!Number.isSafeInteger(t.quantity)||t.quantity<=0))return {toB};
 // 只列有成交的标的，买卖相抵时仍显示净变动 0。
 const changes=[["588170","A","份"],["600900","B","股"]].flatMap(([code,name,unit])=>{
  const fills=known.filter(t=>t.code===code);
  if(!fills.length)return [];
  const net=fills.reduce((sum,t)=>sum+(t.side==="买入"?t.quantity:-t.quantity),0);
  return {name,unit,net};
 });
 return {toB,changes};
}
function renderChart(days,held){
 const TV=globalThis.LightweightCharts, theme=globalThis.dualChartTheme;
 if(!TV||!theme||!days.length)return;
 const by=id=>document.getElementById(id), panel=by("live-terminal"), host=by("live-chart"), full=by("live-full");
 panel.hidden=false;
 const palette=theme.palette();
 const chart=TV.createChart(host,{
  autoSize:true,
  layout:{background:{type:TV.ColorType.Solid,color:palette.background},textColor:palette.text,fontSize:13,attributionLogo:false},
  grid:{vertLines:{color:palette.grid},horzLines:{color:palette.grid}},
  crosshair:{mode:TV.CrosshairMode.Normal},
  rightPriceScale:{borderColor:palette.border,scaleMargins:{top:.12,bottom:.12}},
  leftPriceScale:{visible:false,borderColor:palette.border,scaleMargins:{top:.1,bottom:.11}},
  timeScale:{borderColor:palette.border,timeVisible:false,fixLeftEdge:true},
  localization:{locale:"zh-CN",dateFormat:"yyyy-MM-dd"}
 });
 const curve=chart.addSeries(TV.LineSeries,{color:palette.net,lineWidth:2,priceFormat:{type:"custom",minMove:.01,formatter:money},priceLineVisible:false,pointMarkersVisible:days.length===1,pointMarkersRadius:5});
 const markers=TV.createSeriesMarkers(curve,[],{autoScale:false});
 function markTrades(p){
  markers.setMarkers(days.flatMap(({date,trade})=>{
   if(trade?.toB===undefined)return [];
   return trade.toB
    ?{time:date,position:"aboveBar",shape:"arrowDown",color:p.buyB,size:1}
    :{time:date,position:"belowBar",shape:"arrowUp",color:p.buyA,size:1};
  }));
 }
 const hold=chart.addSeries(TV.LineSeries,{color:palette.hold,lineStyle:TV.LineStyle.Dashed,lineWidth:2,priceFormat:{type:"custom",minMove:.01,formatter:money},priceLineVisible:false,lastValueVisible:false});
 const assetButton=by("live-assets-toggle"), gapButton=by("live-gap-toggle");
 const gap=chart.addSeries(TV.LineSeries,{
  color:palette.gap,lineWidth:2,visible:false,priceScaleId:"left",lastValueVisible:false,priceLineVisible:false,
  priceFormat:{type:"custom",minMove:.01,formatter:n=>signed(n,money)},
  autoscaleInfoProvider:base=>{
   const info=base();
   if(!info?.priceRange)return info;
   const {minValue,maxValue}=info.priceRange;
   return {...info,priceRange:{minValue:Math.min(0,minValue),maxValue:Math.max(0,maxValue)}};
  }
 });
 const zeroLine=gap.createPriceLine({price:0,color:palette.zero,lineStyle:TV.LineStyle.Dashed,axisLabelVisible:false});
 let comparing=false;
 const gapAt=day=>held.has(day.date)?cents(day.totals[0]-held.get(day.date)):undefined;
 function showComparison(on){
  comparing=on&&held.size>=2;
  curve.applyOptions({visible:!comparing});
  hold.applyOptions({visible:!comparing});
  gap.applyOptions({visible:comparing});
  chart.applyOptions({leftPriceScale:{visible:false},rightPriceScale:{visible:!comparing}});
  assetButton.setAttribute("aria-pressed",String(!comparing));
  gapButton.setAttribute("aria-pressed",String(comparing));
  by("live-hold-key").hidden=comparing||held.size<2;
 }
 assetButton.addEventListener("click",()=>showComparison(false));
 gapButton.addEventListener("click",()=>showComparison(true));
 function plot(){
  curve.setData(days.map(d=>({time:d.date,value:d.totals[0]})));
  markTrades(theme.palette());
  hold.setData(days.map(d=>held.has(d.date)?{time:d.date,value:held.get(d.date)}:{time:d.date}));
  gap.setData(days.map(d=>{
   const value=gapAt(d);
   return value===undefined?{time:d.date}:{time:d.date,value};
  }));
  gapButton.hidden=held.size<2;
  showComparison(comparing);
 }
 plot();
 theme.watch(p=>{theme.apply(chart,TV,p);markTrades(p);curve.applyOptions({color:p.net});hold.applyOptions({color:p.hold});gap.applyOptions({color:p.gap});zeroLine.applyOptions({color:p.zero});});
 if(days.length===1)chart.timeScale().setVisibleLogicalRange({from:-5,to:5});
 else chart.timeScale().fitContent();
 function showPosition(id,p,move,priceLabel){
  const format=(value,formatter)=>hasNumber(value)?formatter(value):"—";
  const rate=by(id+"-move");
  rate.textContent=signed(move,percent);
  rate.className=tone(move);
  by(id+"-quantity").textContent=format(p?.quantity,n=>decimal(n,0)+(p.code==="600900"?" 股":" 份"));
  by(id+"-price").textContent=priceLabel+" "+format(p?.price,n=>"¥"+decimal(n,p.code==="600900"?2:3));
  by(id+"-value").textContent="市值 "+format(p?.value,money);
 }
 let byDate=new Map(days.map((day,i)=>[day.date,i]));
 let selected=days.length-1;
 function show(i){
  selected=i;
  const day=days[i];
  const [a,b]=["588170","600900"].map(code=>day.positions?.find(p=>p.code===code));
  const computed=day.source==="trade_close"||day.source==="market_close";
  by("live-chart-date").textContent=day.date+(computed?" 收盘":" · 持仓快照");
  const change=by("live-chart-day"), dailyRate=by("live-chart-day-percent");
  change.textContent=signed(day.dayPnl,money);
  dailyRate.textContent=hasNumber(day.dayReturnPct)?signed(day.dayReturnPct,percent):"";
  change.className=dailyRate.className=hasNumber(day.dayPnl)?tone(day.dayPnl):"";
  by("live-chart-total").textContent=money(day.totals[0]);
  const holdValue=held.get(day.date), gap=gapAt(day);
  const available=held.size>=2&&hasNumber(gap);
  by("live-chart-hold").textContent=available?money(holdValue):"—";
  const rate=available&&holdValue>0?signed(100*gap/holdValue,percent):"";
  const toggleRate=by("live-gap-rate");
  toggleRate.textContent=rate?" "+rate:"";
  toggleRate.className=rate?tone(gap):"";
  const gapValue=by("live-chart-gap-value"), gapPercent=by("live-chart-gap-percent");
  gapValue.className=gapPercent.className=available?tone(gap):"";
  gapValue.textContent=available?signed(gap,money):"—";
  gapPercent.textContent=rate;
  const priceLabel=computed?"收盘":"快照价";
  showPosition("live-chart-a",a,day.moveA,priceLabel);
  showPosition("live-chart-b",b,day.moveB,priceLabel);
  const trades=by("live-chart-trades");
  if(!day.trade)trades.replaceChildren();
  else if(!day.trade.changes)trades.replaceChildren("有成交");
  else{
   const title=document.createElement("strong");
   title.textContent="当日调仓";
   trades.replaceChildren(title,...day.trade.changes.flatMap(({name,unit,net})=>{
    const value=document.createElement("strong");
    value.className=tone(net);
    value.textContent=signed(net,n=>decimal(n,0))+" "+unit;
    return ["　"+name+" ",value];
   }));
  }
  by("live-chart-cash").textContent="现金 "+(hasNumber(day.totals[2])?money(day.totals[2]):"—");
 }
 const keyOf=t=>typeof t==="string"?t:t&&[t.year,String(t.month).padStart(2,"0"),String(t.day).padStart(2,"0")].join("-");
 function selectDay({time}){
  const i=byDate.get(keyOf(time));
  if(i!==undefined)show(i);
 }
 chart.subscribeCrosshairMove(selectDay);
 chart.subscribeClick(selectDay);
 show(selected);
 host.addEventListener("keydown",e=>{
  const target={ArrowLeft:selected-1,ArrowRight:selected+1,Home:0,End:days.length-1}[e.key];
  if(target===undefined)return;
  e.preventDefault();
  const i=Math.max(0,Math.min(days.length-1,target));
  const range=chart.timeScale().getVisibleLogicalRange();
  if(range&&(i<range.from||i>range.to))chart.timeScale().scrollToPosition(i-days.length+1,false);
  const point=comparing?gapAt(days[i]):days[i].totals[0];
  if(hasNumber(point))chart.setCrosshairPosition(point,days[i].date,comparing?gap:curve);
  else chart.clearCrosshairPosition();
  show(i);
 });
 function syncFull(){
  const on=document.fullscreenElement===panel||panel.classList.contains("full-fallback");
  full.setAttribute("aria-pressed",on);
  full.textContent=on?"退出全屏":"⛶ 全屏";
 }
 full.addEventListener("click",async()=>{
  if(document.fullscreenElement===panel)await document.exitFullscreen();
  else if(panel.classList.contains("full-fallback"))panel.classList.remove("full-fallback");
  else try{await panel.requestFullscreen();}catch{panel.classList.add("full-fallback");}
  syncFull();
 });
 document.addEventListener("fullscreenchange",syncFull);
 document.addEventListener("keydown",e=>{
  if(e.key==="Escape"&&panel.classList.contains("full-fallback")){panel.classList.remove("full-fallback");syncFull();}
 });
 return (next,nextHeld)=>{
  const pinned=selected===days.length-1, date=days[selected]?.date;
  const range=chart.timeScale().getVisibleLogicalRange();
  const fitted=days.length<2||(range&&range.from<=0&&range.to>=days.length-1);
  days=next;
  held=nextHeld;
  byDate=new Map(days.map((day,i)=>[day.date,i]));
  plot();
  if(fitted&&days.length>1)chart.timeScale().fitContent();
  curve.applyOptions({pointMarkersVisible:days.length===1});
  show(pinned?days.length-1:byDate.get(date)??days.length-1);
 };
}
let refreshChart, chartKey, bodyKey;
function render({snapshot,trades=[],dailySnapshots,closeValuations},etf,stock){
 const by=id=>document.getElementById(id);
 const days=collectSnapshots(snapshot,dailySnapshots,closeValuations);
 const priced=latestValuation(days,trades,etf,stock);
 if(priced)days.push(priced);
 const latest=days.at(-1);
 if(!latest)throw Error("no holdings");
 const key=JSON.stringify([latest,trades]);
 if(key!==bodyKey){
  function node(tag,value,css){const e=document.createElement(tag);e.textContent=String(value);if(css)e.className=css;return e;}
  function row(values,styles={}){const e=document.createElement("tr");e.append(...values.map((v,i)=>node("td",v,styles[i])));return e;}
  const fromBroker=latest===snapshot;
  const source=fromBroker?"券商持仓快照":priced?"收盘估值 · 按 "+priced.holdingsDate+" 已记录持仓":"收盘估值";
  const newerTrade=trades.some(t=>t.date?.slice(0,10)>latest.date);
  const muted=by("snapshot-date");
  muted.textContent=latest.date+" · 北京时间 · "+source+(newerTrade?" · 有更新的成交，持仓待同步":"");
  const totals=labels.map((_,i)=>latest.totals[i]);
  if(!fromBroker&&hasNumber(latest.dayPnl))totals[5]=latest.dayPnl;
  by("snapshot-totals").replaceChildren(...totals.map((n,i)=>{
   const e=document.createElement("div"), pnl=i>=4;
   let value=pnl?signed(n,money):hasNumber(n)?money(n):"—";
   if(i===5&&hasNumber(latest.dayReturnPct))value+="（"+signed(latest.dayReturnPct,percent)+"）";
   e.append(node("dt",labels[i]),node("dd",value,pnl?tone(n):""));
   return e;
  }));
  const fixed=(n,d)=>hasNumber(n)?decimal(n,d):"—";
  by("snapshot-positions").replaceChildren(...(latest.positions??[]).map(p=>row([p.name+"（"+p.code+"）",fixed(p.quantity,0),fixed(p.available,0),fixed(p.price,3),fixed(p.cost,4),hasNumber(p.value)?money(p.value):"—",signed(p.profit,money),signed(p.returnPct,percent)],{6:tone(p.profit),7:tone(p.returnPct)})));
  by("public-trades").replaceChildren(...trades.map(t=>row([t.date,t.name+"（"+t.code+"）",t.side,decimal(t.quantity,0),decimal(t.price,3),money(t.amount),t.fee===null?"待对账":money(t.fee)],{2:t.side==="买入"?"live-up":t.side==="卖出"?"live-down":""})));
  by("snapshot-view").hidden=false;
  by("snapshot-empty").hidden=true;
  bodyKey=key;
 }
 const held=holdValues(days,etf,stock);
 const a=dailyChanges("588170",etf), b=dailyChanges("600900",stock);
 const fills=trades.filter(t=>t.side==="买入"||t.side==="卖出");
 const chartDays=days.map(day=>({...day,moveA:a.get(day.date),moveB:b.get(day.date),
  trade:tradeSummary(fills.filter(t=>t.date.slice(0,10)===day.date))
 }));
 const nextKey=JSON.stringify([chartDays,[...held]]);
 if(nextKey!==chartKey){
  if(refreshChart)refreshChart(chartDays,held);
  else refreshChart=renderChart(chartDays,held);
  chartKey=nextKey;
 }
}
if(typeof document!=="undefined"){
 let running=false, market=[];
 const load=async(path,parse)=>{
  const res=await fetch(path,{cache:"no-store",signal:AbortSignal.timeout(12000)});
  if(!res.ok)throw Error("data unavailable");
  return parse?parse(await res.text()):res.json();
 };
 async function refresh(){
  if(running)return;
  running=true;
  try{
   const [data,a,b]=await Promise.allSettled([
    load("live-data.json"),
    load("pair-588170-515880.js",s=>marketData(s,"ROTATION_ETF_PAIR").candles.a),
    load("candles.js",s=>marketData(s,"ROTATION_CANDLES").b)
   ]);
   if(data.status!=="fulfilled")throw data.reason;
   if(a.status==="fulfilled"&&b.status==="fulfilled")market=[a.value,b.value];
   render(data.value,...market);
  }catch{
   document.getElementById("snapshot-empty").textContent="暂时无法加载，重新打开页面可重试。";
  }finally{running=false;}
 }
 refresh();
 document.addEventListener("visibilitychange",()=>{if(!document.hidden)refresh();});
}
if(typeof module!=="undefined")module.exports={render,collectSnapshots,latestValuation,marketData,holdValues,dailyChanges};
