'use strict';
// Native PowerPoint diagram nodes and attached, orthogonal connectors for compose.cjs.
// All coordinates here are relative to the current layout cell, never the full slide.
const ports = ['top', 'left', 'bottom', 'right'];
const opposite = side => ports[(ports.indexOf(side) + 2) % 4];
const vertical = side => side === 'top' || side === 'bottom';
const sign = side => side === 'top' || side === 'left' ? -1 : 1;
const emu = px => Math.round(px * 9525);

function anchor(n, side) {
  return [
    n.x + (side === 'left' ? 0 : side === 'right' ? n.w : n.w / 2),
    n.y + (side === 'top' ? 0 : side === 'bottom' ? n.h : n.h / 2)
  ];
}

function facing(a,b) {
  const gaps = [a.y-b.y-b.h, a.x-b.x-b.w, b.y-a.y-a.h, b.x-a.x-a.w];
  return ports[gaps.indexOf(Math.max(...gaps))];
}

function drawFlow(slide, flow, rect, path, pt, theme, utils) {
  const {ok, positive, string, list, color, box, checkSpace, picture, dir} = utils;
  const [x,y,w,h] = rect;
  ok(flow && positive(flow.width) && positive(flow.height) &&
      list(flow.nodes) && list(flow.edges), path + ': expected flow width, height, nodes and edges');
  const sx = w / flow.width, sy = h / flow.height;
  const nodes = new Map();
  for (const n of flow.nodes) {
    ok(n && string(n.id) && /^[\p{L}\p{N}_.-]+$/u.test(n.id) && !nodes.has(n.id),
      path + ': missing, invalid or duplicate node id ' + n?.id);
    const name = path + '.node.' + n.id;
    ok(Number.isFinite(n.x) && Number.isFinite(n.y) && n.x >= 0 && n.y >= 0 &&
      positive(n.w) && positive(n.h) && n.x+n.w <= flow.width && n.y+n.h <= flow.height,
      name + ': invalid node bounds');
    const bounds = [x+n.x*sx, y+n.y*sy, n.w*sx, n.h*sy];
    if ('image' in n) {
      ok(Object.keys(n).every(k => ['id','image','alt','x','y','w','h'].includes(k)) &&
        (n.alt === undefined || typeof n.alt === 'string'),
        name + ': image nodes accept only id, image, optional alt text and x/y/w/h');
      // Map the fitted picture, not its larger placeholder, back into the flow grid.
      const [left,top,width,height] = picture(slide,n,bounds,dir,name);
      nodes.set(n.id,{name,x:(left-x)/sx,y:(top-y)/sy,w:width/sx,h:height/sy});
      continue;
    }
    ok(string(n.text), name + ': missing text or image');
    const shape = n.shape ?? 'rect', fontSize = n.pt ?? pt, align = n.align ?? 'center';
    ok(['rect','roundRect','diamond'].includes(shape) && positive(fontSize) &&
      ['left','center','right'].includes(align) &&
      [n.bold,n.label].every(v => v === undefined || typeof v === 'boolean'), name + ': invalid style');
    const pad = n.label ? 0 : 5;
    const available = shape === 'diamond' ? 0.5 : 1;
    checkSpace(n.text,fontSize,bounds[2]*available-pad*2,bounds[3]*available-pad,name);
    slide.addText(n.text, {...box(bounds), shape, objectName:name,
      fontFace:theme.font, fontSize, color:color(n.color ?? theme.ink), bold:n.bold ?? false,
      ...(n.label && !n.fill ? {} : {fill:{color:color(n.fill ?? 'EEF3FA')}}),
      line:n.label ? {transparency:100} : {color:color(n.stroke ?? theme.blue),width:1.2},
      margin:[0,pad*0.75,0,pad*0.75], align, valign:'middle', wrap:true, fit:'none',
      paraSpaceBefore:0, paraSpaceAfter:0});
    nodes.set(n.id,{...n,name});
  }

  return flow.edges.map((e,i) => {
    const name = path + '.edge.' + (i+1);
    const a = nodes.get(e?.from), b = nodes.get(e?.to);
    ok(a && b && a !== b && !a.label && !b.label, name + ': expected two distinct node IDs');
    const out = e.out ?? (e.in ? opposite(e.in) : facing(a,b));
    const into = e.in ?? opposite(out);
    ok(ports.includes(out) && ports.includes(into), name + ': invalid port');
    const width = e.width ?? 2;
    ok(positive(width) && (e.dash === undefined || typeof e.dash === 'boolean') &&
       (e.offset === undefined || (into === out && positive(e.offset))), name + ': invalid line style or offset');
    const [ax,ay] = anchor(a,out), [bx,by] = anchor(b,into);
    const v = vertical(out);
    const forward = v ? by-ay : bx-ax, cross = v ? bx-ax : by-ay;
    let turn = 0;
    if (into === out) {
      // A return loop runs outside both shapes. Leave space between them and the frame.
      const base = sign(out) > 0 ? Math.max(v?ay:ax,v?by:bx) : Math.min(v?ay:ax,v?by:bx);
      const room = sign(out) > 0 ? (v ? flow.height : flow.width) - base : base;
      const offset = e.offset ?? Math.min(room*0.7,(v ? flow.height : flow.width)*0.08);
      ok(cross && offset > 0 && offset <= room, name + ': reserve an outer lane for the return path');
      turn = emu((base + sign(out)*offset - (v?ay:ax)) * (v?sy:sx));
    } else {
      ok(forward*sign(out) > 0 && (into === opposite(out) || cross*sign(into) < 0),
        name + ': ports point away from each other or overlap');
    }
    return {name, from:a.name, to:b.name, start:ports.indexOf(out), end:ports.indexOf(into),
      x1:emu(x+sx*ax), y1:emu(y+sy*ay), x2:emu(x+sx*bx), y2:emu(y+sy*by),
      turn, width:Math.round(width*12700), color:color(e.color ?? theme.blue), dash:e.dash};
  });
}

// DrawingML elbows start horizontally. For a vertical first segment, rotate the
// local axes 90 degrees clockwise about the box centre and flip in local axes.
function geometry(e) {
  const dx=e.x2-e.x1, dy=e.y2-e.y1;
  const straight = !e.turn && (dx===0 || dy===0);
  const rotate = !straight && e.start%2===0;
  let u=rotate ? dy : dx, v=rotate ? -dx : dy;
  const preset = straight ? 'straightConnector1' :
    e.start%2===e.end%2 ? 'bentConnector3' : 'bentConnector2';
  let guides = '';
  if (e.turn) {
    // Aligned same-side ports need a nonzero local extent for a preset elbow.
    // Keep the endpoint discrepancy below 1/10000 of the turn, within int32.
    const min = Math.ceil(Math.abs(e.turn)/10000);
    if (Math.abs(u)<min) u = (Math.sign(u)||Math.sign(e.turn))*min;
    guides = '<a:gd name="adj1" fmla="val '+Math.round(e.turn*100000/u)+'"/>';
  }
  const w=Math.abs(u), h=Math.abs(v);
  const x=Math.round((e.x1+e.x2-w)/2), y=Math.round((e.y1+e.y2-h)/2);
  return '<a:xfrm'+(rotate?' rot="5400000"':'')+(u<0?' flipH="1"':'')+(v<0?' flipV="1"':'')+'>'+
    '<a:off x="'+x+'" y="'+y+'"/><a:ext cx="'+w+'" cy="'+h+'"/></a:xfrm>'+
    '<a:prstGeom prst="'+preset+'"><a:avLst>'+guides+'</a:avLst></a:prstGeom>';
}

// Resolve IDs after compose's duplicate-ID repair. Only patch freshly generated
// PptxGenJS slides. Put connectors behind the nodes and any independent labels.
function attachEdges(xml, edges, used) {
  if (!edges.length) return xml;
  const ids = new Map();
  for (const m of xml.matchAll(/<p:cNvPr id="(\d+)" name="([^"]*)"/g)) ids.set(m[2],m[1]);
  let next=2;
  const lines=edges.map(e => {
    if (!ids.has(e.from) || !ids.has(e.to)) throw new Error(e.name + ': cannot resolve generated IDs');
    while (used.has(String(next))) next++;
    return '<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="'+next+++'" name="'+e.name+'"/>'+
      '<p:cNvCxnSpPr><a:stCxn id="'+ids.get(e.from)+'" idx="'+e.start+'"/>'+
      '<a:endCxn id="'+ids.get(e.to)+'" idx="'+e.end+'"/></p:cNvCxnSpPr><p:nvPr/>'+
      '</p:nvCxnSpPr><p:spPr>'+geometry(e)+'<a:ln w="'+e.width+'">'+
      '<a:solidFill><a:srgbClr val="'+e.color+'"/></a:solidFill>'+
      '<a:prstDash val="'+(e.dash?'dash':'solid')+'"/><a:tailEnd type="triangle"/>'+
      '</a:ln></p:spPr></p:cxnSp>';
  }).join('');
  const tag='</p:grpSpPr>';
  if (!xml.includes(tag)) throw new Error('Cannot locate the generated shape tree');
  return xml.replace(tag,tag+lines);
}

module.exports={drawFlow,attachEdges};
