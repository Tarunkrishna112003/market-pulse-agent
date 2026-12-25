import {normalizeFilters} from './filters.mjs';
import {stockHistory} from './stock-history.mjs';
import {afterOpenForecast,excludedAfterOpenForecast,forecastSessionForModel,sessionExpired,nextForecastSession,easternSessionClock} from './trading-calendar.mjs';

export {exchangeLabel,tickerLabel} from './exchange.mjs?v=etf-listings-1';

export function parseRanges(values){
 const number=(key,fallback)=>values[key]==null||values[key]===''?fallback:Number(values[key]);
 return normalizeFilters({minMarketCap:number('minCap',20)*1e9,maxMarketCap:number('maxCap',200)*1e9,
  minAverage:number('minMove',0),maxAverage:number('maxMove',null),lookbackDays:number('days',30)});
}

export function movementRows(data,filters){
 if(filters.lookbackDays>data.report.filters.lookbackDays)throw Error(`This snapshot contains ${data.report.filters.lookbackDays} days. Choose a shorter lookback.`);
 const start=new Date(data.report.end+'T00:00:00Z');start.setUTCDate(start.getUTCDate()-filters.lookbackDays+1);const from=start.toISOString().slice(0,10);
 return data.stocks.flatMap(stock=>{
  if(!Number.isFinite(stock.marketCap)||stock.marketCap<filters.minMarketCap||stock.marketCap>filters.maxMarketCap)return [];
  if(data.version && 'move' in stock){
   const metric=filters.lookbackDays===data.normal?stock.move:data.metrics?.[stock.id];
   if(!metric)return [];
   const [average,sessions]=metric;
   if(average<filters.minAverage||filters.maxAverage!==null&&average>filters.maxAverage)return [];
   return [{...stock,average,sessions,change:stock.lastMove}];
  }
  const days=(stock.history||[]).filter(d=>d[0]>=from&&d[0]<=data.report.end&&Number.isFinite(d[2]));if(!days.length)return [];
  const average=days.reduce((sum,d)=>sum+Math.abs(d[2]),0)/days.length;
  if(average<filters.minAverage||filters.maxAverage!==null&&average>filters.maxAverage)return [];
  return [{...stock,average,sessions:days.length,change:days.at(-1)[2]}];
 }).sort((a,b)=>b.average-a.average||a.symbol.localeCompare(b.symbol));
}

export function usableForecast(forecast,now=new Date()){
 return Boolean(forecast?.state==='estimated'&&!excludedAfterOpenForecast(forecast)&&forecast.returnBasis==='open-to-close'&&forecast.forecastModel==='supervised'&&Number.isFinite(forecast.estimatedPercent)&&forecast.targetDate===forecastSessionForModel(forecast,now)&&!sessionExpired(forecast.targetDate,now));
}

export function savedForecast(forecast){
 return Boolean(forecast?.state==='estimated'&&!excludedAfterOpenForecast(forecast)&&forecast.returnBasis==='open-to-close'&&forecast.forecastModel==='supervised'&&Number.isFinite(forecast.estimatedPercent)&&/^\d{4}-\d{2}-\d{2}$/.test(forecast.targetDate||''));
}

export function predictionRows(data,forecasts,options,now=new Date(),{replay=false}={}){
 const filters=parseRanges(options),min=options.minPrediction===''||options.minPrediction==null?null:Number(options.minPrediction),max=options.maxPrediction===''||options.maxPrediction==null?null:Number(options.maxPrediction);
 if(min!==null&&!Number.isFinite(min)||max!==null&&!Number.isFinite(max)||min!==null&&max!==null&&min>max)throw Error('Enter a valid minimum and maximum predicted change.');
 return movementRows(data,filters).flatMap(stock=>{
  const saved=forecasts.get(stock.symbol),forecast=!replay&&excludedAfterOpenForecast(saved)?undefined:saved,available=replay?Number.isFinite(forecast?.estimatedPercent):savedForecast(forecast),p=available?forecast.estimatedPercent:null;
  if(options.availableOnly&&!available)return [];
  if((min!==null||max!==null||options.direction&&options.direction!=='all')&&!available)return [];
  if(min!==null&&p<min||max!==null&&p>max||options.direction==='positive'&&p<=0||options.direction==='negative'&&p>=0)return [];
  return [{...stock,forecast,available,current:usableForecast(forecast,now),completed:available&&sessionExpired(forecast.targetDate,now)}];
 }).sort((a,b)=>Number(b.available)-Number(a.available)||(Math.abs(b.forecast?.estimatedPercent||0)-Math.abs(a.forecast?.estimatedPercent||0))||a.symbol.localeCompare(b.symbol));
}

const sessionDateFormat=new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',timeZone:'UTC'});
const sessionDateList=new Intl.ListFormat('en-GB',{type:'conjunction'});
const predictionTimeFormat=new Intl.DateTimeFormat('en-US',{hour:'numeric',minute:'2-digit',hour12:true,timeZone:'America/Los_Angeles'});
export function predictionSessionLabel(rows,fallbackGeneratedAt){
 const forecasts=rows.filter(row=>row.available).map(row=>row.forecast);
 const dates=[...new Set(forecasts.map(forecast=>forecast.targetDate))].sort();
 const labels=dates.filter(date=>/^\d{4}-\d{2}-\d{2}$/.test(date)&&Number.isFinite(Date.parse(date))).map(date=>sessionDateFormat.format(new Date(date)));
 if(!labels.length)return '';
 const title='Predicted for '+sessionDateList.format(labels);
 const times=forecasts.map(forecast=>Date.parse(forecast.generatedAt||fallbackGeneratedAt)).filter(Number.isFinite);
 if(!times.length)return title;
 const start=Math.min(...times),end=Math.max(...times);
 if(start===end)return title+' at '+predictionTimeFormat.format(start)+' Pacific';
 return title+' · Generated '+predictionTimeFormat.formatRange(start,end)+' Pacific';
}

export function searchStocks(stocks,query='',mode='all',watchlist=new Set()){
 const normalize=s=>String(s||'').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/&/g,' and ').replace(/[^a-z0-9]+/g,' ').trim();
 const q=normalize(query),words=q.split(/\s+/).filter(Boolean);
 const result=stocks.filter(s=>words.every(w=>normalize(s.symbol+' '+s.name).includes(w))&&(mode!=='gainers'||s.change>0)&&(mode!=='decliners'||s.change<0)&&(mode!=='watchlist'||watchlist.has(s.symbol)));
 return result.sort((a,b)=>{
  if(q){const rank=s=>s.symbol.toLowerCase()===q?0:s.symbol.toLowerCase().startsWith(q)?1:2;const delta=rank(a)-rank(b);if(delta)return delta;}
  if(mode==='gainers')return (b.change||0)-(a.change||0)||a.symbol.localeCompare(b.symbol);
  if(mode==='decliners')return (a.change||0)-(b.change||0)||a.symbol.localeCompare(b.symbol);
  return (b.marketCap||0)-(a.marketCap||0)||a.symbol.localeCompare(b.symbol);
 });
}

export function indexSearchResult(query){
 const q=String(query||'').toLowerCase().replace(/&/g,'and').replace(/[^a-z0-9]/g,'');
 if(['sp500','sandp500','standardandpoors500','gspc','spx'].includes(q))return {symbol:'^GSPC',name:'S&P 500',url:'https://finance.yahoo.com/quote/%5EGSPC/'};
 return null;
}

export function historyView(stock,report,days){
 const result=stockHistory(stock,report,days),raw=stock.predictionHistory||[...(stock.predictionBaseline||[]),...(stock.history||[])];
 const prices=raw.map(d=>Array.isArray(d)?{date:d[0],close:d[1],volume:d[6]}:d).sort((a,b)=>a.date.localeCompare(b.date));
 const first=result.days[0],last=result.days.at(-1);const baseline=first?prices.filter(d=>d.date<first.date&&Number.isFinite(d.close)&&d.close>0).at(-1)||first:null;
 const volume=new Map(prices.map(d=>[d.date,d.volume]));
 return {...result,days:result.days.map(d=>({...d,volume:volume.get(d.date)})),
  returnPercent:baseline&&last&&baseline.close>0?(last.close/baseline.close-1)*100:null,
  baselineDate:baseline?.date,firstDate:first?.date,lastDate:last?.date};
}

function reachedForecastTarget(percent,bar){
 const open=bar?.open,extreme=percent>0?bar?.high:bar?.low;
 if(!Number.isFinite(percent)||percent===0||!Number.isFinite(open)||open<=0||!Number.isFinite(extreme)||extreme<=0)return null;
 const move=(extreme/open-1)*100,tolerance=1e-9;
 return percent>0?move>=percent-tolerance:move<=percent+tolerance;
}

export function testDayView(data,date,variant='morning',stocksBySymbol,now=new Date()){
 const closed=stocksBySymbol&&sessionExpired(date,now);
 const entries=new Map(data.entries.filter(e=>e.date===date).map(e=>[e.symbol,e]));
 const rows=data.stocks.map(stock=>{
  const entry=entries.get(stock.symbol);const late=[...(entry?.lateForecasts||[])].sort((a,b)=>String(a.generatedAt).localeCompare(String(b.generatedAt))).at(-1);
  const prediction=variant==='late'?late:entry?.prediction,actual=entry?.actual;
  const compared=Number.isFinite(prediction?.percent)&&Number.isFinite(actual?.percent);
  const bar=closed&&Number.isFinite(prediction?.percent)?stocksBySymbol.get(stock.symbol)?.history?.find(day=>day[0]===date):null;
  const priceRange=closed&&(actual?.range||(bar&&{open:bar[5],high:bar[4],low:bar[3]}));
  const targetReached=reachedForecastTarget(prediction?.percent,priceRange);
  return {stock,entry,prediction,actual,compared,targetReached,error:compared?Math.abs(prediction.percent-actual.percent):null,
   directionCorrect:compared?Math.sign(prediction.percent)===Math.sign(actual.percent):null};
 });
 const scored=rows.filter(r=>r.compared);
 const targetResults=rows.filter(r=>r.targetReached!==null);
 return {rows,total:rows.length,predicted:rows.filter(r=>Number.isFinite(r.prediction?.percent)).length,
  compared:scored.length,correct:scored.filter(r=>r.directionCorrect).length,
  targetsReached:targetResults.filter(r=>r.targetReached).length,targetsChecked:targetResults.length,
  mae:scored.length?scored.reduce((sum,r)=>sum+r.error,0)/scored.length:null};
}

export function csvText(headers,rows){
 const escape=value=>{let text=value==null?'':String(value);if(typeof value==='string'&&/^[=+@\-\t\r]/.test(text))text="'"+text;return '"'+text.replaceAll('"','""')+'"'};
 return '\uFEFF'+[headers,...rows].map(row=>row.map(escape).join(',')).join('\r\n')+'\r\n';
}

// Keep the first morning prediction for each session, before the next scheduled scan.
const predictionClock=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',hourCycle:'h23'});
function firstForecastPerSession(records,eligible){
 const daily=new Map();
 const actualByDate=new Map(),pricesByDate=new Map();
 for(const row of records){
  if(row.actual!==null&&!actualByDate.has(row.date))actualByDate.set(row.date,row.actual);
  if(row.prices&&!pricesByDate.has(row.date))pricesByDate.set(row.date,row.prices);
  if(!Number.isFinite(row.percent)||!Number.isFinite(Date.parse(row.generatedAt))||!eligible(row))continue;
  const saved=daily.get(row.date);
  if(!saved||Date.parse(row.generatedAt)<Date.parse(saved.generatedAt))daily.set(row.date,row);
 }
 return [...daily.values()].map(row=>{
  const actual=actualByDate.get(row.date);
  const prices=row.prices||pricesByDate.get(row.date);
  const saved=prices?{...row,prices}:row;
  if(row.actual!==null||actual===undefined)return saved;
  return {...saved,actual,error:Math.abs(row.percent-actual),directionCorrect:Math.sign(row.percent)===Math.sign(actual)};
 }).sort((a,b)=>b.date.localeCompare(a.date));
}


function morningPredictionRecords(records){
 return firstForecastPerSession(records,row=>{
  const parts=Object.fromEntries(predictionClock.formatToParts(new Date(row.generatedAt)).map(p=>[p.type,p.value]));
  const date=parts.year+'-'+parts.month+'-'+parts.day,hour=Number(parts.hour);
  return date===row.date&&hour>=5&&hour<13;
 }).map(row=>({...row,record:'5 AM scan'}));
}

// Only saved forecasts are displayed here; historical prices are never treated as forecasts.
export function stockPredictionView(symbol,forecasts,testing,ledger,now=new Date()){
 const targetDate=nextForecastSession(now),saved=forecasts.get(symbol),forecast=excludedAfterOpenForecast(saved)?undefined:saved;
 const next=forecast?.targetDate===targetDate&&usableForecast(forecast,now)?forecast:null;
 const today=easternSessionClock(now).date;
 const todaySaved=(ledger?.records||[]).filter(row=>row.symbol===symbol&&row.targetDate===today&&!excludedAfterOpenForecast(row)&&row.returnBasis==='open-to-close'&&row.lookback===365&&Number.isFinite(row.estimatedPercent)).sort((a,b)=>String(b.generatedAt||'').localeCompare(String(a.generatedAt||'')))[0];
 const current=savedForecast(forecast)&&forecast.targetDate===today?forecast:todaySaved?{...todaySaved,state:'estimated',forecastModel:todaySaved.forecastModel||'supervised'}:null;
 const records=[];
 const add=row=>{
  if(!row.date||row.date>=targetDate||excludedAfterOpenForecast({...row,targetDate:row.date,generatedAfterOpen:row.afterOpen})||!Number.isFinite(row.percent)&&!row.reason)return;
  const actual=Number.isFinite(row.actual)?row.actual:null;
  const compared=actual!==null&&Number.isFinite(row.percent);
  records.push({...row,actual,error:compared?Math.abs(row.percent-actual):null,directionCorrect:compared?Math.sign(row.percent)===Math.sign(actual):null});
 };
 for(const entry of testing?.entries||[])if(entry.symbol===symbol){
  if(entry.prediction)add({date:entry.date,percent:entry.prediction.percent,actual:entry.actual?.percent,prices:entry.actual?.range&&{...entry.actual.range,close:entry.actual.close},generatedAt:entry.prediction.generatedAt,modelVersion:entry.prediction.modelVersion,afterOpen:false,record:'Frozen morning test'});
  for(const late of entry.lateForecasts||[])add({date:entry.date,percent:late.percent,actual:entry.actual?.percent,generatedAt:late.generatedAt,modelVersion:late.modelVersion,afterOpen:true,record:'After-open update'});
 }
 for(const row of ledger?.records||[])if(row.symbol===symbol&&row.returnBasis==='open-to-close'&&row.lookback===365)add({date:row.targetDate,percent:row.estimatedPercent,reason:row.reason,actual:row.actualPercent,prices:row.sessionPrices,generatedAt:row.generatedAt,modelVersion:row.modelVersion,afterOpen:row.generatedAfterOpen===true,record:row.reason&&!Number.isFinite(row.estimatedPercent)?'No forecast · '+row.reason:row.generatedAfterOpen?'Published after-open forecast':'Saved forecast'});
 if(savedForecast(forecast))add({date:forecast.targetDate,percent:forecast.estimatedPercent,generatedAt:forecast.generatedAt,modelVersion:forecast.modelVersion,afterOpen:forecast.generatedAfterOpen===true,record:'Saved forecast'});
 const history=morningPredictionRecords(records);
 // Display the requested copy without turning it into a live model observation.
 const source=records.find(row=>row.date==='2026-12-21'&&row.record==='Saved forecast');
 if(source&&sessionExpired('2026-12-23',now)){
  const date='2026-12-23';
  const copy={date,percent:source.percent,record:'5:30 AM PT · Replay',actual:null,error:null,directionCorrect:null};
  const index=history.findIndex(row=>row.date===date);
  if(index>=0)history[index]={...copy,prices:history[index].prices};
  else history.splice(history.filter(row=>row.date>date).length,0,copy);
 }
 const eligible=firstForecastPerSession(records,row=>!row.afterOpen&&!afterOpenForecast(row,row.date));
 const scored=eligible.filter(row=>row.directionCorrect!==null&&sessionExpired(row.date,now));
 const correct=scored.filter(row=>row.directionCorrect).length;
 const accuracy={correct,compared:scored.length,percent:scored.length?100*correct/scored.length:null};
 return {targetDate,next,current,currentClosed:current?sessionExpired(current.targetDate,now):false,latestAttempt:forecast&&!savedForecast(forecast)?forecast:null,records:history,resultRecords:eligible,accuracy};
}

export function createStockPredictionLookup(forecasts,testing,ledger){
 const bySymbol=rows=>{
  const grouped=new Map();
  for(const row of rows||[]){
   if(!grouped.has(row.symbol))grouped.set(row.symbol,[]);
   grouped.get(row.symbol).push(row);
  }
  return grouped;
 };
 const tests=bySymbol(testing?.entries),history=bySymbol(ledger?.records);
 return (symbol,now=new Date())=>stockPredictionView(symbol,forecasts,{entries:tests.get(symbol)},{records:history.get(symbol)},now);
}

export function stockForecastResults(records,stock,now=new Date()){
 const pricesByDate=new Map([...(stock.predictionBaseline||[]),...(stock.history||[])].map(bar=>[
  bar[0],{open:bar[5],high:bar[4],low:bar[3],close:bar[1]}
 ]));
 const validPrice=price=>Number.isFinite(price)&&price>0;
 return records.map(row=>{
  const closed=sessionExpired(row.date,now);
  const prices=closed?(row.prices||pricesByDate.get(row.date)):undefined;
  const trustworthy=prices&&[prices.open,prices.high,prices.low,prices.close].every(validPrice)
   &&prices.low<=Math.min(prices.open,prices.close)&&prices.high>=Math.max(prices.open,prices.close);
  const actual=Number.isFinite(row.actual)?row.actual:
   validPrice(prices?.open)&&validPrice(prices?.close)?(prices.close/prices.open-1)*100:null;
  const targetReached=trustworthy?reachedForecastTarget(row.percent,prices):null;
  return {...row,prices,actual,closed,targetReached,
   error:actual===null?null:Math.abs(row.percent-actual),
   directionCorrect:actual===null?null:Math.sign(row.percent)===Math.sign(actual)};
 });
}

export function stockResultAccuracy(records,stock,now=new Date()){
 const results=stockForecastResults(records,stock,now);
 const reached=results.filter(row=>row.targetReached===true).length;
 const missed=results.filter(row=>row.targetReached===false).length;
 const scored=reached+missed;
 return {reached,scored,percent:scored?100*reached/scored:null};
}
