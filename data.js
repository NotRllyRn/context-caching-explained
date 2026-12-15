// Content for the interactive guide. Facts are verified against primary provider docs,
// tagged harness source, and the papers linked in Chapter 8 (Dec 2026).
(function () {
  'use strict';

  // Training text for the toy BPE (Figure 1). Deliberately different from the presets.
  const parts = [
    'The model reads a sequence of tokens and predicts the next one. Each new token is appended to the sequence and the process repeats until the answer is complete.',
    'When a request arrives, the server first processes the whole prompt in parallel. This is called prefill. Then it generates the answer one token at a time. This is called decode.',
    'A cache stores the keys and values that attention computed for earlier tokens, so the server does not have to compute them again for the next request that starts the same way.',
    'Developers often send the same instructions, the same tools and the same documents at the start of every request. Only the end of the conversation changes between turns.',
    'If anything near the start of the prompt changes, the stored keys and values after that point no longer match, and the server must compute them again from scratch.',
    'We will test this in the next section and then compare the results with the numbers that providers report in the usage field of each response.',
    '{"role": "user", "content": "Run the tests"}, {"role": "assistant", "content": null, "tool_calls": [{"id": "call_1", "type": "function", "function": {"name": "run_tests", "arguments": "{}"}}]}',
    '{"type": "text", "text": "ok", "cache_control": {"type": "ephemeral"}}, {"name": "read_file", "description": "Read a file", "input_schema": {"type": "object", "properties": {"path": {"type": "string"}}, "required": ["path"]}}',
    'export function sum(values: number[]): number { return values.reduce((a, b) => a + b, 0); }',
    'const result = await client.messages.create({ model, max_tokens: 1024, system, messages });',
    'import { readFile } from "node:fs/promises"; export async function load(path: string) { const text = await readFile(path, "utf8"); return JSON.parse(text); }',
    'if (response.status !== 200) { throw new Error(`request failed: ${response.status}`); } return response.json();',
    'The cache is keyed on the exact sequence of tokens. Two prompts that differ by a single character produce different tokens from that position onward.',
  ];
  // Real tokenizers learn from billions of words, so every common English word
  // becomes one token. This list stands in for that scale.
  const COMMON = 'the of and to in is that for it as was with be by on not he this are or his from at which but have an they you were her she there been one all we their has would when what will more if no out so said who up about them can into only other time new some could these two may then do first any my now such like our over man me even most made after also did many before must through back years where much your way well down should because each just those people how too little state good very make world still own see men work long get here between both life being under never day same another know while last might us great old year off come since against go came right used take three again every few part though without where house place found nothing think around course small use always end however'.split(' ');
  for (let r = 0; r < 4; r++) parts.push(COMMON.map((w, i) => (i % 2 ? ' ' + w : ' ' + w + ',')).join(''));
  const CORPUS = parts.join('\n');

  const PRESETS = {
    english: {
      label: 'Plain English',
      text: 'Every turn, the harness sends the whole conversation again. The server can skip work for the part it has already seen, but only if that part is exactly the same.',
    },
    json: {
      label: 'Verbose JSON',
      text: '{"tools": [{"name": "grep", "input_schema": {"type": "object", "properties": {"pattern": {"type": "string"}}}}], "system": [{"type": "text", "text": "You are a coding agent."}]}',
    },
    diff: {
      label: 'TypeScript diff',
      text: '-  const ttl = "5m";\n+  const ttl: CacheTTL = isLongSession ? "1h" : "5m";\n   return { type: "ephemeral", ttl };',
    },
  };

  // 35 canonical terms referenced across chapters 1–8.
  const T = (tier, term, def, ch) => ({ tier, term, def, ch });
  const TERMS = [
    T('Beginner', 'Token / token ID', 'A unit of encoded input or output and its integer identifier.', 1),
    T('Beginner', 'Tokenizer / vocabulary', 'The encoder and decoder, and their inventory of token IDs.', 1),
    T('Beginner', 'Byte pair encoding (BPE)', 'Learns frequent adjacent-symbol merges to form larger tokens.', 1),
    T('Beginner', 'Prompt / completion', 'The input supplied to the model and the output it generates.', 1),
    T('Beginner', 'Context window', 'The supported token span available to the model in one sequence.', 1),
    T('Beginner', 'Autoregressive generation', 'Predict the next token, append it, and repeat.', 1),
    T('Beginner', 'Causal self-attention', 'Each position can attend to itself and earlier positions. A query scores keys, and the resulting weights mix values.', 1),
    T('Beginner', 'Position ID', 'A token’s position index, used by position mechanisms such as rotary position embedding (RoPE).', 1),
    T('Beginner', 'Prefill', 'Process prompt tokens and build their KV states.', 1),
    T('Beginner', 'Decode', 'Repeatedly generate output tokens while updating the inference state.', 1),
    T('Beginner', 'Time to first token (TTFT)', 'Time from the request to the first emitted token.', 1),
    T('Beginner', 'Time per output token (TPOT)', 'Mean time per output token after the first.', 1),
    T('Intermediate', 'KV cache', 'Stored attention key and value tensors for tokens already processed.', 2),
    T('Intermediate', 'Prefix caching', 'Reuse computed KV states across requests that begin with identical token sequences.', 2),
    T('Intermediate', 'Longest common prefix', 'The longest identical initial token span between two sequences.', 2),
    T('Intermediate', 'Token-level cache hit rate', 'Reused prompt tokens divided by total prompt tokens. Request-level hit rate instead counts requests with a hit.', 2),
    T('Intermediate', 'PagedAttention', 'Attention over fixed-size KV blocks mapped from logical sequence order to physical storage.', 7),
    T('Intermediate', 'Fragmentation', 'Unused space inside allocations, called internal fragmentation, or free space split across gaps between allocations, called external fragmentation.', 7),
    T('Intermediate', 'RadixAttention', 'SGLang’s KV reuse method built on a radix tree, a prefix tree whose edges can represent multi-token spans.', 7),
    T('Intermediate', 'Least recently used (LRU)', 'An eviction policy that discards the least recently accessed eligible entry.', 7),
    T('Intermediate', 'Prompt module', 'A reusable text segment with precomputed attention states and schema-defined positions.', 7),
    T('Intermediate', 'Needle in a haystack (NIAH)', 'A retrieval test that hides a target fact within a longer input.', 4),
    T('Intermediate', 'Literal matching / latent association', 'Retrieve by shared wording or infer the link through meaning and background knowledge.', 4),
    T('Intermediate', 'Effective context length', 'The largest tested length meeting a stated benchmark threshold.', 4),
    T('Intermediate', 'Context rot', 'Degradation in task performance as input grows. Position-sensitive degradation can also appear as primacy and recency bias.', 4),
    T('Advanced', 'Attention sink', 'A position that receives substantial attention weight even when its content contributes little to the task.', 7),
    T('Advanced', 'Sliding-window attention', 'Restrict attention to a moving local span of tokens.', 7),
    T('Advanced', 'Heavy hitter', 'A token with high accumulated attention scores across decoding steps in H₂O.', 7),
    T('Advanced', 'Observation window', 'In SnapKV, the trailing prompt span used to estimate which earlier KV positions each head should retain.', 7),
    T('Advanced', 'Grouped-query attention (GQA)', 'Several query heads share a key/value head pair, reducing KV storage.', 1),
    T('Advanced', 'FlashAttention', 'An exact attention algorithm that tiles operations to reduce memory traffic while retaining quadratic dense attention compute.', 1),
    T('Advanced', 'Context compaction', 'Condense history into a shorter representation and continue from it, typically with recent turns retained verbatim.', 5),
    T('Advanced', 'Observation masking', 'Replace older tool or environment outputs with placeholders while preserving the action and reasoning history.', 4),
    T('Advanced', 'Logit masking', 'Suppress disallowed next-token scores before sampling. Manus uses it to constrain tool selection.', 2),
    T('Advanced', 'Virtual context management', 'Move information between the model’s active prompt and external storage, retrieving it when needed.', 4),
  ];

  const PAPERS = [
    { title: 'Lost in the Middle', who: 'Liu et al., TACL 2024', stat: '20-doc QA (GPT-3.5-Turbo): 75.8% / 53.8% / 63.2% at positions 1 / 10 / 20. Closed-book: 56.1%.', url: 'https://aclanthology.org/2024.tacl-1.9/' },
    { title: 'RULER', who: 'Hsieh et al., COLM 2024', stat: '10 of 17 models cleared 85.6% at 32K. GPT-4: 128K claimed, 64K effective.', url: 'https://arxiv.org/abs/2404.06654' },
    { title: 'NoLiMa', who: 'Modarressi et al., ICML 2025', stat: 'At 32K, 11 of 13 models fell below 50% of their short-context score. GPT-4o: 99.3% → 69.7%.', url: 'https://arxiv.org/abs/2502.05167' },
    { title: 'Context Rot', who: 'Hong, Troynikov & Huber, Chroma 2025', stat: '18 models. Low needle–question similarity and distractors degrade faster with length.', url: 'https://research.trychroma.com/context-rot' },
    { title: 'PagedAttention (vLLM)', who: 'Kwon et al., SOSP 2023', stat: 'KV occupancy 20.4–38.2% in contiguous baselines vs 96.3% paged; 2–4× throughput.', url: 'https://arxiv.org/abs/2309.06180' },
    { title: 'SGLang / RadixAttention', who: 'Zheng et al., NeurIPS 2024', stat: '50–99% prompt-token hit rates; 96% of optimal with cache-aware scheduling; up to 6.4× throughput.', url: 'https://arxiv.org/abs/2312.07104' },
    { title: 'Prompt Cache', who: 'Gim et al., MLSys 2024', stat: 'Up to 8× GPU and 60× CPU TTFT speedups from precomputed prompt modules.', url: 'https://arxiv.org/abs/2311.04934' },
    { title: 'StreamingLLM (attention sinks)', who: 'Xiao et al., ICLR 2024', stat: 'Keeping the first 4 tokens stabilized streaming to 4M tokens; up to 22.2× over recompute.', url: 'https://arxiv.org/abs/2309.17453' },
    { title: 'H₂O', who: 'Zhang et al., NeurIPS 2023', stat: 'Attention over 95% sparse (entries below 1% of row max). 20% KV budget: up to 3× vs FlexGen, 29× vs DeepSpeed on T4.', url: 'https://arxiv.org/abs/2306.14048' },
    { title: 'SnapKV', who: 'Li et al., NeurIPS 2024', stat: '3.6× faster decode at 16K; decodable input 16K → 131K (8.2× memory efficiency).', url: 'https://arxiv.org/abs/2404.14469' },
    { title: 'MemGPT', who: 'Packer et al., 2023', stat: 'Deep memory retrieval with GPT-4 Turbo: 35.3% → 93.4%.', url: 'https://arxiv.org/abs/2310.08560' },
    { title: 'The Complexity Trap', who: 'Lindenbauer et al., JetBrains 2025', stat: 'SWE-bench Verified, Qwen3-Coder 480B: raw $1.29 / masked $0.61 / summarized $0.64 per instance.', url: 'https://arxiv.org/abs/2508.21433' },
    { title: 'Lessons from building Manus', who: 'Yichao “Peak” Ji, 2025', stat: '~100:1 input:output tokens; KV-cache hit rate is the top production metric.', url: 'https://manus.im/blog/Context-Engineering-for-AI-Agents-Lessons-from-Building-Manus' },
  ];

  const RADAR = [
    {
      group: 'Anthropic',
      why: 'API semantics and Claude Code behavior change here first.',
      links: [
        ['API release notes', 'https://platform.claude.com/docs/en/release-notes/overview'],
        ['Prompt caching guide', 'https://platform.claude.com/docs/en/build-with-claude/prompt-caching'],
        ['Context editing', 'https://platform.claude.com/docs/en/build-with-claude/context-editing'],
        ['Claude Code changelog', 'https://code.claude.com/docs/en/changelog'],
        ['Claude Code and caching', 'https://code.claude.com/docs/en/prompt-caching'],
        ['Effective context engineering', 'https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents'],
      ],
    },
    {
      group: 'OpenAI',
      why: 'Responses API caching, compaction and the Codex CLI source.',
      links: [
        ['API changelog', 'https://developers.openai.com/api/docs/changelog'],
        ['Prompt caching guide', 'https://developers.openai.com/api/docs/guides/prompt-caching'],
        ['Compaction guide', 'https://developers.openai.com/api/docs/guides/compaction'],
        ['Codex CLI releases', 'https://github.com/openai/codex/releases'],
        ['Unrolling the Codex agent loop', 'https://openai.com/index/unrolling-the-codex-agent-loop/'],
      ],
    },
    {
      group: 'Google',
      why: 'Implicit vs explicit caching and Gemini CLI compression.',
      links: [
        ['Gemini API changelog', 'https://aistudio.google.com/docs/changelog'],
        ['Gemini caching guide', 'https://aistudio.google.com/docs/caching'],
        ['Gemini CLI releases', 'https://github.com/google-gemini/gemini-cli/releases'],
      ],
    },
    {
      group: 'Third-party harnesses',
      why: 'Open source, so you can read the exact compaction code at a tag.',
      links: [
        ['pi releases (earendil-works/pi)', 'https://github.com/earendil-works/pi/releases'],
        ['pi compaction docs (v1.10.0)', 'https://github.com/earendil-works/pi/blob/v1.10.0/packages/coding-agent/docs/compaction.md'],
        ['OpenCode compaction docs', 'https://opencode.ai/docs/compaction/'],
        ['OpenCode releases (anomalyco/opencode)', 'https://github.com/anomalyco/opencode/releases'],
        ['OpenClaw prompt caching', 'https://docs.openclaw.ai/reference/prompt-caching'],
        ['OpenClaw releases', 'https://github.com/openclaw/openclaw/releases'],
      ],
    },
    {
      group: 'Independent signal',
      why: 'Hands-on testing and interviews, usually within days of a release.',
      links: [
        ['Simon Willison', 'https://simonwillison.net/tags/ai-assisted-programming/'],
        ['Latent Space', 'https://latent.space/'],
        ['Armin Ronacher on pi', 'https://lucumr.pocoo.org/2026/1/31/pi/'],
        ['JetBrains Research: context management', 'https://blog.jetbrains.com/research/2025/12/efficient-context-management/'],
        ['Chroma: Context Rot', 'https://research.trychroma.com/context-rot'],
        ['Manus: context engineering', 'https://manus.im/blog/Context-Engineering-for-AI-Agents-Lessons-from-Building-Manus'],
      ],
    },
  ];

  const HARNESSES = {
    claude: {
      name: 'Claude Code',
      facts: [
        'Prefix order is tools → system → messages, with up to 4 cache_control breakpoints.',
        'Rarely used tools can stay out of slot 0: tool search with defer_loading loads them at the tail.',
        'The API also offers context editing (clear_tool_uses_20250919) that swaps old tool results for placeholders. It misses from the first cleared slot.',
        '/compact replays the warm tools, prompt and history plus a summarize instruction, then rebuilds with the summary and reloads project context (the five most recently accessed files, per Anthropic).',
        'Inspect /context for occupancy and /usage for cache hits and likely miss causes.',
      ],
      wire: [
        ['tools[]', 'pin', 'bp 1'],
        ['system + CLAUDE.md', 'pin', 'bp 2 (1h)'],
        ['summary', 'new', ''],
        ['5 recent files', 'new', ''],
        ['new turn', 'new', 'bp 3 (5m)'],
      ],
      snippet: `{
  "system": [{ "type": "text", "text": "…",
    "cache_control": { "type": "ephemeral", "ttl": "1h" } }],
  "messages": [ …,
    { "role": "user", "content": [{ "type": "text",
      "text": "…", "cache_control": { "type": "ephemeral" } }] }]
}
// response.usage, next turn (modeled, matches the bar below)
{ "cache_read_input_tokens": 7000,
  "cache_creation_input_tokens": 16000, "input_tokens": 0 }`,
    },
    codex: {
      name: 'Codex CLI rust-v0.177.4',
      facts: [
        'Runs on the OpenAI Responses API. On GPT-6.2, cache reads cost 0.05×; writes cost 1.25× (30m) or 2.5× (12h).',
        'MCP tools are sorted deterministically so the tool list renders the same bytes every turn.',
        'OpenAI’s January 2026 write-up describes the standalone POST /v1/responses/compact endpoint. It returns a replacement output array with a type "compaction" item holding opaque encrypted_content. Replay the whole array, in order.',
        'In rust-v0.177.4 the remote V2 path instead appends a CompactionTrigger to a regular Responses request, carrying the same prompt configuration (such as the cache TTL and a compatible output schema).',
        'The encrypted item preserves reasoning state across the reset, but you cannot read what the summary says.',
        'Feature-gated background compaction snapshots a prefix and installs the result while keeping the live suffix.',
      ],
      wire: [
        ['tools[] (sorted)', 'pin', ''],
        ['developer message', 'pin', ''],
        ['compaction (encrypted_content)', 'opaque', ''],
        ['retained items', 'new', ''],
        ['new turn', 'new', ''],
      ],
      snippet: `// Standalone endpoint (Jan 2026 write-up)
POST /v1/responses/compact
{ "model": "gpt-6.2", "input": [ …the window… ] }

// rust-v0.177.4 remote V2: regular request + trigger
POST /v1/responses
{ …same prompt config…,
  "input": [ …the window…,
    { "type": "compaction_trigger" } ] }

// /responses/compact returns the replacement output array to replay verbatim in order.
// Inline context_management / compaction_trigger has path-specific replay rules for
// configuration_update and additional_tools items.
[ { "type": "compaction",
    "encrypted_content": "gAAAAABn…Zk9" },
  { "type": "message", "role": "user", … } ]`,
    },
    pi: {
      name: 'pi v1.10.0',
      facts: [
        'Sessions are append-only JSONL trees linked by id and parentId. The active leaf decides what the model sees.',
        '/compact writes a compaction entry plus the tail starting at firstKeptEntryId (keepRecentTokens: 20000, reserveTokens: 16384).',
        'The cut never separates a tool call from its result (matched by call id, so parallel calls stay paired too). Drag the cut below to watch it snap.',
        '/tree can fold an abandoned branch into a branch_summary entry.',
        'Stock summary calls disable cache writes. Optional cacheWarming: "idle" pays for reads to keep the cache warm for up to 30 minutes.',
      ],
      wire: [
        ['minimal system', 'new', 'written (not pinned)'],
        ['compaction entry', 'new', ''],
        ['tail from firstKeptEntryId', 'new', ''],
        ['new turn', 'new', ''],
      ],
      snippet: `{"type":"message","id":"e41","parentId":"e40","role":"assistant",…}
{"type":"compaction","id":"e57","parentId":"e56",
 "summary":"Goal: fix flaky auth test…",
 "firstKeptEntryId":"e44","tokensBefore":160000}
{"type":"branch_summary","id":"e58","parentId":"e57",…}`,
    },
    opencode: {
      name: 'OpenCode v2.5.1 vs v1.2.15',
      facts: [
        'v1.2.15 prune() runs after the prompt loop. It protects the last two user turns and about 40k recent tool-output tokens, and only acts if it can reclaim more than 20k.',
        'Pruned results render as placeholders on the next request, so the prefix changes from the first pruned result onward.',
        'v2.5.1 replaces pruning with rolling checkpoints: about 15k recent tokens kept, 15% headroom (at least 16k).',
        'v2.5.1 starts background compaction up to 60k tokens before the threshold and holds the summary until needed.',
        'The v2 cache policy marks the last tool, first and last system parts, and the conversation tail, within 4 slots.',
      ],
      wire: [
        ['tools[] (bp: last tool)', 'pin', ''],
        ['system first/last (bp)', 'pin', ''],
        ['checkpoint summary', 'new', ''],
        ['~15k recent', 'new', ''],
        ['new turn (bp: tail)', 'new', ''],
      ],
      snippet: `// v1.2.15 session/compaction.ts (paraphrased)
prune():
  keep last 2 user turns + ~40k recent tool output
  if reclaimable > 20k: mark older tool results compacted

// v2.5.1
compaction: rolling checkpoint, keep ~15k recent,
  start in background up to 60k before threshold`,
    },
  };

  // A short pi session for the cut-guard slider (Figure 6).
  const PI_ENTRIES = [
    { id: 'e40', type: 'user', tokens: 1200, text: 'Fix the flaky auth test' },
    { id: 'e41', type: 'assistant', tokens: 900, text: 'Reading the test file' },
    { id: 'e42', type: 'tool_call', callId: 'c1', tokens: 300, text: 'read_file auth.test.ts' },
    { id: 'e43', type: 'tool_result', callId: 'c1', tokens: 6200, text: '412 lines of test code' },
    { id: 'e44', type: 'assistant', tokens: 1100, text: 'The token expiry uses wall-clock time' },
    { id: 'e45', type: 'tool_call', callId: 'c2', tokens: 400, text: 'run_tests --filter auth' },
    { id: 'e46', type: 'tool_result', callId: 'c2', tokens: 8800, text: 'CI log, 3 failures' },
    { id: 'e47', type: 'user', tokens: 700, text: 'Use a fake clock instead' },
    { id: 'e48', type: 'assistant', tokens: 1500, text: 'Patching clock injection' },
    { id: 'e49', type: 'tool_call', callId: 'c3', tokens: 2600, text: 'edit_file auth.ts' },
    { id: 'e50', type: 'tool_result', callId: 'c3', tokens: 500, text: 'ok' },
    { id: 'e51', type: 'tool_call', callId: 'c4', tokens: 300, text: 'run_tests --filter auth' },
    { id: 'e52', type: 'tool_result', callId: 'c4', tokens: 4100, text: 'all passed' },
    { id: 'e53', type: 'assistant', tokens: 800, text: 'Tests pass with the fake clock' },
  ];

  globalThis.ExplorableData = { CORPUS, PRESETS, TERMS, PAPERS, RADAR, HARNESSES, PI_ENTRIES };
})();
