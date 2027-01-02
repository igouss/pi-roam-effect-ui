{
  description = "Full-stack Effect 4.2, @alchemy.run/domain, and Effect UI runtime and DevTools plugins for Pi Roam";

  inputs = { };

  outputs =
    { self }:
    let
      pkgJson = builtins.fromJSON (builtins.readFile "${self}/package.json");
      lockJson = builtins.fromJSON (builtins.readFile "${self}/package-lock.json");
      defaultPlatforms = [
        "x86_64-linux"
        "aarch64-linux"
        "aarch64-darwin"
        "x86_64-darwin"
      ];

      unpackNpmTarball =
        { fetchurl, stdenvNoCC }:
        lockKey: pname:
        let
          entry = lockJson.packages.${lockKey};
        in
        stdenvNoCC.mkDerivation {
          inherit pname;
          inherit (entry) version;
          src = fetchurl {
            url = entry.resolved;
            hash = entry.integrity;
          };
          dontConfigure = true;
          dontBuild = true;
          dontStrip = true;
          dontPatchShebangs = true;
          dontPatchELF = true;
          noAuditTmpdir = true;
          allowedReferences = [ ];
          installPhase = ''
            runHook preInstall
            mkdir -p "$out"
            cp -a . "$out/"
            runHook postInstall
          '';
        };

      mkPiRoamEffectUi =
        {
          fetchurl,
          lib,
          stdenvNoCC,
        }:
        let
          name = "pi-roam-effect-ui";
          unpack = unpackNpmTarball { inherit fetchurl stdenvNoCC; };
          effectPkg = unpack "node_modules/effect" "effect";
          devtoolsPkg = unpack "node_modules/@effect/ui-devtools" "effect-ui-devtools";
          domainPkg = unpack "node_modules/@alchemy.run/domain" "alchemy-domain";
          extraRm = [
            "AGENTS.md"
            "test"
            "docs"
            "domain"
            "examples"
            "lint"
            "scripts"
            ".agents"
            "biome.json"
            "tsconfig.json"
            "flake.nix"
            ".github"
            ".gitignore"
            "package-lock.json"
          ];
          srcPrefix = "${toString self}/";
          cleanedSrc = lib.cleanSourceWith {
            src = self;
            filter =
              path: _:
              let
                rel = lib.removePrefix srcPrefix path;
              in
              !(builtins.any (p: rel == p || lib.hasPrefix "${p}/" rel) extraRm);
          };
        in
        stdenvNoCC.mkDerivation {
          pname = name;
          inherit (pkgJson) version;
          src = cleanedSrc;

          dontConfigure = true;
          dontBuild = true;
          dontStrip = true;
          dontPatchShebangs = true;
          dontPatchELF = true;
          noAuditTmpdir = true;
          allowedReferences = [ ];

          installPhase = ''
            runHook preInstall
            dest="$out/share/pi-plugins/${name}"
            mkdir -p "$dest/node_modules/@effect" "$dest/node_modules/@alchemy.run"
            cp -a . "$dest/"
            cp -rL "${effectPkg}" "$dest/node_modules/effect"
            cp -rL "${devtoolsPkg}" "$dest/node_modules/@effect/ui-devtools"
            cp -rL "${domainPkg}" "$dest/node_modules/@alchemy.run/domain"
            chmod -R u+w "$dest/node_modules"
            runHook postInstall
          '';

          meta = {
            inherit (pkgJson) description;
            homepage = "https://github.com/igouss/pi-roam-effect-ui";
            license = lib.licenses.mit;
            platforms = defaultPlatforms;
          };
        };
    in
    {
      lib = {
        inherit mkPiRoamEffectUi;
      };

      overlays.default = final: _prev: {
        pi-roam-effect-ui = final.callPackage mkPiRoamEffectUi { };
      };
    };
}
