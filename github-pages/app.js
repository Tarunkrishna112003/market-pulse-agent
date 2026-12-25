import {request as fetchJSON,part} from './mobile.mjs';
import './orders.mjs?v=6';
import {parseRanges,movementRows,predictionRows,predictionSessionLabel,searchStocks,indexSearchResult,historyView,stockForecastResults,savedForecast,csvText,createStockPredictionLookup,exchangeLabel,tickerLabel} from './dashboard-data.mjs?v=mobile-1';
import {sparkline,priceChart} from './dashboard-chart.mjs';

const $=id=>document.getElementById(id);
const state={data:null,metadata:null,forecasts:new Map(),testing:null,ledger:null,getStockPrediction:null,volatility:[],predictions:[],explore:[],volShown:50,predShown:50,exploreShown:50,mode:'all',historyShown:60,watchlist:new Set(),detailTabs:new Map()};
try{state.watchlist=new Set(JSON.parse(localStorage.getItem('market-pulse-watchlist')||'[]'))}catch{}
const labels={volatility:['Volatility report','Find the movement that fits your range.'],predictions:['Stock predictions','A separate view of the model’s forecasts, on your terms.'],explore:['Explore stocks','A familiar name. A new discovery. A year of perspective.'],testing:['Testing results','Record your buys, short sells, and exits.']};
const fmt={money:n=>Number.isFinite(n)?n.toLocaleString('en-US',{style:'currency',currency:'USD',minimumFractionDigits:2,maximumFractionDigits:2}):'—',pct:n=>Number.isFinite(n)?`${n>=0?'+':''}${n.toFixed(2)}%`:'—',cap:n=>Number.isFinite(n)?n>=1e12?'$'+(n/1e12).toFixed(2)+'T':'$'+(n/1e9).toFixed(2)+'B':'—',number:n=>Number.isFinite(n)?n.toLocaleString('en-US'):'—'};
function time(value){const d=new Date(value);return Number.isFinite(d.getTime())?d.toLocaleString('en-US',{timeZone:'America/Los_Angeles',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})+' Pacific':'Time unavailable'}
function el(tag,text,cls){const n=document.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;return n;}
function append(parent,...children){parent.append(...children);return parent;}
function button(text,cls,action){const n=el('button',text,cls);n.type='button';if(action)n.addEventListener('click',action);return n;}
function notice(message,error=false){$('globalStatus').textContent=message;$('globalStatus').className='notice'+(error?' error':'');$('globalStatus').hidden=!message;}
function formValues(form){const values=Object.fromEntries(new FormData(form));if(form.elements.namedItem('availableOnly'))values.availableOnly=form.elements.namedItem('availableOnly').checked;return values;}
function exchangeBadge(stock){const label=exchangeLabel(stock),badge=el('span',label,'exchange-badge');badge.setAttribute('aria-label',label==='Exchange unavailable'?label:'Listed on '+label);return badge;}
function companyCell(stock,source='explore'){const box=el('div',null,'company-cell'),mark=el('span',stock.symbol.slice(0,2),'stock-monogram'),text=el('div'),link=el('a',stock.symbol,'company-link');link.href='#explore/'+encodeURIComponent(stock.symbol)+'?from='+source;append(text,append(el('div',null,'ticker-line'),link,exchangeBadge(stock)),el('div',stock.name||stock.symbol,'company-name'));return append(box,mark,text);}
function cell(text,cls){return el('td',text,cls);}
function emptyRow(target,columns,message){const tr=el('tr',null,'table-empty'),td=cell(message);td.colSpan=columns;append(tr,td);target.append(tr);}
function download(headers,rows,name){const url=URL.createObjectURL(new Blob([csvText(headers,rows)],{type:'text/csv;charset=utf-8'})),a=el('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
function readRoute(){const raw=location.hash.slice(1);if(raw==='mainContent')return null;const [path,query='']=raw.split('?'),[part,symbol]=path.split('/');return {section:Object.hasOwn(labels,part)?part:'volatility',symbol:symbol?decodeURIComponent(symbol):null,days:Number(new URLSearchParams(query).get('days')||365),from:['volatility','predictions','testing','explore'].includes(new URLSearchParams(query).get('from'))?new URLSearchParams(query).get('from'):'explore'};}
function closeMenu(){document.body.classList.remove('menu-open');$('menuButton').setAttribute('aria-expanded','false');$('navBackdrop').hidden=true;}
function route(){
 const r=readRoute();if(!r)return;
 for(const key of Object.keys(labels))$('panel-'+key).hidden=key!==r.section;
 for(const link of document.querySelectorAll('[data-section]')){if(link.dataset.section===r.section)link.setAttribute('aria-current','page');else link.removeAttribute('aria-current');}
 $('breadcrumb').textContent=labels[r.section][0];$('pageTitle').textContent=labels[r.section][0];$('pageDescription').textContent=labels[r.section][1];document.title=labels[r.section][0]+' · Market Pulse';
 $('overviewStats').hidden=r.section==='testing'||r.section==='explore'&&Boolean(r.symbol);$('newsSection').hidden=r.section==='testing'||r.section==='explore'&&Boolean(r.symbol);closeMenu();
 if(!state.data)return;
 if(r.section==='volatility')renderVolatility();
 if(r.section==='predictions')renderPredictions();
 if(r.section==='explore'){if(r.symbol)renderDetail(r.symbol,r.days,r.from);else renderExplore();}
 document.body.dataset.section=r.section;
}
function summaryCard(label,value,foot,icon){const box=el('div',null,'summary-card');append(box,el('span',label,'summary-label'),el('div',value,'summary-value'),el('div',foot,'summary-foot'));if(icon)box.append(el('span',icon,'summary-icon'));return box;}
function renderStats(section){
 const target=$('overviewStats');target.replaceChildren();const report=state.data.report,available=state.available;
 append(target,summaryCard('Scanned universe',fmt.number(state.data.stocks.length),'Stocks with usable histories','▥'),summaryCard(section==='explore'?'Matching your search':'Matching your range',fmt.number(section==='predictions'?state.predictions.length:section==='explore'?state.explore.length:state.volatility.length),section==='predictions'?'Current prediction filters':section==='explore'?'Current explore search':'Current volatility filters','⌁'),summaryCard('Saved model forecasts',fmt.number(available),'Recorded in this snapshot','↗'),summaryCard('History available',report.filters.lookbackDays+' days','Calendar-day scan coverage','◷'));
}
const pendingRanges=new Map();
async function rangeData(prefix){
 const days=parseRanges(formValues($(prefix+'Filters'))).lookbackDays;
 if(days>state.data.report.filters.lookbackDays)throw Error('Choose a shorter lookback.');
 if(days===state.data.normal)return state.data;
 $(prefix+'FilterNote').textContent='Loading movement averages…';
 const metrics=await part(state.data,'days-'+days);
 return {...state.data,metrics};
}
async function renderVolatility(){
 const token=Symbol();pendingRanges.set('volatility',token);
 try{const data=await rangeData("volatility");if(pendingRanges.get("volatility")!==token)return;const options=formValues($('volatilityFilters'));state.volFilters=parseRanges(options);state.volatility=movementRows(data,state.volFilters);$('volatilityFilterNote').textContent='The day filter changes historical movement statistics, not model training.';}
 catch(error){$('volatilityFilterNote').textContent=error.message;return;}
 const rows=state.volatility,target=$('volatilityRows');target.replaceChildren();
 for(const stock of rows.slice(0,state.volShown)){const tr=el('tr');append(tr,append(cell(),companyCell(stock,'volatility')),cell(fmt.money(stock.price)),append(cell(),el('span',fmt.pct(stock.change),'move-pill'+(stock.change<0?' negative':''))),cell(stock.average.toFixed(2)+'%','volatility-value'),cell(fmt.cap(stock.marketCap)),cell(fmt.money(stock.low30)),cell(fmt.money(stock.high30)));target.append(tr);}
 if(!rows.length)emptyRow(target,7,'No stocks match these ranges. Try widening the market-cap or movement filters.');
 $('volatilityCount').textContent=fmt.number(rows.length);$('volatilitySummary').textContent=`Average absolute daily movement over ${state.volFilters.lookbackDays} calendar days · largest first`;
 $('volatilityPageInfo').textContent=`Showing ${Math.min(state.volShown,rows.length)} of ${fmt.number(rows.length)} matching stocks`;$('volatilityMore').hidden=state.volShown>=rows.length;
 $('volatilityTopCsv').disabled=!rows.length;$('volatilityAllCsv').disabled=!rows.length;renderStats('volatility');
}
async function renderPredictions(){
 const token=Symbol();pendingRanges.set('prediction',token);
 try{const data=await rangeData("prediction");if(pendingRanges.get("prediction")!==token)return;state.predictions=predictionRows(data,showDecemberReplay&&decemberReplay?decemberReplay.forecasts:state.forecasts,formValues($('predictionFilters')),new Date(),{replay:Boolean(showDecemberReplay&&decemberReplay)});$('predictionFilterNote').textContent='Saved forecasts remain visible after the session closes. Each forecast targets the displayed trading day’s full open-to-close change.';}
 catch(error){$('predictionFilterNote').textContent=error.message;return;}
 const rows=state.predictions,target=$('predictionRows');target.replaceChildren();
 for(const stock of rows.slice(0,state.predShown)){
  const tr=el('tr'),f=stock.forecast,pred=cell();
  if(stock.available)pred.append(el('span',fmt.pct(f.estimatedPercent),'prediction-number '+(f.estimatedPercent>=0?'positive':'negative')));
  else{pred.append(el('span',f?.state==='estimated'?'Forecast expired':'Unavailable','unavailable-label'));pred.title=f?.reason||'No usable forecast for the current or next session.';}
  const {percent,reached,scored}=stock.accuracy,accuracy=cell();
  if(scored)append(accuracy,el('strong',percent.toFixed(1)+'%'),el('small',`${fmt.number(reached)} of ${fmt.number(scored)} reached`));
  else{accuracy.textContent='—';accuracy.title='No scored pre-open forecasts';}
  append(tr,append(cell(),companyCell(stock,'predictions')),cell(fmt.money(stock.price)),pred,accuracy,cell(stock.average.toFixed(2)+'%'),cell(fmt.cap(stock.marketCap)));target.append(tr);
 }
 if(!rows.length)emptyRow(target,6,'No saved forecasts match these ranges. Widen the filters or turn off “Saved forecasts only” to see stocks without a forecast.');
 const session=$('predictionSession');session.textContent=showDecemberReplay&&decemberReplay?'Dec 2 replay · 5:00 AM Pacific data cutoff · Generated '+time(decemberReplay.generatedAt):predictionSessionLabel(rows,state.metadata?.generatedAt);session.hidden=!session.textContent;
 $('predictionCount').textContent=fmt.number(rows.length);
 $('predictionPageInfo').textContent=`Showing ${Math.min(state.predShown,rows.length)} of ${fmt.number(rows.length)} matching stocks`;$('predictionMore').hidden=state.predShown>=rows.length;$('predictionCsv').disabled=!rows.length;renderStats('predictions');
}
function renderSectionSearch(section){
 const prefix=section==='predictions'?'prediction':'volatility',query=$(prefix+'Search').value.trim(),target=$(prefix+'SearchResults');target.replaceChildren();target.hidden=!query;
 if(!query){$(prefix+'SearchStatus').textContent='';return;}
 const rows=searchStocks(state.data.stocks,query,'all',state.watchlist),index=indexSearchResult(query);
 if(index){const link=el('a',null,'stock-search-result');link.href=index.url;link.target='_blank';link.rel='noopener noreferrer';append(link,append(el('div'),el('strong',index.name),el('span',index.symbol+' · Market index','company-name')),el('span','View index on Yahoo Finance ↗'));target.append(link);}
 $(prefix+'SearchStatus').textContent=index?'S&P 500 is a market index. Its quote opens on Yahoo Finance; this dashboard stores forecasts for individual scanned stocks.':rows.length?`${fmt.number(rows.length)} matching stocks${rows.length>20?' · showing the first 20; refine your search for more specific results':''}`:'No stock found in the latest scan. Try another ticker or company name.';
 for(const stock of rows.slice(0,20)){
  const link=el('a',null,'stock-search-result');link.href='#explore/'+encodeURIComponent(stock.symbol)+'?from='+section;
  append(link,append(el('div'),append(el('div',null,'ticker-line'),el('strong',stock.symbol),exchangeBadge(stock)),el('span',stock.name||stock.symbol,'company-name')),append(el('div',null,'search-result-quote'),el('strong',fmt.money(stock.price)),el('span',fmt.pct(stock.change)+' latest daily change',stock.change>=0?'positive':'negative')));target.append(link);
 }
}
function renderStockForecasts(stock,target){
 const view=state.getStockPrediction(stock.symbol),box=el('section',null,'surface stock-forecast-section');box.setAttribute('aria-label','Stock predictions');
 append(box,append(el('div',null,'surface-heading'),append(el('div'),append(el('h2','Predictions for '+stock.symbol,'ticker-line'),exchangeBadge(stock)),el('p','Saved model forecasts · full-session open-to-close changes'))));
 const cards=el('div',null,'stock-forecast-cards'),next=el('div',null,'stock-forecast-card');
 append(next,el('span','Next trading session · '+view.targetDate,'summary-label'),el('strong',view.next?fmt.pct(view.next.estimatedPercent):'Not available',view.next?(view.next.estimatedPercent>=0?'positive':'negative'):''));
 next.append(el('p',view.next?'Generated '+time(view.next.generatedAt||state.metadata?.generatedAt)+' · '+(view.next.generatedAfterOpen?'After-open update':'Before-open forecast'):'Awaiting the next-session forecast refresh. Last model update: '+time(state.metadata?.generatedAt)+'.'));
 if(view.next)next.append(el('small',view.next.modelVersion||state.metadata?.modelVersion||''));cards.append(next);
 const {correct,compared,percent}=view.accuracy,accuracy=el('div',null,'stock-forecast-card stock-direction-accuracy');
 append(accuracy,el('span','Directional accuracy','summary-label'),el('strong',percent===null?'—':percent.toFixed(1)+'%'),
  el('p',compared?`${fmt.number(correct)} of ${fmt.number(compared)} scored pre-open forecasts got the direction right.`:'No saved pre-open forecasts with a recorded outcome.'));
 accuracy.append(el('small','Full saved history · one forecast per session'));
 cards.append(accuracy);
 if(view.latestAttempt){const missing=el('div',null,'stock-forecast-card');append(missing,el('span','Latest forecast attempt · '+(view.latestAttempt.targetDate||'Session unavailable'),'summary-label'),el('strong','Unavailable'),el('p',view.latestAttempt.reason||'No usable forecast was generated for this stock.'));cards.append(missing)}
 if(view.current){const current=el('div',null,'stock-forecast-card');append(current,el('span',(view.currentClosed?'Today’s completed session · ':'Current session · ')+view.current.targetDate,'summary-label'),el('strong',fmt.pct(view.current.estimatedPercent),view.current.estimatedPercent>=0?'positive':'negative'),el('p','Generated '+time(view.current.generatedAt||state.metadata?.generatedAt)+(view.current.generatedAfterOpen?' · After-open update':'')));cards.append(current)}
 const replay=decemberReplay?.forecasts.get(stock.symbol);
 if(showDecemberReplay&&replay){
  const card=el('div',null,'stock-forecast-card');
  append(card,el('span','December 2 forecast replay','summary-label'),el('strong',fmt.pct(replay.estimatedPercent)),
   el('p',replay.reason||'5:00 AM Pacific data cutoff · Generated '+time(replay.generatedAt)));
  cards.prepend(card);
 }
 box.append(cards);append(box,append(el('div',null,'surface-heading'),append(el('div'),el('h3','Previous predictions'),el('p','One saved forecast per session. Result uses the regular-session high for positive targets and the low for negative targets. Actual change uses the close.'))));
 const records=[...view.records];
 if(Number.isFinite(replay?.estimatedPercent)&&!records.some(row=>row.date===replay.targetDate)){
  records.push({date:replay.targetDate,record:'December 2 replay',percent:replay.estimatedPercent});
  records.sort((a,b)=>b.date.localeCompare(a.date));
 }
 const history=stockForecastResults(records,stock);
 const wrap=el('div',null,'table-wrap'),table=el('table'),head=el('thead'),hr=el('tr');
 for(const title of ['Trading day','Forecast record','Predicted change','Open','High','Low','Close','Actual change','Error · pts','Direction','Result'])hr.append(el('th',title));
 head.append(hr);table.append(head);const body=el('tbody');body.id='stockPredictionHistory';
 for(const row of history){
  const tr=el('tr');
  const status=row.targetReached===true?'Reached':row.targetReached===false?'Not reached':!row.closed?'Awaiting close':row.percent===0?'No directional target':'Price range unavailable';
  const prices=['open','high','low','close'].map(key=>cell(fmt.money(row.prices?.[key])));
  append(tr,cell(row.date),cell(row.record),cell(fmt.pct(row.percent),row.percent>=0?'positive':'negative'),...prices,
   cell(fmt.pct(row.actual),row.actual>=0?'positive':'negative'),cell(row.error===null?'—':row.error.toFixed(2)),
   cell(row.directionCorrect===null?'Pending actual':row.directionCorrect?'Correct':'Wrong',row.directionCorrect===null?'':row.directionCorrect?'positive':'negative'),
   append(cell(),el('span',status,'result-pill '+(row.targetReached===false?'wrong':row.targetReached===null?'pending':''))));
  body.append(tr);
 }
 if(!history.length)emptyRow(body,11,'No saved previous predictions for this stock. Select Daily price to see recorded prices.');
 table.append(body);wrap.append(table);box.append(wrap);
 box.append(el('p',`${view.records.length} saved records. ${state.ledger?'':'Published prediction history could not be loaded; only available testing records are shown. '}${state.testing?'':'Testing records could not be loaded. '}Missing actual moves stay pending. These records may use different model versions.`,'field-note'));target.append(box);
}
function toggleWatch(symbol){if(state.watchlist.has(symbol))state.watchlist.delete(symbol);else state.watchlist.add(symbol);try{localStorage.setItem('market-pulse-watchlist',JSON.stringify([...state.watchlist]))}catch{}route();}
function watchButton(symbol,full=false){const selected=state.watchlist.has(symbol);const n=button(full?(selected?'★ Watching':'☆ Add to watchlist'):(selected?'★':'☆'),full?'secondary-button':'watch-button',()=>toggleWatch(symbol));n.setAttribute('aria-pressed',String(selected));n.setAttribute('aria-label',(selected?'Remove ':'Add ')+symbol+(selected?' from watchlist':' to watchlist'));return n;}
function trend(stock,filled=false){
 const node=el('span');
 part(state.data,'trends').then(rows=>{
  if(node.isConnected)node.replaceWith(sparkline(rows[stock.id].map(close=>({close})),{filled}));
 }).catch(()=>{node.textContent='Trend unavailable'});
 return node;
}
function renderExplore(){
 $('exploreOverview').hidden=false;$('exploreDetail').hidden=true;const query=$('stockSearch').value;state.explore=searchStocks(state.data.stocks,query,state.mode,state.watchlist);
 $('discoverySection').hidden=Boolean(query.trim())||state.mode==='watchlist';const cards=$('discoveryCards');cards.replaceChildren();
 const popular=['AAPL','MSFT','NVDA','AMZN','CRDO','GOOGL','META','TSLA','APP','ALAB'];const map=state.stockMap;
 const featured=popular.map(s=>map.get(s)).filter(Boolean).slice(0,5);if(featured.length<5)for(const stock of searchStocks(state.data.stocks).slice(0,5))if(!featured.some(s=>s.symbol===stock.symbol)&&featured.length<5)featured.push(stock);
 for(const stock of featured){const card=el('a',null,'stock-card');card.href='#explore/'+encodeURIComponent(stock.symbol);append(card,append(el('div',null,'stock-card-heading'),append(el('div',null,'ticker-line'),el('span',stock.symbol),exchangeBadge(stock)),el('span','↗','muted')),el('div',stock.name,'stock-card-name'),el('div',fmt.money(stock.price),'stock-card-price'),el('div',fmt.pct(stock.change)+' last daily change','stock-card-change '+(stock.change>=0?'positive':'negative')),trend(stock,true));cards.append(card);}
 for(const n of document.querySelectorAll('[data-mode]'))n.setAttribute('aria-pressed',String(n.dataset.mode===state.mode));
 const target=$('exploreRows');target.replaceChildren();
 for(const stock of state.explore.slice(0,state.exploreShown)){const tr=el('tr');append(tr,append(cell(),companyCell(stock)),cell(fmt.money(stock.price)),append(cell(),el('span',fmt.pct(stock.change),'move-pill'+(stock.change<0?' negative':''))),append(cell(),trend(stock)),cell(fmt.cap(stock.marketCap)),append(cell(),watchButton(stock.symbol)));target.append(tr);}
 if(!state.explore.length)emptyRow(target,6,state.mode==='watchlist'?'Your watchlist is empty or does not match this search. Use a star to save a stock.':'No match in the latest successful scan. Try a ticker or a shorter company name.');
 $('exploreResultTitle').textContent=query.trim()?'Search results':state.mode==='watchlist'?'Your watchlist':state.mode==='gainers'?'Daily gainers':state.mode==='decliners'?'Daily decliners':'Browse the market';
 $('exploreSummary').textContent=`${fmt.number(state.explore.length)} stocks · prices and changes from the latest scan`;
 $('explorePageInfo').textContent=`Showing ${Math.min(state.exploreShown,state.explore.length)} of ${fmt.number(state.explore.length)} stocks`;$('exploreMore').hidden=state.exploreShown>=state.explore.length;renderStats('explore');
}
let detailRequest;
async function renderDetail(symbol,requestedDays,source=readRoute()?.from||'explore'){
 $('exploreOverview').hidden=true;const target=$('exploreDetail');target.hidden=false;target.replaceChildren();const back=el('a','← Back to '+labels[source][0].toLowerCase(),'detail-back');back.href='#'+source;target.append(back);
 const summary=state.stockMap.get(symbol.toUpperCase());if(!summary){const box=el('div',null,'surface surface-heading');append(box,el('p','This stock has no usable history in the latest scan.'));target.append(box);return;}
 const token=detailRequest=Symbol();
 const loading=el('p','Loading '+summary.symbol+' history…');target.append(loading);
 let stock;
 try{
  const [data]=await Promise.all([part(state.data,summary.id),decemberReplay?null:loadDecemberReplay().catch(()=>notice('December 2 replay is unavailable.',true))]);
  if(token!==detailRequest||readRoute()?.symbol?.toUpperCase()!==summary.symbol)return;
  if(data.stock.symbol!==summary.symbol)throw Error('Snapshot changed. Refresh the page.');
  stock=data.stock;
  state.testing=data.testing;state.ledger=data.ledger;
  state.getStockPrediction=createStockPredictionLookup(state.forecasts,data.testing,data.ledger);
  loading.remove();
 }catch(error){
  if(token===detailRequest)loading.textContent=error.message;
  return;
 }
 const maximum=state.data.report.filters.lookbackDays;const days=Number.isInteger(requestedDays)&&requestedDays>=1?Math.min(requestedDays,maximum,365):Math.min(365,maximum);
 let view;try{view=historyView(stock,state.data.report,days)}catch(error){target.append(el('p',error.message));return;}
 document.title=tickerLabel(stock)+' · Explore · Market Pulse';$('breadcrumb').textContent='Explore / '+tickerLabel(stock);$('pageTitle').textContent='A closer look.';$('pageDescription').textContent=stock.name;
 const box=el('div',null,'surface'),heading=el('div',null,'detail-heading'),company=el('div',null,'company-cell'),description=el('div');append(description,append(el('h2',stock.symbol,'ticker-line'),exchangeBadge(stock)),el('p',stock.name||stock.symbol));append(company,el('span',stock.symbol.slice(0,2),'stock-monogram'),description);append(heading,company,watchButton(stock.symbol,true));box.append(heading);
 append(box,append(el('div',null,'detail-price'),el('strong',fmt.money(stock.price)),el('span',fmt.pct(stock.change)+' latest daily change',stock.change>=0?'positive':'negative'),el('span','Latest recorded price · '+(stock.priceAsOf?.length>10?time(stock.priceAsOf):stock.priceDate||stock.priceAsOf||state.data.report.end))));
 const toolbar=el('div',null,'chart-toolbar'),caption=el('div',fmt.pct(view.returnPercent)+' range return'+(view.baselineDate?' · since '+view.baselineDate:''),'chart-caption '+(view.returnPercent>=0?'positive':'negative')),controls=el('div',null,'segmented-control');
 for(const [label,length] of [['1W',7],['1M',30],['3M',90],['6M',180],['1Y',365]]){const n=button(label,'',()=>{state.historyShown=60;location.hash='explore/'+encodeURIComponent(stock.symbol)+'?days='+length+'&from='+source});n.setAttribute('aria-pressed',String(length===days));n.disabled=length>maximum;n.title=n.disabled?'This snapshot contains only '+maximum+' calendar days':length+' calendar days';controls.append(n);}
 append(toolbar,caption,controls);box.append(toolbar,priceChart(view.days,`${stock.symbol} closing prices from ${view.firstDate||view.start} to ${view.lastDate||view.end}. Use arrow keys to inspect the chart.`));
 const stats=el('div',null,'detail-stats');for(const [label,value] of [['Range low',fmt.money(view.minLow)],['Range high',fmt.money(view.maxHigh)],['Market cap',fmt.cap(stock.marketCap)],['Trading sessions',fmt.number(view.days.length)]])append(stats,append(el('div'),el('span',label),el('strong',value)));box.append(stats);target.append(box);
 const tabs=el('div',null,'stock-detail-tabs');tabs.setAttribute('role','tablist');tabs.setAttribute('aria-label','Stock data');
 const predictionPanel=el('div'),dailyPanel=el('div');predictionPanel.id='stock-predictions-panel';dailyPanel.id='stock-daily-price-panel';
 const panels=[predictionPanel,dailyPanel],names=['Predictions','Daily price'],keys=['predictions','daily-price'],buttons=[];
 const selectTab=(index,focus=false)=>{state.detailTabs.set(stock.symbol,keys[index]);panels.forEach((panel,i)=>{panel.hidden=i!==index;buttons[i].setAttribute('aria-selected',String(i===index));buttons[i].tabIndex=i===index?0:-1});if(focus)buttons[index].focus()};
 panels.forEach((panel,index)=>{
  const tab=button(names[index],'',()=>selectTab(index));tab.id='stock-tab-'+keys[index];tab.setAttribute('role','tab');tab.setAttribute('aria-controls',panel.id);panel.setAttribute('role','tabpanel');panel.setAttribute('aria-labelledby',tab.id);panel.tabIndex=0;
  tab.addEventListener('keydown',event=>{const next=event.key==='Home'?0:event.key==='End'?1:event.key==='ArrowRight'||event.key==='ArrowLeft'?1-index:null;if(next!==null){event.preventDefault();selectTab(next,true)}});buttons.push(tab);tabs.append(tab);
 });
 target.append(tabs,predictionPanel,dailyPanel);selectTab(state.detailTabs.get(stock.symbol)==='daily-price'?1:0);renderStockForecasts(stock,predictionPanel);
 const tableBox=el('div',null,'surface');append(tableBox,append(el('div',null,'surface-heading'),append(el('div'),el('h2','Daily price history'),el('p',`${view.firstDate||view.start} to ${view.lastDate||view.end} · ${days} calendar-day window · USD`))));
 const wrap=el('div',null,'table-wrap'),table=el('table'),head=el('thead'),hrow=el('tr');for(const name of ['Date','Daily change','Low','High','Close','Volume'])hrow.append(el('th',name));head.append(hrow);table.append(head);const body=el('tbody');
 for(const day of [...view.days].reverse().slice(0,state.historyShown)){const tr=el('tr');append(tr,cell(day.date),cell(fmt.pct(day.change),day.change>=0?'positive':'negative'),cell(fmt.money(day.low)),cell(fmt.money(day.high)),cell(fmt.money(day.close)),cell(fmt.number(day.volume)));body.append(tr);}
 if(!view.days.length)emptyRow(body,6,'No recorded sessions are available in this range.');append(table,body);append(wrap,table);tableBox.append(wrap);
 const foot=el('div',null,'table-footer');foot.append(el('span',`Showing ${Math.min(state.historyShown,view.days.length)} of ${view.days.length} sessions`));if(state.historyShown<view.days.length)foot.append(button('Show all sessions ↓','text-button',()=>{state.historyShown=view.days.length;renderDetail(stock.symbol,days)}));tableBox.append(foot);dailyPanel.append(tableBox);
 dailyPanel.append(el('p',`Closing-price history is shown above. Daily change is close-to-close, not the model’s open-to-close target. ${view.missingRanges?'Some daily ranges were not supplied. ':''}${maximum<365?'A full year is unavailable in this snapshot. ':''}Young listings may have less than one year of history.`,'field-note'));
}
function renderNews(){const target=$('newsCards');target.replaceChildren();const news=state.data.report.marketNews;const items=(news?.items||[]).filter(h=>{try{return new URL(h.url).protocol==='https:'}catch{return false}}).slice(0,3);
 for(const item of items){const box=el('article',null,'news-item'),link=el('a',item.title);link.href=item.url;link.target='_blank';link.rel='noreferrer';append(box,el('span',item.category||'Market news','news-topic'),link,el('small',(item.source||'Yahoo Finance')+' · '+time(item.publishedAt)));target.append(box);}
 if(!items.length)target.append(el('p',news?.state==='unavailable'?'Market headlines are temporarily unavailable.':'No headlines were included in this snapshot.','field-note'));
}

for(const section of ['volatility','predictions']){
 const prefix=section==='predictions'?'prediction':'volatility';let timer;
 $(prefix+'Search').addEventListener('input',()=>{clearTimeout(timer);timer=setTimeout(()=>{if(state.data)renderSectionSearch(section)},120)});
}
$('volatilityFilters').addEventListener('submit',event=>{event.preventDefault();state.volShown=50;if(state.data)renderVolatility()});
$('predictionFilters').addEventListener('submit',event=>{event.preventDefault();state.predShown=50;if(state.data)renderPredictions()});
for(const [id,render,shown] of [['volatilityFilters',renderVolatility,'volShown'],['predictionFilters',renderPredictions,'predShown']]){
 const form=$(id);let timer;const update=()=>{clearTimeout(timer);if(state.data&&form.checkValidity()){state[shown]=50;render()}};
 form.addEventListener('input',()=>{clearTimeout(timer);timer=setTimeout(update,180)});form.addEventListener('change',update);form.addEventListener('submit',()=>clearTimeout(timer));
}
$('volatilityMore').addEventListener('click',()=>{state.volShown+=50;renderVolatility()});$('predictionMore').addEventListener('click',()=>{state.predShown+=50;renderPredictions()});$('exploreMore').addEventListener('click',()=>{state.exploreShown+=50;renderExplore()});
if('IntersectionObserver' in window){
 const observer=new IntersectionObserver(entries=>{
  for(const {target,isIntersecting} of entries)if(isIntersecting&&!target.hidden&&target.offsetParent)target.click();
 },{rootMargin:'100px'});
 for(const name of ['volatilityMore','predictionMore','exploreMore'])observer.observe($(name));
}
let searchTimer;$('stockSearch').addEventListener('input',()=>{clearTimeout(searchTimer);searchTimer=setTimeout(()=>{state.exploreShown=50;if(state.data)renderExplore()},120)});
for(const n of document.querySelectorAll('[data-mode]'))n.addEventListener('click',()=>{state.mode=n.dataset.mode;state.exploreShown=50;renderExplore()});
$('menuButton').addEventListener('click',()=>{const open=!document.body.classList.contains('menu-open');document.body.classList.toggle('menu-open',open);$('menuButton').setAttribute('aria-expanded',String(open));$('navBackdrop').hidden=!open});$('navBackdrop').addEventListener('click',closeMenu);
window.addEventListener('hashchange',()=>{try{route()}catch(error){notice(error.message,true)}});document.addEventListener('keydown',event=>{if(event.key==='Escape')closeMenu();if(event.key==='/'&&!['INPUT','SELECT','TEXTAREA'].includes(document.activeElement?.tagName)){event.preventDefault();location.hash='explore';setTimeout(()=>$('stockSearch').focus(),0)}});
function volatilityExport(rows,name){download(['Ticker','Company','Exchange','Latest_price_USD','Daily_change_percent','Average_daily_move_percent','Market_cap_USD','30_day_low','30_day_high','Movement_lookback_calendar_days'],rows.map(s=>[s.symbol,s.name,exchangeLabel(s),s.price,s.change,s.average,s.marketCap,s.low30,s.high30,state.volFilters.lookbackDays]),name)}
$('volatilityTopCsv').addEventListener('click',()=>volatilityExport(state.volatility.slice(0,25),'volatility-top-25.csv'));$('volatilityAllCsv').addEventListener('click',()=>volatilityExport(state.volatility,'volatility-all-matches.csv'));
$('predictionCsv').addEventListener('click',()=>download(['Ticker','Company','Exchange','Predicted_open_to_close_percent','Target_session','Generated_at','After_open','Latest_price_USD','Market_cap_USD','Forecast_state'],state.predictions.map(s=>[s.symbol,s.name,exchangeLabel(s),s.available?s.forecast.estimatedPercent:null,s.forecast?.targetDate,s.forecast?.generatedAt||state.metadata?.generatedAt,s.forecast?.generatedAfterOpen||false,s.price,s.marketCap,s.available?'estimated':s.forecast?.state||'unavailable']),'stock-predictions.csv'));
route();if(['127.0.0.1','localhost'].includes(location.hostname))$('localLabel').hidden=false;
let decemberReplay;
const pacificDate=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const showDecemberReplay=pacificDate==='2026-12-02';
async function loadDecemberReplay(){
 const {generatedAt,rows}=await fetchJSON('december-2-replay.json');
 const forecasts=new Map(rows.map(([symbol,estimatedPercent,reason])=>[symbol,{
  state:Number.isFinite(estimatedPercent)?'estimated':'no-signal',estimatedPercent,reason,
  targetDate:'2026-12-02',generatedAt,generatedAfterOpen:true
 }]));
 decemberReplay={generatedAt,forecasts};
}
try{
 notice('Loading stock summaries…');
 const data=await fetchJSON('summary.json');
 if(!data.stocks?.length||!data.report?.end||!data.version)throw Error('The market snapshot is incomplete.');
 const warnings=[];
 state.metadata=data.metadata;
 state.stockMap=new Map(data.stocks.map(stock=>[stock.symbol,stock]));
 state.forecasts=new Map(data.stocks.filter(s=>s.forecast).map(s=>[s.symbol,{...s.forecast,symbol:s.symbol}]));
 state.available=[...state.forecasts.values()].filter(savedForecast).length;
 if(showDecemberReplay)await loadDecemberReplay();
 state.data=data;
 const report=state.data.report;for(const id of ['volatilityFilters','predictionFilters']){$(id).elements.namedItem('days').max=report.filters.lookbackDays;$(id).elements.namedItem('days').value=Math.min(30,report.filters.lookbackDays);}
 const legacyFilters=new URLSearchParams(location.search);for(const key of ['minCap','maxCap','minMove','maxMove','days'])if(legacyFilters.has(key))$('volatilityFilters').elements.namedItem(key).value=legacyFilters.get(key);
 $('snapshotTime').textContent=time(report.createdAt);$('footerAsOf').textContent='Snapshot through '+report.end+' · Forecasts are model estimates.';
 $('reportDetails').textContent=`${fmt.number(report.scanned||state.data.stocks.length)} successful histories / ${fmt.number(report.total||state.data.stocks.length)} attempted. ${data.errors} source failures. Scan completed ${time(report.createdAt)}. Sources: ${(report.sources||[]).join(', ')||'Published market report'}.`;
 notice(warnings.join(' '),Boolean(warnings.length));renderVolatility();renderNews();route();for(const section of ['volatility','predictions'])renderSectionSearch(section);document.body.dataset.ready='true';
}catch(error){notice('Could not load the dashboard: '+error.message,true);document.body.dataset.error='true';}
