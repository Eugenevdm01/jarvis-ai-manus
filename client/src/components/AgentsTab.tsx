import { useState } from "react";
import { trpc } from "@/lib/trpc";

type AgentId = "meta-ads" | "social";

interface Agent {
  name: string;
  id: string;
  status: string;
  last_run?: string;
  posts_generated?: number;
  review_count?: number;
  approved_count?: number;
  errors?: string[];
  open_recommendations?: number;
  summary?: Record<string, string>;
}

interface ControlStatus {
  name: string;
  paused: boolean;
  pending_task: { task: string; priority: string; assigned_at: string } | null;
}

// ── Task Assignment Modal ──────────────────────────────────────────────────────
function AssignTaskModal({
  agentId,
  agentName,
  onClose,
  onSuccess,
}: {
  agentId: AgentId;
  agentName: string;
  onClose: () => void;
  onSuccess: (msg: string) => void;
}) {
  const [task, setTask] = useState("");
  const [priority, setPriority] = useState<"low" | "medium" | "high">("high");

  const assignMutation = trpc.cloudMemoryFeed.assignTask.useMutation({
    onSuccess: (data) => {
      if (data.success) {
        onSuccess(data.message);
        onClose();
      }
    },
  });

  const handleSubmit = () => {
    if (task.trim().length < 5) return;
    assignMutation.mutate({ agentId, task: task.trim(), priority });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm">
      <div className="w-80 border border-cyan-500/30 bg-black/90 rounded p-4 space-y-3 shadow-[0_0_30px_rgba(0,255,255,0.1)]">
        {/* Header */}
        <div className="flex items-center justify-between">
          <div className="text-[9px] text-cyan-400 tracking-[0.25em] uppercase font-bold">
            ⚡ ASSIGN TASK
          </div>
          <button onClick={onClose} className="text-blue-400/40 hover:text-red-400 text-xs transition-colors">✕</button>
        </div>
        <div className="text-[8px] text-blue-300/50 tracking-wide">
          Target: <span className="text-cyan-300/70">{agentName}</span>
        </div>

        {/* Task input */}
        <textarea
          value={task}
          onChange={(e) => setTask(e.target.value)}
          placeholder="Describe the task for this agent..."
          rows={3}
          className="w-full bg-black/60 border border-cyan-500/20 rounded px-2 py-1.5 text-[9px] text-blue-200/80 placeholder-blue-400/30 focus:outline-none focus:border-cyan-400/50 resize-none font-mono"
        />

        {/* Priority selector */}
        <div className="flex gap-1.5">
          {(["low", "medium", "high"] as const).map((p) => (
            <button
              key={p}
              onClick={() => setPriority(p)}
              className={`flex-1 text-[7px] tracking-widest uppercase py-1 rounded border transition-colors ${
                priority === p
                  ? p === "high" ? "border-red-400/60 bg-red-400/15 text-red-300"
                    : p === "medium" ? "border-yellow-400/60 bg-yellow-400/15 text-yellow-300"
                    : "border-blue-400/60 bg-blue-400/15 text-blue-300"
                  : "border-cyan-500/15 text-blue-400/40 hover:border-cyan-500/30"
              }`}
            >
              {p}
            </button>
          ))}
        </div>

        {/* Submit */}
        <button
          onClick={handleSubmit}
          disabled={task.trim().length < 5 || assignMutation.isPending}
          className="w-full text-[8px] tracking-widest uppercase py-1.5 rounded border border-cyan-500/40 bg-cyan-500/10 text-cyan-300 hover:bg-cyan-500/20 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
        >
          {assignMutation.isPending ? "SENDING..." : "ASSIGN TO AGENT"}
        </button>

        {assignMutation.data && !assignMutation.data.success && (
          <div className="text-[7px] text-red-400/70">
            {assignMutation.data.error ?? "Assignment failed"}
          </div>
        )}
      </div>
    </div>
  );
}

// ── Agent Card ─────────────────────────────────────────────────────────────────
function AgentCard({
  agent,
  controlStatus,
  onFeedback,
}: {
  agent: Agent;
  controlStatus?: ControlStatus;
  onFeedback: (msg: string, type: "success" | "error") => void;
}) {
  const [showTaskModal, setShowTaskModal] = useState(false);
  const utils = trpc.useUtils();

  const isPaused = controlStatus?.paused ?? false;
  const pendingTask = controlStatus?.pending_task ?? null;
  const isControllable = agent.id === "meta-ads" || agent.id === "social";

  const pauseMutation = trpc.cloudMemoryFeed.pauseAgent.useMutation({
    onSuccess: (data) => {
      if (data.success) {
        onFeedback(`⏸ ${data.message}`, "success");
        void utils.cloudMemoryFeed.controlStatus.invalidate();
      } else {
        onFeedback(data.error ?? "Pause failed", "error");
      }
    },
  });

  const restartMutation = trpc.cloudMemoryFeed.restartAgent.useMutation({
    onSuccess: (data) => {
      if (data.success) {
        const icon = data.triggered ? "▶" : "✓";
        onFeedback(`${icon} ${data.message}`, "success");
        void utils.cloudMemoryFeed.controlStatus.invalidate();
        void utils.cloudMemoryFeed.agents.invalidate();
      } else {
        onFeedback(data.error ?? "Restart failed", "error");
      }
    },
  });

  const hasErrors = (agent.errors?.length ?? 0) > 0;
  const statusColour = isPaused
    ? "border-yellow-500/30 bg-yellow-500/5"
    : hasErrors
    ? "border-red-500/30 bg-red-500/5"
    : "border-cyan-500/20 bg-cyan-500/5";

  const dotColour = isPaused
    ? "bg-yellow-400 shadow-[0_0_6px_rgba(250,204,21,0.8)]"
    : agent.status === "online"
    ? "bg-green-400 shadow-[0_0_6px_rgba(74,222,128,0.8)]"
    : "bg-red-400 shadow-[0_0_6px_rgba(248,113,113,0.8)]";

  const statusLabel = isPaused ? "PAUSED" : agent.status.toUpperCase();
  const statusTextColour = isPaused
    ? "text-yellow-400/80 bg-yellow-400/10"
    : agent.status === "online"
    ? "text-green-400/80 bg-green-400/10"
    : "text-red-400/80 bg-red-400/10";

  return (
    <>
      {showTaskModal && isControllable && (
        <AssignTaskModal
          agentId={agent.id as AgentId}
          agentName={agent.name}
          onClose={() => setShowTaskModal(false)}
          onSuccess={(msg) => {
            onFeedback(`⚡ ${msg}`, "success");
            void utils.cloudMemoryFeed.controlStatus.invalidate();
          }}
        />
      )}

      <div className={`border rounded p-3 space-y-2 ${statusColour}`}>
        {/* Header row */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className={`inline-block w-2 h-2 rounded-full ${dotColour} ${!isPaused ? "animate-pulse" : ""}`} />
            <span className="text-[9px] text-cyan-300 tracking-widest font-bold uppercase">{agent.name}</span>
          </div>
          <span className={`text-[7px] tracking-widest uppercase px-1.5 py-0.5 rounded ${statusTextColour}`}>
            {statusLabel}
          </span>
        </div>

        {/* Last run */}
        {agent.last_run && (
          <div className="text-[7px] text-blue-400/50 tracking-wide">
            LAST RUN: <span className="text-blue-300/70">{agent.last_run}</span>
          </div>
        )}

        {/* Meta Ads metrics */}
        {agent.id === "meta-ads" && agent.summary && (
          <div className="space-y-0.5 border-t border-cyan-500/10 pt-1.5">
            {Object.entries(agent.summary).slice(0, 4).map(([, val]) => (
              <div key={val} className="text-[7px] text-blue-300/60 font-mono leading-relaxed">{val}</div>
            ))}
            {(agent.open_recommendations ?? 0) > 0 && (
              <div className="text-[7px] text-yellow-300/70">
                ⚡ {agent.open_recommendations} open recommendation{(agent.open_recommendations ?? 0) > 1 ? "s" : ""}
              </div>
            )}
          </div>
        )}

        {/* Social metrics */}
        {agent.id === "social" && (
          <div className="space-y-0.5 border-t border-cyan-500/10 pt-1.5">
            {(agent.posts_generated ?? 0) > 0 && (
              <div className="text-[7px] text-blue-300/60">
                POSTS GENERATED: <span className="text-cyan-300/80">{agent.posts_generated}</span>
              </div>
            )}
            {hasErrors && (
              <div className="text-[7px] text-red-400/70">⚠ {agent.errors?.length} error{(agent.errors?.length ?? 0) > 1 ? "s" : ""} detected</div>
            )}
          </div>
        )}

        {/* Video metrics */}
        {agent.id === "video" && (
          <div className="space-y-0.5 border-t border-cyan-500/10 pt-1.5">
            <div className="flex gap-4">
              <div className="text-[7px] text-blue-300/60">
                REVIEW QUEUE: <span className={`${(agent.review_count ?? 0) > 0 ? "text-yellow-300/80" : "text-blue-300/40"}`}>{agent.review_count ?? 0}</span>
              </div>
              <div className="text-[7px] text-blue-300/60">
                APPROVED: <span className={`${(agent.approved_count ?? 0) > 0 ? "text-green-300/80" : "text-blue-300/40"}`}>{agent.approved_count ?? 0}</span>
              </div>
            </div>
            {(agent.review_count ?? 0) > 0 && (
              <div className="text-[7px] text-yellow-300/60 animate-pulse">
                ▶ {agent.review_count} clip{(agent.review_count ?? 0) > 1 ? "s" : ""} awaiting review
              </div>
            )}
          </div>
        )}

        {/* Pending task badge */}
        {pendingTask && (
          <div className="border border-yellow-500/30 bg-yellow-500/5 rounded p-1.5 space-y-0.5">
            <div className="text-[7px] text-yellow-300/80 tracking-widest uppercase">⚡ PENDING TASK</div>
            <div className="text-[7px] text-blue-200/70 leading-relaxed line-clamp-2">{pendingTask.task}</div>
            <div className="text-[6px] text-blue-400/40">
              Priority: <span className="text-yellow-300/60 uppercase">{pendingTask.priority}</span>
            </div>
          </div>
        )}

        {/* Control buttons — only for meta-ads and social */}
        {isControllable && (
          <div className="border-t border-cyan-500/10 pt-2 space-y-1.5">
            <div className="text-[6px] text-blue-400/30 tracking-widest uppercase mb-1">AGENT CONTROLS</div>

            {/* Row 1: Pause / Resume */}
            <div className="flex gap-1.5">
              {!isPaused ? (
                <button
                  onClick={() => pauseMutation.mutate({ agentId: agent.id as AgentId })}
                  disabled={pauseMutation.isPending}
                  className="flex-1 text-[7px] tracking-widest uppercase py-1 rounded border border-yellow-500/30 bg-yellow-500/5 text-yellow-300/70 hover:bg-yellow-500/15 disabled:opacity-40 transition-colors"
                >
                  {pauseMutation.isPending ? "..." : "⏸ PAUSE"}
                </button>
              ) : (
                <button
                  onClick={() => restartMutation.mutate({ agentId: agent.id as AgentId, triggerRun: false })}
                  disabled={restartMutation.isPending}
                  className="flex-1 text-[7px] tracking-widest uppercase py-1 rounded border border-green-500/30 bg-green-500/5 text-green-300/70 hover:bg-green-500/15 disabled:opacity-40 transition-colors"
                >
                  {restartMutation.isPending ? "..." : "▶ RESUME"}
                </button>
              )}

              {/* Run Now */}
              <button
                onClick={() => restartMutation.mutate({ agentId: agent.id as AgentId, triggerRun: true })}
                disabled={restartMutation.isPending}
                className="flex-1 text-[7px] tracking-widest uppercase py-1 rounded border border-cyan-500/30 bg-cyan-500/5 text-cyan-300/70 hover:bg-cyan-500/15 disabled:opacity-40 transition-colors"
              >
                {restartMutation.isPending ? "..." : "⚡ RUN NOW"}
              </button>
            </div>

            {/* Row 2: Assign Task */}
            <button
              onClick={() => setShowTaskModal(true)}
              className="w-full text-[7px] tracking-widest uppercase py-1 rounded border border-purple-500/30 bg-purple-500/5 text-purple-300/70 hover:bg-purple-500/15 transition-colors"
            >
              📋 ASSIGN TASK
            </button>
          </div>
        )}
      </div>
    </>
  );
}

// ── Main AgentsTab ─────────────────────────────────────────────────────────────
export function AgentsTab() {
  const [feedback, setFeedback] = useState<{ msg: string; type: "success" | "error" } | null>(null);

  const { data: agentsData, isLoading, error, refetch } = trpc.cloudMemoryFeed.agents.useQuery(undefined, {
    refetchInterval: 60000,
    staleTime: 30000,
  });

  const { data: controlData } = trpc.cloudMemoryFeed.controlStatus.useQuery(undefined, {
    refetchInterval: 15000,
    staleTime: 10000,
  });

  const { data: health } = trpc.cloudMemoryFeed.health.useQuery(undefined, {
    refetchInterval: 30000,
  });

  const showFeedback = (msg: string, type: "success" | "error") => {
    setFeedback({ msg, type });
    setTimeout(() => setFeedback(null), 5000);
  };

  return (
    <div className="flex-1 overflow-y-auto p-3 space-y-3">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="text-[8px] text-cyan-400/70 tracking-[0.25em] uppercase font-bold">Cloud Agents</div>
        <div className="flex items-center gap-2">
          <span className={`text-[7px] tracking-widest ${health?.online ? "text-green-400/70" : "text-red-400/70"}`}>
            {health?.online ? "● CLOUD ONLINE" : "○ CLOUD OFFLINE"}
          </span>
          <button
            onClick={() => refetch()}
            className="text-[7px] text-blue-400/40 hover:text-cyan-400/70 tracking-widest uppercase transition-colors"
          >
            ↻
          </button>
        </div>
      </div>

      {/* Feedback banner */}
      {feedback && (
        <div className={`text-[8px] tracking-wide px-2 py-1.5 rounded border ${
          feedback.type === "success"
            ? "border-green-500/30 bg-green-500/10 text-green-300/80"
            : "border-red-500/30 bg-red-500/10 text-red-300/80"
        }`}>
          {feedback.msg}
        </div>
      )}

      {/* Loading */}
      {isLoading && (
        <div className="flex items-center justify-center py-12">
          <div className="w-6 h-6 border-2 border-cyan-400/30 border-t-cyan-400 rounded-full animate-spin" />
        </div>
      )}

      {/* Error */}
      {error && (
        <div className="text-[8px] text-red-400/70 text-center py-8 border border-red-500/20 rounded p-3">
          Cloud API unreachable. Check server status.
        </div>
      )}

      {/* Agent cards */}
      {agentsData?.agents && agentsData.agents.length > 0 && (
        <div className="space-y-2">
          {agentsData.agents.map((agent) => (
            <AgentCard
              key={agent.id}
              agent={agent}
              controlStatus={controlData?.agents?.[agent.id]}
              onFeedback={showFeedback}
            />
          ))}
        </div>
      )}

      {/* Last updated */}
      {agentsData?.generatedAt && (
        <div className="text-[6px] text-blue-400/25 tracking-wider text-center pt-1">
          UPDATED {new Date(agentsData.generatedAt).toLocaleTimeString()}
        </div>
      )}

      {/* Legend */}
      <div className="border-t border-cyan-500/10 pt-2 space-y-1">
        <div className="text-[6px] text-blue-400/30 tracking-widest uppercase">CONTROLS LEGEND</div>
        <div className="grid grid-cols-2 gap-x-2 gap-y-0.5">
          {[
            ["⏸ PAUSE", "Skip next scheduled run"],
            ["▶ RESUME", "Re-enable scheduled runs"],
            ["⚡ RUN NOW", "Trigger immediate run"],
            ["📋 ASSIGN TASK", "Send task to agent"],
          ].map(([label, desc]) => (
            <div key={label} className="text-[6px] text-blue-400/30 leading-relaxed">
              <span className="text-blue-300/40">{label}</span> — {desc}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
