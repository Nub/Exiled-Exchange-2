# Main process and UI are built from source, the rest (Electron, native modules)
# is taken from the official AppImage. When merging a new upstream release, update
# `appimage.hash` and both `npmDepsHash`, version comes from package.json.
{
  lib,
  appimageTools,
  asar,
  buildNpmPackage,
  fetchurl,
  grim,
  makeWrapper,
  runCommand,
  wl-clipboard,
}: let
  pname = "exiled-exchange-2";
  inherit (lib.importJSON ../main/package.json) version;

  appimage = fetchurl {
    url = "https://github.com/Kvan7/Exiled-Exchange-2/releases/download/v${version}/Exiled-Exchange-2-${version}.AppImage";
    hash = "sha256-P6Rr0jtXna3up4A0bQtVuJwF6jMqozMjUKo0ULJ7eZY=";
  };

  main = buildNpmPackage {
    pname = "${pname}-main";
    inherit version;
    src = lib.fileset.toSource {
      root = ../.;
      fileset = lib.fileset.unions [../main ../ipc];
    };
    sourceRoot = "source/main";
    npmDepsHash = "sha256-ftfUH167xHUoECS2q/cGy11SXJVlQQtQWwmvgRkGykg=";
    # Would compile native modules and download Electron
    npmFlags = ["--ignore-scripts"];
    npmRebuildFlags = ["--ignore-scripts"];
    buildPhase = ''
      runHook preBuild
      npx tsc --noEmit
      build() {
        npx esbuild "$1" --bundle --minify --platform=node --outfile="$2" \
          --external:electron --external:uiohook-napi --external:electron-overlay-window \
          --define:process.env.STATIC='"."' --define:process.env.VITE_DEV_SERVER_URL=null
      }
      build src/main.ts dist/main.js
      build src/vision/link-worker.ts dist/vision.js
      runHook postBuild
    '';
    installPhase = ''
      runHook preInstall
      install -Dt $out dist/main.js dist/vision.js assets/runeshape-text.model
      runHook postInstall
    '';
  };

  renderer = buildNpmPackage {
    pname = "${pname}-renderer";
    inherit version;
    src = lib.fileset.toSource {
      root = ../.;
      fileset = lib.fileset.unions [../renderer ../ipc];
    };
    sourceRoot = "source/renderer";
    npmDepsHash = "sha256-RB0c1rpp88Fgq1hR/gzoaD78eMqT+Cu3gY/Zq0O2UQg=";
    npmFlags = ["--ignore-scripts" "--legacy-peer-deps"];
    npmRebuildFlags = ["--ignore-scripts"];
    # Without type checking, specs also import files from main
    buildPhase = ''
      runHook preBuild
      npx vite build
      runHook postBuild
    '';
    installPhase = ''
      runHook preInstall
      cp -r dist $out
      runHook postInstall
    '';
  };

  renderer = buildNpmPackage {
    pname = "${pname}-renderer";
    inherit version;
    src = lib.fileset.toSource {
      root = ../.;
      fileset = lib.fileset.unions [../renderer ../ipc];
    };
    sourceRoot = "source/renderer";
    npmDepsHash = "sha256-RB0c1rpp88Fgq1hR/gzoaD78eMqT+Cu3gY/Zq0O2UQg=";
    npmFlags = ["--ignore-scripts" "--legacy-peer-deps"];
    npmRebuildFlags = ["--ignore-scripts"];
    # Without type checking, CI does it
    buildPhase = ''
      runHook preBuild
      npx vite build
      runHook postBuild
    '';
    installPhase = ''
      runHook preInstall
      cp -r dist $out
      runHook postInstall
    '';
  };

  upstream = appimageTools.extract {
    inherit pname version;
    src = appimage;
  };

  app = runCommand "${pname}-app-${version}" {nativeBuildInputs = [asar];} ''
    cp -r ${upstream} $out
    chmod -R u+w $out
    asar extract $out/resources/app.asar app
    rm -r app/assets app/data app/images
    cp -r --no-preserve=mode ${renderer}/. ${main}/. app/
    rm -r $out/resources/app.asar $out/resources/app.asar.unpacked
    asar pack app $out/resources/app.asar --unpack '*.node'
  '';
in
  appimageTools.wrapAppImage {
    inherit pname version;
    src = app;
    # hyprctl must match the running compositor, so it is expected in PATH
    extraPkgs = _: [grim wl-clipboard];
    nativeBuildInputs = [makeWrapper];
    extraInstallCommands = ''
      wrapProgram $out/bin/${pname} --add-flags "--sandbox --ozone-platform=x11"
      install -Dm644 ${upstream}/${pname}.desktop -t $out/share/applications
      install -Dm644 ${upstream}/${pname}.png -t $out/share/icons/hicolor/512x512/apps
      substituteInPlace $out/share/applications/${pname}.desktop \
        --replace-fail "Exec=AppRun --sandbox %U" "Exec=${pname} %U"
    '';
    passthru = {inherit main renderer app;};
    meta = {
      description = "Path of Exile 2 price checker, with native Hyprland support";
      homepage = "https://github.com/Nub/Exiled-Exchange-2";
      license = lib.licenses.mit;
      platforms = ["x86_64-linux"];
      mainProgram = pname;
    };
  }
