// Doodle Physics: finger-drawn shapes become simulated bodies. No external dependency.
export const physics = { on: false, bodies: [], drawing: null, grabs: new Map(), W: 1, H: 1, gravity: 1500, paused: false, lastShape: 'ball' };
const clamp = (v,a,b)=>Math.max(a,Math.min(b,v));
const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
let id=0;
function pointing(h){
  const p=h.pts; if(!h.visible||!p) return false;
  const wrist=(tip)=>Math.hypot(p[tip*2]-p[0],p[tip*2+1]-p[1]);
  const index=wrist(8), indexBase=wrist(6), middle=wrist(12), middleBase=wrist(10), ring=wrist(16), ringBase=wrist(14), pinky=wrist(20), pinkyBase=wrist(18);
  return index>indexBase*1.12 && middle<middleBase*1.12 && ring<ringBase*1.12 && pinky<pinkyBase*1.12 && !h.pinching;
}
function makeBody(points, type, W,H){
  const xs=points.map(p=>p.x), ys=points.map(p=>p.y); const minX=Math.min(...xs),maxX=Math.max(...xs),minY=Math.min(...ys),maxY=Math.max(...ys);
  const cx=(minX+maxX)/2,cy=(minY+maxY)/2,w=Math.max(24,maxX-minX),h=Math.max(24,maxY-minY);
  let shape=type;
  if(points.length<7 || (Math.abs(w-h)<Math.max(w,h)*.28 && pathLength(points)/Math.max(w,h)<3.55)) shape='ball';
  else if(w>h*2.6 || h>w*2.6) shape='platform';
  else if(points.length<18) shape='box'; else shape='polygon';
  return {id:++id,shape,x:cx,y:cy,vx:0,vy:0,angle:0,va:(Math.random()-.5)*1.8,w:shape==='ball'?Math.max(18,(w+h)/4):w,h:shape==='ball'?Math.max(18,(w+h)/4):h,r:Math.max(18,(w+h)/4),points:points.map(p=>({x:p.x-cx,y:p.y-cy})),color:['#72e7ff','#a78bfa','#ff8acb','#8cf0bd','#ffd479'][id%5],mass:Math.max(1,(w*h)/18000),held:false};
}
function pathLength(p){let n=0;for(let i=1;i<p.length;i++)n+=dist(p[i],p[i-1]);return n;}
function closest(x,y,max=110){let best=null,bd=max;for(const b of physics.bodies){const d=dist({x,y},b);if(d<bd){best=b;bd=d;}}return best;}
function spawn(points){if(points.length<5)return; const b=makeBody(points,'auto',physics.W,physics.H);physics.bodies.push(b); if(physics.bodies.length>70)physics.bodies.shift(); physics.lastShape=b.shape;}
function collide(b,W,H){
  if(b.shape==='ball'){
    if(b.x-b.r<0){b.x=b.r;b.vx=Math.abs(b.vx)*.78;} if(b.x+b.r>W){b.x=W-b.r;b.vx=-Math.abs(b.vx)*.78;}
    if(b.y-b.r<0){b.y=b.r;b.vy=Math.abs(b.vy)*.72;} if(b.y+b.r>H-12){b.y=H-12-b.r;b.vy=-Math.abs(b.vy)*.72;if(Math.abs(b.vy)<90)b.vy=0;}
  } else {
    const hw=b.w/2,hh=b.h/2;
    if(b.x-hw<0){b.x=hw;b.vx=Math.abs(b.vx)*.55;} if(b.x+hw>W){b.x=W-hw;b.vx=-Math.abs(b.vx)*.55;}
    if(b.y+hh>H-12){b.y=H-12-hh;b.vy=-Math.abs(b.vy)*.48;b.va*=.8;if(Math.abs(b.vy)<75)b.vy=0;}
    if(b.y-hh<0){b.y=hh;b.vy=Math.abs(b.vy)*.5;}
  }
}
function pairCollisions(){
  const a=physics.bodies;
  for(let i=0;i<a.length;i++)for(let j=i+1;j<a.length;j++){
    const x=a[i],y=a[j],dx=y.x-x.x,dy=y.y-x.y, d=Math.hypot(dx,dy)||.001;
    const rx=x.shape==='ball'?x.r:Math.min(x.w,x.h)*.43, ry=y.shape==='ball'?y.r:Math.min(y.w,y.h)*.43;
    const overlap=rx+ry-d;if(overlap<=0)continue;
    const nx=dx/d,ny=dy/d, total=x.mass+y.mass;
    if(!x.held)x.x-=nx*overlap*(y.mass/total);if(!y.held)y.x+=nx*overlap*(x.mass/total);
    if(!x.held)x.y-=ny*overlap*(y.mass/total);if(!y.held)y.y+=ny*overlap*(x.mass/total);
    const rel=(y.vx-x.vx)*nx+(y.vy-x.vy)*ny;
    if(rel<0){const impulse=-(1.35)*rel/(1/x.mass+1/y.mass);if(!x.held){x.vx-=impulse*nx/x.mass;x.vy-=impulse*ny/x.mass;}if(!y.held){y.vx+=impulse*nx/y.mass;y.vy+=impulse*ny/y.mass;}}
  }
}
export function setPhysicsSize(w,h){physics.W=w;physics.H=h;}
export function togglePhysics(){physics.on=!physics.on;physics.drawing=null;physics.grabs.clear();return physics.on;}
export function clearPhysics(){physics.bodies.length=0;physics.drawing=null;physics.grabs.clear();}
export function updatePhysics(hands,dt,ctx,now){
  const W=physics.W,H=physics.H; dt=Math.min(.033,Math.max(.001,dt));
  for(let i=0;i<hands.length;i++){
    const hand=hands[i]; if(!hand.visible){physics.grabs.delete(i);continue;}
    const tip={x:hand.tipX,y:hand.tipY}, palm={x:hand.palmX,y:hand.palmY};
    const draw=pointing(hand);
    if(draw){
      if(!physics.drawing||physics.drawing.hand!==i)physics.drawing={hand:i,points:[],last:0};
      const d=physics.drawing; if(!d.points.length||dist(tip,d.points[d.points.length-1])>5)d.points.push(tip);
      d.last=now;
    } else if(physics.drawing?.hand===i){spawn(physics.drawing.points);physics.drawing=null;}
    if(hand.pinching){
      let held=physics.grabs.get(i);
      if(!held){const b=closest(tip.x,tip.y,100);if(b){held=b;b.held=true;physics.grabs.set(i,{body:b,ox:b.x-tip.x,oy:b.y-tip.y,px:tip.x,py:tip.y});}}
      else if(held.body){const b=held.body,tx=tip.x+held.ox,ty=tip.y+held.oy;b.vx=(tx-held.px)/dt;b.vy=(ty-held.py)/dt;b.x=tx;b.y=ty;held.px=tip.x;held.py=tip.y;}
    } else if(physics.grabs.has(i)){const g=physics.grabs.get(i);g.body.held=false;g.body.vx=clamp(hand.vx,-2200,2200)*.9;g.body.vy=clamp(hand.vy,-2200,2200)*.9;physics.grabs.delete(i);}
    if(hand.open && Math.hypot(hand.palmVx,hand.palmVy)>100){
      for(const b of physics.bodies){const d=dist(palm,b);if(d<Math.max(130,b.r||b.w*.5)){const f=(1-d/Math.max(130,b.r||b.w*.5))*Math.min(2.4,Math.hypot(hand.palmVx,hand.palmVy)/950);b.vx+=hand.palmVx*.012*f;b.vy+=hand.palmVy*.012*f;}}
    }
  }
  if(physics.drawing && now-physics.drawing.last>220) {spawn(physics.drawing.points);physics.drawing=null;}
  if(!physics.paused){for(const b of physics.bodies){if(b.held)continue;b.vy+=physics.gravity*dt;b.x+=b.vx*dt;b.y+=b.vy*dt;b.angle+=b.va*dt;b.vx*=Math.pow(.994,dt*60);b.vy*=Math.pow(.999,dt*60);b.va*=Math.pow(.992,dt*60);collide(b,W,H);}pairCollisions();}
  drawPhysics(ctx,W,H,now,hands);
}
function drawPhysics(ctx,W,H,now,hands){
  // Transparent overlay, like the musical strings: keep the live camera and stage visible.
  ctx.save();ctx.clearRect(0,0,W,H);
  for(const b of physics.bodies){ctx.save();ctx.translate(b.x,b.y);ctx.rotate(b.angle);ctx.shadowColor=b.color;ctx.shadowBlur=b.held?28:14;ctx.fillStyle=b.color+'18';ctx.strokeStyle=b.color;ctx.lineWidth=2.2;
    if(b.shape==='ball'){ctx.beginPath();ctx.arc(0,0,b.r,0,Math.PI*2);ctx.fill();ctx.stroke();ctx.shadowBlur=0;ctx.beginPath();ctx.arc(-b.r*.3,-b.r*.35,b.r*.22,0,Math.PI*2);ctx.fillStyle='rgba(255,255,255,.5)';ctx.fill();}
    else if(b.shape==='polygon'&&b.points.length>2){ctx.beginPath();ctx.moveTo(b.points[0].x,b.points[0].y);for(let i=1;i<b.points.length;i+=Math.max(1,Math.floor(b.points.length/32)))ctx.lineTo(b.points[i].x,b.points[i].y);ctx.closePath();ctx.fill();ctx.stroke();}
    else{ctx.beginPath();ctx.roundRect(-b.w/2,-b.h/2,b.w,b.h,b.shape==='platform'?8:12);ctx.fill();ctx.stroke();}
    ctx.restore();}
  if(physics.drawing?.points.length){const p=physics.drawing.points;ctx.beginPath();ctx.moveTo(p[0].x,p[0].y);for(let i=1;i<p.length;i++)ctx.lineTo(p[i].x,p[i].y);ctx.strokeStyle='#d8fbff';ctx.lineWidth=3.5;ctx.lineCap='round';ctx.lineJoin='round';ctx.shadowColor='#55dfff';ctx.shadowBlur=14;ctx.stroke();}
  for(const h of hands){if(h.visible){ctx.beginPath();ctx.arc(h.tipX,h.tipY,4,0,Math.PI*2);ctx.fillStyle='rgba(255,255,255,.92)';ctx.shadowColor='#69e7ff';ctx.shadowBlur=12;ctx.fill();}}
  // No opaque panel, grid, labels or floor: only physics objects and fingertip glow remain.
  ctx.restore();
}
