import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Linter } from 'eslint';
import ts from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import { transformWithEsbuild } from '../.运行/3100源/画布副本/web/node_modules/vite/dist/node/index.js';
import { historyDownloadFiles } from '../扩展功能/生成历史/历史下载文件.js';
import { historyMediaInfo } from '../扩展功能/生成历史/历史媒体详情.js';
import { failedTaskTargets } from '../扩展功能/生成历史/任务摘要.js';
import { imageSizeRetryBlocked } from '../扩展功能/媒体交付/生成图片尺寸交付.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(resolve(root, '.运行/3100源/画布副本/web/package.json'));
const { zipSync, unzipSync, strFromU8 } = require('fflate');
const types = { CanvasNodeType: { Image: 'image', Video: 'video' } };
const fixtureNodes = [{ id: 'batch', title: '主图', type: 'image', metadata: {
    status: 'success', generationType: 'image', prompt: '用户原始提示词', primaryImageId: 'a', model: 'model', channel: 'channel',
    images: [{ id: 'a', status: 'success', content: 'data:a', storageKey: 'a', naturalWidth: 900, naturalHeight: 1200, bytes: 10, mimeType: 'image/png' },
        { id: 'b', status: 'success', content: 'data:b', storageKey: 'b', naturalWidth: 1584, naturalHeight: 992, bytes: 20, mimeType: 'image/webp' },
        { id: 'failed', status: 'error', content: 'data:failed' }] } },
{ id: 'single', title: '详情页', type: 'image', metadata: { status: 'success', generationType: 'image', content: 'data:single' } }];
const files = historyDownloadFiles(fixtureNodes);
test('持久媒体只有本地索引时仍进入历史，失败槽位不进入可查看文件', () => {
    const nodes = structuredClone(fixtureNodes);
    nodes[0].metadata.images.forEach(image => { image.storageKey = image.id; image.content = ''; });
    nodes[1].metadata.content = '';
    nodes[1].metadata.storageKey = 'single-file';
    assert.deepEqual(historyDownloadFiles(nodes).map(file => [file.imageId, file.storageKey, file.content]), [
        ['a', 'a', ''], ['b', 'b', ''], [undefined, 'single-file', ''],
    ]);
});

test('旧历史记录通过渠道ID显示当前保存的渠道名称', () => {
    const info = historyMediaInfo({ id: 'legacy', type: 'image', metadata: { channelId: 'saved-id', model: 'saved-id::model', images: [{ id: 'image', content: 'data:image', naturalWidth: 100, naturalHeight: 100 }] } }, [{ id: 'saved-id', name: '已保存渠道' }]);
    assert.equal(info.channel, '已保存渠道');
    assert.equal(info.channelId, 'saved-id');
});

async function load(name, dependencies) {
    const file = resolve(root, '扩展功能/生成历史', name);
    const { code } = await transformWithEsbuild(readFileSync(file, 'utf8'), file, { loader: name.endsWith('.tsx') ? 'tsx' : 'ts', jsx: 'automatic', format: 'cjs', target: 'es2022', tsconfigRaw: '{}' });
    const module = { exports: {} };
    new Function('require', 'module', 'exports', code)(id => {
        assert.ok(Object.hasOwn(dependencies, id), '未声明依赖：' + id);
        return dependencies[id];
    }, module, module.exports);
    return module.exports;
}

function hookFixture() {
    const cells = []; let cursor = 0;
    const hooks = {
        useState(value) { const index = cursor++; if (!(index in cells)) cells[index] = { value: typeof value === 'function' ? value() : value }; return [cells[index].value, next => { cells[index].value = typeof next === 'function' ? next(cells[index].value) : next; }]; },
        useRef(value) { const [ref] = hooks.useState(() => ({ current: value })); return ref; },
        useMemo: callback => callback(), useCallback: callback => callback, memo: callback => callback, useSyncExternalStore: () => 0,
        useEffect(callback, deps) { const index = cursor++, old = cells[index]; if (!old || deps.some((value, key) => value !== old.deps[key])) { old?.cleanup?.(); cells[index] = { deps, cleanup: callback() }; } },
    };
    return { hooks, render(callback) { cursor = 0; return callback(); }, unmount() { cells.forEach(cell => cell.cleanup?.()); } };
}
const flush = () => new Promise(done => setImmediate(done));

test('按节点/槽位ID选择单张，反选不影响同批其他图片，失败图片不进入详情', async () => {
    const runtime = hookFixture();
    const { useHistorySelection } = await load('历史选择操作.ts', { react: runtime.hooks });
    const render = (items = files, busy = false) => runtime.render(() => useHistorySelection(items, busy));
    let api = render(); api.beginOverviewSelection(); api = render();
    assert.equal(api.selectionMode, true); assert.deepEqual(api.selectedFiles, []);
    api.selectFiles([files[1].id, '不存在']); api = render();
    assert.deepEqual(api.selectedFiles.map(file => file.imageId), ['b']);
    api.selectFiles([files[0].id]); api = render(); api.selectFiles([files[1].id]); api = render();
    assert.deepEqual(api.selectedFiles.map(file => file.imageId), ['a']);
    api = render(files.slice(1)); assert.deepEqual(api.selectedFiles, [], '删除或失效文件立刻从详情消失');
});

test('原选择按钮默认全选，部分批次可补齐全选；下载期间不改变勾选', async () => {
    const runtime = hookFixture();
    const { useHistorySelection } = await load('历史选择操作.ts', { react: runtime.hooks });
    const render = (busy = false) => runtime.render(() => useHistorySelection(files, busy));
    let api = render(); api.toggleSelectionMode(); api = render();
    assert.equal(api.selectedFiles.length, 3);
    api.selectFiles([files[1].id], false); api = render();
    api.selectFiles([files[0].id, files[1].id]); api = render(); assert.equal(api.selectedFiles.length, 3);
    api = render(true); api.selectFiles(files.map(file => file.id), false); api.toggleSelectionMode(); api = render();
    assert.equal(api.selectedFiles.length, 3); assert.equal(api.selectionMode, true);
    api.toggleSelectionMode(); api = render(); assert.deepEqual(api.selectedFiles, []);
});

test('关闭总览退出自动开启的选择并清空临时勾选，再次打开从未勾选开始', async () => {
    const runtime = hookFixture();
    const { useHistorySelection } = await load('历史选择操作.ts', { react: runtime.hooks });
    const render = () => runtime.render(() => useHistorySelection(files, false));
    let api = render(); api.beginOverviewSelection(); api = render();
    api.selectFiles([files[0].id], true); api = render();
    api.beginOverviewSelection(); api = render();
    assert.equal(api.selectedFiles.length, 1, '重复打开不覆盖已有勾选');
    api.endOverviewSelection(); api = render();
    assert.equal(api.selectionMode, false); assert.equal(api.selectedIds.size, 0);
    api.endOverviewSelection(); api = render();
    api.beginOverviewSelection(); api = render();
    assert.equal(api.selectionMode, true); assert.deepEqual(api.selectedFiles, []);
});

test('进入总览前手动开启的选择模式保留，关闭不清除用户勾选', async () => {
    const runtime = hookFixture();
    const { useHistorySelection } = await load('历史选择操作.ts', { react: runtime.hooks });
    const render = () => runtime.render(() => useHistorySelection(files, false));
    let api = render(); api.toggleSelectionMode(); api = render();
    api.selectFiles([files[1].id], false); api = render();
    api.beginOverviewSelection(); api = render(); api.endOverviewSelection(); api = render();
    assert.equal(api.selectionMode, true);
    assert.deepEqual(api.selectedFiles.map(file => file.id), [files[0].id, files[2].id]);
    api.toggleSelectionMode(); api = render(); api.beginOverviewSelection(); api = render(); api.endOverviewSelection(); api = render();
    assert.equal(api.selectionMode, false, '下一次自动开启仍正常退出');
});

test('打包期间关闭总览仍退出自动勾选，独立手动选择不会被旧关闭回调清理', async () => {
    const runtime = hookFixture();
    const { useHistorySelection } = await load('历史选择操作.ts', { react: runtime.hooks });
    const render = busy => runtime.render(() => useHistorySelection(files, busy));
    let api = render(false); api.beginOverviewSelection(); api = render(false);
    api.selectFiles([files[0].id], true); api = render(true);
    api.endOverviewSelection(); api = render(true);
    assert.equal(api.selectionMode, false); assert.equal(api.selectedIds.size, 0);
    api = render(false); api.toggleSelectionMode(); api = render(false);
    api.endOverviewSelection(); api = render(false);
    assert.equal(api.selectionMode, true); assert.equal(api.selectedFiles.length, files.length);
});

async function downloadFixture(options = {}) {
    const runtime = hookFixture(), saved = [], messages = [], reads = [];
    const { useHistoryDownloads } = await load('历史下载操作.ts', {
        react: runtime.hooks, 'file-saver': { saveAs: (blob, name) => saved.push({ blob, name }) }, fflate: { zipSync }, '@/types/canvas': types,
        '../画布迁移扩展/media-download': { readDownloadBlob: async request => { reads.push(request); if (options.gate) await options.gate; if (options.fail?.(request)) throw Error('原文件不可用'); return new Blob([request.storageKey || 'single'], { type: options.mime || 'image/webp' }); } },
        './媒体文件扩展': { mediaFileExtension: mime => mime === 'image/webp' ? 'webp' : 'png' },
    });
    const api = runtime.render(() => useHistoryDownloads({ error: value => messages.push(value), info: value => messages.push(value), warning: value => messages.push(value) }));
    return { ...runtime, ...api, saved, messages, reads };
}

test('打包只读取勾选的原持久文件，保留输入顺序、MIME扩展名及同名编号', async () => {
    const api = await downloadFixture();
    await api.downloadAll([{ ...files[1], name: '产品/主图' }, { ...files[0], name: '产品/主图' }]);
    assert.deepEqual(api.reads.map(item => item.storageKey), ['b', 'a']);
    assert.equal(api.saved[0].name, '生成历史.zip');
    const archive = unzipSync(new Uint8Array(await api.saved[0].blob.arrayBuffer()));
    assert.deepEqual(Object.keys(archive), ['产品_主图.webp', '产品_主图-2.webp']);
    assert.equal(strFromU8(archive['产品_主图.webp']), 'b'); assert.equal(strFromU8(archive['产品_主图-2.webp']), 'a');
});

test('单文件原样下载；部分失败提示跳过，全失败不输出空ZIP', async () => {
    const single = await downloadFixture(); await single.downloadFile(files[1]);
    assert.equal(single.saved.length, 1); assert.match(single.saved[0].name, /\.webp$/); assert.equal(await single.saved[0].blob.text(), 'b');
    const partial = await downloadFixture({ fail: request => request.storageKey === 'a' }); await partial.downloadAll(files);
    assert.equal(partial.saved.length, 1); assert.match(partial.messages[0], /跳过 1/);
    const failed = await downloadFixture({ fail: () => true }); await failed.downloadAll(files);
    assert.deepEqual(failed.saved, []); assert.match(failed.messages[0], /没有可下载/);
});

test('重复下载不重复读取；切走原产品卸载后不弹出另一产品的下载', async () => {
    let release; const api = await downloadFixture({ gate: new Promise(done => { release = done; }) });
    const pending = api.downloadAll(files); await api.downloadAll(files);
    assert.equal(api.reads.length, 1);
    api.unmount(); release(); await pending;
    assert.deepEqual(api.saved, []); assert.equal(api.reads.length, 1);
});

test('预览读取当前槽位原文件，移除释放URL，迟到的旧文件不能回写', async t => {
    const created = [], revoked = [], pending = [];
    t.mock.method(URL, 'createObjectURL', blob => { created.push(blob); return 'blob:preview-' + created.length; });
    t.mock.method(URL, 'revokeObjectURL', url => revoked.push(url));
    const runtime = hookFixture();
    const { useHistoryMediaPreview } = await load('历史媒体预览.ts', {
        react: runtime.hooks, '@/types/canvas': types,
        '../画布迁移扩展/media-download': { readDownloadBlob: request => new Promise(done => pending.push({ request, done })) },
    });
    const render = file => runtime.render(() => useHistoryMediaPreview(file));
    render(files[0]); render(files[1]);
    assert.equal(pending[1].request.storageKey, 'b');
    pending[0].done(new Blob(['old'])); await flush(); assert.equal(created.length, 0);
    pending[1].done(new Blob(['new'])); await flush(); assert.equal(render(files[1]).url, 'blob:preview-1');
    runtime.unmount(); assert.deepEqual(revoked, ['blob:preview-1']);
});

test('屏幕外详情不读取原图，进入视区后读取；退出或卸载释放预览', async t => {
    const reads = [], revoked = [];
    t.mock.method(URL, 'createObjectURL', () => 'blob:visible-preview');
    t.mock.method(URL, 'revokeObjectURL', url => revoked.push(url));
    const runtime = hookFixture();
    const { useHistoryMediaPreview } = await load('历史媒体预览.ts', {
        react: runtime.hooks, '@/types/canvas': types,
        '../画布迁移扩展/media-download': { readDownloadBlob: async request => { reads.push(request); return new Blob(['image']); } },
    });
    const render = enabled => runtime.render(() => useHistoryMediaPreview(files[0], enabled));
    render(false); await flush(); assert.equal(reads.length, 0);
    render(true); await flush(); assert.equal(reads.length, 1);
    assert.equal(render(true).url, 'blob:visible-preview');
    render(false); assert.deepEqual(revoked, ['blob:visible-preview']);
    runtime.unmount(); assert.equal(reads.length, 1);
});

function TestHistoryVirtualList(props) { return jsx('VirtualList', { ...props, children: props.items.map(props.children) }); }
function jsx(type, props, key) { return type === TestHistoryVirtualList ? type(props) : { type, props: props || {}, key }; }
function elements(value) { if (Array.isArray(value)) return value.flatMap(elements); if (!value || typeof value !== 'object') return []; return [value, ...elements(value.props?.children)]; }
const theme = { node: { text: '#111', panel: '#fff', fill: '#eee', stroke: '#ccc' } };

test('总览详情只含已选文件；排序只切换顺序，不改变图片勾选', async () => {
    const runtime = hookFixture(), selections = [], sorts = [], captures = [];
    const { HistoryOverviewPanel } = await load('历史总览面板.tsx', {
        react: runtime.hooks, 'react/jsx-runtime': { jsx, jsxs: jsx }, antd: { Checkbox: 'Checkbox', Empty: 'Empty', Modal: 'Modal', Spin: 'Spin' },
        'lucide-react': { ArrowDownWideNarrow: 'Sort', Download: 'Download', Image: 'Image', Video: 'Video' }, '@/lib/image-utils': { formatBytes: size => size + ' B' },
        'motion/react': { useInView: () => true, AnimatePresence: 'Presence' },
        '../主题/苹果弹窗': { AppleModal: 'Modal' },
        '@/stores/use-config-store': { decodeChannelModel: () => null }, '@/services/image-storage': { previewUrlFor: () => undefined }, '@/types/canvas': types,
        '../媒体交付/媒体缩略图': { MediaThumbnail: 'Thumbnail' },
        './历史媒体详情': { historyMediaInfo }, './历史媒体预览': { useHistoryMediaPreview: file => ({ url: file.content }) },
        './历史虚拟列表': { HistoryVirtualList: TestHistoryVirtualList },
        './历史排序动效': { useHistorySortMotion: () => ({ root: { current: null }, capture: () => captures.push('before-toggle') }) },
        './历史虚拟化规则': await load('历史虚拟化规则.ts', {}),
        './历史总览面板.module.css': { __esModule: true, default: new Proxy({}, { get: (_object, key) => key }) },
    });
    const props = { history: fixtureNodes, files, selectedFiles: [files[1]], selectedIds: new Set([files[1].id]), sorted: false, downloading: false, theme,
        onSelect: (...args) => selections.push(args), onDownload: () => {}, onDownloadSelected: () => {}, onToggleSort: () => sorts.push('toggle'), onClose: () => {} };
    const render = () => runtime.render(() => HistoryOverviewPanel(props));
    let tree = render();
    assert.equal(elements(tree).find(item => item.props['aria-label'] === '勾选任务 主图').props.indeterminate, true, '跨文件选择仍正确显示批次的部分选中状态');
    const detailFiles = elements(tree).filter(item => typeof item.type === 'function' && item.props.file).map(item => item.props.file.id);
    assert.deepEqual(detailFiles, [files[1].id]);
    const detail = elements(tree).find(item => typeof item.type === 'function' && item.props.file);
    const detailTree = detail.type(detail.props);
    assert.ok(JSON.stringify(detailTree).includes('1584x992')); assert.ok(!JSON.stringify(detailTree).includes('900x1200'));
    elements(detailTree).find(item => item.type === 'details').props.onToggle({ currentTarget: { open: true } });
    tree = render();
    assert.equal(elements(tree).find(item => typeof item.type === 'function' && item.props.file).props.promptOpen, true, '提示词展开状态由总览持有，虚拟行卸载不会清掉');
    const sortButton = () => elements(tree).find(item => item.props.title?.startsWith('排序：'));
    assert.equal(sortButton().props['aria-pressed'], false);
    sortButton().props.onClick();
    props.sorted = true; tree = render();
    assert.deepEqual(sorts, ['toggle']); assert.equal(sortButton().props['aria-pressed'], true);
    assert.deepEqual(captures, ['before-toggle']);
    assert.ok(elements(tree).filter(item => item.type === 'VirtualList').every(item => item.props.animateSort));
    assert.deepEqual(props.selectedFiles.map(file => file.id), [files[1].id]); assert.deepEqual(selections, []);
    elements(tree).find(item => item.props['aria-label'] === '预览 ' + files[0].name).props.onClick();
    tree = render(); assert.deepEqual(selections, []);
    assert.equal(elements(tree).filter(item => item.type === 'Modal').length, 2);
    assert.deepEqual(elements(tree).filter(item => typeof item.type === 'function' && item.props.file).map(item => item.props.file.id), [files[1].id, files[0].id]);
});

test('选择模式缩略图仅预览、文字才勾选；隐藏产品卸下展示并保留选择状态', async () => {
    const runtime = hookFixture(), previews = [], sorts = [];
    let productActive = true;
    const selection = await load('历史选择操作.ts', { react: runtime.hooks });
    const actionStyles = { default: {} };
    const { HistoryActionButton } = await load('历史操作按钮.tsx', {
        react: runtime.hooks,
        'react/jsx-runtime': { jsx, jsxs: jsx }, antd: { Tooltip: 'Tooltip' },
        'motion/react': { motion: { button: 'button' }, useReducedMotion: () => false },
        '../主题/苹果动效': { APPLE_CONTROL_SPRING: { type: 'spring', stiffness: 520, damping: 39, mass: .7 } },
        '@/lib/utils': { cn: (...values) => values.filter(Boolean).join(' ') }, './历史操作栏.module.css': actionStyles,
    });
    const renderElement = (type, props, key) => type === HistoryActionButton ? type(props) : jsx(type, props, key);
    const { CanvasGenerationHistoryTab } = await load('生成历史页签.tsx', {
        react: runtime.hooks, 'react/jsx-runtime': { jsx: renderElement, jsxs: renderElement }, antd: { App: { useApp: () => ({ message: {} }) }, Checkbox: 'Checkbox', Empty: 'Empty' },
        'lucide-react': Object.fromEntries(['ArrowDownWideNarrow', 'Download', 'Image', 'LayoutGrid', 'ListChecks', 'RotateCcw', 'Video'].map(key => [key, key])),
        'motion/react': { motion: { div: 'motion.div' }, AnimatePresence: 'Presence' }, '@/lib/utils': { cn: (...values) => values.filter(Boolean).join(' ') },
        '../主题/选择模式动效': { SelectionInline: 'SelectionInline', SelectionFooter: 'SelectionFooter' },
        '@/lib/image-utils': { formatBytes: () => '文件大小' }, './任务摘要': { failedTaskTargets }, './历史失败重试': { runHistoryRetries: async () => {} },
        '../媒体交付/生成图片尺寸交付.mjs': { imageSizeRetryBlocked },
        './历史下载文件': { historyDownloadFiles }, './历史媒体详情': { historyMediaInfo }, './历史排序': { sortGenerationHistory: value => value },
        './历史下载操作': { useHistoryDownloads: () => ({ downloading: false, downloadFile: () => {}, downloadAll: () => {} }) },
        './历史选择操作': selection, './历史总览面板': { HistoryOverviewPanel: 'Overview' },
        './历史虚拟列表': { HistoryVirtualList: TestHistoryVirtualList },
        './历史操作按钮': { HistoryActionButton }, './历史操作栏.module.css': actionStyles,
        './历史媒体可用性': { missingHistoryMedia: async () => new Set() },
        '../产品/产品界面边界': { useProductActive: () => productActive },
        '../媒体交付/媒体缩略图': { MediaThumbnail: 'Thumbnail' },
        '@/services/file-storage': { getMediaBlob: async () => new Blob(['media']) },
        '@/services/image-storage': { getImageBlob: async () => new Blob(['image']), previewUrlFor: () => undefined, subscribeImagePreviews: () => () => {}, getImagePreviewRevision: () => 0 },
        '@/stores/use-config-store': { decodeChannelModel: () => null, useEffectiveConfig: () => ({ channels: [] }) }, '@/stores/use-canvas-side-panel-store': { useCanvasSidePanelStore: callback => callback({ historySorted: false, toggleHistorySorted: () => sorts.push('sorted') }) }, '@/types/canvas': types,
    });
    const render = () => runtime.render(() => CanvasGenerationHistoryTab({ nodes: fixtureNodes, connections: [], getCurrentNode: () => undefined, onPreviewNode: id => previews.push(id), onRetryNode: () => {}, theme }));
    let tree = render();
    const viewSlots = () => elements(tree).filter(item => item.type === 'SelectionInline' && item.key === 'view');
    assert.equal(viewSlots().length, 2, '查看提示也通过可收放占位进入，不能在复选框退出期间直接挤进文字区');
    assert.ok(viewSlots().every(item => item.props.width === 24 && item.props.children.props.className.includes('whitespace-nowrap')));
    const header = tree.props.children[0];
    const buttons = elements(header).filter(item => item.type === 'button');
    buttons.find(item => item.props['aria-label'] === '排序').props.onClick();
    assert.deepEqual(sorts, ['sorted']);
    assert.deepEqual(buttons.slice(-2).map(item => item.props['aria-label']), ['下载', '总览']);
    buttons.find(item => item.props['aria-label'] === '总览').props.onClick();
    tree = render();
    assert.ok(elements(tree).some(item => item.type === 'Checkbox' && item.props['aria-label']));
    elements(tree).find(item => item.type === 'Overview').props.onClose();
    tree = render();
    assert.ok(!elements(tree).some(item => item.type === 'Checkbox' && item.props['aria-label']));
    assert.ok(!elements(tree).some(item => item.type === 'Overview'));
    buttons.find(item => item.props.className.includes('guan-history-select')).props.onClick();
    tree = render();
    const selected = () => elements(tree).filter(item => item.type === 'Checkbox' && item.props['aria-label']).map(item => item.props.checked);
    assert.deepEqual(selected(), [true, true]);
    assert.equal(viewSlots().length, 0);
    elements(tree).find(item => item.props['aria-label'] === '预览主图').props.onClick();
    tree = render(); assert.deepEqual(previews, ['batch']); assert.deepEqual(selected(), [true, true]);
    elements(tree).find(item => item.props['aria-label'] === '选择主图').props.onClick();
    tree = render(); assert.deepEqual(selected(), [false, true]);
    productActive = false;
    assert.equal(render(), null);
    productActive = true;
    tree = render(); assert.deepEqual(selected(), [false, true]);
    elements(tree).find(item => item.type === 'button' && item.props['aria-label'] === '取消').props.onClick();
    tree = render();
    assert.deepEqual(selected(), []);
    assert.equal(viewSlots().length, 2, '退出选择时只改变视觉占位，查看操作立即恢复');
    elements(tree).find(item => item.props['aria-label'] === '查看主图的成功图片').props.onClick();
    assert.deepEqual(previews, ['batch', 'batch']);

    const failedOnly = { id: 'failed-only', title: '失败的图片', type: 'image', metadata: {
        status: 'error', images: [{ id: 'failed-slot', status: 'error', content: '', errorDetails: '上游失败' }],
    } };
    tree = runtime.render(() => CanvasGenerationHistoryTab({ nodes: [failedOnly], connections: [], getCurrentNode: () => undefined, onPreviewNode: () => {}, onRetryNode: () => {}, theme }));
    const failedRow = elements(tree).filter(item => item.type === 'button');
    assert.ok(failedRow.some(item => item.props['aria-label'] === '失败的图片暂无成功图片'));
    assert.ok(!failedRow.some(item => item.props['aria-label'] === '查看失败的图片'));
    assert.ok(!elements(tree).some(item => item.type === 'span' && item.props.children === '查看'));
    assert.ok(elements(tree).some(item => item.props?.['aria-label'] === '重试失败的图片'));
    failedOnly.metadata.images[0].errorDetails = '图片尺寸不符：要求 1152 × 1536，上游返回 1024 × 1536。';
    failedOnly.metadata.errorDetails = failedOnly.metadata.images[0].errorDetails;
    tree = runtime.render(() => CanvasGenerationHistoryTab({ nodes: [failedOnly], connections: [], getCurrentNode: () => undefined, onPreviewNode: () => {}, onRetryNode: () => {}, theme }));
    assert.ok(!elements(tree).some(item => item.props?.['aria-label'] === '重试失败的图片'));
    assert.equal(elements(tree).find(item => item.type === 'button' && item.props?.className?.includes('guan-history-retry-all')).props.disabled, true);
});

test('新历史模块Hook调用顺序及依赖检查通过', () => {
    const linter = new Linter();
    for (const name of ['历史选择操作.ts', '历史下载操作.ts', '历史媒体预览.ts', '历史总览面板.tsx', '生成历史页签.tsx', '历史虚拟列表.tsx']) {
        const file = resolve(root, '扩展功能/生成历史', name);
        const messages = linter.verify(readFileSync(file, 'utf8'), [{ files: ['**/*.{ts,tsx}'], languageOptions: { parser: ts.parser, parserOptions: { ecmaVersion: 2022, sourceType: 'module', ecmaFeatures: { jsx: true } } }, plugins: { 'react-hooks': reactHooks }, rules: { 'react-hooks/rules-of-hooks': 'error', 'react-hooks/exhaustive-deps': 'error' } }], { filename: file });
        assert.deepEqual(messages, [], name);
    }
});

test('导入日期规范化兼容旧毫秒值，非法时间在写媒体和画布前拒绝', async () => {
    const portableMedia = await load('../画布导入/便携媒体引用.ts', {});
    const { prepareCanvasExport } = await load('../画布导入/画布导入数据.ts', {
        nanoid: { nanoid: () => 'new-key' }, './便携媒体引用': portableMedia,
        './导入任务快照': await load('../画布导入/导入任务快照.ts', {}),
    });
    const project = { title: '验收画布', nodes: [], connections: [], createdAt: 1792674000000, updatedAt: '2026-10-22T13:00:00.000Z' };
    const wrap = item => ({ app: 'infinite-canvas', version: 3, projects: [{ project: item, files: [] }] });
    const result = prepareCanvasExport(wrap(project), new Map());
    assert.equal(result.projects[0].project.createdAt, new Date(project.createdAt).toISOString());
    assert.equal(project.createdAt, 1792674000000, '导入准备不就地改写原包');
    for (const invalid of [{}, [], Infinity, '坏时间']) assert.throws(() => prepareCanvasExport(wrap({ ...project, createdAt: invalid }), new Map()), /时间格式/);
    for (const viewport of [{ x: 0, y: 0, scale: 1 }, { x: 0, y: 0, k: -1 }, { x: NaN, y: 0, k: 1 }]) assert.throws(() => prepareCanvasExport(wrap({ ...project, viewport }), new Map()), /视区格式/);
});

test('已有异常日期不让顶栏崩溃，合法产品顺序与同毫秒稳定性保留', async () => {
    const { orderedProducts } = await load('../产品/产品规则.ts', {});
    const date = '2026-10-22T13:00:00.000Z';
    const items = [{ id: 'C', createdAt: new Date(date).getTime() }, { id: 'B', createdAt: date }, { id: 'A', createdAt: date }];
    assert.deepEqual(orderedProducts(items).map(item => item.id), ['A', 'B', 'C']);
    assert.doesNotThrow(() => orderedProducts([...items, { id: '异常', createdAt: {} }]));
    assert.deepEqual(items.map(item => item.id), ['C', 'B', 'A']);
});
