import { LIT_HEX_GOLD } from '../constants';
import { C } from '../theme';

interface RollNumberProps {
  x: number;
  y: number;
  value: number;
  fontSize: number;
  litUp?: boolean;
  onToken?: boolean;
}

export default function RollNumber({ x, y, value, fontSize, litUp, onToken }: RollNumberProps) {
  // Each pip represents one of the 36 outcomes of rolling two six-sided dice.
  const pips = 6 - Math.abs(7 - value);
  const fill = litUp ? LIT_HEX_GOLD : C[onToken ? 'editor.tokenStroke' : 'white'];
  const numberFill = !litUp && pips === 5 ? C[onToken ? 'editor.rollHigh' : 'board.rollHigh'] : fill;
  const numberY = onToken ? y - fontSize * 0.2 : y;

  return (
    <g
      role="img"
      aria-label={`${value}, ${pips} ${pips === 1 ? 'chance' : 'chances'} in 36`}
      fill={fill}
      stroke={onToken ? undefined : C['black']}
      strokeWidth={onToken ? undefined : fontSize * 0.1}
      paintOrder="stroke"
      className="select-none"
      style={litUp ? { filter: `drop-shadow(0 0 5px ${LIT_HEX_GOLD})` } : undefined}
    >
      <text
        x={x}
        y={numberY}
        textAnchor="middle"
        dominantBaseline="central"
        fontSize={fontSize}
        fontWeight="bold"
        fill={numberFill}
      >
        {value}
      </text>
      {Array.from({ length: pips }, (_, index) => (
        <circle
          key={index}
          cx={x + (index - (pips - 1) / 2) * fontSize * 0.31}
          cy={numberY + fontSize * 0.65}
          r={fontSize * 0.115}
        />
      ))}
    </g>
  );
}
