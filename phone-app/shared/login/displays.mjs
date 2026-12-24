/** Resolve monitor descriptors from the current session. Never guess a split. */
export function dimensions(rows) {
    if (!Array.isArray(rows) || !rows.length || rows.length>8) return null;
    let width=0,height=0;
    for (const row of rows) {
        if (!Array.isArray(row) || row.length!==4 || !row.every(Number.isSafeInteger)) return null;
        const [x,y,w,h]=row;
        if(x<0 || y<0 || w<1 || h<1 || x+w>65535 || y+h>65535)return null;
        width=Math.max(width,x+w); height=Math.max(height,y+h);
    }
    if (!rows.some(r=>r[0]===0) || !rows.some(r=>r[1]===0))return null;
    return {width,height};
}

export function sameRect(a,b) {
    return Boolean(a && b && a.every((n,i)=>n===b[i]));
}

// Mac bounds are logical points. Only an exact common scale can map them
// to a composite framebuffer without a server-provided monitor list.
function scaled(rows,width,height) {
    const size=dimensions(rows);
    if (!size || rows.length<2 || size.width*height!==size.height*width)return [];
    if (width===size.width)return rows;
    const mapped=rows.map(row=>row.map(n=>n*width/size.width));
    return dimensions(mapped) ? mapped : [];
}

// For mixed-density desktops, use only reported RFB rectangles. Recognise
// the preferred display by aspect ratio and its relationships to all others.
function topology(rows,[x,y,w,h]) {
    const positions=rows.map(([a,b,c,d])=>[
        a+c<=x ? -1 : x+w<=a ? 1 : 0,
        b+d<=y ? -1 : y+h<=b ? 1 : 0
    ].join(','));
    return positions.sort().join(';');
}

export function monitors(host,remote,width,height,physical=null) {
    const backing=dimensions(physical), size=dimensions(remote);
    const local=backing && backing.width===width && backing.height===height &&
        physical.length===host?.length && physical.length>1 ? physical : scaled(host,width,height);
    if(!size || remote.length<2 || size.width!==width || size.height!==height)return local;
    let first=remote.find(row=>sameRect(row,local[0]));
    if(!first && dimensions(host) && host.length===remote.length) {
        const preferred=topology(host,host[0]);
        const matches=remote.filter(r=>r[2]*host[0][3]===r[3]*host[0][2] &&
            topology(remote,r)===preferred);
        if(matches.length===1)first=matches[0];
    }
    return first ? [first,...remote.filter(r=>r!==first)] : remote;
}

export function descriptors(bytes) {
    const count=bytes[0];
    if(!count || count>8 || bytes.length!==4+16*count)return [];
    const data=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
    return Array.from({length:count},(_,i)=>({
        id:data.getUint32(16*i+4),
        rect:[8,10,12,14].map(offset=>data.getUint16(16*i+offset))
    }));
}

// An explicit All view is distinct from temporarily missing screen metadata.
export class DisplayChoice {
    index(rows,remote) {
        if(this.all)return rows.length;
        if(this.id!==undefined) {
            const found=remote.filter(s=>s.id===this.id);
            if(found.length===1 && rows.includes(found[0].rect))return rows.indexOf(found[0].rect);
        }
        return Math.max(0,rows.findIndex(row=>sameRect(row,this.rect)));
    }
    next(rows,remote) {
        if(rows.length<2)return;
        const index=(this.index(rows,remote)+1)%(rows.length+1);
        this.all=index===rows.length;
        this.rect=rows[index];
        this.id=remote.find(s=>s.rect===this.rect)?.id;
    }
}

export function boundedPan([x,y,w,h],vp,dx,dy) {
    return [Math.max(x-vp.x,Math.min(dx,x+w-vp.w-vp.x)),
            Math.max(y-vp.y,Math.min(dy,y+h-vp.h-vp.y))];
}
