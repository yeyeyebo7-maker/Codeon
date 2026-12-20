import { HardDrive } from 'lucide-react'

import awsLogo from '../assets/providers/aws.svg'
import azureLogo from '../assets/providers/azure.svg'
import baiduLogo from '../assets/providers/baidu.svg'
import basetenLogo from '../assets/providers/baseten.svg'
import bedrockLogo from '../assets/providers/bedrock.svg'
import bifrostLogo from '../assets/providers/bifrost.svg'
import cerebrasLogo from '../assets/providers/cerebras.svg'
import claudeLogo from '../assets/providers/claude.svg'
import cloudflareLogo from '../assets/providers/cloudflare.svg'
import cohereLogo from '../assets/providers/cohere.svg'
import copilotLogo from '../assets/providers/copilot.svg'
import databricksLogo from '../assets/providers/databricks.svg'
import deepinfraLogo from '../assets/providers/deepinfra.svg'
import deepseekLogo from '../assets/providers/deepseek.svg'
import digitaloceanLogo from '../assets/providers/digitalocean.svg'
import doubaoLogo from '../assets/providers/doubao.svg'
import featherlessLogo from '../assets/providers/featherless.svg'
import fireworksLogo from '../assets/providers/fireworks.svg'
import geminiLogo from '../assets/providers/gemini.svg'
import githubLogo from '../assets/providers/github.svg'
import gitlabLogo from '../assets/providers/gitlab.svg'
import grokLogo from '../assets/providers/grok.svg'
import groqLogo from '../assets/providers/groq.svg'
import huggingfaceLogo from '../assets/providers/huggingface.svg'
import hyperbolicLogo from '../assets/providers/hyperbolic.svg'
import kilocodeLogo from '../assets/providers/kilocode.svg'
import kimiLogo from '../assets/providers/kimi.svg'
import kongLogo from '../assets/providers/kong.svg'
import litellmLogo from '../assets/providers/litellm.svg'
import llmgatewayLogo from '../assets/providers/llmgateway.svg'
import lmstudioLogo from '../assets/providers/lmstudio.svg'
import metaLogo from '../assets/providers/meta.svg'
import minimaxLogo from '../assets/providers/minimax.svg'
import mistralLogo from '../assets/providers/mistral.svg'
import modalLogo from '../assets/providers/modal.svg'
import moonshotLogo from '../assets/providers/moonshot.svg'
import nebiusLogo from '../assets/providers/nebius.svg'
import neonLogo from '../assets/providers/neon.svg'
import novitaLogo from '../assets/providers/novita.svg'
import nvidiaLogo from '../assets/providers/nvidia.svg'
import ollamaLogo from '../assets/providers/ollama.svg'
import openaiLogo from '../assets/providers/openai.svg'
import openrouterLogo from '../assets/providers/openrouter.svg'
import openwebuiLogo from '../assets/providers/openwebui.svg'
import perplexityLogo from '../assets/providers/perplexity.svg'
import poeLogo from '../assets/providers/poe.svg'
import portkeyLogo from '../assets/providers/portkey.png'
import qwenLogo from '../assets/providers/qwen.svg'
import sambanovaLogo from '../assets/providers/sambanova.svg'
import sapLogo from '../assets/providers/sap.svg'
import snowflakeLogo from '../assets/providers/snowflake.svg'
import tencentLogo from '../assets/providers/tencent.svg'
import togetherLogo from '../assets/providers/together.svg'
import vertexLogo from '../assets/providers/vertex.svg'
import vllmLogo from '../assets/providers/vllm.svg'
import zenmuxLogo from '../assets/providers/zenmux.svg'
import zhipuLogo from '../assets/providers/zhipu.svg'
import { providerDisplayName } from '../utils'

const LOGOS = {
  claude: claudeLogo,
  openai: openaiLogo,
  gemini: geminiLogo,
  grok: grokLogo,
  meta: metaLogo,
  mistral: mistralLogo,
  deepseek: deepseekLogo,
  qwen: qwenLogo,
  openrouter: openrouterLogo,
  groq: groqLogo,
  nvidia: nvidiaLogo,
  copilot: copilotLogo,
  perplexity: perplexityLogo,
  huggingface: huggingfaceLogo,
  ollama: ollamaLogo,
  lmstudio: lmstudioLogo,
  vllm: vllmLogo,
  azure: azureLogo,
  aws: awsLogo,
  bedrock: bedrockLogo,
  vertex: vertexLogo,
  cloudflare: cloudflareLogo,
  digitalocean: digitaloceanLogo,
  poe: poeLogo,
  together: togetherLogo,
  cerebras: cerebrasLogo,
  cohere: cohereLogo,
  fireworks: fireworksLogo,
  github: githubLogo,
  gitlab: gitlabLogo,
  snowflake: snowflakeLogo,
  openwebui: openwebuiLogo,
  nebius: nebiusLogo,
  novita: novitaLogo,
  deepinfra: deepinfraLogo,
  featherless: featherlessLogo,
  hyperbolic: hyperbolicLogo,
  baseten: basetenLogo,
  sambanova: sambanovaLogo,
  minimax: minimaxLogo,
  moonshot: moonshotLogo,
  kimi: kimiLogo,
  zhipu: zhipuLogo,
  baidu: baiduLogo,
  tencent: tencentLogo,
  doubao: doubaoLogo,
  litellm: litellmLogo,
  bifrost: bifrostLogo,
  portkey: portkeyLogo,
  kong: kongLogo,
  kilocode: kilocodeLogo,
  zenmux: zenmuxLogo,
  sap: sapLogo,
  modal: modalLogo,
  neon: neonLogo,
  databricks: databricksLogo,
  llmgateway: llmgatewayLogo,
} as const

type ProviderLogoKind = keyof typeof LOGOS | 'local' | 'custom'

function providerLogoKind(providerID: string, providerName: string): ProviderLogoKind {
  const id = providerID.toLowerCase()
  const key = `${providerID} ${providerName}`.toLowerCase()
  const has = (pattern: RegExp) => pattern.test(key)

  if (id === 'custom-codeon-local' || has(/local models/)) return 'local'
  if (id === 'ollama' || has(/(^|\s)ollama(\s|$)/)) return 'ollama'
  if (id === 'lmstudio' || has(/lm ?studio/)) return 'lmstudio'
  if (id === 'vllm' || has(/(^|\s)vllm(\s|$)/)) return 'vllm'

  if (id === 'anthropic' || id === 'claude-agent' || has(/anthropic/) || has(/(^|\s)claude(\s|$)/)) return 'claude'
  if (id.includes('copilot')) return 'copilot'
  if (id === 'openai' || id.startsWith('openai') || has(/openai/) || has(/chatgpt/)) return 'openai'
  if (id.includes('vertex')) return 'vertex'
  if (id.startsWith('google') || has(/google/) || has(/gemini/)) return 'gemini'
  if (id === 'xai' || has(/(^|\s)xai(\s|$)/) || has(/grok/)) return 'grok'
  if (id.includes('meta')) return 'meta'
  if (id.includes('mistral')) return 'mistral'
  if (id.includes('deepseek')) return 'deepseek'
  if (id.includes('qwen') || id.includes('alibaba')) return 'qwen'
  if (id.includes('openrouter')) return 'openrouter'
  if (id.includes('groq')) return 'groq'
  if (id.includes('nvidia')) return 'nvidia'
  if (id.includes('perplexity')) return 'perplexity'
  if (id.includes('huggingface') || id === 'hf') return 'huggingface'
  if (id.includes('azure') || has(/microsoft/)) return 'azure'
  if (id.includes('bedrock')) return 'bedrock'
  if (id.includes('amazon') || id === 'aws') return 'aws'
  if (id.includes('cloudflare')) return 'cloudflare'
  if (id.includes('digitalocean')) return 'digitalocean'
  if (id === 'poe' || has(/(^|\s)poe(\s|$)/)) return 'poe'
  if (id.includes('together')) return 'together'
  if (id.includes('cerebras')) return 'cerebras'
  if (id.includes('cohere')) return 'cohere'
  if (id.includes('fireworks')) return 'fireworks'
  if (id.includes('gitlab')) return 'gitlab'
  if (id.includes('github')) return 'github'
  if (id.includes('snowflake')) return 'snowflake'
  if (id.includes('openwebui') || has(/open webui/)) return 'openwebui'
  if (id.includes('nebius')) return 'nebius'
  if (id.includes('novita')) return 'novita'
  if (id.includes('deepinfra')) return 'deepinfra'
  if (id.includes('featherless')) return 'featherless'
  if (id.includes('hyperbolic')) return 'hyperbolic'
  if (id.includes('baseten')) return 'baseten'
  if (id.includes('sambanova')) return 'sambanova'
  if (id.includes('minimax')) return 'minimax'
  if (id.includes('kimi')) return 'kimi'
  if (id.includes('moonshot')) return 'moonshot'
  if (id.includes('zhipu') || has(/\bglm\b/)) return 'zhipu'
  if (id.includes('baidu')) return 'baidu'
  if (id.includes('tencent')) return 'tencent'
  if (id.includes('bytedance') || id.includes('doubao')) return 'doubao'
  if (id.includes('litellm') || has(/lite ?llm/)) return 'litellm'
  if (id.includes('bifrost')) return 'bifrost'
  if (id.includes('portkey')) return 'portkey'
  if (id.includes('kong')) return 'kong'
  if (id.includes('kilo')) return 'kilocode'
  if (id.includes('llmgateway') || has(/llm gateway/)) return 'llmgateway'
  if (id.includes('zenmux')) return 'zenmux'
  if (id.includes('sap')) return 'sap'
  if (id.includes('modal')) return 'modal'
  if (id.includes('neon')) return 'neon'
  if (id.includes('databricks')) return 'databricks'
  return 'custom'
}

const FALLBACK_COLORS = ['#60a5fa', '#34d399', '#f59e0b', '#f472b6', '#a78bfa', '#38bdf8', '#fb7185', '#94a3b8']

export function ProviderLogo({
  providerID,
  providerName,
  size = 16,
  className,
}: {
  providerID: string
  providerName: string
  size?: number
  className?: string
}) {
  const kind = providerLogoKind(providerID, providerName)
  if (kind === 'local') {
    return (
      <span
        className={`provider-logo-icon ${className ?? ''}`}
        style={{ width: size, height: size }}
        aria-hidden="true"
      >
        <HardDrive size={size} strokeWidth={1.8} />
      </span>
    )
  }
  if (kind !== 'custom') {
    return (
      <img
        src={LOGOS[kind]}
        width={size}
        height={size}
        alt=""
        aria-hidden="true"
        draggable={false}
        className={`provider-logo-img ${className ?? ''}`}
      />
    )
  }

  const label = providerDisplayName(providerID, providerName).trim() || providerID
  const initials = label
    .split(/\s+/)
    .map((word) => word[0])
    .slice(0, 2)
    .join('')
    .toUpperCase()
  let hash = 0
  for (let index = 0; index < providerID.length; index++) hash = (hash * 31 + providerID.charCodeAt(index)) >>> 0
  return (
    <span
      className={`provider-logo-letter ${className ?? ''}`}
      style={{
        width: size,
        height: size,
        fontSize: Math.max(9, Math.round(size * 0.46)),
        background: FALLBACK_COLORS[hash % FALLBACK_COLORS.length],
      }}
      aria-hidden="true"
    >
      {initials || '?'}
    </span>
  )
}
