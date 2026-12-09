import React from 'react';

/**
 * The pre-game paper scroll: wooden rollers bookend a `.scroll-paper` sheet
 * that grows with its content. `cord` hangs it from a cord above the top
 * roller.
 */
const ParchmentScroll: React.FC<{
  className?: string;
  cord?: boolean;
  children: React.ReactNode;
}> = ({ className = '', cord = false, children }) => (
  <div className={className}>
    {cord && (
      <svg className="scroll-cord" viewBox="0 0 200 24" preserveAspectRatio="none" aria-hidden="true">
        <path d="M16 24 100 2 184 24" fill="none" stroke="#d4b984" strokeWidth="2" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      </svg>
    )}
    <img className="scroll-roller" src="/textures/scroll-roller.webp" width={768} height={52} alt="" />
    <div className="scroll-paper">{children}</div>
    <img className="scroll-roller" src="/textures/scroll-roller.webp" width={768} height={52} alt="" />
  </div>
);

export default ParchmentScroll;
