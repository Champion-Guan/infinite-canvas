import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { transformWithEsbuild } from '../.运行/3100源/画布副本/web/node_modules/vite/dist/node/index.js';
import { variantModules, variantFixture } from './产品变体生成夹具.mjs';
import { createForegroundActivity, foregroundActivity } from '../扩展功能/安全与批量/前台活动.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

async function load() {
    const file = resolve(root, '扩展功能/画布生成/批量生成操作.ts');
    const { code } = await transformWithEsbuild(readFileSync(file, 'utf8'), file, {
        loader: 'ts', format: 'cjs', target: 'es2022', tsconfigRaw: '{}',
    });
    const module = { exports: {} };
    const variants = variantModules();
    const settleActivityGroup = async operations => {
        const settled = await Promise.allSettled(operations);
        const failure = settled.find(item => item.status === 'rejected');
        if (failure) throw failure.reason;
        return settled.map(item => item.value);
    };
    new Function('require', 'module', 'exports', code)(id => {
        const dependencies = {
            '../安全与批量/前台活动.mjs': { foregroundActivity },
            react: { useCallback: value => value, useRef: value => ({ current: value }) },
            '@/types/canvas': { CanvasNodeType: { Text: 'text', Config: 'config', Image: 'image', Video: 'video', Audio: 'audio' } },
            '@/constant/canvas': { getNodeSpec: () => ({ width: 340, height: 240 }) },
            '@/lib/canvas/canvas-node-factory': { createCanvasNode: (type, position, metadata) => ({ id: 'created', type, position, width: 340, height: 240, metadata }) },
            '@/lib/canvas/canvas-generation-helpers': { getGenerationCount: value => value || '1', buildGenerationConfig: (config, node, mode) => ({ ...config, model: mode }) },
            nanoid: { nanoid: () => 'batch-id' },
            './生成参数继承': { promptGenerationPatch: () => ({}), generationSettingsFromNode: () => ({}), generationNodeForExecution: node => node },
            '../产品配置/模型配置门禁': { ensureModelConfigured: () => true },
            '../画布布局/生成配置水平排布': { placeAlignedGenerationConfig: (_source, node) => node },
            './产品变体生成': variants.load('画布生成/产品变体生成.ts'),
            './商品提示词生成': variants.load('画布生成/商品提示词生成.ts'),
            './参考图数量限制': variants.load('画布生成/参考图数量限制.ts'),
            '../Excel画布/商品提示词规则': variants.load('Excel画布/商品提示词规则.ts'),
            '../Excel画布/商品提示词阻止反馈': variants.load('Excel画布/商品提示词阻止反馈.ts'),
            '../Excel画布/商品提示词画布': variants.load('Excel画布/商品提示词画布.ts'),
            '../安全与批量/prompt-generation-mode': { promptGenerationMode: () => 'image' },
            '../安全与批量/settle-activity-group': { settleActivityGroup },
            '../画布布局/卡片自动避让': { placeCanvasNode: node => node },
            '../画布布局/批量结果排布': { planBatchResultColumn: nodes => new Map(nodes.map(item => [item.source.id, { batchId: 'batch', column: 0, index: 0 }])) },
            './批量保存协调': { beginBatchCanvasSave() {}, completeBatchCanvasSave() {}, finishBatchCanvasSave: () => null },
        };
        assert.ok(Object.hasOwn(dependencies, id), `未声明依赖：${id}`);
        return dependencies[id];
    }, module, module.exports);
    return module.exports;
}

function deferred() {
    let resolve;
    const promise = new Promise(done => { resolve = done; });
    return { promise, resolve };
}

function node(id, mode = 'image') {
    return { id, type: 'config', title: id, position: { x: 0, y: 0 }, width: 340, height: 240, metadata: { generationMode: mode, status: 'idle', prompt: id } };
}

async function fixture(nodes, connections = []) {
    const { useCanvasBatchGeneration } = await load();
    const gate = deferred(), calls = [], messages = [];
    let activeImage = 0, activeBounded = 0, maxImage = 0, maxBounded = 0;
    const nodesRef = { current: nodes };
    const api = useCanvasBatchGeneration({
        projectId: 'product', nodesRef, connectionsRef: { current: connections }, effectiveConfig: {},
        setNodes: () => {}, setConnections: () => {}, setSelectedNodeIds: () => {}, setSelectedConnectionId: () => {},
        handleGenerateNode: async (id, mode, prompt, placement) => {
            calls.push({ id, mode, prompt, placement });
            if (mode === 'image') { activeImage++; maxImage = Math.max(maxImage, activeImage); }
            else { activeBounded++; maxBounded = Math.max(maxBounded, activeBounded); }
            await gate.promise;
            if (mode === 'image') activeImage--;
            else activeBounded--;
        }, message: Object.fromEntries(['info', 'success', 'warning', 'error'].map(key => [key, value => messages.push([key, value])])),
    });
    return { api, calls, messages, gate, nodesRef, get maxImage() { return maxImage; }, get maxBounded() { return maxBounded; }, get activeImage() { return activeImage; }, get activeBounded() { return activeBounded; } };
}

test('策划范围只执行清单中的配置，跳过删除、停用和运行中的卡片，不扩展到全画布', async () => {
    const loading = node('plan-loading'); loading.metadata.status = 'loading';
    const retired = node('plan-retired'); retired.metadata.productPromptRetired = true;
    const f = await fixture([node('manual'), node('other-plan'), node('plan-a'), node('plan-b'), loading, retired,
        { ...node('text'), type: 'text' }]);
    const running = f.api.generateConfigNodes(['plan-a', 'plan-b', 'plan-a', 'deleted', 'plan-loading', 'plan-retired', 'text']);
    try {
        assert.deepEqual(f.calls.map(call => call.id), ['plan-a', 'plan-b']);
        assert.equal(f.maxImage, 2);
        await f.api.generateAllConfigNodes();
        assert.equal(f.calls.length, 2, '范围执行与全画布执行共用重复提交门禁');
    } finally { f.gate.resolve(); await running; }
});

test('策划清单为空或全被删除时不生成其他卡片，不误报其他批次正在运行', async () => {
    const unrelated = node('other-running'); unrelated.metadata.status = 'loading';
    const f = await fixture([node('manual'), unrelated]);
    await f.api.generateConfigNodes([]);
    await f.api.generateConfigNodes();
    await f.api.generateConfigNodes(['deleted']);
    assert.equal(f.calls.length, 0);
    assert.ok(f.messages.every(([, text]) => /本次策划没有可执行/.test(text)));
});

test('范围执行仍展开本批配置的所有变体，其他参数卡和后来新增的配置不提交', async () => {
    const input = variantFixture();
    const old = { ...input.config, id: 'unrelated' };
    const f = await fixture([...input.nodes, old], [...input.connections, { fromNodeId: input.text.id, toNodeId: old.id }]);
    f.nodesRef.current.push({ ...input.config, id: 'later-config' });
    const running = f.api.generateConfigNodes([input.config.id]);
    try {
        assert.equal(f.calls.length, 2);
        assert.ok(f.calls.every(call => call.id === input.config.id));
        assert.deepEqual(f.calls.map(call => call.placement.productVariant.snapshot.id), ['red', 'blue']);
    } finally { f.gate.resolve(); await running; }
});

test('批量执行中重复点击立即说明正在执行或保存，不重复提交', async () => {
    const f = await fixture([node('image-a'), node('image-b')]);
    const running = f.api.generateAllConfigNodes();
    try {
        assert.equal(f.calls.length, 2);
        await f.api.generateAllConfigNodes();
        assert.equal(f.calls.length, 2);
        assert.ok(f.messages.some(([, text]) => /仍在执行或保存结果/.test(text)));
    } finally { f.gate.resolve(); await running; }
});

test('配置全部运行中时显示实际运行状态，不错误宣称画布没有配置卡片', async () => {
    const current = node('running'); current.metadata.status = 'loading';
    const f = await fixture([current]);
    await f.api.generateAllConfigNodes();
    assert.equal(f.calls.length, 0);
    assert.deepEqual(f.messages, [['info', '生成配置正在执行，可在卡片查看状态或停止任务。']]);
});

test('204个生图任务分批补位，预检期间让出事件循环，每个任务只执行一次', async () => {
    const f = await fixture(Array.from({ length: 204 }, (_, index) => node(`image-${index}`)));
    const running = f.api.generateAllConfigNodes();
    try {
        assert.equal(f.calls.length, 0);
        while (!f.calls.length) await new Promise(resolve => setTimeout(resolve, 1));
        assert.equal(f.activeImage, 6);
        assert.match(f.messages[0][1], /204 个生图任务.*按本机负载自动调度/);
    } finally { f.gate.resolve(); await running; }
    assert.equal(new Set(f.calls.map(call => call.id)).size, 204);
    assert.ok(f.maxImage <= 8);
    assert.equal(f.activeImage, 0);
});

test('混合批量中生图按设备调度，视频等模式继续最多3路', async () => {
    const f = await fixture([
        ...Array.from({ length: 5 }, (_, index) => node(`image-${index}`)),
        ...Array.from({ length: 5 }, (_, index) => node(`video-${index}`, 'video')),
    ]);
    const running = f.api.generateAllConfigNodes();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(f.calls.filter(item => item.mode === 'image').length, 5);
    assert.equal(f.maxImage, 5);
    assert.equal(f.maxBounded, 3);
    assert.equal(f.activeBounded, 3);
    f.gate.resolve();
    await running;
    assert.equal(f.calls.length, 10);
    assert.equal(f.activeBounded, 0);
});

test('尚在排队的配置被删除或停用后跳过', async () => {
    const f = await fixture(Array.from({ length: 8 }, (_, index) => node(`image-${index}`)));
    const running = f.api.generateAllConfigNodes();
    assert.equal(f.calls.length, 6);
    f.nodesRef.current.splice(7, 1);
    f.nodesRef.current[6].metadata.productPromptRetired = true;
    f.gate.resolve();
    await running;
    assert.deepEqual(f.calls.map(call => call.id), ['image-0', 'image-1', 'image-2', 'image-3', 'image-4', 'image-5']);
});

test('执行全部配置一次展开所有变体，传递快照与位置，不按变体串行', async () => {
    const input = variantFixture();
    const configs = Array.from({ length: 4 }, (_, index) => ({ ...input.config, id: `config-${index}`, position: { x: 800, y: index * 400 } }));
    const connections = [...input.connections, ...configs.map(config => ({ fromNodeId: input.text.id, toNodeId: config.id }))];
    const f = await fixture([input.parameter, input.text, ...configs], connections);
    const running = f.api.generateAllConfigNodes();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(f.calls.length, 6); assert.equal(f.maxImage, 6);
    f.gate.resolve(); await running;
    assert.equal(f.calls.length, 8);
    assert.equal(f.calls.filter(call => call.placement.productVariant.snapshot.id === 'red').length, 4);
    assert.equal(f.calls.filter(call => call.placement.productVariant.snapshot.id === 'blue').length, 4);
});

test('按核心数和内存选择起始并发与上限，空闲时允许更快扩容', async () => {
    const { batchImageCapacity, runAdaptiveImageBatch } = await load();
    assert.deepEqual(batchImageCapacity({ hardwareConcurrency: 2, deviceMemory: 2 }), { initial: 6, ceiling: 8 });
    assert.deepEqual(batchImageCapacity({ hardwareConcurrency: 4, deviceMemory: 2 }), { initial: 6, ceiling: 8 });
    assert.deepEqual(batchImageCapacity({ hardwareConcurrency: 10, deviceMemory: 8 }), { initial: 8, ceiling: 20 });
    assert.deepEqual(batchImageCapacity({ hardwareConcurrency: 16, deviceMemory: 8 }), { initial: 8, ceiling: 32 });
    let active = 0, maximum = 0, started = 0;
    await runAdaptiveImageBatch(Array.from({ length: 5 }, (_, index) => index), async () => {
        active++; started++; maximum = Math.max(maximum, active);
        await new Promise(resolve => setTimeout(resolve, 3000));
        active--;
    }, { initial: 2, ceiling: 5 }, { now: () => performance.now(), schedule: (callback, delay = 16) => setTimeout(callback, delay), busyFor: () => 0 });
    assert.equal(started, 5);
    assert.equal(maximum, 5, '持续空闲时按间隔扩容至设备并发上限');
});
test('用户开始操作时降低目标并发并暂停补位，空闲后继续', async () => {
    const { runAdaptiveImageBatch } = await load();
    let busy = false;
    const gates = [], started = [];
    const run = runAdaptiveImageBatch(Array.from({ length: 12 }, (_, index) => index), async job => {
        started.push(job);
        const gate = deferred();
        gates.push(gate);
        await gate.promise;
        return true;
    }, { initial: 4, ceiling: 8 }, {
        now: () => performance.now(), schedule: (callback, delay = 16) => setTimeout(callback, delay), busyFor: () => busy ? 250 : 0,
    });
    assert.equal(started.length, 4);
    busy = true;
    gates[0].resolve();
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(started.length, 4, '交互期间不启动新请求');
    gates[1].resolve();
    gates[2].resolve();
    await new Promise(resolve => setTimeout(resolve, 30));
    busy = false;
    await new Promise(resolve => setTimeout(resolve, 600));
    assert.equal(started.length, 5, '交互时减半后的目标并发保持生效，空闲后恢复补位');
    while (started.length < 12) {
        for (const gate of gates) gate.resolve();
        await new Promise(resolve => setTimeout(resolve, 20));
    }
    for (const gate of gates) gate.resolve();
    await run;
});
test('保留已经开始的请求，拖动期间暂停补位，放手后才提交下一项', async () => {
    const { runAdaptiveImageBatch } = await load();
    const listeners = new Map(), timers = [], started = [], first = deferred();
    let now = 0;
    const activity = createForegroundActivity(() => now);
    activity.observe({ addEventListener: (type, callback) => listeners.set(type, callback) });
    const run = runAdaptiveImageBatch([1, 2], async job => {
        started.push(job);
        if (job === 1) await first.promise;
    }, { initial: 1, ceiling: 1 }, {
        now: () => now, schedule: callback => timers.push(callback), busyFor: activity.busyFor,
    });
    listeners.get('pointerdown')({ type: 'pointerdown', pointerId: 1 });
    first.resolve();
    await new Promise(resolve => setImmediate(resolve));
    now += 1000; timers.shift()();
    assert.deepEqual(started, [1]);
    listeners.get('pointerup')({ type: 'pointerup', pointerId: 1 });
    now += 250; timers.shift()();
    await run;
    assert.deepEqual(started, [1, 2]);
});

test('整批发现未配图变体时不提交部分任务，直接显示具体变体的错误', async () => {
    const input = variantFixture();
    input.parameter.metadata.productVariants[1].imageIds = [];
    const f = await fixture(input.nodes, input.connections);
    await f.api.generateAllConfigNodes();
    assert.equal(f.calls.length, 0);
    assert.ok(f.messages.some(([kind, text]) => kind === 'error' && /蓝色.*分配产品主图/.test(text)));
});

test('一键批量与策划范围入口只提交勾选变体，全不选时不提交且给出反馈', async () => {
    for (const scope of ['all', 'planning']) {
        const input = variantFixture();
        input.parameter.metadata.productVariants[1].enabled = false;
        const f = await fixture(input.nodes, input.connections);
        const running = scope === 'all' ? f.api.generateAllConfigNodes() : f.api.generateConfigNodes([input.config.id]);
        try {
            assert.equal(f.calls.length, 1);
            assert.equal(f.calls[0].placement.productVariant.snapshot.id, 'red');
        } finally { f.gate.resolve(); await running; }
        f.calls.length = 0;
        input.parameter.metadata.productVariants[0].enabled = false;
        if (scope === 'all') await f.api.generateAllConfigNodes();
        else await f.api.generateConfigNodes([input.config.id]);
        assert.equal(f.calls.length, 0);
        assert.ok(f.messages.some(([, text]) => /没有已勾选/.test(text)));
    }
});
