import { describe, expect, it } from 'vitest';
import { SHIP_FAN_STEP, layoutShipStack } from './shipStackLayout';

const at = { x: 100, y: 200 };
const stack = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `s${i}` }));

describe('layoutShipStack', () => {
  it('leaves a lone ship on the vertex', () => {
    expect(layoutShipStack(stack(1), at)).toEqual([at]);
    expect(layoutShipStack([], at)).toEqual([]);
  });

  it('fans two ships symmetrically around the vertex', () => {
    expect(layoutShipStack(stack(2), at)).toEqual([
      { x: at.x - SHIP_FAN_STEP / 2, y: at.y },
      { x: at.x + SHIP_FAN_STEP / 2, y: at.y },
    ]);
  });

  it('gives every ship of a full stack its own anchor', () => {
    const anchors = layoutShipStack(stack(4), at);
    expect(anchors).toHaveLength(4);
    // No two hulls land on the same pixel — the whole point of the fan.
    expect(new Set(anchors.map((a) => `${a.x},${a.y}`)).size).toBe(4);
    // The fan is centered: the outer offsets cancel out.
    expect(anchors.reduce((sum, a) => sum + (a.x - at.x), 0)).toBe(0);
  });

  it('keeps the anchor order stable as ships leave the stack', () => {
    // Dropping the middle hull of a 3-stack re-centers the remaining two.
    expect(layoutShipStack(stack(3), at)).toEqual([
      { x: at.x - SHIP_FAN_STEP, y: at.y },
      at,
      { x: at.x + SHIP_FAN_STEP, y: at.y },
    ]);
  });
});
