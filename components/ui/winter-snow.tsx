"use client";

import { useEffect, useRef } from "react";

/** A small 2D canvas projects a rotating snow field in depth; no WebGL context. */
export function WinterSnow({ className = "" }: { className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d", { alpha: true });
    if (!canvas || !ctx) return;
    let width = 390, height = 844, raf = 0, last = 0, elapsed = 0, visible = true;
    let targetX=0,targetY=0,panX=0,panY=0;
    const surface=canvas.closest(".phone-shell") || canvas.parentElement;
    const onPointer=(event:Event)=>{const e=event as PointerEvent;const box=surface?.getBoundingClientRect();if(box){targetX=(e.clientX-box.left-box.width/2)*.08;targetY=(e.clientY-box.top-box.height/2)*.06;}};
    const onScroll=(event:Event)=>{const el=event.target as HTMLElement;if(el?.scrollTop!==undefined)targetY=-(el.scrollTop%height)*.09;};
    surface?.addEventListener("pointermove",onPointer,{passive:true});surface?.addEventListener("scroll",onScroll,{capture:true,passive:true});
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const flakes = Array.from({ length: 100 }, (_, i) => ({
      x: ((i * 137.51) % 1000 - 500) / 500,
      y: ((i * 83.73) % 1000 - 500) / 500,
      z: (i * 119.3) % 850,
      size: i % 9 === 0 ? 27 + i % 5 : i % 4 === 0 ? 9 : 1.8 + i % 3,
      speed: .45 + (i % 7) * .1,
      phase: i * 2.37,
    }));
    const crystal = document.createElement("canvas");
    crystal.width = crystal.height = 96;
    const c = crystal.getContext("2d");
    if (c) {
      c.translate(48,48); c.strokeStyle = "rgba(239,244,255,.9)"; c.lineWidth = 1.35;
      c.shadowColor = "rgba(220,235,255,.55)"; c.shadowBlur = 2;
      for (let arm=0;arm<6;arm++) {
        c.save(); c.rotate(arm*Math.PI/3); c.beginPath(); c.moveTo(0,0); c.lineTo(0,-36);
        for (const y of [-13,-24]) { c.moveTo(0,y); c.lineTo(-7,y-7); c.moveTo(0,y); c.lineTo(7,y-7); }
        c.stroke(); c.restore();
      }
      c.beginPath();
      for(let k=0;k<6;k++){const a=k*Math.PI/3; const x=Math.sin(a)*7,y=Math.cos(a)*7;if(k)c.lineTo(x,y);else c.moveTo(x,y);}
      c.closePath();c.stroke();
    }
    function draw(now: number) {
      raf = 0;
      if (!visible || document.hidden) { last = 0; return; }
      if (last && now-last < 32) { raf=requestAnimationFrame(draw); return; }
      const delta = last ? Math.min(50,now-last) : 33;
      last=now; if (!motion.matches) elapsed+=delta;
      const t=elapsed/1000;
      panX+=(targetX-panX)*.06;panY+=(targetY-panY)*.06;
      ctx!.clearRect(0,0,width,height);
      flakes.forEach((flake,i)=>{
        const perspective=550/(550+flake.z);
        const fall=motion.matches?0:t*flake.speed*12;
        const yWorld=((flake.y*height+fall+height*2)%(height*2))-height;
        const x=width/2+(flake.x*width+Math.sin(t*.18+flake.phase)*35+panX)*perspective;
        const y=height/2+(yWorld+panY)*perspective;
        const size=flake.size*perspective;
        ctx!.save();ctx!.translate(x,y);
        ctx!.globalAlpha=(.22+perspective*.38)*(.8+Math.sin(t*.7+flake.phase)*.2);
        if(flake.size>7){
          ctx!.rotate(flake.phase+t*(i%2?.07:-.045));
          ctx!.scale(.6+Math.abs(Math.cos(t*.14+flake.phase))*.4,1);
          ctx!.drawImage(crystal,-size/2,-size/2,size,size);
        }else{
          const blur=i%8===0?size*3:size;
          const dot=ctx!.createRadialGradient(0,0,0,0,0,blur);
          dot.addColorStop(0,"#eef2ff");dot.addColorStop(1,"rgba(230,237,255,0)");
          ctx!.fillStyle=dot;ctx!.beginPath();ctx!.arc(0,0,blur,0,Math.PI*2);ctx!.fill();
          if(i%17===0){ctx!.strokeStyle="rgba(245,248,255,.6)";ctx!.lineWidth=.6;ctx!.beginPath();ctx!.moveTo(-5,0);ctx!.lineTo(5,0);ctx!.moveTo(0,-5);ctx!.lineTo(0,5);ctx!.stroke();}
        }
        ctx!.restore();
      });
      if (!motion.matches) raf=requestAnimationFrame(draw);
    }
    function start() { if (!raf) { last=0; raf=requestAnimationFrame(draw); } }
    const resize=new ResizeObserver(entries=>{
      const box=entries[0]?.contentRect;if(!box)return;
      width=box.width;height=box.height;
      const dpr=Math.min(window.devicePixelRatio||1,1.5);
      canvas.width=Math.round(width*dpr);canvas.height=Math.round(height*dpr);ctx.setTransform(dpr,0,0,dpr,0,0);start();
    });
    const intersection=new IntersectionObserver(([entry])=>{visible=Boolean(entry?.isIntersecting);if(visible)start();else if(raf){cancelAnimationFrame(raf);raf=0;}});
    const onVisibility=()=>{if(!document.hidden)start();else if(raf){cancelAnimationFrame(raf);raf=0;}};
    resize.observe(canvas);intersection.observe(canvas);document.addEventListener("visibilitychange",onVisibility);motion.addEventListener("change",start);
    return()=>{cancelAnimationFrame(raf);resize.disconnect();intersection.disconnect();surface?.removeEventListener("pointermove",onPointer);surface?.removeEventListener("scroll",onScroll,true);document.removeEventListener("visibilitychange",onVisibility);motion.removeEventListener("change",start);};
  }, []);
  return <div className={`winter-snow ${className}`} aria-hidden="true"><canvas ref={ref}/><span className="winter-glimmer"/></div>;
}
