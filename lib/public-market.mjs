import {calculate} from './screener.mjs';
const headers={'User-Agent':'Mozilla/5.0','Accept':'application/json','Origin':'https://www.nasdaq.com'};
async function json(url,signal){let last;for(let i=0;i<3;i++){try{const r=await fetch(url,{headers,signal:signal?AbortSignal.any([signal,AbortSignal.timeout(25000)]):AbortSignal.timeout(25000)});if(!r.ok)throw Error('Market source returned HTTP '+r.status);return await r.json()}catch(e){if(signal?.aborted)throw e;last=e;await new Promise(r=>setTimeout(r,500*(i+1)))}}throw last;}
export async function publicUniverse({all=false,signal}={}){
 const listings=await Promise.all(['NASDAQ','NYSE'].map(async exchange=>{
  const j=await json('https://api.nasdaq.com/api/screener/stocks?tableonly=true&limit=10000&exchange='+exchange.toLowerCase(),signal),d=j.data,rows=d?.table?.rows;
  if(!Array.isArray(rows)||rows.length<Number(d.totalrecords))throw Error(exchange+' universe unavailable or incomplete');
  return rows.map(s=>({...s,companyName:s.name,marketCap:Number(String(s.marketCap).replaceAll(',','')),exchangeShortName:exchange,_source:'nasdaq-yahoo',marketCapAsOf:d.asof}));
 }));
 return [...new Map(listings.flat().filter(s=>(all||s.marketCap>=20e9&&s.marketCap<=100e9)&& !/\b(warrant|rights|preferred|depositary shares|notes due|ETF|exchange.traded fund)\b/i.test(s.name)).map(s=>[s.symbol,s])).values()];
}
const etfExchanges={N:'NYSE',P:'NYSE Arca',A:'NYSE American'};

export function parseEtfDirectory(contents,nasdaq){
 const [heading,...lines]=contents.trim().split(/\r?\n/);
 const columns=heading.split('|');
 const symbol=columns.indexOf(nasdaq?'Symbol':'ACT Symbol');
 const name=columns.indexOf('Security Name'),etf=columns.indexOf('ETF'),test=columns.indexOf('Test Issue');
 const exchange=columns.indexOf('Exchange');
 if([symbol,name,etf,test].includes(-1)||!nasdaq&&exchange===-1)throw Error('Invalid ETF directory schema');
 return lines.flatMap(line=>{
  const cells=line.split('|'),listing=nasdaq?'NASDAQ':etfExchanges[cells[exchange]];
  if(!listing||cells[etf]!=='Y'||cells[test]!=='N'||!cells[symbol]||!cells[name])return [];
  return [{symbol:cells[symbol],name:cells[name],companyName:cells[name],exchangeShortName:listing,
   instrumentType:'ETF',marketCap:null,_source:'nasdaq-yahoo'}];
 });
}

export async function publicEtfUniverse(){
 const root='https://www.nasdaqtrader.com/dynamic/SymDir/';
 const lists=await Promise.all(['nasdaqlisted.txt','otherlisted.txt'].map(async (file,i)=>{
  const response=await fetch(root+file,{signal:AbortSignal.timeout(20000)});
  if(!response.ok)throw Error('ETF directory returned HTTP '+response.status);
  const listings=parseEtfDirectory(await response.text(),i===0);
  if(!listings.length)throw Error('ETF directory is empty');
  return listings;
 }));
 return lists.flat();
}

export async function publicStock(s,w,{signal,now=new Date()}={}){const ticker=s.symbol.replace(/\./g,'-'),u=new URL('https://query1.finance.yahoo.com/v8/finance/chart/'+encodeURIComponent(ticker));u.searchParams.set('period1',String(Date.parse(w.baseline+'T00:00:00Z')/1000));const today=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
 const end=w.end===today?Math.floor(now.getTime()/1000):Date.parse(w.end+'T00:00:00Z')/1000+86400;
 u.searchParams.set('period2',String(end));u.searchParams.set('interval','1d');u.searchParams.set('events','splits');const j=await json(u,signal),r=j.chart?.result?.[0];if(!r||j.chart.error)throw Error('Historical prices unavailable');const isEtf=s.instrumentType==='ETF';const exchanges=['NMS','NGM','NCM','NAS','NYQ','NYSE',...(isEtf?['PCX','ASE']:[])];if(r.meta.instrumentType!==(isEtf?'ETF':'EQUITY')||!exchanges.includes(r.meta.exchangeName))throw Error('Unsupported instrument or exchange');const q=r.indicators?.quote?.[0]?.close;if(!Array.isArray(r.timestamp)||!Array.isArray(q))throw Error('Missing history');const parts=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(now).map(x=>[x.type,x.value]));const closed=Number(parts.hour)*60+Number(parts.minute)>=16*60+15;const history=r.timestamp.map((t,i)=>({date:new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(t*1000)),close:q[i],open:r.indicators.quote[0].open?.[i],volume:r.indicators.quote[0].volume?.[i],low:r.indicators.quote[0].low?.[i],high:r.indicators.quote[0].high?.[i]})).filter(p=>p.close>0&&(p.date!==today||closed));const marketCap=isEtf&&Number.isFinite(r.meta.marketCap)&&r.meta.marketCap>0?r.meta.marketCap:s.marketCap;const result=calculate({...s,marketCap},history,w);return {...result,source:'NASDAQ screener / Yahoo Finance',marketCapAsOf:s.marketCapAsOf,price:r.meta.regularMarketPrice>0?r.meta.regularMarketPrice:result.price,priceAsOf:r.meta.regularMarketTime?new Date(r.meta.regularMarketTime*1000).toISOString():result.priceDate,priceKind:r.meta.regularMarketPrice>0?'Latest quote':'Latest close'};}
