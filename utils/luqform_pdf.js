'use strict';
const path=require('node:path');
const fs=require('node:fs/promises');
const {PDFDocument,rgb}=require('pdf-lib');
const fontkit=require('@pdf-lib/fontkit');
const sharp=require('sharp');
const R=require('../public/js/document_rich');
const {SIZES}=require('./document');
const {validatePdfLayout}=require('./form_pdf_layout');
const L=R.LAYOUT,PT=72/25.4,INSET=L.insetPx*L.ptPerPx,DEFAULT_SIZE=L.defaultFontPt,LINE=L.lineHeight,
  CELL_INSET=(L.cellPaddingPx+L.cellBorderPx/2)*L.ptPerPx,TABLE_MARGIN=L.tableMarginPx*L.ptPerPx,
  MIN_ROW=DEFAULT_SIZE*L.minRowEm,MAX_PDF_BYTES=12*1024*1024,MAX_PAGES=30;
const ink=rgb(.086,.129,.176),border=rgb(.325,.404,.486);
function invalid(message){throw Object.assign(Error(message),{status:400});}
const fontDirectory=path.join(__dirname,'..','public','css','document-fonts');
const fontBytes=new Map();
async function loadFont(name){
  if(!fontBytes.has(name)){
    const pending=fs.readFile(path.join(fontDirectory,name+'.ttf'));
    fontBytes.set(name,pending);
    pending.catch(()=>fontBytes.delete(name));
  }
  return fontBytes.get(name);
}
function fontFile(run){
  return R.fontFamily(run.font)+'-'+(run.bold&&run.italic?'BoldItalic':run.bold?'Bold':run.italic?'Italic':'Regular');
}

// Bundled raster glyphs avoid OS-dependent emoji fonts on Windows/Railway.
const emojiPath=path.join(__dirname,'..','assets','form-pdf-emoji','noto-emoji.json');
let emojiAssets;
function loadEmojiAssets(){
  if(!emojiAssets){emojiAssets=fs.readFile(emojiPath,'utf8').then(JSON.parse);emojiAssets.catch(()=>{emojiAssets=null;});}
  return emojiAssets;
}
const segmenter=new Intl.Segmenter(undefined,{granularity:'grapheme'});
const emojiPresentation=/[\p{Emoji_Presentation}\uFE0F\u20E3\u200D]/u;
// A bounded multi-page PDF renderer. Only validated structured document
// blocks are rendered, never HTML, client-provided PDFs or external URLs.
async function renderFormPdf(form,previewLayout,{documentNumber=null}={}){
  require('./luqform').assertOpen(form);
  const d=form.document;
  if(R.Smart.systemFields(d).length){
    if(typeof documentNumber!=='string'||!documentNumber)invalid('Save and allocate an official document number before exporting.');
    try{require('../public/js/document_naming').validateName(documentNumber);}catch{invalid('Invalid official document number.');}
  }
  const fieldText=field=>field.kind==='system'?R.Smart.systemValue(field,documentNumber):R.Smart.display(field,form.answers[field.id]||'');
  const pdf=await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const [pw,ph]=SIZES[d.paper],w=(d.orientation==='landscape'?ph:pw)*PT,h=(d.orientation==='landscape'?pw:ph)*PT;
  const fonts=new Map(),images=new Map(),emojiImages=new Map();

  async function namedFont(name){
    if(!fonts.has(name)){
      const font=await pdf.embedFont(await loadFont(name),{subset:true});
      fonts.set(name,{font,glyphs:new Set(font.getCharacterSet())});
    }
    return fonts.get(name);
  }
  async function fontFor(run){return namedFont(fontFile(run));}
  async function picture(block){
    const key=block.mime+':'+block.data;
    if(!images.has(key)){
      try{
        const bytes=Buffer.from(block.data,'base64');
        // Decode WebP/PNG through a bounded raster decoder; JPEG is decoded
        // for validation and then embedded without re-encoding. No original file is modified.
        const raster=sharp(bytes,{limitInputPixels:1600*1600,failOn:'error'});
        const metadata=await raster.metadata();
        if(!metadata.width||!metadata.height||metadata.width>1600||metadata.height>1600)invalid('Invalid PDF picture dimensions.');
        let image;
        if(block.mime==='image/jpeg'){
          await raster.raw().toBuffer();
          image=await pdf.embedJpg(bytes);
        }else image=await pdf.embedPng(await raster.png().toBuffer());
        images.set(key,image);
      }catch(e){if(e.status)throw e;invalid('A picture could not be rendered. Check the source document image.');}
    }
    return images.get(key);
  }
  async function emojiImage(cluster){
    const key=cluster.replace(/\uFE0F/g,'');
    const assets=await loadEmojiAssets();
    const name=Object.hasOwn(assets.sequences,key)?assets.sequences[key]:null;
    if(!name)return null;
    if(!emojiImages.has(name)){
      if(emojiImages.size>=256)invalid('PDF contains too many distinct emoji. Reduce the number of symbols.');
      emojiImages.set(name,await pdf.embedPng(Buffer.from(assets.images[name],'base64')));
    }
    return emojiImages.get(name);
  }
  function checkHeight(height){
    if(height>h*MAX_PAGES+.1)invalid('Content exceeds the 30-page PDF limit.');
  }
  // Paragraphs preserve formatting, whitespace/newlines, word wrapping, and
  // long unbroken text. Unsupported glyphs fail before any file is published.
  async function paragraph(block,width,minimumSize=DEFAULT_SIZE,alignedField=false){
    const lines=[];let line={parts:[],width:0,height:0};
    function finish(wrapped=false){
      // With pre-wrap, trailing spaces hang at the end of a visual line:
      // don't use them to shift centered/right text or stretch a justified line.
      if(alignedField)while(line.parts.length&&/^[^\S\n]+$/u.test(line.parts.at(-1).text)){
        line.width-=line.parts.pop().width;
      }
      line.height=Math.max(line.height,minimumSize*LINE);line.wrapped=wrapped;
      lines.push(line);line={parts:[],width:0,height:0};
      if(lines.length>3000)invalid('Paragraph exceeds the PDF line limit.');
    }
    function append(text,style,measured){
      if(!text)return;
      line.parts.push({...style,text,width:measured});
      line.width+=measured;line.height=Math.max(line.height,style.size*LINE);
    }
    for(const run of block.runs){
      const {font,glyphs}=await fontFor(run),size=run.size||DEFAULT_SIZE;
      const style={font,size,underline:!!run.underline};
      const value=run.text.replace(/\r\n?/g,'\n').replace(/\t/g,'    ');
      for(const token of value.match(/\n|[^\S\n]+|[^\s]+/gu)||[]){
        if(token==='\n'){line.height=Math.max(line.height,size*LINE);finish();continue;}
        const parts=[];let plain='',plainStyle=style;
        function flushPlain(){if(plain){parts.push({text:plain,style:plainStyle,width:plainStyle.font.widthOfTextAtSize(plain,size)});plain='';}}
        for(const {segment:cluster} of segmenter.segment(token)){
          const codes=[...cluster].map(char=>char.codePointAt(0));
          let selected={font,glyphs},image=null;
          const isBox=/^[\u2610-\u2612\u2713-\u2718]$/u.test(cluster);
          if(isBox)selected=await namedFont('NotoSansSymbols2-Regular');
          if(!isBox&&emojiPresentation.test(cluster))image=await emojiImage(cluster);
          const has=()=>codes.every(code=>selected.glyphs.has(code));
          if(!image&&!has()){
            // The existing Noto fonts remain available for characters the
            // metric-compatible desktop fonts do not contain.
            const primary=R.fontFamily(run.font),family=primary.endsWith('Sans')?'NotoSans':'NotoSerif';
            const variant=run.bold&&run.italic?'BoldItalic':run.bold?'Bold':run.italic?'Italic':'Regular';
            selected=await namedFont(family+'-'+variant);
            if(!has())image=await emojiImage(cluster);
          }
          if(image){
            flushPlain();const height=size*1.1,width=height*image.width/image.height;
            parts.push({text:cluster,style:{...style,image,emojiHeight:height},width});
          }else if(has()){
            if(plainStyle.font!==selected.font){flushPlain();plainStyle={...style,font:selected.font};}
            plain+=cluster;
          }else {
            const labels=codes.map(code=>'U+'+code.toString(16).toUpperCase()).join(' ');
            invalid('PDF cannot render character '+labels+'. Replace the unsupported character and try again.');
          }
        }
        flushPlain();
        const total=parts.reduce((sum,p)=>sum+p.width,0);
        if(alignedField&&line.parts.length&&/^[^\S\n]+$/u.test(token)){
          for(const part of parts)append(part.text,part.style,part.width);
          continue;
        }
        if(total<=width+.001){
          if(line.parts.length&&line.width+total>width+.001)finish(true);
          for(const part of parts)append(part.text,part.style,part.width);
          continue;
        }
        // A long token wraps at grapheme boundaries, including emoji.
        for(const part of parts){
          if(part.style.image){
            if(part.width>width+.001)invalid('A text field or column is too narrow for its emoji.');
            if(line.width+part.width>width+.001)finish(true);
            append(part.text,part.style,part.width);continue;
          }
          let segment='',segmentWidth=0;
          for(const {segment:char} of segmenter.segment(part.text)){
            const cw=part.style.font.widthOfTextAtSize(char,size);
            if(cw>width+.001)invalid('A text field or column is too narrow for its font size.');
            if(line.width+segmentWidth+cw>width+.001){append(segment,part.style,segmentWidth);finish(true);segment='';segmentWidth=0;}
            segment+=char;segmentWidth+=cw;
          }
          append(segment,part.style,segmentWidth);
        }
      }
    }
    finish();
    let y=0;const commands=[],units=[];
    for(const [index,l] of lines.entries()){
      const start=commands.length,topOfLine=y;
      let x=block.align==='center'?(width-l.width)/2:block.align==='right'?width-l.width:0;
      const firstInk=l.parts.findIndex(p=>/\S/u.test(p.text)),lastInk=l.parts.findLastIndex(p=>/\S/u.test(p.text));
      const expand=(p,i)=>/^ +$/.test(p.text)&&(!alignedField||(i>firstInk&&i<lastInk));
      const spaces=l.parts.filter(expand).length;
      // Explicit newlines end a paragraph, just like the HTML text area.
      // Legacy rich paragraphs retain their prior renderer behavior.
      const gap=block.align==='justify'&&(alignedField?l.wrapped:index<lines.length-1)&&spaces?Math.max(0,width-l.width)/spaces:0;
      for(const [i,part] of l.parts.entries()){
        const top=y+(l.height-part.size*LINE)/2;
        if(part.image)commands.push({type:'emoji',x,y:top+(part.size*LINE-part.emojiHeight)/2,width:part.width,height:part.emojiHeight,image:part.image,underline:part.underline});
        else commands.push({type:'text',x,y:top+part.size*1.06,...part});
        x+=part.width+(expand(part,i)?gap:0);
      }
      y+=l.height;units.push({height:l.height,commands:commands.slice(start).map(c=>({...c,y:c.y-topOfLine}))});
    }
    checkHeight(y);return {height:y,commands,units};
  }
  async function signatureBlock(field,value,width){
    const boxW=Math.min(width,field.widthMm*PT),inkH=field.heightMm*PT,commands=[];
    let height=inkH;
    if(boxW<1)invalid('Signature field is too narrow.');
    if(value){
      const image=await picture(value),scale=Math.min(boxW/image.width,inkH/image.height),iw=image.width*scale,ih=image.height*scale;
      commands.push({type:'image',image,x:(boxW-iw)/2,y:(inkH-ih)/2,width:iw,height:ih});
    }
    for(const caption of R.Smart.signatureLines(field,value)){
      const line=await paragraph({align:R.Smart.align(field),runs:[{text:caption,size:8,font:'Cambria'}]},boxW,8,!!field.align);
      for(const command of line.commands)commands.push({...command,y:command.y+height});
      height+=line.height;
    }
    return {height,commands};
  }
  async function blocks(list,width){
    if(!list.length)return {height:0,commands:[],units:[]};
    if(width<1)invalid('A document region is too narrow for PDF.');
    let y=0;const commands=[],units=[];
    function place(layout,x,top){for(const command of layout.commands)commands.push({...command,x:command.x+x,y:command.y+top});}
    for(const [blockIndex,block] of list.entries()){
      const startY=y,startCommand=commands.length;let emitted=false;
      if(block.type==='field'&&block.kind==='signature'){
        const layout=await signatureBlock(block,form.answers[block.id],width);place(layout,R.Smart.alignmentOffset(block,width,Math.min(width,block.widthMm*PT)),y);y+=layout.height;
      }else if(block.type==='field'&&block.kind==='image'){
        const answer=form.answers[block.id],boxW=Math.min(width,block.widthMm*PT),boxH=block.heightMm*PT;
        if(answer){
          const image=await picture(answer),scale=Math.min(boxW/image.width,boxH/image.height),iw=image.width*scale,ih=image.height*scale;
          commands.push({type:'image',image,x:R.Smart.alignmentOffset(block,width,boxW)+(boxW-iw)/2,y:y+(boxH-ih)/2,width:iw,height:ih});
        }
        y+=boxH;
      }else if(block.type==='paragraph'||block.type==='field'){
        const content=block.type==='paragraph'?block:{align:R.Smart.align(block),runs:[{text:fieldText(block)}]};
        const layout=await paragraph(content,width,DEFAULT_SIZE,block.type==='field'&&!!block.align);place(layout,0,y);
        const height=block.kind==='longtext'?Math.max(layout.height,(block.lines||3)*DEFAULT_SIZE*LINE):layout.height;
        y+=height;units.push({height,commands:layout.commands,lines:height===layout.height?layout.units:undefined,kind:'paragraph'});emitted=true;
      }else if(block.type==='image'){
        const image=await picture(block),iw=Math.min(width,block.widthMm*PT),ih=iw*image.height/image.width;
        y+=TABLE_MARGIN;commands.push({type:'image',image,x:0,y,width:iw,height:ih});y+=ih+TABLE_MARGIN;
      }else if(block.type==='table'){
        const map=R.tableGrid(block),widths=block.columnWidths?block.columnWidths.map(n=>width*n/R.WIDTH_TOTAL):Array(map.cols).fill(width/map.cols);
        const heights=Array.from({length:map.rows},(_,r)=>Math.max(MIN_ROW,(block.rowHeights?.[r]||0)*PT)),layouts=[];
        for(const a of map.anchors){
          const cellWidth=widths.slice(a.col,a.col+a.colSpan).reduce((sum,n)=>sum+n,0);
          const layout=await blocks(block.rows[a.row][a.col],cellWidth-2*CELL_INSET);
          layouts.push({...a,layout,cellWidth});
          if(a.rowSpan===1)heights[a.row]=Math.max(heights[a.row],Math.max(layout.height,DEFAULT_SIZE*LINE)+2*CELL_INSET);
        }
        // Meet every spanning cell's minimum height without overlapping the
        // next row. Extend the last logical row of the span when necessary.
        for(const a of layouts.filter(a=>a.rowSpan>1)){
          const sum=heights.slice(a.row,a.row+a.rowSpan).reduce((sum,n)=>sum+n,0);
          const required=Math.max(a.layout.height,DEFAULT_SIZE*LINE)+2*CELL_INSET;
          if(sum<required)heights[a.row+a.rowSpan-1]+=required-sum;
        }
        // Adjacent HTML table margins collapse. Account for the collapsed
        // border between them rather than adding two full margins in PDF.
        const leadingMargin=list[blockIndex-1]?.type==='table'?TABLE_MARGIN-L.cellBorderPx*L.ptPerPx:TABLE_MARGIN;
        y+=leadingMargin;
        for(const a of layouts){
          const x=widths.slice(0,a.col).reduce((sum,n)=>sum+n,0),top=y+heights.slice(0,a.row).reduce((sum,n)=>sum+n,0);
          const cellHeight=heights.slice(a.row,a.row+a.rowSpan).reduce((sum,n)=>sum+n,0);
          commands.push({type:'rect',x,y:top,width:a.cellWidth,height:cellHeight,hidden:a.hidden||0});
          place(a.layout,x+CELL_INSET,top+CELL_INSET);
        }
        y+=heights.reduce((sum,n)=>sum+n,0);checkHeight(y);
        y+=TABLE_MARGIN;
        // Keep every rowspan-connected group together on one page. A
        // normal row can flow independently without modifying its table.
        for(let first=0;first<map.rows;){
          let end=first+1;
          for(let r=first;r<end;r++)for(const a of layouts)if(a.row===r)end=Math.max(end,a.row+a.rowSpan);
          const groupHeight=heights.slice(first,end).reduce((n,v)=>n+v,0),offset=first===0?leadingMargin:0;
          const groupCommands=[];
          for(const a of layouts.filter(a=>a.row>=first&&a.row<end)){
            const x=widths.slice(0,a.col).reduce((n,v)=>n+v,0),top=heights.slice(first,a.row).reduce((n,v)=>n+v,0)+offset;
            groupCommands.push({type:'rect',x,y:top,width:a.cellWidth,height:heights.slice(a.row,a.row+a.rowSpan).reduce((n,v)=>n+v,0),hidden:a.hidden||0});
            for(const c of a.layout.commands)groupCommands.push({...c,x:c.x+x+CELL_INSET,y:c.y+top+CELL_INSET});
          }
          units.push({height:groupHeight+offset+(end===map.rows?TABLE_MARGIN:0),commands:groupCommands,kind:'table row',trailingMargin:end===map.rows?TABLE_MARGIN:0});first=end;
        }
        emitted=true;
      }
      if(!emitted)units.push({height:y-startY,commands:commands.slice(startCommand).map(c=>({...c,y:c.y-startY})),kind:block.type==='image'||block.kind==='image'?'picture':'block',trailingMargin:block.type==='image'?TABLE_MARGIN:0});
      checkHeight(y);
    }
    return {height:y,commands,units};
  }
  function drawAt(page,commands,originX,originY){
    for(const c of commands){
      const x=originX+c.x,y=h-originY-c.y;
      if(c.type==='text'){
        page.drawText(c.text,{x,y,font:c.font,size:c.size,color:ink});
        if(c.underline&&c.width)page.drawLine({start:{x,y:y-1.5},end:{x:x+c.width,y:y-1.5},thickness:.55,color:ink});
      }else if(c.type==='rect'){
        if(!c.hidden)page.drawRectangle({x,y:y-c.height,width:c.width,height:c.height,borderWidth:.65,borderColor:border});
        else{
          const edges=[[x,y,x+c.width,y],[x+c.width,y,x+c.width,y-c.height],[x,y-c.height,x+c.width,y-c.height],[x,y,x,y-c.height]];
          edges.forEach(([x1,y1,x2,y2],i)=>{if(!(c.hidden&R.BORDER_BITS[i]))page.drawLine({start:{x:x1,y:y1},end:{x:x2,y:y2},thickness:.65,color:border});});
        }
      }
      else {
        page.drawImage(c.image,{x,y:y-c.height,width:c.width,height:c.height});
        if(c.type==='emoji'&&c.underline)page.drawLine({start:{x,y:y-c.height-.5},end:{x:x+c.width,y:y-c.height-.5},thickness:.55,color:ink});
      }
    }
  }
  // An authenticated Viewer supplies a bounded preview geometry tree. The
  // server uses its already-resolved page positions, then draws only the
  // authoritative structured content from the stored form and answers.
  async function paintPlaced(page,op){
    const r=op.rect;
    if(op.cell){drawAt(page,[{type:'rect',x:0,y:0,width:r.width,height:r.height,hidden:op.hidden}],r.x,r.y);return;}
    const b=op.block;
    if(b.type==='field'&&b.kind==='signature'){
      const layout=await signatureBlock(b,form.answers[b.id],r.width);
      if(layout.height>r.height+1.25)invalid('Signature or signer details cannot fit the preview. Increase the signature space.');
      drawAt(page,layout.commands,r.x,r.y);return;
    }
    if(b.type==='image'||b.type==='field'&&b.kind==='image'){
      const source=b.type==='image'?b:form.answers[b.id];
      if(!source)return;
      const image=await picture(source),scale=Math.min(r.width/image.width,r.height/image.height);
      if(!Number.isFinite(scale)||scale<=0)invalid('A picture in the PDF preview has no available space.');
      const width=image.width*scale,height=image.height*scale;
      drawAt(page,[{type:'image',image,x:(r.width-width)/2,y:(r.height-height)/2,width,height}],r.x,r.y);
      return;
    }
    const content=b.type==='paragraph'?b:{align:R.Smart.align(b),runs:[{text:fieldText(b)}]};
    if(!content.runs.some(run=>run.text.trim()))return;
    if(r.width<1)invalid('A text field or column is too narrow for PDF.');
    const laid=await paragraph(content,r.width,DEFAULT_SIZE,b.type==='field'&&!!b.align);
    // Empty paragraphs, end-of-line whitespace and trailing line boxes need
    // not enlarge the preview. Never silently clip visible content.
    for(const c of laid.commands){
      if(c.type==='text'&&!c.text.trim())continue;
      const bottom=c.type==='text'?c.y+Math.max(c.size*.25,c.underline?1.5:0):c.y+c.height;
      if(bottom>r.height+1.25||c.x< -1.25||c.x+c.width>r.width+1.25)invalid('A text block cannot fit its preview space in the PDF. Increase the affected cell or paragraph space and try again.');
    }
    drawAt(page,laid.commands,r.x,r.y);
  }
  if(previewLayout!==undefined){
    const placed=validatePdfLayout(form,previewLayout,w,h),pages=[];
    for(let n=0;n<placed.pageCount;n++)pages.push(pdf.addPage([w,h]));
    for(const page of pages)for(const op of placed.regions.header)await paintPlaced(page,op);
    for(const op of placed.regions.body)await paintPlaced(pages[op.rect.page],op);
    for(const page of pages)for(const op of placed.regions.footer)await paintPlaced(page,op);
  }else{
  const innerWidth=w-(d.margins.left+d.margins.right)*PT-2*INSET;
  const regions={};
  for(const key of R.KEYS)regions[key]=key==='body'||d[key+'Enabled']?await blocks(d[key],innerWidth):{height:0,commands:[]};
  // Use the shared font files, physical box metrics and the same fixed
  // region minimum as the Designer/Viewer. Grow only if content requires it.
  // Headers/footers repeat; body blocks and safe table-row groups flow to subsequent pages.
  function wanted(key){
    if(!d[key+'Enabled'])return 0;
    const content=Math.max(L.minRegionPx*L.ptPerPx,regions[key].height+2*INSET)/PT;
    return d[key+'Mode']==='fixed'?Math.max(d[key+'Height'],content):content;
  }
  const fit=R.fitRegions({pageHeight:h/PT,top:d.margins.top,bottom:d.margins.bottom,headerEnabled:d.headerEnabled,footerEnabled:d.footerEnabled,headerWanted:wanted('header'),footerWanted:wanted('footer'),...R.regionSpacing(d)});
  const heights={header:fit.headerHeight*PT,body:h-(fit.bodyTop+fit.bodyBottom)*PT,footer:fit.footerHeight*PT};
  const tops={header:fit.headerTop*PT,body:fit.bodyTop*PT,footer:h-2*PT-heights.footer};
  if(fit.clipped)invalid('Header or footer exceeds available PDF page space. Adjust the source layout.');
  for(const key of ['header','footer'])if(d[key+'Enabled']&&regions[key].height+2*INSET>heights[key]+.1)invalid('Content overflows the '+key+' region. Adjust the source layout.');
  const capacity=heights.body-2*INSET,pages=[[]];let used=0;
  for(const unit of regions.body.units.flatMap(unit=>unit.height>capacity+.1&&unit.lines?unit.lines:[unit])){
    const visibleHeight=unit.height-(unit.trailingMargin||0);
    if(visibleHeight>capacity+.1)invalid('A '+(unit.kind||'text line')+' is taller than one PDF page. Resize the picture or divide the row.');
    if(used+visibleHeight>capacity+.1){if(pages.length>=MAX_PAGES)invalid('Content exceeds the 30-page PDF limit.');pages.push([]);used=0;}
    for(const c of unit.commands)pages.at(-1).push({...c,y:c.y+used});
    used+=unit.height;
  }
  for(const commands of pages){
    const page=pdf.addPage([w,h]);
    if(d.headerEnabled)drawAt(page,regions.header.commands,d.margins.left*PT+INSET,tops.header+INSET);
    drawAt(page,commands,d.margins.left*PT+INSET,tops.body+INSET);
    if(d.footerEnabled)drawAt(page,regions.footer.commands,d.margins.left*PT+INSET,tops.footer+INSET);
  }
  }
  pdf.setCreator('Luqtech Management');pdf.setTitle('Luqtech Form');
  const bytes=Buffer.from(await pdf.save());
  if(bytes.length>MAX_PDF_BYTES)invalid('Generated PDF exceeds the 12 MB limit.');
  return bytes;
}
module.exports={renderFormPdf,MAX_PDF_BYTES};
