import { NodeFileSystem } from "@effect/platform-node"
import { compile, emitEffectImported, emitEffectShape, emitPromise, write } from "@codeon/httpapi-codegen"
import {
  ClientApi,
  clientNamespace,
  deprecatedClientPaths,
  effectOmitEndpoints,
  groupNames,
  promiseOmitEndpoints,
} from "@codeon/protocol/client"
import { Agent } from "@codeon/schema/agent"
import { Artifact } from "@codeon/schema/artifact"
import { Automation } from "@codeon/schema/automation"
import { BlobStore } from "@codeon/schema/blob-store"
import { Command } from "@codeon/schema/command"
import { Config } from "@codeon/schema/config"
import { Credential } from "@codeon/schema/credential"
import { EnvSecret } from "@codeon/schema/env-secret"
import { Event } from "@codeon/schema/event"
import { EventLog } from "@codeon/schema/event-log"
import { FileDiff } from "@codeon/schema/file-diff"
import { FileSystem } from "@codeon/schema/filesystem"
import { Form } from "@codeon/schema/form"
import { Generate } from "@codeon/schema/generate"
import { Instruction } from "@codeon/schema/instruction"
import { InstructionEntry } from "@codeon/schema/instruction-entry"
import { Integration } from "@codeon/schema/integration"
import { Job } from "@codeon/schema/job"
import { Location } from "@codeon/schema/location"
import { Mcp } from "@codeon/schema/mcp"
import { Model } from "@codeon/schema/model"
import { Money } from "@codeon/schema/money"
import { Permission } from "@codeon/schema/permission"
import { PermissionSaved } from "@codeon/schema/permission-saved"
import { Plugin } from "@codeon/schema/plugin"
import { Project } from "@codeon/schema/project"
import { Worktree } from "@codeon/schema/worktree"
import { AgentAttachment, FileAttachment, Prompt, PromptMention } from "@codeon/schema/prompt"
import { PromptInput } from "@codeon/schema/prompt-input"
import { Provider } from "@codeon/schema/provider"
import { Pty } from "@codeon/schema/pty"
import { Push } from "@codeon/schema/push"
import { PtyTicket } from "@codeon/schema/pty-ticket"
import { Question } from "@codeon/schema/question"
import { Reference } from "@codeon/schema/reference"
import { AbsolutePath, RelativePath } from "@codeon/schema/schema"
import { Session } from "@codeon/schema/session"
import { SessionAsset } from "@codeon/schema/session-asset"
import { SessionContextUsage } from "@codeon/schema/session-context-usage"
import { SessionMessage } from "@codeon/schema/session-message"
import { SessionInbox } from "@codeon/schema/session-inbox"
import { Shell } from "@codeon/schema/shell"
import { Skill } from "@codeon/schema/skill"
import { Snapshot } from "@codeon/schema/snapshot"
import { UsageLimits } from "@codeon/schema/usage-limits"
import { Vcs } from "@codeon/schema/vcs"
import { WebSearch } from "@codeon/schema/websearch"
import { Workspace } from "@codeon/schema/workspace"
import { Effect, Schema } from "effect"
import { fileURLToPath } from "url"

const promiseContract = compile(ClientApi, {
  groupNames,
  omitEndpoints: promiseOmitEndpoints,
  namespace: clientNamespace,
  aliases: deprecatedClientPaths,
})
const effectContract = compile(ClientApi, {
  groupNames,
  omitEndpoints: effectOmitEndpoints,
  namespace: clientNamespace,
  aliases: deprecatedClientPaths,
})
const effectTypeReferences = [
  ...namespaceTypes("Agent", "@codeon/schema/agent", Agent),
  ...namespaceTypes("Artifact", "@codeon/schema/artifact", Artifact),
  ...namespaceTypes("BlobStore", "@codeon/schema/blob-store", BlobStore),
  ...namespaceTypes("Automation", "@codeon/schema/automation", Automation),
  ...namespaceTypes("Command", "@codeon/schema/command", Command),
  ...namespaceTypes("Config", "@codeon/schema/config", Config),
  ...namespaceTypes("Credential", "@codeon/schema/credential", Credential),
  ...namespaceTypes("EnvSecret", "@codeon/schema/env-secret", EnvSecret),
  ...namespaceTypes("Event", "@codeon/schema/event", Event),
  ...namespaceTypes("EventLog", "@codeon/schema/event-log", EventLog),
  ...namespaceTypes("FileDiff", "@codeon/schema/file-diff", FileDiff),
  ...namespaceTypes("FileSystem", "@codeon/schema/filesystem", FileSystem),
  ...namespaceTypes("Form", "@codeon/schema/form", Form),
  ...namespaceTypes("Generate", "@codeon/schema/generate", Generate),
  ...namespaceTypes("Instruction", "@codeon/schema/instruction", Instruction),
  ...namespaceTypes("InstructionEntry", "@codeon/schema/instruction-entry", InstructionEntry),
  ...namespaceTypes("Integration", "@codeon/schema/integration", Integration),
  ...namespaceTypes("Job", "@codeon/schema/job", Job),
  typeReference("Location.PublicRef", "@codeon/schema/location", Location.PublicRef),
  typeReference("Location.PublicInfo", "@codeon/schema/location", Location.PublicInfo),
  ...namespaceTypes("Mcp", "@codeon/schema/mcp", Mcp),
  ...namespaceTypes("Model", "@codeon/schema/model", Model),
  ...namespaceTypes("Money", "@codeon/schema/money", Money),
  ...namespaceTypes("Permission", "@codeon/schema/permission", Permission),
  ...namespaceTypes("PermissionSaved", "@codeon/schema/permission-saved", PermissionSaved),
  ...namespaceTypes("Plugin", "@codeon/schema/plugin", Plugin),
  ...namespaceTypes("Project", "@codeon/schema/project", Project),
  ...namespaceTypes("Worktree", "@codeon/schema/worktree", Worktree),
  ...namespaceTypes("PromptInput", "@codeon/schema/prompt-input", PromptInput),
  ...namespaceTypes("Provider", "@codeon/schema/provider", Provider),
  ...namespaceTypes("Pty", "@codeon/schema/pty", Pty),
  ...namespaceTypes("Push", "@codeon/schema/push", Push),
  ...namespaceTypes("PtyTicket", "@codeon/schema/pty-ticket", PtyTicket),
  ...namespaceTypes("Question", "@codeon/schema/question", Question),
  ...namespaceTypes("Reference", "@codeon/schema/reference", Reference),
  ...namespaceTypes("Session", "@codeon/schema/session", Session),
  ...namespaceTypes("SessionAsset", "@codeon/schema/session-asset", SessionAsset),
  ...namespaceTypes("SessionContextUsage", "@codeon/schema/session-context-usage", SessionContextUsage),
  ...namespaceTypes("SessionMessage", "@codeon/schema/session-message", SessionMessage),
  ...namespaceTypes("SessionInbox", "@codeon/schema/session-inbox", SessionInbox),
  ...namespaceTypes("Shell", "@codeon/schema/shell", Shell),
  ...namespaceTypes("Skill", "@codeon/schema/skill", Skill),
  ...namespaceTypes("Snapshot", "@codeon/schema/snapshot", Snapshot),
  ...namespaceTypes("UsageLimits", "@codeon/schema/usage-limits", UsageLimits),
  ...namespaceTypes("Vcs", "@codeon/schema/vcs", Vcs),
  ...namespaceTypes("WebSearch", "@codeon/schema/websearch", WebSearch),
  ...namespaceTypes("Workspace", "@codeon/schema/workspace", Workspace),
  typeReference("Prompt", "@codeon/schema/prompt", Prompt),
  typeReference("PromptMention", "@codeon/schema/prompt", PromptMention),
  typeReference("FileAttachment", "@codeon/schema/prompt", FileAttachment),
  typeReference("AgentAttachment", "@codeon/schema/prompt", AgentAttachment),
  typeReference("AbsolutePath", "@codeon/schema/schema", AbsolutePath),
  typeReference("RelativePath", "@codeon/schema/schema", RelativePath),
]

await Effect.runPromise(
  Effect.all(
    [
      write(
        emitPromise(promiseContract, {
          mutableOutputs: true,
        }),
        fileURLToPath(new URL("../src/promise/generated", import.meta.url)),
      ),
      write(
        emitEffectImported(effectContract, {
          module: "../../contract",
          api: "ClientApi",
          shapeModule: "../api/api.js",
        }),
        fileURLToPath(new URL("../src/effect/generated", import.meta.url)),
      ),
      write(
        emitEffectShape(effectContract, {
          typeReferences: effectTypeReferences,
          outputTypes: {
            "event.subscribe": {
              name: "CodeonEvent",
              import: 'import type { CodeonEvent } from "@codeon/protocol/groups/event"',
            },
          },
        }),
        fileURLToPath(new URL("../src/effect/api", import.meta.url)),
      ),
    ],
    { concurrency: 3, discard: true },
  ).pipe(Effect.provide(NodeFileSystem.layer)),
)

function namespaceTypes(namespace: string, module: string, values: object) {
  return Object.entries(values).flatMap(([name, schema]) =>
    Schema.isSchema(schema) ? [typeReference(`${namespace}.${name}`, module, schema)] : [],
  )
}

function typeReference(name: string, module: string, schema: Schema.Top) {
  return {
    schema,
    name,
    import: `import type { ${name.split(".")[0]} } from ${JSON.stringify(module)}`,
  }
}
