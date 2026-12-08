export function FrostCrystal({ className = "" }: { className?: string }) {
  return <svg className={`frost-crystal ${className}`} viewBox="0 0 100 100" fill="none" aria-hidden="true">
    <defs><linearGradient id="frostFacet" x1="0" y1="0" x2="1" y2="1"><stop stopColor="#fff" stopOpacity=".85"/><stop offset=".32" stopColor="#9caccc" stopOpacity=".08"/><stop offset=".55" stopColor="#fff" stopOpacity=".65"/><stop offset="1" stopColor="#a7bedf" stopOpacity=".12"/></linearGradient></defs>
    <g stroke="currentColor" strokeWidth=".7" strokeLinecap="round">
      {Array.from({length:6},(_,i)=><g key={i} transform={`rotate(${i*60} 50 50)`}>
        <path d="M50 50L46 39L49 11L50 6L52 12L54 39Z" fill="url(#frostFacet)"/>
        <path d="M50 34L36 22L38 28L48 40M50 34L64 22L62 28L52 40M50 23L40 13L42 20L49 28M50 23L60 13L58 20L51 28" fill="url(#frostFacet)"/>
        <path d="M50 50V9M50 23L41 14M50 23L59 14M50 34L38 23M50 34L62 23M50 43L43 36M50 43L57 36"/>
        <path d="M50 9L47 14L50 18L53 14Z" strokeWidth=".65"/>
      </g>)}
      <path d="M50 40L59 45V55L50 60L41 55V45Z"/>
    </g>
  </svg>;
}
