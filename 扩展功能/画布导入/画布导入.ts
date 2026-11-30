import { readCanvasImportPackage } from "./画布导入包读取";
import { deleteStoredMedia } from "@/services/file-storage";
import { deleteStoredImages } from "@/services/image-storage";
import { prepareCanvasExport } from "./画布导入数据";
import { settleActivityGroup } from "../安全与批量/settle-activity-group";
import { publishImportProgress } from "./产品导入进度";
import { storeCanvasImportMedia } from "./导入媒体调度";

/** Read a canvas ZIP and restore its referenced media without mutating the canvas store. */
export async function readCanvasExport(file: File) {
    const report = (phase: string, completed: number, total: number, percent: number) =>
        publishImportProgress({ name: file.name || "产品包", phase, completed, total, percent, status: "running" });
    report("正在读取并解压产品包…", 0, 0, 5);
    const { data, zip } = await readCanvasImportPackage(file);
    const { projects, media } = prepareCanvasExport(data, zip);
    report("正在保存图片与媒体…", 0, media.length, 15);
    try {
        await storeCanvasImportMedia(media, completed =>
            report("正在保存图片与媒体…", completed, media.length, 15 + Math.floor(completed / media.length * 70)));
    } catch (error) {
        await settleActivityGroup([
            deleteStoredImages(media.filter(({ key }) => key.startsWith("image:")).map(({ key }) => key)),
            deleteStoredMedia(media.filter(({ key }) => !key.startsWith("image:")).map(({ key }) => key)),
        ]);
        throw error;
    }
    return projects;
}
