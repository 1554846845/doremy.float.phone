"use client";
import { useEffect, useRef, useState } from "react";

/** Gesture-started only; optional local recording can replace the synthesized score. */
export function WinterMusicBox({ audioSrc }: { audioSrc?: string }) {
  const [playing,setPlaying]=useState(false);
  const context=useRef<AudioContext | null>(null);
  const timer=useRef<ReturnType<typeof setInterval> | null>(null);
  const audio=useRef<HTMLAudioElement | null>(null);
  const stop=()=>{if(timer.current)clearInterval(timer.current);timer.current=null;audio.current?.pause();if(context.current){void context.current.close();context.current=null;}setPlaying(false);};
  useEffect(()=>{const hidden=()=>{if(document.hidden)stop();};document.addEventListener("visibilitychange",hidden);return()=>{document.removeEventListener("visibilitychange",hidden);if(timer.current)clearInterval(timer.current);audio.current?.pause();void context.current?.close();};},[]);
  const toggle=async()=>{
    if(playing){stop();return;}
    try {
      if(audioSrc){audio.current=new Audio(audioSrc);audio.current.loop=true;audio.current.volume=.16;await audio.current.play();setPlaying(true);return;}
      const ctx=new AudioContext();context.current=ctx;await ctx.resume();
      const notes=[72,79,76,74,72,67,69,71,72,76,79,81,79,76,74,72];let index=0;
      const chime=()=>{const frequency=440*2**((notes[index++%notes.length]-69)/12);const time=ctx.currentTime;for(const [ratio,volume] of [[1,.026],[2.76,.006]]){const oscillator=ctx.createOscillator(),gain=ctx.createGain();oscillator.type="sine";oscillator.frequency.value=frequency*ratio;gain.gain.setValueAtTime(0,time);gain.gain.linearRampToValueAtTime(volume,time+.014);gain.gain.exponentialRampToValueAtTime(.0001,time+2.5);oscillator.connect(gain);gain.connect(ctx.destination);oscillator.start(time);oscillator.stop(time+2.6);}};
      chime();timer.current=setInterval(chime,820);setPlaying(true);
    }catch{stop();}
  };
  return <button type="button" className={`winter-music-box ${playing?"is-playing":""}`} onClick={()=>void toggle()} aria-label={playing?"关闭八音盒":"播放八音盒"} aria-pressed={playing} title={playing?"关闭八音盒":"播放八音盒 · 默认静音"}>
    <svg viewBox="0 0 40 40" fill="none" stroke="currentColor" strokeWidth="1" aria-hidden="true"><path d="M7 15L20 7L33 15ZM9 17H31M12 17V30M28 17V30M20 8V31M7 32H33M10 35H30M17 23L21 20L25 23L23 27H17L15 24Z"/><circle cx="20" cy="4" r="1"/></svg><span>{playing?"Sound on":"Music box"}</span>
  </button>;
}
