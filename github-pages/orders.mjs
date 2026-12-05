const storageKey='market-pulse-orders-v1';
const money=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'});
const fields={
 open:[['symbol','Ticker','text'],['side','Transaction type','select'],['entryPrice','Entry price','number'],['units','Number of units','number'],['target','Target change (%)','number'],['entryDate','Entry date','date'],['entryTime','Entry time','time']],
 close:[['exitPrice','Exit price','number'],['exitDate','Exit date','date'],['exitTime','Exit time','time']]
};

export const profit=order=>(order.exitPrice-order.entryPrice)*order.units*(order.side==='short'?-1:1);
const cost=order=>order.entryPrice*order.units;
function number(value){
 const raw=String(value??'').trim().replace(/[$,%]/g,'');
 return raw?Number(raw):NaN;
}
function importDate(value){
 const match=value.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
 return match?`${match[3]}-${match[1].padStart(2,'0')}-${match[2].padStart(2,'0')}`:value;
}
function importTime(value){
 const match=value.match(/^(\d{1,2}):(\d{2})(?:\s*(AM|PM))?$/i);
 if(!match)return '';
 const hour=Number(match[1]),period=match[3]?.toUpperCase();
 return String(period?hour%12+(period==='PM'?12:0):hour).padStart(2,'0')+':'+match[2];
}
const validDate=value=>/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;
const validTime=value=>/^([01]\d|2[0-3]):[0-5]\d$/.test(value);
const validPositive=value=>Number.isFinite(value)&&value>0;
function validate(order){
 if(!/^[A-Z0-9][A-Z0-9.\-]{0,19}$/.test(order.symbol))throw Error('Enter a valid ticker.');
 if(!validPositive(order.entryPrice)||!validPositive(order.units)||!Number.isFinite(cost(order)))throw Error('Enter a positive entry price and number of units.');
 if(!Number.isFinite(order.target)||!validDate(order.entryDate)||!validTime(order.entryTime))throw Error('Enter a target percentage and a valid entry date and time.');
 if(order.exitPrice!==undefined){
  if(!validPositive(order.exitPrice)||!Number.isFinite(profit(order)))throw Error('Enter a positive exit price.');
  if(order.exitDate&&(!validDate(order.exitDate)||order.exitDate<order.entryDate)||order.exitTime&&!validTime(order.exitTime))throw Error('Enter a valid exit date and time.');
  if(order.exitDate===order.entryDate&&order.exitTime&&order.exitTime<order.entryTime)throw Error('The exit cannot precede the entry.');
 }
 return order;
}

export function parseOrderRows(input){
 const [header,...lines]=input.trim().split(/\r?\n/);
 if(!/^Stock #\tDate\t% Change\tTransaction Type\t/i.test(header))throw Error('Paste tab-separated spreadsheet rows including the original header.');
 return lines.flatMap((line,index)=>{
  if(!line.trim())return [];
  const [ticker,date,target,side,buyDate,buyTime,entryPrice,units,exitPrice='',exitDate='',exitTime='',status='']=line.split('\t').map(s=>s.trim());
  try{
   if(!['Buy','Short Sell'].includes(side))throw Error('Unknown transaction type.');
   const order={symbol:ticker.toUpperCase(),side:side==='Buy'?'buy':'short',entryDate:importDate(buyDate||date),entryTime:importTime(buyTime),entryPrice:number(entryPrice),units:number(units),target:number(target)};
   if(exitPrice&&(exitDate||exitTime||status))Object.assign(order,{exitPrice:number(exitPrice),exitDate:importDate(exitDate),exitTime:importTime(exitTime)});
   else if(exitPrice)order.draftExitPrice=number(exitPrice);
   return [validate(order)];
  }catch(error){throw Error(`Row ${index+2}: ${error.message}`);}
 });
}

export function parseOrderFile(input){
 if(!input.trimStart().startsWith('{'))return parseOrderRows(input);
 const data=JSON.parse(input);
 if(data.version!==1||!Array.isArray(data.orders))throw Error('Choose a valid orders-data.json file.');
 return data.orders.map(order=>{
  if(!['buy','short'].includes(order?.side))throw Error('Invalid transaction type in orders file.');
  const {id,symbol,side,entryDate,entryTime,entryPrice,units,target,exitPrice,exitDate,exitTime,draftExitPrice}=order;
  return validate({id:typeof id==='string'&&id?id:undefined,symbol,side,entryDate,entryTime,entryPrice,units,target,exitPrice,exitDate,exitTime,draftExitPrice});
 });
}

function init(){
 const get=id=>document.getElementById(id);
 const dialog=get('orderDialog'),form=get('orderForm'),status=get('orderStatus');
 let orders=[],closingId;
 try{orders=JSON.parse(localStorage.getItem(storageKey)||'[]');if(!Array.isArray(orders))throw Error();}
 catch{status.textContent='Saved orders could not be loaded.';return;}
 function save(next){
  localStorage.setItem(storageKey,JSON.stringify(next));
  orders=next;
  render();
 }
 function make(tag,value){const node=document.createElement(tag);if(value!==undefined)node.textContent=value;return node;}
 function formatDateTime(date,time){return [date,time].filter(Boolean).join(' · ')||'Not recorded';}
 function table(rows,closed){
  const wrap=make('div');wrap.className='table-wrap';
  const table=make('table'),head=table.createTHead().insertRow(),body=table.createTBody();
  const headers=['Ticker','Type','Entry','Entry price','Units','Target change','Total cost',...(closed?['Exit','Exit price','Gain/loss']:['Action'])];
  for(const name of headers)head.append(make('th',name));
  for(const order of rows){
   const tr=body.insertRow();
   const values=[order.symbol,order.side==='short'?'Short Sell':'Buy',formatDateTime(order.entryDate,order.entryTime),money.format(order.entryPrice),String(order.units),order.target+'%',money.format(cost(order))];
   if(closed)values.push(formatDateTime(order.exitDate,order.exitTime),money.format(order.exitPrice),money.format(profit(order)));
   for(const value of values)tr.insertCell().textContent=value;
   if(closed)tr.cells[9].className=profit(order)>0?'positive':profit(order)<0?'negative':'';
   else{
    const button=make('button','Close');button.type='button';button.className='secondary-button';
    button.addEventListener('click',()=>openDialog(order));tr.insertCell().append(button);
   }
  }
  wrap.append(table);return wrap;
 }
 function render(){
  const open=get('openOrders'),closed=get('closedOrders'),groups=new Map();
  const active=orders.filter(o=>o.exitPrice===undefined);
  const empty=message=>{const p=make('p',message);p.className='surface-heading';return p;};
  open.replaceChildren(active.length?table(active,false):empty('No open orders.'));
  for(const order of orders.filter(o=>o.exitPrice!==undefined)){
   const date=order.exitDate||'Exit date not recorded';
   if(!groups.has(date))groups.set(date,[]);
   groups.get(date).push(order);
  }
  closed.replaceChildren();
  for(const [date,rows] of [...groups].sort(([a],[b])=>a==='Exit date not recorded'?1:b==='Exit date not recorded'?-1:b.localeCompare(a))){
   const heading=make('div');heading.className='order-day';
   const total=rows.reduce((sum,o)=>sum+profit(o),0);
   const pnl=make('strong',money.format(total));pnl.className=total>0?'positive':total<0?'negative':'';
   heading.append(make('h3',date),pnl);closed.append(heading,table(rows,true));
  }
  if(!groups.size)closed.append(empty('No closed orders.'));
 }
 function openDialog(order){
  closingId=order?.id;
  get('orderDialogTitle').textContent=order?'Close '+order.symbol:'New order';
  get('saveOrder').textContent=order?'Close order':'Save order';
  get('orderError').textContent='';
  const container=get('orderFields');container.replaceChildren();
  const now=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}).format(new Date()).split(' ');
  for(const [name,title,type] of fields[order?'close':'open']){
   const label=make('label',title),input=make(type==='select'?'select':'input');input.name=name;input.required=true;
   if(type==='select'){
    for(const [value,label] of [['buy','Buy'],['short','Short Sell']]){const option=make('option',label);option.value=value;input.append(option);}
   }else{
    input.type=type;
    if(type==='number'){input.step='any';if(name!=='target')input.min='0';}
    if(type==='date')input.value=now[0];
    if(type==='time')input.value=now[1];
    if(name==='exitPrice'&&order.draftExitPrice)input.value=order.draftExitPrice;
   }
   label.append(input);container.append(label);
  }
  dialog.showModal();
 }
 get('exportOrders').addEventListener('click',()=>{
  const file=new Blob([JSON.stringify({version:1,orders},null,2)+'\n'],{type:'application/json'});
  const url=URL.createObjectURL(file),link=make('a');
  link.href=url;link.download='orders-data.json';link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
 });
 get('newOrder').addEventListener('click',()=>openDialog());
 get('cancelOrder').addEventListener('click',()=>dialog.close());
 form.addEventListener('submit',event=>{
  event.preventDefault();
  try{
   const values=Object.fromEntries(new FormData(form));
   if(closingId){
    const existing=orders.find(order=>order.id===closingId);
    if(!existing||existing.exitPrice!==undefined)throw Error('This order is already closed.');
    const updated=validate({...existing,...values,exitPrice:number(values.exitPrice)});
    save(orders.map(order=>order.id===closingId?updated:order));
    status.textContent=`Closed ${updated.symbol}. Gain/loss ${money.format(profit(updated))}.`;
   }else{
    const order=validate({...values,id:crypto.randomUUID(),symbol:values.symbol.trim().toUpperCase(),entryPrice:number(values.entryPrice),units:number(values.units),target:number(values.target)});
    save([...orders,order]);status.textContent=`Saved ${order.symbol} order.`;
   }
   dialog.close();
  }catch(error){get('orderError').textContent=error.message;}
 });
 get('orderFile').addEventListener('change',async event=>{
  const file=event.currentTarget.files[0];
  if(!file)return;
  try{get('orderImport').elements.namedItem('rows').value=await file.text();}
  catch{status.textContent='Could not read that file.';}
 });
 get('orderImport').addEventListener('submit',event=>{
  event.preventDefault();
  try{
   const rows=parseOrderFile(new FormData(event.currentTarget).get('rows'));
   if(!rows.length)throw Error('No orders found.');
   const fingerprint=o=>JSON.stringify([o.symbol,o.side,o.entryDate,o.entryTime,o.entryPrice,o.units,o.target,o.exitPrice,o.exitDate,o.exitTime]);
   const seen=new Set(orders.map(fingerprint)),ids=new Set(orders.map(o=>o.id)),added=[];
   for(const order of rows){
    const key=fingerprint(order);if(seen.has(key)||ids.has(order.id))continue;
    const id=order.id||crypto.randomUUID();
    seen.add(key);ids.add(id);added.push({...order,id});
   }
   if(added.length)save([...orders,...added]);
   status.textContent=`Imported ${added.length} orders. Skipped ${rows.length-added.length} duplicate rows.`;
   event.currentTarget.reset();
  }catch(error){status.textContent=error.message;}
 });
 render();
}
if(typeof document!=='undefined')init();
