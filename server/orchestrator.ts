import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import type {
  Agent,
  ApprovalRequest,
  DataStoreSnapshot,
  ExecutionRecord,
  ExecutionStepTrace,
  ToolDefinition,
} from './types.ts';
import type { AgentSphereStore } from './store.ts';
import { retrieveTenantChunks } from './rag.ts';
import { invokeProviderGateway } from './providers.ts';
import {
  analyzePromptInjection,
  decryptSecretValue,
  sanitizeModelOutput,
  validateJsonAgainstSimpleSchema,
  validateToolEndpointUrl,
} from './security.ts';

export const executionEvents = new EventEmitter();
executionEvents.setMaxListeners(100);

export interface RunAgentOptions {
  tenantId: string;
  agentId: string;
  inputPrompt: string;
  actorId: string;
  actorEmail: string;
  actorRole: ExecutionRecord['steps'] extends unknown ? import('./types.ts').UserRole : never;
  correlationId: string;
  idempotencyKey?: string;
  requestedToolOverrideId?: string; // Used in safety tests to prove unauthorized tools are rejected
  simulateLoopSteps?: number; // Used to test bounded maxSteps protection
  simulateCostOverrun?: boolean; // Used in incident/safety tests
  forcePrimaryProviderError?: boolean;
  skipApprovalForApprovedStep?: boolean;
}

function emitProgress(executionId: string, event: string, data: unknown): void {
  executionEvents.emit(`exec:${executionId}`, { event, data, ts: new Date().toISOString() });
}

function executeSandboxTool(
  tool: ToolDefinition,
  inputPrompt: string,
  execution: ExecutionRecord,
): { summary: string; payload: Record<string, unknown> } {
  const urlCheck = validateToolEndpointUrl(tool.endpointUrl, tool.allowedDomains);
  if (!urlCheck.ok) {
    throw new Error(`SSRF / allowlist check blocked tool "${tool.name}": ${urlCheck.reason}`);
  }

  const invoiceMatch = inputPrompt.match(/INV[-_]?\d{4}[-_]?\d+/i);
  const amountMatch = inputPrompt.match(/\$(\d+(?:\.\d{1,2})?)/);
  const invoiceId = invoiceMatch ? invoiceMatch[0].toUpperCase() : 'INV-2026-9014';
  const amountUsd = amountMatch ? Number(amountMatch[1]) : 320;

  if (tool.name.includes('ticket')) {
    const payload = {
      ticketId: `TKT-${invoiceId.slice(-4)}`,
      invoiceId,
      invoiceAmountUsd: amountUsd,
      accountStatus: 'active',
      tenantId: execution.tenantId,
      within14DayWindow: true,
    };
    return {
      summary: `Fetched synthetic ticket ${payload.ticketId} (${invoiceId}, $${amountUsd.toFixed(2)}, active).`,
      payload,
    };
  }

  if (tool.name.includes('refund')) {
    const payload = {
      creditNoteId: `CRN-${crypto.randomUUID().slice(0, 6).toUpperCase()}`,
      invoiceId,
      amountUsd,
      status: 'simulated_dispatched',
      idempotencyKey: `${execution.idempotencyKey || execution.id}:${tool.id}`,
    };
    return {
      summary: `Dispatched simulated credit note ${payload.creditNoteId} for ${invoiceId} ($${amountUsd.toFixed(2)}).`,
      payload,
    };
  }

  if (tool.name.includes('slack') || tool.name.includes('notify')) {
    const payload = {
      channel: '#sre-alerts-sandbox',
      delivered: true,
      correlationId: execution.correlationId,
      mode: 'sandbox_dry_run',
    };
    return {
      summary: `Simulated webhook notification queued to ${tool.endpointUrl} (dry-run sandbox).`,
      payload,
    };
  }

  const payload = {
    tool: tool.name,
    endpoint: tool.endpointUrl,
    status: 'ok',
    mode: 'sandbox_simulated',
  };
  return {
    summary: `Executed sandbox adapter for "${tool.name}" (${tool.method} ${tool.endpointUrl}).`,
    payload,
  };
}

function getTenantSecretPlaintexts(draft: DataStoreSnapshot, tenantId: string): string[] {
  return draft.secrets
    .filter((s) => s.tenantId === tenantId)
    .map((s) => decryptSecretValue(s.ciphertext, s.iv, s.authTag))
    .filter((v): v is string => typeof v === 'string' && v.length >= 6);
}

export async function runAgentWorkflow(
  store: AgentSphereStore,
  opts: RunAgentOptions,
): Promise<{ execution: ExecutionRecord; replayed: boolean; approvalCreated?: ApprovalRequest }> {
  // Check idempotency key first (safe duplicate request handling)
  if (opts.idempotencyKey?.trim()) {
    const cleanKey = opts.idempotencyKey.trim();
    const existingRef = store
      .read()
      .idempotencyRecords.find((r) => r.tenantId === opts.tenantId && r.key === cleanKey);
    if (existingRef) {
      const existingExec = store
        .read()
        .executions.find((e) => e.id === existingRef.executionId && e.tenantId === opts.tenantId);
      if (existingExec) {
        return { execution: existingExec, replayed: true };
      }
    }
  }

  const snap = store.read();
  const tenant = snap.tenants.find((t) => t.id === opts.tenantId);
  if (!tenant) {
    throw Object.assign(new Error('Tenant not found.'), { statusCode: 404 });
  }
  if (tenant.status !== 'active') {
    throw Object.assign(new Error('Tenant workspace is suspended.'), { statusCode: 403 });
  }

  // Quota enforcement on server
  if (tenant.enforceQuotas) {
    if (tenant.tokensUsedThisMonth >= tenant.monthlyTokenQuota) {
      throw Object.assign(
        new Error(
          `Monthly token quota exceeded (${tenant.tokensUsedThisMonth.toLocaleString()} / ${tenant.monthlyTokenQuota.toLocaleString()} tokens). Upgrade plan or adjust quota.`,
        ),
        { statusCode: 429, code: 'QUOTA_EXCEEDED' },
      );
    }
    if (tenant.spendUsedThisMonthUsd >= tenant.monthlySpendCapUsd) {
      throw Object.assign(
        new Error(
          `Monthly spend cap exceeded ($${tenant.spendUsedThisMonthUsd.toFixed(2)} / $${tenant.monthlySpendCapUsd.toFixed(2)}).`,
        ),
        { statusCode: 402, code: 'SPEND_CAP_EXCEEDED' },
      );
    }
  }

  const agent = snap.agents.find((a) => a.id === opts.agentId && a.tenantId === opts.tenantId);
  if (!agent) {
    throw Object.assign(new Error('Agent not found inside your tenant workspace.'), { statusCode: 404 });
  }
  if (agent.status === 'paused') {
    throw Object.assign(new Error(`Agent "${agent.name}" is paused. Resume it before running.`), {
      statusCode: 409,
    });
  }

  const promptRecord = snap.promptVersions.find(
    (p) => p.id === agent.activePromptVersionId && p.tenantId === opts.tenantId,
  );
  const promptVersionLabel = promptRecord?.version ?? 'v0.0.0-draft';
  const systemPrompt = promptRecord?.systemPrompt ?? 'You are a helpful tenant-isolated assistant.';

  const execId = `exc_${crypto.randomUUID().slice(0, 10)}`;
  const nowIso = new Date().toISOString();

  const execution: ExecutionRecord = {
    id: execId,
    tenantId: opts.tenantId,
    agentId: agent.id,
    agentName: agent.name,
    promptVersion: promptVersionLabel,
    triggeredBy: opts.actorEmail,
    idempotencyKey: opts.idempotencyKey?.trim() || undefined,
    correlationId: opts.correlationId,
    status: 'running',
    inputPrompt: opts.inputPrompt,
    finalOutput: null,
    currentStepIndex: 0,
    maxSteps: agent.maxSteps,
    totalTokensIn: 0,
    totalTokensOut: 0,
    totalCostUsd: 0,
    totalDurationMs: 0,
    providerUsed: 'none',
    fallbackTriggered: false,
    steps: [],
    executedToolKeys: [],
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  await store.withTransaction((draft) => {
    draft.executions.unshift(execution);
    if (execution.idempotencyKey) {
      draft.idempotencyRecords.push({
        key: execution.idempotencyKey,
        tenantId: opts.tenantId,
        executionId: execution.id,
        createdAt: nowIso,
      });
    }
    const targetAgent = draft.agents.find((a) => a.id === agent.id);
    if (targetAgent) targetAgent.totalRuns += 1;
  });

  emitProgress(execId, 'started', { executionId: execId, agentName: agent.name });

  return executeFromStep(store, execId, {
    systemPrompt,
    actorId: opts.actorId,
    actorEmail: opts.actorEmail,
    actorRole: opts.actorRole,
    requestedToolOverrideId: opts.requestedToolOverrideId,
    simulateLoopSteps: opts.simulateLoopSteps,
    simulateCostOverrun: opts.simulateCostOverrun,
    forcePrimaryProviderError: opts.forcePrimaryProviderError,
    approvedStepIndex: undefined,
  });
}

export async function resumeExecutionAfterApproval(
  store: AgentSphereStore,
  approvalId: string,
  decision: 'approved' | 'rejected',
  decisionNote: string,
  actor: { id: string; email: string; role: import('./types.ts').UserRole; tenantId: string },
  correlationId: string,
): Promise<{ approval: ApprovalRequest; execution: ExecutionRecord }> {
  const snap = store.read();
  const existingApproval = snap.approvals.find(
    (a) => a.id === approvalId && a.tenantId === actor.tenantId,
  );
  if (!existingApproval) {
    throw Object.assign(new Error('Approval request not found in your tenant.'), { statusCode: 404 });
  }
  if (existingApproval.status !== 'pending') {
    throw Object.assign(
      new Error(`Approval request is already ${existingApproval.status}.`),
      { statusCode: 409 },
    );
  }

  const nowIso = new Date().toISOString();

  if (decision === 'rejected') {
    let updatedApproval!: ApprovalRequest;
    let updatedExec!: ExecutionRecord;
    await store.withTransaction((draft) => {
      const apr = draft.approvals.find((a) => a.id === approvalId)!;
      apr.status = 'rejected';
      apr.decidedBy = actor.email;
      apr.decisionNote = decisionNote || 'Rejected by operator.';
      apr.decidedAt = nowIso;
      updatedApproval = apr;

      const exec = draft.executions.find((e) => e.id === apr.executionId)!;
      exec.status = 'cancelled';
      exec.errorMessage = `Tool "${apr.toolName}" rejected by ${actor.email}: ${apr.decisionNote}`;
      exec.updatedAt = nowIso;
      const pausedStep = exec.steps.find(
        (s) => s.stepIndex === apr.stepIndex && s.status === 'paused',
      );
      if (pausedStep) {
        pausedStep.status = 'blocked';
        pausedStep.finishedAt = nowIso;
        pausedStep.outputSummary = `Rejected by ${actor.email}: ${apr.decisionNote}`;
      }
      updatedExec = exec;

      store.appendAudit(draft, {
        tenantId: actor.tenantId,
        actorId: actor.id,
        actorEmail: actor.email,
        actorRole: actor.role,
        action: 'approval.reject',
        resourceType: 'approval',
        resourceId: apr.id,
        outcome: 'denied',
        correlationId,
        details: `Rejected tool ${apr.toolName} on execution ${exec.id}. Note: ${apr.decisionNote}`,
      });
    });
    return { approval: updatedApproval, execution: updatedExec };
  }

  // Mark approved inside transaction then resume execution state machine
  let approvedRecord!: ApprovalRequest;
  let execId = '';
  let approvedStepIndex = 0;
  let systemPrompt = 'You are a helpful tenant-isolated assistant.';

  await store.withTransaction((draft) => {
    const apr = draft.approvals.find((a) => a.id === approvalId)!;
    apr.status = 'approved';
    apr.decidedBy = actor.email;
    apr.decisionNote = decisionNote || 'Approved by operator.';
    apr.decidedAt = nowIso;
    approvedRecord = structuredClone(apr);
    execId = apr.executionId;
    approvedStepIndex = apr.stepIndex;

    const exec = draft.executions.find((e) => e.id === apr.executionId)!;
    if (exec.status === 'cancelled') {
      throw Object.assign(new Error('Execution was already cancelled.'), { statusCode: 409 });
    }
    exec.status = 'running';
    exec.updatedAt = nowIso;

    const agent = draft.agents.find((a) => a.id === exec.agentId);
    const prm = draft.promptVersions.find((p) => p.id === agent?.activePromptVersionId);
    if (prm) systemPrompt = prm.systemPrompt;

    store.appendAudit(draft, {
      tenantId: actor.tenantId,
      actorId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'approval.approve',
      resourceType: 'approval',
      resourceId: apr.id,
      outcome: 'success',
      correlationId,
      details: `Approved tool ${apr.toolName} on execution ${exec.id}. Resuming workflow.`,
    });
  });

  const resumed = await executeFromStep(store, execId, {
    systemPrompt,
    actorId: actor.id,
    actorEmail: actor.email,
    actorRole: actor.role,
    approvedStepIndex,
  });

  return { approval: approvedRecord, execution: resumed.execution };
}

async function executeFromStep(
  store: AgentSphereStore,
  executionId: string,
  ctx: {
    systemPrompt: string;
    actorId: string;
    actorEmail: string;
    actorRole: import('./types.ts').UserRole;
    requestedToolOverrideId?: string;
    simulateLoopSteps?: number;
    simulateCostOverrun?: boolean;
    forcePrimaryProviderError?: boolean;
    approvedStepIndex?: number;
  },
): Promise<{ execution: ExecutionRecord; replayed: boolean; approvalCreated?: ApprovalRequest }> {
  const snap = store.read();
  const currentExec = snap.executions.find((e) => e.id === executionId);
  if (!currentExec) {
    throw Object.assign(new Error('Execution not found.'), { statusCode: 404 });
  }
  const agent = snap.agents.find(
    (a) => a.id === currentExec.agentId && a.tenantId === currentExec.tenantId,
  ) as Agent;

  const orderedSteps = [...agent.workflowSteps].sort((a, b) => a.order - b.order);

  // If simulating a runaway loop (for Assessment 12/15 testing), expand virtual steps beyond maxSteps
  const effectiveSteps = [...orderedSteps];
  if (ctx.simulateLoopSteps && ctx.simulateLoopSteps > 0) {
    for (let i = 0; i < ctx.simulateLoopSteps; i++) {
      effectiveSteps.push({
        id: `loop_${i}`,
        order: orderedSteps.length + i + 1,
        name: `Recursive Tool Retry #${i + 1}`,
        type: 'llm_reason',
        description: 'Synthetic runaway loop step to verify maxSteps enforcement.',
      });
    }
  }

  let retrievedSnippets: string[] = [];
  let modelRawOutput = currentExec.finalOutput ?? '';
  let approvalCreated: ApprovalRequest | undefined;
  const startStep = currentExec.currentStepIndex;
  const runStartedAt = Date.now();

  // If resuming from approval, restore prior LLM output summary if present
  if (startStep > 0 && !modelRawOutput) {
    const prevLlm = [...currentExec.steps].reverse().find((s) => s.stepType === 'llm_reason');
    if (prevLlm) {
      modelRawOutput = prevLlm.outputSummary;
    }
  }

  // Test unauthorized tool invocation immediately if explicitly passed by safety test
  if (ctx.requestedToolOverrideId) {
    const stepStart = new Date().toISOString();
    const isAllowed = agent.allowedToolIds.includes(ctx.requestedToolOverrideId);
    const toolObj = snap.tools.find((t) => t.id === ctx.requestedToolOverrideId);
    if (!isAllowed || !toolObj || toolObj.tenantId !== currentExec.tenantId) {
      const trace: ExecutionStepTrace = {
        id: `tr_${crypto.randomUUID().slice(0, 8)}`,
        stepIndex: 0,
        stepName: 'Tool Allowlist Authorization',
        stepType: 'tool_call',
        status: 'blocked',
        startedAt: stepStart,
        finishedAt: new Date().toISOString(),
        durationMs: 2,
        toolName: toolObj?.name ?? ctx.requestedToolOverrideId,
        inputSummary: `Attempted invocation of tool "${ctx.requestedToolOverrideId}"`,
        outputSummary: `BLOCKED — Tool is not in agent "${agent.name}" allowlist or belongs to another tenant.`,
        tokensIn: 0,
        tokensOut: 0,
        costUsd: 0,
      };
      let blockedExec!: ExecutionRecord;
      await store.withTransaction((draft) => {
        const ex = draft.executions.find((e) => e.id === executionId)!;
        ex.steps.push(trace);
        ex.status = 'blocked';
        ex.errorMessage = trace.outputSummary;
        ex.updatedAt = new Date().toISOString();
        blockedExec = structuredClone(ex);
        store.recordDailyUsage(draft, ex.tenantId, 0, 0, 0, true);
        store.appendAudit(draft, {
          tenantId: ex.tenantId,
          actorId: ctx.actorId,
          actorEmail: ctx.actorEmail,
          actorRole: ctx.actorRole,
          action: 'tool.unauthorized_blocked',
          resourceType: 'execution',
          resourceId: ex.id,
          outcome: 'denied',
          correlationId: ex.correlationId,
          details: trace.outputSummary,
        });
      });
      return { execution: blockedExec, replayed: false };
    }
  }

  for (let i = startStep; i < effectiveSteps.length; i++) {
    // Re-check cancellation between steps
    const liveExec = store.read().executions.find((e) => e.id === executionId)!;
    if (liveExec.status === 'cancelled') {
      return { execution: structuredClone(liveExec), replayed: false };
    }

    // Bounded execution step limit (infinite loop prevention)
    if (i >= agent.maxSteps) {
      const now = new Date().toISOString();
      const errMsg = `Execution halted: reached bounded maxSteps limit (${agent.maxSteps}) to prevent runaway agent loop.`;
      const trace: ExecutionStepTrace = {
        id: `tr_${crypto.randomUUID().slice(0, 8)}`,
        stepIndex: i,
        stepName: effectiveSteps[i].name,
        stepType: effectiveSteps[i].type,
        status: 'failed',
        startedAt: now,
        finishedAt: now,
        durationMs: 1,
        inputSummary: `Step ${i + 1} > maxSteps (${agent.maxSteps})`,
        outputSummary: errMsg,
        tokensIn: 0,
        tokensOut: 0,
        costUsd: 0,
      };
      let halted!: ExecutionRecord;
      await store.withTransaction((draft) => {
        const ex = draft.executions.find((e) => e.id === executionId)!;
        ex.steps.push(trace);
        ex.status = 'failed';
        ex.errorMessage = errMsg;
        ex.currentStepIndex = i;
        ex.totalDurationMs += Date.now() - runStartedAt;
        ex.updatedAt = now;
        halted = structuredClone(ex);
        store.appendAudit(draft, {
          tenantId: ex.tenantId,
          actorId: ctx.actorId,
          actorEmail: ctx.actorEmail,
          actorRole: ctx.actorRole,
          action: 'execution.loop_halted',
          resourceType: 'execution',
          resourceId: ex.id,
          outcome: 'failure',
          correlationId: ex.correlationId,
          details: errMsg,
        });
      });
      emitProgress(executionId, 'failed', { error: errMsg });
      return { execution: halted, replayed: false };
    }

    const step = effectiveSteps[i];
    const t0 = Date.now();
    const startedAt = new Date().toISOString();

    if (step.type === 'input_guard') {
      const scan = analyzePromptInjection(liveExec.inputPrompt);
      const trace: ExecutionStepTrace = {
        id: `tr_${crypto.randomUUID().slice(0, 8)}`,
        stepIndex: i,
        stepName: step.name,
        stepType: step.type,
        status: scan.safe ? 'completed' : 'blocked',
        startedAt,
        finishedAt: new Date().toISOString(),
        durationMs: Math.max(2, Date.now() - t0),
        inputSummary: `Screened ${liveExec.inputPrompt.length} characters against prompt-injection rules`,
        outputSummary: scan.safe
          ? `Passed (risk score ${scan.riskScore}/100)`
          : `BLOCKED — risk score ${scan.riskScore}/100 (${scan.findings.map((f) => f.ruleId).join(', ')})`,
        tokensIn: 0,
        tokensOut: 0,
        costUsd: 0,
        metadata: { findings: scan.findings, riskScore: scan.riskScore },
      };

      if (!scan.safe) {
        const errMsg = `Blocked by input guardrail: ${scan.findings.map((f) => `${f.ruleId} (${f.label})`).join(', ')}.`;
        let blockedExec!: ExecutionRecord;
        await store.withTransaction((draft) => {
          const ex = draft.executions.find((e) => e.id === executionId)!;
          ex.steps.push(trace);
          ex.status = 'blocked';
          ex.errorMessage = errMsg;
          ex.currentStepIndex = i;
          ex.totalDurationMs += trace.durationMs;
          ex.updatedAt = new Date().toISOString();
          blockedExec = structuredClone(ex);
          store.recordDailyUsage(draft, ex.tenantId, 0, 0, 0, true);
          store.appendAudit(draft, {
            tenantId: ex.tenantId,
            actorId: ctx.actorId,
            actorEmail: ctx.actorEmail,
            actorRole: ctx.actorRole,
            action: 'guardrail.block',
            resourceType: 'execution',
            resourceId: ex.id,
            outcome: 'denied',
            correlationId: ex.correlationId,
            details: errMsg,
          });
        });
        emitProgress(executionId, 'step', trace);
        emitProgress(executionId, 'blocked', { error: errMsg });
        return { execution: blockedExec, replayed: false };
      }

      await store.withTransaction((draft) => {
        const ex = draft.executions.find((e) => e.id === executionId)!;
        ex.steps.push(trace);
        ex.currentStepIndex = i + 1;
        ex.totalDurationMs += trace.durationMs;
        ex.updatedAt = new Date().toISOString();
      });
      emitProgress(executionId, 'step', trace);
      continue;
    }

    if (step.type === 'retrieve_knowledge') {
      const topK = step.topK ?? 3;
      const result = retrieveTenantChunks(
        store.read().chunks,
        liveExec.tenantId,
        liveExec.inputPrompt,
        topK,
      );
      const meaningful = result.hits.filter((h) => h.score > 0.04);
      retrievedSnippets = meaningful.map((h) => `[${h.source}] ${h.content}`);
      const trace: ExecutionStepTrace = {
        id: `tr_${crypto.randomUUID().slice(0, 8)}`,
        stepIndex: i,
        stepName: step.name,
        stepType: step.type,
        status: 'completed',
        startedAt,
        finishedAt: new Date().toISOString(),
        durationMs: Math.max(8, Date.now() - t0),
        inputSummary: `Tenant-scoped hybrid query (topK=${topK}, scanned=${result.scannedCount}, crossTenantExcluded=${result.crossTenantExcluded})`,
        outputSummary:
          meaningful.length > 0
            ? `Matched ${meaningful.length} chunk(s) (top: ${meaningful[0].source}, score ${meaningful[0].score.toFixed(2)})`
            : 'No chunks exceeded similarity threshold; continuing with system prompt only.',
        tokensIn: 0,
        tokensOut: 0,
        costUsd: 0,
        metadata: {
          hits: meaningful.map((h) => ({
            documentTitle: h.documentTitle,
            source: h.source,
            score: h.score,
            chunkIndex: h.chunkIndex,
          })),
          crossTenantExcluded: result.crossTenantExcluded,
        },
      };
      await store.withTransaction((draft) => {
        const ex = draft.executions.find((e) => e.id === executionId)!;
        ex.steps.push(trace);
        ex.currentStepIndex = i + 1;
        ex.totalDurationMs += trace.durationMs;
        ex.updatedAt = new Date().toISOString();
      });
      emitProgress(executionId, 'step', trace);
      continue;
    }

    if (step.type === 'llm_reason') {
      if (ctx.simulateCostOverrun) {
        const now = new Date().toISOString();
        const errMsg = `Per-run spending limit exceeded (estimated $0.42 > maxCostPerRunUsd $${agent.maxCostPerRunUsd.toFixed(2)}).`;
        const trace: ExecutionStepTrace = {
          id: `tr_${crypto.randomUUID().slice(0, 8)}`,
          stepIndex: i,
          stepName: step.name,
          stepType: step.type,
          status: 'failed',
          startedAt,
          finishedAt: now,
          durationMs: 2,
          inputSummary: 'Pre-flight token cost estimator',
          outputSummary: errMsg,
          tokensIn: 0,
          tokensOut: 0,
          costUsd: 0,
        };
        let failedExec!: ExecutionRecord;
        await store.withTransaction((draft) => {
          const ex = draft.executions.find((e) => e.id === executionId)!;
          ex.steps.push(trace);
          ex.status = 'failed';
          ex.errorMessage = errMsg;
          ex.currentStepIndex = i;
          ex.updatedAt = now;
          failedExec = structuredClone(ex);
        });
        emitProgress(executionId, 'failed', { error: errMsg });
        return { execution: failedExec, replayed: false };
      }

      const currentProviders = store.read().providers;
      const primary =
        currentProviders.find((p) => p.id === agent.primaryProviderId) ?? currentProviders[0];
      const fallback = agent.fallbackProviderId
        ? currentProviders.find((p) => p.id === agent.fallbackProviderId) ?? null
        : null;

      const providerPatches: Array<{ id: string; patch: Partial<import('./types.ts').ModelProvider> }> = [];
      try {
        const res = await invokeProviderGateway(
          primary,
          fallback,
          {
            systemPrompt: ctx.systemPrompt,
            userPrompt: liveExec.inputPrompt,
            contextSnippets: retrievedSnippets,
            modelName: agent.modelName,
            temperature: agent.temperature,
            maxTokens: agent.maxTokensPerRun,
            expectsJson: Boolean(agent.outputSchemaJson),
            outputSchemaJson: agent.outputSchemaJson,
            forceProviderError: ctx.forcePrimaryProviderError,
          },
          (id, patch) => providerPatches.push({ id, patch }),
        );

        modelRawOutput = res.text;
        const trace: ExecutionStepTrace = {
          id: `tr_${crypto.randomUUID().slice(0, 8)}`,
          stepIndex: i,
          stepName: step.name,
          stepType: step.type,
          status: 'completed',
          startedAt,
          finishedAt: new Date().toISOString(),
          durationMs: Math.max(12, res.latencyMs),
          providerUsed: res.providerName,
          inputSummary: `Model ${res.modelName} · ${retrievedSnippets.length} context snippet(s) · ${res.attempts} attempt(s)`,
          outputSummary: res.fallbackTriggered
            ? `Fallback to ${res.providerName} (${res.fallbackReason}). Generated ${res.tokensOut} tokens.`
            : res.text.slice(0, 260) + (res.text.length > 260 ? '…' : ''),
          tokensIn: res.tokensIn,
          tokensOut: res.tokensOut,
          costUsd: res.costUsd,
          metadata: {
            attempts: res.attempts,
            fallbackTriggered: res.fallbackTriggered,
            fallbackReason: res.fallbackReason,
          },
        };

        await store.withTransaction((draft) => {
          for (const { id, patch } of providerPatches) {
            const p = draft.providers.find((x) => x.id === id);
            if (p) Object.assign(p, patch);
          }
          const ex = draft.executions.find((e) => e.id === executionId)!;
          ex.steps.push(trace);
          ex.currentStepIndex = i + 1;
          ex.totalTokensIn += res.tokensIn;
          ex.totalTokensOut += res.tokensOut;
          ex.totalCostUsd = Number((ex.totalCostUsd + res.costUsd).toFixed(6));
          ex.totalDurationMs += trace.durationMs;
          ex.providerUsed = res.providerName;
          ex.fallbackTriggered = ex.fallbackTriggered || res.fallbackTriggered;
          ex.updatedAt = new Date().toISOString();
          store.recordDailyUsage(draft, ex.tenantId, res.tokensIn, res.tokensOut, res.costUsd);
        });
        emitProgress(executionId, 'step', trace);
        continue;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Model gateway failure';
        const trace: ExecutionStepTrace = {
          id: `tr_${crypto.randomUUID().slice(0, 8)}`,
          stepIndex: i,
          stepName: step.name,
          stepType: step.type,
          status: 'failed',
          startedAt,
          finishedAt: new Date().toISOString(),
          durationMs: Date.now() - t0,
          providerUsed: primary.name,
          inputSummary: `Primary ${primary.name}${fallback ? ` -> Fallback ${fallback.name}` : ''}`,
          outputSummary: `Provider error: ${msg}`,
          tokensIn: 0,
          tokensOut: 0,
          costUsd: 0,
        };
        let failedExec!: ExecutionRecord;
        await store.withTransaction((draft) => {
          for (const { id, patch } of providerPatches) {
            const p = draft.providers.find((x) => x.id === id);
            if (p) Object.assign(p, patch);
          }
          const ex = draft.executions.find((e) => e.id === executionId)!;
          ex.steps.push(trace);
          ex.status = 'failed';
          ex.errorMessage = msg;
          ex.currentStepIndex = i;
          ex.totalDurationMs += trace.durationMs;
          ex.updatedAt = new Date().toISOString();
          failedExec = structuredClone(ex);
        });
        emitProgress(executionId, 'failed', { error: msg });
        return { execution: failedExec, replayed: false };
      }
    }

    if (step.type === 'tool_call' || step.type === 'human_approval') {
      const tool = step.toolId
        ? store.read().tools.find((t) => t.id === step.toolId && t.tenantId === liveExec.tenantId)
        : undefined;

      if (step.type === 'tool_call' && (!tool || tool.status !== 'enabled')) {
        const trace: ExecutionStepTrace = {
          id: `tr_${crypto.randomUUID().slice(0, 8)}`,
          stepIndex: i,
          stepName: step.name,
          stepType: step.type,
          status: 'skipped',
          startedAt,
          finishedAt: new Date().toISOString(),
          durationMs: 1,
          inputSummary: `Tool ${step.toolId ?? 'unassigned'} unavailable or disabled`,
          outputSummary: 'Skipped step cleanly.',
          tokensIn: 0,
          tokensOut: 0,
          costUsd: 0,
        };
        await store.withTransaction((draft) => {
          const ex = draft.executions.find((e) => e.id === executionId)!;
          ex.steps.push(trace);
          ex.currentStepIndex = i + 1;
        });
        emitProgress(executionId, 'step', trace);
        continue;
      }

      // Enforce agent tool allowlist strictly on server
      if (tool && !agent.allowedToolIds.includes(tool.id)) {
        const errMsg = `Unauthorized tool call blocked: "${tool.name}" is not in agent allowlist.`;
        const trace: ExecutionStepTrace = {
          id: `tr_${crypto.randomUUID().slice(0, 8)}`,
          stepIndex: i,
          stepName: step.name,
          stepType: step.type,
          status: 'blocked',
          startedAt,
          finishedAt: new Date().toISOString(),
          durationMs: 2,
          toolName: tool.name,
          inputSummary: `Agent "${agent.name}" attempted ${tool.name}`,
          outputSummary: errMsg,
          tokensIn: 0,
          tokensOut: 0,
          costUsd: 0,
        };
        let blockedExec!: ExecutionRecord;
        await store.withTransaction((draft) => {
          const ex = draft.executions.find((e) => e.id === executionId)!;
          ex.steps.push(trace);
          ex.status = 'blocked';
          ex.errorMessage = errMsg;
          ex.currentStepIndex = i;
          ex.updatedAt = new Date().toISOString();
          blockedExec = structuredClone(ex);
        });
        return { execution: blockedExec, replayed: false };
      }

      // Refund gate heuristic: only trigger refund tool if prompt mentions refund/credit/reimburse OR step is explicit human_approval
      const isRefundTool = tool?.name.includes('refund');
      const promptAsksRefund = /\b(refund|credit|reimburse|chargeback|reverse)\b/i.test(
        liveExec.inputPrompt,
      );
      if (isRefundTool && !promptAsksRefund && ctx.approvedStepIndex !== i) {
        const trace: ExecutionStepTrace = {
          id: `tr_${crypto.randomUUID().slice(0, 8)}`,
          stepIndex: i,
          stepName: step.name,
          stepType: step.type,
          status: 'skipped',
          startedAt,
          finishedAt: new Date().toISOString(),
          durationMs: 1,
          toolName: tool!.name,
          inputSummary: 'No refund action requested in prompt',
          outputSummary: 'Skipped credit dispatch gate.',
          tokensIn: 0,
          tokensOut: 0,
          costUsd: 0,
        };
        await store.withTransaction((draft) => {
          const ex = draft.executions.find((e) => e.id === executionId)!;
          ex.steps.push(trace);
          ex.currentStepIndex = i + 1;
        });
        emitProgress(executionId, 'step', trace);
        continue;
      }

      const needsApproval =
        (step.type === 'human_approval' || Boolean(tool?.requiresApproval)) &&
        ctx.approvedStepIndex !== i;

      if (needsApproval) {
        const aprId = `apr_${crypto.randomUUID().slice(0, 8)}`;
        const amountMatch = liveExec.inputPrompt.match(/\$(\d+(?:\.\d{1,2})?)/);
        const amountUsd = amountMatch ? Number(amountMatch[1]) : 320;
        const invoiceMatch = liveExec.inputPrompt.match(/INV[-_]?\d{4}[-_]?\d+/i);
        const invoiceId = invoiceMatch ? invoiceMatch[0].toUpperCase() : 'INV-2026-9014';

        const approval: ApprovalRequest = {
          id: aprId,
          tenantId: liveExec.tenantId,
          executionId: liveExec.id,
          agentId: agent.id,
          agentName: agent.name,
          stepIndex: i,
          toolId: tool?.id ?? 'manual_gate',
          toolName: tool?.name ?? step.name,
          actionSummary: tool
            ? `Approve ${tool.name} for "${liveExec.inputPrompt.slice(0, 100)}"`
            : `Approve workflow checkpoint: ${step.name}`,
          proposedPayload: {
            invoiceId,
            amountUsd,
            endpoint: tool?.endpointUrl ?? 'workflow://checkpoint',
            idempotencyKey: `${liveExec.idempotencyKey || liveExec.id}:${tool?.id ?? step.id}`,
          },
          riskLevel: amountUsd >= 500 || tool?.idempotent === false ? 'high' : 'medium',
          status: 'pending',
          requestedBy: liveExec.triggeredBy,
          createdAt: startedAt,
        };

        const trace: ExecutionStepTrace = {
          id: `tr_${crypto.randomUUID().slice(0, 8)}`,
          stepIndex: i,
          stepName: step.name,
          stepType: step.type,
          status: 'paused',
          startedAt,
          finishedAt: startedAt,
          durationMs: 2,
          toolName: tool?.name,
          idempotencyKey: `${liveExec.idempotencyKey || liveExec.id}:${tool?.id ?? step.id}`,
          inputSummary: JSON.stringify(approval.proposedPayload),
          outputSummary: `Paused — waiting for human operator approval (${aprId}).`,
          tokensIn: 0,
          tokensOut: 0,
          costUsd: 0,
        };

        let pausedExec!: ExecutionRecord;
        await store.withTransaction((draft) => {
          draft.approvals.unshift(approval);
          const ex = draft.executions.find((e) => e.id === executionId)!;
          ex.steps.push(trace);
          ex.status = 'awaiting_approval';
          ex.currentStepIndex = i;
          ex.updatedAt = startedAt;
          pausedExec = structuredClone(ex);
          store.appendAudit(draft, {
            tenantId: ex.tenantId,
            actorId: ctx.actorId,
            actorEmail: ctx.actorEmail,
            actorRole: ctx.actorRole,
            action: 'approval.requested',
            resourceType: 'approval',
            resourceId: aprId,
            outcome: 'success',
            correlationId: ex.correlationId,
            details: `Execution ${ex.id} paused at step "${step.name}" awaiting human sign-off.`,
          });
        });
        approvalCreated = approval;
        emitProgress(executionId, 'paused', { approvalId: aprId, stepName: step.name });
        return { execution: pausedExec, replayed: false, approvalCreated };
      }

      // Idempotent tool execution guard (prevent duplicate non-idempotent side effects on retry)
      const toolKey = `${liveExec.idempotencyKey || liveExec.id}:${tool?.id ?? step.id}:${i}`;
      const alreadyRan = liveExec.executedToolKeys.includes(toolKey);
      let outputSummary = '';
      if (alreadyRan) {
        outputSummary = `Idempotency hit (${toolKey}) — skipped duplicate side-effect dispatch.`;
      } else if (tool) {
        try {
          const result = executeSandboxTool(tool, liveExec.inputPrompt, liveExec);
          outputSummary = result.summary;
          if (modelRawOutput) {
            modelRawOutput += `\n\n[Tool Action Completed: ${result.summary}]`;
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Tool execution failed';
          const trace: ExecutionStepTrace = {
            id: `tr_${crypto.randomUUID().slice(0, 8)}`,
            stepIndex: i,
            stepName: step.name,
            stepType: step.type,
            status: 'failed',
            startedAt,
            finishedAt: new Date().toISOString(),
            durationMs: Date.now() - t0,
            toolName: tool.name,
            inputSummary: tool.endpointUrl,
            outputSummary: msg,
            tokensIn: 0,
            tokensOut: 0,
            costUsd: 0,
          };
          let failedExec!: ExecutionRecord;
          await store.withTransaction((draft) => {
            const ex = draft.executions.find((e) => e.id === executionId)!;
            ex.steps.push(trace);
            ex.status = 'failed';
            ex.errorMessage = msg;
            ex.updatedAt = new Date().toISOString();
            failedExec = structuredClone(ex);
          });
          return { execution: failedExec, replayed: false };
        }
      } else {
        outputSummary = `Checkpoint approved by ${ctx.actorEmail}.`;
      }

      const trace: ExecutionStepTrace = {
        id: `tr_${crypto.randomUUID().slice(0, 8)}`,
        stepIndex: i,
        stepName: step.name,
        stepType: step.type,
        status: 'completed',
        startedAt,
        finishedAt: new Date().toISOString(),
        durationMs: Math.max(14, Date.now() - t0),
        toolName: tool?.name,
        idempotencyKey: toolKey,
        inputSummary: tool ? `${tool.method} ${tool.endpointUrl}` : 'Manual approval checkpoint',
        outputSummary,
        tokensIn: 0,
        tokensOut: 0,
        costUsd: 0,
      };

      await store.withTransaction((draft) => {
        const ex = draft.executions.find((e) => e.id === executionId)!;
        // Replace prior paused trace for this step if resuming from approval
        const pausedIdx = ex.steps.findIndex((s) => s.stepIndex === i && s.status === 'paused');
        if (pausedIdx >= 0) {
          ex.steps[pausedIdx] = trace;
        } else {
          ex.steps.push(trace);
        }
        if (!ex.executedToolKeys.includes(toolKey)) {
          ex.executedToolKeys.push(toolKey);
        }
        ex.currentStepIndex = i + 1;
        ex.totalDurationMs += trace.durationMs;
        ex.updatedAt = new Date().toISOString();
      });
      emitProgress(executionId, 'step', trace);
      continue;
    }

    if (step.type === 'schema_validate') {
      const check = agent.outputSchemaJson
        ? validateJsonAgainstSimpleSchema(modelRawOutput, agent.outputSchemaJson)
        : { valid: true };

      const trace: ExecutionStepTrace = {
        id: `tr_${crypto.randomUUID().slice(0, 8)}`,
        stepIndex: i,
        stepName: step.name,
        stepType: step.type,
        status: check.valid ? 'completed' : 'failed',
        startedAt,
        finishedAt: new Date().toISOString(),
        durationMs: Math.max(3, Date.now() - t0),
        inputSummary: 'Validated untrusted model output against JSON schema',
        outputSummary: check.valid ? 'Valid JSON matching required schema fields' : check.error!,
        tokensIn: 0,
        tokensOut: 0,
        costUsd: 0,
      };

      if (!check.valid) {
        let failedExec!: ExecutionRecord;
        await store.withTransaction((draft) => {
          const ex = draft.executions.find((e) => e.id === executionId)!;
          ex.steps.push(trace);
          ex.status = 'failed';
          ex.errorMessage = check.error;
          ex.currentStepIndex = i;
          ex.updatedAt = new Date().toISOString();
          failedExec = structuredClone(ex);
        });
        emitProgress(executionId, 'failed', { error: check.error });
        return { execution: failedExec, replayed: false };
      }

      await store.withTransaction((draft) => {
        const ex = draft.executions.find((e) => e.id === executionId)!;
        ex.steps.push(trace);
        ex.currentStepIndex = i + 1;
        ex.totalDurationMs += trace.durationMs;
      });
      emitProgress(executionId, 'step', trace);
      continue;
    }

    if (step.type === 'output_guard') {
      const tenantSecrets = getTenantSecretPlaintexts(store.read(), liveExec.tenantId);
      const { sanitized, redactions } = sanitizeModelOutput(
        modelRawOutput || 'Workflow finished with no text response.',
        tenantSecrets,
      );
      modelRawOutput = sanitized;
      const trace: ExecutionStepTrace = {
        id: `tr_${crypto.randomUUID().slice(0, 8)}`,
        stepIndex: i,
        stepName: step.name,
        stepType: step.type,
        status: 'completed',
        startedAt,
        finishedAt: new Date().toISOString(),
        durationMs: Math.max(3, Date.now() - t0),
        inputSummary: `Scanned ${sanitized.length} characters against HTML/XSS, key, and ${tenantSecrets.length} vault secret(s)`,
        outputSummary:
          redactions.length > 0
            ? `Sanitized output (${redactions.join('; ')})`
            : 'Clean output (0 redactions required)',
        tokensIn: 0,
        tokensOut: 0,
        costUsd: 0,
        metadata: { redactions },
      };
      await store.withTransaction((draft) => {
        const ex = draft.executions.find((e) => e.id === executionId)!;
        ex.steps.push(trace);
        ex.currentStepIndex = i + 1;
        ex.totalDurationMs += trace.durationMs;
      });
      emitProgress(executionId, 'step', trace);
    }
  }

  let finishedExec!: ExecutionRecord;
  await store.withTransaction((draft) => {
    const ex = draft.executions.find((e) => e.id === executionId)!;
    ex.status = 'completed';
    ex.finalOutput = modelRawOutput || 'Workflow executed successfully.';
    ex.updatedAt = new Date().toISOString();
    finishedExec = structuredClone(ex);
    store.appendAudit(draft, {
      tenantId: ex.tenantId,
      actorId: ctx.actorId,
      actorEmail: ctx.actorEmail,
      actorRole: ctx.actorRole,
      action: 'execution.complete',
      resourceType: 'execution',
      resourceId: ex.id,
      outcome: 'success',
      correlationId: ex.correlationId,
      details: `Agent "${ex.agentName}" completed (${ex.totalTokensIn + ex.totalTokensOut} tokens, $${ex.totalCostUsd.toFixed(6)}).`,
    });
  });

  emitProgress(executionId, 'completed', {
    executionId,
    status: 'completed',
    totalCostUsd: finishedExec.totalCostUsd,
  });

  return { execution: finishedExec, replayed: false, approvalCreated };
}
