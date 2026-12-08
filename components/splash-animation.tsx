"use client";
import { WinterSnow } from "@/components/ui/winter-snow";
import { FrostCrystal } from "@/components/ui/frost-crystal";
export function SplashAnimation() {
  return <div className="splash-animation-stage crystal-opening" aria-hidden="true">
    <WinterSnow /><div className="opening-crystal-halo" />
    <div className="opening-crystal"><FrostCrystal /></div>
    <div className="opening-crystal opening-crystal-echo"><FrostCrystal /></div>
    <div className="opening-satellites">{[0,1,2,3,4].map(i=><span key={i}><FrostCrystal /></span>)}</div>
    <div className="opening-wordmark"><span className="opening-wordmark-text" data-text="Winter">Winter</span><small>咚咚机 · a little world for us</small></div>
    <div className="opening-dedication"><span>Where snow falls, love stays.</span><strong>❧ winter is coming ❧</strong></div>
  </div>;
}
