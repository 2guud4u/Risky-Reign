import BattleModal from '../BattleModal';
import CannonShotModal from '../CannonShotModal';
import DevCardPrompt from '../DevCardPrompt';
import DiceDisplay from '../DiceDisplay';
import DiscardPrompt from '../DiscardPrompt';
import NoticeRail from '../NoticeRail';
import StealPrompt from '../StealPrompt';
import WallGatePrompt from '../WallGatePrompt';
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
  const { notices, dice, discard, steal, wallGate, development, foreground } = presentation;
  return (
    <>
      <NoticeRail notices={notices} />
      <DiceDisplay dice={dice} />
      <div {...layer(foreground === 'battle')}><BattleModal /></div>
      <div {...layer(foreground === 'cannon')}><CannonShotModal /></div>
      {/* Keep prompt mounts stable for release animations. An exiting prompt
          must not cover the next control, including a Board handoff. */}
      <div {...layer(foreground === 'wall-gate')}><WallGatePrompt presentation={wallGate} /></div>
      <div {...layer(foreground === 'development')}><DevCardPrompt card={development} /></div>
      <div {...layer(foreground === 'steal')}><StealPrompt victims={steal} /></div>
      <div {...layer(foreground === 'discard')}><DiscardPrompt required={discard} /></div>
    </>
  );
}
