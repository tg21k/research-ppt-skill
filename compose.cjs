#!/usr/bin/env node
'use strict';
// Generic split layout for new decks. No semantic slide types, network calls or auto-installs.
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const { drawFlow, attachEdges } = require('./flow.cjs');
const local = createRequire(path.resolve('package.json'));
const inches = px => px / 96;
const box = ([x,y,w,h]) => ({ x:inches(x), y:inches(y), w:inches(w), h:inches(h) });
const ok = (check, message) => { if (!check) throw new Error(message); };
const positive = v => Number.isFinite(v) && v > 0;
const string = v => typeof v === 'string' && v.trim().length > 0;
const list = v => Array.isArray(v) && v.length > 0;
function color(v) {
  ok(typeof v === 'string' && /^#?[0-9a-f]{6}$/i.test(v), 'Expected RGB hex color');
  return v.replace('#', '');
}
function sizes(weights, total, gap = 0) {
  ok(list(weights) && weights.every(positive) && Number.isFinite(gap) && gap >= 0, 'Invalid weights or gap');
  const net = total - gap * (weights.length - 1);
  const sum = weights.reduce((a,b) => a+b, 0);
  ok(net > 0 && Number.isFinite(sum), 'No room after gaps');
  return weights.map(w => w / sum * net);
}
function runs(text, mark, accent) {
  if (!mark) return text;
  ok(string(mark) && !/[\r\n]/.test(mark) && text.includes(mark), 'Emphasis must occur within one line');
  const i = text.indexOf(mark);
  return [{text:text.slice(0,i)}, {text:mark,options:{bold:true,color:accent}},
    {text:text.slice(i+mark.length)}].flatMap(run => {
      const lines = run.text.split(/\r?\n/);
      return lines.map((text,j) => ({text,options:{...run.options,breakLine:j<lines.length-1}}))
        .filter(item => item.text || item.options.breakLine);
    });
}
function checkSpace(text, pt, width, height, id) {
  // Deliberately approximate. Real wrapping depends on typeface and renderer.
  let lines = 0;
  for (const s of text.split(/\r?\n/)) {
    const em = [...s].reduce((n,c) => n + (c.codePointAt(0) > 255 ? 1 : 0.56), 0);
    lines += Math.max(1,Math.ceil(em*pt*4/3/Math.max(1,width)));
  }
  if (lines*pt*1.55 > height+1) console.warn(id + ': check text fit in slide render');
}
function picture(slide, node, rect, dir, id) {
  const { imageSize } = local('image-size');
  const p = node.image;
  ok(string(p) && !path.isAbsolute(p) && !/[:\\]/.test(p), 'Use relative image paths with /');
  function checkPath(root, file) {
    const rel = path.relative(root,file);
    ok(!path.isAbsolute(rel) && rel.split(path.sep)[0] !== '..', 'Keep images under the input directory');
  }
  const input = path.resolve(dir,p);
  checkPath(dir,input);
  const file = fs.realpathSync(input);
  checkPath(fs.realpathSync(dir),file);
  ok(fs.statSync(file).isFile(), 'Expected an image file');
  const bytes = fs.readFileSync(file);
  const { width, height, type, orientation } = imageSize(bytes);
  ok(['png','jpg'].includes(type) && positive(width) && positive(height), 'Expected PNG or JPEG');
  ok(!orientation || orientation === 1, 'Apply EXIF orientation before embedding');
  const [x,y,w,h] = rect, k = Math.min(w/width,h/height);
  const b = [x+(w-width*k)/2, y+(h-height*k)/2, width*k, height*k];
  const data = 'data:image/' + (type === 'jpg' ? 'jpeg' : 'png') + ';base64,' + bytes.toString('base64');
  slide.addImage({...box(b), data, altText:node.alt || '', objectName:id});
  return b;
}
function makeSlide(pptx, page, pageNo, theme, dir) {
  const slide = pptx.addSlide();
  const edges = [];
  const { font, ink, blue, red } = theme;
  slide.background = { color:'FFFFFF' };
  function fill(rect, rgb, name) {
    slide.addShape(pptx.ShapeType.rect, {...box(rect), objectName:name,
      fill:{color:rgb}, line:{transparency:100}});
  }
  function draw(n, r, id) {
    ok(n && typeof n === 'object', id + ' needs a node');
    const [x,y,w,h] = r;
    const keys = ['cols','rows','text','image','table','chart','flow'].filter(k => k in n);
    ok(keys.length === 1, id + ' needs exactly one layout or object');
    const k = keys[0], pt = n.pt ?? (k === 'table' ? 16 : 18);
    ok(positive(pt) && positive(w) && positive(h), id + ' invalid geometry or font');
    if (k === 'cols' || k === 'rows') {
      const horizontal = k === 'cols', gap = n.gap ?? 20;
      const parts = sizes(n[k], horizontal ? w : h, gap);
      ok(list(n.items) && parts.length === n.items.length, id + ' item count does not match weights');
      let offset = 0;
      parts.forEach((length,i) => {
        const area = horizontal ? [x+offset,y,length,h] : [x,y+offset,w,length];
        draw(n.items[i],area,id+'.'+(i+1));
        offset += length + gap;
      });
      return;
    }
    if (k === 'flow') {
      edges.push(...drawFlow(slide,n.flow,r,id,pt,theme,{ok,positive,string,list,color,box,checkSpace,picture,dir}));
    } else if (k === 'text') {
      ok(string(n.text), id + ' empty text');
      const pad = n.fill ? 14 : 0, align = n.align || 'left', valign = n.valign || 'middle';
      ok(['left','center','right'].includes(align) && ['top','middle','bottom'].includes(valign), 'Invalid alignment');
      ok(w > 2*pad, id + ' too narrow');
      checkSpace(n.text,pt,w-2*pad,h,id);
      slide.addText(runs(n.text,n.mark,red), {...box(r), objectName:id,
        fontFace:font, fontSize:pt, color:color(n.color ?? ink), bold:!!n.bold,
        ...(n.fill ? {fill:{color:color(n.fill)}} : {}),
        margin:[pad*0.75,pad*0.75,0,0], align, valign, wrap:true, fit:'none',
        paraSpaceBefore:0, paraSpaceAfter:0});
    } else if (k === 'image') {
      picture(slide,n,r,dir,id);
    } else if (k === 'table') {
      const a = n.table;
      ok(list(a) && list(a[0]) && a.every(row => list(row) && row.length === a[0].length &&
        row.every(v => typeof v === 'string' || Number.isFinite(v))), id + ' table must be rectangular with explicit cells');
      const widths = sizes(n.widths ?? a[0].map(() => 1),w);
      ok(widths.length === a[0].length, id + ' incorrect column widths');
      const data = a.map((row,i) => row.map((v,j) => {
        checkSpace(String(v),pt,widths[j]-16,h/a.length-8,id+'['+(i+1)+','+(j+1)+']');
        return {text:String(v),options:{bold:!i, color:i ? ink : 'FFFFFF',
          fill:{color:!i ? blue : (i%2 ? 'FFFFFF' : 'EEF3FA')},
          align:!i ? 'center' : (typeof v === 'number' ? 'right' : 'left')}};
      }));
      slide.addTable(data,{...box(r),objectName:id,autoPage:false,fontFace:font,fontSize:pt,
        margin:[0.04,0.08,0.04,0.08],valign:'middle',colW:widths.map(inches),
        rowH:inches(h/a.length),border:{type:'solid',pt:0.6,color:'CBD9EB'}});
    } else {
      const c = n.chart;
      ok(c && ['bar','line'].includes(c.kind) && list(c.labels) && c.labels.every(string) &&
        list(c.series) && c.series.every(s => string(s.name) && Array.isArray(s.values) &&
          s.values.length === c.labels.length && s.values.every(Number.isFinite)),
        id + ' invalid category labels, series or numbers');
      // In PptxGenJS 4.0.1 a numeric zero otherwise becomes an empty numeric XLSX cell.
      const data = c.series.map(s => ({name:s.name, labels:c.labels.slice(),
        values:s.values.map(v => v === 0 ? '0' : v)}));
      const label = n.pt ?? 14;
      slide.addChart(pptx.ChartType[c.kind],data,{...box(r),objectName:id,barDir:'col',barGrouping:'clustered',
        chartColors:data.length===1 ? [blue] : [blue,'007D79','AE590D','715394','49697F'],showLegend:data.length>1,
        legendPos:'b',legendFontFace:font,legendFontSize:label,showTitle:false,
        catAxisLabelFontFace:font,catAxisLabelFontSize:label,valAxisLabelFontFace:font,valAxisLabelFontSize:label,
        showValAxisTitle:!!c.axis,valAxisTitle:c.axis || '',valAxisTitleFontFace:font,valAxisTitleFontSize:label,
        valGridLine:{color:'D7E1EF',size:0.6},showValue:false,lineSize:2.5,lineDataSymbol:'circle',
        lineDataSymbolSize:6, showLine:true});
    }
  }
  if (page.title) {
    fill([17,11,1247,89],blue,'Header');
    [28,35,44].forEach((h,i)=>fill([32+20*i,55.5-h/2,5,h],'FFFFFF','Mark '+(i+1)));
    draw({text:page.title,pt:page.titlePt ?? 28,color:'FFFFFF',bold:true},[105,16,1139,79],'Title');
  }
  const top = page.title ? 116 : 40;
  draw(page.body,[36,top,1208,(page.footer ? 655 : 680)-top],'P'+pageNo);
  if (page.footer) draw({text:page.footer,pt:11,color:'44566D'},[36,668,1208,32],'Source');
  if (page.notes) {
    ok(string(page.notes) || (list(page.notes) && page.notes.every(string)), 'Invalid notes');
    slide.addNotes(Array.isArray(page.notes) ? page.notes.join('\n') : page.notes);
  }
  return edges;
}
async function compose(spec,dir) {
  const PptxGenJS = local('pptxgenjs');
  ok(list(spec.slides),'Expected a non-empty slides array');
  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_WIDE';
  pptx.author = '';
  pptx.title = spec.title || '';
  const theme = {font:spec.font || 'Microsoft YaHei',ink:color(spec.ink || '101820'),
    blue:color(spec.blue || '2F4F88'),red:color(spec.red || 'C00000')};
  pptx.theme = {headFontFace:theme.font,bodyFontFace:theme.font,lang:spec.lang || 'zh-CN'};
  const links = spec.slides.map((p,i) => {
    try { return makeSlide(pptx,p,i+1,theme,dir); }
    catch (err) { throw new Error('Slide ' + (i+1) + ': ' + err.message); }
  });
  const bytes = await pptx.write({outputType:'nodebuffer'});
  // The table writer can reuse a shape ID. Only fix duplicates in our new,
  // animation-free slides, never renumber objects in an existing document.
  const zip = await createRequire(local.resolve('pptxgenjs'))('jszip').loadAsync(bytes);
  for (const part of zip.file(/^ppt\/slides\/slide\d+\.xml$/)) {
    const xml = await part.async('string');
    const ids = new Set();
    let next = 2;
    const clean = xml.replace(/<p:cNvPr id="(\d+)"/g, (tag,id) => {
      if (ids.has(id)) {
        while (ids.has(String(next))) next++;
        id = String(next++);
      }
      ids.add(id);
      return '<p:cNvPr id="' + id + '"';
    });
    const pageNo = Number(part.name.match(/slide(\d+)\.xml$/)[1]);
    const final = attachEdges(clean,links[pageNo-1],ids);
    if (final !== xml) zip.file(part.name,final);
  }
  return zip.generateAsync({type:'nodebuffer',compression:'DEFLATE'});
}
async function main() {
  const [input,out] = process.argv.slice(2);
  ok(input && out && /\.pptx$/i.test(out),'Usage: node compose.cjs input.json output.pptx');
  const spec = JSON.parse(fs.readFileSync(input,'utf8').replace(/^\uFEFF/,''));
  const bytes = await compose(spec,path.dirname(path.resolve(input)));
  fs.writeFileSync(out,bytes,{flag:'wx'});
  console.log('Wrote ' + spec.slides.length + ' slide(s). Render to confirm fit.');
}
if (require.main === module) main().catch(err => { console.error(err.message); process.exitCode=1; });
module.exports = {compose};
