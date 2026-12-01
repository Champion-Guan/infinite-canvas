import type { CanvasNodeMetadata } from "@/types/canvas";
import type { CanvasNodeContext } from "@/types/canvas-plugin";

export const planningSourceChangedCode = "product_planning_source_changed";
export const planningSourceChangedMessage = "当前资料或策划设置与原任务不一致。可按当前资料重新策划，原有卡片会保留到新方案写入。";

export type ProductPlanningTask = { id: string; startedAt: number; status: "loading" | "success" | "error" | "idle"; productId?: string; nodeId?: string; failureCode?: typeof planningSourceChangedCode; unconfirmedTaskId?: string };
type PlanningMetadata = CanvasNodeMetadata & { productPlanningTask?: ProductPlanningTask };

export async function runProductPlanningTask<T>(ctx: CanvasNodeContext, signal: AbortSignal, work: () => Promise<T>, productId?: string): Promise<T> {
    signal.throwIfAborted();
    const task: ProductPlanningTask = { id: crypto.randomUUID(), startedAt: Date.now(), status: "loading",
        ...(productId ? { productId, nodeId: ctx.node.id } : {}) };
    const current = () => ctx.getNode(ctx.node.id);
    if (!current()) throw Error("产品参数卡已移除。");
    ctx.updateMetadata({ productPlanningTask: task } as PlanningMetadata);
    const settle = (status: ProductPlanningTask["status"], error?: Pick<ProductPlanningTask, "failureCode" | "unconfirmedTaskId">) => {
        const value = (current()?.metadata as PlanningMetadata | undefined)?.productPlanningTask;
        if (value?.id === task.id && value.status !== status)
            ctx.updateMetadata({ productPlanningTask: { ...task, status, ...error } } as PlanningMetadata);
    };
    const cancel = () => settle("idle");
    signal.addEventListener("abort", cancel, { once: true });
    try {
        const result = await work();
        signal.throwIfAborted();
        // The workflow returns only after its result and recovery markers have
        // been saved; format repair and intermediate receipts are still loading.
        settle("success");
        return result;
    } catch (error) {
        const failure = error as { code?: string; planningTaskId?: string } | null;
        const details = failure?.code === planningSourceChangedCode ? { failureCode: planningSourceChangedCode } as const
            : failure?.code === "generation_result_unknown" && failure.planningTaskId ? { unconfirmedTaskId: failure.planningTaskId } : undefined;
        settle(signal.aborted ? "idle" : "error", signal.aborted ? undefined : details);
        throw error;
    } finally { signal.removeEventListener("abort", cancel); }
}
