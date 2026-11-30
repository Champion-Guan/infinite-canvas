import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { transformWithEsbuild } from "../.运行/3100源/画布副本/web/node_modules/vite/dist/node/index.js";
import { variantModules } from "./产品变体生成夹具.mjs";

async function loadImageStorage(createImageThumbnail) {
    const file = ".运行/3100源/画布副本/web/src/services/image-storage.ts";
    const { code } = await transformWithEsbuild(readFileSync(file, "utf8"), file, { loader: "ts", format: "cjs", target: "es2022", tsconfigRaw: "{}" });
    const stores = new Map();
    const reads = new Map();
    const urls = new Map();
    const pendingUrls = new Map();
    const createdUrls = [];
    let urlNumber = 0;
    const urlApi = {
        createObjectURL(blob) { const url = `blob:test-${++urlNumber}`; createdUrls.push({ url, blob }); return url; },
        revokeObjectURL() {},
    };
    const localforage = {
        createInstance({ storeName }) {
            if (!stores.has(storeName)) stores.set(storeName, new Map());
            const values = stores.get(storeName);
            return {
                async getItem(key) {
                    reads.set(`${storeName}:${key}`, (reads.get(`${storeName}:${key}`) || 0) + 1);
                    return values.get(key) ?? null;
                },
                async setItem(key, value) { values.set(key, value); return value; },
                async removeItem(key) { values.delete(key); },
                async iterate(iterator) { values.forEach((value, key) => iterator(value, key)); },
            };
        },
    };
    const mediaCache = {
        resolve: async (key, read, fallback) => {
            if (urls.has(key)) return urls.get(key);
            if (!pendingUrls.has(key)) {
                pendingUrls.set(key, Promise.resolve().then(read).then(blob => {
                    if (!blob) return fallback;
                    const url = urlApi.createObjectURL(blob);
                    urls.set(key, url);
                    return url;
                }).finally(() => pendingUrls.delete(key)));
            }
            return pendingUrls.get(key);
        },
        set(key, url) { urls.set(key, url); },
        get(key) { return urls.get(key); },
        delete(key) { urls.delete(key); },
    };
    class Reader {
        readAsDataURL(blob) {
            this.result = `data:${blob.type};base64,decoded`;
            queueMicrotask(() => this.onload?.());
        }
    }
    const cacheFile = "扩展功能/媒体交付/缩略图缓存.ts";
    const cacheModule = { exports: {} };
    const cacheCode = await transformWithEsbuild(readFileSync(cacheFile, "utf8"), cacheFile, { loader: "ts", format: "cjs", target: "es2022", tsconfigRaw: "{}" });
    new Function("module", "exports", "FileReader", cacheCode.code)(cacheModule, cacheModule.exports, Reader);
    const dependencies = {
        "@/扩展功能/媒体交付/生成原图偏好": variantModules().load("媒体交付/生成原图偏好.ts"),
        "@/扩展功能/媒体交付/缩略图后台生成": {
            createImageThumbnailInBackground: (_blob, fallback) => fallback(), imagePreviewParallelism: () => 3,
        },
        "@/扩展功能/媒体交付/缩略图读取队列": variantModules().load("媒体交付/缩略图读取队列.ts"),
        "@/扩展功能/素材/上传资产规则": { captureUserUpload: () => null },
        "@/扩展功能/媒体交付/媒体地址缓存": { createMediaUrlCache: () => mediaCache },
        "@/扩展功能/媒体交付/缩略图缓存": cacheModule.exports,
        "@/扩展功能/网络代理/本地转发请求": { 本地转发请求: async () => ({ ok: true, blob: async () => new Blob(["read-by-key"], { type: "image/png" }) }) },
        "@/扩展功能/本机存储/上游浏览器存储桥": { sqliteForage: localforage },
        nanoid: { nanoid: () => "test" },
        "@/扩展功能/画布迁移扩展/内嵌图片解码.mjs": { decodeInlineImage: value => value },
        "@/扩展功能/安全与批量/persistence-checkpoint": { createPersistenceCheckpoint: () => ({ run: (_key, callback) => callback() }) },
        "@/扩展功能/安全与批量/settle-activity-group": { settleActivityGroup: async tasks => Promise.all(tasks) },
        "@/i18n": { default: { t: key => key } },
        "@/扩展功能/媒体交付/生成图片尺寸交付.mjs": { parseDeliverySize: () => undefined, prepareGeneratedDelivery: async (blob, metadata) => ({ blob, metadata }) },
        "@/扩展功能/媒体交付/图片上传预检.mjs": { preflightImageUpload: async () => ({ width: 1, height: 1 }) },
        "@/扩展功能/媒体交付/HEIC上传兼容.mjs": { prepareCompatibleImage: async blob => ({ original: blob, delivery: blob }) },
        "@/扩展功能/媒体交付/上传前存储检查.mjs": { assertUploadStorageReady: () => {} },
        "@/stores/use-config-store": { withLocalProxy: value => value },
        "@/lib/image-thumbnail": { createImageThumbnail },
    };
    const module = { exports: {} };
    new Function("require", "module", "exports", "URL", "FileReader", "window", code)((id) => {
        assert.ok(Object.hasOwn(dependencies, id), id);
        return dependencies[id];
    }, module, module.exports, urlApi, Reader, { setTimeout, clearTimeout });
    return { image: module.exports, stores, reads, createdUrls };
}

test("同一图片并发恢复共用一次解码，优先返回缓存缩略图", async () => {
    let decodes = 0;
    const fixture = await loadImageStorage(async () => {
        decodes++;
        await Promise.resolve();
        return new Blob(["preview"], { type: "image/webp" });
    });
    fixture.stores.get("image_files").set("image:shared", new Blob(["original"], { type: "image/png" }));

    const sources = await Promise.all(Array.from({ length: 40 }, () => fixture.image.resolveCanvasImageSource("image:shared")));

    assert.equal(decodes, 1);
    assert.equal(fixture.reads.get("image_files:image:shared"), 1);
    assert.equal(fixture.stores.get("image_previews").get("image:shared").version, 2);
    assert.equal(fixture.createdUrls.length, 0);
    assert.match(sources[0], /^data:image\/webp/);
    assert.equal(new Set(sources).size, 1);
});

test("已有缩略图的40次并发恢复只读取一次、创建一个预览地址", async () => {
    const fixture = await loadImageStorage(async () => { throw Error("不应重新解码"); });
    fixture.stores.get("image_previews").set("image:stored", { version: 2, blob: new Blob(["preview"], { type: "image/webp" }) });
    const sources = await Promise.all(Array.from({ length: 40 }, () => fixture.image.resolveCanvasImageSource("image:stored")));
    assert.equal(fixture.reads.get("image_previews:image:stored"), 1);
    assert.equal(new Set(sources).size, 1);
    assert.equal(fixture.createdUrls.length, 0);
    for (let index = 0; index < 30; index++) assert.equal(await fixture.image.ensureImagePreview("image:stored"), sources[0]);
    assert.equal(fixture.reads.get("image_previews:image:stored"), 1);
});

test("缩略图完成只通知对应图片，其他卡片不被逐张刷新", async () => {
    const fixture = await loadImageStorage(async () => undefined);
    fixture.stores.get("image_previews").set("image:a", { version: 2, blob: new Blob(["a"], { type: "image/webp" }) });
    let first = 0, second = 0, all = 0;
    const off = [
        fixture.image.subscribeImagePreviews(() => first++, "image:a"),
        fixture.image.subscribeImagePreviews(() => second++, "image:b"),
        fixture.image.subscribeImagePreviews(() => all++),
    ];
    await fixture.image.ensureImagePreview("image:a");
    assert.deepEqual([first, second, all], [1, 0, 1]);
    assert.equal(fixture.image.getImagePreviewRevision("image:b"), 0);
    off.forEach(stop => stop());
});

test("192总览预览与768清晰预览独立缓存，不重复生成、不读取原图、不覆盖清晰预览", async () => {
    let smallDecodes = 0;
    const fixture = await loadImageStorage(async (_blob, edge) => {
        assert.equal(edge, 192); smallDecodes++; return new Blob(["small"], { type: "image/webp" });
    });
    fixture.stores.get("image_previews").set("image:overview", { version: 2, blob: new Blob(["large"], { type: "image/webp" }) });
    const large = await fixture.image.resolveCanvasImageSource("image:overview");
    const small = await Promise.all(Array.from({ length: 40 }, () => fixture.image.resolveCanvasImageSource("image:overview", 192)));
    assert.equal(smallDecodes, 1); assert.ok(small.every(value => value === small[0]));
    assert.equal(fixture.image.previewUrlFor("image:overview"), large);
    assert.equal(fixture.image.previewUrlFor("image:overview", 192), small[0]);
    assert.equal(fixture.reads.get("image_files:image:overview"), undefined);
    await fixture.image.resolveCanvasImageSource("image:overview", 192);
    assert.equal(smallDecodes, 1);
});

test("原图无需768预览时，总览仍按192生成，不提前创建完整原图对象地址", async () => {
    const fixture = await loadImageStorage(async (_blob, edge) => edge === 192
        ? new Blob(["overview"], { type: "image/webp" }) : undefined);
    fixture.stores.get("image_files").set("image:medium", new Blob(["600px-original"], { type: "image/png" }));
    const source = await fixture.image.resolveCanvasImageSource("image:medium", 192);
    assert.match(source, /^data:image\/webp/);
    assert.equal(fixture.createdUrls.length, 0);
    assert.ok(fixture.stores.get("image_files").has("image:medium"));
});

test("删除图片时，尚未完成的缩略图解码不复活缓存或重写预览记录", async () => {
    let finish;
    const fixture = await loadImageStorage(() => new Promise(resolve => { finish = resolve; }));
    fixture.stores.get("image_files").set("image:deleted", new Blob(["original"]));
    const pending = fixture.image.ensureImagePreview("image:deleted");
    await new Promise(resolve => setImmediate(resolve));
    await fixture.image.deleteStoredImages(["image:deleted"]);
    finish(new Blob(["late-preview"], { type: "image/webp" }));
    assert.equal(await pending, undefined);
    assert.equal(fixture.image.previewUrlFor("image:deleted"), undefined);
    assert.equal(fixture.stores.get("image_previews").has("image:deleted"), false);
});
test("无需缩略图时回退原图URL，并复用同一个原图对象URL", async () => {
    let decodes = 0;
    const fixture = await loadImageStorage(async () => { decodes++; return undefined; });
    fixture.stores.get("image_files").set("image:small", new Blob(["small"], { type: "image/png" }));

    const sources = await Promise.all(Array.from({ length: 20 }, () => fixture.image.resolveCanvasImageSource("image:small")));

    assert.equal(decodes, 1);
    assert.equal(fixture.reads.get("image_files:image:small"), 2);
    assert.equal(fixture.createdUrls.length, 1);
    assert.equal(new Set(sources).size, 1);
});

test("生成请求的持久化图片主键优先于已失效的旧内嵌地址", async () => {
    const fixture = await loadImageStorage(async () => undefined);
    fixture.stores.get("image_files").set("image:original", new Blob(["original"], { type: "image/png" }));

    const result = await fixture.image.imageToDataUrl({ storageKey: "image:original", dataUrl: "[image omitted]" });

    assert.equal(result, "data:image/png;base64,decoded");
    assert.equal(fixture.reads.get("image_files:image:original"), 1);
    assert.equal(fixture.createdUrls.length, 1);
});
