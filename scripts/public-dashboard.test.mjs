import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,copyFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
const dir=await mkdtemp(join(tmpdir(),'market-dashboard-data-'));
for(const [source,name] of [['github-pages/dashboard-data.mjs','dashboard-data.mjs'],['github-pages/exchange.mjs','exchange.mjs'],['lib/filters.mjs','filters.mjs'],['lib/stock-history.mjs','stock-history.mjs'],['lib/trading-calendar.mjs','trading-calendar.mjs']])await copyFile(source,join(dir,name));
const {parseRanges,movementRows,predictionRows,predictionSessionLabel,stockForecastResults,stockResultAccuracy,searchStocks,indexSearchResult,historyView,testDayView,csvText,stockPredictionView,createStockPredictionLookup,exchangeLabel,tickerLabel}=await import(pathToFileURL(join(dir,'dashboard-data.mjs')).href);
after(()=>rm(dir,{recursive:true,force:true}));
const report={id:'fixture',end:'2026-10-30',filters:{lookbackDays:365}};
const stocks=[{symbol:'APP',name:'AppLovin Corporation',marketCap:30e9,price:110,change:2,history:[['2026-10-29',105,-4,103,108,104,1200],['2026-10-30',110,2,105,112,106,1500]]},
 {symbol:'AAPL',name:'Apple Inc.',marketCap:3e12,price:200,change:-1,history:[['2026-10-30',200,-1,199,202,201,2000]]},
 {symbol:'SMALL',name:'Small Stock',marketCap:1e9,price:10,change:3,history:[['2026-10-30',10,3,9,11,9,100]]}];
const data={report,stocks};

test('volatility uses inclusive cap and movement ranges, absolute returns and the selected calendar window',()=>{
 const filters=parseRanges({minCap:20,maxCap:200,minMove:3,maxMove:3,days:30});const rows=movementRows(data,filters);
 assert.equal(rows.length,1);assert.equal(rows[0].symbol,'APP');assert.equal(rows[0].average,3);assert.equal(rows[0].sessions,2);
 assert.equal(movementRows(data,parseRanges({minCap:20,maxCap:200,minMove:3,maxMove:3,days:1})).length,0);
 assert.equal(stocks[0].average,undefined);assert.throws(()=>parseRanges({minCap:200,maxCap:20}));
});

test('prediction filters retain independent ranges and preserve saved completed-session forecasts',()=>{
 const now=new Date('2026-10-30T12:00:00Z');
 const make=(percent,date='2026-10-30')=>({state:'estimated',forecastModel:'supervised',returnBasis:'open-to-close',targetDate:date,estimatedPercent:percent});
 const forecasts=new Map([['APP',make(-.18)],['AAPL',make(.5)],['SMALL',make(2,'2026-10-29')]]);
 const options={minCap:0,maxCap:4000,minMove:0,maxMove:'',days:30,direction:'negative',minPrediction:-1,maxPrediction:0,availableOnly:true};
 assert.deepEqual(predictionRows(data,forecasts,options,now).map(s=>s.symbol),['APP']);
 assert.deepEqual(predictionRows(data,forecasts,{...options,direction:'all',minPrediction:'',maxPrediction:''},now).map(s=>s.symbol),['SMALL','AAPL','APP']);
 assert.equal(predictionRows(data,forecasts,{...options,direction:'all',minPrediction:'',maxPrediction:'',availableOnly:false},now).length,3);
 assert.throws(()=>predictionRows(data,forecasts,{...options,minPrediction:2,maxPrediction:1},now),/valid minimum/);
});

test('market close keeps today’s forecast visible and stock details retain it without a top-25 ledger record',()=>{
 const now=new Date('2026-10-30T22:00:00Z');
 const forecast={state:'estimated',forecastModel:'supervised',returnBasis:'open-to-close',targetDate:'2026-10-30',estimatedPercent:-.18,generatedAt:'2026-10-30T13:29:59Z'};
 const map=new Map([['APP',forecast]]),options={minCap:0,maxCap:4000,minMove:0,maxMove:'',days:30,availableOnly:true};
 const rows=predictionRows(data,map,options,now);
 assert.equal(rows.length,1);assert.equal(rows[0].completed,true);assert.equal(rows[0].current,false);
 const view=stockPredictionView('APP',map,null,null,now);
 assert.equal(view.current,forecast);assert.equal(view.currentClosed,true);assert.equal(view.next,null);
 assert.equal(view.records[0].percent,-.18);assert.equal(view.records[0].actual,null);
 const absent={symbol:'APP',targetDate:'2026-10-30',lookback:365,returnBasis:'open-to-close',state:'no-signal',reason:'Historical prices unavailable',estimatedPercent:null,generatedAt:forecast.generatedAt};
 const missing=stockPredictionView('APP',new Map([['APP',absent]]),null,{records:[absent]},now);
 assert.equal(missing.latestAttempt.reason,'Historical prices unavailable');assert.equal(missing.records.length,0);
});

test('explore searches all scanned stocks by ticker or company, independent of screener filters',()=>{
 assert.deepEqual(searchStocks(stocks,'apple').map(s=>s.symbol),['AAPL']);
 assert.equal(searchStocks(stocks,'APP')[0].symbol,'APP');
 assert.equal(searchStocks(stocks,'small stock')[0].symbol,'SMALL');
 assert.deepEqual(searchStocks(stocks,'','watchlist',new Set(['SMALL'])).map(s=>s.symbol),['SMALL']);
 assert.deepEqual(searchStocks(stocks,'','decliners').map(s=>s.symbol),['AAPL']);
 assert.equal(searchStocks(stocks,'no-such-stock').length,0);
 assert.equal(searchStocks([{symbol:'SPGI',name:'S&P Global Inc.'}],'S and P Global')[0].symbol,'SPGI');
 assert.equal(searchStocks([{symbol:'BRK.B',name:'Berkshire Hathaway Inc.'}],'brk-b')[0].symbol,'BRK.B');
 assert.equal(indexSearchResult('S and P 500').symbol,'^GSPC');
 assert.equal(indexSearchResult('S&P500').symbol,'^GSPC');
 assert.equal(indexSearchResult('Apple'),null);
});

test('range return uses the known preceding close and preserves volume and missing ranges',()=>{
 const stock={...stocks[0],predictionBaseline:[['2026-10-28',100,0,99,101,100,900]]};
 const view=historyView(stock,report,2);assert.ok(Math.abs(view.returnPercent-10)<1e-10);
 assert.equal(view.baselineDate,'2026-10-28');assert.equal(view.days[0].volume,1200);assert.equal(view.days.length,2);
 assert.equal(historyView({...stock,history:[['2026-10-30',110,2]]},report,1).missingRanges,true);
});

test('testing shows all 25 original stocks and keeps after-open scores separate',()=>{
 const cohort=Array.from({length:25},(_,i)=>({symbol:'S'+i,name:'Stock '+i}));
 const saved={stocks:cohort,entries:[{date:'2026-10-30',symbol:'S0',prediction:{percent:2},actual:{percent:-1},lateForecasts:[{percent:-1,generatedAt:'2026-10-30T16:00:00Z'}]}]};
 const morning=testDayView(saved,'2026-10-30'),late=testDayView(saved,'2026-10-30','late');
 assert.equal(morning.rows.length,25);assert.equal(late.rows.length,25);assert.equal(morning.compared,1);assert.equal(morning.correct,0);assert.equal(morning.mae,3);
 assert.equal(late.correct,1);assert.equal(late.mae,0);assert.equal(morning.rows[1].prediction,undefined);assert.equal(saved.entries[0].prediction.percent,2);
});

test('CSV preserves numeric returns and escapes spreadsheet formulas in external strings',()=>{
 const value=csvText(['Ticker','Return'],[['=BAD()',-.18],['Name "quoted"',.09]]);
 assert.ok(value.includes('"\'=BAD()"'));assert.ok(value.includes('"-0.18"'));assert.ok(value.includes('Name ""quoted""'));
});

test('dashboard exposes four separate accessible sections and a complete explore/history route',async()=>{
 const html=await readFile('github-pages/index.html','utf8');
 for(const section of ['volatility','predictions','explore','testing'])assert.match(html,new RegExp('id="panel-'+section+'"'));
 assert.match(html,/id="volatilityFilters"/);assert.match(html,/id="predictionFilters"/);assert.match(html,/id="stockSearch" type="search"/);assert.match(html,/id="newOrder"/);
 assert.match(html,/href="#testing"/);assert.match(html,/Skip to content/);
 const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);assert.equal(new Set(ids).size,ids.length);
});

test('stock details keep only the first morning prediction per day and require the exact next-session forecast',()=>{
 const now=new Date('2026-11-01T18:00:00Z'),forecast={symbol:'APP',state:'estimated',returnBasis:'open-to-close',forecastModel:'supervised',sessionMode:'current-or-next',targetDate:'2026-11-02',estimatedPercent:1.2};
 const prediction={percent:-2,generatedAt:'2026-10-30T12:00:00Z',modelVersion:'v10'};
 const testing={entries:[{symbol:'APP',date:'2026-10-30',prediction,actual:{percent:-1},lateForecasts:[{percent:0.5,generatedAt:'2026-10-30T17:00:00Z',modelVersion:'v10'}]}]};
 const ledger={records:[{symbol:'APP',targetDate:'2026-10-30',lookback:365,returnBasis:'open-to-close',estimatedPercent:-2,actualPercent:-1,generatedAt:prediction.generatedAt,modelVersion:'v10'},
 {symbol:'APP',targetDate:'2026-10-29',lookback:365,returnBasis:'open-to-close',estimatedPercent:0,actualPercent:null},
 {symbol:'APP',targetDate:'2026-10-28',lookback:30,returnBasis:'scan-to-close',estimatedPercent:9},
 {symbol:'OTHER',targetDate:'2026-10-30',lookback:365,returnBasis:'open-to-close',estimatedPercent:9}]};
 const view=stockPredictionView('APP',new Map([['APP',forecast]]),testing,ledger,now);
 assert.equal(view.targetDate,'2026-11-02');assert.equal(view.next,forecast);assert.equal(view.records.length,1);
 assert.equal(view.records.find(r=>r.record==='5 AM scan').error,1);
 assert.equal(view.records[0].percent,-2);assert.equal(view.records[0].directionCorrect,true);
 assert.equal(stockPredictionView('APP',new Map([['APP',{...forecast,targetDate:'2026-10-30'}]]),null,null,now).next,null);
 assert.equal(stockPredictionView('UNKNOWN',new Map(),testing,ledger,now).records.length,0);
 const duringSession=stockPredictionView('APP',new Map([['APP',forecast]]),null,null,new Date('2026-11-02T17:00:00Z'));
 assert.equal(duringSession.targetDate,'2026-11-03');assert.equal(duringSession.next,null);assert.equal(duringSession.current,forecast);
 const nextDay={...forecast,targetDate:'2026-11-03'};
 const savedToday={records:[{symbol:'APP',targetDate:'2026-11-02',lookback:365,returnBasis:'open-to-close',estimatedPercent:-.7,actualPercent:-1,generatedAt:'2026-11-02T14:29:59Z'}]};
 const afterClose=stockPredictionView('APP',new Map([['APP',nextDay]]),null,savedToday,new Date('2026-11-02T23:00:00Z'));
 assert.equal(afterClose.next,nextDay);assert.equal(afterClose.current.estimatedPercent,-.7);assert.equal(afterClose.currentClosed,true);assert.equal(afterClose.records[0].actual,-1);
});

test('exchange labels use recorded listing metadata and distinguish NASDAQ from NYSE',()=>{
 for(const name of ['NASDAQ','NASDAQGS','NMS','NGM','NCM'])assert.equal(exchangeLabel({exchange:name}),'NASDAQ');
 for(const name of ['NYSE','NYQ','New York Stock Exchange'])assert.equal(exchangeLabel({exchange:name}),'NYSE');
 assert.equal(tickerLabel({symbol:'AAPL',exchange:'NMS'}),'AAPL · NASDAQ');
 assert.equal(tickerLabel({symbol:'IBM',exchange:'NYSE'}),'IBM · NYSE');
 assert.equal(exchangeLabel({symbol:'UNKNOWN'}),'Exchange unavailable');
});


test('morning history applies to every symbol, respects Pacific daylight saving, and ignores later scans',()=>{
 const row=(symbol,date,generatedAt,estimatedPercent)=>({symbol,targetDate:date,generatedAt,estimatedPercent,lookback:365,returnBasis:'open-to-close'});
 for(const symbol of ['APP','AAPL','SMALL']){
  const ledger={records:[
   row(symbol,'2026-10-30','2026-10-30T20:05:00Z',9),
   row(symbol,'2026-10-30','2026-10-30T12:20:00Z',2),
   row(symbol,'2026-10-30','2026-10-30T12:05:00Z',1),
   row(symbol,'2026-10-30','2026-10-30T11:59:00Z',8),
   row(symbol,'2026-11-02','2026-11-02T13:05:00Z',3),
   row(symbol,'2026-11-02','2026-11-02T12:59:00Z',7),
   row(symbol,'2026-11-03','2026-11-03T21:00:00Z',6),
   row(symbol,'2026-11-04','2026-11-04T13:05:00Z',null),
  ]};
  const before=JSON.stringify(ledger);
  const view=stockPredictionView(symbol,new Map(),null,ledger,new Date('2026-11-10T23:00:00Z'));
  assert.deepEqual(view.records.map(r=>[r.date,r.percent]),[['2026-11-02',3],['2026-10-30',1]]);
  assert.equal(JSON.stringify(ledger),before);
 }
});

test('general predictions retain November 18 records and reject late estimates from November 19',()=>{
 const forecast={state:'estimated',forecastModel:'supervised',returnBasis:'open-to-close',estimatedPercent:1};
 const options={minCap:20,maxCap:200,days:30,availableOnly:true};
 const historical=new Map([['APP',{...forecast,targetDate:'2026-11-18',generatedAt:'2026-11-18T16:32:00Z'}]]);
 const late=new Map([['APP',{...forecast,targetDate:'2026-11-19',generatedAt:'2026-11-19T14:30:00Z'}]]);
 const now=new Date('2026-11-19T17:00:00Z');
 assert.equal(predictionRows(data,historical,options,now).length,1);
 assert.equal(predictionRows(data,late,options,now).length,0);
 assert.equal(stockPredictionView('APP',late,null,null,now).current,null);
});

test('the predictions heading shows saved session dates once and omits unavailable rows',()=>{
 const rows=[{available:true,forecast:{targetDate:'2026-11-19'}},{available:true,forecast:{targetDate:'2026-11-19'}},{available:false,forecast:{targetDate:'2026-11-20'}}];
 assert.equal(predictionSessionLabel(rows),'Predicted for 19 Nov');
 assert.equal(predictionSessionLabel([...rows,{available:true,forecast:{targetDate:'2026-11-20'}}]),'Predicted for 19 Nov and 20 Nov');
 assert.equal(predictionSessionLabel([{available:false}]),'');
});

test('the predictions heading shows the saved generation time in Pacific time',()=>{
 const forecasts=[{available:true,forecast:{targetDate:'2026-11-19',generatedAt:'2026-11-19T13:46:00Z'}}];
 assert.equal(predictionSessionLabel(forecasts,'2026-11-20T13:00:00Z'),'Predicted for 19 Nov at 5:46 AM Pacific');
 assert.equal(predictionSessionLabel([{available:true,forecast:{targetDate:'2026-07-08'}}],'2026-07-08T12:05:00Z'),'Predicted for 8 Jul at 5:05 AM Pacific');
});

test('direction accuracy covers the full pre-open archive and excludes missing forecasts and actuals',()=>{
 const row=(symbol,targetDate,generatedAt,estimatedPercent,actualPercent)=>({symbol,targetDate,generatedAt,estimatedPercent,actualPercent,lookback:365,returnBasis:'open-to-close',modelVersion:'v10'});
 const ledger={records:[
  row('APP','2026-11-19','2026-11-19T13:40:00Z',1,2),
  row('APP','2026-11-19','2026-11-19T13:50:00Z',-1,2),
  row('APP','2026-11-18','2026-11-18T13:50:00Z',1,-1),
  row('APP','2026-11-17','2026-11-17T15:00:00Z',1,1),
  row('APP','2026-11-16','2026-11-16T13:44:00Z',1,null),
  {...row('APP','2026-11-13','2026-11-13T13:42:00Z',null,2),state:'no-signal',reason:'History missing'},
  row('APP','2026-11-12','2026-11-12T02:00:00Z',-2,-1),
  row('APP','2026-11-12','2026-11-12T13:45:00Z',2,-1),
  row('APP','2026-11-20','2026-11-20T13:44:00Z',1,1),
  row('AAPL','2026-11-19','2026-11-19T13:40:00Z',-1,-2),
 ]};
 const testing={entries:[{symbol:'APP',date:'2026-11-19',prediction:{percent:1,generatedAt:'2026-11-19T13:40:00Z',modelVersion:'v10'}}]};
 const now=new Date('2026-11-20T18:00:00Z');
 assert.deepEqual(stockPredictionView('APP',new Map(),testing,ledger,now).accuracy,{correct:2,compared:3,percent:100*2/3});
 assert.deepEqual(stockPredictionView('AAPL',new Map(),testing,ledger,now).accuracy,{correct:1,compared:1,percent:100});
 assert.deepEqual(stockPredictionView('MSFT',new Map(),testing,ledger,now).accuracy,{correct:0,compared:0,percent:null});
 const lookup=createStockPredictionLookup(new Map(),testing,ledger);
 for(const symbol of ['APP','AAPL','MSFT']){
  assert.deepEqual(lookup(symbol,now),stockPredictionView(symbol,new Map(),testing,ledger,now));
 }
});

test('directional accuracy is immediately beside the prediction column',async()=>{
 const html=await readFile('github-pages/index.html','utf8');
 assert.match(html,/<th>Predicted Change<\/th><th>Result Accuracy<\/th>/);
});

test('cohort result checks the session high or low against the forecast threshold',()=>{
 const date='2026-11-19';
 const cases=[
  ['UP_HIT',1,99,98,101,true],
  ['UP_MISS',1,100.5,99,100.5,false],
  ['DOWN_HIT',-1,101,99,102,true],
  ['DOWN_MISS',-1,99.5,99.5,101,false],
  ['MISSING_RANGE',1,101,99,null,null],
  ['NO_FORECAST',null,101,99,102,null],
  ['FLAT',0,100,99,101,null],
 ];
 const data={stocks:cases.map(([symbol])=>({symbol})),entries:cases.map(([symbol,percent,close])=>({symbol,date,prediction:percent===null?null:{percent},actual:{percent:close-100}}))};
 const stocks=new Map(cases.map(([symbol,,close,low,high])=>[symbol,{history:[[date,close,0,low,high,100]]}]));
 data.entries.find(entry=>entry.symbol==='DOWN_HIT').actual=null;
 data.entries.find(entry=>entry.symbol==='UP_HIT').actual.range={open:100,high:101,low:98};
 stocks.delete('UP_HIT');
 const view=testDayView(data,date,'morning',stocks,new Date('2026-11-19T22:00:00Z'));
 assert.deepEqual(view.rows.map(row=>row.targetReached),cases.map(row=>row[5]));
 assert.equal(view.rows[0].directionCorrect,false);
 assert.equal(view.targetsReached,2);
 assert.equal(view.targetsChecked,4);
 assert.equal(testDayView(data,date,'morning',stocks,new Date('2026-11-19T18:00:00Z')).rows[0].targetReached,null);
});

test('stock prediction history shows O/H/L/C and scores the full regular-session range',()=>{
 const records=[
  {date:'2026-11-18',percent:1,actual:-1},
  {date:'2026-11-19',percent:-1,actual:null,prices:{open:100,high:102,low:99.5,close:101}},
  {date:'2026-11-20',percent:1,actual:null},
  {date:'2026-11-23',percent:-1,actual:null},
 ];
 const stock={history:[['2026-11-18',99,0,98,101,100],['2026-11-20',100,0,98,99,100],['2026-11-23',99,0,98,101,100]]};
 const results=stockForecastResults(records,stock,new Date('2026-11-23T18:00:00Z'));
 assert.deepEqual(results[0].prices,{open:100,high:101,low:98,close:99});
 assert.deepEqual(results.map(r=>r.targetReached),[true,false,null,null]);
 assert.deepEqual(results.map(r=>r.closed),[true,true,true,false]);
 assert.equal(results[0].actual,-1);
 assert.ok(Math.abs(results[1].actual-1)<1e-9);
 assert.equal(results[3].prices,undefined);
});

test('result accuracy counts touched targets and excludes unscored sessions',()=>{
 const prices={open:100,high:102,low:98,close:99};
 const records=[{date:'2026-11-23',percent:2,prices},{date:'2026-11-24',percent:-3,prices},
  {date:'2026-11-25',percent:1},{date:'2026-11-27',percent:1,prices}];
 const now=new Date('2026-11-27T16:00:00Z');
 assert.deepEqual(stockResultAccuracy(records,{},now),{reached:1,scored:2,percent:50});
});

test('mobile indexes preserve movement filters and result accuracy without embedding history',async()=>{
 const {writeFile,mkdir}=await import('node:fs/promises');
 const {execFileSync}=await import('node:child_process');
 const {gunzipSync}=await import('node:zlib');
 await mkdir(join(dir,'predictions'));
 const source={report:{...report,filters:{lookbackDays:30}},stocks};
 const saved={symbol:'APP',targetDate:'2026-10-30',generatedAt:'2026-10-30T12:30:00Z',lookback:365,state:'estimated',estimatedPercent:1,returnBasis:'open-to-close',forecastModel:'supervised'};
 const ledger={records:[saved]};
 const table={reportId:'fixture',rows:[saved]};
 for(const [name,value] of Object.entries({data:source,predictions:table,'predictions/365':table,'testing-results':{entries:[]},'prediction-history':ledger})){
  await writeFile(join(dir,name+'.json'),JSON.stringify(value));
 }
 execFileSync(process.execPath,['scripts/build-mobile.mjs',dir]);
 const summary=JSON.parse(await readFile(join(dir,'summary.json')));
 const chunk=async key=>JSON.parse(gunzipSync(await readFile(join(dir,'mobile',summary.version,key+'.gz'))));
 assert.deepEqual((await chunk(0)).stock,stocks[0]);
 assert.deepEqual((await chunk(0)).ledger,ledger);
 assert.equal(summary.stocks[0].history,undefined);
 const full=stockPredictionView('APP',new Map([['APP',saved]]),{entries:[]},ledger);
 assert.deepEqual(summary.stocks[0].accuracy,stockResultAccuracy(full.resultRecords,stocks[0]));
 for(const days of [1,2,30]){
  const filters=parseRanges({days,minCap:0,maxCap:5000});
  if(days!==30)summary.metrics=await chunk('days-'+days);
  const values=r=>r.map(s=>[s.symbol,s.average,s.change,s.sessions]);
  assert.deepEqual(values(movementRows(summary,filters)),values(movementRows(source,filters)));
 }
});
