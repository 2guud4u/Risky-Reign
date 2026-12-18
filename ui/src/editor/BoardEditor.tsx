import React, { useMemo, useState } from 'react';
import { Terrain, PortType, MAP_CATALOG } from 'common';
import BoardEditorCanvas from './BoardEditorCanvas';
import EditorTopBar from './EditorTopBar';
import TerrainPalette from './TerrainPalette';
import NumberPalette from './NumberPalette';
import DockPalette from './DockPalette';
import MapsPalette from './MapsPalette';
import SavePanel from './SavePanel';
import { useMapFavorites } from '../hooks/useMapFavorites';
import { BoardEditorProps, Tactic, Target, TerrainTarget, ToolbarDrag } from './types';
import { countRollNumbers, countTerrain, setCustomDragImage } from './utils';
import TabBar from '../components/ui/TabBar';
import { useEditorMap } from './useEditorMap';

const DEFAULT_TOOLS = {
  selectedTerrain: 'Wood' as Terrain,
  paintMode: false,
  tactic: 'random' as Tactic,
  target: 'all' as Target,
  terrainTactic: 'random' as Tactic,
  terrainTarget: 'land only' as TerrainTarget,
  excludeWater: true,
  toolbarDrag: null as ToolbarDrag | null,
  pendingPort: 'generic' as PortType,
};

/** The Board tab of Customize Game, rendering the draft and its toolbar. */
const BoardEditorPage: React.FC<BoardEditorProps> = ({ roomBoard, onRefreshMap, onSaveBoard }) => {
  const {
    map,
    docks,
    coast,
    roomBoardRevision,
    sidebarTab,
    changeSidebarTab,
    selectedCoord,
    setSelectedCoord,
    selectedHex,
    selectedDock,
    setSelectedDock,
    addHex,
    removeHex,
    clearNumber,
    setTerrain,
    setNumber,
    assign,
    moveHex,
    moveNumber,
    moveDock,
    stretchDock,
    randomizeDocks,
    addDock,
    removeDock,
    setDockPort,
    placeNumber,
    paintHex,
    chooseMap,
    pendingReplacement,
    assignTerrainDraft,
    hexCount,
    validation,
    missingNumbers,
    saveBoard,
    blockedReason,
  } = useEditorMap(roomBoard, onSaveBoard);
  const { favorites, toggle: toggleFavorite } = useMapFavorites();
  const [tools, setTools] = useState(() => ({ ...DEFAULT_TOOLS, roomBoardRevision }));
  if (tools.roomBoardRevision !== roomBoardRevision) {
    setTools({ ...DEFAULT_TOOLS, roomBoardRevision });
  }
  const {
    selectedTerrain, paintMode, tactic, target, terrainTactic, terrainTarget,
    excludeWater, toolbarDrag, pendingPort,
  } = tools;
  const updateTools = (next: Partial<typeof DEFAULT_TOOLS>) => {
    setTools((current) => ({ ...current, ...next }));
  };
  const docksMode = sidebarTab === 'docks';

  // Counts of each terrain and each roll number, for the summary panel.
  const { terrainCounts, numberCounts } = useMemo(() => ({
    terrainCounts: countTerrain(map),
    numberCounts: countRollNumbers(map),
  }), [map]);

  const endToolbarDrag = () => updateTools({ toolbarDrag: null });

  /** Palette click: with a dock selected it reassigns that dock's port;
      otherwise it just arms the type for the next added dock. */
  const portClick = (p: PortType) => {
    if (selectedDock !== null) setDockPort(selectedDock, p);
    updateTools({ pendingPort: p });
  };

  return (
    <div className="w-full flex flex-col items-center gap-4">
      <EditorTopBar
        onRefreshMap={onRefreshMap}
        hexCount={hexCount}
        validation={validation}
        missingNumbers={missingNumbers}
      />
      <div className="w-full max-w-[1200px] flex gap-4 flex-col lg:flex-row">
        {/* Canvas */}
        <div className="flex-1 h-[650px] border border-white/20 rounded-lg overflow-hidden bg-panel-warm">
          <BoardEditorCanvas
            roomBoardRevision={roomBoardRevision}
            map={map}
            selectedTerrain={selectedTerrain}
            selectedCoord={selectedCoord}
            onSelect={setSelectedCoord}
            onAdd={addHex}
            onRemove={removeHex}
            onClearNumber={clearNumber}
            onMoveHex={moveHex}
            onMoveNumber={moveNumber}
            onPlaceNumber={placeNumber}
            onPaint={(coord) => paintHex(coord, selectedTerrain)}
            paintMode={paintMode}
            toolbarDrag={toolbarDrag}
            coast={coast}
            docks={docks}
            onMoveDock={moveDock}
            onStretchDock={stretchDock}
            docksMode={docksMode}
            selectedDock={selectedDock}
            onSelectDock={setSelectedDock}
            onAddDock={(to) => addDock(to, pendingPort)}
            onRemoveDock={removeDock}
          />
        </div>

        {/* Toolbar: tabbed palettes share the column; Save Board sits below. */}
        <div className="w-full lg:w-[300px] flex flex-col gap-4">
          <TabBar
            surface="night"
            idPrefix="board-tools"
            tabs={[
              { key: 'terrain', label: 'Terrain' },
              { key: 'numbers', label: 'Numbers' },
              { key: 'docks', label: 'Docks' },
              { key: 'maps', label: 'Maps' },
            ]}
            active={sidebarTab}
            onChange={changeSidebarTab}
          />
          {sidebarTab === 'terrain' && (
            <TerrainPalette
              paintMode={paintMode}
              onTogglePaintMode={() => updateTools({ paintMode: !paintMode })}
              terrainCounts={terrainCounts}
              activeTerrain={selectedCoord ? selectedHex?.terrain ?? null : selectedTerrain}
              onTerrainClick={(t) => selectedCoord ? setTerrain(t) : updateTools({ selectedTerrain: t })}
              onTerrainDragStart={(e, t) => {
                e.dataTransfer.setData('text/plain', `terrain:${t}`);
                e.dataTransfer.effectAllowed = 'move';
                setCustomDragImage(e, 'terrain', t);
                updateTools({ toolbarDrag: { kind: 'terrain', value: t } });
              }}
              onDragEnd={endToolbarDrag}
              terrainTactic={terrainTactic}
              terrainTarget={terrainTarget}
              excludeWater={excludeWater}
              onTerrainTacticChange={(terrainTactic) => updateTools({ terrainTactic })}
              onTerrainTargetChange={(terrainTarget) => updateTools({ terrainTarget })}
              onExcludeWaterChange={(excludeWater) => updateTools({ excludeWater })}
              onAssignTerrain={() => assignTerrainDraft(terrainTactic, terrainTarget, excludeWater)}
            />
          )}
          {sidebarTab === 'numbers' && (
            <NumberPalette
              selectedNumber={selectedHex?.rollNumber ?? null}
              numberCounts={numberCounts}
              tactic={tactic}
              target={target}
              onTacticChange={(tactic) => updateTools({ tactic })}
              onTargetChange={(target) => updateTools({ target })}
              onNumberClick={setNumber}
              onNumberDragStart={(e, n) => {
                e.dataTransfer.setData('text/plain', `number:${n}`);
                e.dataTransfer.effectAllowed = 'move';
                setCustomDragImage(e, 'number', n);
                updateTools({ toolbarDrag: { kind: 'number', value: n } });
              }}
              onDragEnd={endToolbarDrag}
              onAssign={() => assign(tactic, target)}
            />
          )}
          {sidebarTab === 'docks' && (
            <DockPalette
              docks={docks}
              selectedDockIndex={selectedDock}
              pendingPort={pendingPort}
              onPortClick={portClick}
              onPortDragStart={(e, p) => {
                e.dataTransfer.setData('text/plain', `port:${p}`);
                e.dataTransfer.effectAllowed = 'move';
                setCustomDragImage(e, 'port', p);
                updateTools({ toolbarDrag: { kind: 'port', value: p } });
              }}
              onDragEnd={endToolbarDrag}
              onRandomize={randomizeDocks}
              onRemoveDock={removeDock}
            />
          )}
          {sidebarTab === 'maps' && (
            <MapsPalette
              maps={MAP_CATALOG}
              favorites={favorites}
              pendingReplacement={pendingReplacement}
              onToggleFavorite={toggleFavorite}
              onChoose={chooseMap}
            />
          )}
          <SavePanel blockedReason={blockedReason} onSave={saveBoard} />
        </div>
      </div>
    </div>
  );
};

export default BoardEditorPage;
