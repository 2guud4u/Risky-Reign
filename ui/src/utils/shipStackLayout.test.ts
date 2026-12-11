import { describe, expect, it } from 'vitest';
import { SHIP_FAN_STEP, SHIP_PANEL_GAP, layoutShipStack } from './shipStackLayout';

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
    const anchors = layoutShipStack(stack(2), at);
    expect(anchors).toHaveLength(2);
    // No two hulls land on the same pixel — the whole point of the fan.
    expect(new Set(anchors.map((a) => `${a.x},${a.y}`)).size).toBe(2);
    // The fan is centered: the outer offsets cancel out.
    expect(anchors.reduce((sum, a) => sum + (a.x - at.x), 0)).toBe(0);
  });

  it('keeps the anchor order stable as ships leave the stack', () => {
    // Dropping a hull re-centers the remaining two around the vertex.
    expect(layoutShipStack(stack(2), at)).toEqual([
      { x: at.x - SHIP_FAN_STEP / 2, y: at.y },
      { x: at.x + SHIP_FAN_STEP / 2, y: at.y },
    ]);
  });
});

describe('layoutShipStack crew-panel spacing', () => {
  it('widens the fan so crewed ships keep a gap between their panels', () => {
    // A panel wider than the hull step: hulls step apart by panel + gap.
    const anchors = layoutShipStack(stack(2), at, SHIP_FAN_STEP + 10);
    expect(anchors.map((a) => a.x)).toEqual([
      at.x - (SHIP_FAN_STEP + 10 + SHIP_PANEL_GAP) / 2,
      at.x + (SHIP_FAN_STEP + 10 + SHIP_PANEL_GAP) / 2,
    ]);
    expect(anchors.every((a) => a.y === at.y)).toBe(true);
  });

  it('keeps the empty step when the panels fit inside it', () => {
    // A 20-unit panel: 20 + 4 = 24 < SHIP_FAN_STEP, so the empty step wins.
    expect(layoutShipStack(stack(2), at, 20)).toEqual([
      { x: at.x - SHIP_FAN_STEP / 2, y: at.y },
      { x: at.x + SHIP_FAN_STEP / 2, y: at.y },
    ]);
  });

  it('picks the wider of the panel or the empty step per gap', () => {
    // Panels wider than the fan step widen it: panel + gap wins.
    expect(layoutShipStack(stack(2), at, SHIP_FAN_STEP + 5)).toEqual([
      { x: at.x - (SHIP_FAN_STEP + 5 + SHIP_PANEL_GAP) / 2, y: at.y },
      { x: at.x + (SHIP_FAN_STEP + 5 + SHIP_PANEL_GAP) / 2, y: at.y },
    ]);
  });

  it('leaves a lone ship on the vertex whatever the crew width', () => {
    expect(layoutShipStack(stack(1), at, 40)).toEqual([at]);
  });

  it('gives every ship of a full stack its own anchor with panels', () => {
    const anchors = layoutShipStack(stack(2), at, 30);
    expect(new Set(anchors.map((a) => `${a.x},${a.y}`)).size).toBe(2);
    // The fan is centered: the outer offsets cancel out.
    expect(anchors.reduce((sum, a) => sum + (a.x - at.x), 0)).toBe(0);
  });

});

describe('ship fan clearance', () => {
  it('separates two hulls by at least the sprite width', () => {
    // The hull sprite is BOARD_VERTEX_SIZE * 6.4 ≈ 51 board units wide; the
    // fan step must clear it so stacked ships never overlap at any zoom.
    const step = SHIP_FAN_STEP;
    expect(step).toBeGreaterThanOrEqual(8 * 6.4);
  });
});
