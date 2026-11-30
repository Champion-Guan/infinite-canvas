import { BlobReader, BlobWriter, ZipReader } from "@zip.js/zip.js";

export type CanvasZipEntry = { size: number; readBlob: (mimeType?: string) => Promise<Blob> };
export type CanvasZipIndex = ReadonlyMap<string, CanvasZipEntry>;

export async function readCanvasZipIndex(file: Blob) {
    const reader = new ZipReader(new BlobReader(file));
    const entries = new Map<string, CanvasZipEntry>();
    // Index the archive first. Media bytes are only materialized when a writer needs them.
    for await (const entry of reader.getEntriesGenerator()) {
        if (entry.directory) continue;
        if (entries.has(entry.filename)) throw new Error("ZIP 中包含重复文件");
        entries.set(entry.filename, {
            size: entry.uncompressedSize,
            async readBlob(mimeType) {
                try {
                    return await entry.getData(new BlobWriter(mimeType), { checkSignature: true, useWebWorkers: false });
                } catch (cause) {
                    throw new Error(`无法读取 ZIP 中的文件：${entry.filename}`, { cause });
                }
            },
        });
    }
    return entries;
}

export async function readCanvasImportPackage(file: File, readIndex: (file: Blob) => Promise<CanvasZipIndex> = readCanvasZipIndex) {
    const zip = await readIndex(file).catch((cause: unknown) => {
        throw new Error("无法打开这个 ZIP 文件。文件可能已损坏或未下载完整，请重新下载或重新导出后再试。", { cause });
    });
    const manifest = zip.get("projects.json");
    if (!manifest) throw new Error("这个压缩包没有画布数据。请选择工作台导出的 ZIP 文件。");

    try {
        const data: unknown = JSON.parse(await (await manifest.readBlob()).text());
        return { data, zip };
    } catch (cause) {
        throw new Error("压缩包里的画布数据无法读取，请在原工作台重新导出后再试。", { cause });
    }
}

export type PreparedCanvasMedia = { key: string; entry: CanvasZipEntry; mimeType: string };
