import { parsePrometheus, summarize, summarizeJson } from '../src/metrics.js';

const sample = `vllm:num_requests_running{model_name="qwen4-35b"} 1
vllm:num_requests_waiting{model_name="qwen4-35b"} 0
vllm:kv_cache_usage_perc{model_name="qwen4-35b"} 0.4123
vllm:time_to_first_token_seconds_sum{model_name="qwen4-35b"} 3.5
vllm:time_to_first_token_seconds_count{model_name="qwen4-35b"} 5
vllm:spec_decode_num_draft_tokens_total{model_name="qwen4-35b"} 400
vllm:spec_decode_num_accepted_tokens_total{model_name="qwen4-35b"} 300
strata:live_state{model_name="qwen4-35b",state="generating"} 1
strata:live_tok_s{model_name="qwen4-35b"} 192.7
strata:live_prefill_tok_s_mean{model_name="qwen4-35b"} 5906.2
strata:last_hit_rate{model_name="qwen4-35b"} 0.92
strata:gpu_util{model_name="qwen4-35b",gpu="0"} 80
strata:gpu_util{model_name="qwen4-35b",gpu="1"} 94
strata:gpu_mem_used_bytes{model_name="qwen4-35b",gpu="0"} 13958643712
strata:gpu_mem_used_bytes{model_name="qwen4-35b",gpu="1"} 15032385536
strata:gpu_mem_total_bytes{model_name="qwen4-35b",gpu="0"} 17163091968
strata:gpu_mem_total_bytes{model_name="qwen4-35b",gpu="1"} 17163091968
strata:gpu_temp_celsius{model_name="qwen4-35b",gpu="0"} 61
strata:gpu_power_watts{model_name="qwen4-35b",gpu="0"} 180
strata:gpu_power_watts{model_name="qwen4-35b",gpu="1"} 200
strata:engine_max_context{model_name="qwen4-35b"} 1048576
`;

const s = summarize(parsePrometheus(sample));
const bad = [];
const expect = (name, got, want) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) bad.push(`${name}: ${JSON.stringify(got)} != ${JSON.stringify(want)}`);
};

expect('cards', s.gpu.cards.map((c) => [c.index, c.util]), [['0', 80], ['1', 94]]);
expect('count', s.gpu.count, 2);
expect('util mean', s.gpu.util, 87);
expect('mem sum', s.gpu.memUsed, 13958643712 + 15032385536);
expect('power sum', s.gpu.power, 380);
expect('decode', s.decode, 192.7);
expect('prefill', s.prefill, 5906.2);
expect('kv', s.kv, 0.412);
expect('ttft', s.ttft, 0.7);
expect('mtp', s.mtp, 0.75);
expect('hit', s.hitRate, 0.92);
expect('state', s.state, 'generating');
expect('context', s.context, 1048576);

const single = summarize(parsePrometheus(sample.replace(/gpu="1"/g, 'gpu="1"').split('\n').filter((l) => !l.includes('gpu="1"')).join('\n')));
expect('single count', single.gpu.count, 1);
expect('single temp', single.gpu.temp, 61);

// Strata's own JSON carries the storage / PCIe throughput the text form does not.
const json = summarizeJson({
  engine: { model: 'qwen4-35b-a3b', max_context: 1048576 },
  live: { state: 'generating', tok_s: 88.1, prefill_tok_s_mean: 3100, running: 1, waiting: 0, prompt_tokens: 12000, generated: 3000, max_tokens: 6000, prompt_read: 60000, prompt_total: 120000 },
  totals: { prompt_tokens: 30, output_tokens: 86, drafts_offered: 65, drafts_accepted: 51 },
  requests: [{ decode_tok_s: 85.7, hit_rate: 0.822, first_engine_token_s: 0.31 }],
  hardware: {
    gpu_util: 91, gpu_mem_used: 16106127360, gpu_mem_total: 17171480576, gpu_temp: 62, gpu_power: 310,
    ram_used: 51539607552, ram_total: 68319559680, cpu: 44,
    disk_read_mb: 812.5, disk_write_mb: 3, gpu_pcie_rx_mb: 2048, gpu_pcie_tx_mb: 12,
  },
});
expect('json decode', json.decode, 88.1);
expect('json disk', json.diskRead, 812.5);
expect('json write', json.diskWrite, 3);
expect('json pcie', json.pcieRx, 2048);
expect('json mtp', json.mtp, 0.785);
expect('json cards', json.gpu.cards.length, 1);
expect('json util', json.gpu.util, 91);
expect('json ttft', json.ttft, 0.31);
expect('json hit', json.hitRate, 0.822);
expect('json kv', json.kv, 0.014);
expect('json generated', json.generated, 3000);
expect('json progress', json.progress, 0.5);
expect('json prefill', json.prefillProgress, 0.5);

console.log(bad.length ? `FAIL\n${bad.join('\n')}` : `PASS ${s.gpu.cards.length} GPUs, decode ${s.decode}, ctx ${s.context}, disk ${json.diskRead} MB/s`);
process.exit(bad.length ? 1 : 0);
