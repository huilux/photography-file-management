import { ArrowRight, Eye, EyeOff, ShieldCheck, RefreshCw, ScanSearch, Square } from 'lucide-react';
import { useState } from 'react';
import type { AppPreferences } from '../../../shared/contracts';
import { errorMessage } from '../../lib/format';
import { Button, Notice, PathPicker, Spinner } from '../Ui';
import { FolderWorkbench } from '../entry/FolderWorkbench';
import { withinDirectory } from '../../lib/directory-request';

export function ImportPathStep({
  tools,
  preferences,
  sourceRoot,
  destinationRoot,
  includeHidden,
  phase,
  scannedBefore,
  onSourceChange,
  onDestinationChange,
  onHiddenChange,
  onScan,
  onCancel,
}: {
  tools?: React.ReactNode;
  preferences: AppPreferences;
  sourceRoot: string;
  destinationRoot: string;
  includeHidden: boolean;
  phase: 'paths' | 'scanning' | 'selection';
  scannedBefore: boolean;
  onSourceChange: (path: string) => void;
  onDestinationChange: (path: string) => void;
  onHiddenChange: (includeHidden: boolean) => void;
  onScan: () => void;
  onCancel: () => void;
}) {
  const [choiceError, setChoiceError] = useState('');
  async function chooseSource() {
    setChoiceError('');
    try {
      const choice = await window.photography.chooseDirectory(
        '选择素材来源',
        sourceRoot || preferences.importer.sourceRoot,
      );
      if (choice) onSourceChange(choice.path);
    } catch (caught) {
      setChoiceError(`选择素材来源失败：${errorMessage(caught)}`);
    }
  }

  async function chooseDestination() {
    setChoiceError('');
    try {
      const choice = await window.photography.chooseDirectory(
        '选择拍摄批次目录',
        destinationRoot || preferences.importer.destinationParent,
      );
      if (choice) onDestinationChange(choice.path);
    } catch (caught) {
      setChoiceError(`选择拍摄批次目录失败：${errorMessage(caught)}`);
    }
  }

  const scanLabel = scannedBefore ? '重新扫描' : '开始扫描';

  const initial = phase === 'paths';
  const overlap = sourceRoot && destinationRoot &&
    (withinDirectory(sourceRoot, destinationRoot) || withinDirectory(destinationRoot, sourceRoot));
  const paths = (
    <div className="import-path-step__bench">
      <PathPicker inTray={initial} label="素材来源 · 只读" path={sourceRoot} onChoose={() => void chooseSource()} />
      <ArrowRight className="import-path-step__transfer" aria-hidden="true" size={20} />
      <PathPicker inTray={initial} label="拍摄批次目录 · 电脑" path={destinationRoot} onChoose={() => void chooseDestination()} />
    </div>
  );
  const hiddenToggle = (
    <label className="switch-control import-hidden-toggle">
      <input
        type="checkbox"
        aria-label="显示隐藏项目"
        checked={includeHidden}
        onChange={(event) => onHiddenChange(event.target.checked)}
      />
      <span />
      {includeHidden ? <Eye size={15} /> : <EyeOff size={15} />}
      显示隐藏项目
    </label>
  );

  if (initial) return (
    <FolderWorkbench title="复制素材" preferences={preferences} includeHidden={includeHidden}
      className="import-path-step import-path-step--paths"
      description="先选素材来源和电脑上的拍摄批次目录，再扫描并挑选要复制的文件。"
      targets={[
        { label: '素材来源', mark: '来源', path: sourceRoot, assign: onSourceChange },
        { label: '批次目录', mark: '目标', path: destinationRoot, assign: onDestinationChange, keepPreview: true },
      ]}
      footer={<>
        {overlap ? <Notice tone="danger">来源与目标不能相同或互相包含，请更换其中一个目录。</Notice>
          : <span className="entry-hint"><ShieldCheck size={16}/>来源只读。核对计划并确认后才会复制，不覆盖已有文件。</span>}
        <Button tone="primary" disabled={!sourceRoot || !destinationRoot || Boolean(overlap)} onClick={onScan}>
          <ScanSearch size={16}/>{scanLabel}
        </Button>
      </>}>
      {paths}
      {choiceError && <Notice tone="danger">{choiceError}</Notice>}
      <div className="entry-import-options">
        {hiddenToggle}
        <p>扫描包含子目录，跳过符号链接和设备文件。来源与目标不能相同或互相包含。</p>
      </div>
    </FolderWorkbench>
  );

  return (
    <section className={`import-path-step import-path-step--${phase}`} aria-label="导入路径与扫描范围">
      {paths}
      {choiceError && <Notice tone="danger">{choiceError}</Notice>}
      <div className="import-path-step__controls">
        {hiddenToggle}
        <p>{phase === 'selection' ? '更改扫描范围或重新扫描将清空挑选。' : '递归扫描普通文件，跳过符号链接和设备文件。'}</p>
        {phase === 'scanning' ? (
          <Button tone="quiet" onClick={onCancel}>
            <Square size={15} />取消扫描
          </Button>
        ) : (
          <Button
            tone="quiet"
            disabled={!sourceRoot || !destinationRoot}
            onClick={onScan}
          >
            <RefreshCw size={16} />
            {scanLabel}
          </Button>
        )}
        {tools}
      </div>

      {phase === 'scanning' ? (
        <div className="import-scan-line">
          <Spinner label="递归读取素材来源" />
          <span>选择将在完整格式统计就绪后启用</span>
        </div>
      ) : null}
    </section>
  );
}
