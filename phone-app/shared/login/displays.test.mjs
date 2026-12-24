import assert from 'node:assert/strict';
import {monitors, descriptors, DisplayChoice, boundedPan} from './displays.mjs';

const horizontal=[[1024,0,1600,900],[0,100,1024,768]];
assert.deepEqual(monitors(horizontal,null,2624,900),horizontal);
assert.deepEqual(monitors(horizontal,horizontal.slice().reverse(),2624,900),horizontal);
const vertical=[[0,1200,1600,900],[0,0,1920,1200]];
assert.deepEqual(monitors(null,vertical,1920,2100),vertical);
assert.deepEqual(monitors(horizontal,null,1600,900),[]);
assert.deepEqual(monitors(null,null,4000,1200),[]);
assert.deepEqual(monitors([[0,0,0,300],[0,0,400,300]],null,400,300),[]);
assert.deepEqual(monitors([[0,0,1280,720]],null,1280,720),[]);

// Composite-only frames need an exact common scale and integral coordinates.
const twice=horizontal.map(r=>r.map(v=>v*2));
assert.deepEqual(monitors(horizontal,null,5248,1800),twice);
assert.deepEqual(monitors(horizontal,[[0,0,5248,1800]],5248,1800),twice);
assert.deepEqual(monitors(twice,null,2624,900),horizontal);
assert.deepEqual(monitors(vertical,null,2880,3150),[[0,1800,2400,1350],[0,0,2880,1800]]);
assert.deepEqual(monitors(horizontal,null,5248,1799),[]);
assert.deepEqual(monitors([[0,0,9,6],[9,0,7,6]],null,8,3),[]);

// Mixed scales cannot be inferred from the full framebuffer alone. Use the
// server's real rectangles and retain a bottom/right-first Mac selection.
const mixed=[[0,0,1024,768],[1024,0,3200,1800]];
assert.deepEqual(monitors(horizontal,null,4224,1800),[]);
assert.deepEqual(monitors(horizontal,mixed,4224,1800),[mixed[1],mixed[0]]);
const stack=[[0,0,3840,2400],[0,2400,1600,900]];
assert.deepEqual(monitors(vertical,stack,3840,3300),[stack[1],stack[0]]);
const sameShape=[[1200,0,1200,800],[0,0,1200,800]];
assert.deepEqual(monitors(sameShape,[[0,0,1200,800],[1200,0,2400,1600]],3600,1600),
    [[1200,0,2400,1600],[0,0,1200,800]]);

// RFB records can be split between reads, or views into larger socket buffers.
const bytes=new Uint8Array(48).subarray(4,40);
bytes[0]=2;
const data=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
const ids=[0x90000001,91];
for(let i=0;i<2;i++){
    data.setUint32(4+16*i,ids[i]);
    mixed[i].forEach((v,j)=>data.setUint16(8+16*i+2*j,v));
}
assert.deepEqual(descriptors(bytes.subarray(0,35)),[]);
const remote=descriptors(bytes);
assert.deepEqual(remote,mixed.map((rect,i)=>({rect,id:ids[i]})));
const rows=monitors(horizontal,remote.map(s=>s.rect),4224,1800);
const choice=new DisplayChoice();
assert.equal(choice.index(rows,remote),0);
choice.next(rows,remote);
assert.equal(choice.index(rows,remote),1);
assert.equal(choice.index([],[]),0); // no state reset during resize
const changed=[{id:ids[0],rect:[0,0,2048,1536]},{id:ids[1],rect:[2048,0,1600,900]}];
assert.equal(choice.index(changed.map(s=>s.rect),changed),0);
choice.next(rows,remote);
assert.equal(choice.index(rows,remote),2); // All persists through status updates
assert.equal(choice.index(rows,remote),2);
choice.next(rows,remote);
assert.equal(choice.index(rows,remote),0);

const vp={x:1100,y:20,w:600,h:420};
assert.deepEqual(boundedPan(horizontal[0],vp,-9999,-500),[-76,-20]);
assert.deepEqual(boundedPan(horizontal[0],vp,9999,9999),[924,460]);
assert.deepEqual(boundedPan(horizontal[0],vp,23,10),[23,10]);
console.log('PASS display metadata, Retina, mixed-scale, preferred screen, 1:1 pan, safe fallbacks');

// Composite desktop with no RFB descriptors, one high-density monitor.
const points=[[0,100,1440,900],[1440,0,1600,1000]];
const pixels=[[0,0,2880,1800],[2880,800,1600,1000]];
assert.deepEqual(monitors(points,null,4480,1800,pixels),pixels);
assert.deepEqual(monitors(points,null,4480,1799,pixels),[]);
