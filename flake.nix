# kosmos.ginnungagap's development shell: kosmos.akmon's node shell, the Node, shellcheck,
# git and Docker CLI the hooks and suites run with, so the versions here are the
# platform's toolchain's.
{
  description = "kosmos.ginnungagap's development shell, from kosmos.akmon";

  inputs.akmon.url = "git+https://git.canunu.me/kosmos/kosmos.akmon";

  outputs =
    { akmon, ... }:
    {
      devShells = builtins.mapAttrs (_: shells: { default = shells.node; }) akmon.devShells;
    };
}
