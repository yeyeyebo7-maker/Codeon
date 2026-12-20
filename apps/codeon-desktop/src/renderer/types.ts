export type ApprovalMode = 'ask' | 'auto' | 'plan'

export type ModelRef = {
  providerID: string
  id: string
  variant?: string
}

export type ModelInfo = {
  providerID: string
  id: string
  name: string
  providerName: string
  variants: string[]
  defaultVariant: string | null
  context: number | null
  output: number | null
  reasoning: boolean
  isLocal: boolean
  local?: boolean
  sizeBytes?: number | null
  paramsB?: number | null
  quantization: string | null
  lowQuality: boolean
  status: string
  limitPolicy?: 'unlimited-by-codeon' | 'provider-managed' | 'unknown'
}

export type ProviderInfo = {
  id: string
  name: string
  activation: string
  isLocal: boolean
  custom?: boolean
  modelCount: number
  limitPolicy?: 'unlimited-by-codeon' | 'provider-managed' | 'unknown'
}

export type ModelReceiptMeta = {
  modelKey: string
  verification: 'runtime-descriptor' | 'provider-request' | 'failed'
  runtimeKind: 'local' | 'provider'
  instanceId: string
  enginePath?: string
  modelPath?: string
  modelBuild?: string
  alias?: string
}

export type RuntimeReceipt = {
  requested: ModelRef
  resolved: ModelRef
  runtime: {
    kind: 'local' | 'provider'
    enginePath?: string
    engineName?: string
    modelPath?: string
    modelBuild?: string
    alias?: string
    instanceId: string
    pid?: number
    port?: number
    startedAt?: number
  }
  verification: 'runtime-descriptor' | 'provider-request' | 'failed'
  verifiedAt: number
  fallback: false
}

export type LocalRuntime = {
  id: string
  name: string
  endpoint: string
  detected: boolean
  modelCount: number
}

export type EngineCommandInfo = {
  name: string
  description: string
}

export type FormOption = {
  value: string
  label: string
  description?: string
}

export type FormField = {
  key: string
  type: string
  title?: string
  description?: string
  required?: boolean
  hidden?: boolean
  default?: unknown
  options?: FormOption[]
  placeholder?: string
  url?: string
  when?: Array<{ key: string; op: 'eq' | 'neq'; value: string | number | boolean }>
  [key: string]: unknown
}

export type IntegrationMethod = {
  type: string
  id: string | null
  label: string
  form: FormField[] | null
}

export type IntegrationInfo = {
  id: string
  name: string
  connected: boolean
  status?: string | null
  statusMessage?: string | null
  methods: IntegrationMethod[]
  priority: number
}

export type ProjectInfo = {
  path: string
  name: string
  lastOpened?: number | null
}

export type SessionInfo = {
  id: string
  title: string
  directory: string
  createdAt: number
  updatedAt: number
  busy: boolean
  outcome: unknown
  agent: unknown
  model: unknown
}

export type UiTool = {
  id: string
  name: string
  input: any
  status: 'running' | 'done' | 'error'
  output?: string
  error?: string
  metadata?: any
  content?: any[]
  createdAt: number
}

export type UiFile = {
  name: string
  mime?: string
  previewUrl?: string
}

export type UiMessage = {
  id: string
  role: 'user' | 'assistant'
  text: string
  reasoning: string
  tools: UiTool[]
  files?: UiFile[]
  createdAt: number
  status: 'streaming' | 'done' | 'error' | 'cancelled'
  /** True only while text for this message is actively arriving. Drives the typing caret. */
  writing?: boolean
  error?: string
  model?: string
  agent?: string
  receipt?: ModelReceiptMeta
}

export type PermissionRequest = {
  id: string
  sessionID: string
  action: string
  resources: string[]
  save?: string[]
  metadata?: any
  source?: unknown
  message?: string
}

export type FileDiff = {
  file: string
  patch: string
  additions: number
  deletions: number
  status: string
  more?: unknown
}

export type VcsInfo = {
  provider?: string
  branch?: { current?: string; [key: string]: unknown }
  [key: string]: unknown
}

export type TypographyRole = 'ui' | 'content' | 'heading' | 'code' | 'terminal' | 'editor'

export type TypographyRoleSettings = {
  font: string
  weight: number
  size: number
  lineHeight: number
  letterSpacing: number
}

export type TypographySettings = Record<TypographyRole, TypographyRoleSettings>

export type AppearanceSettings = {
  theme: string
  font: string
  fontSize: number
  background: string
  backgroundImage: string | null
  backgroundDim: number
  typography: TypographySettings
}

export type CodeonSettings = {
  recentProjects: string[]
  hiddenProjects?: string[]
  lastProject: string | null
  selectedModel: ModelRef | null
  approvalMode: ApprovalMode
  appearance?: AppearanceSettings
}

export type CatalogStatus = 'loading' | 'ready' | 'error'
export type SelectionStatus = 'valid' | 'unavailable' | 'none'

export type Bootstrap = {
  location: string
  project: { path: string; name: string }
  settings: CodeonSettings
  projects: ProjectInfo[]
  sessions: SessionInfo[]
  models: ModelInfo[]
  providers: ProviderInfo[]
  integrations: IntegrationInfo[]
  localRuntimes: LocalRuntime[]
  defaultModel: ModelRef | null
  catalogStatus?: CatalogStatus
  catalogError?: string | null
  selectionStatus?: SelectionStatus
  commands: EngineCommandInfo[]
  engine: {
    connected: boolean
    dataDir: string
    workspaceDir?: string
    configDir: string
    version: string
  }
}

export type View = 'chat' | 'review' | 'jobs' | 'settings'

export type SettingsTab = 'general' | 'local-models' | 'models' | 'skills' | 'appearance' | 'engine' | 'shortcuts'

export type SkillInfo = {
  id: string
  name: string
  description: string
  path: string
  directory: string
  scope: 'user' | 'project' | 'builtin'
  autoinvoke: boolean
}

export type AgentInstructions = {
  scope: 'global' | 'project'
  text: string
  words: number
  path: string
  maxWords: number
}

export type LocalFit = 'good' | 'tight' | 'too-large' | 'no-disk'

export type LocalHardwareInfo = {
  os: string
  arch: string
  platform: string
  cpuModel: string
  cpuCores: number
  totalRamGb: number
  freeRamGb: number
  gpuName: string | null
  gpuVramGb: number | null
  gpuUnified: boolean
  usableMemoryGb: number
  freeDiskGb: number
  modelDir: string
}

export type LocalEngineInfo = {
  found: boolean
  name: string | null
  path: string | null
  kind: 'locally-uncensored' | 'llama.cpp' | null
  runningModelId: string | null
  runningPort: number | null
  runningModelPath?: string | null
  runningModelBuild?: string | null
  runningInstanceId?: string | null
  loadingModelId: string | null
  error: string | null
}

export type LocalModelInfo = {
  id: string
  fileName: string
  path: string
  displayName: string
  sizeBytes: number
  quantization: string | null
  architecture: string | null
  contextLength: number | null
  contextTokens: number
  layers: number | null
  modifiedAt: number
  requiredGb: number
  fit: LocalFit
  fitReason: string
  source: string | null
  parts: number
}

export type HfModelSummary = {
  id: string
  author: string
  downloads: number
  likes: number
  tags: string[]
  pipelineTag: string | null
  lastModified: string | null
  gated: boolean
  license: string | null
}

export type HfDownloadPart = {
  path: string
  fileName: string
  sizeBytes: number
  sha256: string | null
}

export type HfModelFile = {
  id: string
  path: string
  fileName: string
  quant: string | null
  sizeBytes: number
  sha256: string | null
  runnable: boolean
  kind: string
  note: string
  requiredGb: number | null
  fit: LocalFit | null
  fitReason: string | null
  recommended: boolean
  parts: HfDownloadPart[]
}

export type HfRepoDetail = HfModelSummary & {
  readme: string | null
  files: HfModelFile[]
}

export type LocalDownloadStatus = 'queued' | 'downloading' | 'paused' | 'completed' | 'failed' | 'cancelled'
export type LocalDownloadPartStatus = 'pending' | 'downloading' | 'completed'

export type LocalDownloadPart = {
  path: string
  fileName: string
  destination: string
  sizeBytes: number
  receivedBytes: number
  sha256: string | null
  status: LocalDownloadPartStatus
}

export type LocalDownloadItem = {
  id: string
  repoId: string
  label: string
  filePath: string
  fileName: string
  destination: string
  files: LocalDownloadPart[]
  totalBytes: number
  receivedBytes: number
  speedBps: number
  etaSeconds: number | null
  status: LocalDownloadStatus
  error: string | null
  createdAt: string
  updatedAt: string
  gguf?: { runnable: boolean; kind: string; label: string; message: string }
  requiredGb?: number | null
  fit?: LocalFit | null
}

export type LocalStatus = {
  hardware: LocalHardwareInfo
  engine: LocalEngineInfo
  models: LocalModelInfo[]
  downloads: LocalDownloadItem[]
  modelDir: string
}

export type AttachedFile = {
  path: string
  name: string
  mime?: string
  size?: number
  previewUrl?: string
}

export type Popover = 'project' | 'model' | 'approval' | null

export type OAuthAttempt = {
  attemptID: string
  url: string
  instructions: string
  mode: 'auto' | 'code' | string
  paste?: boolean
  notice?: string
  time?: { created: number; expires: number }
}
