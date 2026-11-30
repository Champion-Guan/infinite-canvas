import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { openAsBlob } from 'node:fs';
import { variantModules } from './产品变体生成夹具.mjs';

const require = createRequire(new URL('../.运行/3100源/画布副本/web/package.json', import.meta.url));
const zipLibrary = require('@zip.js/zip.js');
const entry = text => ({ size: Buffer.byteLength(text), readBlob: async mimeType => new Blob([text], { type: mimeType }) });
const storage = setItem => ({ sqliteForage: { createInstance: () => ({ setItem }) } });

test('导入包读取错误区分坏压缩包、缺少画布和无法读取画布数据', async () => {
    const unzipError = new Error('invalid zip data');
    const file = new File(['zip'], '客户包.zip');
    for (const [readZip, message, cause] of [
        [async () => { throw unzipError; }, /文件可能已损坏或未下载完整/, unzipError],
        [async () => new Map(), /请选择工作台导出的 ZIP 文件/],
        [async () => new Map([['projects.json', entry('{')]]), /画布数据无法读取/, SyntaxError],
    ]) {
        const { readCanvasImportPackage } = variantModules({ '@zip.js/zip.js': zipLibrary }).load('画布导入/画布导入包读取.ts');
        await assert.rejects(readCanvasImportPackage(file, readZip), error => {
            assert.match(error.message, message);
            if (cause === SyntaxError) assert.ok(error.cause instanceof SyntaxError);
            else assert.equal(error.cause, cause);
            return true;
        });
    }
});

test('逐项读取储存和压缩条目，验证 CRC，不整包读取', async () => {
    const { zipSync, strToU8 } = require('fflate');
    const { readCanvasZipIndex } = variantModules({ '@zip.js/zip.js': zipLibrary }).load('画布导入/画布导入包读取.ts');
    const contents = strToU8('stored media');
    const bytes = zipSync({ '原图.png': [contents, { level: 0 }], 'projects.json': [strToU8('{"nodes":[]}'), { level: 6 }] });
    const index = await readCanvasZipIndex(new Blob([bytes]));
    assert.equal(await (await index.get('projects.json').readBlob()).text(), '{"nodes":[]}');
    assert.equal(await (await index.get('原图.png').readBlob('image/png')).text(), 'stored media');
    const localHeader = new DataView(bytes.buffer, bytes.byteOffset);
    bytes[30 + localHeader.getUint16(26, true) + localHeader.getUint16(28, true)] ^= 1;
    const corrupt = await readCanvasZipIndex(new Blob([bytes]));
    await assert.rejects(corrupt.get('原图.png').readBlob(), /无法读取 ZIP 中的文件/);
});

if (process.env.GUAN_LARGE_IMPORT_ARCHIVE) test('原始大包可按清单逐项读完并验证 CRC', { timeout: 180_000 }, async () => {
    const { readCanvasImportPackage } = variantModules({ '@zip.js/zip.js': zipLibrary }).load('画布导入/画布导入包读取.ts');
    const archive = await openAsBlob(process.env.GUAN_LARGE_IMPORT_ARCHIVE);
    archive.arrayBuffer = async () => assert.fail('禁止读取整个 ZIP');
    const { data, zip } = await readCanvasImportPackage(archive);
    let files = 0;
    for (const { files: items } of data.projects) for (const file of items) {
        assert.equal((await zip.get(file.path).readBlob(file.mimeType)).size, file.bytes);
        files++;
    }
    assert.ok(files > 0 && archive.size > 2 ** 31);
});

test('导入归档来源任务身份并保留全部结果、错误和历史，重复处理不嵌套归档', () => {
    const { portableTaskSnapshot } = variantModules().load('画布导入/导入任务快照.ts');
    const value = { nodes: [{ id: 'result', type: 'image', metadata: { status: 'success', storageKey: 'image:original',
        images: [{ id: 'slot', storageKey: 'image:original', content: 'local-image', status: 'success' }],
        gatewayGenerationTasks: [{ taskId: 'foreign', slotId: 'slot' }],
        gatewayGenerationReceipts: [{ taskId: 'foreign', responseHash: 'source-hash' }] } }],
        deletedNodeBatches: [{ nodes: [{ metadata: { videoTaskId: 'remote-video', content: 'saved-video' } }] }] };
    const before = structuredClone(value), result = portableTaskSnapshot(value);
    assert.deepEqual(value, before);
    const metadata = result.nodes[0].metadata;
    assert.equal(metadata.gatewayGenerationTasks, undefined);
    assert.equal(metadata.gatewayGenerationReceipts, undefined);
    assert.equal(metadata.importedTaskHistory.gatewayGenerationTasks[0].taskId, 'foreign');
    assert.deepEqual(metadata.images, value.nodes[0].metadata.images);
    assert.equal(result.deletedNodeBatches[0].nodes[0].metadata.content, 'saved-video');
    assert.deepEqual(portableTaskSnapshot(result), result);
});

test('媒体导入按设备能力并发写入并报告进度', async () => {
    let active = 0, peak = 0;
    const reports = [], completed = [];
    const media = Array.from({ length: 11 }, (_, i) => ({ key: 'image:' + i, entry: entry('data'), mimeType: 'image/png' }));
    const write = async key => { active++; peak = Math.max(peak, active); await new Promise(resolve => setImmediate(resolve)); completed.push(key); active--; };
    const modules = variantModules({
        './画布导入包读取': { readCanvasImportPackage: async () => ({ data: {}, zip: new Map() }) },
        './画布导入数据': { prepareCanvasExport: () => ({ projects: [{ project: { title: '导入' } }], media }) },
        './产品导入进度': { publishImportProgress: value => reports.push(value) },
        '../本机存储/上游浏览器存储桥': storage(write),
        '@/services/image-storage': { deleteStoredImages: async () => assert.fail('成功不删除') },
        '@/services/file-storage': { deleteStoredMedia: async () => assert.fail('成功不删除') },
    });
    const { readCanvasExport } = modules.load('画布导入/画布导入.ts');
    const { canvasImportCapacity, storeCanvasImportMedia } = modules.load('画布导入/导入媒体调度.ts');
    const result = await readCanvasExport(new File(['zip'], '客户包.zip'));
    assert.equal(result.length, 1); assert.equal(peak, canvasImportCapacity(navigator).slots); assert.equal(active, 0); assert.equal(completed.length, 11);
    assert.equal(reports.at(-1).completed, 11); assert.equal(reports.at(-1).percent, 85);
    assert.ok(reports.every((value, index) => index === 0 || value.percent >= reports[index - 1].percent));
    assert.equal(canvasImportCapacity({ hardwareConcurrency: 2, deviceMemory: 2 }).slots, 2);
    assert.equal(canvasImportCapacity({ hardwareConcurrency: 8, deviceMemory: 8 }).slots, 6);
    peak = 0;
    await storeCanvasImportMedia(media, undefined, { slots: 6, bytes: 9 });
    assert.equal(peak, 2);
});

test('媒体写入失败等所有在途写入退出再清理本次媒体，不返回成功结果', async () => {
    let active = 0, cleaned = false;
    const media = Array.from({ length: 5 }, (_, i) => ({ key: 'image:' + i, entry: entry('data'), mimeType: 'image/png' }));
    const write = async key => {
        active++;
        try {
            await new Promise(resolve => setImmediate(resolve));
            if (key === 'image:1') throw new Error('磁盘写入失败');
        } finally { active--; }
    };
    const { readCanvasExport } = variantModules({
        './画布导入包读取': { readCanvasImportPackage: async () => ({ data: {}, zip: new Map() }) },
        './画布导入数据': { prepareCanvasExport: () => ({ projects: [], media }) },
        './产品导入进度': { publishImportProgress() {} },
        '../本机存储/上游浏览器存储桥': storage(write),
        '@/services/image-storage': { deleteStoredImages: async keys => {
            assert.equal(active, 0); assert.deepEqual(keys, media.map(item => item.key)); cleaned = true;
        } },
        '@/services/file-storage': { setMediaBlob: write, deleteStoredMedia: async () => {} },
    }).load('画布导入/画布导入.ts');
    await assert.rejects(readCanvasExport(new File(['zip'], '客户包.zip')), /磁盘写入失败/);
    assert.equal(cleaned, true);
});

test('旧空视区与非数值缩放恢复合法坐标，调度器不绘制或提交无效数值', () => {
    const modules = variantModules(), { restoreValidViewport } = modules.load('画布交互/有效视区.ts');
    for (const value of [undefined, { x: 0, y: 0, k: null }, { x: 0, y: 0, k: NaN }, { x: Infinity, y: 0, k: 1 }])
        assert.deepEqual(restoreValidViewport(value), { x: 0, y: 0, k: 1 });
    const painted = [], committed = [], frames = [];
    const scheduler = modules.load('画布布局/画布平移调度.ts').createCanvasPanScheduler({
        paint: value => painted.push(value), commit: value => committed.push(value), frame: fn => (frames.push(fn), frames.length),
        cancel() {}, now: () => 0,
    });
    scheduler.begin({ x: 0, y: 0, k: null });
    scheduler.move({ x: NaN, y: 0, k: NaN });
    scheduler.flush(); assert.deepEqual(painted, [{ x: 0, y: 0, k: 1 }]); assert.deepEqual(committed, []);
});
