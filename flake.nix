{
  description = "Exiled Exchange 2 with native Hyprland support";

  inputs.nixpkgs.url = "github:nixos/nixpkgs/nixos-unstable";

  outputs = {
    self,
    nixpkgs,
  }: let
    system = "x86_64-linux";
    pkgs = nixpkgs.legacyPackages.${system};
  in {
    packages.${system} = rec {
      exiled-exchange-2 = pkgs.callPackage ./nix/package.nix {};
      default = exiled-exchange-2;
    };
  };
}
