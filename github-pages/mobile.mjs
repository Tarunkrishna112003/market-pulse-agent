export async function request(file,compressed=false){
 for(let attempt=0;attempt<3;attempt++){
  const controller=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),30000);
  try{
   const response=await fetch(file,{cache:compressed?'default':'no-store',signal:controller.signal});
   if(!response.ok)throw Error('HTTP '+response.status);
   if(!compressed)return await response.json();
   const bytes=new Uint8Array(await response.arrayBuffer());
   if(bytes[0]!==31)return JSON.parse(new TextDecoder().decode(bytes));
   if(!globalThis.DecompressionStream)throw Error('Please update your browser to view compressed history.');
   return await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).json();
  }catch(error){
   if(attempt===2)throw Error('Unable to load '+file.split('/').pop()+'. Refresh to retry. '+error.message);
   await new Promise(resolve=>setTimeout(resolve,400*(attempt+1)));
  }finally{clearTimeout(timeout)}
 }
}
const cache=new Map();
export function part(data,key){
 const url='mobile/'+data.version+'/'+key+'.gz';
 const pending=cache.get(url)||request(url,true).catch(error=>{cache.delete(url);throw error});
 cache.delete(url);
 cache.set(url,pending);
 if(cache.size>6)cache.delete(cache.keys().next().value);
 return pending;
}
