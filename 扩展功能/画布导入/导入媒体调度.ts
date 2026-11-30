import { sqliteForage } from "../本机存储/上游浏览器存储桥";
import type { PreparedCanvasMedia } from "./画布导入包读取";

const imageStore = sqliteForage.createInstance({ name: "infinite-canvas", storeName: "image_files" });
const mediaStore = sqliteForage.createInstance({ name: "infinite-canvas", storeName: "media_files" });
const mib = 1024 ** 2;

export function canvasImportCapacity(device: { hardwareConcurrency?: number; deviceMemory?: number } = {}) {
    const cores = device.hardwareConcurrency || 4;
    const memory = device.deviceMemory || 4;
    // The local storage client can run at most six requests at once.
    return {
        slots: Math.max(2, Math.min(6, cores - 1, Math.floor(memory * 2))),
        bytes: Math.max(16, Math.min(128, memory * 16)) * mib,
    };
}

export async function storeCanvasImportMedia(
    media: readonly PreparedCanvasMedia[],
    onProgress?: (completed: number) => void,
    capacity = canvasImportCapacity(globalThis.navigator),
) {
    let next = 0;
    let completed = 0;
    let activeBytes = 0;
    let failure: { reason: unknown } | undefined;
    const active = new Set<Promise<void>>();

    while (next < media.length || active.size) {
        while (!failure && next < media.length && active.size < capacity.slots) {
            const { key, entry, mimeType } = media[next];
            if (active.size && activeBytes + entry.size > capacity.bytes) break;
            next++;
            activeBytes += entry.size;
            const task = (async () => {
                const blob = await entry.readBlob(mimeType);
                // Imported keys are new. Visible nodes will build previews on demand.
                const store = key.startsWith("image:") ? imageStore : mediaStore;
                await store.setItem(key, blob);
                onProgress?.(++completed);
            })().catch(reason => {
                failure ??= { reason };
            }).finally(() => {
                activeBytes -= entry.size;
                active.delete(task);
            });
            active.add(task);
        }
        if (!active.size) break;
        await Promise.race(active);
    }
    if (failure) throw failure.reason;
}
