import { Switch } from "antd";
import { useState } from "react";
import { keepGeneratedOriginal, setKeepGeneratedOriginal } from "./生成原图偏好";
import { readCanvasExportPreferences, setCanvasExportPreference, type CanvasExportScope } from "./画布导出范围";

const exportOptions = [
    { key: "includeOriginals", label: "包含生成原图" },
    { key: "includeTrash", label: "包含回收站" },
] as const;

function PreferenceSwitchRow({ label, checked, onChange }: {
    label: string;
    checked: boolean;
    onChange: (checked: boolean) => void;
}) {
    return <div className="flex items-center justify-between gap-3">
        <span className="text-sm">{label}</span>
        <Switch aria-label={label} checked={checked} onChange={onChange} />
    </div>;
}

export function CanvasExportPreferences() {
    const [options, setOptions] = useState(readCanvasExportPreferences);

    function changeOption(key: keyof CanvasExportScope, enabled: boolean) {
        setCanvasExportPreference(key, enabled);
        setOptions(current => ({ ...current, [key]: enabled }));
    }

    return <section className="mb-4" aria-label="导出偏好">
        <div className="mb-2 text-sm font-semibold">导出偏好</div>
        <div className="grid gap-3">
            {exportOptions.map(({ key, label }) => (
                <PreferenceSwitchRow key={key} label={label} checked={options[key]} onChange={checked => changeOption(key, checked)} />
            ))}
        </div>
    </section>;
}

export function GeneratedOriginalSettings() {
    const [keep, setKeep] = useState(keepGeneratedOriginal);
    return <PreferenceSwitchRow label="保留生成原图" checked={keep} onChange={value => {
        setKeepGeneratedOriginal(value);
        setKeep(value);
    }} />;
}
