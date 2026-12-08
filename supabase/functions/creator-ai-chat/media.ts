export const limit=8*1024*1024;
const specs:Record<string,[string,string]>={jpg:['image/jpeg','jpg'],jpeg:['image/jpeg','jpg'],png:['image/png','png'],webp:['image/webp','webp'],heic:['image/heic','heic'],heif:['image/heif','heif'],mp4:['video/mp4','mp4'],mov:['video/quicktime','mov']};
export class InputError extends Error {}
export async function readInput(req:Request){
  const contentType=req.headers.get('content-type')||'';
  const multi=contentType.startsWith('multipart/form-data;');
  const max=multi?limit+65536:8192;
  if(Number(req.headers.get('content-length'))>max)throw new InputError('This attachment is too big. Try a file up to 8 MB.');
  const reader=req.body?.getReader(), chunks:Uint8Array[]=[];
  let size=0;
  if(reader)for(;;){const {value,done}=await reader.read();if(done)break;size+=value.byteLength;if(size>max){await reader.cancel().catch(()=>{});throw new InputError('This attachment is too big. Try a file up to 8 MB.');}chunks.push(value);}
  const data=new Blob(chunks as BlobPart[],{type:contentType});
  if(!multi)return {body:await new Response(data).json().catch(()=>null),asset:null};
  const form=await new Response(data,{headers:{'content-type':contentType}}).formData().catch(()=>null);
  if(!form||form.getAll('payload').length!==1||form.getAll('file').length!==1)throw new InputError('Attach one photo or video.');
  const body=JSON.parse(String(form.get('payload')));
  const file=form.get('file');
  if(!(file instanceof File)||file.size===0||file.size>limit)throw new InputError('Choose a photo or video up to 8 MB.');
  const [mime,ext]=specs[file.name.split('.').at(-1)?.toLowerCase()||'']||[];
  const raw=new Uint8Array(await file.arrayBuffer());
  const str=(from:number,to:number)=>String.fromCharCode(...raw.slice(from,to));
  const box=str(4,8),brand=str(8,12);
  const valid=ext==='jpg'?raw[0]===255&&raw[1]===216&&raw[2]===255:
    ext==='png'?str(0,8)==='\x89PNG\r\n\x1a\n':
    ext==='webp'?str(0,4)==='RIFF'&&str(8,12)==='WEBP':
    ['heic','heif'].includes(ext)?box==='ftyp'&&/^(heic|heix|mif1|msf1|hevc|hevx)$/.test(brand):
    ext==='mov'?['ftyp','wide','moov','mdat'].includes(box):
    ext==='mp4'?box==='ftyp'&&!/^(heic|heix|mif1|msf1|hevc|hevx)$/.test(brand):false;
  if(!valid)throw new InputError('This file doesn’t look like a supported photo or video.');
  return {body,asset:{raw,mime,ext,kind:mime.startsWith('video/')?'Video':'Photo'}};
}
export type Asset=NonNullable<Awaited<ReturnType<typeof readInput>>['asset']>;
export function mediaPart(asset:Asset){
  let binary='';
  for(let i=0;i<asset.raw.length;i+=32768)binary+=String.fromCharCode(...asset.raw.subarray(i,i+32768));
  return {inlineData:{mimeType:asset.mime,data:btoa(binary)}};
}
