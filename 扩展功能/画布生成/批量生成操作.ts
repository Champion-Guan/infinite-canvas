// 批量配置补齐与执行队列；只调用传入的单节点生成入口。
import { useCallback, useRef, type RefObject, type Dispatch, type SetStateAction } from "react";
import type { MessageInstance } from "antd/es/message/interface";
import { CanvasNodeType, type CanvasNodeData, type CanvasConnection } from "@/types/canvas";
import type { useEffectiveConfig } from "@/stores/use-config-store";
import type { CanvasNodeGenerationMode } from "@/components/canvas/canvas-node-prompt-panel";
import { getNodeSpec } from "@/constant/canvas";
import { createCanvasNode } from "@/lib/canvas/canvas-node-factory";
import { buildGenerationConfig, getGenerationCount } from "@/lib/canvas/canvas-generation-helpers";
import { nanoid } from "nanoid";
import { promptGenerationPatch, generationSettingsFromNode, generationNodeForExecution } from "./生成参数继承";
import { promptGenerationMode } from "../安全与批量/prompt-generation-mode";
import { settleActivityGroup } from "../安全与批量/settle-activity-group";
import { placeAlignedGenerationConfig } from "../画布布局/生成配置水平排布";
import type { BatchResultPlacement } from "../画布布局/批量结果排布";
import { planProductGenerationJobs, productGenerationImageCount, type ProductGenerationJob } from "./产品变体生成";
import { beginBatchCanvasSave, completeBatchCanvasSave, finishBatchCanvasSave } from "./批量保存协调";
import { promptDocument, type ProductPromptMetadata } from "../Excel画布/商品提示词规则";
import { productImageConfig, productConfigSignature } from "../Excel画布/商品提示词画布";
import { ensureModelConfigured } from "../产品配置/模型配置门禁";
import { pulseProductPromptWarning } from "../Excel画布/商品提示词阻止反馈";
import { buildProductGenerationContext } from "./商品提示词生成";
import { assertImageReferenceLimit, imageGenerationReferences } from "./参考图数量限制";
import { foregroundActivity } from "../安全与批量/前台活动.mjs";

export function batchImageCapacity(device: { hardwareConcurrency?: number; deviceMemory?: number } = {}) {
    const cores = device.hardwareConcurrency || 4;
    const memory = device.deviceMemory;
    const ceiling = Math.max(8, Math.min(32, Math.floor(cores * 2), memory ? Math.floor(memory * 4) : 24));
    const initial = Math.min(ceiling, Math.max(6, Math.min(10, Math.ceil(cores * 0.8), memory ? Math.ceil(memory) : 10)));
    return { initial, ceiling };
}

export function runAdaptiveImageBatch<T>(
    jobs: readonly T[], run: (job: T) => Promise<void>, { initial, ceiling }: ReturnType<typeof batchImageCapacity>,
    timing: { now(): number; schedule(callback: () => void, delay?: number): unknown; busyFor?(): number } = {
        now: () => performance.now(),
        schedule: (callback, delay = 16) => setTimeout(callback, delay),
        busyFor: () => foregroundActivity.busyFor(),
    },
) {
    return new Promise<void>((resolve, reject) => {
        foregroundActivity.observe();
        let cursor = 0, active = 0, limit = initial, scheduled = false, wasBusy = false;
        const rampInterval = 750;
        let nextRamp = timing.now() + rampInterval;
        let failure: { reason: unknown } | undefined;
        const foregroundDelay = () => {
            const delay = timing.busyFor?.() || 0;
            if (delay && !wasBusy) limit = Math.max(1, Math.floor(limit / 2));
            if (delay || wasBusy) nextRamp = timing.now() + rampInterval;
            wasBusy = Boolean(delay);
            return delay;
        };
        const advance = () => {
            if (cursor === jobs.length) {
                if (!active) failure ? reject(failure.reason) : resolve();
                return;
            }
            const busy = foregroundDelay();
            if (scheduled || (active >= limit && limit >= ceiling && !busy)) return;
            const now = timing.now();
            const delay = Math.max(16, busy || (active >= limit ? Math.min(50, nextRamp - now) : 0));
            scheduled = true;
            timing.schedule(() => {
                scheduled = false;
                if (cursor === jobs.length) return;
                const checkedAt = timing.now();
                if (foregroundDelay()) {
                    advance();
                    return;
                }
                if (!busy && checkedAt - now - delay > 48) {
                    limit = Math.max(1, Math.floor(limit / 2));
                    nextRamp = checkedAt + rampInterval;
                } else if (checkedAt >= nextRamp && active >= limit) {
                    limit = Math.min(ceiling, limit + 1);
                    nextRamp = checkedAt + rampInterval;
                }
                if (active < limit) start();
                advance();
            }, delay);
        };
        const start = () => {
            if (cursor >= jobs.length || active >= limit) return;
            active++;
            void run(jobs[cursor++]).catch(reason => {
                failure ??= { reason };
            }).finally(() => {
                active--;
                advance();
            });
        };
        if (!timing.busyFor?.()) {
            for (let index = 0; index < Math.min(initial, jobs.length); index++) start();
        }
        advance();
    });
}

type BatchGenerationPort = {
    projectId: string;
    nodesRef: RefObject<CanvasNodeData[]>;
    connectionsRef: RefObject<CanvasConnection[]>;
    effectiveConfig: ReturnType<typeof useEffectiveConfig>;
    setNodes: (update: CanvasNodeData[] | ((previous: CanvasNodeData[]) => CanvasNodeData[])) => void;
    setConnections: Dispatch<SetStateAction<CanvasConnection[]>>;
    setSelectedNodeIds: Dispatch<SetStateAction<Set<string>>>;
    setSelectedConnectionId: Dispatch<SetStateAction<string | null>>;
    handleGenerateNode: (id: string, mode: CanvasNodeGenerationMode, prompt: string, placement?: BatchResultPlacement) => Promise<unknown>;
    saveCanvas?: (id: string, options?: { force?: boolean }) => Promise<unknown>;
    message: MessageInstance;
};
export function useCanvasBatchGeneration({ projectId, nodesRef, connectionsRef, effectiveConfig, setNodes, setConnections, setSelectedNodeIds, setSelectedConnectionId, handleGenerateNode, saveCanvas = async () => {}, message }: BatchGenerationPort) {
    const NODE_STATUS_LOADING = "loading";
    const addGenerationConfigsForPromptNodes = useCallback(() => {
        const promptNodes = nodesRef.current.filter((node) => !(node.metadata as ProductPromptMetadata)?.productPromptRetired
            && (promptDocument(node) || node.type === CanvasNodeType.Text && Boolean((node.metadata?.content || node.metadata?.prompt || "").trim())));
        const connectedPromptIds = new Set(connectionsRef.current.map((connection) => connection.fromNodeId));
        const candidates = promptNodes.filter((node) => !connectedPromptIds.has(node.id));
        if (!candidates.length) {
            message.info("没有找到尚未连接生成配置的提示词卡片");
            return;
        }
        const configSpec = getNodeSpec(CanvasNodeType.Config);
        const occupied = [...nodesRef.current];
        const created: CanvasNodeData[] = [];
        const nextConnections = [...connectionsRef.current];
        candidates.forEach((sourceNode) => {
            const document = promptDocument(sourceNode);
            const mode = promptGenerationMode(sourceNode, nodesRef.current, connectionsRef.current) || "image";
            const x = sourceNode.position.x + sourceNode.width + 96;
            const configNode = placeAlignedGenerationConfig(sourceNode, createCanvasNode(CanvasNodeType.Config, { x: x + configSpec.width / 2, y: sourceNode.position.y + sourceNode.height / 2 }, {
                prompt: "",
                model: effectiveConfig.imageModel || effectiveConfig.model,
                size: effectiveConfig.size,
                count: getGenerationCount(effectiveConfig.canvasImageCount || effectiveConfig.count),
                // Excel prompt cards can contain image parameters in their
                // text rather than explicit metadata. Parse the same prompt
                // contract used by normal generation so the new config card
                // is a complete snapshot and does not fall back to globals.
                ...promptGenerationPatch(String(sourceNode.metadata?.content || sourceNode.metadata?.prompt || "")),
                ...generationSettingsFromNode(sourceNode),
                generationMode: mode,
                ...(mode !== "image" ? { model: mode === "video" ? effectiveConfig.videoModel : mode === "audio" ? effectiveConfig.audioModel : effectiveConfig.textModel } : {}),
                ...(document ? { ...productImageConfig(document, effectiveConfig.imageModel || effectiveConfig.model), productPromptConfigKey: sourceNode.id } : {}),
            }), occupied);
            if (document) {
                configNode.title = `${sourceNode.title} · 生图`;
                configNode.metadata = { ...configNode.metadata, productPromptConfigSignature: productConfigSignature(configNode) } as ProductPromptMetadata;
            }
            created.push(configNode);
            occupied.push(configNode);
            nextConnections.push({ id: nanoid(), fromNodeId: sourceNode.id, toNodeId: configNode.id });
        });
        const nextNodes = [...nodesRef.current, ...created];
        nodesRef.current = nextNodes;
        connectionsRef.current = nextConnections;
        setNodes(nextNodes);
        setConnections(nextConnections);
        setSelectedNodeIds(new Set(created.map((node) => node.id)));
        setSelectedConnectionId(null);
        message.success(`已补齐 ${created.length} 个生成配置`);
    }, [effectiveConfig.videoModel, effectiveConfig.audioModel, effectiveConfig.textModel, effectiveConfig.canvasImageCount, effectiveConfig.count, effectiveConfig.imageModel, effectiveConfig.model, effectiveConfig.size, message, setNodes, nodesRef, connectionsRef, setConnections, setSelectedNodeIds, setSelectedConnectionId]);

    const batchGenerationRunning = useRef(false);
    const runConfigNodes = useCallback(async (configNodeIds?: readonly string[]) => {
        if (batchGenerationRunning.current) {
            message.info("当前画布的批量任务仍在执行或保存结果，可在生成配置卡片查看状态，无需重复提交。");
            return;
        }
        const scope = configNodeIds === undefined ? undefined : new Set(configNodeIds);
        const inScope = (node: CanvasNodeData) => node.type === CanvasNodeType.Config && (!scope || scope.has(node.id));
        const configNodes = nodesRef.current.filter((node) => inScope(node) && node.metadata?.status !== NODE_STATUS_LOADING
            && !(node.metadata as ProductPromptMetadata)?.productPromptRetired);
        if (!configNodes.length) {
            const hasRunningConfig = nodesRef.current.some(node => inScope(node) && node.metadata?.status === NODE_STATUS_LOADING);
            message.info(hasRunningConfig ? "生成配置正在执行，可在卡片查看状态或停止任务。" : scope
                ? "本次策划没有可执行的生成配置卡片，可能已移除或停用。" : "画布上没有可执行的生成配置卡片");
            return;
        }
        let jobs: ProductGenerationJob[];
        try {
            jobs = planProductGenerationJobs(configNodes, nodesRef.current, connectionsRef.current, nanoid());
        } catch (error) {
            if (!pulseProductPromptWarning(error)) message.error(error instanceof Error ? error.message : "无法确定批量结果位置");
            return;
        }
        if (!jobs.length) {
            message.info("没有已勾选且可执行的变体，请先勾选需要生成的变体。");
            return;
        }
        batchGenerationRunning.current = true;
        let batchSaveStarted = false;
        try {
            for (const [index, job] of jobs.entries()) {
                if (index > 0 && index % 16 === 0) await new Promise<void>(resolve => setTimeout(resolve, 0));
                const node = generationNodeForExecution(job.source, job.source.id, nodesRef.current, connectionsRef.current);
                if (!ensureModelConfigured(buildGenerationConfig(effectiveConfig, node, job.mode), job.mode)) return;
                if (job.mode === "image") try {
                    const context = buildProductGenerationContext(job.source.id, nodesRef.current, connectionsRef.current, job.prompt, job.placement.productVariant);
                    assertImageReferenceLimit(imageGenerationReferences(job.source, context.referenceImages, effectiveConfig.nodeRegenerateBehavior === "overwrite"));
                } catch (error) {
                    if (!pulseProductPromptWarning(error)) message.error(error instanceof Error ? error.message : "参考图检查未通过");
                    return;
                }
            }
            beginBatchCanvasSave(projectId);
            batchSaveStarted = true;
            const imageNodes = jobs.filter(job => job.mode === "image");
            const boundedNodes = jobs.filter(job => job.mode !== "image");
            const imageCapacity = batchImageCapacity(typeof window === "undefined" ? undefined : window.navigator);
            const notices: string[] = [];
            if (imageNodes.length) notices.push(`已加入 ${imageNodes.length} 个生图任务，共 ${productGenerationImageCount(jobs, effectiveConfig.canvasImageCount || effectiveConfig.count)} 张图片，将按本机负载自动调度`);
            if (boundedNodes.length) {
                const labels = { video: "视频", audio: "音频", text: "文本" };
                const types = [...new Set(boundedNodes.map(job => labels[job.mode as keyof typeof labels]))].join("、");
                notices.push(`已加入 ${boundedNodes.length} 个${types}任务，${boundedNodes.length > 3 ? "最多同时执行 3 个" : "同时执行"}`);
            }
            if (notices.length) message.info(notices.join("；"));
            let failed = 0;
            const runOne = async (job: ProductGenerationJob) => {
                const node = nodesRef.current.find((item) => item.id === job.source.id);
                if (!node || (node.metadata as ProductPromptMetadata)?.productPromptRetired) return;
                try {
                    await handleGenerateNode(node.id, job.mode, job.prompt, job.placement);
                } catch {
                    failed++;
                }
            };
            await settleActivityGroup([
                runAdaptiveImageBatch(imageNodes, runOne, imageCapacity),
                runAdaptiveImageBatch(boundedNodes, runOne, { initial: Math.min(3, imageCapacity.initial), ceiling: 3 }),
            ]);
            if (failed) message.warning(`${failed} 个任务提交失败，其余任务已继续执行`);
        } finally {
            const needsSave = batchSaveStarted ? finishBatchCanvasSave(projectId) : null;
            if (needsSave !== null) {
                let saveOutcome: "saved" | "not-saved" | "failed" = needsSave ? "failed" : "not-saved";
                try {
                    if (needsSave) {
                        // 最终快照保存期间继续保持批量门控；force 只放行这一笔
                        // 收尾保存，避免 React 订阅在其前后插入普通整画布写入。
                        await saveCanvas(projectId, { force: true });
                        saveOutcome = "saved";
                    }
                } catch (error) {
                    message.error(error instanceof Error ? `批量任务已结束，但最终画布保存未确认：${error.message}` : "批量任务已结束，但最终画布保存未确认。请检查保存状态后重试。");
                } finally {
                    completeBatchCanvasSave(projectId, saveOutcome);
                }
            }
            batchGenerationRunning.current = false;
        }
    }, [handleGenerateNode, message, nodesRef, connectionsRef, effectiveConfig, projectId, saveCanvas]);

    const generateConfigNodes = useCallback((configNodeIds: readonly string[]) => runConfigNodes(configNodeIds ?? []), [runConfigNodes]);
    const generateAllConfigNodes = useCallback(() => runConfigNodes(), [runConfigNodes]);

    const completeAndGenerateRunning = useRef(false);
    const completeAndGenerateAll = useCallback(async () => {
        if (completeAndGenerateRunning.current) {
            message.info("正在补齐生成配置、执行任务或保存结果，可在生成配置卡片查看状态，无需重复提交。");
            return;
        }
        const candidates = nodesRef.current.filter(node => node.type === CanvasNodeType.Config
            || (promptDocument(node) || node.type === CanvasNodeType.Text) && !connectionsRef.current.some(edge => edge.fromNodeId === node.id));
        for (const node of candidates) {
            if ((node.metadata as ProductPromptMetadata)?.productPromptRetired) continue;
            const mode = node.metadata?.generationMode || promptGenerationMode(node, nodesRef.current, connectionsRef.current) || "image";
            const target = node.type === CanvasNodeType.Config ? generationNodeForExecution(node, node.id, nodesRef.current, connectionsRef.current) : undefined;
            if (!ensureModelConfigured(buildGenerationConfig(effectiveConfig, target, mode), mode)) return;
        }
        completeAndGenerateRunning.current = true;
        beginBatchCanvasSave(projectId);
        try {
            // Completion updates nodesRef/connectionsRef synchronously, so
            // generation includes the new cards without waiting on a render.
            addGenerationConfigsForPromptNodes();
            await generateAllConfigNodes();
        } catch {
            message.error("批量生成未完成，请检查生成任务的错误信息后重试");
        } finally {
            const needsSave = finishBatchCanvasSave(projectId);
            if (needsSave !== null) {
                let saveOutcome: "saved" | "not-saved" | "failed" = needsSave ? "failed" : "not-saved";
                try {
                    if (needsSave) {
                        await saveCanvas(projectId, { force: true });
                        saveOutcome = "saved";
                    }
                } catch (error) {
                    message.error(error instanceof Error ? `批量任务已结束，但最终画布保存未确认：${error.message}` : "批量任务已结束，但最终画布保存未确认。请检查保存状态后重试。");
                } finally {
                    completeBatchCanvasSave(projectId, saveOutcome);
                }
            }
            completeAndGenerateRunning.current = false;
        }
    }, [addGenerationConfigsForPromptNodes, generateAllConfigNodes, message, projectId, saveCanvas, nodesRef, connectionsRef, effectiveConfig]);

    return { addGenerationConfigsForPromptNodes, generateConfigNodes, generateAllConfigNodes, completeAndGenerateAll };
}
