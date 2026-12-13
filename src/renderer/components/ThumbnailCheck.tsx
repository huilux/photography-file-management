import { Check } from 'lucide-react';

/** The checkbox keeps focus and Shift gestures separate from opening a photo. */
export function ThumbnailCheck({
  className, name, checked, disabled, title, tabIndex, onChange,
}: {
  className: string;
  name: string;
  checked: boolean;
  disabled?: boolean;
  title: string;
  tabIndex?: number;
  onChange: (checked: boolean, shift: boolean) => void;
}) {
  return <label className={`thumbnail-check ${className}`} title={title} onDoubleClick={event => event.stopPropagation()}>
    <input type="checkbox" aria-label={`选择文件 ${name}`} tabIndex={tabIndex} checked={checked} disabled={disabled}
      onClick={event => event.stopPropagation()}
      onChange={event => onChange(event.target.checked, event.nativeEvent instanceof MouseEvent && event.nativeEvent.shiftKey)} />
    <span aria-hidden="true">{checked && <Check size={15} strokeWidth={2.8} />}</span>
  </label>;
}
