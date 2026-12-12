import { ArrowLeft, ArrowRight, Folder, FolderPlus, FolderTree, Plus, Settings2, Trash2 } from 'lucide-react';
import { useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import type { ClassificationPurpose, ClassificationPurposeConfig, ClassificationRule, ExtensionCount, TimeLapseGroup } from '../../../shared/contracts';
import { suggestClassificationRules, validateClassificationFolder } from '../../../shared/classification-rules';
import { DirectorySketch, type Destination } from './DirectorySketch';
import { Button, IconButton } from '../Ui';

export interface ScopeSummary {
  categories: { purpose: ClassificationPurpose; count: number; extensions: ExtensionCount[] }[];
  groups: Map<string, number>;
}

interface Props {
  root: string;
  summary: ScopeSummary;
  config: ClassificationPurposeConfig;
  groups: TimeLapseGroup[];
  rules: ClassificationRule[];
  defaults: ClassificationRule[];
  setRules: Dispatch<SetStateAction<ClassificationRule[]>>;
  keepEmpty: boolean;
  onKeepEmpty: (value: boolean) => void;
  onBack: () => void;
  onCheck: () => void;
}

export function RulesStage({ root, summary, config, groups, rules, defaults, setRules, keepEmpty, onKeepEmpty, onBack, onCheck }: Props) {
  const [notice, setNotice] = useState('');
  const nextInput = useRef<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const addButton = useRef<HTMLDivElement>(null);
  const ordinary = summary.categories.find(item => item.purpose === 'ordinary')!;
  const available = ordinary.extensions.filter(item => item.extension !== '（无后缀）');
  const counts = new Map(available.map(item => [item.extension, item.count]));
  const claimed = new Set(rules.flatMap(rule => rule.extensions));
  const unassigned = available.filter(item => !claimed.has(item.extension));
  const proposals = suggestClassificationRules(unassigned, defaults);
  const countFiles = (rule: ClassificationRule) => rule.extensions.reduce((sum, extension) => sum + (counts.get(extension) ?? 0), 0);
  const destinations: Destination[] = rules.flatMap(rule => {
    const count = countFiles(rule);
    return count && !validateClassificationFolder(rule.folderName)
      ? [{ path: rule.folderName, ruleId: rule.id, count, detail: rule.extensions.join(' · '), kind: 'ordinary' as const }] : [];
  });
  for (const group of groups) {
    const count = summary.groups.get(group.id) ?? 0;
    if (count > 0) destinations.push({
      path: config.timeLapseTarget + '/' + group.name,
      count, kind: 'timelapse', detail: ['延时摄影', group.splitFormats ? '分 JPG / RAW' : '同组存放', group.sequenceNaming ? '连续编号' : '原文件名'].join(' · '),
    });
  }
  const proxy = summary.categories.find(item => item.purpose === 'proxy')?.count ?? 0;
  if (proxy) destinations.push({ path: config.proxyTarget, count: proxy, kind: 'proxy', detail: '代理视频' });

  function add(extension?: string) {
    const id = crypto.randomUUID();
    nextInput.current = id;
    setNotice('');
    setRules(current => [...current, { id, folderName: '', extensions: extension ? [extension] : [] }]);
  }
  function focusRule(id: string) {
    const card = Array.from(list.current?.querySelectorAll<HTMLElement>('[data-rule-id]') ?? [])
      .find(row => row.dataset.ruleId === id);
    card?.querySelector<HTMLInputElement>('.rule-card__folder input')?.focus({ preventScroll: true });
    card?.scrollIntoView?.({ block: 'nearest' });
  }
  useLayoutEffect(() => {
    if (!nextInput.current) return;
    focusRule(nextInput.current);
    nextInput.current = null;
  }, [rules]);
  function useSuggestions() {
    if (!proposals.length) {
      setNotice('当前素材没有匹配的默认规则，请添加规则或在设置中配置对应后缀。');
      return;
    }
    const additions = proposals.map(rule => ({ ...rule, id: crypto.randomUUID() }));
    setRules(current => [...current, ...additions]);
    setNotice('已按设置中的默认规则补充未分配的后缀，可继续修改本次规则。');
  }
  function update(next: ClassificationRule) {
    setNotice('');
    setRules(current => current.map(rule => rule.id === next.id ? next : rule));
  }
  return <div className="classification-stage classification-rules-stage">
    <div className="rules-layout">
      <section className="rule-composer">
        <header className="rule-composer__header">
          <div><h2>普通素材去向</h2><small>{ordinary.count} 个主体 · {available.length} 种可分配后缀</small></div>
          <div ref={addButton}>
            {(!rules.length || proposals.length > 0) && <Button tone={rules.length ? 'secondary' : 'primary'} onClick={useSuggestions}>
              <Settings2 size={16} />{rules.length ? '补充未分配的默认规则' : '生成可编辑的建议'}
            </Button>}
            <Button onClick={() => add()}><Plus size={16} />添加规则</Button>
          </div>
        </header>
        <div ref={list} className="classification-rules-scroll">
          <div className="classification-rule-scope">
            <p>每种格式指定一个目标。用 / 分隔子目录。</p>
            {notice && <p role="status">{notice}</p>}
            <div className="unassigned-extensions">
              {unassigned.length ? <>
                <span>未分配的后缀将保持原位</span>
                {unassigned.map(item => <button type="button" key={item.extension}
                  aria-label={`为 ${item.extension} 添加规则`} title="建立规则并输入目标目录" onClick={() => add(item.extension)}>
                  {item.extension} × {item.count}<Plus size={13} />
                </button>)}
              </> : available.length ? '本次可选的普通素材后缀已全部分配。' : '没有可分配的普通素材后缀，可直接检查移动计划。'}
            </div>
          </div>
          {rules.length ? <div className="rule-list" role="group" aria-label="普通素材归类规则">
            <div className="rule-columns"><span>接收文件的目录</span><span>分配后缀</span><span>主体数</span></div>
            {rules.map((rule, i) => {
              const error = validateClassificationFolder(rule.folderName);
              return <article className="rule-card" key={rule.id} data-rule-id={rule.id}>
                <div className="rule-card__folder">
                  <label>
                    <Folder size={16} />
                    <input value={rule.folderName} aria-label={`第 ${i + 1} 条规则目标目录`} aria-invalid={Boolean(error)}
                      onChange={event => update({ ...rule, folderName: event.target.value })} placeholder="例如 Photo/JPG" />
                  </label>
                  {error && <small>{error}</small>}
                </div>
                <div className="rule-card__extensions">
                  {available.map(item => {
                    const chosen = rule.extensions.includes(item.extension);
                    const disabled = !chosen && claimed.has(item.extension);
                    return <label key={item.extension} className={chosen ? 'is-selected' : disabled ? 'is-disabled' : ''}
                      title={disabled ? '该后缀已经由其他规则使用' : undefined}>
                      <input type="checkbox" checked={chosen} disabled={disabled} onChange={() => update({
                        ...rule, extensions: chosen ? rule.extensions.filter(value => value !== item.extension) : [...rule.extensions, item.extension],
                      })} />
                      <strong>{item.extension}</strong><small>{item.count}</small>
                    </label>;
                  })}
                  {!rule.extensions.length && <small>请勾选文件后缀</small>}
                </div>
                <span className="rule-amount">{countFiles(rule)}</span>
                <IconButton label="删除这条规则" title={`移除第 ${i + 1} 条规则`} onClick={() => {
                  nextInput.current = (rules[i + 1] ?? rules[i - 1])?.id ?? null;
                  if (!nextInput.current) addButton.current?.querySelector<HTMLButtonElement>('button:last-child')?.focus();
                  setNotice('');
                  setRules(current => current.filter(item => item.id !== rule.id));
                }}><Trash2 size={16} /></IconButton>
              </article>;
            })}
          </div> : <div className="proposals">
            <h3><FolderPlus size={16} />{proposals.length ? '可用的默认规则' : '还没有归类规则'}</h3>
            {proposals.map(rule => <div key={rule.id} className="proposal">
              <strong>{rule.extensions.join(' / ')}</strong><ArrowRight size={16} /><code>{rule.folderName}</code>
              <small>{countFiles(rule)} 个文件</small>
            </div>)}
            <p>{proposals.length ? '点击“生成可编辑的建议”后，将这些规则加入本次草稿。' : '可添加规则，也可以只归类延时组和代理素材。'}</p>
          </div>}
        </div>
      </section>
      <aside className="rule-preview" aria-label="目标目录预览" tabIndex={0}>
        <header><FolderTree size={17} /><h3>目录预览</h3><small>主体数</small></header>
        <DirectorySketch root={root} destinations={destinations} onEdit={focusRule} />
        <p>规则只处理普通素材。延时组归入 <code>{config.timeLapseTarget}</code>，代理归入 <code>{config.proxyTarget}</code>。</p>
        <p>点击目标可定位规则。下一步核对文件、附属关系和冲突。</p>
        <label className="classification-cleanup-option">
          <input type="checkbox" checked={keepEmpty} onChange={event => onKeepEmpty(event.target.checked)} />
          <span><strong>归类后保留空的来源文件夹</strong><small>取消后，仅清理本次勾选且已为空的来源目录。撤销会恢复目录结构。</small></span>
        </label>
      </aside>
    </div>
    <div className="stage-actions stage-actions--split">
      <Button tone="quiet" onClick={onBack}><ArrowLeft size={17} />返回选择目录</Button>
      <div className="stage-actions__scope">
        <span>{keepEmpty ? '保留空来源目录' : '仅清理已勾选的空来源目录'}</span>
        <strong>{rules.length} 条规则 · {unassigned.length} 种未分配后缀</strong>
      </div>
      <Button tone="primary" onClick={onCheck}>检查移动计划<ArrowRight size={17} /></Button>
    </div>
  </div>;
}
