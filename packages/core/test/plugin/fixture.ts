import { Agent } from "@codeon/core/agent"
import { App } from "@codeon/core/app"
import { Artifact } from "@codeon/core/artifact"
import { BlobStore } from "@codeon/core/blob-store"
import { AISDK } from "@codeon/core/aisdk"
import { Automation } from "@codeon/core/automation"
import { Command } from "@codeon/core/command"
import { Config } from "@codeon/core/config"
import { Credential } from "@codeon/core/credential"
import { Database } from "@codeon/core/database/database"
import { aiHttpClient } from "@codeon/core/effect/app-node-platform"
import { Environment } from "@codeon/core/environment/index"
import { FileAccess } from "@codeon/core/file-access"
import { Flag } from "@codeon/core/flag"
import { LayerNodePlatform } from "@codeon/util/effect/app-node-platform"
import { AppProcess } from "@codeon/util/process"
import { LayerNode } from "@codeon/util/effect/layer-node"
import { Bus } from "@codeon/core/bus"
import { FileSystem } from "@codeon/core/filesystem"
import { FSUtil } from "@codeon/util/fs-util"
import { Global } from "@codeon/util/global"
import { Form } from "@codeon/core/form"
import { Generate } from "@codeon/core/generate"
import { InstructionDiscovery } from "@codeon/core/instruction-discovery"
import { Identity } from "@codeon/core/identity"
import { Integration } from "@codeon/core/integration"
import { Job } from "@codeon/core/job"
import { KV } from "@codeon/core/kv"
import { Location } from "@codeon/core/location"
import { Machines } from "@codeon/core/machine/machines"
import { Mcp } from "@codeon/core/mcp/index"
import { Model } from "@codeon/core/model"
import { ModelsDev } from "@codeon/core/models-dev"
import { Npm } from "@codeon/util/npm"
import { Plugin } from "@codeon/core/plugin"
import { PluginHooks } from "@codeon/core/plugin/hooks"
import { ProviderRefresh } from "@codeon/core/plugin/provider/refresh"
import { Provider } from "@codeon/core/provider"
import { PushList } from "@codeon/core/push/list"
import { PushSender } from "@codeon/core/push/sender"
import { Session } from "@codeon/core/session"
import { SessionInbox } from "@codeon/core/session/inbox"
import { SessionRunnerModel } from "@codeon/core/session/runner/model"
import { SharedCache } from "@codeon/core/shared-cache"
import { InstructionEntry } from "@codeon/core/session/instruction-entry"
import { PersistentPty } from "@codeon/core/persistent-pty"
import { LocationServiceMap } from "@codeon/core/location-service-map"
import { AppNodeBuilder } from "@codeon/core/effect/app-node-builder"
import { Permission } from "@codeon/core/permission"
import { Reference } from "@codeon/core/reference"
import { Rpc } from "@codeon/core/rpc"
import { Skill } from "@codeon/core/skill"
import { SkillDiscovery } from "@codeon/core/skill/discovery"
import { Watcher } from "@codeon/core/filesystem/watcher"
import { Tool } from "@codeon/core/tool"
import { Vcs } from "@codeon/core/vcs"
import { VideoGeneration } from "@codeon/core/video-generation"
import { WebSearch } from "@codeon/core/websearch"
import { Worktree } from "@codeon/core/worktree"
import { WorktreeStrategies } from "@codeon/core/worktree/strategies"
import { Effect, Layer } from "effect"
import { tempLocationLayer } from "../fixture/location"
import { emptyMcpLayer } from "../fixture/mcp"
import { offlineModels } from "../fixture/models"

const npmLayer = Layer.succeed(
  Npm.Service,
  Npm.Service.of({
    add: (name) => Effect.succeed({ directory: "", name }),
    resolve: (name) => Effect.succeed({ directory: "", name }),
    check: () => Effect.succeed(false),
    update: (name) => Effect.succeed({ directory: "", name }),
    follows: () => Effect.succeed(false),
    reject: () => Effect.succeed(false),
    which: () => Effect.undefined,
  }),
)

const generateLayer = Layer.succeed(
  Generate.Service,
  Generate.Service.of({
    text: () => Effect.succeed(""),
    speech: () => Effect.die("unused"),
    image: () => Effect.die("unused"),
    decisions: () => Effect.die("unused"),
    transcription: () => Effect.die("unused"),
    video: {
      start: () => Effect.die("unused"),
      status: () => Effect.die("unused"),
      result: () => Effect.die("unused"),
      cancel: () => Effect.die("unused"),
    },
  }),
)

const configLayer = Config.testLayer()

const permissionLayer = Layer.succeed(
  Permission.Service,
  Permission.Service.of({
    close: Effect.void,
    ask: (input) => Effect.succeed({ id: input.id ?? Permission.ID.create(), effect: "ask" }),
    assert: () => Effect.void,
    assertNotDenied: () => Effect.void,
    allows: () => Effect.succeed(false),
    reply: () => Effect.void,
    get: () => Effect.succeed(undefined),
    forSession: () => Effect.succeed([]),
    list: () => Effect.succeed([]),
    nested: () => Effect.void,
  }),
)

export const makePluginTestLayer = (
  permission = permissionLayer,
  generate = generateLayer,
  replacements: LayerNode.Replacements = [],
) =>
  AppNodeBuilder.build(
    LayerNode.group([
      App.node,
      AppProcess.node,
      FileSystem.node,
      FSUtil.node,
      Location.node,
      Npm.node,
      Credential.node,
      Config.node,
      Flag.node,
      Database.node,
      Environment.node,
      FileAccess.node,
      Global.node,
      Bus.node,
      Form.node,
      Generate.node,
      LayerNodePlatform.httpClient,
      aiHttpClient,
      Plugin.node,
      ProviderRefresh.node,
      Agent.node,
      Artifact.node,
      AISDK.node,
      Automation.node,
      BlobStore.node,
      Provider.node,
      Model.node,
      ModelsDev.node,
      Command.node,
      InstructionDiscovery.node,
      Identity.node,
      Integration.node,
      Job.node,
      KV.node,
      Machines.node,
      Mcp.node,
      SessionInbox.node,
      Session.node,
      SessionRunnerModel.node,
      SharedCache.node,
      InstructionEntry.node,
      PersistentPty.node,
      LocationServiceMap.node,
      Permission.node,
      PluginHooks.node,
      PushList.node,
      PushSender.node,
      Reference.node,
      Rpc.node,
      Skill.node,
      SkillDiscovery.node,
      Tool.node,
      Vcs.node,
      VideoGeneration.node,
      Watcher.node,
      WebSearch.node,
      Worktree.node,
      WorktreeStrategies.node,
    ]),
    [
      Location.node.replace(tempLocationLayer),
      Npm.node.replace(npmLayer),
      Config.node.replace(configLayer),
      Mcp.node.replace(emptyMcpLayer),
      Generate.node.replace(generate),
      Permission.node.replace(permission),
      offlineModels,
      ...replacements,
    ],
  ).pipe(Layer.provideMerge(configLayer))

export const PluginTestLayer = makePluginTestLayer()
