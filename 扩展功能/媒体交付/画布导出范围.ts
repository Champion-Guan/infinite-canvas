import type { CanvasNodeData } from "@/types/canvas";
import type { CanvasProject } from "@/stores/canvas/use-canvas-store";

export type CanvasExportScope = { includeOriginals?: boolean; includeTrash?: boolean };

const exportPreferenceKeys = {
    includeOriginals: "guan:canvas-export-originals:v1",
    includeTrash: "guan:canvas-export-trash:v1",
};

export function readCanvasExportPreferences(): Required<CanvasExportScope> {
    return {
        includeOriginals: globalThis.localStorage?.getItem(exportPreferenceKeys.includeOriginals) === "true",
        includeTrash: globalThis.localStorage?.getItem(exportPreferenceKeys.includeTrash) === "true",
    };
}

export function setCanvasExportPreference(key: keyof CanvasExportScope, enabled: boolean) {
    globalThis.localStorage.setItem(exportPreferenceKeys[key], String(enabled));
}

function withoutBackup<T extends { originalStorageKey?: string; storageKey?: string; deliveryStorageKey?: string }>(media: T): T {
    const delivered = media.deliveryStorageKey || media.storageKey;
    if (!delivered || !media.originalStorageKey || media.originalStorageKey === delivered) return media;
    const { originalStorageKey: _original, ...rest } = media;
    return rest as T;
}

function scopeNode(node: CanvasNodeData): CanvasNodeData {
    const metadata = node.metadata;
    if (!metadata) return node;
    const generated = Boolean(metadata.gatewayGenerationReceipts?.length || metadata.requestedSize || metadata.upstreamSize || metadata.deliveryNote);
    if (!generated) return node;
    const scoped = withoutBackup(metadata);
    return { ...node, metadata: { ...scoped, images: metadata.images?.map(withoutBackup) } };
}

export function scopeCanvasExport(project: CanvasProject, { includeOriginals = false, includeTrash = false }: CanvasExportScope = {}): CanvasProject {
    const nodes = includeOriginals ? project.nodes : project.nodes.map(scopeNode);
    const deletedNodeBatches = includeTrash ? project.deletedNodeBatches?.map(batch => includeOriginals ? batch : {
        ...batch, nodes: batch.nodes.map(scopeNode), relatedNodes: batch.relatedNodes?.map(scopeNode),
    }) : [];
    return { ...project, nodes, deletedNodeBatches };
}
