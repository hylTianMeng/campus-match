import { Combobox } from './Combobox';

export function AdminFilter({ label, value, options, onChange }: {
  label: string;
  value: string;
  options: [string, string][];
  onChange: (value: string) => void;
}) {
  // Combobox reserves an empty value for its placeholder; use option indices instead.
  return <div className="admin-filter">
    <Combobox label={label} value={String(options.findIndex(([key]) => key === value))}
      options={options.map((_, index) => String(index))}
      formatOption={index => options[Number(index)]?.[1] ?? ''}
      onChange={index => onChange(options[Number(index)][0])} />
  </div>;
}
