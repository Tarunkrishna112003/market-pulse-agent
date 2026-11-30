import {normalizeFilters,capMatches,movementMatches} from './filters.mjs';
import {publicUniverse,publicStock} from './public-market.mjs';
export function dates(now=new Date(),lookbackDays=30){const end=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(now),start=new Date(end+'T00:00:00Z');start.setUTCDate(start.getUTCDate()-(lookbackDays-1));const baseline=new Date(start);baseline.setUTCDate(baseline.getUTCDate()-10-Math.max(0,30-lookbackDays));return {start:start.toISOString().slice(0,10),end,baseline:baseline.toISOString().slice(0,10)};}
export function calculate(stock,history,w){
 const prices=[...history].sort((a,b)=>a.date.localeCompare(b.date));
 if(new Set(prices.map(row=>row.date)).size!==prices.length)throw Error('Duplicate dates');
 const days=[];
 for(const [i,row] of prices.entries()){
  if(row.date<w.start||row.date>w.end)continue;
  const previous=prices[i-1];
  if(!(row.close>0)||previous&&!(previous.close>0))throw Error('Invalid price');
  days.push({...row,change:previous?(row.close/previous.close-1)*100:null});
 }
 if(!days.length)throw Error('Insufficient history');
 const returns=days.map(row=>row.change).filter(Number.isFinite),last=days.at(-1);
 const rangeStart=new Date(w.end+'T00:00:00Z');rangeStart.setUTCDate(rangeStart.getUTCDate()-29);
 const range=prices.filter(row=>row.date>=rangeStart.toISOString().slice(0,10)&&row.date<=w.end);
 const lows=range.map(row=>row.low).filter(v=>Number.isFinite(v)&&v>0);
 const highs=range.map(row=>row.high).filter(v=>Number.isFinite(v)&&v>0);
 return {
  predictionHistory:prices.slice(1).map((row,i)=>[row.date,row.close,(row.close/prices[i].close-1)*100,row.low??null,row.high??null,row.open??null,row.volume??null]).filter(row=>row[0]<=w.end),
  exchange:stock.exchangeShortName||stock.exchange,
  low30:range.length&&lows.length===range.length?Math.min(...lows):null,high30:range.length&&highs.length===range.length?Math.max(...highs):null,
  priceAsOf:last.date,priceKind:'Latest close',symbol:stock.symbol,name:stock.companyName,marketCap:stock.marketCap,
  instrumentType:stock.instrumentType||'EQUITY',sector:stock.sector||'Other',
  average:returns.length?returns.reduce((sum,value)=>sum+Math.abs(value),0)/returns.length:null,
  signedAverage:returns.length?returns.reduce((sum,value)=>sum+value,0)/returns.length:null,
  change:last.change,price:last.close,priceDate:last.date,largeDays:returns.filter(value=>Math.abs(value)>=5).length,days
 };
}
export async function provider(path,params,key){const u=new URL('https://financialmodelingprep.com/stable/'+path);Object.entries({...params,apikey:key}).forEach(([k,v])=>u.searchParams.set(k,String(v)));const r=await fetch(u,{signal:AbortSignal.timeout(25000)});if(!r.ok)throw Error('Provider HTTP '+r.status+'; check key, plan and rate limits');const j=await r.json();if(!Array.isArray(j))throw Error('Provider access unavailable');return j;}
export async function universe(key){
 if(key){try{const s=(await Promise.all(['NASDAQ','NYSE'].map(exchange=>provider('company-screener',{marketCapMoreThan:19999999999,marketCapLowerThan:100000000001,exchange,isEtf:false,isFund:false,isActivelyTrading:true,limit:10000},key).then(rows=>{if(rows.length>=10000)throw Error(exchange+' universe truncated');return rows.map(s=>({...s,exchangeShortName:exchange}))})))).flat();return s.filter(s=>s.marketCap>=20e9&&s.marketCap<=100e9&&/NASDAQ|NYSE/.test(String(s.exchangeShortName||s.exchange).toUpperCase())&&!s.isEtf&&!s.isFund).map(s=>({...s,_source:'fmp'}));}catch{}}
 return publicUniverse();
}
export async function scanStock(s,w,key,{signal}={}){if(s._source==='nasdaq-yahoo'||!key)return publicStock(s,w,{signal});try{return {...calculate(s,await provider('historical-price-eod/full',{symbol:s.symbol,from:w.baseline,to:w.end},key),w),source:'Financial Modeling Prep'};}catch{return publicStock(s,w,{signal});}}
export function makeReport(results,errors,w,total,options){const filters=normalizeFilters(options);const eligible=results.filter(s=>capMatches(s,filters)).sort((a,b)=>b.average-a.average||a.symbol.localeCompare(b.symbol));const matches=eligible.filter(s=>movementMatches(s,filters));return {exchanges:['NASDAQ','NYSE'],id:crypto.randomUUID(),createdAt:new Date().toISOString(),...w,filters,total,scanned:results.length,errors,complete:errors.length===0,sources:[...new Set(results.map(s=>s.source).filter(Boolean))],marketCapAsOf:results[0]?.marketCapAsOf||null,qualifying:matches.length,eligibleCount:eligible.length,top25:matches.slice(0,25).map(s=>({...s,meetsCriteria:true})),allMatches:matches.map(({days,...s})=>({...s,sessions:days?.length})),stocks:matches.slice(0,25)};}
