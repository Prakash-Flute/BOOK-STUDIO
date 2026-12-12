#!/usr/bin/env node
'use strict';

// BOOK STUDIO — local-first manuscript, media and publishing server.
// Uses only Node.js built-ins. FFmpeg/ffprobe are optional until media editing is requested.

const http = require('http');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');
const drive = require('./drive');
const { URL } = require('url');

const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.HOST || '127.0.0.1';
const STORAGE_ROOT = path.resolve(process.env.BOOK_STUDIO_HOME || '/storage/emulated/0/BOOK_STUDIO');
const PUBLIC_ROOT = path.join(__dirname, 'public');
const MAX_JSON = 12 * 1024 * 1024;
const MAX_UPLOAD = Number(process.env.BOOK_STUDIO_MAX_UPLOAD || 500 * 1024 * 1024);
const MAX_EXPORT = 300 * 1024 * 1024;
const MAX_PACKAGE_BYTES = 256 * 1024 * 1024;
const MIME = {
  '.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.json':'application/json; charset=utf-8','.txt':'text/plain; charset=utf-8','.md':'text/markdown; charset=utf-8',
  '.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.gif':'image/gif','.webp':'image/webp','.svg':'image/svg+xml','.avif':'image/avif',
  '.mp4':'video/mp4','.m4v':'video/mp4','.webm':'video/webm','.mov':'video/quicktime','.mkv':'video/x-matroska','.3gp':'video/3gpp',
  '.mp3':'audio/mpeg','.wav':'audio/wav','.m4a':'audio/mp4','.ogg':'audio/ogg','.pdf':'application/pdf','.docx':'application/vnd.openxmlformats-officedocument.wordprocessingml.document','.epub':'application/epub+zip','.zip':'application/zip'
};

const now = () => new Date().toISOString();
const json = (res, status, value) => { const body=Buffer.from(JSON.stringify(value)); res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Content-Length':body.length,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}); res.end(body); };
const fail = (res,status,message) => json(res,status,{ok:false,error:message});
const inside = (root,target) => { const rel=path.relative(root,target); return rel===''||(!rel.startsWith('..'+path.sep)&&rel!=='..'&&!path.isAbsolute(rel)); };
function safeName(value, fallback='Untitled') { let s=String(value??'').normalize('NFKC').trim().replace(/[<>:"/\\|?*\x00-\x1f]/g,'-').replace(/[. ]+$/g,'').replace(/\s+/g,' '); if(!s||s==='.'||s==='..')s=fallback; return s.slice(0,120); }
function idSafe(value) { const s=String(value||''); if(!/^[a-zA-Z0-9_-]{8,80}$/.test(s)) throw Object.assign(new Error('Invalid identifier'),{statusCode:400}); return s; }
function bookPath(id) { return path.join(STORAGE_ROOT,idSafe(id)); }
function chapterPath(id,cid) { const root=path.join(bookPath(id),'Chapters'); const p=path.resolve(root,idSafe(cid)); if(!inside(root,p))throw Object.assign(new Error('Invalid chapter path'),{statusCode:400}); return p; }
function mediaPath(id,name) { const root=path.join(bookPath(id),'Media'); const p=path.resolve(root,safeName(name,'media.bin')); if(!inside(root,p))throw Object.assign(new Error('Invalid media path'),{statusCode:400}); return p; }
async function writeAtomic(file, data) { await fsp.mkdir(path.dirname(file),{recursive:true}); const tmp=file+'.tmp-'+process.pid+'-'+crypto.randomBytes(4).toString('hex'); await fsp.writeFile(tmp,data); await fsp.rename(tmp,file); }
async function readJSON(file,fallback=null) { try{return JSON.parse(await fsp.readFile(file,'utf8'));}catch{return fallback;} }
async function readBody(req,limit=MAX_JSON) { return new Promise((resolve,reject)=>{let size=0;const parts=[];req.on('data',chunk=>{size+=chunk.length;if(size>limit){reject(Object.assign(new Error('Request body exceeds the allowed size'),{statusCode:413}));req.destroy();return;}parts.push(chunk);});req.on('end',()=>resolve(Buffer.concat(parts)));req.on('error',reject);}); }
async function readJSONBody(req) { const b=await readBody(req); if(!b.length)return {}; try{return JSON.parse(b.toString('utf8'));}catch{throw Object.assign(new Error('Invalid JSON body'),{statusCode:400});} }
function cleanHTML(input) {
  let html=String(input||'');
  html=html.replace(/<!--[\s\S]*?-->/g,'');
  html=html.replace(/<(script|style|iframe|object|embed|form|input|button|textarea|select)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,'');
  html=html.replace(/<(script|style|iframe|object|embed|form|input|button|textarea|select)\b[^>]*\/?\s*>/gi,'');
  html=html.replace(/\s+on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi,'');
  html=html.replace(/\s+(href|src)\s*=\s*(["'])\s*(?:javascript:|data:text\/html)[\s\S]*?\2/gi,' $1="#"');
  html=html.replace(/\s+contenteditable\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi,'');
  return html;
}
function textFromHTML(html) { return cleanHTML(html).replace(/<br\s*\/?\s*>/gi,'\n').replace(/<\/(p|div|h[1-6]|li|blockquote|tr)>/gi,'\n').replace(/<[^>]+>/g,' ').replace(/&nbsp;/gi,' ').replace(/&amp;/gi,'&').replace(/&lt;/gi,'<').replace(/&gt;/gi,'>').replace(/&quot;/gi,'"').replace(/&#39;/gi,"'").replace(/[ \t]+/g,' ').replace(/ *\n */g,'\n').replace(/\n{3,}/g,'\n\n').trim(); }
function escapeHTML(s) { return String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function mime(file) { return MIME[path.extname(file).toLowerCase()]||'application/octet-stream'; }
function contentDisposition(name) { return `attachment; filename="${String(name).replace(/["\\\r\n]/g,'_')}"`; }

async function ensureRoots(){ await fsp.mkdir(STORAGE_ROOT,{recursive:true}); }
async function listBooks(){ const entries=await fsp.readdir(STORAGE_ROOT,{withFileTypes:true}); const out=[]; for(const e of entries){if(!e.isDirectory()||e.name.startsWith('_'))continue;const data=await readJSON(path.join(STORAGE_ROOT,e.name,'book.json'));if(data&&data.id===e.name){const chapters=Array.isArray(data.chapters)?data.chapters:[];out.push({...data,chapterCount:chapters.length,wordCount:Number(data.wordCount)||0});}} return out.sort((a,b)=>String(b.updatedAt||'').localeCompare(String(a.updatedAt||''))); }
function defaultSettings(){ return {pageSize:'A5',fontFamily:'Georgia, serif',fontSize:11,lineHeight:1.65,marginTop:20,marginBottom:20,marginInside:20,marginOutside:17,alignment:'justify',chapterStart:'new-page',pageNumbers:'bottom-center',headerText:'',footerText:''}; }

// Small, dependency-free DOCX reader for restoring the Word files BOOK STUDIO
// previously synced to Drive. DOCX is a ZIP package using stored/deflate entries.
function readZipEntries(buffer){
 const min=Math.max(0,buffer.length-65557);let eocd=-1;
 for(let i=buffer.length-22;i>=min;i--){if(buffer.readUInt32LE(i)===0x06054b50){eocd=i;break;}}
 if(eocd<0)throw Object.assign(new Error('The selected file is not a valid Word DOCX package.'),{statusCode:422});
 const total=buffer.readUInt16LE(eocd+10),centralSize=buffer.readUInt32LE(eocd+12),centralOffset=buffer.readUInt32LE(eocd+16);
 if(total>10000||centralOffset+centralSize>buffer.length)throw Object.assign(new Error('The Word package directory is invalid or too large.'),{statusCode:422});
 const entries=new Map();let offset=centralOffset,totalUncompressed=0;
 for(let i=0;i<total;i++){
  if(offset+46>buffer.length||buffer.readUInt32LE(offset)!==0x02014b50)throw Object.assign(new Error('The Word package has a damaged ZIP directory.'),{statusCode:422});
  const flags=buffer.readUInt16LE(offset+8),method=buffer.readUInt16LE(offset+10),compressed=buffer.readUInt32LE(offset+20),uncompressed=buffer.readUInt32LE(offset+24),nameLen=buffer.readUInt16LE(offset+28),extraLen=buffer.readUInt16LE(offset+30),commentLen=buffer.readUInt16LE(offset+32),localOffset=buffer.readUInt32LE(offset+42);
  const name=buffer.subarray(offset+46,offset+46+nameLen).toString('utf8').replace(/\\/g,'/');offset+=46+nameLen+extraLen+commentLen;
  if(flags&1)throw Object.assign(new Error('Password-protected Word documents cannot be imported.'),{statusCode:422});
  if(!name||name.startsWith('/')||name.split('/').includes('..'))continue;
  if(!['word/document.xml','word/_rels/document.xml.rels','docProps/core.xml'].includes(name)&&!name.startsWith('word/media/'))continue;
  totalUncompressed+=uncompressed;if(uncompressed>120*1024*1024||totalUncompressed>250*1024*1024)throw Object.assign(new Error('The expanded Word package exceeds the safe 250 MB import limit.'),{statusCode:413});
  if(localOffset+30>buffer.length||buffer.readUInt32LE(localOffset)!==0x04034b50)throw Object.assign(new Error('A Word package entry is damaged.'),{statusCode:422});
  const localName=buffer.readUInt16LE(localOffset+26),localExtra=buffer.readUInt16LE(localOffset+28),start=localOffset+30+localName+localExtra,end=start+compressed;
  if(end>buffer.length)throw Object.assign(new Error('A Word package entry is truncated.'),{statusCode:422});
  const packed=buffer.subarray(start,end);let data;
  if(method===0)data=Buffer.from(packed);else if(method===8)data=zlib.inflateRawSync(packed);else continue;
  if(data.length!==uncompressed)throw Object.assign(new Error('A Word package entry failed its size check.'),{statusCode:422});
  entries.set(name,data);
 }
 return entries;
}
function decodeXml(value){return String(value||'').replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi,(m,k)=>{if(k==='amp')return '&';if(k==='lt')return '<';if(k==='gt')return '>';if(k==='quot')return '"';if(k==='apos')return "'";if(k[0]==='#'){const n=k[1].toLowerCase()==='x'?parseInt(k.slice(2),16):parseInt(k.slice(1),10);try{return Number.isFinite(n)?String.fromCodePoint(n):m;}catch{return '\uFFFD';}}return m;});}
function xmlAttr(tag,name){const key=name.replace(':','\\:');const re=new RegExp(`(?:^|\\s)${key}\\s*=\\s*(["'])(.*?)\\1`,'i');return tag.match(re)?.[2]||'';}
async function docxToChapter(buffer,{bookId,chapterId,sectionTitle}){
 const entries=readZipEntries(buffer);const documentXml=entries.get('word/document.xml')?.toString('utf8');
 if(!documentXml)throw Object.assign(new Error('The Word document does not contain a readable manuscript.'),{statusCode:422});
 const relXml=entries.get('word/_rels/document.xml.rels')?.toString('utf8')||'';const relationships=new Map();
 for(const match of relXml.matchAll(/<Relationship\b[^>]*>/gi)){
  const tag=match[0],id=xmlAttr(tag,'Id'),target=xmlAttr(tag,'Target'),type=xmlAttr(tag,'Type');
  if(id&&target&&/\/image$/i.test(type)){const resolved=path.posix.normalize(path.posix.join('word',target.replace(/^\//,'')));relationships.set(id,resolved);}
 }
 let imageNumber=0;const savedImages=[];
 const paragraphs=[];let plainParagraphs=[];
 const pMatches=[...documentXml.matchAll(/<w:p\b[\s\S]*?<\/w:p>/gi)];
 for(const pMatch of pMatches){
  const px=pMatch[0];const styleTag=px.match(/<w:pStyle\b[^>]*>/i)?.[0]||'';const style=xmlAttr(styleTag,'w:val');
  const alignTag=px.match(/<w:jc\b[^>]*>/i)?.[0]||'';const align=xmlAttr(alignTag,'w:val');
  let html='';let plain='';
  const runs=[...px.matchAll(/<w:r\b[\s\S]*?<\/w:r>/gi)];
  for(const runMatch of runs){
   const rx=runMatch[0];let text=[...rx.matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>/gi)].map(x=>decodeXml(x[1])).join('');
   if(/<w:tab\b/i.test(rx))text+='\t';if(/<w:br\b/i.test(rx))text+='\n';
   if(text){plain+=text;let safe=escapeHTML(text).replace(/\n/g,'<br>');if(/<w:b(?:\s|\/|>)/i.test(rx))safe='<strong>'+safe+'</strong>';if(/<w:i(?:\s|\/|>)/i.test(rx))safe='<em>'+safe+'</em>';if(/<w:u\b/i.test(rx))safe='<u>'+safe+'</u>';html+=safe;}
   const rid=rx.match(/r:embed\s*=\s*(["'])(.*?)\1/i)?.[2];
   if(rid&&relationships.has(rid)){
    const entryName=relationships.get(rid),asset=entries.get(entryName);
    if(asset){const ext=path.extname(entryName).toLowerCase();const allowed=['.png','.jpg','.jpeg','.gif','.webp','.bmp','.tif','.tiff'];if(allowed.includes(ext)){imageNumber++;const imageName=safeName(`${chapterId}-image-${imageNumber}${ext}`,'image'+ext);await writeAtomic(mediaPath(bookId,imageName),asset);savedImages.push({name:imageName,entryName});html+=`<img src="/media/${bookId}/${encodeURIComponent(imageName)}" alt="Imported image" style="max-width:100%;height:auto">`;}}
   }
  }
  plain=plain.replace(/\u0000/g,'');
  if(!html.trim()&&/<w:br\b[^>]*w:type=["']page/i.test(px)){paragraphs.push('<hr class="page-break">');plainParagraphs.push('');continue;}
  if(!html.trim())continue;
  const tag=/heading1/i.test(style)?'h2':/heading2|heading3/i.test(style)?'h3':/title/i.test(style)?'h1':'p';
  const alignCss=['center','right','left','both','justify'].includes(align)?` style="text-align:${align==='both'?'justify':align}"`:'';
  paragraphs.push(`<${tag}${alignCss}>${html}</${tag}>`);plainParagraphs.push(plain);
 }
 let author='';const core=entries.get('docProps/core.xml')?.toString('utf8')||'';const authorMatch=core.match(/<dc:creator[^>]*>([\s\S]*?)<\/dc:creator>/i);if(authorMatch)author=decodeXml(authorMatch[1]).trim();
 const titlePlain=String(sectionTitle||'').trim();if(plainParagraphs.length&&plainParagraphs[0].trim().toLowerCase()===titlePlain.toLowerCase()){plainParagraphs.shift();paragraphs.shift();}
 return {html:paragraphs.join('')||'<p></p>',text:plainParagraphs.join('\n').trim(),author,savedImages};
}
function importedKind(title){const t=String(title||'').toLowerCase();if(/^(front cover|title page|copyright|disclaimer|dedication|preface|table of contents|contents|index|foreword|prologue)/.test(t))return 'front';if(/^(acknowledg|about the author|references|bibliography|last cover|back cover|epilogue|appendix)/.test(t))return 'back';return 'chapter';}
async function importDriveBook(folderId){
 const status=await drive.publicSettings();if(!status.connected)throw Object.assign(new Error('Connect your Google account first.'),{statusCode:401});if(!status.fullDriveAccess)throw Object.assign(new Error('Reconnect Google Drive and grant full Drive access before importing existing books.'),{statusCode:403});
 const remote=await drive.getBookFolder(folderId);const existing=(await listBooks()).find(b=>b.driveSync?.folderId===folderId);if(existing)return {book:existing,alreadyImported:true};
 const docxMime='application/vnd.openxmlformats-officedocument.wordprocessingml.document';const allDocx=remote.files.filter(f=>f.mimeType===docxMime||/\.docx$/i.test(f.name||''));
 let selected=allDocx.filter(f=>/^\d+\s*-\s*.+\.docx$/i.test(f.name||''));
 selected.sort((a,b)=>{const na=Number((a.name.match(/^(\d+)/)||[])[1]||0),nb=Number((b.name.match(/^(\d+)/)||[])[1]||0);return na-nb||a.name.localeCompare(b.name);});
 if(!selected.length){const complete=allDocx.find(f=>/^Complete Manuscript\.docx$/i.test(f.name||''));if(complete)selected=[complete];}
 if(!selected.length)throw Object.assign(new Error('This Drive folder has no DOCX manuscript files to import. Open the folder in Drive and check its Word files.'),{statusCode:422});
 if(!selected.length){selected=allDocx.filter(f=>!/^Complete Manuscript\.docx$/i.test(f.name||'')).sort((a,b)=>String(a.name).localeCompare(String(b.name)));}
 if(selected.length>300)throw Object.assign(new Error('This book has more than 300 Word sections; import has been stopped for safety.'),{statusCode:413});
 const id=crypto.randomUUID(),title=safeName(remote.bookFolder.name,'Imported Book'),base=bookPath(id);
 for(const dir of ['Chapters','Media','Notes','History','Exports'])await fsp.mkdir(path.join(base,dir),{recursive:true});
 const book={id,title,author:'',description:'Imported from Google Drive',cover:null,frontCover:null,backCover:null,createdAt:now(),updatedAt:now(),settings:defaultSettings(),chapters:[],wordCount:0,version:1,driveSync:{email:status.email||'',folderId:remote.bookFolder.id,folderUrl:remote.bookFolder.webViewLink||'',completeFileId:remote.files.find(f=>/^Complete Manuscript\.docx$/i.test(f.name||''))?.id||'',chapterFileIds:selected.map(f=>f.id),source:'Google Drive',importedAt:now()}};
 await writeAtomic(path.join(base,'book.json'),JSON.stringify(book,null,2));let totalBytes=0,totalWords=0;
 try{
  for(let index=0;index<selected.length;index++){
   const file=selected[index];const isComplete=/^Complete Manuscript\.docx$/i.test(file.name||'');const name=file.name.replace(/^\d+\s*-\s*/,'').replace(/\.docx$/i,'');const sectionTitle=isComplete?'Manuscript':safeName(name||`Chapter ${index+1}`,`Chapter ${index+1}`);
   const buffer=await drive.downloadFile(file.id);totalBytes+=buffer.length;if(totalBytes>300*1024*1024)throw Object.assign(new Error('This manuscript exceeds the 300 MB total import limit.'),{statusCode:413});
   const cid=crypto.randomUUID();const parsed=await docxToChapter(buffer,{bookId:id,chapterId:cid,sectionTitle:isComplete?title:sectionTitle});
   if(!book.author&&parsed.author)book.author=parsed.author;
   const kind=selected.length===1&&/^Complete Manuscript/i.test(file.name)?'chapter':importedKind(sectionTitle);
   const wordText=parsed.text||textFromHTML(parsed.html);const wordCount=wordText?wordText.split(/\s+/).filter(Boolean).length:0;totalWords+=wordCount;
   const meta={id:cid,title:sectionTitle,kind,order:book.chapters.length,createdAt:now(),updatedAt:now(),wordCount,sourceDriveFileId:file.id,sourceDriveFileName:file.name};
   const dir=chapterPath(id,cid);await fsp.mkdir(dir,{recursive:true});await writeAtomic(path.join(dir,'chapter.json'),JSON.stringify(meta,null,2));await writeAtomic(path.join(dir,'content.html'),parsed.html);await writeAtomic(path.join(dir,'content.txt'),wordText);book.chapters.push(meta);
   if(kind==='front'&&/^Front Cover$/i.test(sectionTitle)){const img=parsed.savedImages?.[0];if(img){book.frontCover={name:img.name,url:`/media/${id}/${encodeURIComponent(img.name)}`};book.cover=book.frontCover;}}
   if(kind==='back'&&/^Last Cover$/i.test(sectionTitle)){const img=parsed.savedImages?.[0];if(img)book.backCover={name:img.name,url:`/media/${id}/${encodeURIComponent(img.name)}`};}
  }
  if(!book.chapters.length)throw Object.assign(new Error('No readable Word sections were found.'),{statusCode:422});
  const rank=c=>c.kind==='front'?0:c.kind==='back'?2:1;book.chapters.sort((a,b)=>rank(a)-rank(b)||a.order-b.order);book.chapters.forEach((c,i)=>{c.order=i;});book.wordCount=totalWords;
  await saveBook(book);return {book,alreadyImported:false,importedFiles:selected.length};
 }catch(error){await fsp.rm(base,{recursive:true,force:true});throw error;}
}
async function createBook(body){ const title=safeName(body.title,'Untitled Book'); const id=crypto.randomUUID(); const base=bookPath(id); await fsp.mkdir(path.join(base,'Chapters'),{recursive:true}); await fsp.mkdir(path.join(base,'Media'),{recursive:true}); await fsp.mkdir(path.join(base,'Notes'),{recursive:true}); await fsp.mkdir(path.join(base,'History'),{recursive:true}); await fsp.mkdir(path.join(base,'Exports'),{recursive:true});
 const book={id,title,author:String(body.author||'').trim().slice(0,160),description:String(body.description||'').slice(0,2000),cover:null,frontCover:null,backCover:null,createdAt:now(),updatedAt:now(),settings:defaultSettings(),chapters:[],wordCount:0,version:1};
 await writeAtomic(path.join(base,'book.json'),JSON.stringify(book,null,2));
 // A new book starts with a complete professional book skeleton. Authors only
 // create chapter sections; standard publishing pages are ready to fill in.
 const templates=[
  ['Front Cover','front'],['Title Page','front'],['Copyright & Disclaimer','front'],
  ['Dedication','front'],['Preface','front'],['Table of Contents','front'],
  ['Chapter 1','chapter'],['Acknowledgements','back'],['About the Author','back'],
  ['References','back'],['Last Cover','back']
 ];
 let first=null;
 for(const [sectionTitle,kind] of templates){const section=await createChapter(id,{title:sectionTitle,kind});if(sectionTitle==='Chapter 1')first=section;}
 const updated=await loadBook(id); return {book:updated,chapter:first}; }
async function loadBook(id){ const book=await readJSON(path.join(bookPath(id),'book.json')); if(!book||book.id!==id)throw Object.assign(new Error('Book not found'),{statusCode:404}); const stored=Array.isArray(book.chapters)?book.chapters:[]; const rank=c=>c.kind==='front'?0:c.kind==='back'?2:1; const sorted=stored.slice().sort((a,b)=>rank(a)-rank(b)||(Number(a.order)||0)-(Number(b.order)||0)); const changed=sorted.some((c,i)=>stored[i]?.id!==c.id||Number(c.order)!==i); book.chapters=sorted.map((c,i)=>({...c,order:i})); if(changed){for(const c of book.chapters){const f=path.join(chapterPath(id,c.id),'chapter.json');await writeAtomic(f,JSON.stringify(c,null,2));}await writeAtomic(path.join(bookPath(id),'book.json'),JSON.stringify(book,null,2));} return book; }
async function saveBook(book){ book.updatedAt=now(); book.version=(book.version||0)+1; await writeAtomic(path.join(bookPath(book.id),'book.json'),JSON.stringify(book,null,2)); return book; }
async function createChapter(id,body){ const book=await loadBook(id); const cid=crypto.randomUUID(); const dir=chapterPath(id,cid); await fsp.mkdir(dir,{recursive:true}); const kind=['front','chapter','back'].includes(body.kind)?body.kind:'chapter'; const item={id:cid,title:safeName(body.title,'Untitled Chapter'),kind,order:book.chapters.length,createdAt:now(),updatedAt:now(),wordCount:0}; await writeAtomic(path.join(dir,'chapter.json'),JSON.stringify(item,null,2)); await writeAtomic(path.join(dir,'content.html'),'<p></p>'); await writeAtomic(path.join(dir,'content.txt'),''); const ordered=book.chapters.slice(); const found=kind==='front'?ordered.findIndex(c=>c.kind!=='front'):kind==='chapter'?ordered.findIndex(c=>c.kind==='back'):-1; const insertAt=found<0?ordered.length:found; ordered.splice(insertAt,0,item); book.chapters=ordered; for(let i=0;i<book.chapters.length;i++){book.chapters[i].order=i;await writeAtomic(path.join(chapterPath(id,book.chapters[i].id),'chapter.json'),JSON.stringify(book.chapters[i],null,2));} await saveBook(book); return item; }
async function ensureBookSkeleton(id){
 const book=await loadBook(id);const existing=new Set(book.chapters.map(c=>c.title.toLowerCase()));
 const defaults=[['Front Cover','front'],['Title Page','front'],['Copyright & Disclaimer','front'],['Dedication','front'],['Preface','front'],['Table of Contents','front'],['Acknowledgements','back'],['About the Author','back'],['References','back'],['Last Cover','back']];
 for(const [title,kind] of defaults){if(!existing.has(title.toLowerCase())){await createChapter(id,{title,kind});existing.add(title.toLowerCase());}}
 return loadBook(id);
}
async function loadChapter(id,cid){ const dir=chapterPath(id,cid); const meta=await readJSON(path.join(dir,'chapter.json')); if(!meta||meta.id!==cid)throw Object.assign(new Error('Chapter not found'),{statusCode:404}); const html=await fsp.readFile(path.join(dir,'content.html'),'utf8').catch(()=>'<p></p>'); return {...meta,html,text:textFromHTML(html)}; }
async function saveChapter(id,cid,body){ const dir=chapterPath(id,cid); const meta=await readJSON(path.join(dir,'chapter.json')); if(!meta||meta.id!==cid)throw Object.assign(new Error('Chapter not found'),{statusCode:404}); const book=await loadBook(id); const current=book.chapters.find(c=>c.id===cid); if(!current)throw Object.assign(new Error('Chapter not found'),{statusCode:404}); const html=cleanHTML(body.html||'<p></p>'); const txt=textFromHTML(html); const old=await fsp.readFile(path.join(dir,'content.html'),'utf8').catch(()=> ''); if(old&&old!==html){const historyDir=path.join(bookPath(id),'History',cid);await fsp.mkdir(historyDir,{recursive:true});const historyName=Date.now()+'-'+crypto.randomBytes(3).toString('hex')+'.html';await writeAtomic(path.join(historyDir,historyName),old);const files=(await fsp.readdir(historyDir)).sort().reverse();for(const stale of files.slice(80))await fsp.rm(path.join(historyDir,stale),{force:true});}
 meta.title=safeName(body.title||meta.title,'Untitled Chapter');meta.order=current.order;meta.kind=current.kind;meta.updatedAt=now();meta.wordCount=txt?txt.split(/\s+/).length:0;await writeAtomic(path.join(dir,'content.html'),html);await writeAtomic(path.join(dir,'content.txt'),txt);await writeAtomic(path.join(dir,'chapter.json'),JSON.stringify(meta,null,2));
 book.chapters=book.chapters.map(c=>c.id===cid?meta:c);let total=0;for(const c of book.chapters)total+=Number(c.wordCount)||0;book.wordCount=total;await saveBook(book);return {chapter:meta,book}; }
async function reorderChapters(id,order){ const book=await loadBook(id);const valid=new Set(book.chapters.map(c=>c.id));if(!Array.isArray(order)||order.length!==valid.size||order.some(x=>!valid.has(x)))throw Object.assign(new Error('Chapter order is invalid'),{statusCode:400});const requested=order.map(id=>book.chapters.find(c=>c.id===id));const rank=c=>c.kind==='front'?0:c.kind==='back'?2:1;for(let i=1;i<requested.length;i++){if(rank(requested[i])<rank(requested[i-1]))throw Object.assign(new Error('Keep front matter before chapters and back matter after chapters.'),{statusCode:400});}for(let i=0;i<order.length;i++){const c=requested[i];c.order=i;await writeAtomic(path.join(chapterPath(id,c.id),'chapter.json'),JSON.stringify(c,null,2));}book.chapters=requested;await saveBook(book);return book; }
async function uploadMedia(id,req,name){ const dir=path.join(bookPath(id),'Media');await fsp.mkdir(dir,{recursive:true});const original=safeName(name||'media.bin','media.bin');const ext=path.extname(original).slice(0,12);const base=safeName(path.basename(original,ext),'media');let target=path.join(dir,base+ext),n=1;while(await fsp.stat(target).catch(()=>null)){target=path.join(dir,`${base}-${n++}${ext}`);}const tmp=target+'.upload-'+crypto.randomBytes(4).toString('hex');let size=0;await new Promise((resolve,reject)=>{const stream=fs.createWriteStream(tmp,{flags:'wx'});req.on('data',chunk=>{size+=chunk.length;if(size>MAX_UPLOAD){stream.destroy(Object.assign(new Error('File exceeds upload limit'),{statusCode:413}));req.destroy();}});req.pipe(stream);stream.on('finish',resolve);stream.on('error',reject);req.on('error',reject);});if(!size){await fsp.rm(tmp,{force:true});throw Object.assign(new Error('Empty upload'),{statusCode:400});}await fsp.rename(tmp,target);return {name:path.basename(target),size,type:req.headers['content-type']||mime(target),url:`/media/${id}/${encodeURIComponent(path.basename(target))}`}; }
function runProcess(command,args,timeoutMs=15*60*1000){return new Promise((resolve,reject)=>{const child=spawn(command,args,{stdio:['ignore','ignore','pipe']});let err='';const timer=setTimeout(()=>{child.kill('SIGKILL');reject(Object.assign(new Error(`${command} timed out`),{statusCode:504}));},timeoutMs);child.stderr.on('data',d=>{err=(err+d.toString()).slice(-12000);});child.on('error',e=>{clearTimeout(timer);reject(Object.assign(new Error(`${command} is unavailable: ${e.message}`),{statusCode:503}));});child.on('close',code=>{clearTimeout(timer);if(code===0)resolve({stderr:err});else reject(Object.assign(new Error(`${command} failed (${code}): ${err.slice(-1200)}`),{statusCode:500}));});});}
function parseSeconds(v){if(typeof v==='number'&&Number.isFinite(v)&&v>=0)return v;const s=String(v||'').trim();if(/^\d+(?:\.\d+)?$/.test(s))return Number(s);const p=s.split(':');if(p.length===2)return Number(p[0])*60+Number(p[1]);if(p.length===3)return Number(p[0])*3600+Number(p[1])*60+Number(p[2]);return NaN;}
async function cutMedia(id,name,body){const input=mediaPath(id,name);if(!await fsp.stat(input).catch(()=>null))throw Object.assign(new Error('Media file not found'),{statusCode:404});const start=parseSeconds(body.start??0),end=parseSeconds(body.end);if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start)throw Object.assign(new Error('Enter a valid start and end time'),{statusCode:400});const requested=safeName(body.outputName||`${path.basename(name,path.extname(name))}-edited.mp4`,'edited.mp4');const outBase=requested.replace(/\.mp4$/i,'').replace(/\.[^.]+$/,'');let outName=outBase+'.mp4',suffix=2;while(await fsp.stat(mediaPath(id,outName)).catch(()=>null))outName=`${outBase}-${suffix++}.mp4`;const out=mediaPath(id,outName);const width=Math.max(0,Math.min(3840,Number(body.width)||0));const filters=[];if(width)filters.push(`scale=${width}:-2`);const args=['-hide_banner','-y','-ss',String(start),'-i',input,'-t',String(end-start)];const canStreamCopy=['.mp4','.m4v','.mov','.3gp'].includes(path.extname(name).toLowerCase());if(body.mode==='fast'&&canStreamCopy&&!body.mute&&!width)args.push('-c','copy','-avoid_negative_ts','make_zero');else{if(body.mute)args.push('-an');if(filters.length)args.push('-vf',filters.join(','));args.push('-c:v','libx264','-preset','veryfast','-crf',String(Math.max(18,Math.min(32,Number(body.quality)||23))),'-c:a','aac','-b:a','160k','-movflags','+faststart');}args.push(out);await runProcess(process.env.FFMPEG_PATH||'ffmpeg',args);return {name:outName,url:`/media/${id}/${encodeURIComponent(outName)}`,start,end,size:(await fsp.stat(out)).size};}

// Minimal ZIP writer using the built-in zlib module; suitable for EPUB/DOCX packages.
const zlib=require('zlib');
const CRC_TABLE=(()=>{const t=new Uint32Array(256);for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=(c&1)?(0xedb88320^(c>>>1)):(c>>>1);t[n]=c>>>0;}return t;})();
function crc32(buf){let c=0xffffffff;for(const b of buf)c=CRC_TABLE[(c^b)&255]^(c>>>8);return (c^0xffffffff)>>>0;}
function zip(entries){const local=[],central=[];let offset=0;for(const entry of entries){const name=Buffer.from(entry.name.replace(/\\/g,'/'));const raw=Buffer.isBuffer(entry.data)?entry.data:Buffer.from(String(entry.data));const method=entry.store?0:8;const packed=method===0?raw:zlib.deflateRawSync(raw);const crc=crc32(raw);const lh=Buffer.alloc(30);lh.writeUInt32LE(0x04034b50,0);lh.writeUInt16LE(20,4);lh.writeUInt16LE(0x0800,6);lh.writeUInt16LE(method,8);lh.writeUInt32LE(0,10);lh.writeUInt32LE(crc,14);lh.writeUInt32LE(packed.length,18);lh.writeUInt32LE(raw.length,22);lh.writeUInt16LE(name.length,26);lh.writeUInt16LE(0,28);local.push(lh,name,packed);const ch=Buffer.alloc(46);ch.writeUInt32LE(0x02014b50,0);ch.writeUInt16LE(20,4);ch.writeUInt16LE(20,6);ch.writeUInt16LE(0x0800,8);ch.writeUInt16LE(method,10);ch.writeUInt32LE(0,12);ch.writeUInt32LE(crc,16);ch.writeUInt32LE(packed.length,20);ch.writeUInt32LE(raw.length,24);ch.writeUInt16LE(name.length,28);ch.writeUInt16LE(0,30);ch.writeUInt16LE(0,32);ch.writeUInt16LE(0,34);ch.writeUInt16LE(0,36);ch.writeUInt32LE(0,38);ch.writeUInt32LE(offset,42);central.push(ch,name);offset+=lh.length+name.length+packed.length;}const csize=central.reduce((n,b)=>n+b.length,0);const end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(0,4);end.writeUInt16LE(0,6);end.writeUInt16LE(entries.length,8);end.writeUInt16LE(entries.length,10);end.writeUInt32LE(csize,12);end.writeUInt32LE(offset,16);end.writeUInt16LE(0,20);return Buffer.concat([...local,...central,end]);}
function xmlEscape(s){return String(s??'').replace(/[<>&"']/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&apos;'}[c]));}
function toXHTML(html){let value=cleanHTML(html).replace(/&nbsp;/gi,'&#160;').replace(/&mdash;/gi,'&#8212;').replace(/&ndash;/gi,'&#8211;').replace(/&hellip;/gi,'&#8230;').replace(/&copy;/gi,'&#169;').replace(/&reg;/gi,'&#174;').replace(/&trade;/gi,'&#8482;').replace(/&ldquo;/gi,'&#8220;').replace(/&rdquo;/gi,'&#8221;').replace(/&lsquo;/gi,'&#8216;').replace(/&rsquo;/gi,'&#8217;').replace(/&bull;/gi,'&#8226;');value=value.replace(/<(br|hr)\b([^>]*)>/gi,(m,tag,attrs)=>`<${tag}${attrs.replace(/\s*\/\s*$/,'').replace(/\s+$/,'')} />`);value=value.replace(/<img\b([^>]*)>/gi,(m,attrs)=>`<img${attrs.replace(/\s*\/\s*$/,'').replace(/\s+$/,'')} />`);value=value.replace(/\scontrols(?=[\s>])/gi,' controls="controls"');return value;}
async function compileBook(id,format){const book=await loadBook(id);const chapters=[];for(const c of book.chapters)chapters.push(await loadChapter(id,c.id));const title=book.title||'Untitled Book';const cover=book.cover;const mediaDir=path.join(bookPath(id),'Media');const mediaFiles=await fsp.readdir(mediaDir).catch(()=>[]);
 if(format==='zip'){const entries=[{name:'book.json',data:JSON.stringify(book,null,2)},{name:'MANIFEST.txt',data:`BOOK STUDIO BACKUP\nTitle: ${title}\nAuthor: ${book.author||''}\nChapters: ${chapters.length}\nCreated: ${now()}\n`}];for(const c of chapters){const base=`Chapters/${c.id}/`;entries.push({name:base+'chapter.json',data:JSON.stringify(c,null,2)},{name:base+'content.html',data:c.html},{name:base+'content.txt',data:c.text});const historyDir=path.join(bookPath(id),'History',c.id);for(const h of await fsp.readdir(historyDir).catch(()=>[])){const hPath=path.join(historyDir,h);const hStat=await fsp.stat(hPath).catch(()=>null);if(hStat?.isFile())entries.push({name:`History/${c.id}/${h}`,data:await fsp.readFile(hPath)});}}const notes=await readJSON(path.join(bookPath(id),'Notes','notes.json'),[]);entries.push({name:'Notes/notes.json',data:JSON.stringify(notes,null,2)});let packageBytes=0;for(const file of mediaFiles){const f=path.join(mediaDir,file);const st=await fsp.stat(f).catch(()=>null);if(!st?.isFile())continue;packageBytes+=st.size;if(st.size>MAX_EXPORT||packageBytes>MAX_PACKAGE_BYTES)throw Object.assign(new Error('This book contains more than 256 MB of media. Trim or remove unused media before creating a ZIP backup.'),{statusCode:413});entries.push({name:`Media/${file}`,data:await fsp.readFile(f)});}return zip(entries);}
 if(format==='html'){const localOrigin=`http://${HOST.includes(':')&&!HOST.startsWith('[')?`[${HOST}]`:HOST}:${PORT}`;const rewriteMedia=html=>String(cleanHTML(html)).replaceAll(`/media/${id}/`,`${localOrigin}/media/${id}/`);const cover=(item,label)=>item?.name?`<section class="cover"><img src="${localOrigin}/media/${id}/${encodeURIComponent(item.name)}" alt="${label}"></section>`:'';const body=chapters.map(c=>`<section class="chapter"><h1>${escapeHTML(c.title)}</h1>${rewriteMedia(c.html)}</section>`).join('');return Buffer.from(`<!doctype html><html><head><meta charset="utf-8"><title>${escapeHTML(title)}</title><style>body{max-width:760px;margin:4rem auto;padding:0 2rem;font:18px/1.75 Georgia,serif;color:#29251f}h1{text-align:center;margin:3em 0 1.5em}img,video{max-width:100%}.chapter,.cover{break-before:page}.cover{height:90vh;display:grid;place-items:center}.cover img{max-width:100%;max-height:100%;object-fit:contain}</style></head><body>${cover(book.frontCover,'Front cover')}<h1>${escapeHTML(title)}</h1>${body}${cover(book.backCover,'Back cover')}</body></html>`);}
 if(format==='txt'){return Buffer.from([title,book.author||'',...chapters.map(c=>`\n\n${c.title.toUpperCase()}\n\n${c.text}`)].join('\n'));}
 const items=[];const manifest=[];let spine=[];let imageManifest='';
 if(format==='epub'){
  items.push({name:'mimetype',data:'application/epub+zip',store:true});
  const ids=[];let mediaIndex=0,packageBytes=0;
  for(const file of mediaFiles){const p=path.join(mediaDir,file);const st=await fsp.stat(p).catch(()=>null);if(!st?.isFile())continue;packageBytes+=st.size;if(st.size>MAX_EXPORT||packageBytes>MAX_PACKAGE_BYTES)throw Object.assign(new Error('This book contains more than 256 MB of media. Trim or remove unused media before creating an EPUB.'),{statusCode:413});const ext=path.extname(file).toLowerCase();const idname='media'+(++mediaIndex);const rel=`media/${file.replace(/[^a-zA-Z0-9._-]/g,'_')}`;items.push({name:`OEBPS/${rel}`,data:await fsp.readFile(p)});ids.push({file,id:idname,href:rel,type:mime(file)});}
  const mediaHref=new Map();for(const m of ids)mediaHref.set(m.file,m.href);for(let i=0;i<chapters.length;i++){const c=chapters[i];let chapterHtml=toXHTML(c.html);for(const [filename,href] of mediaHref){chapterHtml=chapterHtml.replaceAll(`/media/${id}/${encodeURIComponent(filename)}`,href).replaceAll(`/media/${id}/${filename}`,href);}const xhtml=`<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>${xmlEscape(c.title)}</title><link rel="stylesheet" type="text/css" href="styles.css"/></head><body><h1>${xmlEscape(c.title)}</h1>${chapterHtml}</body></html>`;items.push({name:`OEBPS/chapter${i+1}.xhtml`,data:xhtml});manifest.push(`<item id="ch${i+1}" href="chapter${i+1}.xhtml" media-type="application/xhtml+xml"/>`);spine.push(`<itemref idref="ch${i+1}"/>`);}
  for(const m of ids)imageManifest+=`<item id="${m.id}" href="${xmlEscape(m.href)}" media-type="${m.type}"/>`;
  const frontHref=book.frontCover?.name?mediaHref.get(book.frontCover.name):null;
  const backHref=book.backCover?.name?mediaHref.get(book.backCover.name):null;
  if(frontHref){items.push({name:'OEBPS/cover-front.xhtml',data:`<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>Front cover</title></head><body><img src="${xmlEscape(frontHref)}" alt="Front cover" style="width:100%;height:100%;object-fit:contain" /></body></html>`});manifest.unshift('<item id="frontcoverpage" href="cover-front.xhtml" media-type="application/xhtml+xml"/>');spine.unshift('<itemref idref="frontcoverpage" linear="yes"/>');}
  if(backHref){items.push({name:'OEBPS/cover-back.xhtml',data:`<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>Back cover</title></head><body><img src="${xmlEscape(backHref)}" alt="Back cover" style="width:100%;height:100%;object-fit:contain" /></body></html>`});manifest.push('<item id="backcoverpage" href="cover-back.xhtml" media-type="application/xhtml+xml"/>');spine.push('<itemref idref="backcoverpage" linear="yes"/>');}
  items.push({name:'META-INF/container.xml',data:'<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/package.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'});
  items.push({name:'OEBPS/styles.css',data:'body{font-family:Georgia,serif;line-height:1.65;margin:5%;}h1{text-align:center;margin:2em 0;}img,video{max-width:100%;height:auto;}'});
  items.push({name:'OEBPS/nav.xhtml',data:`<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Contents</title></head><body><nav epub:type="toc"><h1>Contents</h1><ol>${chapters.map((c,i)=>`<li><a href="chapter${i+1}.xhtml">${xmlEscape(c.title)}</a></li>`).join('')}</ol></nav></body></html>`});
  manifest.unshift('<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>');
  const opf=`<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid" xml:lang="en"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="bookid">urn:uuid:${id}</dc:identifier><dc:title>${xmlEscape(title)}</dc:title><dc:creator>${xmlEscape(book.author||'')}</dc:creator><dc:language>en</dc:language><meta property="dcterms:modified">${now().replace(/\.\d{3}Z$/,'Z')}</meta></metadata><manifest>${manifest.join('')}${imageManifest}</manifest><spine>${spine.join('')}</spine></package>`;items.push({name:'OEBPS/package.opf',data:opf});return zip(items);
 }
 if(format==='docx') {
  const mediaAssets=await loadDocxMediaAssets(id,chapters,book);
  return makeDocx(title,book.author||'',chapters,{mediaAssets,frontCoverName:book.frontCover?.name||'',backCoverName:book.backCover?.name||'',settings:book.settings||{}});
 }
 throw Object.assign(new Error('Unsupported export format'),{statusCode:400});
}

async function loadDocxMediaAssets(id,chapters,book={}){
 const requested=new Set([book.frontCover?.name,book.backCover?.name].filter(Boolean));
 const re=new RegExp(`<img\\b[^>]*?\\bsrc\\s*=\\s*[\"'](?:https?:\\/\\/[^\"']+)?\\/media\\/${id}\\/([^\"'?#]+)[^>]*>`,`gi`);
 for(const chapter of chapters){const html=String(chapter.html||'');let match;while((match=re.exec(html))){try{requested.add(decodeURIComponent(match[1]));}catch{requested.add(match[1]);}}}
 const assets=[];let total=0;const allowed=new Set(['.jpg','.jpeg','.png','.gif','.bmp','.tif','.tiff']);
 for(const name of requested){
  const ext=path.extname(name).toLowerCase();if(!allowed.has(ext))continue;
  const file=mediaPath(id,name);const stat=await fsp.stat(file).catch(()=>null);if(!stat?.isFile())continue;
  if(stat.size>MAX_EXPORT||total+stat.size>128*1024*1024)continue;
  const data=await fsp.readFile(file);total+=data.length;assets.push({name,mimeType:mime(file),data});
 }
 return assets;
}

function imageDimensions(buffer,ext){
 try{
  if(ext==='.png'&&buffer.length>24)return {width:buffer.readUInt32BE(16),height:buffer.readUInt32BE(20)};
  if(ext==='.gif'&&buffer.length>10)return {width:buffer.readUInt16LE(6),height:buffer.readUInt16LE(8)};
  if(ext==='.bmp'&&buffer.length>26)return {width:Math.abs(buffer.readInt32LE(18)),height:Math.abs(buffer.readInt32LE(22))};
  if(['.jpg','.jpeg'].includes(ext)&&buffer.length>4){let i=2;while(i<buffer.length-9){if(buffer[i]!==0xff){i++;continue;}const marker=buffer[i+1];const len=buffer.readUInt16BE(i+2);if([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker))return {height:buffer.readUInt16BE(i+5),width:buffer.readUInt16BE(i+7)};if(!len)break;i+=2+len;}}
 }catch{}
 return {width:1200,height:900};
}
function makeDocx(title,author,chapters,options={}){
 const paragraphs=[];const mediaEntries=[];const imageRelationships=[];const imageMap=new Map();
 const assets=Array.isArray(options.mediaAssets)?options.mediaAssets:[];
 for(const asset of assets){
  const ext=path.extname(asset.name||'').toLowerCase();const supported={'.jpg':'image/jpeg','.jpeg':'image/jpeg','.png':'image/png','.gif':'image/gif','.bmp':'image/bmp','.tif':'image/tiff','.tiff':'image/tiff'};
  if(!supported[ext]||!Buffer.isBuffer(asset.data))continue;
  const index=mediaEntries.length+1;const filename=`image${index}${ext}`;const rid=`rIdImage${index}`;
  const mimeType=supported[ext];mediaEntries.push({name:`word/media/${filename}`,data:asset.data,ext,mimeType,filename,rid});imageRelationships.push(`<Relationship Id="${rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${filename}"/>`);imageMap.set(asset.name,{...mediaEntries[mediaEntries.length-1],dimensions:imageDimensions(asset.data,ext)});
 }
 const titleText=String(options.chapterOnly?`${title||'Untitled Book'} - ${chapters[0]?.title||'Chapter'}`:(title||'Untitled Book'));
 const pageBreak='<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
 const runText=(text,props='')=>`<w:r>${props?`<w:rPr>${props}</w:rPr>`:''}<w:t xml:space="preserve">${xmlEscape(text)}</w:t></w:r>`;
 const paragraph=(text,style='Normal',alignment='',extra='')=>`<w:p><w:pPr>${style&&style!=='Normal'?`<w:pStyle w:val="${style}"/>`:''}${alignment?`<w:jc w:val="${alignment}"/>`:''}${extra}</w:pPr>${runText(text,style==='Heading1'?'<w:b/><w:sz w:val="32"/>':style==='Heading2'?'<w:b/><w:sz w:val="27"/>':'<w:rFonts w:ascii="Georgia" w:hAnsi="Georgia"/><w:sz w:val="22"/>')}</w:p>`;
 const imageParagraph=(entry,isCover=false)=>{
  const dims=entry.dimensions||{width:1200,height:900};const maxW=(isCover?5.4:4.6)*914400;const maxH=(isCover?7.7:6.0)*914400;const ratio=Math.max(0.01,dims.width)/Math.max(0.01,dims.height);let cx=Math.min(maxW,maxH*ratio);let cy=cx/ratio;if(cy>maxH){cy=maxH;cx=cy*ratio;}const docPr=mediaEntries.indexOf(entry)+1;
  return `<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${Math.round(cx)}" cy="${Math.round(cy)}"/><wp:docPr id="${docPr}" name="${xmlEscape(entry.filename)}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${docPr}" name="${xmlEscape(entry.filename)}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${entry.rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${Math.round(cx)}" cy="${Math.round(cy)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
 };
 const parseSrc=tag=>{const m=tag.match(/\bsrc\s*=\s*(["'])(.*?)\1/i);if(!m)return '';try{return decodeURIComponent(new URL(m[2],'http://book-studio.local').pathname.split('/').pop());}catch{return m[2].split('/').pop();}};
 const addHtmlBlock=(html,kind='paragraph',textSink=null)=>{
  const mediaPattern=/(<img\b[^>]*>|<video\b[^>]*>[\s\S]*?<\/video>|<video\b[^>]*\/?>)/gi;const parts=String(html||'').split(mediaPattern);
  for(const part of parts){if(!part)continue;
   if(/^<img\b/i.test(part)){
    const name=parseSrc(part);const asset=imageMap.get(name);
    if(asset)paragraphs.push(imageParagraph(asset,false));else paragraphs.push(paragraph(`[Image attachment: ${name||'image'} — not included in this Word file]`));
   }else if(/^<video\b/i.test(part)){
    const name=parseSrc(part)||'video attachment';paragraphs.push(paragraph(`[Video attachment: ${name}. Open the original media from BOOK STUDIO to play or edit it.]`));
   }else{
    const text=textFromHTML(part);for(const line of text.split(/\n+/).map(x=>x.trim()).filter(Boolean)){
     if(textSink)textSink.push(line);
     const style=kind==='heading1'?'Heading1':kind==='heading2'?'Heading2':'Normal';
     paragraphs.push(paragraph(line,style,kind==='blockquote'?'left':kind==='li'?'left':'',kind==='blockquote'?'<w:ind w:left="360"/>':'<w:spacing w:after="140" w:line="360" w:lineRule="auto"/>'));
    }
   }
  }
 };
 if(!options.chapterOnly&&options.frontCoverName&&imageMap.has(options.frontCoverName)){paragraphs.push(imageParagraph(imageMap.get(options.frontCoverName),true),pageBreak);}
 if(options.chapterOnly&&options.sectionCoverName&&imageMap.has(options.sectionCoverName)){paragraphs.push(imageParagraph(imageMap.get(options.sectionCoverName),true),pageBreak);}
 if(!options.chapterOnly){paragraphs.push(`<w:p><w:pPr><w:jc w:val="center"/><w:spacing w:after="240"/></w:pPr>${runText(titleText,'<w:b/><w:sz w:val="40"/>')}</w:p>`);if(author)paragraphs.push(`<w:p><w:pPr><w:jc w:val="center"/></w:pPr>${runText(author,'<w:sz w:val="24"/>')}</w:p>`);paragraphs.push(pageBreak);}
 for(let index=0;index<chapters.length;index++){
  const chapter=chapters[index];if(index&&!options.chapterOnly)paragraphs.push(pageBreak);
  paragraphs.push(paragraph(chapter.title||`Chapter ${index+1}`,'Heading1','center','<w:keepNext/>'));
  const html=String(chapter.html||'');
  const chapterBodyStart=paragraphs.length;
  const parsedBodyText=[];
  const blocks=html.match(/<(p|h[1-6]|li|blockquote|pre|div)\b[^>]*>[\s\S]*?<\/\1\s*>/gi)||[];
  if(blocks.length){for(const block of blocks){const opening=block.match(/^<([a-z0-9]+)/i)?.[1]?.toLowerCase()||'p';const kind=opening==='h1'||opening==='h2'||opening==='h3'?'heading1':opening==='li'?'li':opening==='blockquote'?'blockquote':'paragraph';addHtmlBlock(block,kind,parsedBodyText);}}
  else if(html.trim())addHtmlBlock(html,'paragraph',parsedBodyText);
  else if(chapter.text)for(const line of String(chapter.text).replace(/\r/g,'').split(/\n+/).filter(x=>x.trim())){parsedBodyText.push(line.trim());paragraphs.push(paragraph(line.trim()));}

  // Android Chrome's contenteditable can emit an empty block followed by a
  // bare text node (for example: <p></p>the actual manuscript). The old
  // block-only regex saw the empty <p>, considered parsing successful, and
  // silently omitted the text node. Compare against the server's canonical
  // text extraction and rebuild this chapter body from that source whenever
  // the HTML parser has dropped or changed any text.
  const canonicalText=String(chapter.text??textFromHTML(html)??'').replace(/\r/g,'').trim();
  const normalizeComparable=value=>String(value||'').normalize('NFC').replace(/\s+/g,' ').trim();
  if(normalizeComparable(parsedBodyText.join(' '))!==normalizeComparable(canonicalText)){
    paragraphs.splice(chapterBodyStart);
    for(const line of canonicalText.split(/\n+/).map(x=>x.trim()).filter(Boolean))paragraphs.push(paragraph(line));
    // Text is authoritative. Retain chapter media too; when malformed HTML
    // prevents reliable inline positioning, append its media in source order
    // rather than losing it or silently dropping the manuscript text.
    const mediaPattern=/<img\b[^>]*>|<video\b[^>]*>[\s\S]*?<\/video>|<video\b[^>]*\/?>/gi;
    for(const match of html.matchAll(mediaPattern)){
      const tag=match[0];
      if(/^<img\b/i.test(tag)){
        const name=parseSrc(tag);const asset=imageMap.get(name);
        if(asset)paragraphs.push(imageParagraph(asset,false));
        else paragraphs.push(paragraph(`[Image attachment: ${name||'image'} — not included in this Word file]`));
      }else{
        const name=parseSrc(tag)||'video attachment';
        paragraphs.push(paragraph(`[Video attachment: ${name}. Open the original media from BOOK STUDIO to play or edit it.]`));
      }
    }
  }
 }
 if(!options.chapterOnly&&options.backCoverName&&imageMap.has(options.backCoverName)){paragraphs.push(pageBreak,imageParagraph(imageMap.get(options.backCoverName),true));}
 const page=options.settings?.pageSize==='A4'?{w:11906,h:16838}:options.settings?.pageSize==='Letter'?{w:12240,h:15840}:{w:8391,h:11906};
 const mmToTwips=v=>Math.round((Number(v)||20)*56.6929);
 const margins={top:mmToTwips(options.settings?.marginTop),bottom:mmToTwips(options.settings?.marginBottom),left:mmToTwips(options.settings?.marginInside),right:mmToTwips(options.settings?.marginOutside)};
 const document=`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>${paragraphs.join('')}<w:sectPr><w:pgSz w:w="${page.w}" w:h="${page.h}"/><w:pgMar w:top="${margins.top}" w:right="${margins.right}" w:bottom="${margins.bottom}" w:left="${margins.left}"/></w:sectPr></w:body></w:document>`;
 const rels=`<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`;
 const typeDefaults=[['rels','application/vnd.openxmlformats-package.relationships+xml'],['xml','application/xml']];for(const entry of mediaEntries){const ext=entry.ext.slice(1);if(!typeDefaults.some(x=>x[0]===ext))typeDefaults.push([ext,entry.mimeType]);}
 const types=`<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">${typeDefaults.map(([ext,type])=>`<Default Extension="${ext}" ContentType="${type}"/>`).join('')}<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`;
 const docRels=`<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>${imageRelationships.join('')}</Relationships>`;
 const styles=`<?xml version="1.0" encoding="UTF-8"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:rPr><w:rFonts w:ascii="Georgia" w:hAnsi="Georgia"/><w:sz w:val="22"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="480" w:after="240"/><w:jc w:val="center"/></w:pPr><w:rPr><w:b/><w:sz w:val="32"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="280" w:after="160"/></w:pPr><w:rPr><w:b/><w:sz w:val="27"/></w:rPr></w:style></w:styles>`;
 const core=`<?xml version="1.0" encoding="UTF-8"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xmlEscape(titleText)}</dc:title><dc:creator>${xmlEscape(author)}</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${now()}</dcterms:created></cp:coreProperties>`;
 return zip([{name:'[Content_Types].xml',data:types},{name:'_rels/.rels',data:rels},{name:'word/document.xml',data:document},{name:'word/_rels/document.xml.rels',data:docRels},{name:'word/styles.xml',data:styles},{name:'docProps/core.xml',data:core},...mediaEntries.map(x=>({name:x.name,data:x.data}))]);
}

function sendFile(res,file,name,contentType){const stream=fs.createReadStream(file);res.writeHead(200,{'Content-Type':contentType||mime(file),'Content-Disposition':contentDisposition(name||path.basename(file)),'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});stream.pipe(res);stream.on('error',()=>{if(!res.headersSent)fail(res,500,'File read failed');});}
async function serveStatic(req,res,pathname){let rel=decodeURIComponent(pathname==='/'?'/index.html':pathname);if(rel.includes('\0'))return fail(res,400,'Invalid path');const file=path.resolve(PUBLIC_ROOT,'.'+rel);if(!inside(PUBLIC_ROOT,file))return fail(res,403,'Forbidden');const st=await fsp.stat(file).catch(()=>null);if(!st?.isFile())return fail(res,404,'Not found');res.writeHead(200,{'Content-Type':mime(file),'Content-Length':st.size,'Cache-Control':file.endsWith('.html')?'no-cache':'public, max-age=3600','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'"});fs.createReadStream(file).pipe(res);}

async function handler(req,res){try{if(['POST','PUT','PATCH','DELETE'].includes(req.method)&&req.headers.origin){const origin=new URL(req.headers.origin);const host=String(req.headers.host||'').toLowerCase();if(!['127.0.0.1','localhost','[::1]'].includes(origin.hostname)||origin.host.toLowerCase()!==host)return fail(res,403,'Cross-origin request blocked');}const url=new URL(req.url,`http://${HOST}:${PORT}`);const p=url.pathname;
 if(p==='/api/health'&&req.method==='GET'){return json(res,200,{ok:true,app:'BOOK STUDIO',version:'1.0.9',storageRoot:STORAGE_ROOT,drive:await drive.publicSettings(),ffmpeg:spawnSync(process.env.FFMPEG_PATH||'ffmpeg',['-version'],{stdio:'ignore'}).status===0,ffprobe:spawnSync(process.env.FFPROBE_PATH||'ffprobe',['-version'],{stdio:'ignore'}).status===0});}
 if(p==='/api/drive/config'&&req.method==='GET')return json(res,200,await drive.publicSettings());
 if(p==='/api/drive/books'&&req.method==='GET'){
   const status=await drive.publicSettings();if(!status.connected)throw Object.assign(new Error('Connect a Google account first.'),{statusCode:401});if(!status.fullDriveAccess)throw Object.assign(new Error('Reconnect Google Drive and grant full Drive access to browse existing books.'),{statusCode:403});
   const result=await drive.listBookFolders(),local=await listBooks();const imported=new Map(local.filter(b=>b.driveSync?.folderId).map(b=>[b.driveSync.folderId,b.id]));
   return json(res,200,{...result,books:result.books.map(b=>({...b,localBookId:imported.get(b.id)||''}))});
 }
 const driveImportMatch=p.match(/^\/api\/drive\/books\/([a-zA-Z0-9_-]{8,80})\/import$/);if(driveImportMatch&&req.method==='POST')return json(res,200,await importDriveBook(driveImportMatch[1]));
 if(p==='/api/drive/config'&&req.method==='PUT'){const body=await readJSONBody(req);return json(res,200,await drive.saveSettings(body));}
 if(p==='/api/drive/auth/start'&&req.method==='POST')return json(res,200,{url:await drive.makeAuthorizationUrl()});
 if(p==='/api/drive/oauth/callback'&&req.method==='GET'){
   const result=await drive.completeAuthorization(Object.fromEntries(url.searchParams.entries()));
   res.writeHead(303,{'Location':'/?drive=connected','Cache-Control':'no-store','Referrer-Policy':'no-referrer'});return res.end();
 }
 if(p==='/api/drive/disconnect'&&req.method==='POST')return json(res,200,await drive.disconnect());
 if(p==='/api/books'&&req.method==='GET')return json(res,200,{books:await listBooks()});
 if(p==='/api/books'&&req.method==='POST'){const b=await readJSONBody(req);return json(res,201,await createBook(b));}
 let m=p.match(/^\/api\/books\/([a-zA-Z0-9_-]{8,80})\/save$/);
 if(m&&req.method==='POST'){
   const id=m[1];const book=await loadBook(id);let totalWords=0,savedChapters=0;
   for(const item of book.chapters){
     const chapter=await loadChapter(id,item.id);
     const count=chapter.text?chapter.text.split(/\s+/).filter(Boolean).length:0;
     item.wordCount=count;totalWords+=count;savedChapters++;
     await writeAtomic(path.join(chapterPath(id,item.id),'chapter.json'),JSON.stringify(item,null,2));
   }
   book.wordCount=totalWords;book.lastSavedAt=now();
   const saved=await saveBook(book);
   return json(res,200,{ok:true,book:saved,savedChapters,savedWords:totalWords,savedAt:saved.updatedAt});
 }
 m=p.match(/^\/api\/books\/([a-zA-Z0-9_-]{8,80})$/);
 if(m){const id=m[1];if(req.method==='GET')return json(res,200,{book:await ensureBookSkeleton(id)});if(req.method==='PUT'){const body=await readJSONBody(req);const book=await loadBook(id);if(body.title!==undefined)book.title=safeName(body.title,'Untitled Book');if(body.author!==undefined)book.author=String(body.author).slice(0,160);if(body.description!==undefined)book.description=String(body.description).slice(0,2000);if(body.settings&&typeof body.settings==='object')book.settings={...defaultSettings(),...book.settings,...body.settings};if(body.cover!==undefined)book.cover=body.cover;if(body.frontCover!==undefined)book.frontCover=body.frontCover;if(body.backCover!==undefined)book.backCover=body.backCover;return json(res,200,{book:await saveBook(book)});}if(req.method==='DELETE'){const b=await loadBook(id);const backup=path.join(STORAGE_ROOT,'_TRASH');await fsp.mkdir(backup,{recursive:true});await fsp.rename(bookPath(id),path.join(backup,`${id}-${Date.now()}`));return json(res,200,{ok:true,deleted:b.title,trashed:true});}}
 m=p.match(/^\/api\/books\/([a-zA-Z0-9_-]{8,80})\/covers\/(front|back)$/);
 if(m){const [,id,side]=m;if(req.method==='POST'){const result=await uploadMedia(id,req,url.searchParams.get('name'));const book=await loadBook(id);book[side==='front'?'frontCover':'backCover']=result;if(side==='front')book.cover=result;await saveBook(book);return json(res,201,{cover:result,book});}if(req.method==='DELETE'){const book=await loadBook(id);book[side==='front'?'frontCover':'backCover']=null;if(side==='front')book.cover=null;return json(res,200,{book:await saveBook(book)});}}
 m=p.match(/^\/api\/books\/([a-zA-Z0-9_-]{8,80})\/chapters$/);if(m){const id=m[1];if(req.method==='GET'){const b=await loadBook(id);return json(res,200,{chapters:b.chapters});}if(req.method==='POST'){return json(res,201,{chapter:await createChapter(id,await readJSONBody(req))});}if(req.method==='PATCH'){const b=await reorderChapters(id,(await readJSONBody(req)).order);return json(res,200,{book:b});}}
 m=p.match(/^\/api\/books\/([a-zA-Z0-9_-]{8,80})\/chapters\/([a-zA-Z0-9_-]{8,80})$/);if(m){const [,id,cid]=m;if(req.method==='GET')return json(res,200,{chapter:await loadChapter(id,cid)});if(req.method==='PUT')return json(res,200,await saveChapter(id,cid,await readJSONBody(req)));if(req.method==='DELETE'){const book=await loadBook(id);if(book.chapters.length<=1)throw Object.assign(new Error('A book must keep at least one chapter'),{statusCode:409});const meta=await loadChapter(id,cid);await fsp.rm(chapterPath(id,cid),{recursive:true,force:true});book.chapters=book.chapters.filter(c=>c.id!==cid);book.chapters.forEach((c,i)=>c.order=i);let total=0;for(const c of book.chapters){total+=Number(c.wordCount)||0;await writeAtomic(path.join(chapterPath(id,c.id),'chapter.json'),JSON.stringify(c,null,2));}book.wordCount=total;await saveBook(book);return json(res,200,{ok:true,deleted:meta.title});}}
 m=p.match(/^\/api\/books\/([a-zA-Z0-9_-]{8,80})\/chapters\/([a-zA-Z0-9_-]{8,80})\/history$/);if(m&&req.method==='GET'){const dir=path.join(bookPath(m[1]),'History',m[2]);const files=(await fsp.readdir(dir).catch(()=>[])).filter(x=>x.endsWith('.html')).sort().reverse();return json(res,200,{history:files.map(name=>({name,createdAt:new Date(Number(name.split('-')[0])).toISOString()}))});}
 m=p.match(/^\/api\/books\/([a-zA-Z0-9_-]{8,80})\/chapters\/([a-zA-Z0-9_-]{8,80})\/history\/restore$/);if(m&&req.method==='POST'){const [,id,cid]=m;const body=await readJSONBody(req);const name=String(body.name||'');if(!/^\d{10,}-[a-f0-9]+\.html$/.test(name))throw Object.assign(new Error('Invalid history entry'),{statusCode:400});const dir=path.join(bookPath(id),'History',cid),file=path.resolve(dir,name);if(!inside(dir,file)||!await fsp.stat(file).catch(()=>null))throw Object.assign(new Error('History entry not found'),{statusCode:404});const old=await fsp.readFile(file,'utf8');const meta=await readJSON(path.join(chapterPath(id,cid),'chapter.json'));if(!meta)throw Object.assign(new Error('Chapter not found'),{statusCode:404});return json(res,200,await saveChapter(id,cid,{html:old,title:meta.title}));}
 m=p.match(/^\/api\/books\/([a-zA-Z0-9_-]{8,80})\/notes$/);if(m){const f=path.join(bookPath(m[1]),'Notes','notes.json');if(req.method==='GET')return json(res,200,{notes:await readJSON(f,[])});if(req.method==='PUT'){const b=await readJSONBody(req);if(!Array.isArray(b.notes))throw Object.assign(new Error('Notes must be an array'),{statusCode:400});await writeAtomic(f,JSON.stringify(b.notes.slice(0,1000),null,2));return json(res,200,{ok:true});}}
 m=p.match(/^\/api\/books\/([a-zA-Z0-9_-]{8,80})\/media$/);if(m&&req.method==='POST'){const result=await uploadMedia(m[1],req,url.searchParams.get('name'));return json(res,201,result);}
 m=p.match(/^\/api\/books\/([a-zA-Z0-9_-]{8,80})\/media\/([^/]+)\/cut$/);if(m&&req.method==='POST'){return json(res,200,await cutMedia(m[1],decodeURIComponent(m[2]),await readJSONBody(req)));}
 m=p.match(/^\/api\/books\/([a-zA-Z0-9_-]{8,80})\/media\/([^/]+)$/);if(m&&req.method==='DELETE'){const f=mediaPath(m[1],decodeURIComponent(m[2]));await fsp.rm(f,{force:true});return json(res,200,{ok:true});}
 m=p.match(/^\/api\/books\/([a-zA-Z0-9_-]{8,80})\/drive\/sync$/);
 if(m&&req.method==='POST'){
   const id=m[1],book=await loadBook(id),chapters=[];
   for(const meta of book.chapters)chapters.push(await loadChapter(id,meta.id));
   if(!chapters.length)throw Object.assign(new Error('This book has no chapters to sync.'),{statusCode:400});
   const mediaFiles=[];
   for(const cover of [book.frontCover,book.backCover]){
     if(!cover?.name)continue;
     const file=mediaPath(id,cover.name);const st=await fsp.stat(file).catch(()=>null);
     if(st?.isFile())mediaFiles.push({name:cover.name,mimeType:mime(file),data:await fsp.readFile(file)});
   }
   const result=await drive.syncBook({book,chapters,fullDocx:await compileBook(id,'docx'),chapterDocx:async chapter=>makeDocx(book.title,book.author||'',[{...chapter,title:chapter.title||'Chapter'}],{chapterOnly:true,sectionCoverName:chapter.title==='Front Cover'?book.frontCover?.name:chapter.title==='Last Cover'?book.backCover?.name:'',mediaAssets:await loadDocxMediaAssets(id,[chapter],book),settings:book.settings||{}}),mediaFiles,targetFolderId:book.driveSync?.folderId||'',completeFileId:book.driveSync?.completeFileId||''});
   for(let i=0;i<book.chapters.length;i++){const uploaded=result.chapters[i];if(uploaded?.id){book.chapters[i].sourceDriveFileId=uploaded.id;book.chapters[i].sourceDriveFileName=uploaded.name;await writeAtomic(path.join(chapterPath(id,book.chapters[i].id),'chapter.json'),JSON.stringify(book.chapters[i],null,2));}}
   book.driveSync={...(book.driveSync||{}),email:(await drive.publicSettings()).email||'',syncedAt:now(),folderId:result.bookFolder.id,folderUrl:result.bookFolder.webViewLink||'',uploaded:result.uploaded,completeFileId:result.completeManuscriptId,chapterFileIds:result.chapters.map(file=>file.id).filter(Boolean),source:'Google Drive'};
   await saveBook(book);
   return json(res,200,{ok:true,...result,syncedAt:book.driveSync.syncedAt});
 }
 m=p.match(/^\/api\/books\/([a-zA-Z0-9_-]{8,80})\/export\/(html|txt|epub|docx|zip)$/);if(m&&req.method==='GET'){const [,id,format]=m;const data=await compileBook(id,format);const book=await loadBook(id);const ext=format==='html'?'html':format;const type=format==='epub'?'application/epub+zip':format==='docx'?MIME['.docx']:format==='zip'?'application/zip':format==='html'?'text/html; charset=utf-8':'text/plain; charset=utf-8';res.writeHead(200,{'Content-Type':type,'Content-Length':data.length,'Content-Disposition':contentDisposition(`${safeName(book.title)}.${ext}`),'Cache-Control':'no-store'});return res.end(data);}
 m=p.match(/^\/media\/([a-zA-Z0-9_-]{8,80})\/([^/]+)$/);if(m&&(req.method==='GET'||req.method==='HEAD')){const f=mediaPath(m[1],decodeURIComponent(m[2]));const st=await fsp.stat(f).catch(()=>null);if(!st?.isFile())return fail(res,404,'Media not found');const range=req.headers.range;let start=0,end=st.size-1,status=200;if(range){const match=String(range).match(/^bytes=(\d*)-(\d*)$/);if(!match)return fail(res,416,'Invalid byte range');if(match[1]===''&&match[2]===''){return fail(res,416,'Invalid byte range');}if(match[1]===''){const suffix=Number(match[2]);start=Math.max(0,st.size-suffix);}else start=Number(match[1]);if(match[2]!==''&&match[1]!=='')end=Number(match[2]);if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end<start||start>=st.size)return fail(res,416,'Requested range is not satisfiable');end=Math.min(end,st.size-1);status=206;}const headers={'Content-Type':mime(f),'Content-Length':end-start+1,'Accept-Ranges':'bytes','Cache-Control':'private, max-age=3600','X-Content-Type-Options':'nosniff'};if(status===206)headers['Content-Range']=`bytes ${start}-${end}/${st.size}`;res.writeHead(status,headers);if(req.method==='HEAD')return res.end();return fs.createReadStream(f,{start,end}).pipe(res);}
 if(req.method==='GET'||req.method==='HEAD')return serveStatic(req,res,p);
 return fail(res,404,'Route not found');
 }catch(err){console.error('[BOOK STUDIO]',err.stack||err.message);if(!res.headersSent)return fail(res,err.statusCode||500,err.statusCode?err.message:'Internal server error');res.destroy(err);}}

(async()=>{await ensureRoots();const server=http.createServer(handler);server.maxHeadersCount=100;server.requestTimeout=30*60*1000;server.headersTimeout=60*1000;server.listen(PORT,HOST,()=>{console.log('');console.log('  BOOK STUDIO — local writing server');console.log(`  http://${HOST}:${PORT}`);console.log(`  Storage: ${STORAGE_ROOT}`);console.log(`  FFmpeg: ${spawnSync(process.env.FFMPEG_PATH||'ffmpeg',['-version'],{stdio:'ignore'}).status===0?'available':'not found (install with pkg install ffmpeg)'}`);console.log('  Keep this terminal open while using the studio.');console.log('');});server.on('error',e=>{console.error(e.message);process.exitCode=1;});})();
