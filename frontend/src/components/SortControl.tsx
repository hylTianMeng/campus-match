import { Combobox } from './Combobox';

const labels = {
  latest: '最新发布',
  deadline: '即将截止',
  relevance: '相关度',
  activity: '最近发布招募',
  heat: '近 7 天热度',
};

type SortKey = keyof typeof labels;

export function SortControl<T extends SortKey>({ label, value, options, onChange }: {
  label: string;
  value: T;
  options: T[];
  onChange: (value: T) => void;
}) {
  return (
    <div className="sort-control">
      <Combobox
        label={label}
        value={value}
        options={options}
        formatOption={option => labels[option as SortKey]}
        onChange={option => onChange(option as T)}
      />
    </div>
  );
}
