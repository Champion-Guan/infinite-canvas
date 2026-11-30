import { nanoid } from "nanoid";
import type { CanvasExportFile } from "@/types/canvas-export";
import { remapCanvasMedia } from "./便携媒体引用";
import { portableTaskSnapshot } from "./导入任务快照";
import type { CanvasZipIndex, PreparedCanvasMedia } from "./画布导入包读取";

// Validate the entire package before writing files. Imported media always gets new keys.
export function prepareCanvasExport(data: unknown, zip: CanvasZipIndex, missingMedia: ReadonlyMap<string, string> = new Map()) {
    const document = data as Partial<CanvasExportFile> | null;
    if (!document || document.app !== "infinite-canvas" || document.version !== 3 || !Array.isArray(document.projects) || !document.projects.length) throw new Error("请选择有效的画布 ZIP 文件");
    const media: PreparedCanvasMedia[] = [];
    const projects = document.projects.map((item) => {
        const project = item?.project;
        if (!project || typeof project.title !== "string" || !Array.isArray(project.nodes) || !Array.isArray(project.connections) || !Array.isArray(item.files)) throw new Error("画布 ZIP 格式不完整");
        if (project.viewport && (![project.viewport.x, project.viewport.y, project.viewport.k].every(Number.isFinite) || project.viewport.k <= 0)) throw new Error("画布视区格式无效");
        const dates: Record<string, string> = {};
        for (const field of ["createdAt", "updatedAt"] as const) {
            const value: unknown = project[field];
            if (value === undefined || value === null) continue;
            if (typeof value !== "string" && typeof value !== "number" || !Number.isFinite(new Date(value).getTime())) throw new Error("画布时间格式无效");
            dates[field] = new Date(value).toISOString();
        }
        const ids = new Set<string>();
        for (const node of project.nodes) {
            if (!node || typeof node.id !== "string" || ids.has(node.id) || typeof node.type !== "string" || !node.position || ![node.position.x, node.position.y, node.width, node.height].every(Number.isFinite) || node.width <= 0 || node.height <= 0) throw new Error("画布包含无效或重复卡片");
            ids.add(node.id);
        }
        if (project.connections.some((line) => !line || !ids.has(line.fromNodeId) || !ids.has(line.toNodeId))) throw new Error("连线引用了不存在的卡片");
        const keys = new Map<string, string>();
        const files = item.files.map((file) => {
            if (!file || typeof file.storageKey !== "string" || !/^(image|video|audio|file):/.test(file.storageKey) || keys.has(file.storageKey) || typeof file.path !== "string" || typeof file.mimeType !== "string") throw new Error("画布媒体清单无效");
            const entry = zip.get(file.path);
            if (!entry || entry.size !== file.bytes) throw new Error(`画布媒体缺失或大小不匹配：${file.path}`);
            const storageKey = `${file.storageKey.split(":")[0]}:${nanoid()}`;
            keys.set(file.storageKey, storageKey);
            media.push({ key: storageKey, entry, mimeType: file.mimeType });
            return { ...file, storageKey };
        });
        return { project: { ...portableTaskSnapshot(remapCanvasMedia(project, keys, missingMedia)), ...dates }, files };
    });
    return { projects, media };
}
