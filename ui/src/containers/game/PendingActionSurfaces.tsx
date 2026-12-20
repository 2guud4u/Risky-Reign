import { BattleBar } from '../battle/BattleScene';
import { CannonBar } from '../battle/CannonScene';
import DevCardPrompt from '../DevCardPrompt';
import DiscardPrompt from '../DiscardPrompt';
import NoticeRail from '../NoticeRail';
import StealPrompt from '../StealPrompt';
import WallGatePrompt, { useWallGateShown } from '../WallGatePrompt';
import { useLingeringWall } from './dicePresentation';
import type { PendingPresentation } from './pendingPresentation';

// React 19 supports the native attribute; the React 18 JSX definitions don't.
function layer(active: boolean) {
  return {
    inert: !active,
    'aria-hidden': !active || undefined,
    className: active ? 'relative z-[81]' : 'relative z-30',
  };
}

export default function PendingActionSurfaces({ presentation }: { presentation: PendingPresentation }) {
  const { notices, discard, steal, wallGate, development, foreground } = presentation;
  // A resolved gate's result lingers on screen after the room clears it.
  const gateHeld = useWallGateShown() && foreground === null;
  // A retained wall record keeps its bar readable after the room clears it.
  const wallHeld = useLingeringWall() !== null && foreground === null;
  return (
    <>
      <NoticeRail notices={notices} />
      {/* Battles and cannon shots are drawn on the board; these bars only span the bottom. */}
      <div {...layer(foreground === 'battle')}><BattleBar /></div>
      <div {...layer(foreground === 'cannon' || wallHeld)}><CannonBar /></div>
      {/* Keep prompt mounts stable for release animations. An exiting prompt
          must not cover the next control, including a Board handoff. */}
      <div {...layer(foreground === 'wall-gate' || gateHeld)}><WallGatePrompt presentation={wallGate} /></div>
      <div {...layer(foreground === 'development')}><DevCardPrompt card={development} /></div>
      <div {...layer(foreground === 'steal')}><StealPrompt victims={steal} /></div>
      <div {...layer(foreground === 'discard')}><DiscardPrompt required={discard} /></div>
    </>
  );
}
