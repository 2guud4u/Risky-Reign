import React from 'react';
import type { BuildCheck, SoldierObj, VertexNode } from 'common';
import {
  CannonUpgradePrice,
  ExplosiveShotPrice,
  RESOURCES,
  SplashPrice,
  adjacentVertexIds,
  wallHitTarget,
} from 'common';
import { BubbleAction } from '../../components/board/ActionBubbles';
import { PriceText } from '../../utils/price';
import { directionAngleOf, directionOf } from '../../utils/direction';
import { BoardActionsInput } from './types';
import { firstAllowed, choiceGroup, attackMenu } from './helpers';
import { BoardRules } from './rules';

/**
 * Cannon bubbles for a vertex: upgrade picked infantry to cannons, station /
 * unstation, the shared fire menu (single / chain shot), wall shots, the
 * combined attack (picked cannons + picked infantry fight one battle), and
 * downgrade back. Only the picked cannons act — a shot spends its action, so
 * the first picked cannon allowed to do it fires. Land selections pick
 * individual sprites; a ship selection commands only its crew.
 */
export const cannonActions = (
  input: BoardActionsInput,
  vertex: VertexNode,
  rules: BoardRules,
  actableIds: string[]
): BubbleAction[] => {
  const { room, board, me, emit } = input;
  const actions: BubbleAction[] = [];

  const onLand = input.selection.type === 'vertex';
  const onShip = input.selection.type === 'ship';
  // Land picks come from selectedSoldierIds; a ship commands the crew the
  // player picked on the crew panel (falling back to the whole crew).
  const shipPicked = onShip
    ? input.selectedSoldierIds.filter((id) => actableIds.includes(id))
    : [];
  const picked = onLand
    ? input.selectedSoldierIds.filter((id) => actableIds.includes(id))
    : onShip && shipPicked.length > 0
      ? shipPicked
      : actableIds;
  const infantry = picked.filter((id) => board.soldiers[id]?.type === 'infantry');
  const cannons = picked.filter((id) => board.soldiers[id]?.type === 'cannon');

  // Batch only as many upgrades as this hand can pay for and quote that total.
  if (room.cannonsEnabled && onLand && infantry.length > 0) {
    const checks = infantry.map((id) => ({ id, check: rules.upgradeCannonCheck(id) }));
    const capacity = RESOURCES.reduce((limit, resource) => {
      const cost = CannonUpgradePrice[resource];
      return cost === 0 ? limit : Math.min(limit, Math.floor((me.resources[resource] ?? 0) / cost));
    }, infantry.length);
    const upgrades = checks.filter(({ check }) => check.allowed).slice(0, capacity);
    const price = { ...CannonUpgradePrice };
    for (const key of RESOURCES) price[key] *= Math.max(1, upgrades.length);
    actions.push({
      key: 'upgrade-cannon',
      icon: 'cannon',
      label: upgrades.length > 1 ? `Upgrade ${upgrades.length} to Cannons` : 'Upgrade to Cannon',
      costText: React.createElement(PriceText, { price }),
      check: upgrades[0]?.check ?? checks[0].check,
      run: () => {
        for (const { id } of upgrades) emit.upgradeCannon(id);
      },
      family: 'other',
    });
  }
  if (cannons.length === 0) return actions;

  // Cannon orders, per picked cannon — a shot spends its action, so the
  // first picked cannon allowed to do it fires.
  const firstCannon = (runCheck: (soldierId: string) => BuildCheck) => {
    const { candidate, check } = firstAllowed(cannons, runCheck, {
      allowed: false,
      reason: 'No cannon picked',
    });
    return { id: candidate, check };
  };
  if (room.cannonsEnabled) {
    // Station / unstation toggles the emplaced state (emplaced = can fire).
    const station = firstCannon((id) => rules.stationCannonCheck(id));
    if (cannons.some((id) => !board.soldiers[id]?.stationed)) {
      actions.push({
        key: 'station',
        icon: 'cannon',
        label: 'Station Cannon',
        costText: '1 action',
        check: station.check,
        run: () => {
          if (station.id) emit.stationCannon(station.id);
        },
        family: 'movement',
        movementGroups: ['cannoneer'],
      });
    }
    const unstation = firstCannon((id) => rules.unstationCannonCheck(id));
    if (cannons.some((id) => board.soldiers[id]?.stationed)) {
      actions.push({
        key: 'unstation',
        icon: 'move',
        label: 'Unstation Cannon',
        costText: '1 action',
        check: unstation.check,
        run: () => {
          if (unstation.id) emit.unstationCannon(unstation.id);
        },
        family: 'movement',
        movementGroups: ['cannoneer'],
      });
    }

    // Cannons join any attack at this vertex — a duel is still a battle like
    // any other, and the picked infantry here fight alongside them (a ship's
    // selection commands its crew the same way). The menu covers every enemy
    // owner on the vertex; its key keeps it distinct from the infantry-only
    // attack bubble on the same vertex.
    if (onLand || onShip) {
      const attack = attackMenu(input, vertex, rules, [...cannons, ...infantry], 'attack');
      if (attack) actions.push(attack);
    }

    // At a shared origin only one cannon fires, so there is one menu of
    // targets, not another copy for each picked cannon.
    const cannonId = unstation.id ?? cannons.find((id) => board.soldiers[id]?.stationed);
    if (cannonId) {
      const adjacent = new Set(adjacentVertexIds(board, vertex.id));
      const aim = (vid: string) => {
        const to = board.vertices[vid];
        return vid === vertex.id || !to ? {} : {
          direction: directionOf(vertex, to),
          angle: directionAngleOf(vertex, to),
        };
      };
      const kinds = new Map<string, { target: SoldierObj; label: string; count: number }>();
      const chainTargets = new Set<string>();
      for (const target of Object.values(board.soldiers)) {
        if (target.id === cannonId) continue;
        const nextDoor = adjacent.has(target.vertexId);
        if (nextDoor || target.vertexId === vertex.id) chainTargets.add(target.vertexId);
        if (!nextDoor || target.owner === me.name) continue;
        const kind = target.type === 'cannon' ? 'cannon' : target.injured ? 'injured soldier' : 'soldier';
        const label = `${target.owner}’s ${kind}`;
        const key = `${target.vertexId}:${label}`;
        const group = kinds.get(key);
        if (group) group.count++;
        else kinds.set(key, { target, label, count: 1 });
      }

      const singles: BubbleAction[] = [];
      for (const { target, label, count } of kinds.values()) {
        const compass = aim(target.vertexId);
        singles.push({
          ...compass,
          key: `fire-${target.id}`,
          icon: 'cannon',
          label: count > 1 ? `${label} (${count})` : label,
          costText: `${compass.direction} · 1 action`,
          check: rules.cannonAttackCheck(cannonId, target.id),
          run: () => emit.cannonAttack(cannonId, target.id),
          color: room.players.find((p) => p.name === target.owner)?.color,
        });
      }
      const chains: BubbleAction[] = [];
      for (const vid of chainTargets) {
        const compass = aim(vid);
        chains.push({
          ...compass,
          key: `fire-chain-${vid}`,
          icon: 'cannon',
          label: `Chain shot ${compass.direction ?? 'here'}`,
          costText: React.createElement(PriceText, { price: SplashPrice }),
          check: rules.cannonSplashCheck(cannonId, vid),
          run: () => emit.cannonSplash(cannonId, vid),
        });
      }
      const noEnemy = { allowed: false, reason: 'No enemy in range' };
      actions.push(choiceGroup({
        key: 'fire',
        icon: 'cannon',
        label: 'Fire Cannon',
        costText: 'Choose a shot type',
        family: 'combat',
      }, [
        choiceGroup({
          key: 'fire-single',
          icon: 'cannon',
          label: 'Single shot',
          costText: 'Duel one enemy · 1 action',
          pinned: true,
        }, singles, noEnemy),
        choiceGroup({
          key: 'fire-chain',
          icon: 'cannon',
          label: 'Chain shot',
          costText: 'Hits all other troops at the target, including yours',
          pinned: true,
        }, chains, { allowed: false, reason: 'No soldiers in range' }),
      ], noEnemy));

      if (room.wallsEnabled) {
        const breaches: BubbleAction[] = [];
        const blasts: BubbleAction[] = [];
        for (const edgeId of vertex.roadIds) {
          const edge = board.edges[edgeId];
          const road = edge?.roadId ? board.roads[edge.roadId] : undefined;
          if (!road?.isWall) continue;
          const compass = aim(edge.vertexAId === vertex.id ? edge.vertexBId : edge.vertexAId);
          breaches.push({
            ...compass,
            key: `wall-single-${edgeId}`,
            icon: 'wall',
            label: `Breach ${compass.direction}`,
            costText: `Roll ${wallHitTarget(room, road)}+ · 1 action`,
            check: rules.cannonWallCheck(cannonId, edgeId),
            run: () => emit.cannonAttackWall(cannonId, edgeId, false),
          });
          blasts.push({
            ...compass,
            key: `wall-explosive-${edgeId}`,
            icon: 'wall',
            label: `Blast ${compass.direction}`,
            costText: React.createElement(PriceText, { price: ExplosiveShotPrice }),
            check: rules.cannonWallCheck(cannonId, edgeId, true),
            run: () => emit.cannonAttackWall(cannonId, edgeId, true),
          });
        }
        if (breaches.length > 0) {
          const noWall = { allowed: false, reason: 'No wall in range' };
          actions.push(choiceGroup({
            key: 'attack-wall',
            icon: 'wall',
            label: 'Attack Wall',
            costText: 'Choose a shot type',
            family: 'combat',
          }, [
            choiceGroup({
              key: 'wall-shot-single',
              icon: 'cannon',
              label: 'Single shot',
              costText: 'Roll to breach · 1 action',
              pinned: true,
            }, breaches, noWall),
            choiceGroup({
              key: 'wall-shot-explosive',
              icon: 'cannon',
              label: 'Explosive shot',
              costText: 'Breaks the wall without a roll',
              pinned: true,
            }, blasts, noWall),
          ], noWall));
        }
      }
    }

    // Downgrade back to infantry (anywhere, costs the action).
    const downgrade = firstCannon((id) => rules.downgradeCannonCheck(id));
    actions.push({
      key: 'downgrade-cannon',
      icon: 'recruit',
      label: 'Downgrade to Infantry',
      costText: '1 action',
      check: downgrade.check,
      run: () => {
        if (downgrade.id) emit.downgradeCannon(downgrade.id);
      },
      family: 'other',
    });
  }

  return actions;
};
