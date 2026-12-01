{ pkgs ? import <nixpkgs> {} }:

pkgs.mkShell {
  name = "idgen-studio-env";

  buildInputs = with pkgs; [
    nodejs_22
    electron
    curl
    poppler-utils
  ];

}
