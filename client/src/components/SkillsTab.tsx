import { useState } from "react";
import { trpc } from "@/lib/trpc";

const CATEGORY_ICONS: Record<string, string> = {
  search: "🔍",
  business: "💼",
  media: "🎬",
  automation: "⚙️",
  home: "🏠",
  communication: "📡",
};

const CATEGORY_COLORS: Record<string, string> = {
  search: "border-cyan-500/40 bg-cyan-500/5",
  business: "border-blue-500/40 bg-blue-500/5",
  media: "border-purple-500/40 bg-purple-500/5",
  automation: "border-green-500/40 bg-green-500/5",
  home: "border-yellow-500/40 bg-yellow-500/5",
  communication: "border-pink-500/40 bg-pink-500/5",
};

function SpotifyPanel() {
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResult, setSearchResult] = useState("");
  const [searching, setSearching] = useState(false);

  const spotifySearchMutation = trpc.jarvis.skills.spotifySearch.useMutation();

  async function handleSearch() {
    if (!searchQuery.trim()) return;
    setSearching(true);
    setSearchResult("");
    try {
      const res = await spotifySearchMutation.mutateAsync({ query: searchQuery });
      setSearchResult(res.result);
    } catch (e) {
      setSearchResult(`Error: ${String(e)}`);
    } finally {
      setSearching(false);
    }
  }

  return (
    <div className="flex-1 flex flex-col gap-3">
      <div className="border border-green-900/40 rounded p-3 bg-green-500/5">
        <div className="text-green-400 text-[10px] uppercase tracking-wider mb-2 flex items-center gap-1">
          <span>🎵</span> Spotify Integration
        </div>
        <div className="text-green-700 text-[10px] leading-relaxed">
          Search Spotify for tracks and artists. Playback control requires a Spotify Premium account and user OAuth token (coming soon).
        </div>
        <div className="mt-2 text-green-800 text-[9px]">
          Requires: SPOTIFY_CLIENT_ID + SPOTIFY_CLIENT_SECRET in Secrets
        </div>
      </div>

      <div>
        <label className="text-cyan-700 text-[10px] uppercase tracking-wider block mb-1">Search Spotify</label>
        <div className="flex gap-2">
          <input
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            onKeyDown={e => e.key === "Enter" && handleSearch()}
            placeholder="Artist, track, or album..."
            className="flex-1 bg-black/40 border border-cyan-900/50 text-cyan-300 text-xs px-2 py-1.5 rounded focus:outline-none focus:border-cyan-500"
          />
          <button
            onClick={handleSearch}
            disabled={!searchQuery.trim() || searching}
            className="bg-green-500/10 border border-green-500/40 text-green-400 text-xs px-3 py-1.5 rounded hover:bg-green-500/20 transition-colors disabled:opacity-40"
          >
            {searching ? "⟳" : "🔍"}
          </button>
        </div>
      </div>

      {searchResult && (
        <div className="flex-1 overflow-y-auto">
          <div className="text-cyan-700 text-[10px] uppercase tracking-wider mb-1">Results</div>
          <div className="bg-black/40 border border-green-900/30 rounded p-2 text-green-300 text-[10px] leading-relaxed whitespace-pre-wrap">
            {searchResult}
          </div>
        </div>
      )}

      <div className="border border-cyan-900/30 rounded p-2">
        <div className="text-cyan-700 text-[10px] uppercase tracking-wider mb-2">Voice Commands</div>
        <div className="space-y-1 text-cyan-800 text-[9px]">
          <div>"Play [song/artist]" → search and play</div>
          <div>"Pause music" → pause playback</div>
          <div>"Next track" → skip to next</div>
          <div>"What's playing?" → now playing info</div>
        </div>
      </div>
    </div>
  );
}

export function SkillsTab() {
  const [activePanel, setActivePanel] = useState<"skills" | "invoke" | "bridges" | "spotify">("skills");
  const [invokeSkill, setInvokeSkill] = useState("");
  const [invokeInput, setInvokeInput] = useState("");
  const [invokeResult, setInvokeResult] = useState("");
  const [invokeLoading, setInvokeLoading] = useState(false);

  // Bridge form
  const [bridgeName, setBridgeName] = useState("");
  const [bridgeUrl, setBridgeUrl] = useState("");
  const [bridgeApiKey, setBridgeApiKey] = useState("");
  const [bridgeLoading, setBridgeLoading] = useState(false);

  const { data: skills, refetch: refetchSkills } = trpc.jarvis.skills.list.useQuery();
  const { data: bridges, refetch: refetchBridges } = trpc.jarvis.projectBridge.list.useQuery();

  const toggleMutation = trpc.jarvis.skills.toggle.useMutation({
    onSuccess: () => refetchSkills(),
  });

  const invokeMutation = trpc.jarvis.skills.invoke.useMutation();

  const registerBridgeMutation = trpc.jarvis.projectBridge.register.useMutation({
    onSuccess: () => {
      refetchBridges();
      setBridgeName("");
      setBridgeUrl("");
      setBridgeApiKey("");
    },
  });

  const syncBridgeMutation = trpc.jarvis.projectBridge.sync.useMutation({
    onSuccess: () => refetchBridges(),
  });

  const removeBridgeMutation = trpc.jarvis.projectBridge.remove.useMutation({
    onSuccess: () => refetchBridges(),
  });

  // Group skills by category
  const grouped = (skills || []).reduce<Record<string, typeof skills>>((acc, skill) => {
    if (!skill) return acc;
    if (!acc[skill.category]) acc[skill.category] = [];
    acc[skill.category]!.push(skill);
    return acc;
  }, {});

  async function handleInvoke() {
    if (!invokeSkill || !invokeInput.trim()) return;
    setInvokeLoading(true);
    setInvokeResult("");
    try {
      const res = await invokeMutation.mutateAsync({ skillName: invokeSkill, input: invokeInput });
      setInvokeResult(res.result);
    } catch (e) {
      setInvokeResult(`Error: ${String(e)}`);
    } finally {
      setInvokeLoading(false);
    }
  }

  return (
    <div className="h-full flex flex-col text-xs font-mono">
      {/* Tab bar */}
      <div className="flex border-b border-cyan-900/40 mb-3">
         {(["skills", "invoke", "spotify", "bridges"] as const).map(tab => (
          <button
            key={tab}
            onClick={() => setActivePanel(tab)}
            className={`px-3 py-1.5 uppercase tracking-wider text-[10px] transition-colors ${
              activePanel === tab
                ? "text-cyan-400 border-b border-cyan-400"
                : "text-cyan-700 hover:text-cyan-500"
            }`}
          >
            {tab === "skills" ? "⚡ Skills" : tab === "invoke" ? "▶ Invoke" : tab === "spotify" ? "🎵 Spotify" : "🔗 Bridges"}
          </button>
        ))}
      </div>

      {/* Skills Panel */}
      {activePanel === "skills" && (
        <div className="flex-1 overflow-y-auto space-y-3 pr-1">
          {Object.entries(grouped).map(([category, catSkills]) => (
            <div key={category}>
              <div className="text-[10px] text-cyan-600 uppercase tracking-widest mb-1.5 flex items-center gap-1">
                <span>{CATEGORY_ICONS[category] || "📦"}</span>
                <span>{category}</span>
                <span className="text-cyan-800">({catSkills?.length})</span>
              </div>
              <div className="space-y-1">
                {catSkills?.map(skill => (
                  <div
                    key={skill.name}
                    className={`border rounded p-2 flex items-start justify-between gap-2 ${
                      CATEGORY_COLORS[skill.category] || "border-cyan-900/30 bg-black/20"
                    } ${skill.enabled ? "" : "opacity-40"}`}
                  >
                    <div className="flex-1 min-w-0">
                      <div className="text-cyan-300 font-semibold truncate">{skill.name}</div>
                      <div className="text-cyan-700 text-[10px] leading-relaxed mt-0.5 line-clamp-2">
                        {skill.description}
                      </div>
                      {skill.usageCount > 0 && (
                        <div className="text-cyan-800 text-[9px] mt-0.5">
                          Used {skill.usageCount}× · Last: {skill.lastUsed ? new Date(skill.lastUsed).toLocaleDateString() : "never"}
                        </div>
                      )}
                    </div>
                    <div className="flex flex-col items-end gap-1 shrink-0">
                      <button
                        onClick={() => toggleMutation.mutate({ name: skill.name, enabled: !skill.enabled })}
                        className={`text-[9px] px-2 py-0.5 rounded border transition-colors ${
                          skill.enabled
                            ? "border-cyan-500/50 text-cyan-400 hover:bg-cyan-500/10"
                            : "border-gray-700 text-gray-600 hover:border-cyan-700"
                        }`}
                      >
                        {skill.enabled ? "ON" : "OFF"}
                      </button>
                      <button
                        onClick={() => {
                          setInvokeSkill(skill.name);
                          setActivePanel("invoke");
                        }}
                        className="text-[9px] px-2 py-0.5 rounded border border-blue-700/50 text-blue-500 hover:bg-blue-500/10 transition-colors"
                      >
                        RUN
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}

          {(!skills || skills.length === 0) && (
            <div className="text-center text-cyan-800 py-8">
              <div className="text-2xl mb-2">⚡</div>
              <div>Loading skill catalog...</div>
            </div>
          )}
        </div>
      )}

      {/* Invoke Panel */}
      {activePanel === "invoke" && (
        <div className="flex-1 flex flex-col gap-3">
          <div>
            <label className="text-cyan-700 text-[10px] uppercase tracking-wider block mb-1">Skill</label>
            <select
              value={invokeSkill}
              onChange={e => setInvokeSkill(e.target.value)}
              className="w-full bg-black/40 border border-cyan-900/50 text-cyan-300 text-xs px-2 py-1.5 rounded focus:outline-none focus:border-cyan-500"
            >
              <option value="">Select a skill...</option>
              {(skills || []).filter(s => s.enabled).map(s => (
                <option key={s.name} value={s.name}>{s.name}</option>
              ))}
            </select>
          </div>

          <div>
            <label className="text-cyan-700 text-[10px] uppercase tracking-wider block mb-1">Input</label>
            <textarea
              value={invokeInput}
              onChange={e => setInvokeInput(e.target.value)}
              placeholder={
                invokeSkill === "web-search" ? "What do you want to search for?" :
                invokeSkill === "weather" ? "Enter city name (e.g. Cape Town)" :
                invokeSkill === "youtube-summary" ? "Paste YouTube URL" :
                invokeSkill === "url-reader" ? "Paste any URL" :
                invokeSkill === "rss-feed" ? "Paste RSS feed URL" :
                invokeSkill === "image-analysis" ? "Paste image URL" :
                "Enter input for this skill..."
              }
              rows={3}
              className="w-full bg-black/40 border border-cyan-900/50 text-cyan-300 text-xs px-2 py-1.5 rounded focus:outline-none focus:border-cyan-500 resize-none"
            />
          </div>

          <button
            onClick={handleInvoke}
            disabled={!invokeSkill || !invokeInput.trim() || invokeLoading}
            className="bg-cyan-500/10 border border-cyan-500/40 text-cyan-400 text-xs px-3 py-2 rounded hover:bg-cyan-500/20 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {invokeLoading ? "⟳ RUNNING..." : "▶ EXECUTE SKILL"}
          </button>

          {invokeResult && (
            <div className="flex-1 overflow-y-auto">
              <div className="text-cyan-700 text-[10px] uppercase tracking-wider mb-1">Result</div>
              <div className="bg-black/40 border border-cyan-900/30 rounded p-2 text-cyan-300 text-[10px] leading-relaxed whitespace-pre-wrap">
                {invokeResult}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Spotify Panel */}
      {activePanel === "spotify" && (
        <SpotifyPanel />
      )}

      {/* Project Bridges Panel */}
      {activePanel === "bridges" && (
        <div className="flex-1 flex flex-col gap-3 overflow-y-auto">
          {/* Register form */}
          <div className="border border-cyan-900/40 rounded p-2 space-y-2">
            <div className="text-cyan-600 text-[10px] uppercase tracking-wider">Register Project Bridge</div>
            <input
              value={bridgeName}
              onChange={e => setBridgeName(e.target.value)}
              placeholder="Project name (e.g. Lead Gen AI)"
              className="w-full bg-black/40 border border-cyan-900/50 text-cyan-300 text-xs px-2 py-1 rounded focus:outline-none focus:border-cyan-500"
            />
            <input
              value={bridgeUrl}
              onChange={e => setBridgeUrl(e.target.value)}
              placeholder="Data endpoint URL"
              className="w-full bg-black/40 border border-cyan-900/50 text-cyan-300 text-xs px-2 py-1 rounded focus:outline-none focus:border-cyan-500"
            />
            <input
              value={bridgeApiKey}
              onChange={e => setBridgeApiKey(e.target.value)}
              placeholder="API key (optional)"
              type="password"
              className="w-full bg-black/40 border border-cyan-900/50 text-cyan-300 text-xs px-2 py-1 rounded focus:outline-none focus:border-cyan-500"
            />
            <button
              onClick={() => {
                if (!bridgeName || !bridgeUrl) return;
                setBridgeLoading(true);
                registerBridgeMutation.mutate(
                  { name: bridgeName, url: bridgeUrl, apiKey: bridgeApiKey || undefined },
                  { onSettled: () => setBridgeLoading(false) }
                );
              }}
              disabled={!bridgeName || !bridgeUrl || bridgeLoading}
              className="w-full bg-blue-500/10 border border-blue-500/40 text-blue-400 text-xs py-1.5 rounded hover:bg-blue-500/20 transition-colors disabled:opacity-40"
            >
              {bridgeLoading ? "REGISTERING..." : "+ REGISTER BRIDGE"}
            </button>
          </div>

          {/* Bridge list */}
          <div className="space-y-2">
            {(bridges || []).map(bridge => (
              <div key={bridge.id} className="border border-cyan-900/30 rounded p-2 space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-cyan-300 font-semibold">{bridge.name}</span>
                  <div className="flex gap-1">
                    <button
                      onClick={() => syncBridgeMutation.mutate({ id: bridge.id })}
                      className="text-[9px] px-2 py-0.5 rounded border border-green-700/50 text-green-500 hover:bg-green-500/10"
                    >
                      SYNC
                    </button>
                    <button
                      onClick={() => removeBridgeMutation.mutate({ id: bridge.id })}
                      className="text-[9px] px-2 py-0.5 rounded border border-red-900/50 text-red-700 hover:bg-red-500/10"
                    >
                      ✕
                    </button>
                  </div>
                </div>
                <div className="text-cyan-800 text-[9px] truncate">{bridge.url}</div>
                {bridge.lastSync && (
                  <div className="text-cyan-900 text-[9px]">
                    Last sync: {new Date(bridge.lastSync).toLocaleString()}
                  </div>
                )}
                {bridge.dataSnapshot && (
                  <div className="text-cyan-700 text-[9px] bg-black/30 rounded p-1 max-h-16 overflow-hidden">
                    {bridge.dataSnapshot.slice(0, 200)}...
                  </div>
                )}
              </div>
            ))}

            {(!bridges || bridges.length === 0) && (
              <div className="text-center text-cyan-800 py-6">
                <div className="text-xl mb-1">🔗</div>
                <div className="text-[10px]">No project bridges registered.</div>
                <div className="text-[9px] text-cyan-900 mt-1">
                  Register a data endpoint from another Manus project to give Jarvis cross-project awareness.
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
