Spec Status: unresolved
Spec Type: initial-product-spec
Created: 2026-12-20T02:09:13Z
Product: apps/minecraft-lab

# Initial stub: minecraft-lab

## Goal

Start a client or server with a custom pack and fly in spectator.

## Boundary

This product lives at `apps/minecraft-lab`. Owns session screens. Durable experiments live in experiment-store. Does not author biome ideas.

## Expected interfaces

- Screens: Start Session, Session Status, Runtime Setup.
- Calls worldgen-files pack folders, minecraft-session, and experiment-store.
- First screen is Start Session, with the latest saved experiment selected when one exists.

## Isolation Demo

Apps do not get an Isolation Demo. The minecraft-session package demo remains the way to operate launch alone.

## TODO for Phase 03

Expand this stub into a complete product spec: goals, boundaries, interface inventory, screens, Isolation Demo details, customer assumptions, validation plan, and first implementation checklist. Leave `Spec Status: unresolved`.
