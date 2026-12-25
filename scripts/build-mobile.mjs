// Generate disposable read-only indexes. Source files remain unchanged.
import {readFileSync,writeFileSync,mkdirSync,copyFileSync} from 'node:fs';
import {gzipSync} from 'node:zlib';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';
const site=resolve(process.argv[2]||'public-site');
const {stockResultAccuracy,stockPredictionView}=await import(pathToFileURL(site+'/dashboard-data.mjs'));
const read=name=>JSON.parse(readFileSync(site+'/'+name+'.json','utf8'));
const {report,stocks}=read('data'),meta=read('predictions'),table=read('predictions/365');
const tests=read('testing-results'),ledger=read('prediction-history');
if(!stocks.length||!Array.isArray(ledger.records)||!meta.reportId||table.reportId!==meta.reportId)throw Error('Incomplete or mismatched forecast snapshot');
const version=randomUUID(),dir=site+'/mobile/'+version;
mkdirSync(dir,{recursive:true});
copyFileSync('github-pages/mobile.mjs',site+'/mobile.mjs');
const zip=(name,value)=>writeFileSync(dir+'/'+name+'.gz',gzipSync(JSON.stringify(value),{level:3}));
function group(rows){
 const index=new Map();
 for(const row of rows){
  if(!index.has(row.symbol))index.set(row.symbol,[]);
  index.get(row.symbol).push(row);
 }
 return index;
}
const entries=group(tests.entries),records=group(ledger.records);
const forecasts=new Map(table.rows.map(f=>[f.symbol,f]));
const now=new Date(),limit=report.filters.lookbackDays,normal=Math.min(30,limit);
const pick=(row,keys)=>Object.fromEntries(keys.split(' ').map(k=>[k,row[k]]));
const summary={version,normal,report:pick(report,'id end createdAt filters total scanned sources marketNews'),errors:report.errors?.length||0,
 metadata:pick(meta,'reportId generatedAt modelVersion'),stocks:[]};
const windows=Array.from({length:limit+1},()=>[]);
const end=Date.parse(report.end);
for(const [id,stock] of stocks.entries()){
 const {symbol,history}=stock,f=forecasts.get(symbol);
 const testing={entries:entries.get(symbol)||[]},saved={records:records.get(symbol)||[]};
 const view=stockPredictionView(symbol,forecasts,testing,saved,now);
 const accuracy=stockResultAccuracy(view.resultRecords,stock,now);
 zip(id,{stock,testing,ledger:saved});
 const moves=history.filter(d=>Number.isFinite(d[2])&&d[0]<=report.end).map(d=>[1+(end-Date.parse(d[0]))/86400000,d[2]]);
 let count=0,metric=null;
 for(let days=1;days<=limit;days++){
  const previous=count;
  while(count<moves.length&&moves[moves.length-count-1][0]<=days)count++;
  if(count!==previous){
   let total=0;
   for(let i=moves.length-count;i<moves.length;i++)total+=Math.abs(moves[i][1]);
   metric=[total/count,count];
  }
  windows[days].push(metric);
 }
 const compact=pick(stock,'symbol name exchange exchangeShortName price marketCap low30 high30 change');
 compact.move=windows[normal][id];
 compact.lastMove=moves.at(-1)?.[1];
 compact.accuracy=accuracy;
 compact.id=id;
 if(f)compact.forecast=pick(f,'state estimatedPercent targetDate generatedAt generatedAfterOpen sessionMode returnBasis forecastModel reason modelVersion');
 summary.stocks.push(compact);
}
for(let days=1;days<=limit;days++)if(days!==normal)zip('days-'+days,windows[days]);
zip('trends',stocks.map(s=>s.history.slice(-30).map(d=>d[1])));
const json=JSON.stringify(summary);
console.log('Summary bytes',Buffer.byteLength(json),'stocks',stocks.length);
if(Buffer.byteLength(json)>9500000)throw Error('Mobile summary exceeds size budget');
writeFileSync(site+'/summary.json',json);
