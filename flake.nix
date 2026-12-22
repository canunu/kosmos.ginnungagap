# kosmos.ginnungagap's development shell: kosmos.akmon's node shell, the Node, shellcheck,
# git and Docker CLI the hooks and suites run with, so the versions here are the
# platform's toolchain's.
{
  description = "kosmos.ginnungagap's development shell, from kosmos.akmon";

  inputs.akmon.url = "git+https://git.canunu.me/kosmos/kosmos.akmon";

  # akmon.devShells has the shape { <system> = { node = ...; python = ...; default = ...; }; }.
  # builtins.mapAttrs applies a function to every attribute value, keeping the keys:
  # here it maps each system's set of shells to a new set whose `default` is the
  # `node` shell. The `_:` discards the system name (the key), which this flake
  # does not need — every system gets the same treatment. The `...` in the outputs
  # pattern discards inputs this flake does not reference (self, nixpkgs, etc.).
  outputs =
    { akmon, ... }:
    {
      devShells = builtins.mapAttrs (_: shells: { default = shells.node; }) akmon.devShells;
    };
}
