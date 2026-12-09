import assert from 'node:assert/strict';
import test from 'node:test';
import { variantFixture, variantModules } from './产品变体生成夹具.mjs';
import { recoverGenerationResponse } from '../扩展功能/生成任务/本机任务响应恢复.mjs';

const confirmation = { id: 'brakes', label: '是否带刹车', question: '销售款是否带刹车？',
    kind: 'choice', unit: '', scope: 'shared', scopes: [], imageKeys: ['detail'], fallback: '未知时只展示可见脚轮。' };
const body = { chinese: '完整展示实物商品，保留白色外观、三层结构和参考图可见脚轮。', english: 'Show the complete actual product, preserving its white appearance, three-tier structure, and the casters visible in the reference.' };
const design = { chinese: '深棕异形大标题底板搭配米白文字、浴室图标及手绘放射短线。', english: 'Use a large irregular dark-brown heading panel with cream lettering, a bathroom icon, and short hand-drawn radiating strokes.' };
const conditions = [{ factId: 'brakes',
    unknown: { chinese: '只展示实拍可见脚轮，不宣称有刹车。', english: 'Show only the casters visible in the reference photograph without claiming brakes are present.' },
    yes: { chinese: '展示已确认带刹车的实拍脚轮。', english: 'Show the confirmed caster with brakes from the reference photograph.' },
    no: { chinese: '展示无刹车脚轮，不补造拨片。', english: 'Show the caster without brakes and do not invent a lever.' } }];
function planData() {
    return {
        protocolVersion: 'product-image-plan.v2',
        overview: { buyers: '买家', sellingPoints: '真实结构', concerns: '脚轮配置', consistency: '按实物', sequence: '先整体后细节' },
        style: '真实摄影与趣味设计', assumptions: [], pendingFacts: [], confirmations: [structuredClone(confirmation)],
        images: ['main', 'detail'].map((key, index) => ({
            key, kind: index ? 'carousel' : 'main', name: index ? '脚轮细节' : '主视觉',
            buyerQuestion: '实际商品如何？', evidence: '用户提供的产品照片', composition: '完整实物与自然柔光',
            constraints: '保留销售款结构与数量', copyLayout: '旧版说明不能覆盖设计片段', checks: '核对商品、文案及导出规格',
            delivery: { width: 1800, height: 2400, format: 'png', maxMB: 10 },
            prompt: { segments: [{ ...body, ...(index ? {
                chinese: `${body.chinese}{{fact:brakes}}`, english: `${body.english} {{fact:brakes}}`,
            } : {}) }], designSegments: [structuredClone(design)], conditions: index ? structuredClone(conditions) : [] },
            variants: {}, confirmationImageIds: [],
        })),
    };
}
function badPlan() {
    const result = planData();
    result.images[1].prompt.segments = [structuredClone(body)];
    result.images[1].prompt.conditions = [{ factId: 'brakes', unknown: structuredClone(conditions[0].unknown),
        known: { chinese: '根据{{fact:brakes}}确认答案显示拨片。', english: 'Show the lever based on the confirmed answer {{fact:brakes}}.' } }];
    return result;
}

function batchOutline(count) {
    const plan = planData();
    const images = Array.from({length:count}, (_,i) => {
        const {prompt, variants, ...image} = plan.images[0];
        return {...image,key:`plan-${i}`,designDirection:'无字商品核款图，保持参考图配色与留白'};
    });
    return {...plan, images, confirmations:[]};
}
const batchPatch = (start,end) => ({prompts:Array.from({length:end-start}, (_,i) => ({
    key:`plan-${start+i}`,variantId:null,prompt:{segments:[body],designSegments:[design],conditions:[]},
}))});
const framing = { chinese:'以俯拍柔光表现织物纹理。', english:'Use overhead soft light to bring out the fabric texture.' };
const sharedBatch = (start,end) => ({prompts:batchPatch(start,end).prompts.map(item => ({
    ...item, variantSlots:{segments:[0],designSegments:[]},
    prompt:{...item.prompt, segments:[{chinese:`${body.chinese}\n`,english:`${body.english}\n`}, framing]},
}))});
const variantPatch = (key,variantId) => ({key, variantId, patch:{segments:{0:{
    chinese:`仅使用 ${variantId}.jpg 的真实款式与纹样。`, english:`Use only the actual design and pattern visible in ${variantId}.jpg.`,
}}, designSegments:{}}});

const requestData = request => JSON.parse(request.messages[1].content[0].text);
const sharedResponse = (request, imageCount, rewrite, full) => {
    const data = requestData(request);
    if (!data.targets) return batchOutline(imageCount);
    if (data.targets[0].variantId === null) return {prompts:data.targets.map(({key}) => {
        const index = Number(key.slice(5));
        return sharedBatch(index,index+1).prompts[0];
    })};
    if (data.images[0].variantSlots) return {prompts:data.targets.map(({key,variantId}) =>
        key === rewrite?.key && variantId === rewrite.variantId ? {...rewrite,rewrite:true} : variantPatch(key,variantId))};
    assert.deepEqual(data.targets,[rewrite]);
    return {prompts:[full]};
};
function configureVariants(f, ids) {
    const {image,variant} = variantFixture();
    Object.assign(f.parameter.metadata, {
        productImagePlan: undefined, productVariants:ids.map((id,index)=>variant(id,`款式${index+1}`)),
        productMainImages:ids.map(id=>image(id,`${id}.jpg`)),
    });
}

test('自定义规则的每款一张主图把六个按款号命名的主图用途合为一张卡，各款正文保留原设计', async () => {
    const ids = ['34-01', '51-02', '13-03', '38-04', '43-05', '68-06'];
    let outlines = 0;
    const variantTargets = [];
    const f = fixture(request => {
        const {targets} = requestData(request);
        if (targets) {
            assert.equal(outlines, 1);
            variantTargets.push(...targets.flatMap(target => target.variantId || []));
            if (targets[0].variantId) {
                const [image] = requestData(request).images;
                assert.equal(image.name, '主图');
                return {prompts: targets.map(target => {
                    assert.equal(image.variantMainBriefs[target.variantId].composition, `${target.variantId} 专属构图`);
                    return {...batchPatch(0,1).prompts[0], ...target};
                })};
            }
            return sharedResponse(request, 1);
        }
        assert.match(request.messages[0].content, /每款要求 1 张主图/);
        assert.equal(f.operations.length, 0);
        outlines++;
        const outline = batchOutline(ids.length);
        outline.images.forEach((image, index) => {
            image.name = index % 2 === 0 ? `主图｜${ids[index]} 款式说明` : `${ids[index]} 主图`;
            image.composition = `${ids[index]} 专属构图`;
            image.delivery.width = 1152;
            image.delivery.height = 1536;
        });
        return outline;
    });
    configureVariants(f, ids);
    f.parameter.metadata.productVariants.forEach((variant, index) => { variant.name = ids[index]; });
    f.parameter.metadata.productPlatform = 'Wildberries';
    const {globalPlatformRules} = f.loader.load('Excel画布/平台规则全局状态.ts');
    await globalPlatformRules.initialize({
        getItem: () => JSON.stringify({version: 1, rules: {
            Wildberries: '主图/轮播图：共11张（主图1张、轮播图10张），1152 x 1536 px ，3 : 4 ，PNG ，单张小于10MB 。',
        }}),
    });
    await f.run({batched:true});
    assert.deepEqual(variantTargets.sort(), [...ids].sort());
    const mains = f.nodes.filter(node => !node.metadata.productPromptRetired && f.rules.promptDocument(node)?.kind === 'main');
    assert.equal(mains.length, 1);
    assert.equal(mains[0].title, '主图');
    assert.deepEqual(Object.keys(f.rules.promptDocument(mains[0]).variants).sort(), [...ids].sort());
});

test('继续策划会先重新解析已保存的单款主图方案，沿用提纲任务身份', async () => {
    const outline = batchOutline(1);
    outline.images[0].name = '主图';
    const f = fixture(request => {
        if (request.recoverOnly) {
            assert.equal(request.previous.taskId, 'task-1');
            assert.deepEqual(request.messages[1].content, []);
            return outline;
        }
        return sharedResponse(request, 1);
    });
    configureVariants(f, ['red', 'blue']);
    const rules = f.loader.load('Excel画布/平台规则全局状态.ts');
    await rules.globalPlatformRules.initialize({
        getItem: () => JSON.stringify({version: 1, rules: {Wildberries: '主图1张。'}}),
    });
    f.parameter.metadata.productPlatform = 'Wildberries';
    await f.run({batched:true});
    const saved = f.snapshots.find(snapshot => snapshot.nodes.find(node => node.id === 'parameter')
        .metadata.gatewayGenerationReceipts?.some(receipt => receipt.taskId === 'task-1'));
    const metadata = structuredClone(saved.nodes.find(node => node.id === 'parameter').metadata);
    delete metadata.productPlanningCandidate;
    const resumed = fixture(request => {
        if (request.scope.slotId !== 'product-image-plan-outline') return sharedResponse(request, 1);
        assert.equal(request.previous.taskId, 'task-1');
        assert.equal(request.recoverOnly, true);
        assert.equal(request.messages[1].content.length, 0);
        return outline;
    });
    await resumed.loader.load('Excel画布/平台规则全局状态.ts').globalPlatformRules.initialize({
        getItem: () => JSON.stringify({version: 1, rules: {Wildberries: '主图1张。'}}),
    });
    resumed.parameter.metadata = metadata;
    await resumed.run({batched:true});
    assert.equal(resumed.operations.length, 1);
    assert.equal(resumed.requests.filter(request => request.scope.slotId === 'product-image-plan-outline').length, 1);
});

test('17张图和6个变体：九组并行，一次点击组装102份；断线原任务续跑，仅特殊图重写', {timeout:10000}, async () => {
    const ids = ['item-a', 'item-b', 'item-c', 'item-d', 'item-e', 'item-f'];
    const rewrite = {key:'plan-0',variantId:'item-f'};
    const full = {...batchPatch(0,1).prompts[0], ...rewrite, prompt:{
        segments:[{chinese:'独立用 item-f.jpg 展示扣合及折叠机构。', english:'Show the clasp and folding action based exclusively on item-f.jpg.'}],
        designSegments:[design],conditions:[],
    }};
    const allStarted = Promise.withResolvers(), firstPatchStarted = Promise.withResolvers();
    const bases = new Set();
    let interruptedTask, interruptedRequest;
    const firstSlot = 'product-image-plan-group:1';
    const f = fixture(request => sharedResponse(request,17,rewrite,full), {
        async beforeApply(_index, request, _current, taskId) {
            const data = requestData(request), slot = request.scope.slotId;
            if (!data.targets) return;
            if (data.targets[0].variantId === null) {
                bases.add(slot);
                if (bases.size === 9) allStarted.resolve();
                await (slot === firstSlot ? allStarted.promise : firstPatchStarted.promise);
            } else if (slot === firstSlot && data.images[0].variantSlots && !interruptedTask) {
                assert.equal(bases.size,9);
                interruptedTask = taskId;
                interruptedRequest = request;
                firstPatchStarted.resolve();
                throw Object.assign(Error('差异稿连接中断'), {code:'generation_connection_unknown'});
            }
        },
        resumeTask(_index, request) {
            if (interruptedRequest && request.scope.slotId === firstSlot && requestData(request).images[0].variantSlots) {
                assert.equal(request.previous.taskId,interruptedTask);
                assert.deepEqual(request.messages,interruptedRequest.messages);
                return interruptedTask;
            }
        },
    });
    configureVariants(f,ids);
    const progress = [];
    await f.run({batched:true,onRepairProgress:value=>progress.push(value)});
    assert.equal(f.requests.length,21, '整套规划、9 组底稿和差异稿、单图重写及原身份恢复');
    assert.equal(f.operations.length,1);
    assert.deepEqual(progress.at(-1),{total:102,completed:102,base:{total:17,completed:17}});
    assert.ok(progress.some(({base,completed}) => base?.completed > 0 && completed === 0));
    assert.match(f.requests[0].messages[0].content,/共用规则只放整套概览/);
    assert.ok(progress.every(({total,completed}) => total === 102 && completed >= 0));
    assert.ok(progress.every(({completed},i) => i === 0 || completed >= progress[i-1].completed));
    assert.ok(f.phases.includes('writing-base'));
    assert.ok(f.phases.includes('writing-variants'));
    const cards = f.nodes.flatMap(node => node.metadata.productImagePrompt ? [node.metadata.productImagePrompt] : []);
    assert.equal(cards.length,17);
    for (const card of cards) for (const id of ids) {
        const pair = card.variants[id];
        for (const other of ids) assert.equal(pair.chinese.includes(`${other}.jpg`),other === id);
        assert.ok(pair.english.includes(`${id}.jpg`));
        assert.ok(pair.english.endsWith(design.english));
        assert.equal(pair.english.includes(framing.english),card.key !== rewrite.key || id !== rewrite.variantId);
        if (card.key !== rewrite.key || id !== rewrite.variantId) assert.ok(pair.english.includes(`.\n${framing.english}`));
    }
    const recovery = f.loader.load('Excel画布/商品策划恢复入口.ts').productPlanningRecovery;
    assert.equal(recovery(f.parameter),undefined);
});

test('六组遇到上游429后自动降低新请求并发；一次启动仍全部落卡', {timeout:10000}, async () => {
    const allStarted = Promise.withResolvers();
    let bases = 0, had429 = false, active = 0, peak = 0;
    const f = fixture(request => sharedResponse(request,12),{
        async beforeApply(_index,request) {
            const data = requestData(request);
            if (!data.targets) return;
            if (data.targets[0].variantId === null && bases < 6) {
                if (++bases === 6) allStarted.resolve();
                await allStarted.promise;
                if (request.scope.slotId.endsWith(':1')) {
                    had429 = true;
                    throw Object.assign(Error('限流'),{status:429,code:'generation_retryable_failure'});
                }
                return;
            }
            assert.equal(had429,true);
            peak = Math.max(peak,++active);
            await new Promise(resolve=>setTimeout(resolve,40));
            active--;
        },
    });
    configureVariants(f,['red','blue','green','white','black','purple']);
    await f.run({batched:true});
    assert.equal(had429,true);
    assert.ok(peak > 1 && peak <= 3, `限流后在途 ${peak}`);
    assert.equal(f.operations.length,1);
    assert.equal(f.parameter.metadata.productImagePlan.imageCount,12);
});

test('本组变体提示词漏填片段时，自动带着校验原因修正并一次落卡', async () => {
    const slot = 'product-image-plan-group:1';
    let invalidTargets;
    let repaired = false;
    const f = fixture(request => {
        const response = sharedResponse(request, 12);
        const data = requestData(request);
        const messages = request.messages[1].content;
        if (request.scope.slotId !== slot || !data.targets[0].variantId) {
            assert.equal(messages.some(part => part.text?.includes('previousValidationError')), false);
            return response;
        }
        if (!invalidTargets) {
            invalidTargets = data.targets;
            response.prompts[0].patch.segments = {};
        } else {
            assert.equal(repaired, false);
            repaired = true;
            assert.deepEqual(data.targets, invalidTargets);
            const {previousValidationError} = JSON.parse(messages.at(-1).text);
            const {key, variantId} = invalidTargets[0];
            assert.ok(previousValidationError.includes(`图片 ${key} / 变体 ${variantId}`));
            assert.match(previousValidationError, /patch\.segments.*\[0\]/);
        }
        return response;
    });
    configureVariants(f, ['red', 'blue', 'green', 'white', 'black', 'purple']);
    await f.run({batched:true});
    assert.equal(repaired, true);
    assert.equal(f.requests.filter(request => request.scope.slotId === 'product-image-plan-outline').length, 1);
    assert.ok(f.phases.includes('repairing'));
    assert.equal(f.operations.length, 1);
    assert.equal(f.parameter.metadata.productImagePlan.imageCount, 12);
});

test('17张图和6种变体中出现错编号与重复编号时，只补写未保存的目标', async () => {
    const slot = 'product-image-plan-group:1';
    let missing;
    let variantCalls = 0;
    const progress = [];
    const f = fixture(request => {
        const response = sharedResponse(request, 17);
        const data = requestData(request);
        if (request.scope.slotId !== slot || !data.targets[0].variantId) return response;
        variantCalls++;
        if (variantCalls === 1) {
            missing = data.targets.slice(0, 2);
            response.prompts[0].variantId = 'unknown-variant';
            response.prompts.push(structuredClone(response.prompts[1]));
        } else {
            assert.deepEqual(data.targets, missing);
        }
        return response;
    });
    configureVariants(f, ['red', 'blue', 'green', 'white', 'black', 'purple']);
    await f.run({batched:true,onRepairProgress:value => progress.push(value)});
    assert.equal(variantCalls, 2);
    assert.equal(f.requests.filter(request => request.scope.slotId === 'product-image-plan-outline').length, 1);
    assert.equal(f.operations.length, 1);
    assert.deepEqual(progress.at(-1), {total:102,completed:102,base:{total:17,completed:17}});
});

test('变体组连续漏掉必填设计片段时，只对遗漏目标独立写全文', async t => {
    const schedule = globalThis.setTimeout;
    t.mock.method(globalThis, 'setTimeout', callback => schedule(callback, 0));
    const ids = ['red', 'blue', 'green', 'white', 'black', 'purple'];
    const slot = 'product-image-plan-group:1';
    let missing, patches = 0, rewrites = 0;
    const f = fixture(request => {
        const {targets, images} = requestData(request);
        if (!targets) return batchOutline(17);
        if (targets[0].variantId === null) {
            return {prompts:targets.map(({key}) => {
                const index = Number(key.slice(5));
                const base = sharedBatch(index,index+1).prompts[0];
                base.variantSlots.designSegments = [0];
                return base;
            })};
        }
        if (!images[0].variantSlots) {
            assert.equal(request.scope.slotId, slot);
            assert.deepEqual(targets, [missing]);
            rewrites++;
            return {prompts:targets.map(target => ({...batchPatch(0,1).prompts[0], ...target}))};
        }
        const prompts = targets.map(({key, variantId}) => {
            const entry = variantPatch(key, variantId);
            entry.patch.designSegments = {0:design};
            return entry;
        });
        if (request.scope.slotId === slot) {
            patches++;
            missing ??= targets[0];
            assert.ok(request.messages[0].content.includes(JSON.stringify({...missing, segments:[0], designSegments:[0]})));
            if (patches === 2) assert.match(request.messages[1].content.at(-1).text, /patch\.designSegments/);
            delete prompts[0].patch.designSegments;
        }
        return {prompts};
    });
    configureVariants(f, ids);
    await f.run({batched:true});
    assert.equal(patches, 2);
    assert.equal(rewrites, 1);
    assert.equal(f.operations.length, 1);
    assert.equal(f.parameter.metadata.productImagePlan.imageCount, 17);
});

test('同批持续返回损坏的 JSON 时在限定次数后停止并保留进度', async t => {
    const schedule = globalThis.setTimeout;
    t.mock.method(globalThis, 'setTimeout', callback => schedule(callback, 0));
    const f = fixture([batchOutline(3), ...Array(6).fill('{')]);
    f.parameter.metadata.productImagePlan = undefined;
    await assert.rejects(f.run({batched:true}), error => {
        assert.match(error.message, /自动重试已达上限/);
        assert.match(error.cause.message, /本批提示词未通过检查.*可解析的闭合 JSON/);
        return true;
    });
    assert.equal(f.requests.length, 7);
    assert.ok(f.parameter.metadata.productPlanningCandidate.batches);
    assert.equal(f.operations.length, 0);
});

test('一组结果不明时其余组照常保存，继续策划只取未完成那组的原任务', async () => {
    const slot = 'product-image-plan-group:2';
    let stalledTask, resuming = false;
    const f = fixture(request => sharedResponse(request,3),{
        beforeApply(_index,request,_current,taskId) {
            if (!resuming && request.scope.slotId === slot && requestData(request).targets[0].variantId) {
                stalledTask = taskId;
                throw Object.assign(Error('上游结果未核实'),{code:'generation_result_unknown'});
            }
        },
        resumeTask(_index,request) {
            if (resuming) {
                assert.equal(request.scope.slotId,slot);
                assert.equal(request.previous.taskId,stalledTask);
                return stalledTask;
            }
        },
    });
    configureVariants(f,['red','blue','green','white','black','purple']);
    await assert.rejects(f.run({batched:true}), /上游结果未核实/);
    assert.equal(f.requests.length,5);
    assert.equal(f.operations.length,0);
    assert.equal(f.parameter.metadata.productPlanningTask.unconfirmedTaskId,stalledTask);
    const recovery = f.loader.load('Excel画布/商品策划恢复入口.ts').productPlanningRecovery;
    assert.deepEqual(recovery(f.parameter).progress,{total:18,completed:12,base:{total:3,completed:3}});
    resuming = true;
    await f.run({batched:true});
    assert.equal(f.requests.length,6);
    assert.equal(f.operations.length,1);
    assert.equal(recovery(f.parameter),undefined);
});

test('自适应按图片和变体工作量分组，切片稳定并给中转留出余量', () => {
    const {productPlanningGroups} = variantModules().load('Excel画布/商品策划分批.ts');
    const outline = batchOutline(17);
    const groups = (count, value = outline) => productPlanningGroups(JSON.stringify(value),count);
    const legacy = groups(undefined);
    const adaptive = groups(6);
    assert.equal(groups(0).length,2);
    assert.equal(groups(2,batchOutline(3)).length,1);
    assert.equal(groups(20,batchOutline(40)).length,12);
    assert.equal(adaptive.length,9);
    assert.equal(Math.max(...legacy.map(group => group.keys.size)),3);
    assert.equal(Math.max(...adaptive.map(group => group.keys.size)),2);
    assert.deepEqual(adaptive.flatMap(group => [...group.keys]).sort(), outline.images.map(image=>image.key).sort());
    const saved = structuredClone(outline);
    saved.images[0].prompt = {segments:[body]};
    saved.images[0].variants = {red:{segments:[body]}};
    assert.deepEqual(groups(6,saved),adaptive);
    for (const image of saved.images) image.designDirection = '重点构图'.repeat(200);
    assert.equal(groups(6,saved).length,12);
});

test('首轮由程序保留待确认定义和用户答案，只采用模型提供的新图片关联', async () => {
    const outline = batchOutline(2);
    outline.pendingFacts = [' ', '\n', {...confirmation, question:'是否附带原装包装？'}];
    outline.confirmations = [{...confirmation, label:'误改标题', question:'误改问题', scope:'variant', imageKeys:['plan-1']}];
    const draft = batchPatch(0,2);
    const f = fixture([outline,draft],{
        beforeRequest(index,request) {
            if (!index) return assert.match(request.messages[0].content,/只返回.*原ID/);
            const data = requestData(request);
            assert.deepEqual(data.confirmations,[{...confirmation,imageKeys:['plan-1']}]);
            assert.equal(data.confirmationInputs[0].answers[0].value,'yes');
            assert.deepEqual(data.confirmationInputs[0].imageKeys,['plan-1']);
        },
    });
    const {confirmationAnswer, confirmationAnswerPatch} = f.loader.load('Excel画布/商品待确认规则.ts');
    const metadata = f.parameter.metadata;
    Object.assign(metadata, confirmationAnswerPatch(metadata, confirmation, undefined, {value:'yes'}));
    await f.run({batched:true});
    assert.equal(f.requests.length,2);
    assert.equal(f.operations.length,1);
    assert.deepEqual(f.parameter.metadata.productImagePlan.confirmations[0],{...confirmation,imageKeys:['plan-1']});
    assert.deepEqual(f.parameter.metadata.productImagePlan.pendingFacts,['是否附带原装包装？']);
    assert.equal(confirmationAnswer(f.parameter.metadata, confirmation)?.value,'yes');
});

test('缺省关联仅沿用仍存在的编号，未知关联与不完整的新定义仍拒绝', () => {
    const load = variantModules().load;
    const {productPlanningOutline} = load('Excel画布/商品策划分批.ts');
    const {parseProductImagePlan} = load('Excel画布/商品提示词规则.ts');
    const outline = batchOutline(2);
    outline.confirmations = undefined;
    const saved = {...confirmation,imageKeys:['plan-0','retired']};
    const normalize = () => JSON.parse(productPlanningOutline(JSON.stringify(outline),parseProductImagePlan,false,[saved]));
    assert.deepEqual(normalize().confirmations,[{...saved,imageKeys:['plan-0']}]);
    outline.confirmations = [{id:confirmation.id,imageKeys:['not-an-image']}];
    assert.throws(normalize,/待确认/);
    outline.confirmations = [{id:'new-fact',imageKeys:['plan-0']}];
    assert.throws(normalize,/待确认/);
});

test('无变体的大方案也并行写全文，一次保存所有提示词卡片', async () => {
    let active = 0, peak = 0;
    const f = fixture(request => {
        const data = requestData(request);
        if (!data.targets) return batchOutline(17);
        return {prompts:data.targets.map(({key,variantId}) => {
            assert.equal(variantId,null);
            const index = Number(key.slice(5));
            return batchPatch(index,index+1).prompts[0];
        })};
    },{
        async beforeApply(_index,request) {
            if (!requestData(request).targets) return;
            peak = Math.max(peak, ++active);
            await new Promise(resolve=>setTimeout(resolve,30));
            active--;
        },
    });
    f.parameter.metadata.productImagePlan = undefined;
    await f.run({batched:true});
    assert.equal(peak,2);
    assert.equal(f.requests.length,3);
    assert.equal(f.operations.length,1);
    assert.equal(f.parameter.metadata.productImagePlan.imageCount,17);
});

test('变体差异稿保留数量变量，配件图片仍由用户确认', () => {
    const {productPlanningOutline, productPlanningBatch} = variantModules().load('Excel画布/商品策划分批.ts');
    const plan = batchOutline(1);
    const clipCount = {...confirmation, id:'clip-count', kind:'number', imageKeys:['plan-0']};
    const accessories = {...clipCount, id:'included-accessories', kind:'image'};
    plan.confirmations = [clipCount, accessories];
    const outline = productPlanningOutline(JSON.stringify(plan), () => {}, true);
    const base = sharedBatch(0,1);
    const branch = {factId:'clip-count', unknown:body, known:{chinese:'展示 {{value}} 个夹子。', english:'Show {{value}} clips.'}};
    base.prompts[0].prompt.segments[0] = {chinese:`${body.chinese} {{fact:clip-count}}`, english:`${body.english} {{fact:clip-count}}`};
    base.prompts[0].prompt.conditions = [branch];
    const snapshot = productPlanningBatch(outline,['red']).merge(JSON.stringify(base));
    const entry = variantPatch('plan-0','red');
    entry.patch.segments[0].chinese += ' {{fact:included-accessories}}';
    entry.patch.segments[0].english += ' {{fact:included-accessories}}';
    entry.patch.conditions = [{factId:'included-accessories',unknown:body}];
    const merged = JSON.parse(productPlanningBatch(snapshot,['red']).merge(JSON.stringify({prompts:[entry]}),true));
    const prompt = merged.images[0].variants.red;
    assert.deepEqual(prompt.conditions,[branch]);
    assert.match(prompt.segments[0].chinese, /\{\{fact:clip-count\}\}/);
    assert.match(prompt.segments[0].english, /\{\{fact:clip-count\}\}/);
    assert.doesNotMatch(JSON.stringify(prompt), /included-accessories/);
    assert.ok(merged.confirmations.some(field => field.id === 'included-accessories'));
});

test('差异稿不能漏掉产品段落、覆盖共用摄影或返回其他变体', () => {
    const {productPlanningOutline, productPlanningBatch} = variantModules().load('Excel画布/商品策划分批.ts');
    const outline = productPlanningOutline(JSON.stringify(batchOutline(1)), () => {}, true);
    const base = productPlanningBatch(outline, ['red']);
    const checkpoint = base.merge(JSON.stringify(sharedBatch(0,1)));
    const batch = productPlanningBatch(checkpoint,['red']);
    assert.equal(batch.completed,0);
    const entry = variantPatch('plan-0','red');
    assert.throws(() => batch.merge(JSON.stringify({prompts:[{...entry, patch:{}}]})), /完整提示词/);
    assert.throws(() => batch.merge(JSON.stringify({prompts:[{...entry, patch:{segments:{...entry.patch.segments, 1:framing}}}]})), /完整提示词/);
    assert.throws(() => batch.merge(JSON.stringify({prompts:[{...entry, variantId:'blue'}]})), /完整提示词/);
    assert.equal(productPlanningBatch(batch.merge(JSON.stringify({prompts:[entry]})),['red']).completed,1);
});

test('已有的逐款全文任务沿用旧请求源和进度，不切换到底稿模式', async () => {
    const {image,variant} = variantFixture();
    const f = fixture([{prompts:[batchPatch(0,1).prompts[0], {...batchPatch(0,1).prompts[0],variantId:'red'}]}]);
    const metadata = f.parameter.metadata;
    metadata.productImagePlan = undefined;
    metadata.productVariants = [variant('red','红色')];
    metadata.productMainImages = [image('red','red.jpg')];
    const {productPlanningRequestKey} = f.loader.load('Excel画布/商品策划协议恢复.ts');
    const {productPlanningOutline,PRODUCT_OUTLINE_OUTPUT,PRODUCT_BATCH_ROLE} = f.loader.load('Excel画布/商品策划分批.ts');
    const {PRODUCT_PLANNING_OUTPUT} = f.loader.load('Excel画布/商品视觉策划指令.ts');
    const {imagePlanningSystemPrompt} = f.loader.load('系统提示词/分类提示词规则.ts');
    const {productPlanningRequirements} = f.loader.load('Excel画布/商品策划任务规则.ts');
    const {confirmationPlanInputs} = f.loader.load('Excel画布/商品待确认提示词.ts');
    const promptSnapshot = JSON.stringify(f.prompts.map(node => [node.id,f.rules.promptDocument(node),node.metadata.productPromptRetired]));
    const requestKey = await productPlanningRequestKey([
        f.rules.planningFingerprint(metadata), JSON.stringify(confirmationPlanInputs(metadata)), promptSnapshot,
        imagePlanningSystemPrompt({imageModel:'synthetic-image', model:'synthetic-text'}), PRODUCT_PLANNING_OUTPUT,
        PRODUCT_OUTLINE_OUTPUT, PRODUCT_BATCH_ROLE, productPlanningRequirements(metadata),
    ]);
    const task = {slotId:'product-image-plan-outline',taskId:'task-1'};
    Object.assign(metadata,{
        gatewayGenerationTasks:[task],
        gatewayGenerationReceipts:[{taskId:task.taskId,responseHash:'original-hash'}],
        productPlanningTaskSources:{[task.slotId]:requestKey},
        productPlanningCandidate:{...task,requestKey,issues:[],batches:{total:2,completed:0},
            response:productPlanningOutline(JSON.stringify(batchOutline(1)),()=>{})},
    });
    await f.run({batched:true});
    assert.equal(f.requests.length,1);
    assert.deepEqual(JSON.parse(f.requests[0].messages[1].content[0].text).targets.map(x=>x.variantId),[null,'red']);
    assert.equal(f.operations.length,1);
});

test('升级前的六组策划恢复时保留原分组及请求ID', async () => {
    const ids = ['red','blue','green','white','black','purple'];
    const f = fixture(request => sharedResponse(request,17), {
        resumeTask(_index,request) {
            if (request.scope.slotId !== 'product-image-plan-group:1' || requestData(request).targets[0].variantId) return;
            assert.equal(request.previous.taskId,'task-in-flight');
            assert.deepEqual(requestData(request).targets.map(item=>item.key),['plan-0','plan-1']);
            return 'task-in-flight';
        },
    });
    configureVariants(f,ids);
    const metadata = f.parameter.metadata;
    const {productPlanningRequestKey} = f.loader.load('Excel画布/商品策划协议恢复.ts');
    const {productPlanningOutline,PRODUCT_OUTLINE_OUTPUT,PRODUCT_BATCH_ROLE,PRODUCT_SHARED_BASE_ROLE,PRODUCT_VARIANT_PATCH_ROLE} =
        f.loader.load('Excel画布/商品策划分批.ts');
    const {PRODUCT_PLANNING_OUTPUT} = f.loader.load('Excel画布/商品视觉策划指令.ts');
    const {imagePlanningSystemPrompt} = f.loader.load('系统提示词/分类提示词规则.ts');
    const {productPlanningRequirements} = f.loader.load('Excel画布/商品策划任务规则.ts');
    const {confirmationPlanInputs} = f.loader.load('Excel画布/商品待确认提示词.ts');
    const shared = await productPlanningRequestKey([
        f.rules.planningFingerprint(metadata), JSON.stringify(confirmationPlanInputs(metadata)),
        JSON.stringify(f.prompts.map(node => [node.id,f.rules.promptDocument(node),node.metadata.productPromptRetired])),
        imagePlanningSystemPrompt({imageModel:'synthetic-image',model:'synthetic-text'}), PRODUCT_PLANNING_OUTPUT,
        PRODUCT_OUTLINE_OUTPUT, PRODUCT_BATCH_ROLE, productPlanningRequirements(metadata), PRODUCT_SHARED_BASE_ROLE, PRODUCT_VARIANT_PATCH_ROLE,
    ]);
    const requestKey = await productPlanningRequestKey([shared,'parallel-image-groups-v1']);
    const outline = {slotId:'product-image-plan-outline',taskId:'task-outline'};
    const pending = {slotId:'product-image-plan-group:1',taskId:'task-in-flight'};
    Object.assign(metadata,{
        gatewayGenerationTasks:[outline,pending],
        gatewayGenerationReceipts:[{taskId:outline.taskId,responseHash:'original-hash'}],
        productPlanningTaskSources:{[outline.slotId]:requestKey,[pending.slotId]:requestKey},
        productPlanningCandidate:{...outline,requestKey,issues:[],batches:{total:102,completed:0},
            response:productPlanningOutline(JSON.stringify(batchOutline(17)),()=>{},true)},
    });
    await f.run({batched:true});
    assert.equal(f.requests.length,12);
    assert.equal(new Set(f.requests.map(value=>value.scope.slotId)).size,6);
    assert.equal(f.operations.length,1);
});

test('一次点击自动定方案和分批写正文；每批确认保存后才提下一批', async () => {
    const f = fixture([batchOutline(12),batchPatch(0,10),batchPatch(10,12)], {
        beforeRequest(index,request,current) {
            const content=JSON.parse(request.messages[1].content[0].text);
            if (!index) {
                assert.match(request.messages[0].content,/不写任何最终双语提示词/);
                assert.ok(content.previousImages);
                return;
            }
            assert.deepEqual(content.targets.map(target=>target.key),
                batchPatch(...(index===1 ? [0,10] : [10,12])).prompts.map(item=>item.key));
            const before=current.snapshots.at(-1);
            assert.equal(before.persisted,true);
            assert.equal(before.nodes[0].metadata.productPlanningCandidate.batches.completed,index===1?0:10);
            assert.equal(current.operations.length,0);
        },
    });
    f.parameter.metadata.productImagePlan = undefined;
    const progress=[];
    await f.run({batched:true,onRepairProgress:value=>progress.push(value)});
    assert.deepEqual(f.requests.map(value=>value.scope.slotId),['product-image-plan-outline','product-image-plan-batch','product-image-plan-batch']);
    assert.deepEqual(progress,[{total:12,completed:0},{total:12,completed:10},{total:12,completed:12}]);
    assert.equal(f.operations.length,1);
    assert.equal(f.parameter.metadata.productImagePlan.imageCount,12);
    assert.equal(f.parameter.metadata.productPlanningCandidate,undefined);
    assert.equal(f.phases.at(-1),'ready');
});

test('一次点击后续批次断线会自动恢复原任务，不重发提纲或已写正文', async () => {
    let interruptedTask;
    const f=fixture([batchOutline(12),batchPatch(0,10),batchPatch(10,12)],{
        beforeApply(index, _request, current) {
            if (index === 2) {
                interruptedTask = current.parameter.metadata.gatewayGenerationTasks.at(-1).taskId;
                throw Object.assign(Error('模拟提交后连接中断'), {code:'generation_connection_unknown'});
            }
        },
        resumeTask(index, request) {
            if (index === 3) {
                assert.equal(request.previous.taskId, interruptedTask);
                assert.equal(f.parameter.metadata.productPlanningCandidate.batches.completed,10);
                assert.equal(f.operations.length,0);
                return interruptedTask;
            }
        },
    });
    f.parameter.metadata.productImagePlan=undefined;
    await f.run({batched:true});
    assert.ok(f.phases.includes('reconnecting'));
    assert.equal(f.requests.length,4);
    assert.deepEqual(JSON.parse(f.requests.at(-1).messages[1].content[0].text).targets.map(x=>x.key),['plan-10','plan-11']);
    assert.equal(f.operations.length,1);
});

test('同一图片的通用与各变体正文单独分配，已交付项不重写', () => {
    const {productPlanningOutline, productPlanningBatch} = variantModules().load('Excel画布/商品策划分批.ts');
    const snapshot = productPlanningOutline(JSON.stringify(batchOutline(3)), () => {});
    const batch = productPlanningBatch(snapshot, ['red', 'blue']);
    assert.equal(batch.total, 9);
    assert.deepEqual(batch.scope.slice(0,3).map(({key,variantId}) => [key,variantId]), [
        ['plan-0',null],['plan-0','red'],['plan-0','blue'],
    ]);
    const red = {...batchPatch(0,1).prompts[0], variantId:'red'};
    assert.throws(() => batch.merge(JSON.stringify({prompts:[red,{...red, variantId:'unselected'}]})), /完整提示词/);
    const next = productPlanningBatch(batch.merge(JSON.stringify({prompts:[red]})), ['red', 'blue']);
    assert.equal(next.completed, 1);
    assert.ok(next.scope.some(item => item.key === red.key && item.variantId === 'blue'));
    assert.ok(!next.scope.some(item => item.key === red.key && item.variantId === 'red'));
});

test('最终卡片保存失败后自动完成保存，不重新请求或重复建卡', async () => {
    let failed = false;
    const f = fixture([batchOutline(3), batchPatch(0,3)], {
        save(_count, current) {
            if (!failed && current.operations.length) { failed = true; return false; }
            return true;
        },
    });
    f.parameter.metadata.productImagePlan = undefined;
    await f.run({batched:true});
    assert.equal(failed, true);
    assert.ok(f.phases.includes('reconnecting'));
    assert.equal(f.requests.length, 2);
    assert.equal(f.operations.length, 1);
    assert.equal(f.phases.at(-1), 'ready');
});

test('不能确认上游是否已完成时，不自动提交新批次', async () => {
    const f = fixture([batchOutline(3)], {
        beforeApply(index) {
            if (index === 1) throw Object.assign(Error('上游结果未核实'), {code:'generation_result_unknown'});
        },
    });
    f.parameter.metadata.productImagePlan = undefined;
    await assert.rejects(f.run({batched:true}), /上游结果未核实/);
    assert.equal(f.requests.length, 2);
    assert.equal(f.operations.length, 0);
    assert.equal(f.phases.includes('reconnecting'), false);
});

test('已结束但结果缺失的批次自动补跑，其他进度保留', async () => {
    let previousId;
    const f = fixture([batchOutline(3), batchPatch(0,3)], {
        beforeRequest(index, request) {
            if (index < 2) return;
            assert.equal(request.previous.taskId, previousId);
            const missing = {id:previousId, state:'failed', reason:'upstream_result_missing'};
            assert.equal(request.canRetryFailure({...missing, state:'uncertain'}, true), false);
            assert.equal(request.canRetryFailure(missing, true), true);
            assert.equal(request.canRetryFailure(missing, true), true);
            assert.equal(request.canRetryFailure({...missing, id:'another-task'}, false), index === 2);
            if (index === 3) assert.equal(request.canRetryFailure({...missing, id:'another-task'}, true), false);
        },
        beforeApply(index, request, _current, id) {
            if (index !== 1 && index !== 2) return;
            previousId = id;
            assert.equal(request.canRetryFailure({id, state:'failed', reason:'upstream_result_missing'}, false), true);
            throw Object.assign(Error('结果缺失'), {code:'generation_retryable_failure'});
        },
    });
    f.parameter.metadata.productImagePlan = undefined;
    await f.run({batched:true});
    assert.equal(f.requests.length, 4);
    assert.ok(f.requests.slice(1).every(request => request.scope.slotId === f.requests[1].scope.slotId));
    assert.equal(f.operations.length, 1);
    assert.ok(f.phases.includes('reconnecting'));
    assert.equal(f.phases.at(-1), 'ready');
});

test('未确认状态的提纲仍需用户明确确认后才能重新提交', async () => {
    let previousId;
    const f = fixture([batchOutline(3),batchPatch(0,3)], {
        beforeRequest(_index, request) {
            if (!request.previous || request.scope.slotId !== 'product-image-plan-outline') return;
            const unknown = {id:previousId,reason:'upstream_result_missing'};
            assert.equal(request.canRetryFailure(unknown,false),false);
            if (!request.canRetryFailure(unknown,true))
                throw Object.assign(Error('上游结果未核实'),{code:'generation_result_unknown'});
            assert.equal(request.canRetryFailure({...unknown,id:'other-task'},true),false);
        },
        beforeApply(index, _request, _current, id) {
            if (index !== 0) return;
            previousId = id;
            throw Object.assign(Error('上游结果未核实'),{code:'generation_result_unknown'});
        },
    });
    await assert.rejects(f.run({batched:true}), {code:'generation_result_unknown'});
    await assert.rejects(f.run({batched:true,confirmedRetryTaskId:'other-task'}), {code:'generation_result_unknown'});
    assert.equal(f.parameter.metadata.productPlanningTask.unconfirmedTaskId,previousId);
    assert.equal(f.operations.length,0);
    await f.run({batched:true,confirmedRetryTaskId:previousId});
    assert.equal(f.operations.length,1);
    assert.equal(f.parameter.metadata.productImagePlan.imageCount,3);
});

test('上游明确限流时自动补跑当前批，不重跑提纲', async () => {
    const f = fixture([batchOutline(3), batchPatch(0,3)], {
        beforeApply(index, request) {
            if (index !== 1) return;
            assert.equal(request.canRetryFailure({reason:'upstream_http_error',result:{status:429}}, false), true);
            assert.equal(request.canRetryFailure({reason:'upstream_http_error',result:{status:504}}, false), false);
            throw Object.assign(Error('限流'), {code:'generation_retryable_failure'});
        },
    });
    f.parameter.metadata.productImagePlan = undefined;
    await f.run({batched:true});
    assert.deepEqual(f.requests.map(request => request.scope.slotId),
        ['product-image-plan-outline','product-image-plan-batch','product-image-plan-batch']);
    assert.equal(f.operations.length, 1);
});

test('同一批持续限流时最多重试五次，保留提纲供下次继续', async t => {
    const schedule = globalThis.setTimeout;
    const delays = [];
    t.mock.method(globalThis, 'setTimeout', (callback, milliseconds) => {
        delays.push(milliseconds);
        return schedule(callback, 0);
    });
    const f = fixture([batchOutline(3), batchPatch(0,3)], {
        beforeApply(index) {
            if (index >= 1 && index <= 6)
                throw Object.assign(Error('限流'), {code:'generation_retryable_failure'});
        },
    });
    f.parameter.metadata.productImagePlan = undefined;
    await assert.rejects(f.run({batched:true}), /自动重试已达上限/);
    assert.equal(f.requests.length, 7);
    assert.deepEqual(delays, [1000, 2000, 4000, 8000, 16000]);
    assert.equal(f.phases.filter(phase => phase === 'reconnecting').length, 5);
    assert.ok(f.parameter.metadata.productPlanningCandidate.batches);
    assert.equal(f.operations.length, 0);
    await f.run({batched:true});
    assert.equal(f.requests.length, 8);
    assert.equal(f.requests[7].scope.slotId, f.requests[6].scope.slotId);
    assert.equal(f.operations.length, 1);
});

test('持续无法读取原任务时停止重连，保留原任务身份', async t => {
    const schedule = globalThis.setTimeout;
    t.mock.method(globalThis, 'setTimeout', callback => schedule(callback, 0));
    let queries = 0, savedTaskId;
    const f = fixture([batchOutline(3)], {
        async beforeApply(index, request, _current, id) {
            if (index !== 1) return;
            savedTaskId = id;
            await recoverGenerationResponse(() => {
                queries++;
                throw Object.assign(Error('本机服务断开'), {code:'generation_connection_unknown'});
            }, {signal:request.signal, wait:request.retryWait});
        },
    });
    f.parameter.metadata.productImagePlan = undefined;
    await assert.rejects(f.run({batched:true}), /自动重试已达上限/);
    assert.equal(queries, 6);
    assert.equal(f.requests.length, 2);
    assert.equal(f.phases.filter(phase => phase === 'reconnecting').length, 5);
    assert.ok(f.parameter.metadata.gatewayGenerationTasks.some(task => task.taskId === savedTaskId));
    assert.equal(f.operations.length, 0);
});

function fixture(responses, hooks = {}) {
    const base = variantFixture();
    Object.assign(base.parameter.metadata, { productPlatform: '未指定', productVariants: undefined, productSharedImageIds: undefined,
        productImagePlan: { pendingFacts: [], confirmations: [structuredClone(confirmation)] } });
    let sequence = 0, responseIndex = 0, taskSequence = 0, f;
    const events = [], requests = [], snapshots = [], operations = [], notices = [], noticeScopes = [], phases = [], confirmed = [];
    const loader = variantModules({
        nanoid: { nanoid: () => `new-${++sequence}` },
        '@/stores/use-config-store': { useConfigStore: { getState: () => ({
            config: { imageModel: 'synthetic-image', model: 'synthetic-text' }, isAiConfigReady: () => true,
        }) } },
        '@/lib/canvas/canvas-generation-helpers': { buildGenerationConfig: config => ({ ...config, model: 'synthetic-text' }) },
        './商品策划完成通知': { notifyProductPlanning: (_productId, _parameterId, completed, configNodeIds) => {
            events.push(completed ? 'notice-complete' : 'notice-start'); notices.push(completed);
            if (completed) noticeScopes.push(configNodeIds ? [...configNodeIds] : []);
        } },
        '../产品/产品操作': { saveProductCanvas: async () => {
            const count = snapshots.length + 1;
            events.push(`save-${count}-start`);
            const persisted = await hooks.save?.(count, f) ?? true;
            snapshots.push({ persisted, nodes: structuredClone(f.nodes) });
            events.push(`save-${count}-${persisted ? 'ack' : 'failed'}`);
            return { persisted };
        } },
        '../画布生成/原画布文本调用': { queryCanvasTextTask: async (scope, task, signal) => {
            signal.throwIfAborted(); events.push(`query-${task.taskId}`);
            return await hooks.query?.(scope, task, f) ?? { state: 'succeeded' };
        }, retireMissingCanvasText: async (scope, task, signal) => {
            signal.throwIfAborted(); events.push(`retire-${task.taskId}`);
            await hooks.retire?.(scope, task, f);
        }, confirmSavedCanvasText: async (scope, receipt, signal) => {
            signal.throwIfAborted();
            assert.equal(f.snapshots.at(-1).persisted, true, '确认原任务前必须先收到保存ACK');
            events.push(`confirm-${receipt.taskId}`);
            confirmed.push({ scope, receipt: structuredClone(receipt) });
            await hooks.confirm?.(scope, receipt, f);
            signal.throwIfAborted();
        }, requestCanvasText: async request => {
            const index = requests.length;
            requests.push(request); events.push(`request-${request.scope.slotId}`);
            await hooks.beforeRequest?.(index, request, f);
            if (request.retry === false && !request.recoverOnly) {
                assert.ok(request.previous?.taskId, '恢复旧任务不能新建任务身份');
                const recovered = await hooks.recover?.(request, f) ?? '旧资料的返回内容不得应用到新资料';
                await request.applyAndSave(recovered, { taskId: request.previous.taskId, responseHash: 'synthetic-old-result-hash' });
                return recovered;
            }
            taskSequence = Math.max(taskSequence, ...(f.parameter.metadata.gatewayGenerationTasks || [])
                .map(task => Number(task.taskId.match(/^task-(\d+)$/)?.[1]) || 0));
            const resumedTask = hooks.resumeTask?.(index, request);
            const taskId = resumedTask || (request.recoverOnly ? request.previous.taskId : `task-${++taskSequence}`);
            if (!request.recoverOnly && !resumedTask) await request.recordTask({ slotId: request.scope.slotId, taskId });
            await hooks.beforeApply?.(index, request, f, taskId);
            const response = typeof responses === 'function' ? responses(request) : responses[responseIndex++];
            assert.ok(response, '不得额外发送未预期的模型请求');
            await request.applyAndSave(typeof response === 'string' ? response : JSON.stringify(response),
                { taskId, responseHash: `synthetic-result-hash-${taskId}` });
            return typeof response === 'string' ? response : JSON.stringify(response);
        } },
    });
    const rules = loader.load('Excel画布/商品提示词规则.ts');
    const seed = rules.parseProductImagePlan(JSON.stringify(planData()), []);
    const prompts = seed.images.map((image, index) => ({
        id: `prompt-${index}`, type: 'guan:product-prompt', title: image.name,
        position: { x: 500, y: index * 600 }, width: 440, height: 540,
        metadata: { status: 'success', productImagePrompt: { ...image, parameterId: base.parameter.id, generatedSignature: 'old' } },
    }));
    const configs = prompts.map(prompt => ({ id: `config-${prompt.id}`, type: 'config', title: `${prompt.title} · 生图`,
        position: { x: 1000, y: prompt.position.y }, width: 300, height: 200,
        metadata: { productPromptConfigKey: prompt.id, model: 'chosen-image-model', count: 1 } }));
    const nodes = [base.parameter, ...prompts, ...configs], connections = prompts.flatMap((prompt, index) => [
        { id: `parameter-edge-${index}`, fromNodeId: base.parameter.id, toNodeId: prompt.id },
        { id: `config-edge-${index}`, fromNodeId: prompt.id, toNodeId: configs[index].id },
    ]);
    const ctx = {
        node: base.parameter, getNode: id => nodes.find(node => node.id === id), getNodes: () => nodes, getConnections: () => connections,
        updateMetadata: patch => { base.parameter.metadata = { ...base.parameter.metadata, ...patch }; },
        applyOps: ops => {
            operations.push(structuredClone(ops)); events.push('apply-ops');
            for (const op of ops) {
                if (op.type === 'update_node') {
                    const node = nodes.find(node => node.id === op.id);
                    Object.assign(node, op.patch || {}); node.metadata = { ...node.metadata, ...op.metadata };
                }
                if (op.type === 'add_node') nodes.push({ id: op.id, type: op.nodeType, title: op.title, position: op.position,
                    width: op.width, height: op.height, metadata: op.metadata });
                if (op.type === 'connect_nodes' && !connections.some(edge => edge.fromNodeId === op.fromNodeId && edge.toNodeId === op.toNodeId))
                    connections.push({ id: `new-edge-${connections.length}`, fromNodeId: op.fromNodeId, toNodeId: op.toNodeId });
            }
        },
    };
    const controller = new AbortController();
    f = { loader, rules, parameter: base.parameter, nodes, prompts, configs, connections, ctx, controller,
        events, requests, snapshots, operations, notices, noticeScopes, phases, confirmed,
        run: (options = {}) => loader.load('Excel画布/商品策划请求.ts').planProductImages(ctx, 'product', controller.signal, phase => phases.push(phase), options) };
    return f;
}

test('首次候选ACK落盘后只修复一次，成功仅一次applyOps并在最终保存ACK后通知', async () => {
    const f = fixture([badPlan(), planData()], {
        beforeRequest(index, request, current) {
            assert.equal(current.parameter.metadata.productPlanningTask.status, 'loading', '完整策划及协议修正共用运行中状态');
            if (!index) return;
            assert.equal(index, 1);
            assert.equal(request.scope.slotId, 'product-image-plan-repair');
            assert.equal(current.snapshots.at(-1).persisted, true);
            const saved = current.snapshots.at(-1).nodes.find(node => node.id === current.parameter.id).metadata.productPlanningCandidate;
            assert.equal(saved.response, JSON.stringify(badPlan()));
            assert.ok(saved.issues.some(issue => issue.problem === 'missing_choice_branch'));
        },
    });
    await f.run();
    assert.deepEqual(f.requests.map(request => request.scope.slotId), ['product-image-plan', 'product-image-plan-repair']);
    assert.equal(f.operations.length, 1);
    assert.equal(f.parameter.metadata.productPlanningCandidate, undefined);
    assert.equal(f.snapshots.length, 5, '成功后单独保存清除待提交标记');
    assert.ok(f.events.indexOf('notice-complete') > f.events.indexOf('save-5-ack'));
    assert.equal(f.parameter.metadata.productPlanningPendingCommit, undefined);
    assert.deepEqual(f.notices, [false, true]);
    assert.equal(f.phases.at(-1), 'ready');
    assert.equal(f.parameter.metadata.productPlanningTask.status, 'success');
    assert.match(f.prompts[0].metadata.productImagePrompt.prompt.english, /bathroom icon.*hand-drawn radiating/);
    assert.equal(f.configs[0].metadata.model, 'chosen-image-model');
});

test('修复仍错保留原卡，下一次显式重试只发送repair，不重新发送全套策划', async () => {
    const f = fixture([badPlan(), badPlan(), planData()]);
    const prompts = structuredClone(f.prompts), connections = structuredClone(f.connections);
    await assert.rejects(f.run(), /修正后仍未通过检查/);
    assert.equal(f.operations.length, 0);
    assert.deepEqual(f.prompts, prompts); assert.deepEqual(f.connections, connections);
    assert.equal(f.requests.length, 2);
    assert.ok(f.parameter.metadata.productPlanningCandidate);
    assert.equal(f.notices.includes(true), false);
    await f.run();
    assert.deepEqual(f.requests.map(request => request.scope.slotId),
        ['product-image-plan', 'product-image-plan-repair', 'product-image-plan-repair']);
    assert.equal(f.operations.length, 1);
    assert.equal(f.parameter.metadata.productPlanningCandidate, undefined);
    assert.equal(f.notices.filter(Boolean).length, 1);
});

test('修正失败后继续修正仍沿用首次候选的图片身份基准', async () => {
    const f = fixture([badPlan(), badPlan(), badPlan()]);
    await assert.rejects(f.run(), /修正后仍未通过检查/);
    const firstIdentity = f.parameter.metadata.productPlanningCandidate.imageIdentity;
    assert.ok(firstIdentity);
    await assert.rejects(f.run({ repairOnly: true }), /修正后仍未通过检查/);
    assert.equal(f.parameter.metadata.productPlanningCandidate.imageIdentity, firstIdentity);
    assert.deepEqual(f.requests.map(request => request.scope.slotId),
        ['product-image-plan', 'product-image-plan-repair', 'product-image-plan-repair']);
});

test('流式策划中断且没有回执时，核实原任务失败后只提交修正', async () => {
    const fragment = JSON.stringify(planData()).slice(0, -20);
    let originalState = 'running';
    const f = fixture([planData()], {
        beforeApply(index, request) {
            if (index !== 0) return;
            request.onProgressText(fragment);
            throw Error('上游流式响应中断');
        },
        query: () => ({ state: originalState }),
    });
    await assert.rejects(f.run(), /上游流式响应中断/);
    assert.equal(f.parameter.metadata.productPlanningCandidate.response, fragment);
    assert.equal(f.parameter.metadata.gatewayGenerationReceipts?.length || 0, 0);

    await assert.rejects(f.run({ repairOnly: true }), /原任务尚未确认失败/);
    assert.equal(f.requests.length, 1);
    assert.equal(f.parameter.metadata.productPlanningCandidate.response, fragment);

    originalState = 'failed';
    await f.run({ repairOnly: true });
    assert.deepEqual(f.requests.map(request => request.scope.slotId),
        ['product-image-plan', 'product-image-plan-repair']);
    assert.equal(JSON.parse(f.requests[1].messages[1].content).candidate, fragment);
    assert.deepEqual(f.confirmed, [], '没有回执的原任务不走保存确认');
    assert.deepEqual(f.parameter.metadata.productPlanningResolution, { taskId: 'task-2', status: 'succeeded' });
    assert.equal(f.parameter.metadata.productPlanningCandidate, undefined);
    assert.equal(f.phases.at(-1), 'ready');
});

test('缺失整份变体时一次操作自动补缺，部分修正先落盘', async () => {
    const original = planData();
    const pair = original.images[0].prompt;
    original.images[0].variants.red = structuredClone(pair);
    const partial = { variantPatches: [{ key: 'main', variantId: 'blue', prompt: pair }] };
    const detail = original.images[1].prompt;
    const final = { variantPatches: ['red', 'blue'].map(variantId => ({ key: 'detail', variantId, prompt: detail })) };
    const f = fixture([original, partial, final], {
        beforeRequest(index, _request, current) {
            if (index !== 2) return;
            assert.equal(current.operations.length, 0);
            const saved = current.snapshots.at(-1).nodes.find(node => node.id === current.parameter.id);
            const candidate = JSON.parse(saved.metadata.productPlanningCandidate.response);
            assert.deepEqual(candidate.images[0].variants, { red: pair, blue: pair });
            assert.deepEqual(candidate.images[1].variants, {});
        },
    });
    const metadata = variantFixture().parameter.metadata;
    Object.assign(f.parameter.metadata, { productVariants: metadata.productVariants, productSharedImageIds: metadata.productSharedImageIds });
    const progress = [];
    await f.run({ onRepairProgress: value => progress.push(value) });
    assert.deepEqual(progress, [{ completed: 1, total: 4 }, { completed: 2, total: 4 }, { completed: 4, total: 4 }]);
    const targets = f.requests.slice(1).map(request => JSON.parse(request.messages[1].content).targets
        .map(({ key, variantIds }) => [key, variantIds]));
    assert.deepEqual(targets, [[['main', ['blue']], ['detail', ['red', 'blue']]], [['detail', ['red', 'blue']]]]);
    assert.equal(f.operations.length, 1);
    assert.equal(f.parameter.metadata.productPlanningCandidate, undefined);
});

test('变体补丁不能覆盖已经存在的提示词或引入未知变体', () => {
    const f = fixture([]);
    const original = planData();
    const pair = original.images[0].prompt;
    original.images[0].variants.red = pair;
    const repair = f.loader.load('Excel画布/商品策划协议恢复.ts').missingProductPlanVariants({
        response: JSON.stringify(original),
        issues: [{ path: 'images[0].variants[1].designSegments', problem: 'design_segments_required' }],
    }, ['red', 'blue']);
    for (const variantId of ['red', 'unknown']) {
        assert.throws(() => repair.merge(JSON.stringify({ variantPatches: [{ key: 'main', variantId, prompt: pair }] })),
            { code: 'invalid_product_plan_protocol' });
    }
});

test('客户两类报错合并复现：重复编号与缺失条件保留候选，继续只修正已有方案', async () => {
    const duplicate = badPlan();
    duplicate.images[0].key = 'detail';
    const fixedKeys = badPlan();
    fixedKeys.images[0].key = 'sales-main';
    const corrected = planData();
    corrected.images[0].key = 'sales-main';
    const f = fixture([duplicate, fixedKeys, corrected]);
    const original = structuredClone(f.prompts);
    await assert.rejects(f.run(), /修正后仍未通过检查/);
    assert.deepEqual(f.requests.map(request => request.scope.slotId), ['product-image-plan', 'product-image-plan-repair']);
    assert.equal(f.operations.length, 0);
    assert.deepEqual(f.prompts, original);
    assert.equal(f.loader.load('Excel画布/商品策划恢复入口.ts').productPlanningRecovery(f.parameter).label, '继续修正');
    assert.ok(f.parameter.metadata.productPlanningCandidate.issues.some(issue => issue.problem === 'missing_choice_branch'));
    await f.run({ repairOnly: true });
    assert.deepEqual(f.requests.map(request => request.scope.slotId),
        ['product-image-plan', 'product-image-plan-repair', 'product-image-plan-repair']);
    assert.equal(f.operations.length, 1);
    assert.equal(f.parameter.metadata.productPlanningCandidate, undefined);
    assert.deepEqual(f.prompts.map(node => node.title), original.map(node => node.title));
    assert.equal(f.notices.filter(Boolean).length, 1);
});

test('带重复编号和条件错误的候选刷新恢复后只修正，取消或手改仍不覆盖原卡', async () => {
    const duplicate = badPlan(); duplicate.images[0].key = 'detail';
    const first = fixture([duplicate, duplicate]);
    await assert.rejects(first.run(), /修正后仍未通过检查/);
    const metadata = structuredClone(first.snapshots.at(-1).nodes.find(node => node.id === 'parameter').metadata);
    const corrected = planData(); corrected.images[0].key = 'main-repaired';
    const restored = fixture([corrected]);
    restored.parameter.metadata = metadata;
    await restored.run({ repairOnly: true });
    assert.deepEqual(restored.requests.map(request => request.scope.slotId), ['product-image-plan-repair']);
    assert.equal(restored.operations.length, 1);
    assert.equal(restored.parameter.metadata.productPlanningCandidate, undefined);
    for (const mode of ['cancel', 'edit']) {
        const blocked = fixture([corrected], { beforeApply(_index, _request, f) {
            if (mode === 'cancel') f.controller.abort();
            else f.prompts[0].metadata.productImagePrompt.prompt.chinese += '用户最新编辑';
        } });
        blocked.parameter.metadata = structuredClone(metadata);
        await assert.rejects(blocked.run({ repairOnly: true }), mode === 'cancel' ? { name: 'AbortError' } : /商品资料或参考图已更改/);
        assert.equal(blocked.operations.length, 0);
        assert.deepEqual(blocked.requests.map(request => request.scope.slotId), ['product-image-plan-repair']);
        assert.ok(blocked.parameter.metadata.productPlanningCandidate);
    }
});

test('候选保存失败或repair任务保存失败阻止后续请求及改卡', async () => {
    for (const failAt of [2, 3]) {
        const f = fixture([badPlan(), planData()], { save: count => count !== failAt });
        const prompts = structuredClone(f.prompts);
        await assert.rejects(f.run(), /保存尚未确认/);
        assert.equal(f.requests.length, failAt === 2 ? 1 : 2);
        assert.equal(f.operations.length, 0);
        assert.deepEqual(f.prompts, prompts);
        assert.equal(f.notices.includes(true), false);
    }
});

test('候选ACK后取消、商品资料改变或提示词手改均阻止自动repair，保留用户新编辑', async () => {
    for (const change of ['cancel', 'facts', 'prompt']) {
        const f = fixture([badPlan(), planData()], { save(count, current) {
            if (count === 2) {
                if (change === 'cancel') current.controller.abort();
                if (change === 'facts') current.parameter.metadata.productBrief.material = '用户改材质';
                if (change === 'prompt') current.prompts[0].metadata.productImagePrompt.prompt.chinese += '用户新编辑';
            }
            return true;
        } });
        await assert.rejects(f.run(), change === 'cancel' ? { name: 'AbortError' } : /商品资料或参考图已更改/);
        assert.equal(f.requests.length, 1);
        assert.equal(f.operations.length, 0);
        assert.equal(f.notices.includes(true), false);
        if (change === 'prompt') assert.match(f.prompts[0].metadata.productImagePrompt.prompt.chinese, /用户新编辑$/);
    }
});

test('repair在途取消或资料、提示词变更阻止应用迟到结果', async () => {
    for (const change of ['cancel', 'facts', 'prompt']) {
        const f = fixture([badPlan(), planData()], { beforeApply(index, _request, current) {
            if (index !== 1) return;
            if (change === 'cancel') current.controller.abort();
            if (change === 'facts') current.parameter.metadata.productBrief.colorModel = '用户改颜色';
            if (change === 'prompt') current.prompts[0].metadata.productImagePrompt.prompt.english += ' User edit.';
        } });
        await assert.rejects(f.run(), change === 'cancel' ? { name: 'AbortError' } : /商品资料或参考图已更改/);
        assert.equal(f.requests.length, 2);
        assert.equal(f.operations.length, 0);
        assert.equal(f.notices.includes(true), false);
        assert.ok(f.parameter.metadata.productPlanningCandidate);
        if (change === 'prompt') assert.match(f.prompts[0].metadata.productImagePrompt.prompt.english, /User edit\.$/);
    }
});

test('repair不得改变用途key、交付尺寸、顺序、数量或名称', async () => {
    for (const change of [
        plan => { plan.images[0].key = 'another'; },
        plan => { plan.images[0].delivery.width = 2048; },
        plan => { plan.images.reverse(); },
        plan => { plan.images.pop(); plan.confirmations = []; },
        plan => { plan.images[0].name = '另一用途'; },
    ]) {
        const repaired = planData(); change(repaired);
        const f = fixture([badPlan(), repaired]);
        await assert.rejects(f.run(), /修正后仍未通过检查/);
        assert.equal(f.operations.length, 0);
        assert.ok(f.parameter.metadata.productPlanningCandidate.issues.some(issue =>
            issue.problem === 'repair_changed_image_identity' || issue.problem === 'confirmation_definition_changed'));
    }
});

test('普通产品照片误填confirmationImageIds可归类，未知照片仍拒绝修复结果', async () => {
    const ordinary = planData(); ordinary.images[0].confirmationImageIds = ['red', 'shared'];
    const f = fixture([ordinary]);
    await f.run();
    assert.deepEqual(f.prompts[0].metadata.productImagePrompt.confirmationImageIds, []);
    assert.equal(f.requests.length, 1);
    const unknown = planData(); unknown.images[0].confirmationImageIds = ['not-an-uploaded-photo'];
    const rejected = fixture([unknown, unknown]);
    await assert.rejects(rejected.run(), /修正后仍未通过检查/);
    assert.equal(rejected.operations.length, 0);
    assert.ok(rejected.parameter.metadata.productPlanningCandidate.issues.some(issue => issue.problem === 'unavailable_confirmation_image'));
});

test('最终结果ACK失败或清标记ACK失败后只补保存并确认原任务，不重发模型或重做applyOps', async () => {
    for (const failAt of [2, 3]) {
        const f = fixture([planData()], { save: count => count !== failAt });
        await assert.rejects(f.run(), /保存尚未确认/);
        assert.equal(f.requests.length, 1);
        assert.equal(f.operations.length, 1);
        assert.equal(f.notices.includes(true), false);
        const marker = structuredClone(f.parameter.metadata.productPlanningPendingCommit);
        assert.deepEqual(marker, { slotId: 'product-image-plan', taskId: 'task-1', configNodeIds: f.configs.map(node => node.id) });
        f.nodes.push({ id: 'later-config', type: 'config', metadata: { prompt: '后来手工添加' } });
        f.prompts[0].metadata.productImagePrompt.prompt.chinese += '用户在失败后的新编辑';
        const start = f.events.length;
        await f.run();
        assert.equal(f.requests.length, 1, '恢复只确认原任务，不发送任何新请求');
        assert.equal(f.operations.length, 1, '恢复不能重新覆盖用户在失败后的编辑');
        assert.match(f.prompts[0].metadata.productImagePrompt.prompt.chinese, /用户在失败后的新编辑$/);
        assert.equal(f.parameter.metadata.productPlanningPendingCommit, undefined);
        assert.deepEqual(f.confirmed.map(item => item.receipt.taskId), ['task-1']);
        assert.deepEqual(f.confirmed[0].scope, { productId: 'product', nodeId: 'parameter' });
        const resumed = f.events.slice(start);
        assert.ok(resumed.indexOf(`save-${failAt + 1}-ack`) < resumed.indexOf('confirm-task-1'));
        assert.ok(resumed.indexOf('confirm-task-1') < resumed.indexOf(`save-${failAt + 2}-ack`));
        assert.equal(f.notices.filter(Boolean).length, 1);
        assert.deepEqual(f.noticeScopes, [marker.configNodeIds]);
    }
});

test('候选冷恢复先保存和确认原收据，再只请求repair，原卡片仍保持直到修复通过', async () => {
    const first = fixture([badPlan(), badPlan()]);
    await assert.rejects(first.run(), /修正后仍未通过检查/);
    const metadata = structuredClone(first.snapshots.at(-1).nodes.find(node => node.id === 'parameter').metadata);
    const restored = fixture([planData()], { beforeRequest(_index, request, f) {
        assert.equal(request.scope.slotId, 'product-image-plan-repair');
        assert.deepEqual(f.confirmed.map(item => item.receipt.taskId), ['task-2']);
        assert.equal(f.operations.length, 0);
    } });
    restored.parameter.metadata = metadata;
    await restored.run();
    assert.equal(restored.requests.length, 1);
    assert.equal(restored.operations.length, 1);
    assert.equal(restored.parameter.metadata.productPlanningCandidate, undefined);
    assert.equal(restored.parameter.metadata.productPlanningPendingCommit, undefined);
});

test('旧source有收据时先保存并确认旧任务，随后才创建当前资料的新任务', async () => {
    const f = fixture([planData()], { beforeRequest(_index, request, current) {
        assert.equal(request.retry, true);
        assert.deepEqual(current.confirmed.map(item => item.receipt.taskId), ['old-task']);
        assert.ok(current.events.indexOf('save-1-ack') < current.events.indexOf('confirm-old-task'));
    } });
    Object.assign(f.parameter.metadata, {
        gatewayGenerationTasks: [{ slotId: 'product-image-plan', taskId: 'old-task' }],
        gatewayGenerationReceipts: [{ taskId: 'old-task', responseHash: 'old-receipt-hash' }],
        productPlanningTaskSources: { 'product-image-plan': 'old-source-key' },
    });
    await f.run();
    assert.equal(f.requests.length, 1);
    assert.equal(f.operations.length, 1);
    assert.notEqual(f.parameter.metadata.productPlanningTaskSources['product-image-plan'], 'old-source-key');
});

test('旧source无收据时仅消费旧结果保存收据，不应用旧卡片，然后才显式生成当前资料', async () => {
    const f = fixture([planData()], { beforeRequest(index, request, current) {
        if (!index) {
            assert.equal(request.retry, false);
            assert.equal(request.previous.taskId, 'old-task');
        } else {
            assert.equal(request.retry, true);
            assert.equal(current.operations.length, 0, '旧结果不可用于改写当前卡片');
            const receipt = current.snapshots.at(-1).nodes.find(node => node.id === 'parameter').metadata.gatewayGenerationReceipts;
            assert.ok(receipt.some(item => item.taskId === 'old-task'));
        }
    } });
    Object.assign(f.parameter.metadata, {
        gatewayGenerationTasks: [{ slotId: 'product-image-plan', taskId: 'old-task' }],
        productPlanningTaskSources: { 'product-image-plan': 'old-source-key' },
    });
    await f.run();
    assert.deepEqual(f.requests.map(request => request.retry), [false, true]);
    assert.equal(f.operations.length, 1);
    assert.doesNotMatch(f.prompts[0].metadata.productImagePrompt.prompt.chinese, /旧资料的返回/);
});

test('分批策划资料变化时保留原卡，明确重开后若断线仍可继续新任务', async () => {
    const outlineSlot = 'product-image-plan-outline';
    let replacementId;
    const f = fixture([batchOutline(3), batchPatch(0,3)], {
        beforeApply(index, _request, current, taskId) {
            assert.equal(current.operations.length, 0);
            if (index === 1) {
                replacementId = taskId;
                throw Object.assign(Error('连接中断'), {code: 'generation_result_unknown'});
            }
        },
        resumeTask(index, request) {
            if (index === 2 && request.scope.slotId === outlineSlot) {
                assert.equal(request.previous.taskId, replacementId);
                return replacementId;
            }
        },
    });
    const checkpoint = {slotId: outlineSlot, taskId: 'old-task', requestKey: 'old-source',
        response: '旧资料的提纲', batches: {total: 3, completed: 0}};
    Object.assign(f.parameter.metadata, {
        gatewayGenerationTasks: [{slotId: outlineSlot, taskId: 'old-task'}],
        productPlanningTaskSources: {[outlineSlot]: 'old-source'},
        productPlanningCandidate: checkpoint,
    });
    await assert.rejects(f.run({batched: true}), {code: 'product_planning_source_changed'});
    assert.equal(f.parameter.metadata.productPlanningTask.failureCode, 'product_planning_source_changed');
    assert.equal(f.requests.length, 0);
    assert.equal(f.operations.length, 0);

    await assert.rejects(f.run({batched: true, restartWithCurrentSource: true}), /连接中断/);
    assert.equal(f.requests[0].retry, false);
    assert.equal(f.requests[0].previous.taskId, 'old-task');
    assert.equal(f.requests[1].retry, true);
    assert.deepEqual(f.parameter.metadata.productPlanningCandidate, checkpoint);

    await f.run({batched: true});
    assert.equal(f.parameter.metadata.productPlanningTask.status, 'success');
    assert.equal(f.operations.length, 1);
    assert.equal(f.parameter.metadata.productImagePlan.imageCount, 3);
});

test('旧source恢复仅终态失败或取消可转入新请求，其他错误及恢复收据保存失败均不重发', async () => {
    for (const reason of ['generation_explicit_retry_required', 'generation_connection_unknown', 'save-failed']) {
        const f = fixture([planData()], {
            recover() {
                if (reason !== 'save-failed') throw Object.assign(Error('旧任务恢复失败'), { code: reason });
                return '旧结果只记录收据';
            },
            save: count => reason !== 'save-failed' || count !== 1,
        });
        Object.assign(f.parameter.metadata, {
            gatewayGenerationTasks: [{ slotId: 'product-image-plan', taskId: 'old-task' }],
            productPlanningTaskSources: { 'product-image-plan': 'old-source-key' },
        });
        if (reason === 'generation_explicit_retry_required') {
            await f.run();
            assert.deepEqual(f.requests.map(request => request.retry), [false, true]);
            assert.equal(f.operations.length, 1);
        } else {
            await assert.rejects(f.run(), reason === 'save-failed' ? /保存尚未确认/ : /旧任务恢复失败/);
            assert.deepEqual(f.requests.map(request => request.retry), [false]);
            assert.equal(f.operations.length, 0);
            assert.equal(f.notices.includes(true), false);
        }
    }
});

test('真实文本确认入口只确认原收据，不拥有新建提交或交付结果的能力，取消不调用端口', async () => {
    const calls = [];
    const original = Object.getOwnPropertyDescriptor(globalThis, 'window');
    const controller = new AbortController();
    const loader = variantModules({
        '@/stores/use-config-store': {}, './原画布图片调用': {}, './图片任务衔接.mjs': {},
        './文本生成协议': {}, './文本临时显示.mjs': {},
    });
    const scope = { productId: 'product', nodeId: 'parameter' }, receipt = { taskId: 'original-task', responseHash: 'original-result-hash' };
    try {
        Object.defineProperty(globalThis, 'window', { configurable: true, value: { __guanGenerationHost: {
            confirmSaved: async (task, options) => { calls.push({ task, options }); },
        } } });
        const { confirmSavedCanvasText } = loader.load('画布生成/原画布文本调用.ts');
        await confirmSavedCanvasText(scope, receipt, controller.signal);
        assert.deepEqual(calls, [{ task: { id: 'original-task', ...scope }, options: { responseHash: 'original-result-hash', signal: controller.signal } }]);
        controller.abort();
        await assert.rejects(confirmSavedCanvasText(scope, receipt, controller.signal), { name: 'AbortError' });
        assert.equal(calls.length, 1);
        delete window.__guanGenerationHost.confirmSaved;
        await assert.rejects(confirmSavedCanvasText(scope, receipt, new AbortController().signal), /不会重新生成/);
        assert.equal(calls.length, 1);
    } finally {
        if (original) Object.defineProperty(globalThis, 'window', original);
        else delete globalThis.window;
    }
});

test('确认原收据失败保留pendingCommit，下次仅补保存及确认，不新请求或重做应用', async () => {
    let failConfirmation = true;
    const f = fixture([planData()], {
        save: count => count !== 2,
        confirm() { if (failConfirmation) throw Error('确认端口暂不可用'); },
    });
    await assert.rejects(f.run(), /保存尚未确认/);
    await assert.rejects(f.run(), /确认端口暂不可用/);
    assert.equal(f.requests.length, 1); assert.equal(f.operations.length, 1);
    assert.deepEqual(f.parameter.metadata.productPlanningPendingCommit, { slotId: 'product-image-plan', taskId: 'task-1',
        configNodeIds: f.configs.map(node => node.id) });
    assert.equal(f.notices.includes(true), false);
    failConfirmation = false;
    await f.run();
    assert.equal(f.requests.length, 1); assert.equal(f.operations.length, 1);
    assert.equal(f.parameter.metadata.productPlanningPendingCommit, undefined);
    assert.equal(f.notices.filter(Boolean).length, 1);
    assert.deepEqual(f.noticeScopes, [f.configs.map(node => node.id)], '恢复保存使用原策划的清单，不扫描整张画布');
});

test('策划成功通知只包含本次新增或更新的配置，排除手工卡、其他参数卡和退出用途', async () => {
    const plan = planData(); plan.images.pop();
    plan.confirmations[0].imageKeys = ['main'];
    const f = fixture([plan]);
    f.nodes.push({ id: 'manual', type: 'config', metadata: { prompt: '手工配置保留' } },
        { id: 'other-parameter-prompt', type: 'guan:product-prompt', metadata: {
            productImagePrompt: { ...plan.images[0], parameterId: 'other-parameter', generatedSignature: 'old' } } },
        { id: 'other-parameter-config', type: 'config', metadata: { productPromptConfigKey: 'other-parameter-prompt' } });
    await f.run();
    assert.deepEqual(f.noticeScopes, [[f.configs[0].id]]);
    assert.equal(f.configs[1].metadata.productPromptRetired, true);
    assert.equal(f.nodes.find(node => node.id === 'manual').metadata.prompt, '手工配置保留');
    assert.equal(f.nodes.find(node => node.id === 'other-parameter-config').metadata.productPromptRetired, undefined);
});

test('客户旧版卡片已出现但没有pendingCommit时，继续保存只确认原任务，不重复策划或改卡', async () => {
    let fail = true;
    const f = fixture([planData()], { save: count => count !== 2,
        confirm() { if (fail) throw Error('本机生成请求未完成'); } });
    await assert.rejects(f.run(), /保存尚未确认/);
    delete f.parameter.metadata.productPlanningPendingCommit;
    delete f.parameter.metadata.productPlanningResolution;
    const cards = structuredClone(f.prompts), modelRequests = f.requests.length;
    const recovery = f.loader.load('Excel画布/商品策划恢复入口.ts');
    assert.equal(recovery.productPlanningRecovery(f.parameter).label, '继续保存');
    await assert.rejects(f.run({ recoverOnly: true }), /本机生成请求未完成/);
    assert.equal(f.requests.length, modelRequests);
    assert.equal(f.operations.length, 1);
    assert.deepEqual(f.prompts, cards);
    fail = false; await f.run({ recoverOnly: true });
    assert.equal(f.requests.length, modelRequests);
    assert.equal(f.operations.length, 1);
    assert.equal(recovery.productPlanningRecovery(f.parameter), undefined);
    assert.equal(f.parameter.metadata.productPlanningResolution.taskId, 'task-1');
});

test('查询原任务沿用原身份并取回结果，不record新任务；原任务失败后才开放明确重新策划', async () => {
    let blocked = true;
    const f = fixture([planData()], { beforeApply() { if (blocked) throw Error('connection unknown'); } });
    await assert.rejects(f.run(), /connection unknown/);
    const original = structuredClone(f.parameter.metadata.gatewayGenerationTasks);
    blocked = false; await f.run({ recoverOnly: true });
    assert.ok(f.events.includes('query-task-1'));
    assert.equal(f.requests[1].recoverOnly, true);
    assert.equal(f.requests[1].previous.taskId, 'task-1');
    assert.deepEqual(f.parameter.metadata.gatewayGenerationTasks, original);
    assert.equal(f.operations.length, 1);
    const failed = fixture([planData()], { beforeApply() { throw Error('disconnected'); }, query: () => ({ state: 'failed' }) });
    await assert.rejects(failed.run(), /disconnected/);
    await assert.rejects(failed.run({ recoverOnly: true }), /原任务已失败/);
    assert.equal(failed.requests.length, 1);
    assert.equal(failed.parameter.metadata.productPlanningResolution.status, 'failed');
});
test('查询发现原任务早已确认完成时，只记录完成，不重取响应或执行新策划', async () => {
    let stopped = true;
    const f = fixture([planData()], { beforeApply() { if (stopped) throw Error('disconnected'); },
        query: () => ({ state: 'succeeded', applied: true }) });
    await assert.rejects(f.run(), /disconnected/);
    stopped = false;
    await f.run({ recoverOnly: true });
    assert.equal(f.requests.length, 1);
    assert.equal(f.operations.length, 0);
    assert.equal(f.parameter.metadata.productPlanningResolution.status, 'succeeded');
    assert.equal(f.phases.at(-1), 'ready');
});

test('旧客户缺失来源记录或来源已变化时只查询并停止，不把旧结果当新资料重发', async () => {
    for (const source of [undefined, 'old-system-or-source-key']) {
        const f = fixture([planData()]);
        Object.assign(f.parameter.metadata, {
            gatewayGenerationTasks: [{ taskId: 'old-task', slotId: 'product-image-plan' }],
            ...(source ? { productPlanningTaskSources: { 'product-image-plan': source } } : {}),
        });
        const original = structuredClone(f.prompts);
        await assert.rejects(f.run({ recoverOnly: true }), /原任务对应的商品资料或提示词已变化/);
        assert.ok(f.events.includes('query-old-task'));
        assert.equal(f.requests.length, 0);
        assert.equal(f.operations.length, 0);
        assert.deepEqual(f.prompts, original);
    }
});

test('服务仅在旧source请求变化且缺失旧任务成功收口后创建新任务，收口失败保留原任务', async () => {
    for (const retireFails of [false, true]) {
        const f = fixture([planData()], {
            recover() { throw Object.assign(Error('旧任务请求变化'), { code: 'generation_request_changed' }); },
            retire(scope, task, current) {
                assert.deepEqual(scope, { productId: 'product', nodeId: 'parameter' });
                assert.equal(task.taskId, 'old-task');
                assert.deepEqual(current.requests.map(request => request.retry), [false]);
                assert.equal(current.operations.length, 0);
                if (retireFails) throw Error('旧任务仍存在');
            },
        });
        Object.assign(f.parameter.metadata, {
            gatewayGenerationTasks: [{ slotId: 'product-image-plan', taskId: 'old-task' }],
            productPlanningTaskSources: { 'product-image-plan': 'old-source-key' },
        });
        if (retireFails) {
            await assert.rejects(f.run(), /旧任务仍存在/);
            assert.deepEqual(f.requests.map(request => request.retry), [false]);
            assert.equal(f.operations.length, 0);
        } else {
            await f.run();
            assert.deepEqual(f.requests.map(request => request.retry), [false, true]);
            assert.equal(f.operations.length, 1);
            assert.ok(f.events.indexOf('retire-old-task') < f.events.lastIndexOf('request-product-image-plan'));
        }
    }
});

test('真实缺失任务收口入口仅get确认不存在才retire，现存或网络错误不收口且非cancelled不继续', async () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, 'window');
    const loader = variantModules({
        '@/stores/use-config-store': {}, './原画布图片调用': {}, './图片任务衔接.mjs': {},
        './文本生成协议': {}, './文本临时显示.mjs': {},
    });
    const scope = { productId: 'product', nodeId: 'parameter' };
    const task = { taskId: 'old-task', binding: 'old-binding', requestHash: 'old-request-hash', slotId: 'product-image-plan' };
    const { retireMissingCanvasText } = loader.load('画布生成/原画布文本调用.ts');
    try {
        for (const state of ['missing', 'exists', 'network', 'retire-running']) {
            const calls = [];
            Object.defineProperty(globalThis, 'window', { configurable: true, value: { __guanGenerationHost: {
                get: async id => {
                    calls.push(['get', id]);
                    if (state === 'exists') return { state: 'running' };
                    throw Object.assign(Error(state === 'network' ? '网络中断' : '不存在'), {
                        code: state === 'network' ? 'generation_connection_unknown' : 'generation_not_found',
                    });
                },
                retirePreparedTask: async value => {
                    calls.push(['retire', value]);
                    return { state: state === 'retire-running' ? 'running' : 'cancelled' };
                },
            } } });
            if (state === 'missing') {
                await retireMissingCanvasText(scope, task, new AbortController().signal);
                assert.deepEqual(calls, [['get', 'old-task'], ['retire', {
                    id: 'old-task', ...scope, binding: 'old-binding', requestHash: 'old-request-hash',
                }]]);
            } else {
                await assert.rejects(retireMissingCanvasText(scope, task, new AbortController().signal),
                    state === 'exists' ? /旧任务仍存在/ : state === 'network' ? /网络中断/ : /状态已变化/);
                assert.equal(calls.length, state === 'retire-running' ? 2 : 1);
            }
        }
    } finally {
        if (original) Object.defineProperty(globalThis, 'window', original);
        else delete globalThis.window;
    }
});

test('真实复制参数卡后修改商品并完成新策划，原卡的候选、收据、配置和提示词全部保持', async () => {
    const f=fixture([planData()]);
    f.parameter.title='产品参数设置';
    f.configs.forEach((node,index)=>Object.assign(node,{position:{x:1100,y:index*700},width:340,height:240}));
    Object.assign(f.parameter.metadata,{
        productPlanningPendingCommit:{taskId:'original-task',slotId:'product-image-plan',configNodeIds:['original-config']},
        productPlanningCandidate:{taskId:'original-task',response:'原商品方案',requestKey:'old-source'},
        productPlanningTaskSources:{'product-image-plan':'old-source'},
        gatewayGenerationTasks:[{taskId:'original-task',slotId:'product-image-plan'}],
        gatewayGenerationReceipts:[{taskId:'original-task',responseHash:'original-hash'}],
        productPlanningTaskOwner:{nodeId:f.parameter.id,productId:'product',taskId:'original-task'},
    });
    const original=structuredClone(f.parameter), oldPrompts=structuredClone(f.prompts),oldConfigs=structuredClone(f.configs);
    const copy=f.loader.load('画布布局/节点复制操作.ts');
    const copied=copy.prepareCopiedNodes(copy.captureCopiedNodes(f.nodes,f.connections,new Set([f.parameter.id])),
        {x:1000,y:1000},f.nodes,()=> 'copied-parameter').nodes[0];
    Object.assign(f.parameter,copied);
    f.nodes.push(original);
    f.parameter.metadata.productBrief={...f.parameter.metadata.productBrief,nameCategory:'复制后修改的新商品'};
    await f.run();
    assert.equal(f.requests.length,1);
    assert.equal(f.requests[0].previous,undefined);
    assert.equal(f.requests[0].scope.nodeId,'copied-parameter');
    assert.match(JSON.stringify(f.requests[0].messages),/复制后修改的新商品/);
    assert.equal(f.parameter.metadata.productPlanningTaskOwner.nodeId,'copied-parameter');
    assert.deepEqual(f.nodes.find(node=>node.id===original.id),original);
    assert.deepEqual(f.prompts,oldPrompts);assert.deepEqual(f.configs,oldConfigs);
    assert.equal(f.parameter.metadata.productImagePlan.imageCount,2);
    assert.ok(f.snapshots.some(item=>item.persisted&&item.nodes.some(node=>node.id==='copied-parameter')));
    assert.ok(f.confirmed.every(item=>item.scope.nodeId==='copied-parameter'));
});

test('明确请求校验拒绝只收口未接受的任务，保留资料且下一次操作可以明确重新策划', async () => {
    let blocked = true;
    const f = fixture([planData()], { beforeApply: () => {
        if (blocked) throw Object.assign(Error('生成请求格式或大小不支持。'), { code: 'invalid_generation_request' });
    } });
    await assert.rejects(f.run(), /生成请求格式或大小/);
    const task = f.parameter.metadata.gatewayGenerationTasks.at(-1);
    assert.equal(f.parameter.metadata.productPlanningResolution.taskId, task.taskId);
    assert.equal(f.parameter.metadata.productPlanningResolution.status, 'failed');
    assert.ok(f.events.includes(`retire-${task.taskId}`));
    assert.equal(f.loader.load('Excel画布/商品策划恢复入口.ts').productPlanningRecovery(f.parameter), undefined);
    assert.equal(f.requests.length, 1);
    blocked = false;
    await f.run();
    assert.equal(f.parameter.metadata.productPlanningTask.status, 'success');
});

test('查询确认本机未接受旧任务后结束旧记录，本次不发送模型请求；未知连接失败仍保留查询入口', async () => {
    for (const code of ['generation_not_found', 'generation_connection_unknown']) {
        const f = fixture([], { query: () => { throw Object.assign(Error('查询失败'), { code }); } });
        f.parameter.metadata.gatewayGenerationTasks = [{ taskId: 'missing-task', slotId: 'product-image-plan' }];
        await assert.rejects(f.run({ recoverOnly: true }), code === 'generation_not_found' ? /已确认原策划未提交/ : /查询失败/);
        assert.equal(f.requests.length, 0);
        const recovery = f.loader.load('Excel画布/商品策划恢复入口.ts').productPlanningRecovery(f.parameter);
        if (code === 'generation_not_found') {
            assert.equal(recovery, undefined);
            assert.ok(f.events.includes('retire-missing-task'));
        } else {
            assert.equal(recovery.kind, 'query');
            assert.ok(!f.events.includes('retire-missing-task'));
        }
    }
});
