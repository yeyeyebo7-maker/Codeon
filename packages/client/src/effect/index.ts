// TODO: Keep additional network capabilities inside Schema and Protocol as the client grows; /effect must never import
// Core or Server. Preserve these datatype exports so internal model reorganizations do not require caller migrations.
import type { Effect } from "effect"
import type { Codeon } from "./client.js"

export * from "./generated/index"
export { Codeon } from "./client.js"
export type {
  AgentApi,
  AppApi,
  CommandApi,
  ConfigApi,
  EventApi,
  IntegrationApi,
  ModelApi,
  PluginApi,
  ProviderApi,
  ReferenceApi,
  RpcApi,
  RpcClient,
  WebSearchApi,
  SessionApi,
  SkillApi,
} from "./api.js"
export { Agent } from "@codeon/schema/agent"
export { Command } from "@codeon/schema/command"
export { Config } from "@codeon/schema/config"
export { Credential } from "@codeon/schema/credential"
export { Event } from "@codeon/schema/event"
export { EventLog } from "@codeon/schema/event-log"
export { FileSystem } from "@codeon/schema/filesystem"
export { Form } from "@codeon/schema/form"
export { Integration } from "@codeon/schema/integration"
export { Location } from "@codeon/schema/location"
export { Model } from "@codeon/schema/model"
export { Permission } from "@codeon/schema/permission"
export { PermissionSaved } from "@codeon/schema/permission-saved"
export { Project } from "@codeon/schema/project"
export { Worktree } from "@codeon/schema/worktree"
export { Vcs } from "@codeon/schema/vcs"
export { Provider } from "@codeon/schema/provider"
export { Pty } from "@codeon/schema/pty"
export { Question } from "@codeon/schema/question"
export { Reference } from "@codeon/schema/reference"
export { WebSearch } from "@codeon/schema/websearch"
export { AbsolutePath, RelativePath } from "@codeon/schema/schema"
export { Session } from "@codeon/schema/session"
export { SessionInbox } from "@codeon/schema/session-inbox"
export { SessionMessage } from "@codeon/schema/session-message"
export { Skill } from "@codeon/schema/skill"
export { Prompt } from "@codeon/schema/prompt"
export { PromptInput } from "@codeon/schema/prompt-input"
export type { CodeonEvent } from "@codeon/protocol/groups/event"
export type CodeonClient = Effect.Success<ReturnType<typeof Codeon.make>>
