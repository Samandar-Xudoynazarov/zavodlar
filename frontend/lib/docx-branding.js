import {loadBrand} from './document-branding';
import {headerLines,hasLetterhead} from './letterhead';
const esc=s=>String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
const FONT='<w:rFonts w:ascii="Times New Roman" w:cs="Times New Roman" w:eastAsia="Times New Roman" w:hAnsi="Times New Roman"/>';
const p=s=>'<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:t xml:space="preserve">'+esc(s)+'</w:t></w:r></w:p>';
const NONE='<w:top w:val="none" w:color="FFFFFF" w:sz="0"/><w:left w:val="none" w:color="FFFFFF" w:sz="0"/><w:bottom w:val="none" w:color="FFFFFF" w:sz="0"/>';

/** Rasm o'lchami (piksel) — brauzerda */
async function imageSize(src){const img=new Image();await new Promise((resolve,reject)=>{img.onload=resolve;img.onerror=()=>reject(new Error('Zavod blanki rasmi ochilmadi'));img.src=src;});return {w:img.naturalWidth||img.width,h:img.naturalHeight||img.height};}

/** Rasmni DOCX ichiga qo'shadi va <w:drawing> qaytaradi (maxW×maxH twip ichiga sig'diriladi) */
async function drawing(zip,src,name,rId,id,maxW,maxH){
 const {w,h}=await imageSize(src);const k=Math.min(maxW/w,maxH/h),cx=Math.round(w*k*635),cy=Math.round(h*k*635);
 const ext=src.startsWith('data:image/png')?'png':'jpeg';zip.file('word/media/'+name+'.'+ext,src.split(',')[1],{base64:true});
 const relPath='word/_rels/document.xml.rels';let rel=zip.file(relPath)?await zip.file(relPath).async('string'):'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>';
 if(!rel.includes('Id="'+rId+'"'))rel=rel.replace('</Relationships>','<Relationship Id="'+rId+'" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/'+name+'.'+ext+'"/></Relationships>');zip.file(relPath,rel);
 let ct=await zip.file('[Content_Types].xml').async('string');if(!ct.includes('Extension="'+ext+'"'))ct=ct.replace('</Types>','<Default Extension="'+ext+'" ContentType="image/'+ext+'"/></Types>');zip.file('[Content_Types].xml',ct);
 return '<w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><wp:extent cx="'+cx+'" cy="'+cy+'"/><wp:docPr id="'+id+'" name="'+name+'"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="'+id+'" name="'+name+'"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="'+rId+'"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="'+cx+'" cy="'+cy+'"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing>';
}

/** Sahifadagi matn kengligi (twip) — sectPr'dan */
function textWidth(xml){const sz=xml.match(/<w:pgSz[^>]*w:w="(\d+)"/),l=xml.match(/<w:pgMar[^>]*w:left="(\d+)"/),r=xml.match(/<w:pgMar[^>]*w:right="(\d+)"/);return sz?(+sz[1])-(+(l?.[1]||1440))-(+(r?.[1]||1440)):9700;}

const small=(t)=>'<w:p><w:pPr><w:spacing w:after="0" w:before="0" w:line="228"/></w:pPr><w:r><w:rPr>'+FONT+'<w:sz w:val="15"/><w:szCs w:val="15"/></w:rPr><w:t xml:space="preserve">'+esc(t)+'</w:t></w:r></w:p>';
const tc=(w,body,right,mar)=>'<w:tc><w:tcPr><w:tcW w:type="dxa" w:w="'+w+'"/><w:tcBorders>'+NONE+(right?'<w:right w:val="single" w:color="000000" w:sz="6"/>':'<w:right w:val="none" w:color="FFFFFF" w:sz="0"/>')+'</w:tcBorders>'+(mar||'')+'<w:vAlign w:val="center"/></w:tcPr>'+(body||'<w:p/>')+'</w:tc>';

/** Zavod blanki (header) — Word XML. b — /factory-profile javobi */
export async function letterheadDocx(zip,b,width=9700){
 if(b.letterhead)return '<w:p><w:pPr><w:spacing w:after="120" w:before="0"/><w:jc w:val="center"/></w:pPr><w:r>'+await drawing(zip,b.letterhead,'factory-letterhead','rIdFactoryLetterhead',90002,width,3200)+'</w:r></w:p>';
 if(hasLetterhead(b)){
  const side=Math.round(width*0.39),mid=width-2*side;
  let center;
  if(b.logo)center='<w:p><w:pPr><w:spacing w:after="0" w:before="0"/><w:jc w:val="center"/></w:pPr><w:r>'+await drawing(zip,b.logo,'factory-logo','rIdFactoryLogo',90001,mid-200,1700)+'</w:r></w:p>';
  else center=(headerLines(b.headerCenter).length?headerLines(b.headerCenter):[b.shortName||b.company||'']).map(t=>'<w:p><w:pPr><w:spacing w:after="0" w:before="0"/><w:jc w:val="center"/></w:pPr><w:r><w:rPr>'+FONT+'<w:b/><w:bCs/><w:color w:val="2E6E7E"/><w:sz w:val="56"/><w:szCs w:val="56"/></w:rPr><w:t xml:space="preserve">'+esc(t)+'</w:t></w:r></w:p>').join('');
  const left=headerLines(b.headerLeft).map(small).join(''),right=headerLines(b.headerRight).map(small).join('');
  const bottom=String(b.headerBottom||'').trim()||[b.address,b.phone&&('Тел. '+b.phone)].filter(Boolean).join('. ');
  return '<w:tbl><w:tblPr><w:tblW w:type="dxa" w:w="'+width+'"/><w:tblBorders>'+NONE+'<w:right w:val="none" w:color="FFFFFF" w:sz="0"/><w:insideH w:val="none" w:color="FFFFFF" w:sz="0"/><w:insideV w:val="none" w:color="FFFFFF" w:sz="0"/></w:tblBorders><w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid><w:gridCol w:w="'+side+'"/><w:gridCol w:w="'+mid+'"/><w:gridCol w:w="'+side+'"/></w:tblGrid><w:tr>'
   +tc(side,left,true,'<w:tcMar><w:left w:type="dxa" w:w="200"/><w:right w:type="dxa" w:w="120"/></w:tcMar>')+tc(mid,center,true)+tc(side,right,false,'<w:tcMar><w:left w:type="dxa" w:w="160"/></w:tcMar>')+'</w:tr></w:tbl>'
   +(bottom?'<w:p><w:pPr><w:pBdr><w:top w:val="double" w:color="000000" w:sz="6" w:space="2"/></w:pBdr><w:spacing w:after="0" w:before="120"/><w:jc w:val="center"/></w:pPr><w:r><w:rPr>'+FONT+'<w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr><w:t xml:space="preserve">'+esc(bottom)+'</w:t></w:r></w:p>':'');
 }
 // blank kiritilmagan — oddiy: logo + nom + manzil
 let head='';
 if(b.logo)head='<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r>'+await drawing(zip,b.logo,'factory-logo','rIdFactoryLogo',90001,1800,900)+'</w:r></w:p>';
 return head+p(b.company)+p([b.address,b.phone].filter(Boolean).join(' · '))+p([b.tin?'STIR: '+b.tin:'',b.bankDetails].filter(Boolean).join(' · '));
}

export async function brandDocx(zip){
 const b=await loadBrand();let xml=await zip.file('word/document.xml').async('string');
 const doc=new DOMParser().parseFromString(xml,'application/xml'),body=doc.getElementsByTagName('w:body')[0];
 if(!body)throw new Error('Word shabloni noto‘g‘ri');
 const children=[...body.children],cut=children.findIndex(n=>n.textContent.includes('{{KUN}}'));
 if(cut<0)throw new Error('Word shablonida sana belgisi topilmadi');
 for(const n of children.slice(0,cut))n.remove();
 // Replace the legacy factory name in the accounting title and approval line.
 for(const n of [...body.children])if(n.tagName==='w:p'&&/энерго|энергокурилиш/i.test(n.textContent)){
  const text=n.textContent.includes('директори')?b.company+' rahbari ______________ {{DIREKTOR}}':b.company+' — {{OY}} oyida ishlab chiqarilgan mahsulotlar ro‘yxati';
  const replacement=new DOMParser().parseFromString('<w:p xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:r><w:t>'+esc(text)+'</w:t></w:r></w:p>','application/xml').documentElement;n.replaceWith(doc.importNode(replacement,true));
 }
 xml=new XMLSerializer().serializeToString(doc);
 const head=await letterheadDocx(zip,b,textWidth(xml));
 xml=xml.replace(/<w:body[^>]*>/,m=>m+head);zip.file('word/document.xml',xml);return b;
}
