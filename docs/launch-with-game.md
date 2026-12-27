---
title: Start and close with the game
---

# Start and close with the game

The Nix package has a second command, `exiled-exchange-2-launch`. It runs the
game command you give it, starts Exiled Exchange 2 next to it, and closes
Exiled Exchange 2 when the game exits.

1. Install the package, so that Steam can find the command. Either with
   `nix profile add github:Nub/Exiled-Exchange-2`, or in the NixOS configuration:

   ```nix
   # flake input: exiled-exchange-2.url = "github:Nub/Exiled-Exchange-2";
   environment.systemPackages = [
     inputs.exiled-exchange-2.packages.x86_64-linux.default
   ];
   ```

2. In Steam, open Path of Exile 2 > Properties > General > Launch Options:

   ```
   exiled-exchange-2-launch %command%
   ```

   If you already have launch options, put `exiled-exchange-2-launch` right
   before `%command%`.

Without Steam, put it in front of the command that starts the game. That command
has to keep running for as long as the game does.

- If Exiled Exchange 2 is already running, it is used as is, and stays open
  after the game exits.
- If Exiled Exchange 2 can't start, the game still does. The reason is in the
  output of Steam.
- If a link opened from Exiled Exchange 2 has to start your browser, Steam shows
  the game as running until that browser is closed.
