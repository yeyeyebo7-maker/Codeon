{
  lib,
  stdenvNoCC,
  stdenv,
  callPackage,
  bun,
  nodejs,
  sysctl,
  makeBinaryWrapper,
  models-dev,
  ripgrep,
  wayland,
  installShellFiles,
  versionCheckHook,
  writableTmpDirAsHomeHook,
  node_modules ? callPackage ./node_modules.nix { },
}:
stdenvNoCC.mkDerivation (finalAttrs: {
  pname = "codeon";
  inherit (node_modules) version src;
  inherit node_modules;

  nativeBuildInputs = [
    bun
    nodejs # for patchShebangs node_modules
    installShellFiles
    makeBinaryWrapper
    models-dev
    writableTmpDirAsHomeHook
  ];

  postPatch = ''
    # NOTE: Relax Bun version check to be a warning instead of an error
    substituteInPlace packages/script/src/index.ts \
      --replace-fail 'throw new Error(`This script requires bun@''${expectedBunVersionRange}' \
                     'console.warn(`Warning: This script requires bun@''${expectedBunVersionRange}'
  '';

  configurePhase = ''
    runHook preConfigure

    cp -R ${finalAttrs.node_modules}/. .
    patchShebangs node_modules
    patchShebangs packages/*/node_modules

    runHook postConfigure
  '';

  env.MODELS_DEV_API_JSON = "${models-dev}/dist/_api.json";
  env.CODEON_DISABLE_MODELS_FETCH = true;
  env.CODEON_VERSION = finalAttrs.version;
  env.CODEON_CHANNEL = "prod";
  env.NODE_OPTIONS = "--max-old-space-size=4096";

  buildPhase = ''
    runHook preBuild

    cd ./packages/cli
    # Headless CLI build until a dedicated Nix derivation builds packages/desktop/apps/web.
    bun --bun ./script/build.ts --single --skip-install --skip-ripgrep --skip-web-ui

    runHook postBuild
  '';

  installPhase = ''
    runHook preInstall

    install -Dm755 dist/cli-*/bin/codeon $out/bin/codeon

    # OpenTUI dlopens Wayland for clipboard images.
    wrapProgram $out/bin/codeon \
      --prefix PATH : ${
        lib.makeBinPath (
          [
            ripgrep
          ]
          # bun runs sysctl to detect if running on rosetta2
          ++ lib.optional stdenvNoCC.hostPlatform.isDarwin sysctl
        )
      } ${lib.optionalString stdenvNoCC.hostPlatform.isLinux ''
        --prefix LD_LIBRARY_PATH : ${lib.makeLibraryPath [ wayland stdenv.cc.cc ]}
      ''}

    ln -s codeon $out/bin/codeon2

    runHook postInstall
  '';

  postInstall = lib.optionalString (stdenvNoCC.buildPlatform.canExecute stdenvNoCC.hostPlatform) ''
    # v2 dropped the `completion` subcommand; --completions is the global flag.
    # --completions also accepts sh, which emits the same script as bash.
    # staged to files, substitute below rejects anything that is not a regular file
    $out/bin/codeon --completions bash > codeon.bash
    $out/bin/codeon --completions zsh > _codeon
    $out/bin/codeon --completions fish > codeon.fish

    installShellCompletion --cmd codeon \
      --bash codeon.bash \
      --fish codeon.fish \
      --zsh _codeon

    # CODEON_CLI_NAME is a build-time define, so the codeon2 copies are
    # renamed rather than regenerated. --replace-fail is a global literal
    # substitution, so any lowercase codeon that later appears in a
    # description or help text ships as codeon2 in the codeon2 copy.
    substitute codeon.bash codeon2.bash --replace-fail codeon codeon2
    substitute _codeon _codeon2 --replace-fail codeon codeon2
    substitute codeon.fish codeon2.fish --replace-fail codeon codeon2

    installShellCompletion --cmd codeon2 \
      --bash codeon2.bash \
      --fish codeon2.fish \
      --zsh _codeon2
  '';

  nativeInstallCheckInputs = [
    versionCheckHook
    writableTmpDirAsHomeHook
  ];
  doInstallCheck = true;
  versionCheckKeepEnvironment = [ "HOME" "CODEON_DISABLE_MODELS_FETCH" ];
  versionCheckProgramArg = "--version";

  passthru = {
    env = finalAttrs.env;
  };

  meta = {
    description = "The open source coding agent";
    homepage = "https://codeon.ai";
    license = lib.licenses.mit;
    mainProgram = "codeon";
    inherit (node_modules.meta) platforms;
  };
})
