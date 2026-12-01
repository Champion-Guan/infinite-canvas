import { generatedImageName } from '../媒体交付/生成图片命名.js';

// Snapshot individual successful files, including successful slots in partial batches.
export function historyDownloadFiles(nodes) {
    return nodes.flatMap(node => {
        const metadata = node.metadata || {};
        if (metadata.images?.length) {
            return metadata.images.flatMap(image => image.status === 'success' && (image.content || image.storageKey)
                ? [{ id: JSON.stringify([node.id, image.id]), imageId: image.id, node, content: image.content || '', storageKey: image.storageKey, name: generatedImageName(node, image.id) }]
                : []);
        }
        return metadata.status === 'success' && (metadata.content || metadata.storageKey)
            ? [{ id: JSON.stringify([node.id]), node, content: metadata.content || '', storageKey: metadata.storageKey, name: node.title || '生成文件' }]
            : [];
    });
}
