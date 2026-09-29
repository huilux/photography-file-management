import { Eye, EyeOff, RefreshCw, ScanSearch, Square } from 'lucide-react';
import { useState } from 'react';
import type { AppPreferences } from '../../../shared/contracts';
import { errorMessage } from '../../lib/format';
import { Button, Notice, PathPicker, Spinner } from '../Ui';

export function ImportPathStep({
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

  return (
    <section className={`import-path-step import-path-step--${phase}`} aria-label="导入路径与扫描范围">
      <div className="import-path-step__bench">
        <PathPicker label="素材来源 · 只读" path={sourceRoot} onChoose={() => void chooseSource()} />
        <span className="import-path-step__transfer" aria-hidden="true">→</span>
        <PathPicker label="拍摄批次目录 · 电脑" path={destinationRoot} onChoose={() => void chooseDestination()} />
      </div>
      {choiceError ? <Notice tone="danger">{choiceError}</Notice> : null}

      <div className="import-path-step__controls">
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
        <p>只扫描真实普通文件；符号链接与设备文件始终跳过。</p>
        {phase === 'scanning' ? (
          <Button tone="quiet" onClick={onCancel}>
            <Square size={15} />取消扫描
          </Button>
        ) : (
          <Button
            tone={phase === 'selection' ? 'quiet' : 'primary'}
            disabled={!sourceRoot || !destinationRoot}
            onClick={onScan}
          >
            {phase === 'selection' ? <RefreshCw size={16} /> : <ScanSearch size={16} />}
            {scanLabel}
          </Button>
        )}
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
